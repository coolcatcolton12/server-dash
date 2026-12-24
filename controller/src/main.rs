//! Central HTTPS controller server for multi-PC game server management.

mod auth;
mod config;
mod db;
mod modrinth;
mod proxy;
mod state;
mod static_files;

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;

use anyhow::{Context, Result};
use axum::{
    extract::DefaultBodyLimit,
    middleware,
    routing::{delete, get, post, put},
    Router,
};
use axum_server::tls_rustls::RustlsConfig;
use tokio::sync::RwLock;
use tower_http::trace::TraceLayer;
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};
use url::Url;
use webauthn_rs::WebauthnBuilder;

use crate::state::AppState;

#[tokio::main]
async fn main() -> Result<()> {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "controller=info,tower_http=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();

    let cfg_path = config::resolve_config_path();
    let cfg = config::load_or_create(&cfg_path)?;
    tracing::info!(
        "Loaded controller config from {} ({} node(s))",
        cfg_path.display(),
        cfg.nodes.len()
    );

    let cert_path = Path::new(&cfg.tls_cert);
    let key_path = Path::new(&cfg.tls_key);
    if !cert_path.exists() || !key_path.exists() {
        eprintln!(
            "ERROR: TLS certificate or key file not found.\n\
             Expected certificate: {}\n\
             Expected private key: {}\n\
             Place your PEM certificate and key at those paths (or update 'tls_cert'/'tls_key' in {}) and restart.",
            cert_path.display(),
            key_path.display(),
            cfg_path.display()
        );
        if Path::new("mkcert/cert.pem").exists() && Path::new("mkcert/key.pem").exists() {
            eprintln!(
                "Tip: Existing files were found at mkcert/cert.pem and mkcert/key.pem. \
                 Copy them to certs/ or update controller.toml to point to them."
            );
        }
        std::process::exit(1);
    }

    let tls_config = RustlsConfig::from_pem_file(cert_path, key_path)
        .await
        .with_context(|| {
            format!(
                "failed to load TLS cert '{}' / key '{}'",
                cert_path.display(),
                key_path.display()
            )
        })?;

    let db_pool = db::init_db(&cfg.database_url).await?;
    db::seed_nodes_from_config(&db_pool, &cfg.nodes).await?;
    let cookie_key = db::get_or_create_cookie_key(&db_pool).await?;

    let rp_origin = Url::parse(&cfg.rp_origin)
        .with_context(|| format!("invalid rp_origin '{}'", cfg.rp_origin))?;
    let webauthn = WebauthnBuilder::new(&cfg.rp_id, &rp_origin)
        .with_context(|| {
            format!(
                "failed to configure WebAuthn (rp_id='{}', rp_origin='{}')",
                cfg.rp_id, cfg.rp_origin
            )
        })?
        .rp_name("Server Dash")
        .build()
        .context("failed to build WebAuthn instance")?;

    let http_client = reqwest::Client::builder()
        .build()
        .context("failed to build HTTP client")?;

    let addr: SocketAddr = cfg
        .bind_addr
        .parse()
        .with_context(|| format!("invalid bind_addr '{}'", cfg.bind_addr))?;

    let state = AppState {
        config: Arc::new(cfg),
        db: db_pool,
        webauthn: Arc::new(webauthn),
        http: http_client,
        cookie_key,
        pending_reg: Arc::new(RwLock::new(HashMap::new())),
        pending_auth: Arc::new(RwLock::new(HashMap::new())),
        transfers: Arc::new(RwLock::new(HashMap::new())),
    };

    let standard_routes = Router::new()
        // Auth endpoints
        .route("/api/auth/status", get(auth::auth_status))
        .route("/api/auth/setup", post(auth::setup))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route(
            "/api/auth/passkey/register/start",
            post(auth::passkey_register_start),
        )
        .route(
            "/api/auth/passkey/register/finish",
            post(auth::passkey_register_finish),
        )
        .route(
            "/api/auth/passkey/login/start",
            post(auth::passkey_login_start),
        )
        .route(
            "/api/auth/passkey/login/finish",
            post(auth::passkey_login_finish),
        )
        // Node & server aggregation/control
        .route("/api/nodes", get(proxy::list_nodes).post(proxy::add_node))
        .route("/api/nodes/{node_id}", delete(proxy::delete_node))
        .route("/api/nodes/{node_id}/servers", post(proxy::create_server))
        .route("/api/servers", get(proxy::list_servers))
        .route(
            "/api/servers/{node_id}/{server_id}",
            delete(proxy::delete_server),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/config",
            put(proxy::update_server_config),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/update",
            post(proxy::update_server),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/action",
            post(proxy::server_action),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/console",
            get(proxy::server_console),
        )
        // Sandboxed file manager proxy
        .route(
            "/api/servers/{node_id}/{server_id}/files",
            get(proxy::list_files).delete(proxy::delete_path),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/files/read",
            get(proxy::read_file),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/files/write",
            post(proxy::write_file),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/files/rename",
            post(proxy::rename_file),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/files/mkdir",
            post(proxy::mkdir),
        )
        // Modrinth & loader versions
        .route("/api/modrinth/search", get(modrinth::search_mods))
        .route(
            "/api/servers/{node_id}/{server_id}/mods/modrinth",
            post(modrinth::install_mod),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/mods/check-updates",
            post(modrinth::check_mod_updates),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/mods/apply-updates",
            post(modrinth::apply_mod_updates),
        )
        .route(
            "/api/loaders/{loader}/versions",
            get(modrinth::loader_versions),
        )
        // Cross-node transfers
        .route(
            "/api/transfers",
            get(proxy::list_transfers).post(proxy::start_transfer),
        )
        .route("/api/transfers/{id}", get(proxy::get_transfer))
        .layer(DefaultBodyLimit::max(100 * 1024 * 1024));

    let upload_routes = Router::new()
        .route(
            "/api/servers/{node_id}/{server_id}/files/upload",
            post(proxy::upload_files),
        )
        .route(
            "/api/servers/{node_id}/{server_id}/files/upload-zip",
            post(proxy::upload_zip),
        )
        .route(
            "/api/nodes/{node_id}/servers/import-zip",
            post(proxy::import_server_zip),
        )
        .layer(DefaultBodyLimit::disable());

    let app = Router::new()
        .merge(standard_routes)
        .merge(upload_routes)
        // Static assets fallback
        .fallback(static_files::serve_static)
        // Route protection middleware
        .layer(middleware::from_fn_with_state(
            state.clone(),
            auth::auth_middleware,
        ))
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    tracing::info!("Controller listening on https://{addr}");
    axum_server::bind_rustls(addr, tls_config)
        .serve(app.into_make_service())
        .await
        .context("controller HTTPS server error")?;

    Ok(())
}
