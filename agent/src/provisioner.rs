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
    ApiError, CreateServerRequest, CreateServerResponse, ServerLoader, UpdateServerConfigRequest,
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

async fn provision_vanilla(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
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

    download_to_file(http, &server_url, &dir.join("server.jar")).await?;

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

async fn provision_paper(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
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
    download_to_file(http, &jar_url, &dir.join("paper.jar")).await?;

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

async fn provision_fabric(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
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
    download_to_file(http, &jar_url, &dir.join("fabric-server.jar")).await?;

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

/// Recursively locate `target_filename` inside `search_root`, returning its path relative to `server_dir` with `/` separators.
fn find_relative_file(
    server_dir: &Path,
    search_root: &Path,
    target_filename: &str,
) -> Option<String> {
    if !search_root.exists() {
        return None;
    }
    let mut stack = vec![search_root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let entries = std::fs::read_dir(&dir).ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if path.file_name().and_then(|n| n.to_str()) == Some(target_filename) {
                if let Ok(rel) = path.strip_prefix(server_dir) {
                    return Some(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    None
}

async fn provision_forge(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let target_ver = if version.trim().is_empty() || version.eq_ignore_ascii_case("latest") {
        resolve_mojang_latest_release(http).await?.0
    } else {
        version.trim().to_string()
    };

    let promos: ForgePromosResponse = fetch_json(
        http,
        "https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json",
    )
    .await?;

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

    let installer_url = format!(
        "https://maven.minecraftforge.net/net/minecraftforge/forge/{target_ver}-{forge_ver}/forge-{target_ver}-{forge_ver}-installer.jar"
    );
    let installer_path = dir.join("forge-installer.jar");
    download_to_file(http, &installer_url, &installer_path).await?;
    run_java_installer(dir, "forge-installer.jar").await?;
    let _ = tokio::fs::remove_file(&installer_path).await;

    let forge_lib = dir.join("libraries/net/minecraftforge/forge");
    if let Some(rel_args) = find_relative_file(dir, &forge_lib, "unix_args.txt") {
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

    if dir.join("run.sh").exists() {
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
        "Forge installer completed, but no unix_args.txt, run.sh, or server jar was found",
    ))
}

#[derive(Deserialize)]
struct NeoforgeVersionsResponse {
    versions: Vec<String>,
}

fn neoforge_prefix(mc_ver: &str) -> String {
    let trimmed = mc_ver.trim();
    if let Some(rest) = trimmed.strip_prefix("1.") {
        if rest.contains('.') {
            format!("{rest}.")
        } else {
            format!("{rest}.0.")
        }
    } else if trimmed.ends_with('.') {
        trimmed.to_string()
    } else {
        format!("{trimmed}.")
    }
}

async fn provision_neoforge(
    http: &reqwest::Client,
    dir: &Path,
    version: &str,
    ram_min: u32,
    ram_max: u32,
) -> ApiResult<(String, String, Vec<String>)> {
    let resp: NeoforgeVersionsResponse = fetch_json(
        http,
        "https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge",
    )
    .await?;

    let target_ver = version.trim().to_string();
    let chosen_nf = if target_ver.is_empty() || target_ver.eq_ignore_ascii_case("latest") {
        resp.versions
            .iter()
            .rfind(|v| !v.contains("-beta"))
            .or_else(|| resp.versions.last())
            .cloned()
    } else {
        let prefix = neoforge_prefix(&target_ver);
        let matching: Vec<&String> = resp
            .versions
            .iter()
            .filter(|v| v.starts_with(&prefix))
            .collect();
        matching
            .iter()
            .rfind(|v| !v.contains("-beta"))
            .or_else(|| matching.last())
            .map(|v| (*v).clone())
    }
    .ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!("No NeoForge release found for Minecraft '{target_ver}'"),
        )
    })?;

    let installer_url = format!(
        "https://maven.neoforged.net/releases/net/neoforged/neoforge/{chosen_nf}/neoforge-{chosen_nf}-installer.jar"
    );
    let installer_path = dir.join("neoforge-installer.jar");
    download_to_file(http, &installer_url, &installer_path).await?;
    run_java_installer(dir, "neoforge-installer.jar").await?;
    let _ = tokio::fs::remove_file(&installer_path).await;

    let nf_lib = dir.join("libraries/net/neoforged/neoforge");
    let rel_args = find_relative_file(dir, &nf_lib, "unix_args.txt").ok_or_else(|| {
        api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            "NeoForge installer completed, but unix_args.txt was not generated",
        )
    })?;

    let resolved_ver = if target_ver.is_empty() || target_ver.eq_ignore_ascii_case("latest") {
        chosen_nf
    } else {
        target_ver
    };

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

fn select_horizon_asset(assets: &[GitHubAsset]) -> Option<&GitHubAsset> {
    let os_tokens: &[&str] = match std::env::consts::OS {
        "linux" => &["linux", "unknown-linux"],
        "windows" => &["windows", "win64", "pc-windows"],
        "macos" => &["macos", "darwin", "apple-darwin", "osx"],
        other => &[other],
    };
    let arch_tokens: &[&str] = match std::env::consts::ARCH {
        "x86_64" => &["x86_64", "amd64", "x64"],
        "aarch64" => &["aarch64", "arm64"],
        other => &[other],
    };

    let ignored_suffixes = [".sha256", ".sha512", ".sig", ".asc", ".txt", ".md", ".json"];

    assets
        .iter()
        .filter_map(|asset| {
            let lower = asset.name.to_ascii_lowercase();
            if ignored_suffixes.iter().any(|ext| lower.ends_with(ext)) {
                return None;
            }
            let os_match = os_tokens.iter().any(|tok| lower.contains(tok));
            if !os_match {
                return None;
            }
            let arch_match = arch_tokens.iter().any(|tok| lower.contains(tok));
            let mut score = if arch_match { 100 } else { 10 };
            if lower.ends_with(".tar.gz") || lower.ends_with(".tgz") {
                score += 20;
            } else if lower.ends_with(".zip") {
                score += 15;
            } else if lower.contains("horizon") {
                score += 10;
            }
            Some((score, asset))
        })
        .max_by_key(|(score, _)| *score)
        .map(|(_, asset)| asset)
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

fn find_horizon_binary(dir: &Path) -> Option<PathBuf> {
    let candidates = if cfg!(windows) {
        ["horizon-server.exe", "horizon.exe", "horizon-server", "horizon"]
    } else {
        ["horizon-server", "horizon", "horizon-server.exe", "horizon.exe"]
    };

    for name in candidates {
        let direct = dir.join(name);
        if direct.is_file() {
            mark_executable(&direct);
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
                        mark_executable(&nested);
                        return Some(nested);
                    }
                }
            }
        }
    }

    None
}

async fn fetch_github_release(http: &reqwest::Client, repo: &str) -> ApiResult<GitHubRelease> {
    let latest_url = format!("https://api.github.com/repos/{repo}/releases/latest");
    let resp = http
        .get(&latest_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| api_err(StatusCode::BAD_GATEWAY, format!("GitHub API error: {e}")))?;

    if resp.status().is_success() {
        return resp.json::<GitHubRelease>().await.map_err(|e| {
            api_err(
                StatusCode::BAD_GATEWAY,
                format!("Invalid GitHub release JSON: {e}"),
            )
        });
    }

    // Fallback to `/releases` in case only prereleases exist.
    let list_url = format!("https://api.github.com/repos/{repo}/releases?per_page=5");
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
                "No prebuilt Horizon release found in '{repo}' (GitHub returned {}). Upload a server .zip via Import Zip or provide a custom horizon_repo.",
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

    releases.into_iter().next().ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!(
                "Repository '{repo}' has no published releases. Upload a server .zip via Import Zip or provide a custom horizon_repo."
            ),
        )
    })
}

async fn provision_horizon(
    http: &reqwest::Client,
    dir: &Path,
    horizon_repo: Option<&str>,
    requested_version: &str,
) -> ApiResult<(String, String, Vec<String>)> {
    let raw_repo = horizon_repo
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Far-Beyond-Dev/Horizon");
    let repo = validate_github_repo(raw_repo)?;

    let release = fetch_github_release(http, repo).await?;
    let asset = select_horizon_asset(&release.assets).ok_or_else(|| {
        api_err(
            StatusCode::BAD_REQUEST,
            format!(
                "No prebuilt Horizon binary asset found for {}/{} in '{repo}' release '{}'. Upload a server .zip via Import Zip or provide a custom horizon_repo.",
                std::env::consts::OS,
                std::env::consts::ARCH,
                release.tag_name
            ),
        )
    })?;

    let lower_name = asset.name.to_ascii_lowercase();
    let download_path = dir.join(&asset.name);
    download_to_file(http, &asset.browser_download_url, &download_path).await?;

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
                asset.name
            ),
        )
    })?;

    let resolved_ver = if requested_version.trim().is_empty()
        || requested_version.eq_ignore_ascii_case("latest")
    {
        release.tag_name
    } else {
        requested_version.trim().to_string()
    };

    Ok((
        resolved_ver,
        bin_path.to_string_lossy().into_owned(),
        vec!["start".to_string(), "--dir".to_string(), ".".to_string()],
    ))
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
            vec!["start".to_string(), "--dir".to_string(), ".".to_string()],
        );
    }

    let nf_lib = dir.join("libraries/net/neoforged/neoforge");
    if let Some(rel_args) = find_relative_file(dir, &nf_lib, "unix_args.txt") {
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
    if let Some(rel_args) = find_relative_file(dir, &forge_lib, "unix_args.txt") {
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

        let ram_min = req.ram_min_mb.unwrap_or(1024);
        let ram_max = req.ram_max_mb.unwrap_or(4096);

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
