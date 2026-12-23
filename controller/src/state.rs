//! Shared controller application state.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::FromRef;
use axum_extra::extract::cookie::Key;
use sqlx::SqlitePool;
use tokio::sync::RwLock;
use webauthn_rs::prelude::{PasskeyAuthentication, PasskeyRegistration, Webauthn};

use shared::TransferStatus;

use crate::config::ControllerConfig;
use crate::db::{self, NodeRecord};

#[derive(Clone)]
pub struct AppState {
    pub config: Arc<ControllerConfig>,
    pub db: SqlitePool,
    pub webauthn: Arc<Webauthn>,
    pub http: reqwest::Client,
    pub cookie_key: Key,
    pub pending_reg: Arc<RwLock<HashMap<String, (PasskeyRegistration, Instant)>>>,
    pub pending_auth: Arc<RwLock<HashMap<String, (PasskeyAuthentication, Instant)>>>,
    pub transfers: Arc<RwLock<HashMap<String, TransferStatus>>>,
}

impl FromRef<AppState> for Key {
    fn from_ref(state: &AppState) -> Self {
        state.cookie_key.clone()
    }
}

impl AppState {
    /// Look up a registered node from SQLite by its ID.
    pub async fn resolve_node(&self, node_id: &str) -> Option<NodeRecord> {
        match db::get_node(&self.db, node_id).await {
            Ok(node) => node,
            Err(err) => {
                tracing::warn!("Failed to resolve node '{node_id}': {err:#}");
                None
            }
        }
    }
}
