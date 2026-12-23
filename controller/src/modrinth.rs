//! Modrinth mod/plugin search, direct installation, and game loader version lookups.

use std::time::Duration;

use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::Deserialize;
use shared::{
    ApiError, DownloadUrlRequest, ModrinthInstallRequest, ModrinthInstallResponse, ModrinthProject,
};

use crate::state::AppState;

const USER_AGENT: &str = "ServerDash/0.1 (github.com/coolcatcolton12/server-dash)";
const EXTERNAL_TIMEOUT: Duration = Duration::from_secs(15);
const AGENT_DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Deserialize)]
pub struct ModrinthSearchQuery {
    #[serde(default)]
    pub q: String,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: u32,
}

fn default_limit() -> u32 {
    20
}

#[derive(Debug, Deserialize)]
struct ModrinthSearchResponse {
    #[serde(default)]
    hits: Vec<ModrinthSearchHit>,
}

#[derive(Debug, Deserialize)]
struct ModrinthSearchHit {
    project_id: String,
    slug: String,
    title: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    icon_url: Option<String>,
    #[serde(default)]
    downloads: u64,
    #[serde(default)]
    author: String,
    #[serde(default)]
    categories: Vec<String>,
    #[serde(default)]
    versions: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct ModrinthVersion {
    version_number: String,
    #[serde(default)]
    files: Vec<ModrinthFile>,
}

#[derive(Debug, Deserialize)]
struct ModrinthFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
}

#[derive(Debug, Deserialize)]
struct MojangManifest {
    versions: Vec<MojangVersionEntry>,
}

#[derive(Debug, Deserialize)]
struct MojangVersionEntry {
    id: String,
    #[serde(rename = "type")]
    version_type: String,
}

#[derive(Debug, Deserialize)]
struct PaperProjectResponse {
    versions: Vec<String>,
}

#[derive(Debug, Deserialize)]
struct FabricGameVersion {
    version: String,
    stable: bool,
}

#[derive(Debug, Deserialize)]
struct GithubRelease {
    tag_name: String,
}

fn api_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ApiError::new(msg))).into_response()
}

/// `GET /api/modrinth/search?q=&loader=&version=&limit=20`
pub async fn search_mods(
    State(state): State<AppState>,
    Query(query): Query<ModrinthSearchQuery>,
) -> Response {
    let limit = if query.limit == 0 {
        20
    } else {
        query.limit.min(100)
    };

    let mut facets: Vec<Vec<String>> = Vec::new();
    if let Some(loader) = query
        .loader
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let lower = loader.to_ascii_lowercase();
        if matches!(
            lower.as_str(),
            "fabric" | "forge" | "neoforge" | "paper" | "purpur"
        ) {
            facets.push(vec![format!("categories:{lower}")]);
        }
    }
    if let Some(version) = query
        .version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        facets.push(vec![format!("versions:{version}")]);
    }

    let mut url = format!(
        "https://api.modrinth.com/v2/search?query={}&limit={}",
        urlencoding::encode(query.q.trim()),
        limit
    );
    if !facets.is_empty() {
        if let Ok(facets_json) = serde_json::to_string(&facets) {
            url.push_str("&facets=");
            url.push_str(&urlencoding::encode(&facets_json));
        }
    }

    let resp = match state
        .http
        .get(&url)
        .header(header::USER_AGENT, USER_AGENT)
        .timeout(EXTERNAL_TIMEOUT)
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Failed to query Modrinth search API: {err}"),
            );
        }
    };

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return api_err(
            StatusCode::BAD_GATEWAY,
            format!("Modrinth search returned HTTP {status}: {body}"),
        );
    }

    let parsed: ModrinthSearchResponse = match resp.json().await {
        Ok(data) => data,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Invalid Modrinth search response: {err}"),
            );
        }
    };

    let projects: Vec<ModrinthProject> = parsed
        .hits
        .into_iter()
        .map(|h| ModrinthProject {
            project_id: h.project_id,
            slug: h.slug,
            title: h.title,
            description: h.description,
            icon_url: h.icon_url.filter(|s| !s.is_empty()),
            downloads: h.downloads,
            author: h.author,
            categories: h.categories,
            versions: h.versions,
        })
        .collect();

    Json(projects).into_response()
}

async fn fetch_modrinth_versions(
    client: &reqwest::Client,
    project_id: &str,
    loader: Option<&str>,
    game_version: Option<&str>,
) -> Result<Vec<ModrinthVersion>, Response> {
    let base = format!(
        "https://api.modrinth.com/v2/project/{}/version",
        urlencoding::encode(project_id)
    );

    let mut params: Vec<String> = Vec::new();
    if let Some(l) = loader.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(json) = serde_json::to_string(&[l.to_ascii_lowercase()]) {
            params.push(format!("loaders={}", urlencoding::encode(&json)));
        }
    }
    if let Some(v) = game_version.map(str::trim).filter(|s| !s.is_empty()) {
        if let Ok(json) = serde_json::to_string(&[v]) {
            params.push(format!("game_versions={}", urlencoding::encode(&json)));
        }
    }

    let url = if params.is_empty() {
        base.clone()
    } else {
        format!("{base}?{}", params.join("&"))
    };

    let resp = client
        .get(&url)
        .header(header::USER_AGENT, USER_AGENT)
        .timeout(EXTERNAL_TIMEOUT)
        .send()
        .await
        .map_err(|err| {
            api_err(
                StatusCode::BAD_GATEWAY,
                format!("Failed to query Modrinth versions API: {err}"),
            )
        })?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("Modrinth versions returned HTTP {status}: {body}"),
        ));
    }

    resp.json::<Vec<ModrinthVersion>>().await.map_err(|err| {
        api_err(
            StatusCode::BAD_GATEWAY,
            format!("Invalid Modrinth versions response: {err}"),
        )
    })
}

fn select_jar_file(files: &[ModrinthFile]) -> Option<&ModrinthFile> {
    files
        .iter()
        .find(|f| f.primary && f.filename.to_ascii_lowercase().ends_with(".jar"))
        .or_else(|| {
            files
                .iter()
                .find(|f| f.filename.to_ascii_lowercase().ends_with(".jar"))
        })
        .or_else(|| files.iter().find(|f| f.primary))
        .or_else(|| files.first())
}

/// `POST /api/servers/{node_id}/{server_id}/mods/modrinth`
pub async fn install_mod(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(req): Json<ModrinthInstallRequest>,
) -> Response {
    let Some(node) = state.resolve_node(&node_id).await else {
        return api_err(StatusCode::NOT_FOUND, format!("Unknown node '{node_id}'"));
    };

    let project_id = req.project_id.trim();
    if project_id.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "project_id cannot be empty");
    }

    let loader = req
        .loader
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let game_version = req
        .game_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let mut versions =
        match fetch_modrinth_versions(&state.http, project_id, loader, game_version).await {
            Ok(v) => v,
            Err(resp) => return resp,
        };

    if versions.is_empty() && (loader.is_some() || game_version.is_some()) {
        versions = match fetch_modrinth_versions(&state.http, project_id, None, None).await {
            Ok(v) => v,
            Err(resp) => return resp,
        };
    }

    let Some(selected_version) = versions.into_iter().next() else {
        return api_err(
            StatusCode::NOT_FOUND,
            format!("No versions found on Modrinth for project '{project_id}'"),
        );
    };

    let Some(selected_file) = select_jar_file(&selected_version.files) else {
        return api_err(
            StatusCode::NOT_FOUND,
            format!(
                "No downloadable files found for version '{}'",
                selected_version.version_number
            ),
        );
    };

    let dest_dir = req
        .dest_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| {
            let is_plugin_loader = loader.is_some_and(|l| {
                matches!(
                    l.to_ascii_lowercase().as_str(),
                    "paper" | "purpur" | "spigot" | "bukkit"
                )
            });
            if is_plugin_loader {
                "plugins".to_string()
            } else {
                "mods".to_string()
            }
        });

    let filename = selected_file.filename.clone();
    let download_req = DownloadUrlRequest {
        url: selected_file.url.clone(),
        dest_dir: dest_dir.clone(),
        filename: filename.clone(),
    };

    let agent_url = format!(
        "{}/agent/servers/{}/files/download-url",
        node.url.trim_end_matches('/'),
        urlencoding::encode(&server_id)
    );

    let agent_resp = match state
        .http
        .post(&agent_url)
        .bearer_auth(&node.token)
        .timeout(AGENT_DOWNLOAD_TIMEOUT)
        .json(&download_req)
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Agent unreachable during mod download: {err}"),
            );
        }
    };

    if !agent_resp.status().is_success() {
        let status = StatusCode::from_u16(agent_resp.status().as_u16())
            .unwrap_or(StatusCode::BAD_GATEWAY);
        let body = agent_resp.text().await.unwrap_or_default();
        return api_err(
            status,
            if body.is_empty() {
                format!("Agent download failed with HTTP {status}")
            } else {
                body
            },
        );
    }

    Json(ModrinthInstallResponse {
        ok: true,
        filename,
        dest_dir,
        version_number: selected_version.version_number,
    })
    .into_response()
}

/// `GET /api/loaders/{loader}/versions`
pub async fn loader_versions(
    State(state): State<AppState>,
    Path(loader): Path<String>,
) -> Response {
    let normalized = loader.trim().to_ascii_lowercase();
    match normalized.as_str() {
        "vanilla" | "forge" | "neoforge" => {
            let resp = match state
                .http
                .get("https://piston-meta.mojang.com/mc/game/version_manifest_v2.json")
                .header(header::USER_AGENT, USER_AGENT)
                .timeout(EXTERNAL_TIMEOUT)
                .send()
                .await
            {
                Ok(r) => r,
                Err(err) => {
                    return api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("Failed to fetch Mojang version manifest: {err}"),
                    );
                }
            };

            if !resp.status().is_success() {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Mojang manifest returned HTTP {}", resp.status()),
                );
            }

            let manifest: MojangManifest = match resp.json().await {
                Ok(m) => m,
                Err(err) => {
                    return api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("Invalid Mojang manifest JSON: {err}"),
                    );
                }
            };

            let versions: Vec<String> = manifest
                .versions
                .into_iter()
                .filter(|v| v.version_type == "release")
                .map(|v| v.id)
                .take(30)
                .collect();
            Json(versions).into_response()
        }
        "paper" => {
            let resp = match state
                .http
                .get("https://api.papermc.io/v2/projects/paper")
                .header(header::USER_AGENT, USER_AGENT)
                .timeout(EXTERNAL_TIMEOUT)
                .send()
                .await
            {
                Ok(r) => r,
                Err(err) => {
                    return api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("Failed to fetch PaperMC versions: {err}"),
                    );
                }
            };

            if !resp.status().is_success() {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("PaperMC API returned HTTP {}", resp.status()),
                );
            }

            let parsed: PaperProjectResponse = match resp.json().await {
                Ok(p) => p,
                Err(err) => {
                    return api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("Invalid PaperMC response JSON: {err}"),
                    );
                }
            };

            let versions: Vec<String> = parsed.versions.into_iter().rev().take(30).collect();
            Json(versions).into_response()
        }
        "fabric" => {
            let resp = match state
                .http
                .get("https://meta.fabricmc.net/v2/versions/game")
                .header(header::USER_AGENT, USER_AGENT)
                .timeout(EXTERNAL_TIMEOUT)
                .send()
                .await
            {
                Ok(r) => r,
                Err(err) => {
                    return api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("Failed to fetch Fabric game versions: {err}"),
                    );
                }
            };

            if !resp.status().is_success() {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Fabric Meta API returned HTTP {}", resp.status()),
                );
            }

            let parsed: Vec<FabricGameVersion> = match resp.json().await {
                Ok(p) => p,
                Err(err) => {
                    return api_err(
                        StatusCode::BAD_GATEWAY,
                        format!("Invalid Fabric Meta JSON: {err}"),
                    );
                }
            };

            let versions: Vec<String> = parsed
                .into_iter()
                .filter(|v| v.stable)
                .map(|v| v.version)
                .take(30)
                .collect();
            Json(versions).into_response()
        }
        "horizon" => {
            let resp = state
                .http
                .get("https://api.github.com/repos/Far-Beyond-Dev/Horizon/releases?per_page=10")
                .header(header::USER_AGENT, USER_AGENT)
                .timeout(EXTERNAL_TIMEOUT)
                .send()
                .await;

            if let Ok(r) = resp {
                if r.status().is_success() {
                    if let Ok(releases) = r.json::<Vec<GithubRelease>>().await {
                        let tags: Vec<String> =
                            releases.into_iter().map(|rel| rel.tag_name).collect();
                        if !tags.is_empty() {
                            return Json(tags).into_response();
                        }
                    }
                }
            }

            Json(vec!["latest".to_string()]).into_response()
        }
        "custom" => Json(vec!["latest".to_string()]).into_response(),
        other => api_err(StatusCode::BAD_REQUEST, format!("Unknown loader '{other}'")),
    }
}
