//! Shared protocol types exchanged between the `controller`, `agent`, and frontend.

use serde::{Deserialize, Serialize};

/// Host-level CPU and RAM metrics reported by an agent node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentHostMetrics {
    pub cpu_percent: f32,
    pub ram_used_mb: u64,
    pub ram_total_mb: u64,
}

/// Summary status for a managed node returned by `GET /api/nodes`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeInfo {
    pub id: String,
    pub name: String,
    pub online: bool,
    pub cpu_percent: f32,
    pub ram_used_mb: u64,
    pub ram_total_mb: u64,
}

/// Lifecycle state of a managed game server process.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ServerStatus {
    Offline,
    Starting,
    Running,
    Stopping,
}

/// Per-server status reported by an agent on `GET /agent/servers`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentServerInfo {
    pub server_id: String,
    pub name: String,
    pub status: ServerStatus,
    pub pid: Option<u32>,
    pub cpu_percent: f32,
    pub ram_mb: u64,
    pub uptime_secs: u64,
}

/// Aggregated per-server status returned by the controller on `GET /api/servers`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AggregatedServerInfo {
    pub node_id: String,
    pub node_name: String,
    pub server_id: String,
    pub name: String,
    pub status: ServerStatus,
    pub pid: Option<u32>,
    pub cpu_percent: f32,
    pub ram_mb: u64,
    pub uptime_secs: u64,
}

/// Power action accepted by `POST /api/servers/{node_id}/{server_id}/action`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PowerAction {
    Start,
    Stop,
    Restart,
    Kill,
}

/// Request body for triggering a power action on a server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowerActionRequest {
    pub action: PowerAction,
}

/// Response body returned after dispatching a power action.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PowerActionResponse {
    pub ok: bool,
    pub status: ServerStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// Messages sent from agent/controller to a connected console WebSocket client.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ConsoleServerMessage {
    Log { line: String },
    Status { status: ServerStatus },
    Error { message: String },
}

/// Messages sent from a connected console WebSocket client to the server.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum ConsoleClientMessage {
    Command { command: String },
}

/// Entry within a directory listing inside a server's sandboxed working directory.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub name: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    pub modified: Option<String>,
}

/// Response payload for listing files in a directory.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileListResponse {
    pub path: String,
    pub entries: Vec<FileEntry>,
}

/// Response payload for reading a UTF-8 text file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileReadResponse {
    pub path: String,
    pub content: String,
}

/// Request body for writing UTF-8 text content to a file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileWriteRequest {
    pub path: String,
    pub content: String,
}

/// Request body for creating a directory inside a server's working directory.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MkdirRequest {
    pub path: String,
}

/// Response body returned after uploading files via multipart form-data.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileUploadResponse {
    pub uploaded: Vec<String>,
}

/// Response body for `GET /api/auth/status`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthStatusResponse {
    pub setup_complete: bool,
    pub authenticated: bool,
    pub username: Option<String>,
}

/// Request body for `POST /api/auth/setup` and `POST /api/auth/login`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthCredentialsRequest {
    pub username: String,
    pub password: String,
}

/// Response body returned after successful authentication or setup.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthSuccessResponse {
    pub ok: bool,
    pub username: String,
}

/// Optional request body for `POST /api/auth/passkey/login/start`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PasskeyLoginStartRequest {
    #[serde(default)]
    pub username: Option<String>,
}

/// Standard JSON error response returned across controller and agent endpoints.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApiError {
    pub error: String,
}

impl ApiError {
    pub fn new(msg: impl Into<String>) -> Self {
        Self { error: msg.into() }
    }
}
