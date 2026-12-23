//! Cross-platform game server process lifecycle manager, log ring buffer, and console broadcaster.

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{anyhow, Context, Result};
use shared::{
    AgentServerInfo, ConsoleServerMessage, PowerAction, ServerStatus, UpdateServerConfigRequest,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{broadcast, oneshot, Mutex, Notify, RwLock};

use crate::config::{AgentConfig, ServerConfig};
use crate::metrics::MetricsCollector;

const LOG_RING_CAPACITY: usize = 500;
const BROADCAST_CAPACITY: usize = 1024;
const GRACEFUL_STOP_TIMEOUT: Duration = Duration::from_secs(15);
const AUTO_RESTART_DELAY: Duration = Duration::from_secs(3);

/// Runtime state for a single managed server.
struct ServerRuntime {
    status: ServerStatus,
    pid: Option<u32>,
    started_at: Option<Instant>,
    stdin: Option<ChildStdin>,
    kill_tx: Option<oneshot::Sender<()>>,
    intentional_stop: bool,
}

impl Default for ServerRuntime {
    fn default() -> Self {
        Self {
            status: ServerStatus::Offline,
            pid: None,
            started_at: None,
            stdin: None,
            kill_tx: None,
            intentional_stop: false,
        }
    }
}

/// Manages a single configured game server process.
pub struct ManagedServer {
    id: String,
    config: RwLock<ServerConfig>,
    runtime: Mutex<ServerRuntime>,
    exit_notify: Arc<Notify>,
    log_buffer: Mutex<VecDeque<String>>,
    log_tx: broadcast::Sender<ConsoleServerMessage>,
}

impl ManagedServer {
    fn new(config: ServerConfig) -> Arc<Self> {
        let id = config.id.clone();
        let (log_tx, _) = broadcast::channel(BROADCAST_CAPACITY);
        Arc::new(Self {
            id,
            config: RwLock::new(config),
            runtime: Mutex::new(ServerRuntime::default()),
            exit_notify: Arc::new(Notify::new()),
            log_buffer: Mutex::new(VecDeque::with_capacity(LOG_RING_CAPACITY)),
            log_tx,
        })
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub async fn working_dir(&self) -> PathBuf {
        PathBuf::from(&self.config.read().await.working_dir)
    }

    pub async fn config(&self) -> ServerConfig {
        self.config.read().await.clone()
    }

    /// Ensure the server's configured working directory exists on disk.
    pub async fn ensure_working_dir(&self) -> Result<()> {
        let working_dir = self.working_dir().await;
        tokio::fs::create_dir_all(&working_dir)
            .await
            .with_context(|| {
                format!(
                    "failed to create working_dir '{}'",
                    working_dir.display()
                )
            })
    }

    /// Return current status and resource usage for this server.
    pub async fn info(&self, metrics: &MetricsCollector) -> AgentServerInfo {
        let (status, pid, uptime_secs) = {
            let rt = self.runtime.lock().await;
            let uptime = rt
                .started_at
                .map(|t| t.elapsed().as_secs())
                .unwrap_or(0);
            (rt.status, rt.pid, uptime)
        };

        let (cpu_percent, ram_mb) = match pid {
            Some(p) => metrics.process_metrics(p).await,
            None => (0.0, 0),
        };

        let cfg = self.config.read().await.clone();
        AgentServerInfo {
            server_id: cfg.id,
            name: cfg.name,
            status,
            pid,
            cpu_percent,
            ram_mb,
            uptime_secs,
            working_dir: cfg.working_dir,
            executable: cfg.executable,
            args: cfg.args,
            auto_restart: cfg.auto_restart,
            loader: cfg.loader,
            version: cfg.version,
            port: cfg.port,
        }
    }

    /// Push a log line into the 500-line ring buffer and broadcast it to live subscribers.
    async fn push_log(&self, line: String) {
        {
            let mut buf = self.log_buffer.lock().await;
            if buf.len() >= LOG_RING_CAPACITY {
                buf.pop_front();
            }
            buf.push_back(line.clone());
        }
        let _ = self.log_tx.send(ConsoleServerMessage::Log { line });
    }

    fn broadcast_status(&self, status: ServerStatus) {
        let _ = self.log_tx.send(ConsoleServerMessage::Status { status });
    }

    /// Snapshot recent console history and subscribe to live console messages.
    pub async fn subscribe_console(
        &self,
    ) -> (Vec<String>, broadcast::Receiver<ConsoleServerMessage>) {
        // Subscribe before locking log_buffer to avoid missing lines between snapshot and rx.
        let rx = self.log_tx.subscribe();
        let history = self.log_buffer.lock().await.iter().cloned().collect();
        (history, rx)
    }

    /// Write a raw command line to the running server's stdin.
    pub async fn send_command(&self, command: &str) -> Result<()> {
        let mut rt = self.runtime.lock().await;
        let stdin = rt
            .stdin
            .as_mut()
            .ok_or_else(|| anyhow!("server '{}' is not running", self.id))?;
        let payload = format!("{command}\n");
        stdin
            .write_all(payload.as_bytes())
            .await
            .context("failed to write command to server stdin")?;
        stdin
            .flush()
            .await
            .context("failed to flush server stdin")?;
        Ok(())
    }

    /// Dispatch a power action (`start`, `stop`, `restart`, `kill`).
    pub async fn perform_action(self: &Arc<Self>, action: PowerAction) -> Result<ServerStatus> {
        match action {
            PowerAction::Start => self.start().await,
            PowerAction::Stop => self.stop().await,
            PowerAction::Restart => self.restart().await,
            PowerAction::Kill => self.kill().await,
        }
    }

    /// Spawn the configured executable and attach stdout/stderr streaming tasks.
    async fn spawn_child(
        self: &Arc<Self>,
    ) -> Result<(tokio::process::Child, oneshot::Receiver<()>)> {
        {
            let mut rt = self.runtime.lock().await;
            if rt.status != ServerStatus::Offline {
                return Err(anyhow!(
                    "server '{}' is already {:?}",
                    self.id,
                    rt.status
                ));
            }
            rt.status = ServerStatus::Starting;
            rt.intentional_stop = false;
        }
        self.broadcast_status(ServerStatus::Starting);

        if let Err(err) = self.ensure_working_dir().await {
            let mut rt = self.runtime.lock().await;
            rt.status = ServerStatus::Offline;
            self.broadcast_status(ServerStatus::Offline);
            return Err(err);
        }

        let cfg = self.config.read().await.clone();
        let mut cmd = Command::new(&cfg.executable);
        cmd.args(&cfg.args)
            .current_dir(&cfg.working_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                let mut rt = self.runtime.lock().await;
                rt.status = ServerStatus::Offline;
                self.broadcast_status(ServerStatus::Offline);
                let msg = format!("[agent] Failed to spawn '{}': {}", cfg.executable, err);
                drop(rt);
                self.push_log(msg).await;
                return Err(err).with_context(|| {
                    format!(
                        "failed to spawn server '{}' executable '{}'",
                        self.id, cfg.executable
                    )
                });
            }
        };

        let pid = child.id();
        let stdin = child.stdin.take();
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let (kill_tx, kill_rx) = oneshot::channel::<()>();

        {
            let mut rt = self.runtime.lock().await;
            rt.status = ServerStatus::Running;
            rt.pid = pid;
            rt.started_at = Some(Instant::now());
            rt.stdin = stdin;
            rt.kill_tx = Some(kill_tx);
        }

        self.broadcast_status(ServerStatus::Running);
        self.push_log(format!(
            "[agent] Started '{}' (pid={})",
            cfg.name,
            pid.map(|p| p.to_string()).unwrap_or_else(|| "unknown".into())
        ))
        .await;

        if let Some(out) = stdout {
            let srv = Arc::clone(self);
            tokio::spawn(async move {
                stream_output(srv, out, false).await;
            });
        }
        if let Some(err) = stderr {
            let srv = Arc::clone(self);
            tokio::spawn(async move {
                stream_output(srv, err, true).await;
            });
        }

        Ok((child, kill_rx))
    }

    /// Start the server process if it is currently offline.
    pub async fn start(self: &Arc<Self>) -> Result<ServerStatus> {
        let (mut child, mut kill_rx) = self.spawn_child().await?;

        let srv = Arc::clone(self);
        tokio::spawn(async move {
            loop {
                let exit_status = tokio::select! {
                    res = child.wait() => res,
                    _ = &mut kill_rx => {
                        let _ = child.kill().await;
                        child.wait().await
                    }
                };

                let exit_msg = match exit_status {
                    Ok(status) => format!("[agent] Process exited with status: {status}"),
                    Err(err) => format!("[agent] Error waiting on process: {err}"),
                };

                let intentional_stop = {
                    let mut rt = srv.runtime.lock().await;
                    rt.status = ServerStatus::Offline;
                    rt.pid = None;
                    rt.started_at = None;
                    rt.stdin = None;
                    rt.kill_tx = None;
                    rt.intentional_stop
                };
                let (auto_restart, server_name) = {
                    let cfg = srv.config.read().await;
                    (cfg.auto_restart, cfg.name.clone())
                };
                let should_restart = auto_restart && !intentional_stop;

                srv.broadcast_status(ServerStatus::Offline);
                srv.push_log(exit_msg).await;
                srv.exit_notify.notify_waiters();

                if !should_restart {
                    break;
                }

                srv.push_log(format!(
                    "[agent] Auto-restarting '{}' in {}s...",
                    server_name,
                    AUTO_RESTART_DELAY.as_secs()
                ))
                .await;
                tokio::time::sleep(AUTO_RESTART_DELAY).await;

                let still_offline = {
                    let rt = srv.runtime.lock().await;
                    rt.status == ServerStatus::Offline && !rt.intentional_stop
                };
                if !still_offline {
                    break;
                }

                match srv.spawn_child().await {
                    Ok((next_child, next_kill_rx)) => {
                        child = next_child;
                        kill_rx = next_kill_rx;
                    }
                    Err(err) => {
                        tracing::error!("auto-restart failed for '{}': {err:#}", srv.id);
                        break;
                    }
                }
            }
        });

        Ok(ServerStatus::Running)
    }

    /// Gracefully stop the server by writing `stop\n` to stdin, waiting up to 15s, then force-killing.
    pub async fn stop(self: &Arc<Self>) -> Result<ServerStatus> {
        let should_wait = {
            let mut rt = self.runtime.lock().await;
            rt.intentional_stop = true;
            if rt.status == ServerStatus::Offline {
                return Ok(ServerStatus::Offline);
            }
            rt.status = ServerStatus::Stopping;
            if let Some(stdin) = rt.stdin.as_mut() {
                let _ = stdin.write_all(b"stop\n").await;
                let _ = stdin.flush().await;
            }
            true
        };

        self.broadcast_status(ServerStatus::Stopping);
        self.push_log("[agent] Sending graceful 'stop' command...".to_string())
            .await;

        if should_wait {
            let wait_result = tokio::time::timeout(GRACEFUL_STOP_TIMEOUT, async {
                loop {
                    let notified = self.exit_notify.notified();
                    {
                        let rt = self.runtime.lock().await;
                        if rt.status == ServerStatus::Offline {
                            break;
                        }
                    }
                    notified.await;
                }
            })
            .await;

            if wait_result.is_err() {
                self.push_log(
                    "[agent] Graceful stop timed out after 15s; force-killing process."
                        .to_string(),
                )
                .await;
                let _ = self.kill().await;
            }
        }

        let rt = self.runtime.lock().await;
        Ok(rt.status)
    }

    /// Immediately force-kill the server process.
    pub async fn kill(self: &Arc<Self>) -> Result<ServerStatus> {
        let kill_tx = {
            let mut rt = self.runtime.lock().await;
            rt.intentional_stop = true;
            if rt.status == ServerStatus::Offline {
                return Ok(ServerStatus::Offline);
            }
            rt.status = ServerStatus::Stopping;
            rt.kill_tx.take()
        };

        self.broadcast_status(ServerStatus::Stopping);
        self.push_log("[agent] Force-killing process...".to_string())
            .await;

        if let Some(tx) = kill_tx {
            let _ = tx.send(());
        }

        let _ = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let notified = self.exit_notify.notified();
                {
                    let rt = self.runtime.lock().await;
                    if rt.status == ServerStatus::Offline {
                        break;
                    }
                }
                notified.await;
            }
        })
        .await;

        let rt = self.runtime.lock().await;
        Ok(rt.status)
    }

    /// Stop the server if active, then start it again.
    pub async fn restart(self: &Arc<Self>) -> Result<ServerStatus> {
        let is_active = {
            let rt = self.runtime.lock().await;
            rt.status != ServerStatus::Offline
        };
        if is_active {
            self.stop().await?;
        }
        self.start().await
    }
}

async fn stream_output<R>(server: Arc<ManagedServer>, reader: R, is_stderr: bool)
where
    R: tokio::io::AsyncRead + Unpin,
{
    let mut buf_reader = BufReader::new(reader);
    let mut line_buf = Vec::new();
    loop {
        line_buf.clear();
        match buf_reader.read_until(b'\n', &mut line_buf).await {
            Ok(0) => break,
            Ok(_) => {
                while matches!(line_buf.last(), Some(b'\n') | Some(b'\r')) {
                    line_buf.pop();
                }
                let text = String::from_utf8_lossy(&line_buf).into_owned();
                let formatted = if is_stderr {
                    format!("[stderr] {text}")
                } else {
                    text
                };
                server.push_log(formatted).await;
            }
            Err(err) => {
                tracing::debug!(
                    "console stream read ended for '{}' (stderr={is_stderr}): {err}",
                    server.id
                );
                break;
            }
        }
    }
}

/// Registry of all configured game servers on this agent node.
#[derive(Clone)]
pub struct ProcessManager {
    servers: Arc<RwLock<HashMap<String, Arc<ManagedServer>>>>,
    order: Arc<RwLock<Vec<String>>>,
    config_path: PathBuf,
    config: Arc<RwLock<AgentConfig>>,
}

impl ProcessManager {
    pub fn new(config_path: PathBuf, config: AgentConfig) -> Self {
        let mut servers = HashMap::new();
        let mut order = Vec::with_capacity(config.servers.len());
        for cfg in &config.servers {
            let id = cfg.id.clone();
            order.push(id.clone());
            servers.insert(id, ManagedServer::new(cfg.clone()));
        }
        Self {
            servers: Arc::new(RwLock::new(servers)),
            order: Arc::new(RwLock::new(order)),
            config_path,
            config: Arc::new(RwLock::new(config)),
        }
    }

    pub async fn get(&self, server_id: &str) -> Option<Arc<ManagedServer>> {
        self.servers.read().await.get(server_id).cloned()
    }

    pub async fn list_info(&self, metrics: &MetricsCollector) -> Vec<AgentServerInfo> {
        let ordered_servers: Vec<Arc<ManagedServer>> = {
            let order = self.order.read().await;
            let servers = self.servers.read().await;
            order
                .iter()
                .filter_map(|id| servers.get(id).cloned())
                .collect()
        };

        let mut out = Vec::with_capacity(ordered_servers.len());
        for srv in ordered_servers {
            out.push(srv.info(metrics).await);
        }
        out
    }

    pub async fn servers_dir(&self) -> PathBuf {
        PathBuf::from(&self.config.read().await.servers_dir)
    }

    pub async fn get_server_config(&self, server_id: &str) -> Option<ServerConfig> {
        let srv = self.get(server_id).await?;
        Some(srv.config().await)
    }

    pub async fn add_server(&self, cfg: ServerConfig) -> Result<Arc<ManagedServer>> {
        let mut servers = self.servers.write().await;
        let mut order = self.order.write().await;
        let mut config_guard = self.config.write().await;

        if servers.contains_key(&cfg.id) {
            return Err(anyhow!("server '{}' already exists", cfg.id));
        }

        let mut next_config = config_guard.clone();
        next_config.servers.push(cfg.clone());
        crate::config::save(&self.config_path, &next_config)?;

        *config_guard = next_config;
        let srv = ManagedServer::new(cfg.clone());
        order.push(cfg.id.clone());
        servers.insert(cfg.id, Arc::clone(&srv));

        Ok(srv)
    }

    pub async fn update_server(
        &self,
        server_id: &str,
        req: UpdateServerConfigRequest,
    ) -> Result<ServerConfig> {
        let servers = self.servers.read().await;
        let srv = servers
            .get(server_id)
            .cloned()
            .ok_or_else(|| anyhow!("Unknown server '{server_id}'"))?;
        drop(servers);

        let mut config_guard = self.config.write().await;
        let mut next_config = config_guard.clone();
        let updated = {
            let entry = next_config
                .servers
                .iter_mut()
                .find(|s| s.id == server_id)
                .ok_or_else(|| anyhow!("server '{server_id}' not found in config"))?;
            if let Some(name) = req.name {
                entry.name = name;
            }
            if let Some(executable) = req.executable {
                entry.executable = executable;
            }
            if let Some(args) = req.args {
                entry.args = args;
            }
            if let Some(auto_restart) = req.auto_restart {
                entry.auto_restart = auto_restart;
            }
            if let Some(loader) = req.loader {
                entry.loader = if loader.trim().is_empty() {
                    None
                } else {
                    Some(loader)
                };
            }
            if let Some(version) = req.version {
                entry.version = if version.trim().is_empty() {
                    None
                } else {
                    Some(version)
                };
            }
            if let Some(port) = req.port {
                entry.port = Some(port);
            }
            entry.clone()
        };

        crate::config::save(&self.config_path, &next_config)?;
        *config_guard = next_config;
        *srv.config.write().await = updated.clone();

        Ok(updated)
    }

    pub async fn remove_server(&self, server_id: &str, delete_files: bool) -> Result<()> {
        let srv = self
            .get(server_id)
            .await
            .ok_or_else(|| anyhow!("Unknown server '{server_id}'"))?;
        let working_dir = srv.working_dir().await;

        let is_active = {
            let rt = srv.runtime.lock().await;
            rt.status != ServerStatus::Offline
        };
        if is_active {
            let _ = srv.stop().await;
            let still_active = {
                let rt = srv.runtime.lock().await;
                rt.status != ServerStatus::Offline
            };
            if still_active {
                let _ = srv.kill().await;
            }
        }

        {
            let mut servers = self.servers.write().await;
            let mut order = self.order.write().await;
            let mut config_guard = self.config.write().await;

            let mut next_config = config_guard.clone();
            next_config.servers.retain(|s| s.id != server_id);
            crate::config::save(&self.config_path, &next_config)?;

            *config_guard = next_config;
            order.retain(|id| id != server_id);
            servers.remove(server_id);
        }

        if delete_files && tokio::fs::try_exists(&working_dir).await.unwrap_or(false) {
            tokio::fs::remove_dir_all(&working_dir)
                .await
                .with_context(|| {
                    format!(
                        "failed to remove working directory '{}'",
                        working_dir.display()
                    )
                })?;
        }

        Ok(())
    }
}
