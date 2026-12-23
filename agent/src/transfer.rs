//! Streaming tar export and cross-node tar pull endpoints with live progress tracking.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Instant;

use anyhow::{anyhow, Context, Result};
use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use futures_util::StreamExt;
use shared::{ApiError, TransferPullRequest, TransferState, TransferStatus};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::RwLock;
use tokio_util::io::ReaderStream;

use crate::config::ServerConfig;
use crate::files::PathQuery;
use crate::AppState;

/// Thread-safe registry of active and completed transfer jobs on this agent node.
pub type TransferTracker = Arc<RwLock<HashMap<String, TransferStatus>>>;

fn api_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ApiError::new(msg))).into_response()
}

struct SyncWriterBridge<W> {
    inner: W,
    handle: tokio::runtime::Handle,
}

impl<W: AsyncWrite + Unpin> Write for SyncWriterBridge<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.handle.block_on(self.inner.write(buf))
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.handle.block_on(self.inner.flush())
    }
}

struct SyncReaderBridge<R> {
    inner: R,
    handle: tokio::runtime::Handle,
}

impl<R: AsyncRead + Unpin> Read for SyncReaderBridge<R> {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        self.handle.block_on(self.inner.read(buf))
    }
}

/// `GET /agent/servers/{server_id}/transfer/export?path=`
pub async fn export_stream(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
) -> Response {
    let Some(server) = state.processes.get(&server_id).await else {
        return api_err(StatusCode::NOT_FOUND, format!("Unknown server '{server_id}'"));
    };

    if let Err(e) = server.ensure_working_dir().await {
        return api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to access working directory: {e:#}"),
        );
    }

    let working_dir = server.working_dir().await;
    let (_, target) = match crate::files::resolve_sandboxed_path(&working_dir, &query.path, true) {
        Ok(paths) => paths,
        Err((status, json)) => return (status, json).into_response(),
    };

    let meta = match tokio::fs::metadata(&target).await {
        Ok(m) => m,
        Err(e) => {
            return api_err(StatusCode::NOT_FOUND, format!("Target path error: {e}"));
        }
    };
    let is_dir = meta.is_dir();

    let (writer, reader) = tokio::io::duplex(256 * 1024);
    let handle = tokio::runtime::Handle::current();

    tokio::task::spawn_blocking(move || {
        let bridge = SyncWriterBridge {
            inner: writer,
            handle: handle.clone(),
        };
        let mut builder = tar::Builder::new(bridge);

        let append_res = if is_dir {
            builder.append_dir_all(".", &target)
        } else {
            let file_name = target
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("file");
            builder.append_path_with_name(&target, file_name)
        };

        if let Err(e) = append_res {
            tracing::error!("tar export failed for '{}': {e}", target.display());
            return;
        }
        if let Err(e) = builder.finish() {
            tracing::error!("tar finish failed for '{}': {e}", target.display());
            return;
        }
        if let Ok(mut w) = builder.into_inner() {
            let _ = w.flush();
            let _ = handle.block_on(w.inner.shutdown());
        }
    });

    let stream = ReaderStream::new(reader);
    let mut response = Response::new(Body::from_stream(stream));
    *response.status_mut() = StatusCode::OK;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/x-tar"),
    );
    response.headers_mut().insert(
        "x-transfer-is-dir",
        HeaderValue::from_static(if is_dir { "true" } else { "false" }),
    );
    response
}

fn validate_safe_server_id(id: &str) -> Result<String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(anyhow!(
            "Invalid target_server_id '{id}'; only [a-zA-Z0-9_-] characters are allowed"
        ));
    }
    Ok(trimmed.to_string())
}

fn extract_tar_safe<R: Read>(
    reader: R,
    dest_dir: &Path,
    files_counter: &AtomicU64,
) -> Result<()> {
    let canonical_dest = std::fs::canonicalize(dest_dir)
        .with_context(|| format!("failed to canonicalize '{}'", dest_dir.display()))?;
    let mut archive = tar::Archive::new(reader);
    let entries = archive.entries().context("failed reading tar stream")?;

    for entry_res in entries {
        let mut entry = entry_res.context("corrupt tar entry in transfer stream")?;
        let entry_type = entry.header().entry_type();
        if entry_type.is_symlink() || entry_type.is_hard_link() {
            return Err(anyhow!(
                "Symlinks and hardlinks are not permitted in transfer archives"
            ));
        }

        let raw_path = entry
            .path()
            .context("invalid path in tar header")?
            .into_owned();

        let mut rel_clean = PathBuf::new();
        for comp in raw_path.components() {
            match comp {
                Component::CurDir => {}
                Component::Normal(seg) => rel_clean.push(seg),
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(anyhow!(
                        "Tar-slip path rejected: '{}'",
                        raw_path.display()
                    ));
                }
            }
        }

        if rel_clean.as_os_str().is_empty() {
            continue;
        }

        let out_path = canonical_dest.join(&rel_clean);
        if !out_path.starts_with(&canonical_dest) {
            return Err(anyhow!(
                "Extracted path '{}' escapes destination directory",
                out_path.display()
            ));
        }

        if entry_type.is_dir() {
            std::fs::create_dir_all(&out_path).with_context(|| {
                format!("failed creating directory '{}'", out_path.display())
            })?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent).with_context(|| {
                    format!("failed creating parent directory '{}'", parent.display())
                })?;
            }
            entry
                .unpack(&out_path)
                .with_context(|| format!("failed unpacking file '{}'", out_path.display()))?;
            files_counter.fetch_add(1, Ordering::Relaxed);
        }
    }

    Ok(())
}

async fn update_transfer(
    transfers: &TransferTracker,
    id: &str,
    update: impl FnOnce(&mut TransferStatus),
) {
    let mut guard = transfers.write().await;
    if let Some(status) = guard.get_mut(id) {
        update(status);
    }
}

async fn run_pull_job(state: AppState, transfer_id: String, req: TransferPullRequest) -> Result<()> {
    update_transfer(&state.transfers, &transfer_id, |st| {
        st.state = TransferState::Running;
        st.message = "Connecting to source node...".to_string();
    })
    .await;

    let (dest_dir, server_id_clean, target_working_dir, subpath_opt) = if req.create_server {
        let sid = validate_safe_server_id(&req.target_server_id)?;
        if state.processes.get(&sid).await.is_some() {
            return Err(anyhow!("Target server ID '{sid}' already exists on this node"));
        }
        let servers_dir = state.processes.servers_dir().await;
        let dir = servers_dir.join(&sid);
        tokio::fs::create_dir_all(&dir)
            .await
            .with_context(|| format!("failed creating server dir '{}'", dir.display()))?;
        (dir.clone(), sid, dir, None)
    } else {
        let server = state
            .processes
            .get(&req.target_server_id)
            .await
            .ok_or_else(|| anyhow!("Unknown target server '{}'", req.target_server_id))?;
        server.ensure_working_dir().await?;
        let working_dir = server.working_dir().await;
        let subpath = req.target_subpath.as_deref().unwrap_or("").trim().to_string();
        (working_dir.clone(), req.target_server_id.clone(), working_dir, Some(subpath))
    };

    let resp = state
        .http
        .get(&req.source_url)
        .bearer_auth(&req.source_token)
        .send()
        .await
        .with_context(|| format!("failed connecting to source '{}'", req.source_url))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(anyhow!(
            "Source node returned HTTP {status}: {}",
            body.chars().take(300).collect::<String>()
        ));
    }

    // If exporting a single file, extract into its parent directory so we don't create a folder named after the file.
    let source_is_dir = resp
        .headers()
        .get("x-transfer-is-dir")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("true"))
        .unwrap_or(true);

    let dest_dir = if let Some(subpath) = subpath_opt {
        let effective_subpath = if !source_is_dir && !subpath.is_empty() {
            let normalized = subpath.replace('\\', "/");
            match normalized.trim_end_matches('/').rsplit_once('/') {
                Some((parent, _)) => parent.to_string(),
                None => String::new(),
            }
        } else {
            subpath
        };
        let (_, resolved) =
            crate::files::resolve_sandboxed_path(&target_working_dir, &effective_subpath, false)
                .map_err(|(_, json)| anyhow!("{}", json.0.error))?;
        tokio::fs::create_dir_all(&resolved)
            .await
            .with_context(|| format!("failed creating destination dir '{}'", resolved.display()))?;
        resolved
    } else {
        dest_dir
    };

    update_transfer(&state.transfers, &transfer_id, |st| {
        st.message = "Streaming and extracting files...".to_string();
    })
    .await;

    let bytes_counter = Arc::new(AtomicU64::new(0));
    let files_counter = Arc::new(AtomicU64::new(0));

    let (mut duplex_writer, duplex_reader) = tokio::io::duplex(256 * 1024);

    let pipe_bytes = Arc::clone(&bytes_counter);
    let pipe_files = Arc::clone(&files_counter);
    let pipe_transfers = state.transfers.clone();
    let pipe_tid = transfer_id.clone();

    let pipe_task = tokio::spawn(async move {
        let mut stream = resp.bytes_stream();
        let mut last_sync = Instant::now();

        while let Some(chunk_res) = stream.next().await {
            let chunk = chunk_res.context("error reading transfer stream from source node")?;
            duplex_writer
                .write_all(&chunk)
                .await
                .context("failed piping transfer chunk to extractor")?;
            let total_bytes =
                pipe_bytes.fetch_add(chunk.len() as u64, Ordering::Relaxed) + chunk.len() as u64;

            if last_sync.elapsed().as_millis() >= 200 {
                let total_files = pipe_files.load(Ordering::Relaxed);
                update_transfer(&pipe_transfers, &pipe_tid, |st| {
                    st.bytes_transferred = total_bytes;
                    st.files_transferred = total_files;
                })
                .await;
                last_sync = Instant::now();
            }
        }

        duplex_writer
            .shutdown()
            .await
            .context("failed closing transfer pipe")?;
        Ok::<(), anyhow::Error>(())
    });

    let extract_dest = dest_dir.clone();
    let extract_files = Arc::clone(&files_counter);
    let handle = tokio::runtime::Handle::current();

    let extract_task = tokio::task::spawn_blocking(move || {
        let reader = SyncReaderBridge {
            inner: duplex_reader,
            handle,
        };
        extract_tar_safe(reader, &extract_dest, &extract_files)
    });

    let (pipe_res, extract_res) = tokio::join!(pipe_task, extract_task);
    pipe_res.context("transfer pipe task panicked")??;
    extract_res.context("transfer extract task panicked")??;

    if req.create_server {
        let (detected_exec, detected_args) = crate::provisioner::detect_server_launch(&dest_dir);
        let executable = req
            .executable
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|exec| {
                // If an absolute executable lived inside another server folder under /servers/<old>/...,
                // prefer the transferred copy at <dest_dir>/<name> if it exists.
                if Path::new(exec).is_absolute() && !Path::new(exec).starts_with(&dest_dir) {
                    if let Some(fname) = Path::new(exec).file_name() {
                        let local_candidate = dest_dir.join(fname);
                        if local_candidate.exists() {
                            return local_candidate.to_string_lossy().into_owned();
                        }
                    }
                }
                exec.to_string()
            })
            .unwrap_or(detected_exec);
        let args = req
            .args
            .as_ref()
            .filter(|a| !a.is_empty())
            .cloned()
            .unwrap_or(detected_args);

        let name = req
            .target_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&server_id_clean)
            .to_string();

        let server_cfg = ServerConfig {
            id: server_id_clean.clone(),
            name,
            working_dir: dest_dir.to_string_lossy().into_owned(),
            executable,
            args,
            auto_restart: req.auto_restart.unwrap_or(false),
            loader: req.loader.clone(),
            version: req.version.clone(),
            port: req.port,
        };

        state
            .processes
            .add_server(server_cfg)
            .await
            .context("failed registering transferred server")?;
    }

    let final_bytes = bytes_counter.load(Ordering::Relaxed);
    let final_files = files_counter.load(Ordering::Relaxed);
    update_transfer(&state.transfers, &transfer_id, |st| {
        st.state = TransferState::Completed;
        st.bytes_transferred = final_bytes;
        st.files_transferred = final_files;
        st.message = format!(
            "Transfer complete ({final_files} file(s), {final_bytes} byte(s))"
        );
    })
    .await;

    Ok(())
}

/// `POST /agent/servers/transfer/pull`
pub async fn pull_transfer(
    State(state): State<AppState>,
    Json(req): Json<TransferPullRequest>,
) -> impl IntoResponse {
    let transfer_id = if req.transfer_id.trim().is_empty() {
        uuid::Uuid::new_v4().to_string()
    } else {
        req.transfer_id.trim().to_string()
    };

    let initial = TransferStatus {
        id: transfer_id.clone(),
        source_node_id: String::new(),
        source_server_id: String::new(),
        target_node_id: String::new(),
        target_server_id: req.target_server_id.clone(),
        source_path: req.target_subpath.clone().unwrap_or_default(),
        delete_source: false,
        state: TransferState::Queued,
        bytes_transferred: 0,
        files_transferred: 0,
        message: "Queued transfer".to_string(),
    };

    {
        let mut guard = state.transfers.write().await;
        guard.insert(transfer_id.clone(), initial.clone());
    }

    let job_state = state.clone();
    let job_id = transfer_id.clone();
    tokio::spawn(async move {
        if let Err(err) = run_pull_job(job_state.clone(), job_id.clone(), req).await {
            tracing::error!("Transfer '{job_id}' failed: {err:#}");
            update_transfer(&job_state.transfers, &job_id, |st| {
                st.state = TransferState::Failed;
                st.message = format!("{err:#}");
            })
            .await;
        }
    });

    (StatusCode::ACCEPTED, Json(initial))
}

/// `GET /agent/transfers/{transfer_id}`
pub async fn get_transfer(
    State(state): State<AppState>,
    AxumPath(transfer_id): AxumPath<String>,
) -> impl IntoResponse {
    let guard = state.transfers.read().await;
    match guard.get(&transfer_id) {
        Some(status) => (StatusCode::OK, Json(status.clone())).into_response(),
        None => api_err(
            StatusCode::NOT_FOUND,
            format!("Unknown transfer '{transfer_id}'"),
        ),
    }
}
