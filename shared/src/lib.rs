//! Shared protocol types exchanged between the `controller`, `agent`, and frontend.

use serde::{Deserialize, Serialize};

/// Role of a managed machine in the server mesh.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum NodeRole {
    Host,
    #[default]
    Node,
}

/// Host-level CPU, RAM, and disk metrics reported by an agent node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AgentHostMetrics {
    pub cpu_percent: f32,
    pub ram_used_mb: u64,
    pub ram_total_mb: u64,
    #[serde(default)]
    pub disk_used_gb: f64,
    #[serde(default)]
    pub disk_total_gb: f64,
    #[serde(default)]
    pub disk_free_gb: f64,
    #[serde(default)]
    pub servers_dir: String,
}

/// Summary status for a managed node returned by `GET /api/nodes`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeInfo {
    pub id: String,
    pub name: String,
    pub role: NodeRole,
    pub url: String,
    pub online: bool,
    pub cpu_percent: f32,
    pub ram_used_mb: u64,
    pub ram_total_mb: u64,
    pub disk_used_gb: f64,
    pub disk_total_gb: f64,
    pub disk_free_gb: f64,
    pub servers_dir: String,
    pub server_count: usize,
}

/// Request body for adding a node to the controller mesh via `POST /api/nodes`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AddNodeRequest {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub url: String,
    pub token: String,
    #[serde(default)]
    pub role: Option<NodeRole>,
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

/// Supported game server software loaders for automated provisioning.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ServerLoader {
    Vanilla,
    Paper,
    Fabric,
    Forge,
    Neoforge,
    Horizon,
    Custom,
}

impl ServerLoader {
    pub fn as_str(&self) -> &'static str {
        match self {
            ServerLoader::Vanilla => "vanilla",
            ServerLoader::Paper => "paper",
            ServerLoader::Fabric => "fabric",
            ServerLoader::Forge => "forge",
            ServerLoader::Neoforge => "neoforge",
            ServerLoader::Horizon => "horizon",
            ServerLoader::Custom => "custom",
        }
    }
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
    #[serde(default)]
    pub working_dir: String,
    #[serde(default)]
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
    #[serde(default)]
    pub ram_min_mb: Option<u64>,
    #[serde(default)]
    pub ram_max_mb: Option<u64>,
    #[serde(default)]
    pub tps: Option<f32>,
    #[serde(default)]
    pub players_online: u32,
    #[serde(default)]
    pub max_players: u32,
}

/// Aggregated per-server status returned by the controller on `GET /api/servers`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AggregatedServerInfo {
    pub node_id: String,
    pub node_name: String,
    pub node_role: NodeRole,
    pub server_id: String,
    pub name: String,
    pub status: ServerStatus,
    pub pid: Option<u32>,
    pub cpu_percent: f32,
    pub ram_mb: u64,
    pub uptime_secs: u64,
    #[serde(default)]
    pub working_dir: String,
    #[serde(default)]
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
    #[serde(default)]
    pub ram_min_mb: Option<u64>,
    #[serde(default)]
    pub ram_max_mb: Option<u64>,
    #[serde(default)]
    pub tps: Option<f32>,
    #[serde(default)]
    pub players_online: u32,
    #[serde(default)]
    pub max_players: u32,
}

/// Request body for provisioning a new server on a node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateServerRequest {
    #[serde(default)]
    pub id: Option<String>,
    pub name: String,
    pub loader: ServerLoader,
    pub version: String,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub ram_min_mb: Option<u32>,
    #[serde(default)]
    pub ram_max_mb: Option<u32>,
    #[serde(default = "default_true")]
    pub accept_eula: bool,
    #[serde(default)]
    pub auto_restart: bool,
    #[serde(default)]
    pub executable: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub horizon_repo: Option<String>,
}

fn default_true() -> bool {
    true
}

/// Response body returned after provisioning or importing a server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateServerResponse {
    pub ok: bool,
    pub server: AgentServerInfo,
    pub message: String,
}

/// Request body for updating a server's launch configuration.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct UpdateServerConfigRequest {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub executable: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub auto_restart: Option<bool>,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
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

/// Request body for renaming/moving a file or directory inside a server's sandbox.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RenameFileRequest {
    pub from: String,
    pub to: String,
}

/// Request body for downloading an HTTP(S) file directly into a server directory.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadUrlRequest {
    pub url: String,
    pub dest_dir: String,
    pub filename: String,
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

/// Response body returned after uploading and extracting a zip archive.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ZipUploadResponse {
    pub ok: bool,
    pub extracted_files: usize,
    pub path: String,
}

/// Browser-to-controller request to copy or move a server or path between nodes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferRequest {
    pub source_node_id: String,
    pub source_server_id: String,
    #[serde(default)]
    pub source_path: Option<String>,
    pub target_node_id: String,
    #[serde(default)]
    pub target_server_id: Option<String>,
    #[serde(default)]
    pub new_server_name: Option<String>,
    #[serde(default)]
    pub delete_source: bool,
}

/// Controller-to-target-agent request instructing it to pull a tar stream from the source agent.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferPullRequest {
    pub transfer_id: String,
    pub source_url: String,
    pub source_token: String,
    pub target_server_id: String,
    #[serde(default)]
    pub target_name: Option<String>,
    #[serde(default)]
    pub target_subpath: Option<String>,
    #[serde(default)]
    pub create_server: bool,
    #[serde(default)]
    pub executable: Option<String>,
    #[serde(default)]
    pub args: Option<Vec<String>>,
    #[serde(default)]
    pub auto_restart: Option<bool>,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
}

/// Execution state of a cross-node transfer job.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TransferState {
    Queued,
    Running,
    Completed,
    Failed,
}

/// Live status of a cross-node file/server transfer job.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferStatus {
    pub id: String,
    pub source_node_id: String,
    pub source_server_id: String,
    pub target_node_id: String,
    pub target_server_id: String,
    pub source_path: String,
    pub delete_source: bool,
    pub state: TransferState,
    pub bytes_transferred: u64,
    pub files_transferred: u64,
    pub message: String,
}

/// Modrinth search result item returned by `GET /api/modrinth/search`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthProject {
    pub project_id: String,
    pub slug: String,
    pub title: String,
    pub description: String,
    pub icon_url: Option<String>,
    pub downloads: u64,
    pub author: String,
    pub categories: Vec<String>,
    pub versions: Vec<String>,
}

/// Request body to install a Modrinth project onto a server.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthInstallRequest {
    pub project_id: String,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub game_version: Option<String>,
    #[serde(default)]
    pub dest_dir: Option<String>,
}

/// Response body returned after installing a Modrinth project.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModrinthInstallResponse {
    pub ok: bool,
    pub filename: String,
    pub dest_dir: String,
    pub version_number: String,
}

/// Request body to update an existing server's loader/game version in-place.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateServerRequest {
    #[serde(default)]
    pub loader: Option<ServerLoader>,
    pub version: String,
    #[serde(default)]
    pub horizon_repo: Option<String>,
}

/// Response body returned after updating a server's software in-place.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateServerResponse {
    pub ok: bool,
    pub server: AgentServerInfo,
    pub previous_version: Option<String>,
    pub new_version: String,
    pub message: String,
}

/// SHA-1 hash metadata for a single mod/plugin archive on disk.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileHashEntry {
    pub filename: String,
    pub sha1: String,
    pub size_bytes: u64,
    pub disabled: bool,
}

/// Request body to check installed mods/plugins against Modrinth for updates.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ModUpdateCheckRequest {
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub loader: Option<String>,
    #[serde(default)]
    pub game_version: Option<String>,
}

/// Classification of an installed mod/plugin after checking Modrinth.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModUpdateStatus {
    UpdateAvailable,
    UpToDate,
    NotOnModrinth,
    Incompatible,
}

/// Update check result for a single installed mod/plugin file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModUpdateItem {
    pub filename: String,
    pub disabled: bool,
    pub sha1: String,
    pub project_id: Option<String>,
    pub project_title: Option<String>,
    pub current_version: Option<String>,
    pub latest_version: Option<String>,
    pub latest_filename: Option<String>,
    pub download_url: Option<String>,
    pub status: ModUpdateStatus,
}

/// Response body returned by `POST /api/servers/{node_id}/{server_id}/mods/check-updates`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModUpdateCheckResponse {
    pub folder: String,
    pub loader: String,
    pub game_version: String,
    pub items: Vec<ModUpdateItem>,
}

/// Single mod/plugin update operation to apply.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModUpdateApplyEntry {
    pub old_filename: String,
    pub new_filename: String,
    pub download_url: String,
}

/// Request body for `POST /api/servers/{node_id}/{server_id}/mods/apply-updates`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModUpdateApplyRequest {
    pub folder: String,
    pub updates: Vec<ModUpdateApplyEntry>,
}

/// Response body returned after applying mod/plugin updates.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModUpdateApplyResponse {
    pub updated: Vec<String>,
    pub failed: Vec<String>,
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

/// Decode a standard base64 string (ignoring ASCII whitespace) without external crates.
pub fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((input.len() / 4) * 3);
    let mut buf = [0u8; 4];
    let mut buf_len = 0usize;
    let mut pad = 0usize;

    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if pad > 0 && b != b'=' {
            return Err("Invalid base64: non-padding character after '='".to_string());
        }
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => {
                pad += 1;
                0
            }
            _ => return Err(format!("Invalid base64 byte: 0x{b:02x}")),
        };
        buf[buf_len] = val;
        buf_len += 1;
        if buf_len == 4 {
            if pad > 2 {
                return Err("Invalid base64 padding".to_string());
            }
            out.push((buf[0] << 2) | (buf[1] >> 4));
            if pad < 2 {
                out.push((buf[1] << 4) | (buf[2] >> 2));
            }
            if pad == 0 {
                out.push((buf[2] << 6) | buf[3]);
            }
            buf_len = 0;
            pad = 0;
        }
    }

    if buf_len != 0 {
        return Err("Invalid base64 length".to_string());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_standard_base64() {
        assert_eq!(decode_base64("").unwrap(), b"");
        assert_eq!(decode_base64("Zg==").unwrap(), b"f");
        assert_eq!(decode_base64("Zm8=").unwrap(), b"fo");
        assert_eq!(decode_base64("Zm9v").unwrap(), b"foo");
        assert_eq!(
            decode_base64("eyJ0YWdzIjpbXX0=\n").unwrap(),
            br#"{"tags":[]}"#
        );
        assert!(decode_base64("not!valid").is_err());
    }
}
