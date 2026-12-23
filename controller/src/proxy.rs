//! REST and WebSocket proxy handlers forwarding requests from the browser to remote/local agents.

use std::time::Duration;

use axum::{
    body::Body,
    extract::{
        ws::{Message as AxumWsMessage, WebSocket, WebSocketUpgrade},
        Multipart, Path, Query, State,
    },
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use futures_util::{join, SinkExt, StreamExt};
use serde::Deserialize;
use shared::{
    AgentHostMetrics, AgentServerInfo, AggregatedServerInfo, ApiError, FileWriteRequest,
    MkdirRequest, NodeInfo, PowerActionRequest,
};
use tokio_tungstenite::tungstenite::{
    client::IntoClientRequest, Message as TungsteniteMessage,
};

use crate::config::NodeConfig;
use crate::state::AppState;

const NODE_POLL_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Deserialize)]
pub struct PathQuery {
    #[serde(default)]
    pub path: String,
}

fn api_err(status: StatusCode, msg: impl Into<String>) -> Response {
    (status, Json(ApiError::new(msg))).into_response()
}

fn agent_base_url(node: &NodeConfig) -> &str {
    node.url.trim_end_matches('/')
}

fn agent_ws_url(node: &NodeConfig, server_id: &str) -> Option<String> {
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

async fn forward_json_response(res: reqwest::Response) -> Response {
    let status = StatusCode::from_u16(res.status().as_u16())
        .unwrap_or(StatusCode::BAD_GATEWAY);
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

fn lookup_node(state: &AppState, node_id: &str) -> Result<NodeConfig, Response> {
    state
        .find_node(node_id)
        .cloned()
        .ok_or_else(|| api_err(StatusCode::NOT_FOUND, format!("Unknown node '{node_id}'")))
}

/// `GET /api/nodes`
pub async fn list_nodes(State(state): State<AppState>) -> Json<Vec<NodeInfo>> {
    let nodes = state.config.nodes.clone();
    let client = state.http.clone();

    let tasks: Vec<_> = nodes
        .into_iter()
        .map(|node| {
            let client = client.clone();
            tokio::spawn(async move {
                let url = format!("{}/agent/metrics", agent_base_url(&node));
                let resp = client
                    .get(&url)
                    .bearer_auth(&node.token)
                    .timeout(NODE_POLL_TIMEOUT)
                    .send()
                    .await;

                match resp {
                    Ok(r) if r.status().is_success() => {
                        if let Ok(metrics) = r.json::<AgentHostMetrics>().await {
                            return NodeInfo {
                                id: node.id,
                                name: node.name,
                                online: true,
                                cpu_percent: metrics.cpu_percent,
                                ram_used_mb: metrics.ram_used_mb,
                                ram_total_mb: metrics.ram_total_mb,
                            };
                        }
                    }
                    _ => {}
                }

                NodeInfo {
                    id: node.id,
                    name: node.name,
                    online: false,
                    cpu_percent: 0.0,
                    ram_used_mb: 0,
                    ram_total_mb: 0,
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
    Json(out)
}

/// `GET /api/servers`
pub async fn list_servers(State(state): State<AppState>) -> Json<Vec<AggregatedServerInfo>> {
    let nodes = state.config.nodes.clone();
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
                        server_id: s.server_id,
                        name: s.name,
                        status: s.status,
                        pid: s.pid,
                        cpu_percent: s.cpu_percent,
                        ram_mb: s.ram_mb,
                        uptime_secs: s.uptime_secs,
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
    Json(out)
}

/// `POST /api/servers/{node_id}/{server_id}/action`
pub async fn server_action(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Json(body): Json<PowerActionRequest>,
) -> Response {
    let node = match lookup_node(&state, &node_id) {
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
    let node = match lookup_node(&state, &node_id) {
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
    let node = match lookup_node(&state, &node_id) {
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
    let node = match lookup_node(&state, &node_id) {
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
    let node = match lookup_node(&state, &node_id) {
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

/// `POST /api/servers/{node_id}/{server_id}/files/upload?path=`
pub async fn upload_files(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
    mut multipart: Multipart,
) -> Response {
    let node = match lookup_node(&state, &node_id) {
        Ok(n) => n,
        Err(resp) => return resp,
    };

    let mut form = reqwest::multipart::Form::new();
    loop {
        match multipart.next_field().await {
            Ok(Some(field)) => {
                let field_name = field.name().unwrap_or("file").to_string();
                let file_name = match field.file_name() {
                    Some(n) if !n.is_empty() => n.to_string(),
                    _ => continue,
                };
                let data = match field.bytes().await {
                    Ok(b) => b,
                    Err(err) => {
                        return api_err(
                            StatusCode::BAD_REQUEST,
                            format!("Failed reading uploaded file: {err}"),
                        );
                    }
                };
                let part = reqwest::multipart::Part::bytes(data.to_vec()).file_name(file_name);
                form = form.part(field_name, part);
            }
            Ok(None) => break,
            Err(err) => {
                return api_err(
                    StatusCode::BAD_REQUEST,
                    format!("Invalid multipart payload: {err}"),
                );
            }
        }
    }

    let url = format!(
        "{}/agent/servers/{}/files/upload?path={}",
        agent_base_url(&node),
        urlencoding::encode(&server_id),
        urlencoding::encode(&query.path)
    );
    match state
        .http
        .post(&url)
        .bearer_auth(&node.token)
        .multipart(form)
        .send()
        .await
    {
        Ok(res) => forward_json_response(res).await,
        Err(err) => api_err(StatusCode::BAD_GATEWAY, format!("Agent unreachable: {err}")),
    }
}

/// `DELETE /api/servers/{node_id}/{server_id}/files?path=`
pub async fn delete_path(
    State(state): State<AppState>,
    Path((node_id, server_id)): Path<(String, String)>,
    Query(query): Query<PathQuery>,
) -> Response {
    let node = match lookup_node(&state, &node_id) {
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
    let node = match lookup_node(&state, &node_id) {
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
