//! Static asset serving via `rust-embed`, with optional `CONTROLLER_STATIC_DIR` disk fallback.

use std::path::{Component, Path, PathBuf};

use axum::{
    body::Body,
    http::{header, HeaderValue, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use rust_embed::RustEmbed;

#[derive(RustEmbed)]
#[folder = "static/"]
struct StaticAssets;

fn response_with_mime(path: &str, bytes: Vec<u8>) -> Response {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    let mut resp = Response::new(Body::from(bytes));
    *resp.status_mut() = StatusCode::OK;
    if let Ok(val) = HeaderValue::from_str(mime.as_ref()) {
        resp.headers_mut().insert(header::CONTENT_TYPE, val);
    }
    resp
}

fn sanitize_rel_asset_path(uri_path: &str) -> Option<String> {
    let trimmed = uri_path.trim_start_matches('/');
    let rel = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(_) | Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(rel.to_string())
}

/// Serve static HTML, CSS, JS, and media assets with proper MIME `Content-Type` headers.
pub async fn serve_static(uri: Uri) -> impl IntoResponse {
    let Some(rel_path) = sanitize_rel_asset_path(uri.path()) else {
        return (StatusCode::BAD_REQUEST, "Invalid asset path").into_response();
    };

    if let Ok(dir) = std::env::var("CONTROLLER_STATIC_DIR") {
        let trimmed_dir = dir.trim();
        if !trimmed_dir.is_empty() {
            let disk_path = PathBuf::from(trimmed_dir).join(&rel_path);
            if let Ok(bytes) = tokio::fs::read(&disk_path).await {
                return response_with_mime(&rel_path, bytes);
            }
        }
    }

    match StaticAssets::get(&rel_path) {
        Some(content) => response_with_mime(&rel_path, content.data.into_owned()),
        None => (StatusCode::NOT_FOUND, "Not Found").into_response(),
    }
}
