//! REST and WebSocket proxy handlers forwarding requests from the browser to remote/local agents.

use std::net::{IpAddr, UdpSocket};
use std::time::Duration;

use axum::{
    body::Body,
    extract::{
        ws::{Message as AxumWsMessage, WebSocket, WebSocketUpgrade},
        Path, Query, Request, State,
    },
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use futures_util::{join, SinkExt, StreamExt};
use serde::Deserialize;
use shared::{
    AddNodeRequest, AgentHostMetrics, AgentServerInfo, AggregatedServerInfo, ApiError,
    CreateServerRequest, FileWriteRequest, MkdirRequest, NodeInfo, NodeRole, PowerActionRequest,
    RenameFileRequest, TransferPullRequest, TransferRequest, TransferState, TransferStatus,
    UpdateServerConfigRequest, UpdateServerRequest,
};
use tokio_tungstenite::tungstenite::{
    client::IntoClientRequest, Message as TungsteniteMessage,
};
use url::Url;
use uuid::Uuid;

use crate::db::{self, NodeRecord};
use crate::state::AppState;

const NODE_POLL_TIMEOUT: Duration = Duration::from_secs(3);
const NODE_VERIFY_TIMEOUT: Duration = Duration::from_secs(4);
const CREATE_SERVER_TIMEOUT: Duration = Duration::from_secs(300);
const STREAM_UPLOAD_TIMEOUT: Duration = Duration::from_secs(600);
const TRANSFER_POLL_INTERVAL: Duration = Duration::from_secs(1);

#[derive(Debug, Deserialize)]
pub struct PathQuery {
    #[serde(default)]
    pub path: String,
}

#[derive(Debug, Deserialize)]
pub struct DeleteServerQuery {
    #[serde(default)]
    pub delete_files: bool,
}

fn api_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ApiError::new(msg))).into_response()
}

fn agent_base_url(node: &NodeRecord) -> &str {
    node.url.trim_end_matches('/')
}

fn agent_ws_url(node: &NodeRecord, server_id: &str) -> Option<String> {
    let base = agent_base_url(node);
    let ws_base = if let Some(rest) = base.strip_prefix("https://") {
        format!("wss://{rest}")
    } else if let Some(rest) = base.strip_prefix("http://") {
        format!("ws://{rest}")
    } else {
        return None;
    };
    Some(format!(
        "{ws_base}/agent/servers/{}/console",
        urlencoding::encode(server_id)
    ))
}

fn slugify(input: &str) -> String {
    let mut slug = String::with_capacity(input.len());
    let mut prev_dash = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() {
            slug.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !slug.is_empty() {
            slug.push('-');
            prev_dash = true;
        }
    }
    slug.trim_end_matches('-').to_string()
}

fn normalize_node_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Err("Node URL cannot be empty".to_string());
    }
    let with_scheme = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        format!("http://{trimmed}")
    };
    let mut parsed =
        Url::parse(&with_scheme).map_err(|e| format!("Invalid node URL '{raw}': {e}"))?;
    if parsed.host_str().is_none() {
        return Err(format!("Invalid node URL '{raw}': missing host"));
    }
    if parsed.port().is_none() {
        let authority = with_scheme
            .split("://")
            .nth(1)
            .unwrap_or("")
            .split('/')
            .next()
            .unwrap_or("");
        let has_explicit_port = if let Some(rest) = authority.strip_prefix('[') {
            rest.contains("]:")
        } else {
            authority.contains(':')
        };
        if !has_explicit_port {
            parsed
                .set_port(Some(9090))
                .map_err(|_| format!("Invalid port in node URL '{raw}'"))?;
        }
    }
    Ok(parsed.to_string().trim_end_matches('/').to_string())
}

async fn forward_json_response(res: reqwest::Response) -> Response {
    let status = StatusCode::from_u16(res.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let content_type = res
        .headers()
        .get(header::CONTENT_TYPE)
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/json"));
    let body_bytes = res.bytes().await.unwrap_or_default();
    let mut response = Response::new(Body::from(body_bytes));
    *response.status_mut() = status;
    response
        .headers_mut()
        .insert(header::CONTENT_TYPE, content_type);
    response
}

async fn lookup_node(state: &AppState, node_id: &str) -> Result<NodeRecord, Response> {
    state
        .resolve_node(node_id)
        .await
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, format!("Unknown node '{node_id}'")))
}

async fn proxy_multipart_stream(
    state: &AppState,
    node: &NodeRecord,
    upstream_url: &str,
    req: Request,
    timeout: Duration,
) -> Response {
    let content_type = req.headers().get(header::CONTENT_TYPE).cloned();
    let content_length = req.headers().get(header::CONTENT_LENGTH).cloned();
    let body_stream = req.into_body().into_data_stream();

    let mut builder = state
        .http
        .post(upstream_url)
        .bearer_auth(&node.token)
        .timeout(timeout)
        .body(reqwest::Body::wrap_stream(body_stream));

    if let Some(ct) = content_type {
        builder = builder.header(header::CONTENT_TYPE, ct);
    }
    if let Some(cl) = content_length {
        builder = builder.header(header::CONTENT_LENGTH, cl);
    }

    match builder.send().await {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `GET /api/nodes`
pub async fn list_nodes(State(state): State<AppState>) -> Response {
    let nodes = match db::list_nodes(&state.db).await {
        Ok(n) => n,
        Err(err) => {
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to load nodes from database: {err}"),
            );
        }
    };

    let client = state.http.clone();
    let tasks: Vec<_> = nodes
        .into_iter()
        .map(|node| {
            let client = client.clone();
            tokio::spawn(async move {
                let base = agent_base_url(&node).to_string();
                let metrics_url = format!("{base}/agent/metrics");
                let servers_url = format!("{base}/agent/servers");

                let (metrics_res, servers_res) = tokio::join!(
                    client
                        .get(&metrics_url)
                        .bearer_auth(&node.token)
                        .timeout(NODE_POLL_TIMEOUT)
                        .send(),
                    client
                        .get(&servers_url)
                        .bearer_auth(&node.token)
                        .timeout(NODE_POLL_TIMEOUT)
                        .send(),
                );

                let server_count = match servers_res {
                    Ok(r) if r.status().is_success() => r
                        .json::<Vec<AgentServerInfo>>()
                        .await
                        .map(|list| list.len())
                        .unwrap_or(0),
                    _ => 0,
                };

                if let Ok(r) = metrics_res {
                    if r.status().is_success() {
                        if let Ok(metrics) = r.json::<AgentHostMetrics>().await {
                            return NodeInfo {
                                id: node.id,
                                name: node.name,
                                role: node.role,
                                url: node.url,
                                online: true,
                                cpu_percent: metrics.cpu_percent,
                                ram_used_mb: metrics.ram_used_mb,
                                ram_total_mb: metrics.ram_total_mb,
                                disk_used_gb: metrics.disk_used_gb,
                                disk_total_gb: metrics.disk_total_gb,
                                disk_free_gb: metrics.disk_free_gb,
                                servers_dir: metrics.servers_dir,
                                server_count,
                            };
                        }
                    }
                }

                NodeInfo {
                    id: node.id,
                    name: node.name,
                    role: node.role,
                    url: node.url,
                    online: false,
                    cpu_percent: 0.0,
                    ram_used_mb: 0,
                    ram_total_mb: 0,
                    disk_used_gb: 0.0,
                    disk_total_gb: 0.0,
                    disk_free_gb: 0.0,
                    servers_dir: String::new(),
                    server_count,
                }
            })
        })
        .collect();

    let mut out = Vec::with_capacity(tasks.len());
    for task in tasks {
        if let Ok(info) = task.await {
            out.push(info);
        }
    }
    Json(out).into_response()
}

/// `POST /api/nodes`
pub async fn add_node(
    State(state): State<AppState>,
    Json(req): Json<AddNodeRequest>,
) -> Response {
    let name = req.name.trim();
    let token = req.token.trim();
    if name.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "Node name cannot be empty");
    }
    if token.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "Node token cannot be empty");
    }

    let normalized_url = match normalize_node_url(&req.url) {
        Ok(u) => u,
        Err(msg) => return api_err(StatusCode::BAD_REQUEST, msg),
    };

    let raw_id = req
        .id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(name);
    let id = slugify(raw_id);
    if id.is_empty() {
        return api_err(
            StatusCode::BAD_REQUEST,
            "Node ID must contain alphanumeric characters",
        );
    }

    match db::get_node(&state.db, &id).await {
        Ok(Some(_)) => {
            return api_err(StatusCode::CONFLICT, format!("Node '{id}' already exists"));
        }
        Ok(None) => {}
        Err(err) => {
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to check existing node: {err}"),
            );
        }
    }

    let metrics_url = format!("{normalized_url}/agent/metrics");
    let metrics_resp = match state
        .http
        .get(&metrics_url)
        .bearer_auth(token)
        .timeout(NODE_VERIFY_TIMEOUT)
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Failed to reach agent at {normalized_url}: {err}"),
            );
        }
    };

    if metrics_resp.status() == reqwest::StatusCode::UNAUTHORIZED
        || metrics_resp.status() == reqwest::StatusCode::FORBIDDEN
    {
        return api_err(
            StatusCode::UNAUTHORIZED,
            "Agent rejected authentication token (401 Unauthorized)",
        );
    }

    if !metrics_resp.status().is_success() {
        return api_err(
            StatusCode::BAD_GATEWAY,
            format!(
                "Agent at {normalized_url} returned HTTP {}",
                metrics_resp.status()
            ),
        );
    }

    let metrics = match metrics_resp.json::<AgentHostMetrics>().await {
        Ok(m) => m,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Agent returned invalid metrics payload: {err}"),
            );
        }
    };

    let servers_url = format!("{normalized_url}/agent/servers");
    let server_count = match state
        .http
        .get(&servers_url)
        .bearer_auth(token)
        .timeout(NODE_POLL_TIMEOUT)
        .send()
        .await
    {
        Ok(r) if r.status().is_success() => r
            .json::<Vec<AgentServerInfo>>()
            .await
            .map(|list| list.len())
            .unwrap_or(0),
        _ => 0,
    };

    let role = req.role.unwrap_or(NodeRole::Node);
    let record = NodeRecord {
        id: id.clone(),
        name: name.to_string(),
        role,
        url: normalized_url.clone(),
        advertise_url: None,
        token: token.to_string(),
    };

    if let Err(err) = db::insert_node(&state.db, &record).await {
        return api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to persist node '{id}': {err}"),
        );
    }

    let info = NodeInfo {
        id: record.id,
        name: record.name,
        role: record.role,
        url: record.url,
        online: true,
        cpu_percent: metrics.cpu_percent,
        ram_used_mb: metrics.ram_used_mb,
        ram_total_mb: metrics.ram_total_mb,
        disk_used_gb: metrics.disk_used_gb,
        disk_total_gb: metrics.disk_total_gb,
        disk_free_gb: metrics.disk_free_gb,
        servers_dir: metrics.servers_dir,
        server_count,
    };

    (StatusCode::CREATED, Json(info)).into_response()
}

/// `DELETE /api/nodes/{node_id}`
pub async fn delete_node(
    State(state): State<AppState>,
    Path(node_id): Path<String>,
) -> Response {
    match db::delete_node(&state.db, &node_id).await {
        Ok(true) => (StatusCode::OK, Json(serde_json::json!({ "ok": true }))).into_response(),
        Ok(false) => api_err(StatusCode::NOT_FOUND, format!("Unknown node '{node_id}'")),
        Err(err) => api_err(
            StatusCode::INTERNAL_SERVER_ERROR,
            format!("Failed to delete node '{node_id}': {err}"),
        ),
    }
}

/// `GET /api/servers`
pub async fn list_servers(State(state): State<AppState>) -> Response {
    let nodes = match db::list_nodes(&state.db).await {
        Ok(n) => n,
        Err(err) => {
            return api_err(
                StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to load nodes from database: {err}"),
            );
        }
    };

    let client = state.http.clone();
    let tasks: Vec<_> = nodes
        .into_iter()
        .map(|node| {
            let client = client.clone();
            tokio::spawn(async move {
                let url = format!("{}/agent/servers", agent_base_url(&node));
                let resp = client
                    .get(&url)
                    .bearer_auth(&node.token)
                    .timeout(NODE_POLL_TIMEOUT)
                    .send()
                    .await
                    .ok()?;

                if !resp.status().is_success() {
                    return None;
                }

                let servers = resp.json::<Vec<AgentServerInfo>>().await.ok()?;
                let mapped: Vec<AggregatedServerInfo> = servers
                    .into_iter()
                    .map(|s| AggregatedServerInfo {
                        node_id: node.id.clone(),
                        node_name: node.name.clone(),
                        node_role: node.role,
                        server_id: s.server_id,
                        name: s.name,
                        status: s.status,
                        pid: s.pid,
                        cpu_percent: s.cpu_percent,
                        ram_mb: s.ram_mb,
                        uptime_secs: s.uptime_secs,
                        working_dir: s.working_dir,
                        executable: s.executable,
                        args: s.args,
                        auto_restart: s.auto_restart,
                        loader: s.loader,
                        version: s.version,
                        port: s.port,
                        ram_min_mb: s.ram_min_mb,
                        ram_max_mb: s.ram_max_mb,
                        tps: s.tps,
                        players_online: s.players_online,
                        max_players: s.max_players,
                    })
                    .collect();
                Some(mapped)
            })
        })
        .collect();

    let mut out = Vec::new();
    for task in tasks {
        if let Ok(Some(list)) = task.await {
            out.extend(list);
        }
    }
    Json(out).into_response()
}

/// `POST /api/nodes/{node_id}/servers`
pub async fn create_server(
    State(state): State<AppState>,
    Path(node_id): Path<String>,
    Json(body): Json<CreateServerRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!("{}/agent/servers/create", agent_base_url(&node));
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .timeout(CREATE_SERVER_TIMEOUT)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/nodes/{node_id}/servers/import-zip`
pub async fn import_server_zip(
    State(state): State<AppState>,
    Path(node_id): Path<String>,
    req: Request,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = match req.uri().query() {
        Some(q) if !q.is_empty() => {
            format!("{}/agent/servers/import-zip?{q}", agent_base_url(&node))
        }
        _ => format!("{}/agent/servers/import-zip", agent_base_url(&node)),
    };

    proxy_multipart_stream(&state, &node, &url, req, STREAM_UPLOAD_TIMEOUT).await
}

/// `PUT /api/servers/{node_id}/{server_id}/config`
pub async fn update_server_config(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<UpdateServerConfigRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!(
        "{}/agent/servers/{}/config",
        agent_base_url(&node),
        urlencoding::encode(&server_id)
    );
    match state
        .http
        .put(&url)
        .bearer_auth(&node.token)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/servers/{node_id}/{server_id}/update`
pub async fn update_server(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<UpdateServerRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!(
        "{}/agent/servers/{}/update",
        agent_base_url(&node),
        urlencoding::encode(&server_id)
    );
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .timeout(CREATE_SERVER_TIMEOUT)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `DELETE /api/servers/{node_id}/{server_id}?delete_files=`
pub async fn delete_server(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<DeleteServerQuery>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!(
        "{}/agent/servers/{}?delete_files={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        query.delete_files
    );
    match state.http.delete(&url).bearer_auth(&node.token).send().await {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/servers/{node_id}/{server_id}/action`
pub async fn server_action(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<PowerActionRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!(
        "{}/agent/servers/{}/action",
        agent_base_url(&node),
        urlencoding::encode(&server_id)
    );
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `WS /api/servers/{node_id}/{server_id}/console`
pub async fn server_console(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    ws: WebSocketUpgrade,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let Some(upstream_url) = agent_ws_url(&node, &server_id) else {
        return api_err(
            StatusCode::BAD_GATEWAY,
            format!("Invalid agent URL scheme for node '{node_id}'"),
        );
    };

    ws.on_upgrade(move |client_socket| bridge_console(client_socket, upstream_url, node.token))
        .into_response()
}

async fn bridge_console(client_socket: WebSocket, upstream_url: String, token: String) {
    let mut request = match upstream_url.into_client_request() {
        Ok(req) => req,
        Err(err) => {
            let mut s = client_socket;
            let _ = s
                .send(AxumWsMessage::Text(
                    serde_json::json!({ "type": "error", "message": format!("Invalid upstream URL: {err}") })
                        .to_string()
                        .into(),
                ))
                .await;
            return;
        }
    };

    let auth_header = match HeaderValue::from_str(&format!("Bearer {token}")) {
        Ok(h) => h,
        Err(_) => return,
    };
    request.headers_mut().insert(header::AUTHORIZATION, auth_header);

    let (upstream_socket, _) = match tokio_tungstenite::connect_async(request).await {
        Ok(pair) => pair,
        Err(err) => {
            let mut s = client_socket;
            let _ = s
                .send(AxumWsMessage::Text(
                    serde_json::json!({ "type": "error", "message": format!("Failed to connect to agent console: {err}") })
                        .to_string()
                        .into(),
                ))
                .await;
            return;
        }
    };

    let (mut client_tx, mut client_rx) = client_socket.split();
    let (mut agent_tx, mut agent_rx) = upstream_socket.split();

    let client_to_agent = async {
        while let Some(Ok(msg)) = client_rx.next().await {
            let forwarded = match msg {
                AxumWsMessage::Text(t) => TungsteniteMessage::Text(t.as_str().to_owned().into()),
                AxumWsMessage::Binary(b) => TungsteniteMessage::Binary(b),
                AxumWsMessage::Ping(p) => TungsteniteMessage::Ping(p),
                AxumWsMessage::Pong(p) => TungsteniteMessage::Pong(p),
                AxumWsMessage::Close(_) => {
                    let _ = agent_tx.send(TungsteniteMessage::Close(None)).await;
                    break;
                }
            };
            if agent_tx.send(forwarded).await.is_err() {
                break;
            }
        }
    };

    let agent_to_client = async {
        while let Some(Ok(msg)) = agent_rx.next().await {
            let forwarded = match msg {
                TungsteniteMessage::Text(t) => AxumWsMessage::Text(t.as_str().to_owned().into()),
                TungsteniteMessage::Binary(b) => AxumWsMessage::Binary(b),
                TungsteniteMessage::Ping(p) => AxumWsMessage::Ping(p),
                TungsteniteMessage::Pong(p) => AxumWsMessage::Pong(p),
                TungsteniteMessage::Close(_) => {
                    let _ = client_tx.send(AxumWsMessage::Close(None)).await;
                    break;
                }
                TungsteniteMessage::Frame(_) => continue,
            };
            if client_tx.send(forwarded).await.is_err() {
                break;
            }
        }
    };

    let _ = join!(client_to_agent, agent_to_client);
}

/// `GET /api/servers/{node_id}/{server_id}/files?path=`
pub async fn list_files(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let url = format!(
        "{}/agent/servers/{}/files?path={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        urlencoding::encode(&query.path)
    );
    match state.http.get(&url).bearer_auth(&node.token).send().await {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `GET /api/servers/{node_id}/{server_id}/files/read?path=`
pub async fn read_file(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let url = format!(
        "{}/agent/servers/{}/files/read?path={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        urlencoding::encode(&query.path)
    );
    match state.http.get(&url).bearer_auth(&node.token).send().await {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/servers/{node_id}/{server_id}/files/write`
pub async fn write_file(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<FileWriteRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let url = format!(
        "{}/agent/servers/{}/files/write",
        agent_base_url(&node),
        urlencoding::encode(&server_id)
    );
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/servers/{node_id}/{server_id}/files/rename`
pub async fn rename_file(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<RenameFileRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let url = format!(
        "{}/agent/servers/{}/files/rename",
        agent_base_url(&node),
        urlencoding::encode(&server_id)
    );
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/servers/{node_id}/{server_id}/files/upload?path=`
pub async fn upload_files(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
    req: Request,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!(
        "{}/agent/servers/{}/files/upload?path={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        urlencoding::encode(&query.path)
    );
    proxy_multipart_stream(&state, &node, &url, req, STREAM_UPLOAD_TIMEOUT).await
}

/// `POST /api/servers/{node_id}/{server_id}/files/upload-zip?path=`
pub async fn upload_zip(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
    req: Request,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let url = format!(
        "{}/agent/servers/{}/files/upload-zip?path={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        urlencoding::encode(&query.path)
    );
    proxy_multipart_stream(&state, &node, &url, req, STREAM_UPLOAD_TIMEOUT).await
}

/// `DELETE /api/servers/{node_id}/{server_id}/files?path=`
pub async fn delete_path(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let url = format!(
        "{}/agent/servers/{}/files?path={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        urlencoding::encode(&query.path)
    );
    match state.http.delete(&url).bearer_auth(&node.token).send().await {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `POST /api/servers/{node_id}/{server_id}/files/mkdir`
pub async fn mkdir(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<MkdirRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let url = format!(
        "{}/agent/servers/{}/files/mkdir",
        agent_base_url(&node),
        urlencoding::encode(&server_id)
    );
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .json(&body)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

fn is_loopback_host(host: &str) -> bool {
    let clean = host.trim_start_matches('[').trim_end_matches(']');
    clean.eq_ignore_ascii_case("localhost") || clean == "127.0.0.1" || clean == "::1"
}

fn is_loopback_url(raw_url: &str) -> bool {
    Url::parse(raw_url)
        .ok()
        .and_then(|u| u.host_str().map(is_loopback_host))
        .unwrap_or(false)
}

fn detect_lan_ip(target_url: &str) -> Option<IpAddr> {
    let target_host = Url::parse(target_url)
        .ok()
        .and_then(|u| u.host_str().map(str::to_string));

    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    let connected = if let Some(host) = target_host {
        let clean = host.trim_start_matches('[').trim_end_matches(']');
        socket.connect(format!("{clean}:80")).is_ok()
    } else {
        false
    };
    if !connected {
        socket.connect("192.168.1.1:80").ok()?;
    }
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_loopback() || ip.is_unspecified() {
        None
    } else {
        Some(ip)
    }
}

fn resolve_source_peer_url(source: &NodeRecord, target: &NodeRecord) -> String {
    if let Some(adv) = source
        .advertise_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return adv.trim_end_matches('/').to_string();
    }

    if is_loopback_url(&source.url) && target.id != source.id && !is_loopback_url(&target.url) {
        if let Some(lan_ip) = detect_lan_ip(&target.url) {
            if let Ok(mut parsed) = Url::parse(&source.url) {
                if parsed.set_ip_host(lan_ip).is_ok() {
                    return parsed.to_string().trim_end_matches('/').to_string();
                }
            }
        }
    }

    agent_base_url(source).to_string()
}

/// `POST /api/transfers`
pub async fn start_transfer(
    State(state): State<AppState>,
    Json(req): Json<TransferRequest>,
) -> Response {
    let source_node = match lookup_node(&state, &req.source_node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };
    let target_node = match lookup_node(&state, &req.target_node_id).await {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let source_server_id = req.source_server_id.trim().to_string();
    if source_server_id.is_empty() {
        return api_err(StatusCode::BAD_REQUEST, "source_server_id cannot be empty");
    }

    let source_path = req.source_path.as_deref().unwrap_or("").trim().to_string();
    let create_server = source_path.is_empty();

    let target_server_id = if create_server {
        let candidate = req
            .target_server_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                req.new_server_name
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
            .unwrap_or(&source_server_id);
        let slug = slugify(candidate);
        if slug.is_empty() {
            return api_err(
                StatusCode::BAD_REQUEST,
                "target_server_id / new_server_name must contain alphanumeric characters",
            );
        }
        slug
    } else {
        match req
            .target_server_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(id) => id.to_string(),
            None => {
                return api_err(
                    StatusCode::BAD_REQUEST,
                    "target_server_id is required when transferring a subpath",
                );
            }
        }
    };

    let (target_name, executable, args, auto_restart, loader, version, port) = if create_server {
        let servers_url = format!("{}/agent/servers", agent_base_url(&source_node));
        let resp = match state
            .http
            .get(&servers_url)
            .bearer_auth(&source_node.token)
            .timeout(NODE_POLL_TIMEOUT)
            .send()
            .await
        {
            Ok(r) => r,
            Err(err) => {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Failed to query source node servers: {err}"),
                );
            }
        };

        if !resp.status().is_success() {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Source node returned HTTP {}", resp.status()),
            );
        }

        let servers = match resp.json::<Vec<AgentServerInfo>>().await {
            Ok(list) => list,
            Err(err) => {
                return api_err(
                    StatusCode::BAD_GATEWAY,
                    format!("Invalid source server list response: {err}"),
                );
            }
        };

        let Some(src_srv) = servers.into_iter().find(|s| s.server_id == source_server_id) else {
            return api_err(
                StatusCode::NOT_FOUND,
                format!(
                    "Unknown source server '{source_server_id}' on node '{}'",
                    source_node.id
                ),
            );
        };

        let resolved_name = req
            .new_server_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or(src_srv.name);

        (
            Some(resolved_name),
            (!src_srv.executable.is_empty()).then_some(src_srv.executable),
            (!src_srv.args.is_empty()).then_some(src_srv.args),
            Some(src_srv.auto_restart),
            src_srv.loader,
            src_srv.version,
            src_srv.port,
        )
    } else {
        (None, None, None, None, None, None, None)
    };

    let source_peer_url = resolve_source_peer_url(&source_node, &target_node);
    let source_export_url = format!(
        "{}/agent/servers/{}/transfer/export?path={}",
        source_peer_url.trim_end_matches('/'),
        urlencoding::encode(&source_server_id),
        urlencoding::encode(&source_path)
    );

    let transfer_id = Uuid::new_v4().to_string();
    let pull_req = TransferPullRequest {
        transfer_id: transfer_id.clone(),
        source_url: source_export_url,
        source_token: source_node.token.clone(),
        target_server_id: target_server_id.clone(),
        target_name,
        target_subpath: (!create_server).then(|| source_path.clone()),
        create_server,
        executable,
        args,
        auto_restart,
        loader,
        version,
        port,
    };

    let pull_url = format!("{}/agent/servers/transfer/pull", agent_base_url(&target_node));
    let pull_resp = match state
        .http
        .post(&pull_url)
        .bearer_auth(&target_node.token)
        .timeout(Duration::from_secs(15))
        .json(&pull_req)
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return api_err(
                StatusCode::BAD_GATEWAY,
                format!("Failed to dispatch transfer to target node: {err}"),
            );
        }
    };

    if !pull_resp.status().is_success() {
        let status =
            StatusCode::from_u16(pull_resp.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
        let body = pull_resp.text().await.unwrap_or_default();
        return api_err(
            status,
            if body.is_empty() {
                format!("Target node rejected transfer with HTTP {status}")
            } else {
                body
            },
        );
    }

    let mut initial_status = TransferStatus {
        id: transfer_id.clone(),
        source_node_id: source_node.id.clone(),
        source_server_id: source_server_id.clone(),
        target_node_id: target_node.id.clone(),
        target_server_id: target_server_id.clone(),
        source_path: source_path.clone(),
        delete_source: req.delete_source,
        state: TransferState::Queued,
        bytes_transferred: 0,
        files_transferred: 0,
        message: "Transfer queued".to_string(),
    };

    if let Ok(mut agent_status) = pull_resp.json::<TransferStatus>().await {
        agent_status.source_node_id = source_node.id.clone();
        agent_status.source_server_id = source_server_id.clone();
        agent_status.target_node_id = target_node.id.clone();
        agent_status.target_server_id = target_server_id.clone();
        agent_status.source_path = source_path.clone();
        agent_status.delete_source = req.delete_source;
        initial_status = agent_status;
    }

    {
        let mut transfers = state.transfers.write().await;
        transfers.insert(transfer_id.clone(), initial_status.clone());
    }

    // Spawn background monitor polling the target agent until completion/failure.
    let bg_state = state.clone();
    let bg_transfer_id = transfer_id.clone();
    let bg_delete_source = req.delete_source;
    let bg_source_path = source_path;
    let bg_source_server_id = source_server_id;
    let bg_create_server = create_server;
    tokio::spawn(async move {
        let poll_url = format!(
            "{}/agent/transfers/{}",
            agent_base_url(&target_node),
            urlencoding::encode(&bg_transfer_id)
        );
        let mut consecutive_errors: u32 = 0;

        loop {
            tokio::time::sleep(TRANSFER_POLL_INTERVAL).await;

            let resp = match bg_state
                .http
                .get(&poll_url)
                .bearer_auth(&target_node.token)
                .timeout(NODE_POLL_TIMEOUT)
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => match r.json::<TransferStatus>().await {
                    Ok(mut st) => {
                        consecutive_errors = 0;
                        st.source_node_id = source_node.id.clone();
                        st.source_server_id = bg_source_server_id.clone();
                        st.target_node_id = target_node.id.clone();
                        st.target_server_id = target_server_id.clone();
                        st.source_path = bg_source_path.clone();
                        st.delete_source = bg_delete_source;
                        st
                    }
                    Err(err) => {
                        consecutive_errors += 1;
                        if consecutive_errors >= 10 {
                            let mut transfers = bg_state.transfers.write().await;
                            if let Some(existing) = transfers.get_mut(&bg_transfer_id) {
                                existing.state = TransferState::Failed;
                                existing.message =
                                    format!("Lost transfer status (invalid JSON): {err}");
                            }
                            break;
                        }
                        continue;
                    }
                },
                Ok(r) => {
                    consecutive_errors += 1;
                    if consecutive_errors >= 10 {
                        let mut transfers = bg_state.transfers.write().await;
                        if let Some(existing) = transfers.get_mut(&bg_transfer_id) {
                            existing.state = TransferState::Failed;
                            existing.message =
                                format!("Target agent returned HTTP {} while polling", r.status());
                        }
                        break;
                    }
                    continue;
                }
                Err(err) => {
                    consecutive_errors += 1;
                    if consecutive_errors >= 10 {
                        let mut transfers = bg_state.transfers.write().await;
                        if let Some(existing) = transfers.get_mut(&bg_transfer_id) {
                            existing.state = TransferState::Failed;
                            existing.message = format!("Lost contact with target agent: {err}");
                        }
                        break;
                    }
                    continue;
                }
            };

            let terminal = matches!(resp.state, TransferState::Completed | TransferState::Failed);
            let mut final_status = resp;

            if final_status.state == TransferState::Completed && bg_delete_source {
                let delete_url = if bg_create_server {
                    format!(
                        "{}/agent/servers/{}?delete_files=true",
                        agent_base_url(&source_node),
                        urlencoding::encode(&bg_source_server_id)
                    )
                } else {
                    format!(
                        "{}/agent/servers/{}/files?path={}",
                        agent_base_url(&source_node),
                        urlencoding::encode(&bg_source_server_id),
                        urlencoding::encode(&bg_source_path)
                    )
                };

                match bg_state
                    .http
                    .delete(&delete_url)
                    .bearer_auth(&source_node.token)
                    .timeout(Duration::from_secs(30))
                    .send()
                    .await
                {
                    Ok(del_res) if del_res.status().is_success() => {}
                    Ok(del_res) => {
                        let status = del_res.status();
                        tracing::warn!(
                            "Transfer {} completed but source deletion returned HTTP {}",
                            bg_transfer_id,
                            status
                        );
                        final_status.message = format!(
                            "{} (warning: source delete returned HTTP {status})",
                            final_status.message
                        );
                    }
                    Err(err) => {
                        tracing::warn!(
                            "Transfer {} completed but source deletion failed: {err}",
                            bg_transfer_id
                        );
                        final_status.message = format!(
                            "{} (warning: source delete failed: {err})",
                            final_status.message
                        );
                    }
                }
            }

            {
                let mut transfers = bg_state.transfers.write().await;
                transfers.insert(bg_transfer_id.clone(), final_status);
            }

            if terminal {
                break;
            }
        }
    });

    (StatusCode::ACCEPTED, Json(initial_status)).into_response()
}

/// `GET /api/transfers`
pub async fn list_transfers(State(state): State<AppState>) -> Json<Vec<TransferStatus>> {
    let transfers = state.transfers.read().await;
    let mut items: Vec<TransferStatus> = transfers.values().cloned().collect();
    items.sort_by_key(|t| match t.state {
        TransferState::Running => 0,
        TransferState::Queued => 1,
        TransferState::Completed => 2,
        TransferState::Failed => 3,
    });
    Json(items)
}

/// `GET /api/transfers/{id}`
pub async fn get_transfer(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Response {
    let transfers = state.transfers.read().await;
    match transfers.get(&id) {
        Some(t) => Json(t.clone()).into_response(),
        None => api_err(StatusCode::NOT_FOUND, format!("Unknown transfer '{id}'")),
    }
}
