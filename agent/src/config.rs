//! Agent TOML configuration loading and default generation.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[cfg(unix)]
fn default_servers_dir() -> String {
    "/servers".to_string()
}

#[cfg(not(unix))]
fn default_servers_dir() -> String {
    "./servers".to_string()
}

/// Top-level configuration loaded from `agent.toml`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentConfig {
    pub bind_addr: String,
    pub auth_token: String,
    #[serde(default = "default_servers_dir")]
    pub servers_dir: String,
    #[serde(default)]
    pub servers: Vec<ServerConfig>,
}

/// Configuration for a single managed game server process.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerConfig {
    pub id: String,
    pub name: String,
    pub working_dir: String,
    pub executable: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub auto_restart: bool,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
}

impl Default for AgentConfig {
    fn default() -> Self {
        Self {
            bind_addr: "127.0.0.1:9090".to_string(),
            auth_token: "change-me-secret-token".to_string(),
            servers_dir: default_servers_dir(),
            servers: vec![ServerConfig {
                id: "srv-smp".to_string(),
                name: "Survival SMP".to_string(),
                working_dir: "./servers/smp".to_string(),
                executable: "java".to_string(),
                args: vec![
                    "-Xms2G".to_string(),
                    "-Xmx4G".to_string(),
                    "-jar".to_string(),
                    "server.jar".to_string(),
                    "nogui".to_string(),
                ],
                auto_restart: false,
                loader: None,
                version: None,
                port: None,
            }],
        }
    }
}

/// Atomically persist `AgentConfig` as pretty TOML by writing a sibling temp file and renaming.
pub fn save(path: &Path, cfg: &AgentConfig) -> Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            std::fs::create_dir_all(parent)
                .with_context(|| format!("failed to create config dir {}", parent.display()))?;
        }
    }

    let serialized =
        toml::to_string_pretty(cfg).context("failed to serialize agent config")?;

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("agent.toml");
    let tmp_name = format!(".{file_name}.{}.tmp", uuid::Uuid::new_v4());
    let tmp_path = match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => parent.join(tmp_name),
        _ => PathBuf::from(tmp_name),
    };

    if let Err(err) = std::fs::write(&tmp_path, serialized) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err)
            .with_context(|| format!("failed to write temp config {}", tmp_path.display()));
    }

    if let Err(err) = std::fs::rename(&tmp_path, path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(err)
            .with_context(|| format!("failed to rename temp config to {}", path.display()));
    }

    Ok(())
}

/// Resolve config path from `AGENT_CONFIG` env var, `./agent.toml`, or `./agent/agent.toml`.
pub fn resolve_config_path() -> PathBuf {
    if let Ok(custom) = std::env::var("AGENT_CONFIG") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    let local = PathBuf::from("agent.toml");
    if local.exists() {
        return local;
    }
    let nested = PathBuf::from("agent").join("agent.toml");
    if nested.exists() {
        return nested;
    }
    local
}

/// Load `AgentConfig` from `path`, creating a default TOML file if it does not exist.
pub fn load_or_create(path: &Path) -> Result<AgentConfig> {
    if !path.exists() {
        let default_cfg = AgentConfig::default();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .with_context(|| format!("failed to create config dir {}", parent.display()))?;
            }
        }
        let serialized = toml::to_string_pretty(&default_cfg)
            .context("failed to serialize default agent config")?;
        std::fs::write(path, serialized)
            .with_context(|| format!("failed to write default config {}", path.display()))?;
        tracing::info!("Generated default agent config at {}", path.display());
        return Ok(default_cfg);
    }

    let raw = std::fs::read_to_string(path)
        .with_context(|| format!("failed to read agent config {}", path.display()))?;
    let cfg: AgentConfig = toml::from_str(&raw)
        .with_context(|| format!("failed to parse agent config {}", path.display()))?;
    Ok(cfg)
}
