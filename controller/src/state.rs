//! Shared controller application state.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::FromRef;
use axum_extra::extract::cookie::Key;
use sqlx::SqlitePool;
use tokio::sync::RwLock;
use webauthn_rs::prelude::{PasskeyAuthentication, PasskeyRegistration, Webauthn};

use crate::config::{ControllerConfig, NodeConfig};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<ControllerConfig>,
    pub db: SqlitePool,
    pub webauthn: Arc<Webauthn>,
    pub http: reqwest::Client,
    pub cookie_key: Key,
    pub pending_reg: Arc<RwLock<HashMap<String, (PasskeyRegistration, Instant)>>>,
    pub pending_auth: Arc<RwLock<HashMap<String, (PasskeyAuthentication, Instant)>>>,
}

impl FromRef<AppState> for Key {
    fn from_ref(state: &AppState) -> Self {
        state.cookie_key.clone()
    }
}

impl AppState {
    pub fn find_node(&self, node_id: &str) -> Option<&NodeConfig> {
        self.config.nodes.iter().find(|n| n.id == node_id)
    }
}
