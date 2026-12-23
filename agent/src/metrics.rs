//! Background host and per-process CPU/RAM metrics collector using `sysinfo`.

use shared::AgentHostMetrics;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use sysinfo::{CpuRefreshKind, MemoryRefreshKind, ProcessRefreshKind, RefreshKind, System};
use tokio::sync::RwLock;

#[derive(Debug, Clone, Default)]
struct MetricsSnapshot {
    host: AgentHostMetricsSnapshot,
    processes: HashMap<u32, (f32, u64)>,
}

#[derive(Debug, Clone, Default)]
struct AgentHostMetricsSnapshot {
    cpu_percent: f32,
    ram_used_mb: u64,
    ram_total_mb: u64,
}

/// Thread-safe handle to periodically refreshed system metrics.
#[derive(Clone)]
pub struct MetricsCollector {
    snapshot: Arc<RwLock<MetricsSnapshot>>,
}

impl MetricsCollector {
    /// Start a background task that refreshes CPU, memory, and process stats every 2 seconds.
    pub fn start() -> Self {
        let refresh = RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::nothing().with_cpu_usage())
            .with_memory(MemoryRefreshKind::everything())
            .with_processes(ProcessRefreshKind::nothing().with_cpu().with_memory());

        let mut sys = System::new_with_specifics(refresh);
        // Perform an initial sample so delta-based CPU metrics settle quickly.
        let initial = capture_snapshot(&sys);
        let snapshot = Arc::new(RwLock::new(initial));
        let bg = Arc::clone(&snapshot);

        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(2));
            loop {
                interval.tick().await;
                sys.refresh_cpu_usage();
                sys.refresh_memory();
                sys.refresh_processes_specifics(
                    sysinfo::ProcessesToUpdate::All,
                    true,
                    ProcessRefreshKind::nothing().with_cpu().with_memory(),
                );
                let next = capture_snapshot(&sys);
                *bg.write().await = next;
            }
        });

        Self { snapshot }
    }

    /// Return the latest host CPU and RAM metrics.
    pub async fn host_metrics(&self) -> AgentHostMetrics {
        let snap = self.snapshot.read().await;
        AgentHostMetrics {
            cpu_percent: snap.host.cpu_percent,
            ram_used_mb: snap.host.ram_used_mb,
            ram_total_mb: snap.host.ram_total_mb,
        }
    }

    /// Return `(cpu_percent, ram_mb)` for a given OS process ID, or `(0.0, 0)` if unknown.
    pub async fn process_metrics(&self, pid: u32) -> (f32, u64) {
        let snap = self.snapshot.read().await;
        snap.processes.get(&pid).copied().unwrap_or((0.0, 0))
    }
}

fn capture_snapshot(sys: &System) -> MetricsSnapshot {
    let cpu_percent = (sys.global_cpu_usage() * 10.0).round() / 10.0;
    let ram_used_mb = sys.used_memory() / (1024 * 1024);
    let ram_total_mb = sys.total_memory() / (1024 * 1024);

    let mut processes = HashMap::new();
    for (pid, proc_info) in sys.processes() {
        let p_cpu = (proc_info.cpu_usage() * 10.0).round() / 10.0;
        let p_ram_mb = proc_info.memory() / (1024 * 1024);
        processes.insert(pid.as_u32(), (p_cpu, p_ram_mb));
    }

    MetricsSnapshot {
        host: AgentHostMetricsSnapshot {
            cpu_percent,
            ram_used_mb,
            ram_total_mb,
        },
        processes,
    }
}
