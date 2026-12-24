//! Background host, disk, and per-process CPU/RAM metrics collector using `sysinfo`.

use shared::AgentHostMetrics;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use sysinfo::{CpuRefreshKind, Disks, MemoryRefreshKind, ProcessRefreshKind, RefreshKind, System};
use tokio::sync::RwLock;

const GIB: f64 = 1024.0 * 1024.0 * 1024.0;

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
    disk_used_gb: f64,
    disk_total_gb: f64,
    disk_free_gb: f64,
    servers_dir: String,
}

/// Thread-safe handle to periodically refreshed system metrics.
#[derive(Clone)]
pub struct MetricsCollector {
    snapshot: Arc<RwLock<MetricsSnapshot>>,
}

impl MetricsCollector {
    /// Start a background task that refreshes CPU, memory, disk, and process stats every 2 seconds.
    pub fn start(servers_dir: PathBuf) -> Self {
        let refresh = RefreshKind::nothing()
            .with_cpu(CpuRefreshKind::nothing().with_cpu_usage())
            .with_memory(MemoryRefreshKind::everything())
            .with_processes(ProcessRefreshKind::nothing().with_cpu().with_memory());

        let mut sys = System::new_with_specifics(refresh);
        let mut disks = Disks::new_with_refreshed_list();
        // Perform an initial sample so delta-based CPU metrics settle quickly.
        let initial = capture_snapshot(&sys, &disks, &servers_dir);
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
                disks.refresh(true);
                let next = capture_snapshot(&sys, &disks, &servers_dir);
                *bg.write().await = next;
            }
        });

        Self { snapshot }
    }

    /// Return the latest host CPU, RAM, and disk metrics.
    pub async fn host_metrics(&self) -> AgentHostMetrics {
        let snap = self.snapshot.read().await;
        AgentHostMetrics {
            cpu_percent: snap.host.cpu_percent,
            ram_used_mb: snap.host.ram_used_mb,
            ram_total_mb: snap.host.ram_total_mb,
            disk_used_gb: snap.host.disk_used_gb,
            disk_total_gb: snap.host.disk_total_gb,
            disk_free_gb: snap.host.disk_free_gb,
            servers_dir: snap.host.servers_dir.clone(),
        }
    }

    /// Return `(cpu_percent, ram_mb)` for a given OS process ID, or `(0.0, 0)` if unknown.
    pub async fn process_metrics(&self, pid: u32) -> (f32, u64) {
        let snap = self.snapshot.read().await;
        snap.processes.get(&pid).copied().unwrap_or((0.0, 0))
    }
}

fn round2(val: f64) -> f64 {
    (val * 100.0).round() / 100.0
}

fn select_disk<'a>(disks: &'a Disks, servers_dir: &Path) -> Option<&'a sysinfo::Disk> {
    let list = disks.list();
    if list.is_empty() {
        return None;
    }

    if let Ok(canonical) = std::fs::canonicalize(servers_dir) {
        if let Some(best) = list
            .iter()
            .filter(|d| canonical.starts_with(d.mount_point()))
            .max_by_key(|d| d.mount_point().as_os_str().len())
        {
            return Some(best);
        }
    }

    #[cfg(unix)]
    if let Some(root_disk) = list.iter().find(|d| d.mount_point() == Path::new("/")) {
        return Some(root_disk);
    }

    list.first()
}

fn capture_snapshot(sys: &System, disks: &Disks, servers_dir: &Path) -> MetricsSnapshot {
    let cpu_percent = (sys.global_cpu_usage().clamp(0.0, 100.0) * 10.0).round() / 10.0;
    let num_cpus = sys.cpus().len().max(1) as f32;
    let ram_used_mb = sys.used_memory() / (1024 * 1024);
    let ram_total_mb = sys.total_memory() / (1024 * 1024);

    let (disk_total_gb, disk_free_gb, disk_used_gb) = match select_disk(disks, servers_dir) {
        Some(disk) => {
            let total = disk.total_space();
            let available = disk.available_space();
            let used = total.saturating_sub(available);
            (
                round2(total as f64 / GIB),
                round2(available as f64 / GIB),
                round2(used as f64 / GIB),
            )
        }
        None => (0.0, 0.0, 0.0),
    };

    let mut processes = HashMap::new();
    for (pid, proc_info) in sys.processes() {
        let p_cpu = ((proc_info.cpu_usage() / num_cpus).clamp(0.0, 100.0) * 10.0).round() / 10.0;
        let p_ram_mb = proc_info.memory() / (1024 * 1024);
        processes.insert(pid.as_u32(), (p_cpu, p_ram_mb));
    }

    MetricsSnapshot {
        host: AgentHostMetricsSnapshot {
            cpu_percent,
            ram_used_mb,
            ram_total_mb,
            disk_used_gb,
            disk_total_gb,
            disk_free_gb,
            servers_dir: servers_dir.to_string_lossy().into_owned(),
        },
        processes,
    }
}
