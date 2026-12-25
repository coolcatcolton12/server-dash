//! Modrinth mod/plugin search, direct installation, and game loader version lookups.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use axum::{
    extract::{Path, Query, State},
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use shared::{
    AgentServerInfo, ApiError, DownloadUrlRequest, FileHashEntry, ModUpdateApplyRequest,
    ModUpdateApplyResponse, ModUpdateCheckRequest, ModUpdateCheckResponse, ModUpdateItem,
    ModUpdateStatus, ModrinthInstallRequest, ModrinthInstallResponse, ModrinthProject,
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
    #[serde(default)]
    id: String,
    #[serde(default)]
    project_id: String,
    version_number: String,
    #[serde(default)]
    files: Vec<ModrinthFile>,
}

#[derive(Debug, Deserialize)]
struct ModrinthFileHashes {
    #[serde(default)]
    sha1: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ModrinthFile {
    url: String,
    filename: String,
    #[serde(default)]
    primary: bool,
    #[serde(default)]
    hashes: Option<ModrinthFileHashes>,
}

#[derive(Debug, Serialize)]
struct ModrinthHashLookupRequest {
    hashes: Vec<String>,
    algorithm: &'static str,
}

#[derive(Debug, Serialize)]
struct ModrinthUpdateBatchRequest {
    hashes: Vec<String>,
    algorithm: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    loaders: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    game_versions: Option<Vec<String>>,
}

#[derive(Debug, Deserialize)]
struct ModrinthBatchProject {
    id: String,
    title: String,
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
struct HorizonDistEnvelope {
    payload: String,
}

#[derive(Debug, Deserialize)]
struct HorizonDistPayload {
    #[serde(default)]
    tags: Vec<HorizonDistTag>,
}

#[derive(Debug, Deserialize)]
struct HorizonDistTag {
    tag: String,
    #[serde(default)]
    files: Vec<HorizonDistFile>,
}

#[derive(Debug, Deserialize)]
struct HorizonDistFile {
    name: String,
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
                .get("https://dl.playhorizon.dev/dist/releases.json")
                .header(header::USER_AGENT, USER_AGENT)
                .timeout(EXTERNAL_TIMEOUT)
                .send()
                .await;

            if let Ok(r) = resp {
                if r.status().is_success() {
                    if let Ok(env) = r.json::<HorizonDistEnvelope>().await {
                        if let Ok(decoded) = shared::decode_base64(&env.payload) {
                            if let Ok(payload) =
                                serde_json::from_slice::<HorizonDistPayload>(&decoded)
                            {
                                let tags: Vec<String> = payload
                                    .tags
                                    .into_iter()
                                    .filter(|t| {
                                        !t.tag.starts_with("launcher@")
                                            && !t.tag.starts_with("sdk-")
                                            && t.files.iter().any(|f| {
                                                let lower = f.name.to_ascii_lowercase();
                                                !lower.contains("launcher")
                                                    && !lower.contains("source")
                                                    && (lower.ends_with(".tar.gz")
                                                        || lower.ends_with(".zip"))
                                                    && lower.starts_with("horizon")
                                            })
                                    })
                                    .map(|t| t.tag)
                                    .take(30)
                                    .collect();
                                if !tags.is_empty() {
                                    return Json(tags).into_response();
                                }
                            }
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

async fn resolve_server_defaults(
    state: &AppState,
    base_url: &str,
    token: &str,
    server_id: &str,
) -> (Option<String>, Option<String>) {
    let url = format!("{base_url}/agent/servers");
    let Ok(resp) = state
        .http
        .get(&url)
        .bearer_auth(token)
        .timeout(EXTERNAL_TIMEOUT)
        .send()
        .await
    else {
        return (None, None);
    };
    if !resp.status().is_success() {
        return (None, None);
    }
    let Ok(servers) = resp.json::<Vec<AgentServerInfo>>().await else {
        return (None, None);
    };
    match servers.into_iter().find(|s| s.server_id == server_id) {
        Some(srv) => (srv.loader, srv.version),
        None => (None, None),
    }
}

async fn fetch_modrinth_project_titles(
    client: &reqwest::Client,
    project_ids: &[String],
) -> HashMap<String, String> {
    let mut titles = HashMap::new();
    for chunk in project_ids.chunks(100) {
        let Ok(ids_json) = serde_json::to_string(chunk) else {
            continue;
        };
        let url = format!(
            "https://api.modrinth.com/v2/projects?ids={}",
            urlencoding::encode(&ids_json)
        );
        let Ok(resp) = client
            .get(&url)
            .header(header::USER_AGENT, USER_AGENT)
            .timeout(EXTERNAL_TIMEOUT)
            .send()
            .await
        else {
            continue;
        };
        if !resp.status().is_success() {
            continue;
        }
        if let Ok(projects) = resp.json::<Vec<ModrinthBatchProject>>().await {
            for p in projects {
                titles.insert(p.id, p.title);
            }
        }
    }
    titles
}

/// `POST /api/servers/{node_id}/{server_id}/mods/check-updates`
pub async fn check_mod_updates(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(req): Json<ModUpdateCheckRequest>,
) -> Response {
    let Some(node) = state.resolve_node(&node_id).await else {
        return api_err(StatusCode::NOT_FOUND, format!("Unknown node '{node_id}'"));
    };

    let base_url = node.url.trim_end_matches('/');

    let req_folder = req
        .folder
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let req_loader = req
        .loader
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let req_version = req
        .game_version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let (srv_loader, srv_version) =
        if req_folder.is_none() || req_loader.is_none() || req_version.is_none() {
            resolve_server_defaults(&state, base_url, &node.token, &server_id).await
        } else {
            (None, None)
        };

    let loader = req_loader
        .or(srv_loader)
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    let game_version = req_version
        .or(srv_version)
        .unwrap_or_default()
        .trim()
        .to_string();
    let folder = req_folder.unwrap_or_else(|| {
        if matches!(loader.as_str(), "paper" | "purpur") {
            "plugins".to_string()
        } else {
            "mods".to_string()
        }
    });

    let hashes_url = format!(
        "{}/agent/servers/{}/files/hashes?path={}",
        base_url,
        urlencoding::encode(&server_id),
        urlencoding::encode(&folder)
    );

    let hashes_resp = match state
        .http
        .get(&hashes_url)
        .bearer_auth(&node.token)
        .timeout(EXTERNAL_TIMEOUT)
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Agent unreachable while hashing mods: {err}"),
            );
        }
    };

    if !hashes_resp.status().is_success() {
        let status = StatusCode::from_u16(hashes_resp.status().as_u16())
            .unwrap_or(StatusCode::BAD_GATEWAY);
        let body = hashes_resp.text().await.unwrap_or_default();
        return api_err(
            status,
            if body.is_empty() {
                format!("Agent file hash request failed with HTTP {status}")
            } else {
                body
            },
        );
    }

    let entries: Vec<FileHashEntry> = match hashes_resp.json().await {
        Ok(list) => list,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Invalid file hash response from agent: {err}"),
            );
        }
    };

    if entries.is_empty() {
        return Json(ModUpdateCheckResponse {
            folder,
            loader,
            game_version,
            items: Vec::new(),
        })
        .into_response();
    }

    let mut seen_hashes = HashSet::new();
    let unique_hashes: Vec<String> = entries
        .iter()
        .filter(|e| seen_hashes.insert(e.sha1.clone()))
        .map(|e| e.sha1.clone())
        .collect();

    let lookup_resp = match state
        .http
        .post("https://api.modrinth.com/v2/version_files")
        .header(header::USER_AGENT, USER_AGENT)
        .timeout(EXTERNAL_TIMEOUT)
        .json(&ModrinthHashLookupRequest {
            hashes: unique_hashes,
            algorithm: "sha1",
        })
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Failed to query Modrinth version_files API: {err}"),
            );
        }
    };

    if !lookup_resp.status().is_success() {
        let status = lookup_resp.status();
        let body = lookup_resp.text().await.unwrap_or_default();
        return api_err(
            StatusCode::BAD_GATEWAY,
            format!("Modrinth version_files returned HTTP {status}: {body}"),
        );
    }

    let found_versions: HashMap<String, ModrinthVersion> = match lookup_resp.json().await {
        Ok(map) => map,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Invalid Modrinth version_files response: {err}"),
            );
        }
    };

    let (updates_map, project_titles) = if found_versions.is_empty() {
        (HashMap::new(), HashMap::new())
    } else {
        let found_hashes: Vec<String> = found_versions.keys().cloned().collect();
        let update_req = ModrinthUpdateBatchRequest {
            hashes: found_hashes,
            algorithm: "sha1",
            loaders: (!loader.is_empty()).then(|| vec![loader.clone()]),
            game_versions: (!game_version.is_empty()).then(|| vec![game_version.clone()]),
        };

        let update_resp = match state
            .http
            .post("https://api.modrinth.com/v2/version_files/update")
            .header(header::USER_AGENT, USER_AGENT)
            .timeout(EXTERNAL_TIMEOUT)
            .json(&update_req)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Failed to query Modrinth version_files/update API: {err}"),
                );
            }
        };

        if !update_resp.status().is_success() {
            let status = update_resp.status();
            let body = update_resp.text().await.unwrap_or_default();
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Modrinth version_files/update returned HTTP {status}: {body}"),
            );
        }

        let updates_map: HashMap<String, ModrinthVersion> = match update_resp.json().await {
            Ok(map) => map,
            Err(err) => {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Invalid Modrinth version_files/update response: {err}"),
                );
            }
        };

        let mut seen_projects = HashSet::new();
        let project_ids: Vec<String> = found_versions
            .values()
            .filter(|v| !v.project_id.is_empty() && seen_projects.insert(v.project_id.clone()))
            .map(|v| v.project_id.clone())
            .collect();

        let titles = if project_ids.is_empty() {
            HashMap::new()
        } else {
            fetch_modrinth_project_titles(&state.http, &project_ids).await
        };

        (updates_map, titles)
    };

    let items = entries
        .into_iter()
        .map(|entry| {
            let Some(current) = found_versions.get(&entry.sha1) else {
                return ModUpdateItem {
                    filename: entry.filename,
                    disabled: entry.disabled,
                    sha1: entry.sha1,
                    project_id: None,
                    project_title: None,
                    current_version: None,
                    latest_version: None,
                    latest_filename: None,
                    download_url: None,
                    status: ModUpdateStatus::NotOnModrinth,
                };
            };

            let project_id = (!current.project_id.is_empty()).then(|| current.project_id.clone());
            let project_title = project_titles.get(&current.project_id).cloned();

            let Some(latest) = updates_map.get(&entry.sha1) else {
                return ModUpdateItem {
                    filename: entry.filename,
                    disabled: entry.disabled,
                    sha1: entry.sha1,
                    project_id,
                    project_title,
                    current_version: Some(current.version_number.clone()),
                    latest_version: None,
                    latest_filename: None,
                    download_url: None,
                    status: ModUpdateStatus::Incompatible,
                };
            };

            let selected_file = select_jar_file(&latest.files);
            let latest_primary_sha1 = selected_file
                .and_then(|f| f.hashes.as_ref())
                .and_then(|h| h.sha1.as_deref());

            let is_up_to_date = (!latest.id.is_empty() && latest.id == current.id)
                || latest.version_number == current.version_number
                || latest_primary_sha1.is_some_and(|s| s.eq_ignore_ascii_case(&entry.sha1));

            if is_up_to_date {
                ModUpdateItem {
                    filename: entry.filename,
                    disabled: entry.disabled,
                    sha1: entry.sha1,
                    project_id,
                    project_title,
                    current_version: Some(current.version_number.clone()),
                    latest_version: Some(latest.version_number.clone()),
                    latest_filename: selected_file.map(|f| f.filename.clone()),
                    download_url: selected_file.map(|f| f.url.clone()),
                    status: ModUpdateStatus::UpToDate,
                }
            } else if let Some(file) = selected_file {
                ModUpdateItem {
                    filename: entry.filename,
                    disabled: entry.disabled,
                    sha1: entry.sha1,
                    project_id,
                    project_title,
                    current_version: Some(current.version_number.clone()),
                    latest_version: Some(latest.version_number.clone()),
                    latest_filename: Some(file.filename.clone()),
                    download_url: Some(file.url.clone()),
                    status: ModUpdateStatus::UpdateAvailable,
                }
            } else {
                ModUpdateItem {
                    filename: entry.filename,
                    disabled: entry.disabled,
                    sha1: entry.sha1,
                    project_id,
                    project_title,
                    current_version: Some(current.version_number.clone()),
                    latest_version: Some(latest.version_number.clone()),
                    latest_filename: None,
                    download_url: None,
                    status: ModUpdateStatus::Incompatible,
                }
            }
        })
        .collect();

    Json(ModUpdateCheckResponse {
        folder,
        loader,
        game_version,
        items,
    })
    .into_response()
}

/// `POST /api/servers/{node_id}/{server_id}/mods/apply-updates`
pub async fn apply_mod_updates(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(req): Json<ModUpdateApplyRequest>,
) -> Response {
    let Some(node) = state.resolve_node(&node_id).await else {
        return api_err(StatusCode::NOT_FOUND, format!("Unknown node '{node_id}'"));
    };

    let folder = req.folder.trim().trim_matches('/').to_string();
    if folder.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "folder cannot be empty");
    }

    let base_url = node.url.trim_end_matches('/');
    let encoded_server_id = urlencoding::encode(&server_id);
    let download_url = format!("{base_url}/agent/servers/{encoded_server_id}/files/download-url");

    let mut updated = Vec::new();
    let mut failed = Vec::new();

    for entry in req.updates {
        let target_filename = if entry.old_filename.to_ascii_lowercase().ends_with(".disabled")
            && !entry.new_filename.to_ascii_lowercase().ends_with(".disabled")
        {
            format!("{}.disabled", entry.new_filename)
        } else {
            entry.new_filename.clone()
        };

        let download_req = DownloadUrlRequest {
            url: entry.download_url,
            dest_dir: folder.clone(),
            filename: target_filename.clone(),
        };

        let download_resp = match state
            .http
            .post(&download_url)
            .bearer_auth(&node.token)
            .timeout(AGENT_DOWNLOAD_TIMEOUT)
            .json(&download_req)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                failed.push(format!("{}: {err}", entry.old_filename));
                continue;
            }
        };

        if !download_resp.status().is_success() {
            let status = download_resp.status();
            let body = download_resp.text().await.unwrap_or_default();
            let reason = if body.is_empty() {
                format!("HTTP {status}")
            } else {
                format!("HTTP {status}: {body}")
            };
            failed.push(format!("{}: {reason}", entry.old_filename));
            continue;
        }

        if entry.old_filename != target_filename {
            let old_path = format!("{folder}/{}", entry.old_filename);
            let delete_url = format!(
                "{base_url}/agent/servers/{encoded_server_id}/files?path={}",
                urlencoding::encode(&old_path)
            );
            match state
                .http
                .delete(&delete_url)
                .bearer_auth(&node.token)
                .timeout(EXTERNAL_TIMEOUT)
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {}
                Ok(r) => {
                    tracing::warn!(
                        "Mod update downloaded '{}' on {}/{} but old file '{}' delete returned HTTP {}",
                        target_filename,
                        node_id,
                        server_id,
                        old_path,
                        r.status()
                    );
                }
                Err(err) => {
                    tracing::warn!(
                        "Mod update downloaded '{}' on {}/{} but failed to delete old file '{}': {err}",
                        target_filename,
                        node_id,
                        server_id,
                        old_path
                    );
                }
            }
            updated.push(format!("{} -> {}", entry.old_filename, target_filename));
        } else {
            updated.push(target_filename);
        }
    }

    Json(ModUpdateApplyResponse { updated, failed }).into_response()
}
