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
    tps: Option<f32>,
    last_lag_at: Option<Instant>,
    players_online: u32,
    max_players: Option<u32>,
    last_ping_at: Option<Instant>,
    ping_version: Option<String>,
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
            tps: None,
            last_lag_at: None,
            players_online: 0,
            max_players: None,
            last_ping_at: None,
            ping_version: None,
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
        let cfg = self.config.read().await.clone();
        let wd_clone = PathBuf::from(&cfg.working_dir);
        let exe_clone = cfg.executable.clone();
        let args_clone = cfg.args.clone();
        let detected = tokio::task::spawn_blocking(move || {
            crate::detect::detect_server_metadata(&wd_clone, &exe_clone, &args_clone)
        })
        .await
        .unwrap_or_default();

        let effective_port = cfg.port.or(detected.port);

        let (status, pid, uptime_secs, should_ping) = {
            let mut rt = self.runtime.lock().await;
            let uptime = rt.started_at.map(|t| t.elapsed().as_secs()).unwrap_or(0);
            let mut need_ping = false;

            if rt.status == ServerStatus::Running {
                if let (Some(lag_at), Some(t)) = (rt.last_lag_at, rt.tps) {
                    if lag_at.elapsed() > Duration::from_secs(12) && t < 20.0 {
                        let recovered = ((t + 0.5).min(20.0) * 10.0).round() / 10.0;
                        rt.tps = Some(recovered);
                        if recovered >= 20.0 {
                            rt.last_lag_at = None;
                        }
                    }
                }
                if effective_port.is_some()
                    && rt
                        .last_ping_at
                        .is_none_or(|t| t.elapsed() >= Duration::from_secs(4))
                {
                    need_ping = true;
                }
            }

            (rt.status, rt.pid, uptime, need_ping)
        };

        if status == ServerStatus::Running && should_ping {
            if let Some(port) = effective_port {
                let ping = crate::mc_ping::ping_local_mc(port).await;
                let mut rt = self.runtime.lock().await;
                if rt.status == ServerStatus::Running {
                    rt.last_ping_at = Some(Instant::now());
                    if let Some(ping) = ping {
                        rt.players_online = ping.players_online;
                        rt.max_players = Some(ping.max_players);
                        if let Some(ver) = ping.version_name {
                            rt.ping_version = Some(ver);
                        }
                    }
                }
            }
        }

        let (tps, players_online, rt_max_players, ping_version) = {
            let rt = self.runtime.lock().await;
            (
                rt.tps,
                rt.players_online,
                rt.max_players,
                rt.ping_version.clone(),
            )
        };

        let (cpu_percent, ram_mb) = match pid {
            Some(p) => metrics.process_metrics(p).await,
            None => (0.0, 0),
        };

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
            loader: cfg.loader.or(detected.loader),
            version: cfg.version.or(detected.version).or(ping_version),
            port: effective_port,
            ram_min_mb: detected.ram_min_mb,
            ram_max_mb: detected.ram_max_mb,
            tps,
            players_online,
            max_players: rt_max_players.or(detected.max_players).unwrap_or(20),
        }
    }

    /// Push a log line into the 500-line ring buffer and broadcast it to live subscribers.
    async fn push_log(&self, line: String) {
        if !line.starts_with("[stderr]") && !line.starts_with("[agent]") {
            self.apply_log_telemetry(&line).await;
        }
        {
            let mut buf = self.log_buffer.lock().await;
            if buf.len() >= LOG_RING_CAPACITY {
                buf.pop_front();
            }
            buf.push_back(line.clone());
        }
        let _ = self.log_tx.send(ConsoleServerMessage::Log { line });
    }

    async fn apply_log_telemetry(&self, line: &str) {
        let parsed = parse_log_telemetry(line);
        if parsed.is_empty() {
            return;
        }
        let mut rt = self.runtime.lock().await;
        if let Some(tps) = parsed.tps {
            rt.tps = Some(tps);
            if parsed.is_lag {
                rt.last_lag_at = Some(Instant::now());
            } else if tps >= 20.0 {
                rt.last_lag_at = None;
            }
        }
        if parsed.player_delta > 0 {
            rt.players_online = rt.players_online.saturating_add(parsed.player_delta as u32);
        } else if parsed.player_delta < 0 {
            rt.players_online = rt
                .players_online
                .saturating_sub((-parsed.player_delta) as u32);
        }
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
        let resolved_executable = resolve_executable_path(&cfg.working_dir, &cfg.executable);
        let mut cmd = Command::new(&resolved_executable);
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
                    rt.tps = None;
                    rt.last_lag_at = None;
                    rt.players_online = 0;
                    rt.last_ping_at = None;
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

#[derive(Default)]
struct LogTelemetry {
    tps: Option<f32>,
    is_lag: bool,
    player_delta: i32,
}

impl LogTelemetry {
    fn is_empty(&self) -> bool {
        self.tps.is_none() && self.player_delta == 0
    }
}

fn parse_log_telemetry(raw_line: &str) -> LogTelemetry {
    let clean = crate::detect::strip_ansi(raw_line);
    let mut out = LogTelemetry::default();

    let tps_slice = clean
        .find("TPS from last 1m, 5m, 15m:")
        .map(|idx| &clean[idx + "TPS from last 1m, 5m, 15m:".len()..])
        .or_else(|| clean.find("TPS:").map(|idx| &clean[idx + "TPS:".len()..]));

    if let Some(after_colon) = tps_slice {
        if let Some(val) = extract_first_float(after_colon) {
            out.tps = Some(val.clamp(0.0, 20.0));
        }
    } else if let Some(lag_idx) = clean.find("Can't keep up!") {
        if let Some(ms) = extract_running_ms(&clean[lag_idx..]) {
            let est = (20.0 * 50.0 / (50.0 + (ms as f32 / 100.0))).clamp(1.0, 19.9);
            out.tps = Some(est);
            out.is_lag = true;
        }
    } else if clean.contains("Done (") || clean.contains("Listening on") {
        out.tps = Some(20.0);
    }

    if clean.contains("joined the game") {
        out.player_delta += 1;
    }
    if clean.contains("left the game") {
        out.player_delta -= 1;
    }

    out
}

fn extract_first_float(text: &str) -> Option<f32> {
    let mut started = false;
    let mut seen_dot = false;
    let mut buf = String::new();

    for ch in text.chars() {
        if ch.is_ascii_digit() {
            started = true;
            buf.push(ch);
        } else if ch == '.' && started && !seen_dot {
            seen_dot = true;
            buf.push(ch);
        } else if started {
            break;
        }
    }

    if buf.is_empty() {
        None
    } else {
        buf.trim_end_matches('.').parse::<f32>().ok()
    }
}

fn extract_running_ms(text: &str) -> Option<u64> {
    let idx = text.find("Running ")?;
    let after = text[idx + "Running ".len()..].trim_start();
    let digits: String = after.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        return None;
    }
    let rest = after[digits.len()..].trim_start();
    if rest.starts_with("ms") {
        digits.parse::<u64>().ok()
    } else {
        None
    }
}

fn resolve_executable_path(working_dir: &str, executable: &str) -> PathBuf {
    let exe_path = PathBuf::from(executable);
    let resolved = if exe_path.is_absolute() {
        exe_path
    } else {
        let candidate = PathBuf::from(working_dir).join(&exe_path);
        if candidate.is_file() {
            candidate
        } else {
            exe_path
        }
    };

    #[cfg(unix)]
    if resolved.is_file() {
        let wd = PathBuf::from(working_dir);
        if resolved.starts_with(&wd) {
            use std::os::unix::fs::PermissionsExt;
            if let Ok(meta) = std::fs::metadata(&resolved) {
                let mut perms = meta.permissions();
                if perms.mode() & 0o111 == 0 {
                    perms.set_mode(perms.mode() | 0o755);
                    let _ = std::fs::set_permissions(&resolved, perms);
                }
            }
        }
    }

    resolved
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tps_and_lag_and_player_logs() {
        let t1 = parse_log_telemetry(
            "[12:00:00 INFO]: TPS from last 1m, 5m, 15m: \x1b[32m*19.8, 20.0, 20.0",
        );
        assert_eq!(t1.tps, Some(19.8));
        assert!(!t1.is_lag);

        let t2 = parse_log_telemetry("[12:00:01 INFO]: TPS: 21.5");
        assert_eq!(t2.tps, Some(20.0));

        let t3 = parse_log_telemetry(
            "[12:00:02 WARN]: Can't keep up! Is the server overloaded? Running 2500ms or 50 ticks behind",
        );
        assert!(t3.is_lag);
        let tps3 = t3.tps.unwrap();
        assert!((tps3 - (20.0 * 50.0 / 75.0)).abs() < 0.01);

        let t4 = parse_log_telemetry("[12:00:03 INFO]: Done (3.412s)! For help, type \"help\"");
        assert_eq!(t4.tps, Some(20.0));

        let t5 = parse_log_telemetry("[12:00:04 INFO]: Steve joined the game");
        assert_eq!(t5.player_delta, 1);

        let t6 = parse_log_telemetry("[12:00:05 INFO]: Steve left the game");
        assert_eq!(t6.player_delta, -1);
    }
}
