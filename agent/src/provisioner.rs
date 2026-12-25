//! Automated game server provisioning, zip import, configuration update, and deletion.

use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};

use axum::{
    extract::{Multipart, Path as AxumPath, Query, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use futures_util::StreamExt;
use serde::Deserialize;
use shared::{
    ApiError, CreateServerRequest, CreateServerResponse, ServerLoader, ServerStatus,
    UpdateServerConfigRequest, UpdateServerRequest, UpdateServerResponse,
};
use tokio::io::AsyncWriteExt;

use crate::config::ServerConfig;
use crate::AppState;

type ApiResult<T> = Result<T, (StatusCode, Json<ApiError>)>;

#[derive(Debug, Deserialize)]
pub struct ImportZipQuery {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub executable: Option<String>,
    #[serde(default)]
    pub args: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct DeleteServerQuery {
    #[serde(default)]
    pub delete_files: bool,
}

fn api_err(status: StatusCode, msg: impl Into<String>) -> (StatusCode, Json<ApiError>) {
    (status, Json(ApiError::new(msg)))
}

/// Slugify an arbitrary identifier or server name into `[a-z0-9-]+`.
pub(crate) fn slugify(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut last_dash = false;
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash && !out.is_empty() {
            out.push('-');
            last_dash = true;
        }
    }
    while out.ends_with('-') {
        out.pop();
    }
    out
}

/// Stream an HTTP response body directly to `dest` on disk without buffering it in memory.
async fn download_to_file(http: &reqwest::Client, url: &str, dest: &Path) -> ApiResult<()> {
    let resp = http
        .get(url)
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("Download request failed ({url}): {e}")))?;

    if !resp.status().is_success() {
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("Upstream download failed ({}) for {url}", resp.status()),
        ));
    }

    let mut file = tokio::fs::File::create(dest).await.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to create file '{}': {e}", dest.display()),
        )
    })?;

    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| {
            api_err(
                StatusCode::BAD_GATEWAY,
                format!("Failed reading download stream ({url}): {e}"),
            )
        })?;
        file.write_all(&bytes).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed writing file '{}': {e}", dest.display()),
            )
        })?;
    }
    file.flush().await.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed flushing file '{}': {e}", dest.display()),
        )
    })?;

    Ok(())
}

async fn fetch_json<T: serde::de::DeserializeOwned>(
    http: &reqwest::Client,
    url: &str,
) -> ApiResult<T> {
    let resp = http
        .get(url)
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("Metadata request failed ({url}): {e}")))?;

    if !resp.status().is_success() {
        return Err(api_err(
            StatusCode::BAD_GATEWAY,
            format!("Metadata endpoint returned {} for {url}", resp.status()),
        ));
    }

    resp.json::<T>().await.map_err(|e| {
        api_err(
            StatusCode::BAD_GATEWAY,
            format!("Invalid JSON from {url}: {e}"),
        )
    })
}

#[derive(Deserialize)]
struct MojangManifest {
    latest: MojangLatest,
    versions: Vec<MojangVersionEntry>,
}

#[derive(Deserialize)]
struct MojangLatest {
    release: String,
}

#[derive(Deserialize)]
struct MojangVersionEntry {
    id: String,
    url: String,
}

#[derive(Deserialize)]
struct MojangVersionMeta {
    downloads: Option<MojangDownloads>,
}

#[derive(Deserialize)]
struct MojangDownloads {
    server: Option<MojangDownloadItem>,
}

#[derive(Deserialize)]
struct MojangDownloadItem {
    url: String,
}

async fn resolve_mojang_latest_release(http: &reqwest::Client) -> ApiResult<(String, MojangManifest)> {
    let manifest: MojangManifest =
        fetch_json(http, "https://piston-meta.mojang.com/mc/game/version_manifest_v2.json").await?;
    let latest = manifest.latest.release.clone();
    Ok((latest, manifest))
}

async fn backup_if_exists(path: &Path) -> ApiResult<()> {
    if tokio::fs::try_exists(path).await.unwrap_or(false) {
        let mut bak_os = path.as_os_str().to_os_string();
        bak_os.push(".bak");
        let bak_path = PathBuf::from(bak_os);
        tokio::fs::copy(path, &bak_path).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!(
                    "Failed backing up '{}' to '{}': {e}",
                    path.display(),
                    bak_path.display()
                ),
            )
        })?;
    }
    Ok(())
}

async fn install_vanilla_jar(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    jar_name: &str,
    backup_existing: bool,
) -> ApiResult<String> {
    let (latest_rel, manifest) = resolve_mojang_latest_release(http).await?;
    let target_ver = if version.trim().is_empty() || version.eq_ignore_ascii_case("latest") {
        latest_rel
    } else {
        version.trim().to_string()
    };

    let entry = manifest
        .versions
        .into_iter()
        .find(|v| v.id == target_ver)
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("Unknown Vanilla Minecraft version '{target_ver}'"),
            )
        })?;

    let meta: MojangVersionMeta = fetch_json(http, &entry.url).await?;
    let server_url = meta
        .downloads
        .and_then(|d| d.server)
        .map(|s| s.url)
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("Minecraft version '{target_ver}' does not provide a server download"),
            )
        })?;

    let dest = dir.join(jar_name);
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating jar parent directory: {e}"),
            )
        })?;
    }
    if backup_existing {
        backup_if_exists(&dest).await?;
    }
    download_to_file(http, &server_url, &dest).await?;

    Ok(target_ver)
}

async fn provision_vanilla(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let target_ver = install_vanilla_jar(http, dir, version, "server.jar", false).await?;

    Ok((
        target_ver,
        "java".to_string(),
        jvm_jar_args(ram_min, ram_max, "server.jar"),
    ))
}

#[derive(Deserialize)]
struct PaperProjectResponse {
    versions: Vec<String>,
}

#[derive(Deserialize)]
struct PaperBuildsResponse {
    builds: Vec<PaperBuild>,
}

#[derive(Deserialize)]
struct PaperBuild {
    build: u64,
    downloads: PaperBuildDownloads,
}

#[derive(Deserialize)]
struct PaperBuildDownloads {
    application: Option<PaperApplication>,
}

#[derive(Deserialize)]
struct PaperApplication {
    name: String,
}

async fn install_paper_jar(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    jar_name: &str,
    backup_existing: bool,
) -> ApiResult<String> {
    let target_ver = if version.trim().is_empty() || version.eq_ignore_ascii_case("latest") {
        let proj: PaperProjectResponse =
            fetch_json(http, "https://api.papermc.io/v2/projects/paper").await?;
        proj.versions.last().cloned().ok_or_else(|| {
            api_err(
                StatusCode::BAD_GATEWAY,
                "PaperMC returned no available Minecraft versions",
            )
        })?
    } else {
        version.trim().to_string()
    };

    let builds_url = format!("https://api.papermc.io/v2/projects/paper/versions/{target_ver}/builds");
    let builds_resp: PaperBuildsResponse = fetch_json(http, &builds_url).await?;
    let latest_build = builds_resp
        .builds
        .into_iter()
        .max_by_key(|b| b.build)
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("No Paper builds available for version '{target_ver}'"),
            )
        })?;

    let app_name = latest_build
        .downloads
        .application
        .map(|a| a.name)
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_GATEWAY,
                format!(
                    "Paper build {} for '{target_ver}' has no application download",
                    latest_build.build
                ),
            )
        })?;

    let jar_url = format!(
        "https://api.papermc.io/v2/projects/paper/versions/{target_ver}/builds/{}/downloads/{app_name}",
        latest_build.build
    );
    let dest = dir.join(jar_name);
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating jar parent directory: {e}"),
            )
        })?;
    }
    if backup_existing {
        backup_if_exists(&dest).await?;
    }
    download_to_file(http, &jar_url, &dest).await?;

    Ok(target_ver)
}

async fn provision_paper(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let target_ver = install_paper_jar(http, dir, version, "paper.jar", false).await?;

    Ok((
        target_ver,
        "java".to_string(),
        jvm_jar_args(ram_min, ram_max, "paper.jar"),
    ))
}

#[derive(Deserialize)]
struct FabricGameVersion {
    version: String,
    stable: bool,
}

#[derive(Deserialize)]
struct FabricLoaderEntry {
    loader: FabricLoaderMeta,
}

#[derive(Deserialize)]
struct FabricLoaderMeta {
    version: String,
    stable: bool,
}

#[derive(Deserialize)]
struct FabricInstallerEntry {
    version: String,
    stable: bool,
}

async fn install_fabric_jar(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    jar_name: &str,
    backup_existing: bool,
) -> ApiResult<String> {
    let target_ver = if version.trim().is_empty() || version.eq_ignore_ascii_case("latest") {
        let games: Vec<FabricGameVersion> =
            fetch_json(http, "https://meta.fabricmc.net/v2/versions/game").await?;
        games
            .iter()
            .find(|g| g.stable)
            .or_else(|| games.first())
            .map(|g| g.version.clone())
            .ok_or_else(|| {
                api_err(
                    StatusCode::BAD_GATEWAY,
                    "Fabric Meta returned no Minecraft versions",
                )
            })?
    } else {
        version.trim().to_string()
    };

    let loaders_url = format!("https://meta.fabricmc.net/v2/versions/loader/{target_ver}");
    let loaders: Vec<FabricLoaderEntry> = fetch_json(http, &loaders_url).await?;
    let loader_ver = loaders
        .iter()
        .find(|l| l.loader.stable)
        .or_else(|| loaders.first())
        .map(|l| l.loader.version.clone())
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("No Fabric loader builds available for Minecraft '{target_ver}'"),
            )
        })?;

    let installers: Vec<FabricInstallerEntry> =
        fetch_json(http, "https://meta.fabricmc.net/v2/versions/installer").await?;
    let installer_ver = installers
        .iter()
        .find(|i| i.stable)
        .or_else(|| installers.first())
        .map(|i| i.version.clone())
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_GATEWAY,
                "Fabric Meta returned no installer versions",
            )
        })?;

    let jar_url = format!(
        "https://meta.fabricmc.net/v2/versions/loader/{target_ver}/{loader_ver}/{installer_ver}/server/jar"
    );
    let dest = dir.join(jar_name);
    if let Some(parent) = dest.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed creating jar parent directory: {e}"),
            )
        })?;
    }
    if backup_existing {
        backup_if_exists(&dest).await?;
    }
    download_to_file(http, &jar_url, &dest).await?;

    Ok(target_ver)
}

async fn provision_fabric(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let target_ver = install_fabric_jar(http, dir, version, "fabric-server.jar", false).await?;

    Ok((
        target_ver,
        "java".to_string(),
        jvm_jar_args(ram_min, ram_max, "fabric-server.jar"),
    ))
}

#[derive(Deserialize)]
struct ForgePromosResponse {
    promos: HashMap<String, String>,
}

async fn run_java_installer(dir: &Path, installer_name: &str) -> ApiResult<()> {
    let output = tokio::process::Command::new("java")
        .args(["-jar", installer_name, "--installServer"])
        .current_dir(dir)
        .output()
        .await
        .map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to execute java installer '{installer_name}': {e}"),
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = if !stderr.trim().is_empty() {
            stderr.trim()
        } else {
            stdout.trim()
        };
        let snippet: String = detail.chars().take(600).collect();
        return Err(api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!(
                "Installer '{installer_name}' exited with {}: {snippet}",
                output.status
            ),
        ));
    }

    Ok(())
}

/// Recursively locate `target_filename` inside `search_root`, picking the newest by mtime
/// and returning its path relative to `server_dir` with `/` separators.
fn find_relative_file(
    server_dir: &Path,
    search_root: &Path,
    target_filename: &str,
) -> Option<String> {
    if !search_root.exists() {
        return None;
    }
    let mut stack = vec![search_root.to_path_buf()];
    let mut best: Option<(std::time::SystemTime, String)> = None;
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.file_name().and_then(|n| n.to_str()) == Some(target_filename) {
                if let Ok(rel) = path.strip_prefix(server_dir) {
                    let rel_str = rel.to_string_lossy().replace('\\', "/");
                    let mtime = entry
                        .metadata()
                        .ok()
                        .and_then(|m| m.modified().ok())
                        .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
                    let replace = match &best {
                        None => true,
                        Some((best_time, best_str)) => {
                            (mtime, &rel_str) > (*best_time, best_str)
                        }
                    };
                    if replace {
                        best = Some((mtime, rel_str));
                    }
                }
            }
        }
    }
    best.map(|(_, rel)| rel)
}

fn platform_args_filename() -> &'static str {
    if cfg!(windows) {
        "win_args.txt"
    } else {
        "unix_args.txt"
    }
}

fn find_loader_args_file(server_dir: &Path, lib_dir: &Path) -> Option<String> {
    let primary = platform_args_filename();
    let fallback = if primary == "win_args.txt" {
        "unix_args.txt"
    } else {
        "win_args.txt"
    };
    find_relative_file(server_dir, lib_dir, primary)
        .or_else(|| find_relative_file(server_dir, lib_dir, fallback))
}

fn parse_mc_version_key(ver: &str) -> Vec<u32> {
    ver.split('.')
        .map(|part| part.parse::<u32>().unwrap_or(0))
        .collect()
}

fn newest_forge_promo_mc_version(promos: &HashMap<String, String>) -> Option<String> {
    promos
        .keys()
        .filter_map(|k| {
            k.strip_suffix("-recommended")
                .or_else(|| k.strip_suffix("-latest"))
        })
        .filter(|mc| mc.bytes().next().is_some_and(|b| b.is_ascii_digit()))
        .max_by(|a, b| parse_mc_version_key(a).cmp(&parse_mc_version_key(b)))
        .map(str::to_string)
}

async fn install_forge_server(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
) -> ApiResult<(String, String)> {
    let is_latest = version.trim().is_empty() || version.eq_ignore_ascii_case("latest");
    let promos: ForgePromosResponse = fetch_json(
        http,
        "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json",
    )
    .await?;

    let target_ver = if is_latest {
        let mojang_latest = resolve_mojang_latest_release(http).await?.0;
        if promos
            .promos
            .contains_key(&format!("{mojang_latest}-recommended"))
            || promos
                .promos
                .contains_key(&format!("{mojang_latest}-latest"))
        {
            mojang_latest
        } else {
            newest_forge_promo_mc_version(&promos.promos).ok_or_else(|| {
                api_err(
                    StatusCode::BAD_GATEWAY,
                    "Forge promotions metadata returned no Minecraft versions",
                )
            })?
        }
    } else {
        version.trim().to_string()
    };

    let forge_ver = promos
        .promos
        .get(&format!("{target_ver}-recommended"))
        .or_else(|| promos.promos.get(&format!("{target_ver}-latest")))
        .cloned()
        .ok_or_else(|| {
            api_err(
                StatusCode::BAD_REQUEST,
                format!("No Forge build found for Minecraft '{target_ver}'"),
            )
        })?;

    let installer_name = format!("forge-{target_ver}-{forge_ver}-installer.jar");
    let installer_url = format!(
        "https://maven.minecraftforge.net/net/minecraftforge/forge/{target_ver}-{forge_ver}/{installer_name}"
    );
    let installer_path = dir.join(&installer_name);
    download_to_file(http, &installer_url, &installer_path).await?;
    let run_res = run_java_installer(dir, &installer_name).await;
    let _ = tokio::fs::remove_file(&installer_path).await;
    run_res?;

    Ok((target_ver, forge_ver))
}

async fn provision_forge(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let (target_ver, _forge_ver) = install_forge_server(http, dir, version).await?;

    let forge_lib = dir.join("libraries/net/minecraftforge/forge");
    if let Some(rel_args) = find_loader_args_file(dir, &forge_lib) {
        return Ok((
            target_ver,
            "java".to_string(),
            vec![
                format!("-Xms{ram_min}M"),
                format!("-Xmx{ram_max}M"),
                format!("@{rel_args}"),
                "nogui".to_string(),
            ],
        ));
    }

    if cfg!(windows) && dir.join("run.bat").exists() {
        return Ok((
            target_ver,
            "cmd".to_string(),
            vec!["/C".to_string(), "run.bat".to_string()],
        ));
    }

    if dir.join("run.sh").exists() {
        mark_executable(&dir.join("run.sh"));
        return Ok((target_ver, "sh".to_string(), vec!["run.sh".to_string()]));
    }

    if let Some(jar_name) = find_first_matching_jar(dir, &["forge-", "minecraft_server"]) {
        return Ok((
            target_ver,
            "java".to_string(),
            jvm_jar_args(ram_min, ram_max, &jar_name),
        ));
    }

    Err(api_err(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Forge installer completed, but no args file, run script, or server jar was found",
    ))
}

#[derive(Deserialize)]
struct NeoforgeVersionsResponse {
    versions: Vec<String>,
}

fn neoforge_prefixes(mc_ver: &str) -> Vec<String> {
    let trimmed = mc_ver.trim();
    if let Some(rest) = trimmed.strip_prefix("1.") {
        if rest.contains('.') {
            vec![format!("{rest}.")]
        } else {
            vec![format!("{rest}.0.")]
        }
    } else if trimmed.ends_with('.') {
        vec![trimmed.to_string()]
    } else if trimmed.matches('.').count() == 1 {
        // Modern 2-part Minecraft version (e.g. "26.4") maps to NeoForge "26.4.0.<build>",
        // falling back to "26.4." if no ".0." build exists.
        vec![format!("{trimmed}.0."), format!("{trimmed}.")]
    } else {
        vec![format!("{trimmed}.")]
    }
}

fn select_neoforge_version(versions: &[String], requested: &str) -> Option<String> {
    let target_ver = requested.trim();
    if target_ver.is_empty() || target_ver.eq_ignore_ascii_case("latest") {
        return versions
            .iter()
            .rfind(|v| !v.contains("-beta"))
            .or_else(|| versions.last())
            .cloned();
    }

    for prefix in neoforge_prefixes(target_ver) {
        let matching: Vec<&String> = versions
            .iter()
            .filter(|v| v.starts_with(&prefix))
            .collect();
        if !matching.is_empty() {
            return matching
                .iter()
                .rfind(|v| !v.contains("-beta"))
                .or_else(|| matching.last())
                .map(|v| (*v).clone());
        }
    }

    None
}

async fn install_neoforge_server(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
) -> ApiResult<(String, String)> {
    let resp: NeoforgeVersionsResponse = fetch_json(
        http,
        "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge",
    )
    .await?;

    let target_ver = version.trim().to_string();
    let chosen_nf = select_neoforge_version(&resp.versions, &target_ver).ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!("No NeoForge release found for Minecraft '{target_ver}'"),
        )
    })?;

    let installer_name = format!("neoforge-{chosen_nf}-installer.jar");
    let installer_url = format!(
        "https://maven.neoforged.net/releases/net/neoforged/neoforge/{chosen_nf}/{installer_name}"
    );
    let installer_path = dir.join(&installer_name);
    download_to_file(http, &installer_url, &installer_path).await?;
    let run_res = run_java_installer(dir, &installer_name).await;
    let _ = tokio::fs::remove_file(&installer_path).await;
    run_res?;

    let resolved_ver = if target_ver.is_empty() || target_ver.eq_ignore_ascii_case("latest") {
        chosen_nf.clone()
    } else {
        target_ver
    };

    Ok((resolved_ver, chosen_nf))
}

async fn provision_neoforge(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let (resolved_ver, _chosen_nf) = install_neoforge_server(http, dir, version).await?;

    let nf_lib = dir.join("libraries/net/neoforged/neoforge");
    let rel_args = find_loader_args_file(dir, &nf_lib).ok_or_else(|| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "NeoForge installer completed, but no args file was generated",
        )
    })?;

    Ok((
        resolved_ver,
        "java".to_string(),
        vec![
            format!("-Xms{ram_min}M"),
            format!("-Xmx{ram_max}M"),
            format!("@{rel_args}"),
            "nogui".to_string(),
        ],
    ))
}

const HORIZON_DIST_URL: &str = "https://dl.playhorizon.dev/dist/releases.json";
const HORIZON_DEFAULT_DIST_BASE: &str = "https://dl.playhorizon.dev/{tag}/{file}";

#[derive(Deserialize)]
struct HorizonDistEnvelope {
    payload: String,
}

#[derive(Deserialize)]
struct HorizonDistPayload {
    #[serde(default)]
    bases: Vec<String>,
    #[serde(default)]
    tags: Vec<HorizonDistTag>,
}

#[derive(Deserialize)]
struct HorizonDistTag {
    tag: String,
    #[serde(default)]
    files: Vec<HorizonDistFile>,
}

#[derive(Deserialize)]
struct HorizonDistFile {
    name: String,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    #[serde(default)]
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: String,
}

struct ResolvedHorizonAsset {
    tag: String,
    filename: String,
    download_urls: Vec<String>,
}

fn validate_github_repo(repo: &str) -> ApiResult<&str> {
    let trimmed = repo.trim();
    let mut parts = trimmed.split('/');
    let owner = parts.next().unwrap_or("");
    let name = parts.next().unwrap_or("");
    let extra = parts.next();
    let valid_part = |s: &str| {
        !s.is_empty()
            && !s.contains("..")
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
    };
    if extra.is_some() || !valid_part(owner) || !valid_part(name) {
        return Err(api_err(
            StatusCode::BAD_REQUEST,
            "Invalid horizon_repo format; expected 'owner/repo'",
        ));
    }
    Ok(trimmed)
}

fn is_ignored_horizon_asset(lower: &str) -> bool {
    let ignored_suffixes = [
        ".sha256", ".sha512", ".sig", ".asc", ".txt", ".md", ".json", ".dmg", ".appimage",
    ];
    if ignored_suffixes.iter().any(|ext| lower.ends_with(ext)) {
        return true;
    }
    lower.contains("launcher")
        || lower.contains("source")
        || lower.contains("setup")
        || lower.starts_with("api-")
        || lower.starts_with("engine-")
        || lower.starts_with("runtime-")
        || lower.starts_with("build-data")
}

fn score_horizon_asset_for_platform(name: &str, os: &str, arch: &str) -> Option<i32> {
    let lower = name.to_ascii_lowercase();
    if is_ignored_horizon_asset(&lower) {
        return None;
    }

    let preferred: &[&str] = match (os, arch) {
        ("linux", "x86_64") => &[
            "horizon-server-linux-x86_64.tar.gz",
            "horizon-linux-x86_64.tar.gz",
            "horizon-linux-musl-x86_64.tar.gz",
        ],
        ("windows", "x86_64") => &[
            "horizon-server-windows-x64.zip",
            "horizon-windows-x64.zip",
        ],
        ("windows", "aarch64") => &[
            "horizon-server-windows-arm64.zip",
            "horizon-windows-arm64.zip",
            "horizon-server-windows-x64.zip",
            "horizon-windows-x64.zip",
        ],
        ("macos", "aarch64") => &["horizon-server-macos-arm64.zip", "horizon-macos-arm64.zip"],
        ("macos", "x86_64") => &["horizon-server-macos-x64.zip", "horizon-macos-x64.zip"],
        _ => &[],
    };

    for (idx, exact) in preferred.iter().enumerate() {
        if lower == *exact {
            return Some(1000 - (idx as i32) * 20);
        }
    }

    let os_tokens: &[&str] = match os {
        "linux" => &["linux", "unknown-linux"],
        "windows" => &["windows", "win64", "pc-windows"],
        "macos" => &["macos", "darwin", "apple-darwin", "osx"],
        other => &[other],
    };
    let arch_tokens: &[&str] = match arch {
        "x86_64" => &["x86_64", "amd64", "x64"],
        "aarch64" => &["aarch64", "arm64"],
        other => &[other],
    };

    if !os_tokens.iter().any(|tok| lower.contains(tok)) {
        return None;
    }

    let arch_match = arch_tokens.iter().any(|tok| lower.contains(tok));
    if !arch_match {
        // Only allow x64 emulation fallback on Windows ARM64.
        if !(os == "windows" && arch == "aarch64" && (lower.contains("x64") || lower.contains("x86_64"))) {
            return None;
        }
    }

    let mut score = if arch_match { 200 } else { 100 };
    if lower.contains("horizon-server") {
        score += 100;
    } else if lower.contains("horizon") {
        score += 40;
    }
    if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
        score += 20;
    } else if lower.ends_with(".zip") {
        score += 15;
    }
    Some(score)
}

fn select_horizon_github_asset_for<'a>(
    assets: &'a [GitHubAsset],
    os: &str,
    arch: &str,
) -> Option<&'a GitHubAsset> {
    assets
        .iter()
        .filter_map(|asset| {
            score_horizon_asset_for_platform(&asset.name, os, arch).map(|score| (score, asset))
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, asset)| asset)
}

fn select_horizon_dist_asset_for(
    payload: &HorizonDistPayload,
    requested_version: &str,
    os: &str,
    arch: &str,
) -> Option<ResolvedHorizonAsset> {
    let req = requested_version.trim();
    let want_latest = req.is_empty()
        || req.eq_ignore_ascii_case("latest")
        || req.eq_ignore_ascii_case("nightly");

    let bases: Vec<&str> = if payload.bases.is_empty() {
        vec![HORIZON_DEFAULT_DIST_BASE]
    } else {
        payload.bases.iter().map(String::as_str).collect()
    };

    for tag_entry in &payload.tags {
        if tag_entry.tag.starts_with("launcher@") || tag_entry.tag.starts_with("sdk-") {
            continue;
        }
        if !want_latest && tag_entry.tag != req {
            continue;
        }
        let best_file = tag_entry
            .files
            .iter()
            .filter_map(|f| score_horizon_asset_for_platform(&f.name, os, arch).map(|s| (s, f)))
            .max_by_key(|(s, _)| *s)
            .map(|(_, f)| f);

        if let Some(file) = best_file {
            let download_urls = bases
                .iter()
                .map(|b| b.replace("{tag}", &tag_entry.tag).replace("{file}", &file.name))
                .collect();
            return Some(ResolvedHorizonAsset {
                tag: tag_entry.tag.clone(),
                filename: file.name.clone(),
                download_urls,
            });
        }
    }

    None
}

fn extract_targz_safe(archive_path: &Path, dest_dir: &Path) -> Result<usize, String> {
    let file =
        std::fs::File::open(archive_path).map_err(|e| format!("Failed opening tar.gz: {e}"))?;
    let gz = flate2::read::GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);

    let canonical_dest = std::fs::canonicalize(dest_dir)
        .map_err(|e| format!("Failed canonicalizing destination: {e}"))?;

    let mut extracted = 0usize;
    let entries = archive
        .entries()
        .map_err(|e| format!("Failed reading tar.gz entries: {e}"))?;

    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("Corrupt tar.gz entry: {e}"))?;
        let entry_type = entry.header().entry_type();
        if entry_type.is_symlink() || entry_type.is_hard_link() {
            return Err("Symlinks and hardlinks are not allowed in release archives".to_string());
        }

        let raw_path = entry
            .path()
            .map_err(|e| format!("Invalid tar entry path: {e}"))?
            .into_owned();
        let mut rel_clean = PathBuf::new();
        for comp in raw_path.components() {
            match comp {
                Component::CurDir => {}
                Component::Normal(seg) => rel_clean.push(seg),
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(format!(
                        "Unsafe path '{}' in release archive",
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
            return Err("Tar entry escapes destination directory".to_string());
        }

        if entry_type.is_dir() {
            std::fs::create_dir_all(&out_path)
                .map_err(|e| format!("Failed creating dir '{}': {e}", out_path.display()))?;
        } else {
            if let Some(parent) = out_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    format!("Failed creating parent dir '{}': {e}", parent.display())
                })?;
            }
            entry
                .unpack(&out_path)
                .map_err(|e| format!("Failed extracting '{}': {e}", out_path.display()))?;
            extracted += 1;
        }
    }

    Ok(extracted)
}

#[cfg(unix)]
fn mark_executable(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = std::fs::metadata(path) {
        let mut perms = meta.permissions();
        perms.set_mode(0o755);
        let _ = std::fs::set_permissions(path, perms);
    }
}

#[cfg(not(unix))]
fn mark_executable(_path: &Path) {}

const HORIZON_SIBLING_BINARIES: &[&str] = &[
    "horizon-server",
    "horizon-server.exe",
    "horizon-engine",
    "horizon-engine.exe",
    "horizon-client",
    "horizon-client.exe",
    "horizon-prepare",
    "horizon-prepare.exe",
    "horizon",
    "horizon.exe",
];

fn mark_horizon_binaries_executable(dir: &Path) {
    for name in HORIZON_SIBLING_BINARIES {
        let p = dir.join(name);
        if p.is_file() {
            mark_executable(&p);
        }
    }
}

fn find_horizon_binary(dir: &Path) -> Option<PathBuf> {
    let candidates = if cfg!(windows) {
        ["horizon-server.exe", "horizon.exe", "horizon-server", "horizon"]
    } else {
        ["horizon-server", "horizon", "horizon-server.exe", "horizon.exe"]
    };

    for name in candidates {
        let direct = dir.join(name);
        if direct.is_file() {
            mark_horizon_binaries_executable(dir);
            return Some(direct);
        }
    }

    // Check one level deep in case the archive had a top-level wrapper folder.
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            let sub = entry.path();
            if sub.is_dir() {
                for name in candidates {
                    let nested = sub.join(name);
                    if nested.is_file() {
                        mark_horizon_binaries_executable(&sub);
                        return Some(nested);
                    }
                }
            }
        }
    }

    None
}

async fn resolve_horizon_dist_asset(
    http: &reqwest::Client,
    requested_version: &str,
) -> ApiResult<ResolvedHorizonAsset> {
    let env: HorizonDistEnvelope = fetch_json(http, HORIZON_DIST_URL).await?;
    let decoded = shared::decode_base64(&env.payload).map_err(|e| {
        api_err(
            StatusCode::BAD_GATEWAY,
            format!("Invalid base64 payload from Horizon releases feed: {e}"),
        )
    })?;
    let payload: HorizonDistPayload = serde_json::from_slice(&decoded).map_err(|e| {
        api_err(
            StatusCode::BAD_GATEWAY,
            format!("Invalid JSON payload in Horizon releases feed: {e}"),
        )
    })?;

    select_horizon_dist_asset_for(
        &payload,
        requested_version,
        std::env::consts::OS,
        std::env::consts::ARCH,
    )
    .ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!(
                "No prebuilt Horizon server archive found for {}/{} (version '{}') on playhorizon.dev. On unsupported architectures (such as Linux ARM64), build from source or upload a server .zip via Import Zip.",
                std::env::consts::OS,
                std::env::consts::ARCH,
                if requested_version.trim().is_empty() {
                    "latest"
                } else {
                    requested_version.trim()
                }
            ),
        )
    })
}

async fn resolve_horizon_github_asset(
    http: &reqwest::Client,
    repo: &str,
    requested_version: &str,
) -> ApiResult<ResolvedHorizonAsset> {
    let list_url = format!("https://api.github.com/repos/{repo}/releases?per_page=20");
    let list_resp = http
        .get(&list_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("GitHub API error: {e}")))?;

    if !list_resp.status().is_success() {
        return Err(api_err(
            StatusCode::BAD_REQUEST,
            format!(
                "No prebuilt Horizon release found in '{repo}' (GitHub returned {}). Leave horizon_repo empty to use official playhorizon.dev builds or upload a server .zip via Import Zip.",
                list_resp.status()
            ),
        ));
    }

    let releases: Vec<GitHubRelease> = list_resp.json().await.map_err(|e| {
        api_err(
            StatusCode::BAD_GATEWAY,
            format!("Invalid GitHub releases JSON: {e}"),
        )
    })?;

    let req = requested_version.trim();
    let want_latest = req.is_empty()
        || req.eq_ignore_ascii_case("latest")
        || req.eq_ignore_ascii_case("nightly");

    for release in releases {
        if release.tag_name.starts_with("launcher@") || release.tag_name.starts_with("sdk-") {
            continue;
        }
        if !want_latest && release.tag_name != req {
            continue;
        }
        if let Some(asset) = select_horizon_github_asset_for(
            &release.assets,
            std::env::consts::OS,
            std::env::consts::ARCH,
        ) {
            return Ok(ResolvedHorizonAsset {
                tag: release.tag_name,
                filename: asset.name.clone(),
                download_urls: vec![asset.browser_download_url.clone()],
            });
        }
    }

    Err(api_err(
        StatusCode::BAD_REQUEST,
        format!(
            "No prebuilt Horizon server binary asset found for {}/{} in '{repo}' (version '{}').",
            std::env::consts::OS,
            std::env::consts::ARCH,
            if req.is_empty() { "latest" } else { req }
        ),
    ))
}

async fn resolve_horizon_asset(
    http: &reqwest::Client,
    horizon_repo: Option<&str>,
    requested_version: &str,
) -> ApiResult<ResolvedHorizonAsset> {
    if let Some(raw_repo) = horizon_repo.map(str::trim).filter(|s| !s.is_empty()) {
        let repo = validate_github_repo(raw_repo)?;
        resolve_horizon_github_asset(http, repo, requested_version).await
    } else {
        resolve_horizon_dist_asset(http, requested_version).await
    }
}

async fn download_from_any_url(
    http: &reqwest::Client,
    urls: &[String],
    dest: &Path,
) -> ApiResult<()> {
    let mut last_err = None;
    for url in urls {
        match download_to_file(http, url, dest).await {
            Ok(()) => return Ok(()),
            Err(e) => last_err = Some(e),
        }
    }
    Err(last_err.unwrap_or_else(|| {
        api_err(StatusCode::BAD_GATEWAY, "No download URLs available for Horizon asset")
    }))
}

fn render_horizon_server_toml(name: &str, port: u16) -> String {
    let escaped_motd = name.replace('\\', "\\\\").replace('"', "\\\"");
    format!(
        "[server]\n\
         motd = \"{escaped_motd}\"\n\
         port = {port}\n\
         max_players = 20\n\
         online_mode = true\n\
         whitelist = false\n\
         \n\
         [world]\n\
         name = \"world\"\n"
    )
}

async fn provision_horizon(
    http: &reqwest::Client,
    dir: &Path,
    server_name: &str,
    port: Option<u16>,
    horizon_repo: Option<&str>,
    requested_version: &str,
) -> ApiResult<(String, String, Vec<String>)> {
    let resolved = resolve_horizon_asset(http, horizon_repo, requested_version).await?;

    let lower_name = resolved.filename.to_ascii_lowercase();
    let download_path = dir.join(&resolved.filename);
    download_from_any_url(http, &resolved.download_urls, &download_path).await?;

    if lower_name.ends_with(".tar.gz") || lower_name.ends_with(".tgz") {
        let src = download_path.clone();
        let dst = dir.to_path_buf();
        let res = tokio::task::spawn_blocking(move || extract_targz_safe(&src, &dst))
            .await
            .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Extract join error: {e}")))?;
        let _ = tokio::fs::remove_file(&download_path).await;
        res.map_err(|msg| api_err(StatusCode::BAD_GATEWAY, msg))?;
    } else if lower_name.ends_with(".zip") {
        let src = download_path.clone();
        let dst = dir.to_path_buf();
        let res = tokio::task::spawn_blocking(move || crate::files::extract_zip_safe(&src, &dst))
            .await
            .map_err(|e| api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("Extract join error: {e}")))?;
        let _ = tokio::fs::remove_file(&download_path).await;
        res?;
    } else {
        let target_bin = if cfg!(windows) {
            dir.join("horizon-server.exe")
        } else {
            dir.join("horizon-server")
        };
        if download_path != target_bin {
            let _ = tokio::fs::rename(&download_path, &target_bin).await;
        }
        mark_executable(&target_bin);
    }

    let bin_path = find_horizon_binary(dir).ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!(
                "Downloaded Horizon asset '{}' did not contain a 'horizon-server' binary. Upload a server .zip via Import Zip or pass a custom executable.",
                resolved.filename
            ),
        )
    })?;

    // Auto-configure Horizon's server.toml if not already present.
    let toml_path = dir.join("server.toml");
    if !tokio::fs::try_exists(&toml_path).await.unwrap_or(false) {
        let content = render_horizon_server_toml(server_name, port.unwrap_or(25565));
        tokio::fs::write(&toml_path, content).await.map_err(|e| {
            api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed writing Horizon server.toml: {e}"),
            )
        })?;
    }

    Ok((
        resolved.tag,
        bin_path.to_string_lossy().into_owned(),
        vec!["run".to_string(), "--dir".to_string(), ".".to_string()],
    ))
}

async fn update_horizon_binary(
    http: &reqwest::Client,
    dir: &Path,
    requested_version: &str,
    horizon_repo: Option<&str>,
) -> ApiResult<String> {
    let resolved = resolve_horizon_asset(http, horizon_repo, requested_version).await?;

    let staging_dir = std::env::temp_dir().join(format!("horizon-update-{}", uuid::Uuid::new_v4()));
    tokio::fs::create_dir_all(&staging_dir).await.map_err(|e| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed creating Horizon staging directory: {e}"),
        )
    })?;

    let lower_name = resolved.filename.to_ascii_lowercase();
    let download_path = staging_dir.join(&resolved.filename);
    let stage_res: ApiResult<PathBuf> = async {
        download_from_any_url(http, &resolved.download_urls, &download_path).await?;

        if lower_name.ends_with(".tar.gz") || lower_name.ends_with(".tgz") {
            let src = download_path.clone();
            let dst = staging_dir.clone();
            let res = tokio::task::spawn_blocking(move || extract_targz_safe(&src, &dst))
                .await
                .map_err(|e| {
                    api_err(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Extract join error: {e}"),
                    )
                })?;
            let _ = tokio::fs::remove_file(&download_path).await;
            res.map_err(|msg| api_err(StatusCode::BAD_GATEWAY, msg))?;
            find_horizon_binary(&staging_dir).ok_or_else(|| {
                api_err(
                    StatusCode::BAD_REQUEST,
                    format!(
                        "Downloaded Horizon asset '{}' did not contain a 'horizon-server' binary",
                        resolved.filename
                    ),
                )
            })
        } else if lower_name.ends_with(".zip") {
            let src = download_path.clone();
            let dst = staging_dir.clone();
            let res =
                tokio::task::spawn_blocking(move || crate::files::extract_zip_safe(&src, &dst))
                    .await
                    .map_err(|e| {
                        api_err(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            format!("Extract join error: {e}"),
                        )
                    })?;
            let _ = tokio::fs::remove_file(&download_path).await;
            res?;
            find_horizon_binary(&staging_dir).ok_or_else(|| {
                api_err(
                    StatusCode::BAD_REQUEST,
                    format!(
                        "Downloaded Horizon asset '{}' did not contain a 'horizon-server' binary",
                        resolved.filename
                    ),
                )
            })
        } else {
            Ok(download_path.clone())
        }
    }
    .await;

    let staged_bin = match stage_res {
        Ok(p) => p,
        Err(e) => {
            let _ = tokio::fs::remove_dir_all(&staging_dir).await;
            return Err(e);
        }
    };

    let dest_bin = find_horizon_binary(dir).unwrap_or_else(|| {
        if cfg!(windows) {
            dir.join("horizon-server.exe")
        } else {
            dir.join("horizon-server")
        }
    });

    if let Err(e) = backup_if_exists(&dest_bin).await {
        let _ = tokio::fs::remove_dir_all(&staging_dir).await;
        return Err(e);
    }

    let copy_res = tokio::fs::copy(&staged_bin, &dest_bin).await;
    if let Err(e) = copy_res {
        let _ = tokio::fs::remove_dir_all(&staging_dir).await;
        return Err(api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed replacing Horizon binary '{}': {e}", dest_bin.display()),
        ));
    }

    // Also update sibling Horizon binaries (horizon-engine, horizon-client, horizon-prepare)
    // so the supervisor and engine stay in lockstep across upgrades.
    if let (Some(staged_dir), Some(dest_dir)) = (staged_bin.parent(), dest_bin.parent()) {
        for sibling in HORIZON_SIBLING_BINARIES {
            let src_sib = staged_dir.join(sibling);
            if src_sib.is_file() && src_sib != staged_bin {
                let dst_sib = dest_dir.join(sibling);
                let _ = tokio::fs::copy(&src_sib, &dst_sib).await;
                mark_executable(&dst_sib);
            }
        }
    }

    let _ = tokio::fs::remove_dir_all(&staging_dir).await;
    mark_executable(&dest_bin);
    Ok(resolved.tag)
}

fn jvm_jar_args(ram_min: u32, ram_max: u32, jar_name: &str) -> Vec<String> {
    vec![
        format!("-Xms{ram_min}M"),
        format!("-Xmx{ram_max}M"),
        "-jar".to_string(),
        jar_name.to_string(),
        "nogui".to_string(),
    ]
}

fn find_first_matching_jar(dir: &Path, prefixes: &[&str]) -> Option<String> {
    let entries = std::fs::read_dir(dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                let lower = name.to_ascii_lowercase();
                if lower.ends_with(".jar") && prefixes.iter().any(|p| lower.starts_with(p)) {
                    return Some(name.to_string());
                }
            }
        }
    }
    None
}

/// Auto-detect server launch `(executable, args)` from files present in `dir`.
pub(crate) fn detect_server_launch(dir: &Path) -> (String, Vec<String>) {
    if let Some(horizon_bin) = find_horizon_binary(dir) {
        return (
            horizon_bin.to_string_lossy().into_owned(),
            vec!["run".to_string(), "--dir".to_string(), ".".to_string()],
        );
    }

    let nf_lib = dir.join("libraries/net/neoforged/neoforge");
    if let Some(rel_args) = find_loader_args_file(dir, &nf_lib) {
        return (
            "java".to_string(),
            vec![
                "-Xms2048M".to_string(),
                "-Xmx4096M".to_string(),
                format!("@{rel_args}"),
                "nogui".to_string(),
            ],
        );
    }

    let forge_lib = dir.join("libraries/net/minecraftforge/forge");
    if let Some(rel_args) = find_loader_args_file(dir, &forge_lib) {
        return (
            "java".to_string(),
            vec![
                "-Xms2048M".to_string(),
                "-Xmx4096M".to_string(),
                format!("@{rel_args}"),
                "nogui".to_string(),
            ],
        );
    }

    for jar in ["fabric.jar", "fabric-server.jar", "paper.jar", "server.jar"] {
        if dir.join(jar).is_file() {
            return ("java".to_string(), jvm_jar_args(2048, 4096, jar));
        }
    }

    ("java".to_string(), jvm_jar_args(2048, 4096, "server.jar"))
}

fn parse_query_args(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.starts_with('[') {
        if let Ok(parsed) = serde_json::from_str::<Vec<String>>(trimmed) {
            return parsed;
        }
    }
    trimmed.split_whitespace().map(str::to_string).collect()
}

/// `POST /agent/servers/create`
pub async fn create_server(
    State(state): State<AppState>,
    Json(req): Json<CreateServerRequest>,
) -> impl IntoResponse {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "Server name is required").into_response();
    }

    let raw_id = req
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&name);
    let id = slugify(raw_id);
    if id.is_empty() {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Server ID/name must contain alphanumeric characters",
        )
        .into_response();
    }

    if state.processes.get(&id).await.is_some() {
        return api_err(
            StatusCode::CONFLICT,
            format!("Server with ID '{id}' already exists"),
        )
        .into_response();
    }

    let servers_dir = state.processes.servers_dir().await;
    let target_dir = servers_dir.join(&id);
    let dir_existed = target_dir.exists();

    if let Err(e) = tokio::fs::create_dir_all(&target_dir).await {
        return api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed creating server directory: {e}"),
        )
        .into_response();
    }

    let provision_res: ApiResult<(String, String, Vec<String>)> = async {
        if req.accept_eula {
            tokio::fs::write(target_dir.join("eula.txt"), b"eula=true\n")
                .await
                .map_err(|e| {
                    api_err(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        format!("Failed writing eula.txt: {e}"),
                    )
                })?;
        }

        if let Some(port) = req.port {
            let props_path = target_dir.join("server.properties");
            if !tokio::fs::try_exists(&props_path).await.unwrap_or(false) {
                tokio::fs::write(&props_path, format!("server-port={port}\n"))
                    .await
                    .map_err(|e| {
                        api_err(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            format!("Failed writing server.properties: {e}"),
                        )
                    })?;
            }
        }

        let ram_min = req.ram_min_mb.unwrap_or(1024).max(128);
        let ram_max = req.ram_max_mb.unwrap_or(4096).max(ram_min);

        match req.loader {
            ServerLoader::Vanilla => {
                provision_vanilla(&state.http, &target_dir, &req.version, ram_min, ram_max).await
            }
            ServerLoader::Paper => {
                provision_paper(&state.http, &target_dir, &req.version, ram_min, ram_max).await
            }
            ServerLoader::Fabric => {
                provision_fabric(&state.http, &target_dir, &req.version, ram_min, ram_max).await
            }
            ServerLoader::Forge => {
                provision_forge(&state.http, &target_dir, &req.version, ram_min, ram_max).await
            }
            ServerLoader::Neoforge => {
                provision_neoforge(&state.http, &target_dir, &req.version, ram_min, ram_max).await
            }
            ServerLoader::Horizon => {
                provision_horizon(
                    &state.http,
                    &target_dir,
                    &name,
                    req.port,
                    req.horizon_repo.as_deref(),
                    &req.version,
                )
                .await
            }
            ServerLoader::Custom => Ok((
                req.version.trim().to_string(),
                "java".to_string(),
                vec![
                    "-jar".to_string(),
                    "server.jar".to_string(),
                    "nogui".to_string(),
                ],
            )),
        }
    }
    .await;

    let (resolved_version, mut executable, mut args) = match provision_res {
        Ok(res) => res,
        Err(err_resp) => {
            if !dir_existed {
                let _ = tokio::fs::remove_dir_all(&target_dir).await;
            }
            return err_resp.into_response();
        }
    };

    if let Some(custom_exec) = req
        .executable
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        executable = custom_exec.to_string();
    }
    if let Some(custom_args) = req.args.as_ref().filter(|a| !a.is_empty()) {
        args = custom_args.clone();
    }

    let server_cfg = ServerConfig {
        id: id.clone(),
        name: name.clone(),
        working_dir: target_dir.to_string_lossy().into_owned(),
        executable,
        args,
        auto_restart: req.auto_restart,
        loader: Some(req.loader.as_str().to_string()),
        version: if resolved_version.is_empty() {
            None
        } else {
            Some(resolved_version.clone())
        },
        port: req.port,
    };

    let managed = match state.processes.add_server(server_cfg).await {
        Ok(m) => m,
        Err(e) => {
            if !dir_existed {
                let _ = tokio::fs::remove_dir_all(&target_dir).await;
            }
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed registering server '{id}': {e:#}"),
            )
            .into_response();
        }
    };

    let info = managed.info(&state.metrics).await;
    (
        StatusCode::CREATED,
        Json(CreateServerResponse {
            ok: true,
            server: info,
            message: format!("Provisioned {} server '{name}' ({id})", req.loader.as_str()),
        }),
    )
        .into_response()
}

/// `POST /agent/servers/import-zip`
pub async fn import_zip_server(
    State(state): State<AppState>,
    Query(query): Query<ImportZipQuery>,
    mut multipart: Multipart,
) -> impl IntoResponse {
    let name = query.name.trim().to_string();
    if name.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "Server name is required").into_response();
    }

    let raw_id = query
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&name);
    let id = slugify(raw_id);
    if id.is_empty() {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Server ID/name must contain alphanumeric characters",
        )
        .into_response();
    }

    if state.processes.get(&id).await.is_some() {
        return api_err(
            StatusCode::CONFLICT,
            format!("Server with ID '{id}' already exists"),
        )
        .into_response();
    }

    let servers_dir = state.processes.servers_dir().await;
    let target_dir = servers_dir.join(&id);
    let dir_existed = target_dir.exists();

    let temp_zip_path =
        std::env::temp_dir().join(format!("server-dash-import-{}.zip", uuid::Uuid::new_v4()));

    let mut received_zip = false;
    while let Some(mut field) = match multipart.next_field().await {
        Ok(f) => f,
        Err(e) => {
            let _ = tokio::fs::remove_file(&temp_zip_path).await;
            return api_err(
                StatusCode::BAD_REQUEST,
                format!("Invalid multipart upload: {e}"),
            )
            .into_response();
        }
    } {
        let is_file = field.file_name().is_some()
            || matches!(field.name(), Some("file") | Some("archive") | Some("zip"));
        if !is_file {
            continue;
        }

        let mut file = match tokio::fs::File::create(&temp_zip_path).await {
            Ok(f) => f,
            Err(e) => {
                return api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed creating temp zip file: {e}"),
                )
                .into_response();
            }
        };

        while let Some(chunk) = match field.chunk().await {
            Ok(c) => c,
            Err(e) => {
                let _ = tokio::fs::remove_file(&temp_zip_path).await;
                return api_err(
                    StatusCode::BAD_REQUEST,
                    format!("Failed reading uploaded zip stream: {e}"),
                )
                .into_response();
            }
        } {
            if let Err(e) = file.write_all(&chunk).await {
                let _ = tokio::fs::remove_file(&temp_zip_path).await;
                return api_err(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed writing temp zip file: {e}"),
                )
                .into_response();
            }
        }

        if let Err(e) = file.flush().await {
            let _ = tokio::fs::remove_file(&temp_zip_path).await;
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed flushing temp zip file: {e}"),
            )
            .into_response();
        }
        received_zip = true;
        break;
    }

    if !received_zip {
        let _ = tokio::fs::remove_file(&temp_zip_path).await;
        return api_err(
            StatusCode::BAD_REQUEST,
            "No .zip file field found in multipart upload",
        )
        .into_response();
    }

    if let Err(e) = tokio::fs::create_dir_all(&target_dir).await {
        let _ = tokio::fs::remove_file(&temp_zip_path).await;
        return api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed creating target server directory: {e}"),
        )
        .into_response();
    }

    let zip_for_extract = temp_zip_path.clone();
    let dest_for_extract = target_dir.clone();
    let extract_res = tokio::task::spawn_blocking(move || {
        crate::files::extract_zip_safe(&zip_for_extract, &dest_for_extract)
    })
    .await;
    let _ = tokio::fs::remove_file(&temp_zip_path).await;

    let extracted_count = match extract_res {
        Ok(Ok(count)) => count,
        Ok(Err(err_resp)) => {
            if !dir_existed {
                let _ = tokio::fs::remove_dir_all(&target_dir).await;
            }
            return err_resp.into_response();
        }
        Err(e) => {
            if !dir_existed {
                let _ = tokio::fs::remove_dir_all(&target_dir).await;
            }
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Zip extraction task failed: {e}"),
            )
            .into_response();
        }
    };

    let (detected_exec, detected_args) = detect_server_launch(&target_dir);
    let executable = query
        .executable
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or(detected_exec);
    let args = query
        .args
        .as_deref()
        .map(parse_query_args)
        .filter(|a| !a.is_empty())
        .unwrap_or(detected_args);

    let server_cfg = ServerConfig {
        id: id.clone(),
        name: name.clone(),
        working_dir: target_dir.to_string_lossy().into_owned(),
        executable,
        args,
        auto_restart: false,
        loader: query
            .loader
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        version: query
            .version
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string),
        port: query.port,
    };

    let managed = match state.processes.add_server(server_cfg).await {
        Ok(m) => m,
        Err(e) => {
            if !dir_existed {
                let _ = tokio::fs::remove_dir_all(&target_dir).await;
            }
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed registering imported server '{id}': {e:#}"),
            )
            .into_response();
        }
    };

    let info = managed.info(&state.metrics).await;
    (
        StatusCode::CREATED,
        Json(CreateServerResponse {
            ok: true,
            server: info,
            message: format!("Imported '{name}' ({id}) with {extracted_count} file(s)"),
        }),
    )
        .into_response()
}

/// `PUT /agent/servers/{server_id}/config`
pub async fn update_server_config(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Json(req): Json<UpdateServerConfigRequest>,
) -> impl IntoResponse {
    if state.processes.get(&server_id).await.is_none() {
        return api_err(
            StatusCode::NOT_FOUND,
            format!("Unknown server '{server_id}'"),
        )
        .into_response();
    }

    if let Err(e) = state.processes.update_server(&server_id, req).await {
        return api_err(StatusCode::BAD_REQUEST, format!("{e:#}")).into_response();
    }

    let Some(managed) = state.processes.get(&server_id).await else {
        return api_err(
            StatusCode::NOT_FOUND,
            format!("Unknown server '{server_id}'"),
        )
        .into_response();
    };

    let info = managed.info(&state.metrics).await;
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "server": info
        })),
    )
        .into_response()
}

/// `DELETE /agent/servers/{server_id}`
pub async fn delete_server(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Query(query): Query<DeleteServerQuery>,
) -> impl IntoResponse {
    if state.processes.get(&server_id).await.is_none() {
        return api_err(
            StatusCode::NOT_FOUND,
            format!("Unknown server '{server_id}'"),
        )
        .into_response();
    }

    match state
        .processes
        .remove_server(&server_id, query.delete_files)
        .await
    {
        Ok(()) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "ok": true,
                "server_id": server_id,
                "deleted_files": query.delete_files
            })),
        )
            .into_response(),
        Err(e) => api_err(StatusCode::BAD_REQUEST, format!("{e:#}")).into_response(),
    }
}

fn parse_loader_str(raw: &str) -> Option<ServerLoader> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "vanilla" => Some(ServerLoader::Vanilla),
        "paper" => Some(ServerLoader::Paper),
        "fabric" => Some(ServerLoader::Fabric),
        "forge" => Some(ServerLoader::Forge),
        "neoforge" => Some(ServerLoader::Neoforge),
        "horizon" => Some(ServerLoader::Horizon),
        "custom" => Some(ServerLoader::Custom),
        _ => None,
    }
}

fn detect_target_jar(args: &[String], default_jar: &str) -> String {
    for pair in args.windows(2) {
        if pair[0] == "-jar" {
            let candidate = pair[1].trim();
            if !candidate.is_empty()
                && Path::new(candidate)
                    .components()
                    .all(|c| matches!(c, Component::CurDir | Component::Normal(_)))
            {
                return candidate.to_string();
            }
        }
    }
    default_jar.to_string()
}

fn replace_loader_args_arg(
    current_args: &[String],
    prefix: &str,
    rel_args: &str,
) -> Option<Vec<String>> {
    let mut new_args = current_args.to_vec();
    let mut replaced = false;
    for arg in &mut new_args {
        let norm = arg.replace('\\', "/");
        if norm.starts_with(prefix)
            && (norm.ends_with("/unix_args.txt") || norm.ends_with("/win_args.txt"))
        {
            *arg = format!("@{rel_args}");
            replaced = true;
        }
    }
    if replaced && new_args != current_args {
        Some(new_args)
    } else {
        None
    }
}

/// `POST /agent/servers/{server_id}/update`
pub async fn update_server(
    State(state): State<AppState>,
    AxumPath(server_id): AxumPath<String>,
    Json(req): Json<UpdateServerRequest>,
) -> impl IntoResponse {
    let Some(server) = state.processes.get(&server_id).await else {
        return api_err(
            StatusCode::NOT_FOUND,
            format!("Unknown server '{server_id}'"),
        )
        .into_response();
    };

    let current_info = server.info(&state.metrics).await;
    if current_info.status != ServerStatus::Offline {
        return api_err(StatusCode::CONFLICT, "Stop the server before updating").into_response();
    }

    if let Err(e) = server.ensure_working_dir().await {
        return api_err(StatusCode::INTERNAL_SERVER_ERROR, format!("{e:#}")).into_response();
    }

    let cfg = server.config().await;
    let working_dir = server.working_dir().await;
    let detect = crate::detect::detect_server_metadata(&working_dir, &cfg.executable, &cfg.args);
    let previous_version = cfg.version.clone().or(detect.version.clone());

    let loader = match req.loader {
        Some(l) => l,
        None => {
            let raw_loader = cfg.loader.as_deref().or(detect.loader.as_deref());
            match raw_loader.and_then(parse_loader_str) {
                Some(l) => l,
                None => {
                    return api_err(
                        StatusCode::BAD_REQUEST,
                        "Could not determine server loader; provide 'loader' explicitly",
                    )
                    .into_response();
                }
            }
        }
    };

    if loader == ServerLoader::Custom {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Cannot automatically update a 'custom' server loader",
        )
        .into_response();
    }

    let update_res: ApiResult<(String, Option<Vec<String>>)> = async {
        match loader {
            ServerLoader::Vanilla => {
                let target_jar = detect_target_jar(&cfg.args, "server.jar");
                let ver =
                    install_vanilla_jar(&state.http, &working_dir, &req.version, &target_jar, true)
                        .await?;
                Ok((ver, None))
            }
            ServerLoader::Paper => {
                let target_jar = detect_target_jar(&cfg.args, "paper.jar");
                let ver =
                    install_paper_jar(&state.http, &working_dir, &req.version, &target_jar, true)
                        .await?;
                Ok((ver, None))
            }
            ServerLoader::Fabric => {
                let target_jar = detect_target_jar(&cfg.args, "fabric-server.jar");
                let ver =
                    install_fabric_jar(&state.http, &working_dir, &req.version, &target_jar, true)
                        .await?;
                Ok((ver, None))
            }
            ServerLoader::Forge => {
                let (target_ver, forge_ver) =
                    install_forge_server(&state.http, &working_dir, &req.version).await?;
                let args_file = platform_args_filename();
                let exact_rel =
                    format!("libraries/net/minecraftforge/forge/{target_ver}-{forge_ver}/{args_file}");
                let forge_lib = working_dir.join("libraries/net/minecraftforge/forge");
                let rel_args = if working_dir.join(&exact_rel).is_file() {
                    Some(exact_rel)
                } else {
                    find_loader_args_file(&working_dir, &forge_lib)
                };

                let new_args_opt = if let Some(rel) = rel_args {
                    replace_loader_args_arg(&cfg.args, "@libraries/net/minecraftforge/forge/", &rel)
                } else if working_dir.join("run.sh").exists()
                    || working_dir.join("run.bat").exists()
                    || find_first_matching_jar(&working_dir, &["forge-", "minecraft_server"])
                        .is_some()
                {
                    None
                } else {
                    return Err(api_err(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        "Forge installer completed, but no args file, run script, or server jar was found",
                    ));
                };
                Ok((target_ver, new_args_opt))
            }
            ServerLoader::Neoforge => {
                let (resolved_ver, chosen_nf) =
                    install_neoforge_server(&state.http, &working_dir, &req.version).await?;
                let args_file = platform_args_filename();
                let exact_rel =
                    format!("libraries/net/neoforged/neoforge/{chosen_nf}/{args_file}");
                let nf_lib = working_dir.join("libraries/net/neoforged/neoforge");
                let rel_args = if working_dir.join(&exact_rel).is_file() {
                    exact_rel
                } else {
                    find_loader_args_file(&working_dir, &nf_lib).ok_or_else(|| {
                        api_err(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "NeoForge installer completed, but no args file was generated",
                        )
                    })?
                };
                let new_args_opt =
                    replace_loader_args_arg(&cfg.args, "@libraries/net/neoforged/neoforge/", &rel_args);
                Ok((resolved_ver, new_args_opt))
            }
            ServerLoader::Horizon => {
                let resolved_ver = update_horizon_binary(
                    &state.http,
                    &working_dir,
                    &req.version,
                    req.horizon_repo.as_deref(),
                )
                .await?;
                Ok((resolved_ver, None))
            }
            ServerLoader::Custom => unreachable!(),
        }
    }
    .await;

    let (resolved_version, new_args_opt) = match update_res {
        Ok(res) => res,
        Err(err_resp) => return err_resp.into_response(),
    };

    if let Err(e) = state
        .processes
        .update_server(
            &server_id,
            UpdateServerConfigRequest {
                loader: Some(loader.as_str().to_string()),
                version: Some(resolved_version.clone()),
                args: new_args_opt,
                ..Default::default()
            },
        )
        .await
    {
        return api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Server files updated, but failed saving config: {e:#}"),
        )
        .into_response();
    }

    let updated_info = match state.processes.get(&server_id).await {
        Some(m) => m.info(&state.metrics).await,
        None => {
            return api_err(
                StatusCode::NOT_FOUND,
                format!("Unknown server '{server_id}'"),
            )
            .into_response();
        }
    };

    let message = match &previous_version {
        Some(prev) => format!(
            "Updated {} server '{}' from {} to {}",
            loader.as_str(),
            cfg.name,
            prev,
            resolved_version
        ),
        None => format!(
            "Updated {} server '{}' to {}",
            loader.as_str(),
            cfg.name,
            resolved_version
        ),
    };

    (
        StatusCode::OK,
        Json(UpdateServerResponse {
            ok: true,
            server: updated_info,
            previous_version,
            new_version: resolved_version,
            message,
        }),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    fn sample_horizon_payload() -> HorizonDistPayload {
        HorizonDistPayload {
            bases: vec!["https://dl.playhorizon.dev/{tag}/{file}".to_string()],
            tags: vec![
                HorizonDistTag {
                    tag: "launcher@0.2.133".to_string(),
                    files: vec![HorizonDistFile {
                        name: "horizon-launcher-linux-x86_64.tar.gz".to_string(),
                    }],
                },
                HorizonDistTag {
                    tag: "sdk-0342a42".to_string(),
                    files: vec![HorizonDistFile {
                        name: "engine-x86_64-unknown-linux-gnu-server.tar.xz".to_string(),
                    }],
                },
                HorizonDistTag {
                    tag: "nightly-2026-12-25-0342a42".to_string(),
                    files: vec![
                        HorizonDistFile {
                            name: "horizon-linux-x86_64.tar.gz".to_string(),
                        },
                        HorizonDistFile {
                            name: "horizon-server-linux-x86_64.tar.gz".to_string(),
                        },
                        HorizonDistFile {
                            name: "horizon-windows-x64.zip".to_string(),
                        },
                        HorizonDistFile {
                            name: "horizon-windows-arm64.zip".to_string(),
                        },
                        HorizonDistFile {
                            name: "horizon-macos-arm64.zip".to_string(),
                        },
                        HorizonDistFile {
                            name: "horizon-source.tar.gz".to_string(),
                        },
                    ],
                },
                HorizonDistTag {
                    tag: "nightly-2026-12-24-ee172b7".to_string(),
                    files: vec![HorizonDistFile {
                        name: "horizon-server-linux-x86_64.tar.gz".to_string(),
                    }],
                },
            ],
        }
    }

    #[test]
    fn horizon_dist_selects_platform_server_asset_and_skips_launcher() {
        let payload = sample_horizon_payload();

        let linux = select_horizon_dist_asset_for(&payload, "latest", "linux", "x86_64").unwrap();
        assert_eq!(linux.tag, "nightly-2026-12-25-0342a42");
        assert_eq!(linux.filename, "horizon-server-linux-x86_64.tar.gz");
        assert_eq!(
            linux.download_urls,
            vec!["https://dl.playhorizon.dev/nightly-2026-12-25-0342a42/horizon-server-linux-x86_64.tar.gz"]
        );

        let win_x64 = select_horizon_dist_asset_for(&payload, "latest", "windows", "x86_64").unwrap();
        assert_eq!(win_x64.filename, "horizon-windows-x64.zip");

        let win_arm = select_horizon_dist_asset_for(&payload, "latest", "windows", "aarch64").unwrap();
        assert_eq!(win_arm.filename, "horizon-windows-arm64.zip");

        let pinned = select_horizon_dist_asset_for(
            &payload,
            "nightly-2026-12-24-ee172b7",
            "linux",
            "x86_64",
        )
        .unwrap();
        assert_eq!(pinned.tag, "nightly-2026-12-24-ee172b7");

        // Linux aarch64 has no prebuilt archive in the sample feed.
        assert!(select_horizon_dist_asset_for(&payload, "latest", "linux", "aarch64").is_none());
    }

    #[test]
    fn horizon_github_selector_ignores_launcher_and_source() {
        let assets = vec![
            GitHubAsset {
                name: "horizon-launcher-linux-x86_64.tar.gz".to_string(),
                browser_download_url: "https://example.invalid/launcher.tar.gz".to_string(),
            },
            GitHubAsset {
                name: "horizon-source.tar.gz".to_string(),
                browser_download_url: "https://example.invalid/source.tar.gz".to_string(),
            },
            GitHubAsset {
                name: "horizon-server-linux-x86_64.tar.gz.sha256".to_string(),
                browser_download_url: "https://example.invalid/sha".to_string(),
            },
        ];
        assert!(select_horizon_github_asset_for(&assets, "linux", "x86_64").is_none());
    }

    #[test]
    fn renders_valid_horizon_server_toml() {
        let content = render_horizon_server_toml("Colton's \"Horizon\" SMP", 25577);
        let parsed: toml::Value = toml::from_str(&content).expect("valid TOML");
        assert_eq!(parsed["server"]["port"].as_integer(), Some(25577));
        assert_eq!(
            parsed["server"]["motd"].as_str(),
            Some("Colton's \"Horizon\" SMP")
        );
    }

    #[test]
    fn selects_neoforge_versions_for_legacy_and_modern_mc() {
        let versions: Vec<String> = vec![
            "21.0.167",
            "21.4.123-beta",
            "21.4.124",
            "26.4.0.34-beta",
            "26.4.1.5-beta",
        ]
        .into_iter()
        .map(String::from)
        .collect();

        assert_eq!(select_neoforge_version(&versions, "1.21").as_deref(), Some("21.0.167"));
        assert_eq!(select_neoforge_version(&versions, "1.21.4").as_deref(), Some("21.4.124"));
        assert_eq!(select_neoforge_version(&versions, "26.4").as_deref(), Some("26.4.0.34-beta"));
        assert_eq!(select_neoforge_version(&versions, "26.4.1").as_deref(), Some("26.4.1.5-beta"));
        assert_eq!(select_neoforge_version(&versions, "latest").as_deref(), Some("21.4.124"));
    }

    #[test]
    fn picks_newest_forge_promo_mc_version() {
        let mut promos = HashMap::new();
        promos.insert("1.20.1-recommended".to_string(), "47.3.0".to_string());
        promos.insert("1.21.4-latest".to_string(), "54.0.1".to_string());
        promos.insert("26.4.1-latest".to_string(), "63.0.1".to_string());
        assert_eq!(newest_forge_promo_mc_version(&promos).as_deref(), Some("26.4.1"));
    }

    #[test]
    fn replaces_unix_and_win_loader_args() {
        let args = vec![
            "-Xms1024M".to_string(),
            "@libraries/net/neoforged/neoforge/26.4.0.34-beta/win_args.txt".to_string(),
            "nogui".to_string(),
        ];
        let updated = replace_loader_args_arg(
            &args,
            "@libraries/net/neoforged/neoforge/",
            "libraries/net/neoforged/neoforge/26.4.1.5-beta/win_args.txt",
        )
        .unwrap();
        assert_eq!(
            updated[1],
            "@libraries/net/neoforged/neoforge/26.4.1.5-beta/win_args.txt"
        );
    }

    #[test]
    fn detects_horizon_foreground_launch() {
        let dir = TempDir::new().unwrap();
        let bin_name = if cfg!(windows) {
            "horizon-server.exe"
        } else {
            "horizon-server"
        };
        std::fs::write(dir.path().join(bin_name), b"").unwrap();
        let (exe, args) = detect_server_launch(dir.path());
        assert!(exe.ends_with(bin_name));
        assert_eq!(args, vec!["run", "--dir", "."]);
    }
}
