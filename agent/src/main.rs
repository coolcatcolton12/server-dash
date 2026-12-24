//! Standalone game server management agent daemon.

mod auth;
mod config;
mod detect;
mod files;
mod mc_ping;
mod metrics;
mod process;
mod provisioner;
mod transfer;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        DefaultBodyLimit, Path, State,
    },
    http::StatusCode,
    middleware,
    response::IntoResponse,
    routing::{delete, get, post, put},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use shared::{
    AgentHostMetrics, AgentServerInfo, ApiError, ConsoleClientMessage, ConsoleServerMessage,
    PowerActionRequest, PowerActionResponse,
};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::RwLock;
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

use crate::metrics::MetricsCollector;
use crate::process::ProcessManager;

#[derive(Clone)]
pub struct AppState {
    pub auth_token: Arc<String>,
    pub metrics: MetricsCollector,
    pub processes: ProcessManager,
    pub transfers: transfer::TransferTracker,
    pub http: reqwest::Client,
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "agent=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let cfg_path = config::resolve_config_path();
    let cfg = config::load_or_create(&cfg_path)?;
    tracing::info!(
        "Loaded agent config from {} ({} server(s))",
        cfg_path.display(),
        cfg.servers.len()
    );

    if cfg.auth_token == "change-me-secret-token" {
        tracing::warn!(
            "Using default auth_token 'change-me-secret-token'; please update {}",
            cfg_path.display()
        );
    }

    let addr: SocketAddr = cfg
        .bind_addr
        .parse()
        .with_context(|| format!("invalid bind_addr '{}'", cfg.bind_addr))?;

    let auth_token = Arc::new(cfg.auth_token.clone());
    let servers_dir = PathBuf::from(&cfg.servers_dir);

    let http = reqwest::Client::builder()
        .user_agent("ServerDash/0.1 (github.com/coolcatcolton12/server-dash)")
        .build()
        .context("failed to build HTTP client")?;

    let state = AppState {
        auth_token,
        metrics: MetricsCollector::start(servers_dir),
        processes: ProcessManager::new(cfg_path.clone(), cfg),
        transfers: Arc::new(RwLock::new(HashMap::new())),
        http,
    };

    let json_routes = Router::new()
        .route("/agent/metrics", get(get_metrics))
        .route("/agent/servers", get(get_servers))
        .route("/agent/servers/create", post(provisioner::create_server))
        .route(
            "/agent/servers/{server_id}/config",
            put(provisioner::update_server_config),
        )
        .route(
            "/agent/servers/{server_id}/update",
            post(provisioner::update_server),
        )
        .route(
            "/agent/servers/{server_id}",
            delete(provisioner::delete_server),
        )
        .route("/agent/servers/{server_id}/action", post(server_action))
        .route("/agent/servers/{server_id}/console", get(server_console))
        .route("/agent/servers/{server_id}/files", get(files::list_files))
        .route(
            "/agent/servers/{server_id}/files/hashes",
            get(files::hash_files),
        )
        .route(
            "/agent/servers/{server_id}/files",
            delete(files::delete_path),
        )
        .route(
            "/agent/servers/{server_id}/files/read",
            get(files::read_file),
        )
        .route(
            "/agent/servers/{server_id}/files/write",
            post(files::write_file),
        )
        .route(
            "/agent/servers/{server_id}/files/mkdir",
            post(files::mkdir),
        )
        .route(
            "/agent/servers/{server_id}/files/rename",
            post(files::rename_path),
        )
        .route(
            "/agent/servers/{server_id}/files/download-url",
            post(files::download_from_url),
        )
        .route(
            "/agent/servers/{server_id}/transfer/export",
            get(transfer::export_stream),
        )
        .route(
            "/agent/servers/transfer/pull",
            post(transfer::pull_transfer),
        )
        .route(
            "/agent/transfers/{transfer_id}",
            get(transfer::get_transfer),
        )
        .layer(DefaultBodyLimit::max(100 * 1024 * 1024));

    let upload_routes = Router::new()
        .route(
            "/agent/servers/import-zip",
            post(provisioner::import_zip_server),
        )
        .route(
            "/agent/servers/{server_id}/files/upload",
            post(files::upload_files),
        )
        .route(
            "/agent/servers/{server_id}/files/upload-zip",
            post(files::upload_zip),
        )
        .layer(DefaultBodyLimit::disable());

    let app = Router::new()
        .merge(json_routes)
        .merge(upload_routes)
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            auth::require_bearer_token,
        ))
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .with_context(|| format!("failed to bind agent on {addr}"))?;
    tracing::info!("Agent listening on http://{addr}");

    axum::serve(listener, app)
        .await
        .context("agent server error")?;
    Ok(())
}

async fn get_metrics(State(state): State<AppState>) -> Json<AgentHostMetrics> {
    Json(state.metrics.host_metrics().await)
}

async fn get_servers(State(state): State<AppState>) -> Json<Vec<AgentServerInfo>> {
    Json(state.processes.list_info(&state.metrics).await)
}

async fn server_action(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    Json(req): Json<PowerActionRequest>,
) -> impl IntoResponse {
    let Some(server) = state.processes.get(&server_id).await else {
        return (
            StatusCode::NOT_FOUND,
            Json(ApiError::new(format!("Unknown server '{server_id}'"))),
        )
            .into_response();
    };

    match server.perform_action(req.action).await {
        Ok(status) => (
            StatusCode::OK,
            Json(PowerActionResponse {
                ok: true,
                status,
                message: None,
            }),
        )
            .into_response(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(ApiError::new(format!("{err:#}"))),
        )
            .into_response(),
    }
}

async fn server_console(
    State(state): State<AppState>,
    Path(server_id): Path<String>,
    ws: WebSocketUpgrade,
) -> impl IntoResponse {
    let Some(server) = state.processes.get(&server_id).await else {
        return (
            StatusCode::NOT_FOUND,
            Json(ApiError::new(format!("Unknown server '{server_id}'"))),
        )
            .into_response();
    };

    ws.on_upgrade(move |socket| handle_console_ws(socket, server))
        .into_response()
}

async fn handle_console_ws(socket: WebSocket, server: Arc<process::ManagedServer>) {
    let (mut sender, mut receiver) = socket.split();
    let (history, mut rx) = server.subscribe_console().await;

    for line in history {
        let msg = ConsoleServerMessage::Log { line };
        if let Ok(json) = serde_json::to_string(&msg) {
            if sender.send(Message::Text(json.into())).await.is_err() {
                return;
            }
        }
    }

    loop {
        tokio::select! {
            broadcast_res = rx.recv() => {
                match broadcast_res {
                    Ok(msg) => {
                        if let Ok(json) = serde_json::to_string(&msg) {
                            if sender.send(Message::Text(json.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(RecvError::Lagged(skipped)) => {
                        let warn = ConsoleServerMessage::Log {
                            line: format!("[agent] Skipped {skipped} console line(s) (client lagged)"),
                        };
                        if let Ok(json) = serde_json::to_string(&warn) {
                            if sender.send(Message::Text(json.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    Err(RecvError::Closed) => break,
                }
            }
            incoming = receiver.next() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        match serde_json::from_str::<ConsoleClientMessage>(text.as_str()) {
                            Ok(ConsoleClientMessage::Command { command }) => {
                                if let Err(err) = server.send_command(&command).await {
                                    let err_msg = ConsoleServerMessage::Error {
                                        message: format!("{err:#}"),
                                    };
                                    if let Ok(json) = serde_json::to_string(&err_msg) {
                                        let _ = sender.send(Message::Text(json.into())).await;
                                    }
                                }
                            }
                            Err(_) => {
                                let err_msg = ConsoleServerMessage::Error {
                                    message: "Invalid console message JSON".to_string(),
                                };
                                if let Ok(json) = serde_json::to_string(&err_msg) {
                                    let _ = sender.send(Message::Text(json.into())).await;
                                }
                            }
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(payload))) => {
                        if sender.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
        }
    }
}
