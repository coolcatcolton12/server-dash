//! Sandboxed file manager endpoints with strict canonical path traversal protection.

use std::io::Read;
use std::path::{Component, Path, PathBuf};

use axum::{
    extract::{Multipart, Path as AxumPath, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use futures_util::StreamExt;
use serde::Deserialize;
use sha1::{Digest, Sha1};
use shared::{
    ApiError, DownloadUrlRequest, FileEntry, FileHashEntry, FileListResponse, FileReadResponse,
    FileUploadResponse, FileWriteRequest, MkdirRequest, RenameFileRequest, ZipUploadResponse,
};
use tokio::io::AsyncWriteExt;

use crate::AppState;

pub type ApiResult<T> = Result<T, (StatusCode, Json<ApiError>)>;

#[derive(Debug, Deserialize)]
pub struct PathQuery {
    #[serde(default)]
    pub path: String,
}

fn api_err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (status, Json(ApiError::new(msg)))
}

/// Strictly validate and resolve `rel_path` inside `working_dir`.
///
/// Rejects `..`, drive prefixes, rooted paths, and symlinks escaping `canonical_working_dir`.
pub fn resolve_sandboxed_path(
    working_dir: &Path,
    rel_path: &str,
    must_exist: bool,
) -> ApiResult<(PathBuf, PathBuf)> {
    let canonical_root = std::fs::canonicalize(working_dir).map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to access working directory: {e}"),
        )
    })?;

    // Normalize separators for consistent cross-platform checking.
    let normalized = rel_path.replace('\\', "/");
    let trimmed = normalized.trim_start_matches('/');

    // Reject Windows drive-letter absolute paths like "C:/..." or "C:foo".
    if trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':' && trimmed.as_bytes()[0].is_ascii_alphabetic() {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    let mut clean_segments = Vec::new();
    for comp in Path::new(trimmed).components() {
        match comp {
            Component::CurDir => {}
            Component::Normal(seg) => clean_segments.push(seg.to_os_string()),
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(api_err(
                    StatusCode::FORBIDDEN,
                    "Path traversal is not allowed",
                ));
            }
        }
    }

    let mut candidate = canonical_root.clone();
    for seg in &clean_segments {
        candidate.push(seg);
    }

    if must_exist {
        let canonical_target = std::fs::canonicalize(&candidate).map_err(|_| {
            api_err(StatusCode::NOT_FOUND, format!("Path not found: {rel_path}"))
        })?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
        }
        return Ok((canonical_root, canonical_target));
    }

    if candidate.exists() {
        let canonical_target = std::fs::canonicalize(&candidate).map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to resolve path: {e}"),
            )
        })?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
        }
        return Ok((canonical_root, canonical_target));
    }

    // Walk up until we find the deepest existing ancestor, canonicalize it, and verify containment.
    let mut existing = candidate.clone();
    let mut missing = Vec::new();
    while !existing.exists() {
        let name = existing
            .file_name()
            .ok_or_else(|| api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"))?
            .to_os_string();
        missing.push(name);
        if !existing.pop() {
            return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
        }
    }

    let canonical_existing = std::fs::canonicalize(&existing).map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to resolve parent directory: {e}"),
        )
    })?;
    if !canonical_existing.starts_with(&canonical_root) {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    let mut target = canonical_existing;
    for seg in missing.into_iter().rev() {
        target.push(seg);
    }
    if !target.starts_with(&canonical_root) {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    Ok((canonical_root, target))
}

fn format_display_path(raw: &str) -> String {
    raw.replace('\\', "/").trim_matches('/').to_string()
}

fn sanitize_upload_filename(raw: &str) -> ApiResult<String> {
    let normalized = raw.replace('\\', "/");
    let base = normalized.rsplit('/').next().unwrap_or("");
    let mut comps = Path::new(base).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(name)), None) => {
            let s = name.to_string_lossy().into_owned();
            if s.is_empty() || s == "." || s == ".." {
                Err(api_err(StatusCode::BAD_REQUEST, "Invalid upload filename"))
            } else {
                Ok(s)
            }
        }
        _ => Err(api_err(StatusCode::BAD_REQUEST, "Invalid upload filename")),
    }
}

async fn get_working_dir(state: &AppState, server_id: &str) -> ApiResult<PathBuf> {
    let server = state
        .processes
        .get(server_id)
        .await
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, format!("Unknown server '{server_id}'")))?;
    server
        .ensure_working_dir()
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")))?;
    Ok(server.working_dir().await)
}

/// `GET /agent/servers/{server_id}/files?path=`
pub async fn list_files(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
) -> ApiResult<Json<FileListResponse>> {
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (_, target) = resolve_sandboxed_path(&working_dir, &query.path, true)?;

    let meta = tokio::fs::metadata(&target)
        .await
        .map_err(|e| api_err(StatusCode::NOT_FOUND, format!("Cannot access path: {e}")))?;
    if !meta.is_dir() {
        return Err(api_err(StatusCode::BAD_REQUEST, "Target path is not a directory"));
    }

    let mut read_dir = tokio::fs::read_dir(&target)
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to read directory: {e}")))?;

    let mut entries = Vec::new();
    while let Some(entry) = read_dir
        .next_entry()
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Directory read error: {e}")))?
    {
        let name = entry.file_name().to_string_lossy().into_owned();
        let entry_meta = entry.metadata().await.ok();
        let is_dir = entry_meta.as_ref().map(|m| m.is_dir()).unwrap_or(false);
        let size_bytes = if is_dir {
            0
        } else {
            entry_meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        let modified = entry_meta
            .and_then(|m| m.modified().ok())
            .map(|st| DateTime::<Utc>::from(st).to_rfc3339());

        entries.push(FileEntry {
            name,
            is_dir,
            size_bytes,
            modified,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(Json(FileListResponse {
        path: format_display_path(&query.path),
        entries,
    }))
}

/// `GET /agent/servers/{server_id}/files/read?path=`
pub async fn read_file(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
) -> ApiResult<Json<FileReadResponse>> {
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (_, target) = resolve_sandboxed_path(&working_dir, &query.path, true)?;

    let meta = tokio::fs::metadata(&target)
        .await
        .map_err(|e| api_err(StatusCode::NOT_FOUND, format!("Cannot access file: {e}")))?;
    if !meta.is_file() {
        return Err(api_err(StatusCode::BAD_REQUEST, "Target path is not a file"));
    }

    let bytes = tokio::fs::read(&target)
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to read file: {e}")))?;
    let content = String::from_utf8(bytes)
        .map_err(|_| api_err(StatusCode::UNSUPPORTED_MEDIA_TYPE, "File is not valid UTF-8 text"))?;

    Ok(Json(FileReadResponse {
        path: format_display_path(&query.path),
        content,
    }))
}

/// `POST /agent/servers/{server_id}/files/write`
pub async fn write_file(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Json(body): Json<FileWriteRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    if body.path.trim().is_empty() {
        return Err(api_err(StatusCode::BAD_REQUEST, "File path is required"));
    }
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, target) = resolve_sandboxed_path(&working_dir, &body.path, false)?;
    if target == root {
        return Err(api_err(StatusCode::BAD_REQUEST, "Cannot overwrite root directory"));
    }

    if let Some(parent) = target.parent() {
        if !parent.starts_with(&root) {
            return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
        }
        tokio::fs::create_dir_all(parent).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to create parent directories: {e}"),
            )
        })?;
    }

    tokio::fs::write(&target, body.content.as_bytes())
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Failed to write file: {e}")))?;

    Ok(Json(serde_json::json!({
        "ok": true,
        "path": format_display_path(&body.path)
    })))
}

/// `POST /agent/servers/{server_id}/files/upload?path=`
pub async fn upload_files(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
    mut multipart: Multipart,
) -> ApiResult<Json<FileUploadResponse>> {
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, target_dir) = resolve_sandboxed_path(&working_dir, &query.path, true)?;

    let meta = tokio::fs::metadata(&target_dir)
        .await
        .map_err(|e| api_err(StatusCode::NOT_FOUND, format!("Target directory missing: {e}")))?;
    if !meta.is_dir() {
        return Err(api_err(StatusCode::BAD_REQUEST, "Upload target must be a directory"));
    }

    let mut uploaded = Vec::new();
    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("Invalid multipart body: {e}")))?
    {
        let raw_name = match field.file_name() {
            Some(n) if !n.trim().is_empty() => n.to_string(),
            _ => continue,
        };
        let filename = sanitize_upload_filename(&raw_name)?;
        let dest = target_dir.join(&filename);
        if !dest.starts_with(&root) {
            return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
        }

        let mut file = tokio::fs::File::create(&dest).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating upload file: {e}"),
            )
        })?;

        loop {
            match field.chunk().await {
                Ok(Some(chunk)) => {
                    if let Err(e) = file.write_all(&chunk).await {
                        drop(file);
                        let _ = tokio::fs::remove_file(&dest).await;
                        return Err(api_err(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            format!("Failed writing upload chunk: {e}"),
                        ));
                    }
                }
                Ok(None) => break,
                Err(e) => {
                    drop(file);
                    let _ = tokio::fs::remove_file(&dest).await;
                    return Err(api_err(
                        StatusCode::BAD_REQUEST,
                        format!("Failed reading upload chunk: {e}"),
                    ));
                }
            }
        }

        file.flush().await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed flushing upload file: {e}"),
            )
        })?;
        uploaded.push(filename);
    }

    Ok(Json(FileUploadResponse { uploaded }))
}

/// `DELETE /agent/servers/{server_id}/files?path=`
pub async fn delete_path(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
) -> ApiResult<Json<serde_json::Value>> {
    if query.path.trim().is_empty() {
        return Err(api_err(StatusCode::BAD_REQUEST, "Path is required"));
    }
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, target) = resolve_sandboxed_path(&working_dir, &query.path, true)?;
    if target == root {
        return Err(api_err(StatusCode::FORBIDDEN, "Cannot delete server working directory"));
    }

    let meta = tokio::fs::metadata(&target)
        .await
        .map_err(|e| api_err(StatusCode::NOT_FOUND, format!("Cannot access path: {e}")))?;
    if meta.is_dir() {
        tokio::fs::remove_dir(&target).await.map_err(|e| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("Failed to delete directory (must be empty): {e}"),
            )
        })?;
    } else {
        tokio::fs::remove_file(&target).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to delete file: {e}"),
            )
        })?;
    }

    Ok(Json(serde_json::json!({
        "ok": true,
        "path": format_display_path(&query.path)
    })))
}

/// `POST /agent/servers/{server_id}/files/mkdir`
pub async fn mkdir(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Json(body): Json<MkdirRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    if body.path.trim().is_empty() {
        return Err(api_err(StatusCode::BAD_REQUEST, "Directory path is required"));
    }
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, target) = resolve_sandboxed_path(&working_dir, &body.path, false)?;
    if !target.starts_with(&root) {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    tokio::fs::create_dir_all(&target).await.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to create directory: {e}"),
        )
    })?;

    Ok(Json(serde_json::json!({
        "ok": true,
        "path": format_display_path(&body.path)
    })))
}

/// `POST /agent/servers/{server_id}/files/rename`
pub async fn rename_path(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Json(body): Json<RenameFileRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    if body.from.trim().is_empty() || body.to.trim().is_empty() {
        return Err(api_err(
            StatusCode::BAD_REQUEST,
            "Both 'from' and 'to' paths are required",
        ));
    }

    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, from_target) = resolve_sandboxed_path(&working_dir, &body.from, true)?;
    let (_, to_target) = resolve_sandboxed_path(&working_dir, &body.to, false)?;

    if from_target == root || to_target == root {
        return Err(api_err(
            StatusCode::FORBIDDEN,
            "Cannot rename server root directory",
        ));
    }

    if let Some(parent) = to_target.parent() {
        if !parent.starts_with(&root) {
            return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
        }
        tokio::fs::create_dir_all(parent).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to create parent directories: {e}"),
            )
        })?;
    }

    tokio::fs::rename(&from_target, &to_target)
        .await
        .map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to rename path: {e}"),
            )
        })?;

    Ok(Json(serde_json::json!({
        "ok": true,
        "from": format_display_path(&body.from),
        "to": format_display_path(&body.to),
    })))
}

fn parse_safe_zip_entry_components(
    raw_name: &str,
    enclosed: Option<PathBuf>,
) -> ApiResult<Vec<std::ffi::OsString>> {
    let normalized = raw_name.replace('\\', "/");
    if normalized.starts_with('/')
        || (normalized.len() >= 2
            && normalized.as_bytes()[1] == b':'
            && normalized.as_bytes()[0].is_ascii_alphabetic())
    {
        return Err(api_err(
            StatusCode::FORBIDDEN,
            format!("Unsafe zip entry path: {raw_name}"),
        ));
    }

    if enclosed.is_none() {
        return Err(api_err(
            StatusCode::FORBIDDEN,
            format!("Unsafe zip entry path: {raw_name}"),
        ));
    }

    let mut comps = Vec::new();
    for part in normalized.split('/') {
        if part.is_empty() || part == "." {
            continue;
        }
        if part == ".." {
            return Err(api_err(
                StatusCode::FORBIDDEN,
                format!("Zip entry escapes target directory: {raw_name}"),
            ));
        }
        comps.push(std::ffi::OsString::from(part));
    }

    Ok(comps)
}

/// Safely extract a zip archive into `dest_dir`, rejecting zip-slip entries and
/// stripping a single redundant top-level wrapper directory if present.
pub fn extract_zip_safe(zip_path: &Path, dest_dir: &Path) -> ApiResult<usize> {
    std::fs::create_dir_all(dest_dir).map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to create extraction directory: {e}"),
        )
    })?;
    let canonical_dest = std::fs::canonicalize(dest_dir).map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to canonicalize extraction directory: {e}"),
        )
    })?;

    let file = std::fs::File::open(zip_path).map_err(|e| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!("Failed to open zip archive: {e}"),
        )
    })?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("Invalid zip archive: {e}")))?;

    let mut entries: Vec<(usize, Vec<std::ffi::OsString>, bool)> = Vec::with_capacity(archive.len());
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(|e| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("Failed reading zip entry: {e}"),
            )
        })?;
        if entry.is_symlink() {
            return Err(api_err(
                StatusCode::FORBIDDEN,
                format!("Symlinks are not permitted in zip archives: {}", entry.name()),
            ));
        }
        let comps = parse_safe_zip_entry_components(entry.name(), entry.enclosed_name())?;
        let is_dir = entry.is_dir();
        entries.push((i, comps, is_dir));
    }

    // Detect if all non-empty entries share a single top-level directory component.
    let mut common_top: Option<std::ffi::OsString> = None;
    let mut valid_wrapper = true;
    for (_, comps, is_dir) in &entries {
        if comps.is_empty() {
            continue;
        }
        if comps.len() == 1 && !*is_dir {
            valid_wrapper = false;
            break;
        }
        match &common_top {
            None => common_top = Some(comps[0].clone()),
            Some(first) if first != &comps[0] => {
                valid_wrapper = false;
                break;
            }
            _ => {}
        }
    }
    let strip_wrapper = valid_wrapper && common_top.is_some();

    let mut extracted_files = 0usize;
    for (idx, comps, is_dir) in entries {
        let rel_comps = if strip_wrapper {
            if comps.len() <= 1 {
                continue;
            }
            &comps[1..]
        } else {
            if comps.is_empty() {
                continue;
            }
            &comps[..]
        };

        let mut target = canonical_dest.clone();
        for seg in rel_comps {
            target.push(seg);
        }
        if !target.starts_with(&canonical_dest) {
            return Err(api_err(
                StatusCode::FORBIDDEN,
                "Extracted path escapes destination directory",
            ));
        }

        if is_dir {
            std::fs::create_dir_all(&target).map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed creating directory '{}': {e}", target.display()),
                )
            })?;
            let canonical_target = std::fs::canonicalize(&target).map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed verifying directory '{}': {e}", target.display()),
                )
            })?;
            if !canonical_target.starts_with(&canonical_dest) {
                return Err(api_err(
                    StatusCode::FORBIDDEN,
                    "Extracted directory escapes destination directory",
                ));
            }
            continue;
        }

        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed creating parent directory: {e}"),
                )
            })?;
            let canonical_parent = std::fs::canonicalize(parent).map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed verifying parent directory: {e}"),
                )
            })?;
            if !canonical_parent.starts_with(&canonical_dest) {
                return Err(api_err(
                    StatusCode::FORBIDDEN,
                    "Extracted file escapes destination directory",
                ));
            }
        }

        let mut entry = archive.by_index(idx).map_err(|e| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("Failed reading zip entry: {e}"),
            )
        })?;
        #[cfg(unix)]
        let unix_mode = entry.unix_mode();

        let mut out_file = std::fs::File::create(&target).map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating extracted file: {e}"),
            )
        })?;
        std::io::copy(&mut entry, &mut out_file).map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed extracting file: {e}"),
            )
        })?;

        #[cfg(unix)]
        if let Some(mode) = unix_mode {
            use std::os::unix::fs::PermissionsExt;
            let perm = (mode & 0o777) | 0o600;
            let _ = std::fs::set_permissions(&target, std::fs::Permissions::from_mode(perm));
        }

        extracted_files += 1;
    }

    Ok(extracted_files)
}

/// `POST /agent/servers/{server_id}/files/upload-zip?path=`
pub async fn upload_zip(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
    mut multipart: Multipart,
) -> ApiResult<Json<ZipUploadResponse>> {
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, dest_dir) = resolve_sandboxed_path(&working_dir, &query.path, false)?;
    if !dest_dir.starts_with(&root) {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    if tokio::fs::try_exists(&dest_dir).await.unwrap_or(false) {
        let meta = tokio::fs::metadata(&dest_dir).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed checking target directory: {e}"),
            )
        })?;
        if !meta.is_dir() {
            return Err(api_err(
                StatusCode::BAD_REQUEST,
                "Zip extraction target must be a directory",
            ));
        }
    } else {
        tokio::fs::create_dir_all(&dest_dir).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating extraction directory: {e}"),
            )
        })?;
    }

    let tmp_path = std::env::temp_dir().join(format!(
        "server-dash-upload-{}.zip",
        uuid::Uuid::new_v4()
    ));

    let mut found_zip = false;
    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("Invalid multipart body: {e}")))?
    {
        if !(field.file_name().is_some() || field.name() == Some("file")) {
            continue;
        }
        found_zip = true;

        let stream_res: ApiResult<()> = async {
            let mut tmp_file = tokio::fs::File::create(&tmp_path).await.map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed creating temp zip file: {e}"),
                )
            })?;
            while let Some(chunk) = field.chunk().await.map_err(|e| {
                api_err(
                    StatusCode::BAD_REQUEST,
                    format!("Failed reading zip upload chunk: {e}"),
                )
            })? {
                tmp_file.write_all(&chunk).await.map_err(|e| {
                    api_err(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Failed writing temp zip file: {e}"),
                    )
                })?;
            }
            tmp_file.flush().await.map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed flushing temp zip file: {e}"),
                )
            })?;
            Ok(())
        }
        .await;

        if let Err(err) = stream_res {
            let _ = tokio::fs::remove_file(&tmp_path).await;
            return Err(err);
        }
        break;
    }

    if !found_zip {
        return Err(api_err(
            StatusCode::BAD_REQUEST,
            "No zip archive field provided in multipart body",
        ));
    }

    let tmp_for_extract = tmp_path.clone();
    let dest_for_extract = dest_dir.clone();
    let extract_res = tokio::task::spawn_blocking(move || {
        extract_zip_safe(&tmp_for_extract, &dest_for_extract)
    })
    .await;

    let _ = tokio::fs::remove_file(&tmp_path).await;

    let extracted_files = extract_res.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Zip extraction task failed: {e}"),
        )
    })??;

    Ok(Json(ZipUploadResponse {
        ok: true,
        extracted_files,
        path: format_display_path(&query.path),
    }))
}

/// `POST /agent/servers/{server_id}/files/download-url`
pub async fn download_from_url(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Json(body): Json<DownloadUrlRequest>,
) -> ApiResult<Json<serde_json::Value>> {
    let url = body.url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err(api_err(
            StatusCode::BAD_REQUEST,
            "Download URL must start with http:// or https://",
        ));
    }

    let filename = sanitize_upload_filename(&body.filename)?;
    let working_dir = get_working_dir(&state, &server_id).await?;
    let (root, dest_dir) = resolve_sandboxed_path(&working_dir, &body.dest_dir, false)?;
    if !dest_dir.starts_with(&root) {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    if tokio::fs::try_exists(&dest_dir).await.unwrap_or(false) {
        let meta = tokio::fs::metadata(&dest_dir).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed checking destination directory: {e}"),
            )
        })?;
        if !meta.is_dir() {
            return Err(api_err(
                StatusCode::BAD_REQUEST,
                "Destination path must be a directory",
            ));
        }
    } else {
        tokio::fs::create_dir_all(&dest_dir).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating destination directory: {e}"),
            )
        })?;
    }

    let dest_file = dest_dir.join(&filename);
    if !dest_file.starts_with(&root) {
        return Err(api_err(StatusCode::FORBIDDEN, "Path escapes server sandbox"));
    }

    let client = reqwest::Client::builder()
        .user_agent("ServerDash/0.1")
        .build()
        .map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed building HTTP client: {e}"),
            )
        })?;

    let resp = client.get(url).send().await.map_err(|e| {
        api_err(
            StatusCode::BAD_GATEWAY,
            format!("Failed downloading URL: {e}"),
        )
    })?;

    if !resp.status().is_success() {
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("Remote server returned HTTP {}", resp.status()),
        ));
    }

    let mut file = tokio::fs::File::create(&dest_file).await.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed creating destination file: {e}"),
        )
    })?;

    let mut stream = resp.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = tokio::fs::remove_file(&dest_file).await;
                return Err(api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Failed reading download stream: {e}"),
                ));
            }
        };
        if let Err(e) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(&dest_file).await;
            return Err(api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed writing downloaded file: {e}"),
            ));
        }
    }

    file.flush().await.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed flushing downloaded file: {e}"),
        )
    })?;

    let dir_display = format_display_path(&body.dest_dir);
    let rel_path = if dir_display.is_empty() {
        filename.clone()
    } else {
        format!("{dir_display}/{filename}")
    };

    Ok(Json(serde_json::json!({
        "ok": true,
        "path": rel_path,
        "filename": filename,
    })))
}

fn compute_jar_hashes(dir: &Path) -> ApiResult<Vec<FileHashEntry>> {
    let read_dir = std::fs::read_dir(dir).map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to read directory: {e}"),
        )
    })?;

    let mut buf = vec![0u8; 64 * 1024];
    let mut entries = Vec::new();

    for entry_res in read_dir {
        let entry = entry_res.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Directory read error: {e}"),
            )
        })?;
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }

        let filename = entry.file_name().to_string_lossy().into_owned();
        let lower = filename.to_ascii_lowercase();
        if !lower.ends_with(".jar") && !lower.ends_with(".jar.disabled") {
            continue;
        }
        let disabled = lower.ends_with(".disabled");

        let mut file = std::fs::File::open(entry.path()).map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to open '{filename}' for hashing: {e}"),
            )
        })?;
        let mut hasher = Sha1::new();
        loop {
            let n = file.read(&mut buf).map_err(|e| {
                api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed reading '{filename}' for hashing: {e}"),
                )
            })?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
        }

        entries.push(FileHashEntry {
            filename,
            sha1: hex::encode(hasher.finalize()),
            size_bytes: meta.len(),
            disabled,
        });
    }

    entries.sort_by(|a, b| {
        a.filename
            .to_lowercase()
            .cmp(&b.filename.to_lowercase())
            .then_with(|| a.filename.cmp(&b.filename))
    });

    Ok(entries)
}

/// `GET /agent/servers/{server_id}/files/hashes?path=mods`
pub async fn hash_files(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<PathQuery>,
) -> ApiResult<Json<Vec<FileHashEntry>>> {
    let working_dir = get_working_dir(&state, &server_id).await?;
    let folder = if query.path.trim().is_empty() {
        "mods"
    } else {
        query.path.trim()
    };

    let (_, target) = resolve_sandboxed_path(&working_dir, folder, false)?;
    let Ok(meta) = tokio::fs::metadata(&target).await else {
        return Ok(Json(Vec::new()));
    };
    if !meta.is_dir() {
        return Ok(Json(Vec::new()));
    }

    let target_dir = target.clone();
    let entries = tokio::task::spawn_blocking(move || compute_jar_hashes(&target_dir))
        .await
        .map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Hashing task failed: {e}"),
            )
        })??;

    Ok(Json(entries))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn rejects_parent_traversal_and_absolute_paths() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("configs")).unwrap();
        std::fs::write(dir.path().join("configs/server.properties"), "motd=hi").unwrap();

        assert!(resolve_sandboxed_path(dir.path(), "../secret.txt", false).is_err());
        assert!(resolve_sandboxed_path(dir.path(), "configs/../../etc/passwd", false).is_err());
        assert!(resolve_sandboxed_path(dir.path(), "configs\\..\\..\\windows", false).is_err());
        assert!(resolve_sandboxed_path(dir.path(), "C:/Windows/System32", false).is_err());

        let (root, ok_existing) =
            resolve_sandboxed_path(dir.path(), "configs/server.properties", true).unwrap();
        assert!(ok_existing.starts_with(&root));

        let (root, ok_new) =
            resolve_sandboxed_path(dir.path(), "plugins/new/config.yml", false).unwrap();
        assert!(ok_new.starts_with(&root));
        assert!(ok_new.ends_with(Path::new("plugins").join("new").join("config.yml")));
    }

    #[test]
    fn sanitizes_upload_filenames() {
        assert_eq!(sanitize_upload_filename("plugin.jar").unwrap(), "plugin.jar");
        assert_eq!(
            sanitize_upload_filename("../../evil/plugin.jar").unwrap(),
            "plugin.jar"
        );
        assert!(sanitize_upload_filename("..").is_err());
        assert!(sanitize_upload_filename(".").is_err());
    }

    #[test]
    fn extract_zip_safe_rejects_zip_slip_and_strips_single_wrapper() {
        let tmp = tempfile::tempdir().unwrap();

        // 1. Zip-slip entry must be rejected without writing outside dest.
        let evil_zip = tmp.path().join("evil.zip");
        {
            let f = std::fs::File::create(&evil_zip).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("../evil.txt", opts).unwrap();
            zw.write_all(b"pwned").unwrap();
            zw.finish().unwrap();
        }
        let evil_dest = tmp.path().join("evil_dest");
        assert!(extract_zip_safe(&evil_zip, &evil_dest).is_err());
        assert!(!tmp.path().join("evil.txt").exists());

        // 2. Single wrapper directory must be stripped cleanly.
        let wrapped_zip = tmp.path().join("wrapped.zip");
        {
            let f = std::fs::File::create(&wrapped_zip).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            zw.add_directory("modpack/", opts).unwrap();
            zw.start_file("modpack/manifest.json", opts).unwrap();
            zw.write_all(b"{}").unwrap();
            zw.start_file("modpack/mods/test.jar", opts).unwrap();
            zw.write_all(b"jarbytes").unwrap();
            zw.finish().unwrap();
        }
        let wrapped_dest = tmp.path().join("wrapped_dest");
        let count = extract_zip_safe(&wrapped_zip, &wrapped_dest).unwrap();
        assert_eq!(count, 2);
        assert!(wrapped_dest.join("manifest.json").is_file());
        assert!(wrapped_dest.join("mods/test.jar").is_file());
        assert!(!wrapped_dest.join("modpack").exists());
    }

    #[test]
    fn computes_sha1_for_jar_and_disabled_jar_only() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join("z-mod.jar"), b"hello").unwrap();
        std::fs::write(tmp.path().join("a-mod.jar.disabled"), b"world").unwrap();
        std::fs::write(tmp.path().join("readme.txt"), b"ignore").unwrap();
        std::fs::create_dir_all(tmp.path().join("subdir.jar")).unwrap();

        let entries = compute_jar_hashes(tmp.path()).unwrap();
        assert_eq!(entries.len(), 2);

        assert_eq!(entries[0].filename, "a-mod.jar.disabled");
        assert!(entries[0].disabled);
        assert_eq!(entries[0].size_bytes, 5);
        assert_eq!(entries[0].sha1, "7c211433f02071597741e6ff5a8ea34789abbf43");

        assert_eq!(entries[1].filename, "z-mod.jar");
        assert!(!entries[1].disabled);
        assert_eq!(entries[1].size_bytes, 5);
        assert_eq!(entries[1].sha1, "aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d");
    }
}
