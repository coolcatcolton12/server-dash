//! Sandboxed file manager endpoints with strict canonical path traversal protection.

use std::path::{Component, Path, PathBuf};

use axum::{
    extract::{Multipart, Path as AxumPath, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::Deserialize;
use shared::{
    ApiError, FileEntry, FileListResponse, FileReadResponse, FileUploadResponse, FileWriteRequest,
    MkdirRequest,
};

use crate::AppState;

type ApiResult<T> = Result<T, (StatusCode, Json<ApiError>)>;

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
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, format!("Unknown server '{server_id}'")))?;
    server
        .ensure_working_dir()
        .await
        .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")))?;
    Ok(server.working_dir().to_path_buf())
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
    while let Some(field) = multipart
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

        let data = field
            .bytes()
            .await
            .map_err(|e| api_err(StatusCode::BAD_REQUEST, format!("Failed reading upload: {e}")))?;
        tokio::fs::write(&dest, &data)
            .await
            .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Failed saving upload: {e}")))?;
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
