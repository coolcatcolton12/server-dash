//! Controller TOML configuration loading and default generation.

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Top-level configuration loaded from `controller.toml`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ControllerConfig {
    pub bind_addr: String,
    pub tls_cert: String,
    pub tls_key: String,
    pub rp_id: String,
    pub rp_origin: String,
    pub database_url: String,
    #[serde(default)]
    pub nodes: Vec<NodeConfig>,
}

/// Configuration for a single remote or local agent node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeConfig {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub role: Option<String>,
    pub url: String,
    #[serde(default)]
    pub advertise_url: Option<String>,
    pub token: String,
}

impl Default for ControllerConfig {
    fn default() -> Self {
        Self {
            bind_addr: "0.0.0.0:8080".to_string(),
            tls_cert: "certs/cert.pem".to_string(),
            tls_key: "certs/key.pem".to_string(),
            rp_id: "dashboard.serv".to_string(),
            rp_origin: "https://dashboard.serv:8080".to_string(),
            database_url: "sqlite:controller.db?mode=rwc".to_string(),
            nodes: vec![NodeConfig {
                id: "local".to_string(),
                name: "Local PC".to_string(),
                role: Some("host".to_string()),
                url: "http://127.0.0.1:9090".to_string(),
                advertise_url: None,
                token: "change-me-secret-token".to_string(),
            }],
        }
    }
}

/// Resolve config path from `CONTROLLER_CONFIG` env var, `./controller.toml`, or `./controller/controller.toml`.
pub fn resolve_config_path() -> PathBuf {
    if let Ok(custom) = std::env::var("CONTROLLER_CONFIG") {
        if !custom.trim().is_empty() {
            return PathBuf::from(custom);
        }
    }
    let local = PathBuf::from("controller.toml");
    if local.exists() {
        return local;
    }
    let nested = PathBuf::from("controller").join("controller.toml");
    if nested.exists() {
        return nested;
    }
    local
}

/// Load `ControllerConfig` from `path`, creating a default TOML file if it does not exist.
pub fn load_or_create(path: &Path) -> Result<ControllerConfig> {
    if !path.exists() {
        let default_cfg = ControllerConfig::default();
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .with_context(|| format!("failed to create config dir {}", parent.display()))?;
            }
        }
        let serialized = toml::to_string_pretty(&default_cfg)
            .context("failed to serialize default controller config")?;
        std::fs::write(path, serialized)
            .with_context(|| format!("failed to write default config {}", path.display()))?;
        tracing::info!("Generated default controller config at {}", path.display());
        return Ok(default_cfg);
    }

    let raw = std::fs::read_to_string(path)
        .with_context(|| format!("failed to read controller config {}", path.display()))?;
    let cfg: ControllerConfig = toml::from_str(&raw)
        .with_context(|| format!("failed to parse controller config {}", path.display()))?;
    Ok(cfg)
}
