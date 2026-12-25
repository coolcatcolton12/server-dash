/**
 * Server Dash — Centralized Application State & Formatting Helpers
 */

export const MAX_TELEMETRY_POINTS = 60;
export const MAX_CONSOLE_LINES = 1000;

export const LOADERS = [
  { id: 'vanilla',  label: 'Vanilla',  desc: 'Official Mojang server JAR', badge: 'badge-neutral', java: true },
  { id: 'fabric',   label: 'Fabric',   desc: 'Lightweight, modern mod loader', badge: 'badge-info', java: true },
  { id: 'forge',    label: 'Forge',    desc: 'Classic Minecraft mod loader', badge: 'badge-warn', java: true },
  { id: 'neoforge', label: 'NeoForge', desc: 'Next-gen Forge fork for 1.20.4+', badge: 'badge-purple', java: true },
  { id: 'horizon',  label: 'Horizon',  desc: 'Native Rust Minecraft server', badge: 'badge-running', java: false },
  { id: 'paper',    label: 'Paper',    desc: 'High-performance plugin server', badge: 'badge-info', java: true },
  { id: 'custom',   label: 'Custom',   desc: 'Bring your own executable & args', badge: 'badge-neutral', java: false },
];

export const state = {
  auth: {
    username: null,
    authenticated: false,
  },
  nodes: [],
  servers: [],
  transfers: [],
  fleetLoading: true,
  fleetError: null,

  // Navigation
  activeServerKey: null, // `${node_id}::${server_id}` or null for Fleet Overview
  activeTab: 'console',  // 'console' | 'performance' | 'files' | 'mods' | 'startup'

  // Live telemetry ring buffers per serverKey
  telemetry: {},

  // Console buffers & WS state
  consoleLogs: {},
  consoleFilter: '',
  consoleAutoScroll: true,
  consoleHistory: [],
  consoleHistoryIdx: -1,
  consoleWs: null,
  consoleWsKey: null,
  consoleWsState: 'disconnected', // 'disconnected' | 'connecting' | 'connected'

  // File explorer (VS Code-style) per serverKey
  files: {},

  // Mods & Modrinth per serverKey
  mods: {},

  // Software updater & startup config drafts per serverKey
  updater: {},
  startupDrafts: {},

  // Cached loader versions { [loader]: string[] }
  loaderVersions: {},

  // Command palette
  paletteOpen: false,
  paletteSelectedIndex: 0,
};

export function serverKey(srv) {
  return `${srv.node_id}::${srv.server_id}`;
}

export function findServerByKey(key) {
  if (!key) return null;
  return state.servers.find((s) => serverKey(s) === key) || null;
}

export function getActiveServer() {
  return findServerByKey(state.activeServerKey);
}

export function findNodeById(nodeId) {
  return state.nodes.find((n) => n.id === nodeId) || null;
}

export function getRamBounds(srv) {
  const maxMb = srv?.ram_max_mb && srv.ram_max_mb > 0 ? srv.ram_max_mb : null;
  const minMb = srv?.ram_min_mb && srv.ram_min_mb > 0 ? srv.ram_min_mb : null;
  const node = srv ? findNodeById(srv.node_id) : null;
  const fallbackCap = node && node.ram_total_mb > 0 ? node.ram_total_mb : 4096;
  const capMb = maxMb || Math.max(fallbackCap, srv?.ram_mb || 512);
  return { minMb, maxMb, capMb, hasExplicitMax: Boolean(maxMb) };
}

export function serverShortCode(name) {
  const parts = String(name || 'SV').trim().split(/[\s_-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return String(name || 'SV').slice(0, 2).toUpperCase();
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatMb(mb) {
  const n = Number(mb || 0);
  if (n >= 1024) return `${(n / 1024).toFixed(1)} GB`;
  return `${Math.round(n)} MB`;
}

export function formatUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s === 0) return '—';
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function formatDownloads(num) {
  const n = Number(num || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export function nowTimeLabel() {
  const d = new Date();
  return d.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function recordTelemetrySample(servers) {
  const label = nowTimeLabel();
  for (const srv of servers) {
    const key = serverKey(srv);
    if (!state.telemetry[key]) {
      state.telemetry[key] = { labels: [], cpu: [], ram: [], tps: [], players: [] };
    }
    const buf = state.telemetry[key];
    const running = srv.status === 'running' || srv.status === 'starting';
    buf.labels.push(label);
    buf.cpu.push(running ? Number((srv.cpu_percent || 0).toFixed(1)) : 0);
    buf.ram.push(running ? Math.round(srv.ram_mb || 0) : 0);
    buf.tps.push(running && srv.tps != null ? Number(srv.tps.toFixed(1)) : null);
    buf.players.push(running ? Number(srv.players_online || 0) : 0);

    if (buf.labels.length > MAX_TELEMETRY_POINTS) {
      buf.labels.shift();
      buf.cpu.shift();
      buf.ram.shift();
      buf.tps.shift();
      buf.players.shift();
    }
  }
}

export function loaderMeta(loaderId) {
  const id = String(loaderId || '').toLowerCase();
  return LOADERS.find((l) => l.id === id) || { id: id || 'custom', label: loaderId || 'Custom', badge: 'badge-neutral', java: true };
}
