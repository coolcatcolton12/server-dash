(() => {
  'use strict';

  /* =========================================================================
     1. MINECRAFT COMMAND SCHEMA (SMART / AUTOCOMPLETE & ARG HELPER)
     ========================================================================= */
  const MC_COMMANDS = [
    {
      name: 'tp',
      desc: 'Teleport entities to a player or coordinates',
      args: [
        { name: 'target', type: 'player', required: true },
        { name: 'destination', type: 'player|coords', required: true },
        { name: 'facing', type: 'coords', required: false },
      ],
    },
    {
      name: 'teleport',
      desc: 'Teleport entities (alias for /tp)',
      args: [
        { name: 'target', type: 'player', required: true },
        { name: 'destination', type: 'player|coords', required: true },
      ],
    },
    { name: 'tps', desc: 'Display server ticks per second & MSPT', args: [] },
    {
      name: 'tick',
      desc: 'Control server tick rate & profiling (1.20.3+)',
      args: [
        { name: 'action', type: 'enum', values: ['query', 'rate', 'freeze', 'unfreeze', 'step', 'sprint'], required: true },
        { name: 'value', type: 'number', required: false },
      ],
    },
    {
      name: 'time',
      desc: 'Change or query the world time',
      args: [
        { name: 'action', type: 'enum', values: ['set', 'add', 'query'], required: true },
        { name: 'value', type: 'enum', values: ['day', 'noon', 'night', 'midnight', '0', '6000', '13000', '18000'], required: true },
      ],
    },
    {
      name: 'tell',
      desc: 'Send a private message to a player',
      args: [
        { name: 'target', type: 'player', required: true },
        { name: 'message', type: 'string', required: true },
      ],
    },
    {
      name: 'gamemode',
      desc: "Set a player's game mode",
      args: [
        { name: 'mode', type: 'enum', values: ['survival', 'creative', 'adventure', 'spectator'], required: true },
        { name: 'target', type: 'player', required: false },
      ],
    },
    {
      name: 'gamerule',
      desc: 'Set or query a world gamerule value',
      args: [
        {
          name: 'rule',
          type: 'enum',
          values: [
            'keepInventory', 'mobGriefing', 'doDaylightCycle', 'doWeatherCycle',
            'doFireTick', 'naturalRegeneration', 'announceAdvancements', 'playersSleepingPercentage',
          ],
          required: true,
        },
        { name: 'value', type: 'enum', values: ['true', 'false'], required: false },
      ],
    },
    {
      name: 'give',
      desc: 'Give an item to a player',
      args: [
        { name: 'target', type: 'player', required: true },
        {
          name: 'item',
          type: 'enum',
          values: ['minecraft:diamond', 'minecraft:netherite_ingot', 'minecraft:elytra', 'minecraft:golden_apple', 'minecraft:torch'],
          required: true,
        },
        { name: 'count', type: 'number', required: false },
      ],
    },
    {
      name: 'weather',
      desc: 'Set the world weather',
      args: [
        { name: 'type', type: 'enum', values: ['clear', 'rain', 'thunder'], required: true },
        { name: 'duration', type: 'number', required: false },
      ],
    },
    {
      name: 'difficulty',
      desc: 'Set the server difficulty level',
      args: [{ name: 'level', type: 'enum', values: ['peaceful', 'easy', 'normal', 'hard'], required: true }],
    },
    { name: 'op', desc: 'Grant operator status to a player', args: [{ name: 'player', type: 'player', required: true }] },
    { name: 'deop', desc: 'Revoke operator status from a player', args: [{ name: 'player', type: 'player', required: true }] },
    {
      name: 'kick',
      desc: 'Kick a player from the server',
      args: [
        { name: 'player', type: 'player', required: true },
        { name: 'reason', type: 'string', required: false },
      ],
    },
    {
      name: 'ban',
      desc: 'Add a player to the banlist',
      args: [
        { name: 'player', type: 'player', required: true },
        { name: 'reason', type: 'string', required: false },
      ],
    },
    {
      name: 'whitelist',
      desc: 'Manage the server whitelist',
      args: [
        { name: 'action', type: 'enum', values: ['add', 'remove', 'list', 'on', 'off', 'reload'], required: true },
        { name: 'player', type: 'player', required: false },
      ],
    },
    { name: 'say', desc: 'Broadcast a message to all players', args: [{ name: 'message', type: 'string', required: true }] },
    { name: 'save-all', desc: 'Flush all chunks and player data to disk', args: [{ name: 'mode', type: 'enum', values: ['flush'], required: false }] },
    { name: 'stop', desc: 'Gracefully stop the Minecraft server', args: [] },
    { name: 'seed', desc: 'Display the world seed', args: [] },
    { name: 'list', desc: 'List all currently online players', args: [{ name: 'uuids', type: 'enum', values: ['uuids'], required: false }] },
    { name: 'help', desc: 'Show available server commands', args: [{ name: 'command', type: 'string', required: false }] },
  ];

  const LAST_SERVER_STORAGE_KEY = 'mccontrol_active_server_key';

  /* =========================================================================
     2. CENTRAL APPLICATION STATE (100% REAL BACKEND DATA)
     ========================================================================= */
  const state = {
    auth: { authenticated: true, username: null },
    nodes: [],
    servers: [],
    transfers: [],
    metricsHistory: {}, // serverKey -> { labels: [], cpu: [], ram: [], tps: [], players: [] }
    activeServerKey: null,
    activeTab: 'console', // console | performance | files | startup | mods | info

    // Console & WebSocket
    consoleSocket: null,
    consoleConnectedKey: null,
    consoleState: 'disconnected', // disconnected | connecting | connected
    consoleLogs: {}, // serverKey -> [{ time, level, msg }]
    consoleAutoScroll: true,
    consoleFilter: '',
    consoleLevelFilter: 'ALL',
    cmdHistory: [],
    cmdHistoryIdx: -1,

    // Autocomplete
    acOpen: false,
    acSelectedIdx: 0,
    acSuggestions: [],
    acMode: 'command',
    acActiveCmd: null,
    acArgIdx: 0,

    // Performance
    perfTimeframe: '5m',
    perfPaused: false,
    charts: {},

    // Startup draft (keyed by serverKey while editing)
    startupDrafts: {},
    updaterState: {}, // serverKey -> { loader, versions, loadingVersions, selectedVersion, customVersion, updating }

    // Palette
    paletteOpen: false,
    paletteIdx: 0,
    paletteItems: [],

    // Polling
    pollInFlight: false,
    fastTransferTimer: null,
  };

  window.state = state;

  /* =========================================================================
     3. SHARED HELPERS & UTILITIES
     ========================================================================= */
  function serverKey(srv) {
    return `${srv.node_id}::${srv.server_id}`;
  }

  function findServerByKey(key) {
    if (!key) return null;
    return state.servers.find((s) => serverKey(s) === key) || null;
  }

  function getActiveServer() {
    return findServerByKey(state.activeServerKey);
  }

  function getRamBounds(srv) {
    const node = state.nodes.find((n) => n.id === srv.node_id);
    const ramMin = srv.ram_min_mb && srv.ram_min_mb > 0 ? Number(srv.ram_min_mb) : null;
    const hasJvmMax = Boolean(srv.ram_max_mb && srv.ram_max_mb > 0);
    const ramMax = hasJvmMax
      ? Number(srv.ram_max_mb)
      : (node && node.ram_total_mb ? Number(node.ram_total_mb) : 4096);
    const effectiveMax = Math.max(ramMax, Number(srv.ram_mb || 0), 256);
    return { ramMin, ramMax, effectiveMax, hasJvmMax };
  }

  function findNodeById(nodeId) {
    return state.nodes.find((n) => n.id === nodeId) || null;
  }

  function serverShortCode(name) {
    const words = String(name || 'SV').trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) {
      return (words[0][0] + words[1][0]).toUpperCase();
    }
    return String(name || 'SV').slice(0, 2).toUpperCase();
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }

  function formatUptime(sec) {
    const s = Number(sec || 0);
    if (!s || s <= 0) return 'Offline';
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${s % 60}s`;
  }

  function nowTime() {
    return new Date().toTimeString().slice(0, 8);
  }

  function highlightMatchGreen(text, query) {
    if (!query) return escapeHtml(text);
    const lowerText = text.toLowerCase();
    const lowerQuery = query.toLowerCase();
    if (lowerText.startsWith(lowerQuery)) {
      return `<span class="text-emerald-400 font-bold">${escapeHtml(text.slice(0, query.length))}</span>${escapeHtml(text.slice(query.length))}`;
    }
    let out = '';
    let qi = 0;
    for (let i = 0; i < text.length; i++) {
      if (qi < lowerQuery.length && lowerText[i] === lowerQuery[qi]) {
        out += `<span class="text-emerald-400 font-bold">${escapeHtml(text[i])}</span>`;
        qi++;
      } else {
        out += escapeHtml(text[i]);
      }
    }
    return out;
  }

  function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const colors = {
      success: 'border-emerald-500/40 bg-panel text-emerald-400',
      error: 'border-rose-500/40 bg-panel text-rose-400',
      warn: 'border-amber-500/40 bg-panel text-amber-400',
      info: 'border-sky-500/40 bg-panel text-sky-400',
    };
    const icons = { success: 'check-circle-2', error: 'alert-circle', warn: 'alert-triangle', info: 'info' };
    const el = document.createElement('div');
    el.className = `pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg border shadow-xl text-xs sm:text-sm font-medium transition-all duration-200 ${colors[type] || colors.info}`;
    el.innerHTML = `<i data-lucide="${icons[type] || 'info'}" class="w-4 h-4 shrink-0"></i><span class="text-slate-200">${escapeHtml(message)}</span>`;
    container.appendChild(el);
    lucide.createIcons({ nodes: [el] });
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 220);
    }, 3200);
  }

  function statusBadgeHtml(status) {
    const s = String(status || 'offline').toLowerCase();
    const map = {
      running: { dot: 'bg-emerald-400', text: 'text-emerald-400', bg: 'bg-emerald-500/10 border-emerald-500/30', label: 'running' },
      starting: { dot: 'bg-amber-400 animate-pulse-fast', text: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/30', label: 'starting' },
      stopping: { dot: 'bg-amber-400 animate-pulse-fast', text: 'text-amber-400', bg: 'bg-amber-500/10 border-amber-500/30', label: 'stopping' },
      offline: { dot: 'bg-rose-400', text: 'text-rose-400', bg: 'bg-rose-500/10 border-rose-500/30', label: 'offline' },
    };
    const cfg = map[s] || map.offline;
    return `<span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-medium border ${cfg.bg} ${cfg.text}">
      <span class="w-1.5 h-1.5 rounded-full ${cfg.dot}"></span>${cfg.label}
    </span>`;
  }

  function nodeBadgeHtml(role, nodeName) {
    const isHost = String(role || 'node').toLowerCase() === 'host';
    const cls = isHost
      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
      : 'bg-sky-500/15 border-sky-500/40 text-sky-300';
    const label = isHost ? 'HOST' : 'NODE';
    return `<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-mono ${cls}">
      <span class="font-bold">${label}</span>
      ${nodeName ? `<span class="text-slate-200">${escapeHtml(nodeName)}</span>` : ''}
    </span>`;
  }

  function openModal(html, size = 'lg') {
    const box = document.getElementById('modal-box');
    const overlay = document.getElementById('modal-overlay');
    if (!box || !overlay) return;
    box.classList.remove('max-w-lg', 'max-w-2xl', 'max-w-3xl');
    box.classList.add(size === '3xl' ? 'max-w-3xl' : size === '2xl' ? 'max-w-2xl' : 'max-w-lg');
    box.innerHTML = html;
    overlay.classList.remove('hidden');
    lucide.createIcons({ nodes: [box] });
  }

  function closeModal() {
    const overlay = document.getElementById('modal-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  /* =========================================================================
     4. LIVE FLEET POLLING & TELEMETRY HISTORY
     ========================================================================= */
  function recordTelemetrySample(servers) {
    const label = nowTime();
    (servers || []).forEach((srv) => {
      const k = serverKey(srv);
      if (!state.metricsHistory[k]) {
        state.metricsHistory[k] = { labels: [], cpu: [], ram: [], tps: [], players: [] };
      }
      const hist = state.metricsHistory[k];
      if (!Array.isArray(hist.tps)) hist.tps = [];
      if (!Array.isArray(hist.players)) hist.players = [];

      const cpuVal = Math.min(100, Math.max(0, Number(srv.cpu_percent || 0)));
      const ramVal = Math.max(0, Number(srv.ram_mb || 0));
      const tpsVal = srv.status === 'running' ? Math.min(20, Math.max(0, Number(srv.tps ?? 20))) : 0;
      const playersVal = srv.status === 'running' ? Math.max(0, Number(srv.players_online || 0)) : 0;

      hist.labels.push(label);
      hist.cpu.push(Number(cpuVal.toFixed(1)));
      hist.ram.push(ramVal);
      hist.tps.push(Number(tpsVal.toFixed(1)));
      hist.players.push(playersVal);

      if (hist.labels.length > 60) hist.labels.shift();
      if (hist.cpu.length > 60) hist.cpu.shift();
      if (hist.ram.length > 60) hist.ram.shift();
      if (hist.tps.length > 60) hist.tps.shift();
      if (hist.players.length > 60) hist.players.shift();
    });
  }

  async function refreshFleet({ silent = false } = {}) {
    if (state.pollInFlight) return;
    state.pollInFlight = true;

    try {
      const [nodesRes, serversRes, transfersRes] = await Promise.allSettled([
        window.BackendAPI.getNodes(),
        window.BackendAPI.getServers(),
        window.BackendAPI.getTransfers(),
      ]);

      if (nodesRes.status === 'fulfilled' && Array.isArray(nodesRes.value)) {
        state.nodes = nodesRes.value;
      }
      if (serversRes.status === 'fulfilled' && Array.isArray(serversRes.value)) {
        state.servers = serversRes.value;
        recordTelemetrySample(state.servers);
      }
      if (transfersRes.status === 'fulfilled' && Array.isArray(transfersRes.value)) {
        state.transfers = transfersRes.value;
      }

      if (state.activeServerKey && !findServerByKey(state.activeServerKey)) {
        disconnectServerConsole();
        state.activeServerKey = null;
        sessionStorage.removeItem(LAST_SERVER_STORAGE_KEY);
      }

      if (silent) {
        updateLiveInPlace();
      } else {
        refreshUI();
      }

      const hasActiveTransfer = state.transfers.some((t) => {
        const st = String(t.state || '').toLowerCase();
        return st === 'queued' || st === 'running';
      });
      if (hasActiveTransfer) {
        startFastTransferPolling();
      } else {
        stopFastTransferPolling();
      }
    } catch (err) {
      if (!silent) {
        showToast(err.message || 'Failed to load fleet telemetry', 'error');
      }
    } finally {
      state.pollInFlight = false;
    }
  }

  function startFastTransferPolling() {
    if (state.fastTransferTimer) return;
    state.fastTransferTimer = setInterval(async () => {
      try {
        const list = await window.BackendAPI.getTransfers();
        if (Array.isArray(list)) {
          state.transfers = list;
          const active = list.some((t) => t.state === 'queued' || t.state === 'running');
          if (state.activeServerKey === null) {
            const trWrap = document.getElementById('overview-transfers-wrap');
            if (trWrap) {
              trWrap.innerHTML = window.renderTransfersSection(state.transfers);
              lucide.createIcons({ nodes: [trWrap] });
            }
          }
          if (!active) {
            stopFastTransferPolling();
            refreshFleet({ silent: true });
          }
        }
      } catch (_) {
        // Ignore transient poll errors
      }
    }, 1500);
  }

  function stopFastTransferPolling() {
    if (state.fastTransferTimer) {
      clearInterval(state.fastTransferTimer);
      state.fastTransferTimer = null;
    }
  }

  function updateLiveInPlace() {
    renderServerRail();
    renderHeader();

    if (state.activeServerKey === null) {
      renderOverview();
      return;
    }

    const srv = getActiveServer();
    if (!srv) return;

    if (state.activeTab === 'console') {
      const bounds = getRamBounds(srv);
      const isRunning = srv.status === 'running';
      const maxPlayers = Math.max(1, Number(srv.max_players || 20));
      const cpuEl = document.getElementById('metric-cpu');
      const ramEl = document.getElementById('metric-ram');
      const tpsEl = document.getElementById('metric-tps');
      const playersEl = document.getElementById('metric-players');
      const pidEl = document.getElementById('metric-pid');
      const upEl = document.getElementById('metric-uptime');
      if (cpuEl) cpuEl.textContent = `${Number(srv.cpu_percent || 0).toFixed(1)}%`;
      if (ramEl) ramEl.textContent = `${Number(srv.ram_mb || 0)} / ${bounds.ramMax} MB`;
      if (tpsEl) {
        tpsEl.textContent = isRunning ? `${Number(srv.tps ?? 20).toFixed(1)} TPS` : 'Offline';
        tpsEl.className = `font-mono text-sm font-semibold ${isRunning ? 'text-emerald-400' : 'text-slate-500'}`;
      }
      if (playersEl) playersEl.textContent = `${Number(srv.players_online || 0)} / ${maxPlayers}`;
      if (pidEl) pidEl.textContent = srv.pid ? `PID ${srv.pid}` : 'Stopped';
      if (upEl) upEl.textContent = formatUptime(srv.uptime_secs);
    } else if (state.activeTab === 'performance') {
      updatePerformanceChartsLive(srv);
    } else if (state.activeTab === 'info') {
      renderInfoView();
    }
  }

  /* =========================================================================
     5. REAL WEBSOCKET CONSOLE MANAGER
     ========================================================================= */
  function parseConsoleLine(rawLine) {
    const str = String(rawLine ?? '');
    let level = 'INFO';
    if (/\[stderr\]|ERROR|Exception|FATAL/i.test(str)) {
      level = 'ERROR';
    } else if (/WARN/i.test(str)) {
      level = 'WARN';
    } else if (/\[CHAT\]|</i.test(str) && /<[^>]+>/.test(str)) {
      level = 'CHAT';
    }

    const timeMatch = str.match(/^\[(\d{2}:\d{2}:\d{2})/);
    const time = timeMatch ? timeMatch[1] : nowTime();
    return { time, level, msg: str };
  }

  function appendConsoleEntry(sKey, entry) {
    if (!state.consoleLogs[sKey]) state.consoleLogs[sKey] = [];
    const logs = state.consoleLogs[sKey];
    logs.push(entry);
    if (logs.length > 1000) {
      logs.splice(0, logs.length - 1000);
    }
    if (state.activeServerKey === sKey && state.activeTab === 'console') {
      renderConsoleLogs();
    }
  }

  function disconnectServerConsole() {
    if (state.consoleSocket) {
      try {
        state.consoleSocket.onclose = null;
        state.consoleSocket.close();
      } catch (_) {}
      state.consoleSocket = null;
    }
    state.consoleConnectedKey = null;
    state.consoleState = 'disconnected';
  }

  function connectServerConsole(srv) {
    if (!srv) return;
    const sKey = serverKey(srv);
    if (state.consoleConnectedKey === sKey && state.consoleSocket && state.consoleSocket.readyState <= 1) {
      return;
    }

    disconnectServerConsole();
    state.consoleConnectedKey = sKey;
    state.consoleState = 'connecting';
    state.consoleLogs[sKey] = [];

    const ws = window.BackendAPI.openConsoleWS(
      srv.node_id,
      srv.server_id,
      (payload) => {
        if (state.consoleConnectedKey !== sKey) return;
        if (payload.type === 'log') {
          appendConsoleEntry(sKey, parseConsoleLine(payload.line));
        } else if (payload.type === 'status') {
          const target = findServerByKey(sKey);
          if (target) {
            target.status = payload.status;
            renderServerRail();
            renderHeader();
          }
          appendConsoleEntry(sKey, {
            time: nowTime(),
            level: 'INFO',
            msg: `[status] Server state changed to: ${payload.status}`,
          });
        } else if (payload.type === 'error') {
          appendConsoleEntry(sKey, {
            time: nowTime(),
            level: 'ERROR',
            msg: `[console] ${payload.message || 'Unknown error'}`,
          });
        }
      },
      () => {
        if (state.consoleConnectedKey === sKey) {
          state.consoleState = 'disconnected';
          updateConsoleStatusIndicator();
        }
      },
      () => {
        if (state.consoleConnectedKey === sKey) {
          state.consoleState = 'connected';
          updateConsoleStatusIndicator();
        }
      }
    );

    state.consoleSocket = ws;
    updateConsoleStatusIndicator();
  }

  function updateConsoleStatusIndicator() {
    const el = document.getElementById('console-ws-badge');
    if (!el) return;
    if (state.consoleState === 'connected') {
      el.className = 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-[11px] font-mono text-emerald-300';
      el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>WS Connected`;
    } else if (state.consoleState === 'connecting') {
      el.className = 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono text-amber-300';
      el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse-fast"></span>Connecting...`;
    } else {
      el.className = 'inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-rose-500/10 border border-rose-500/30 text-[11px] font-mono text-rose-300';
      el.innerHTML = `<span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span>Disconnected`;
    }
  }

  function sendConsoleCommand(cmd) {
    const srv = getActiveServer();
    if (!srv) return;
    const trimmed = String(cmd || '').trim();
    if (!trimmed) return;
    const clean = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;

    if (!state.consoleSocket || state.consoleSocket.readyState !== WebSocket.OPEN) {
      showToast('Console WebSocket is not connected', 'error');
      return;
    }

    state.consoleSocket.send(JSON.stringify({ type: 'command', command: clean }));
  }

  /* =========================================================================
     6. AUTH ACTIONS & POWER ACTIONS
     ========================================================================= */
  async function handleLogout() {
    try {
      await window.BackendAPI.logout();
    } catch (_) {}
    window.location.href = '/login.html';
  }

  async function handleRegisterPasskey() {
    try {
      const res = await window.BackendAPI.registerPasskey();
      showToast(`Registered ${res.name || 'Passkey'}`, 'success');
    } catch (err) {
      showToast(err.message || 'Passkey registration failed', 'error');
    }
  }

  async function triggerPowerAction(nodeId, serverId, action) {
    try {
      const res = await window.BackendAPI.powerAction(nodeId, serverId, action);
      showToast(`Power action "${action}" sent (${res.status || 'ok'})`, 'success');
      await refreshFleet({ silent: true });
    } catch (err) {
      showToast(err.message || `Failed to ${action} server`, 'error');
    }
  }

  function confirmKillServer(nodeId, serverId) {
    openModal(`
      <div class="p-5 space-y-4">
        <h3 class="text-sm font-semibold text-rose-400 flex items-center gap-2">
          <i data-lucide="skull" class="w-4 h-4"></i>Force Kill Server?
        </h3>
        <p class="text-xs text-slate-400">Terminates the process immediately without saving chunks.</p>
        <div class="flex justify-end gap-2">
          <button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded-lg bg-elevated text-xs text-slate-300">Cancel</button>
          <button type="button" onclick="closeModal(); triggerPowerAction('${escapeHtml(nodeId)}', '${escapeHtml(serverId)}', 'kill')" class="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs text-white font-medium">Force Kill</button>
        </div>
      </div>
    `);
  }

  /* =========================================================================
     7. SHELL NAVIGATION, SERVER RAIL, HEADER & SUBNAV
     ========================================================================= */
  function selectOverview() {
    disconnectServerConsole();
    destroyCharts();
    state.activeServerKey = null;
    sessionStorage.removeItem(LAST_SERVER_STORAGE_KEY);
    refreshUI();
  }

  function selectServer(key, tab = null) {
    const srv = findServerByKey(key);
    if (!srv) {
      selectOverview();
      return;
    }
    const changed = state.activeServerKey !== key;
    state.activeServerKey = key;
    sessionStorage.setItem(LAST_SERVER_STORAGE_KEY, key);
    if (tab) state.activeTab = tab;
    if (changed) {
      destroyCharts();
      connectServerConsole(srv);
    } else if (!state.consoleSocket || state.consoleSocket.readyState > 1) {
      connectServerConsole(srv);
    }
    refreshUI();
  }

  function selectTab(tab) {
    if (state.activeTab === tab) return;
    destroyCharts();
    state.activeTab = tab;
    refreshUI();
  }

  function renderServerRail() {
    const ov = document.getElementById('btn-overview');
    if (ov) {
      ov.className = state.activeServerKey === null
        ? 'group relative w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-150 bg-emerald-500/15 border border-emerald-500/50 text-emerald-400 shadow-sm'
        : 'group relative w-11 h-11 rounded-xl flex items-center justify-center transition-all duration-150 border border-transparent hover:bg-elevated text-slate-400 hover:text-white';
    }

    const container = document.getElementById('rail-servers');
    if (!container) return;

    container.innerHTML = state.servers.map((srv) => {
      const k = serverKey(srv);
      const isActive = state.activeServerKey === k;
      const st = String(srv.status || 'offline').toLowerCase();
      const dot = st === 'running' ? 'bg-emerald-400' : st === 'offline' ? 'bg-rose-500' : 'bg-amber-400 animate-pulse-fast';
      const isHost = String(srv.node_role || 'node').toLowerCase() === 'host';
      const node = findNodeById(srv.node_id);
      const nodeAddr = node ? node.url : srv.node_id;

      return `
        <button
          onclick="selectServer('${escapeHtml(k)}')"
          title="${escapeHtml(srv.name)} — ${escapeHtml(srv.node_name)} (${escapeHtml(nodeAddr)})"
          class="relative w-11 h-11 rounded-xl flex items-center justify-center font-mono text-xs font-semibold transition-all duration-150 border shrink-0 ${
            isActive
              ? 'bg-elevated border-emerald-500/60 text-white shadow-md ring-1 ring-emerald-500/20'
              : 'bg-panel border-borderline text-slate-400 hover:text-white hover:border-slate-500'
          }"
        >
          ${isActive ? '<span class="absolute -left-2.5 top-2.5 bottom-2.5 w-1 rounded-r-full bg-emerald-400"></span>' : ''}
          <span>${escapeHtml(serverShortCode(srv.name))}</span>
          <span class="absolute -top-1 -left-1 w-4 h-4 rounded-md border border-[#0a0d12] text-[9px] font-bold flex items-center justify-center ${isHost ? 'bg-emerald-600 text-white' : 'bg-sky-600 text-white'}">${isHost ? 'H' : 'N'}</span>
          <span class="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#0a0d12] ${dot}"></span>
        </button>
      `;
    }).join('');
  }

  function renderHeader() {
    const header = document.getElementById('top-header');
    if (!header) return;

    if (state.activeServerKey === null) {
      header.innerHTML = `
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
            <i data-lucide="boxes" class="w-4 h-4"></i>
          </div>
          <div class="min-w-0">
            <h1 class="text-sm font-semibold text-white leading-tight truncate">MCControl Mesh Overview</h1>
            <p class="text-xs text-slate-400 truncate">${state.auth.username ? `Signed in as ${escapeHtml(state.auth.username)}` : 'Multi-Node Game Server Controller'}</p>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <button onclick="openCommandPalette()" class="hidden md:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-canvas border border-borderline text-xs text-slate-400 hover:text-white">
            <i data-lucide="search" class="w-3.5 h-3.5"></i>
            <span>Quick Jump</span>
            <kbd class="px-1 py-0.5 text-[10px] font-mono bg-elevated rounded">Ctrl+K</kbd>
          </button>
          <button onclick="openAddNodeModal()" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-slate-200 text-xs font-medium transition-colors">
            <i data-lucide="network" class="w-3.5 h-3.5 text-sky-400"></i>
            <span class="hidden sm:inline">Add Node</span>
          </button>
          <button onclick="openTransferModal()" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-slate-200 text-xs font-medium transition-colors">
            <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-amber-400"></i>
            <span class="hidden sm:inline">Transfer</span>
          </button>
          <button onclick="openNewServerModal()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors">
            <i data-lucide="plus" class="w-3.5 h-3.5"></i>
            <span>New Server</span>
          </button>
          <button onclick="handleRegisterPasskey()" title="Register WebAuthn Passkey" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-panel hover:bg-elevated border border-borderline text-slate-300 text-xs font-medium transition-colors">
            <i data-lucide="fingerprint" class="w-3.5 h-3.5 text-emerald-400"></i>
            <span class="hidden lg:inline">Register Passkey</span>
          </button>
          <button onclick="handleLogout()" title="Logout" class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-panel hover:bg-rose-500/15 border border-borderline hover:border-rose-500/40 text-slate-300 hover:text-rose-300 text-xs font-medium transition-colors">
            <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
            <span class="hidden lg:inline">Logout</span>
          </button>
        </div>
      `;
      lucide.createIcons({ nodes: [header] });
      return;
    }

    const srv = getActiveServer();
    if (!srv) return;
    const sKey = serverKey(srv);
    const st = String(srv.status || 'offline').toLowerCase();
    const isRunningOrStarting = st === 'running' || st === 'starting';
    const isOfflineOrStopping = st === 'offline' || st === 'stopping';
    const loaderText = [srv.loader, srv.version].filter(Boolean).join(' ') || 'Custom';
    const ramBounds = getRamBounds(srv);
    const isRunning = st === 'running';
    const tpsText = isRunning ? `${Number(srv.tps ?? 20).toFixed(1)} TPS` : 'Offline';
    const playersText = `${Number(srv.players_online || 0)}/${Math.max(1, Number(srv.max_players || 20))}`;

    header.innerHTML = `
      <div class="flex items-center gap-2 min-w-0">
        <h1 class="text-sm sm:text-base font-semibold text-white truncate">${escapeHtml(srv.name)}</h1>
        ${statusBadgeHtml(srv.status)}
        <span class="hidden sm:inline-flex">${nodeBadgeHtml(srv.node_role, srv.node_name)}</span>
        <span class="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-elevated border border-borderline text-[11px] font-mono text-slate-300">
          <i data-lucide="cpu" class="w-3 h-3 text-sky-400"></i>
          ${escapeHtml(loaderText)}${srv.port ? ` :${srv.port}` : ''}
        </span>
        <div class="hidden xl:inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-canvas border border-borderline text-[11px] font-mono">
          <span class="text-amber-400" title="CPU Usage">${Number(srv.cpu_percent || 0).toFixed(1)}%</span>
          <span class="text-slate-600">|</span>
          <span class="text-sky-400" title="Memory Usage">${Number(srv.ram_mb || 0)}/${ramBounds.ramMax} MB</span>
          <span class="text-slate-600">|</span>
          <span class="${isRunning ? 'text-emerald-400' : 'text-slate-500'}" title="Server TPS">${tpsText}</span>
          <span class="text-slate-600">|</span>
          <span class="text-violet-400 inline-flex items-center gap-1" title="Players Online"><i data-lucide="users" class="w-3 h-3"></i>${playersText}</span>
        </div>
      </div>

      <div class="flex items-center gap-1.5 shrink-0">
        <button onclick="triggerPowerAction('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}', 'start')" ${isRunningOrStarting ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${isRunningOrStarting ? 'bg-elevated/40 border-borderline text-slate-500 cursor-not-allowed' : 'bg-emerald-600/20 hover:bg-emerald-600/30 border-emerald-500/40 text-emerald-300'}" title="Start">
          <i data-lucide="play" class="w-3.5 h-3.5"></i><span class="hidden sm:inline">Start</span>
        </button>
        <button onclick="triggerPowerAction('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}', 'restart')" ${st === 'starting' || st === 'stopping' ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-300 transition-colors disabled:opacity-40" title="Restart">
          <i data-lucide="rotate-cw" class="w-3.5 h-3.5"></i><span class="hidden sm:inline">Restart</span>
        </button>
        <button onclick="triggerPowerAction('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}', 'stop')" ${isOfflineOrStopping ? 'disabled' : ''} class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${isOfflineOrStopping ? 'bg-elevated/40 border-borderline text-slate-500 cursor-not-allowed' : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/40 text-rose-300'}" title="Stop">
          <i data-lucide="square" class="w-3.5 h-3.5"></i><span class="hidden sm:inline">Stop</span>
        </button>
        <button onclick="confirmKillServer('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}')" ${st === 'offline' ? 'disabled' : ''} class="inline-flex items-center justify-center p-1.5 rounded-lg text-xs border border-borderline bg-elevated hover:bg-rose-600/30 hover:border-rose-500/50 text-slate-400 hover:text-rose-300 transition-colors disabled:opacity-40" title="Force Kill (SIGKILL)">
          <i data-lucide="skull" class="w-3.5 h-3.5"></i>
        </button>
        <button onclick="openTransferModal('${escapeHtml(sKey)}')" class="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-borderline bg-elevated hover:bg-slate-700 text-sky-300 transition-colors" title="Transfer Server">
          <i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i><span class="hidden lg:inline">Transfer</span>
        </button>
        <button onclick="handleLogout()" title="Logout" class="inline-flex items-center justify-center p-1.5 rounded-lg text-xs border border-borderline bg-panel hover:bg-rose-500/15 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition-colors">
          <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
        </button>
      </div>
    `;
    lucide.createIcons({ nodes: [header] });
  }

  function renderSubnav() {
    const nav = document.getElementById('server-subnav');
    if (!nav) return;

    if (state.activeServerKey === null) {
      nav.classList.add('hidden');
      nav.classList.remove('flex');
      return;
    }

    const srv = getActiveServer();
    if (!srv) return;

    nav.classList.remove('hidden');
    nav.classList.add('flex');

    const loader = String(srv.loader || '').toLowerCase();
    const extLabel = loader === 'horizon' ? 'Modules' : (loader === 'paper' || loader === 'purpur') ? 'Plugins' : 'Mods / Plugins';
    const tabs = [
      { id: 'console', label: 'Console', icon: 'terminal' },
      { id: 'performance', label: 'Performance', icon: 'activity' },
      { id: 'files', label: 'Files', icon: 'folder-code' },
      { id: 'startup', label: 'Startup & Config', icon: 'sliders' },
      { id: 'mods', label: extLabel, icon: 'puzzle' },
      { id: 'info', label: 'Players / Info', icon: 'info' },
    ];

    nav.innerHTML = tabs.map((t) => {
      const active = state.activeTab === t.id;
      return `
        <button
          onclick="selectTab('${t.id}')"
          class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
            active
              ? 'bg-elevated text-white border border-borderline shadow-xs'
              : 'text-slate-400 hover:text-slate-200 hover:bg-elevated/50 border border-transparent'
          }"
        >
          <i data-lucide="${t.icon}" class="w-3.5 h-3.5 ${active ? 'text-emerald-400' : 'text-slate-400'}"></i>
          <span>${t.label}</span>
        </button>
      `;
    }).join('');
    lucide.createIcons({ nodes: [nav] });
  }

  /* =========================================================================
     8. FLEET OVERVIEW
     ========================================================================= */
  function renderOverview() {
    const main = document.getElementById('main-content');
    if (!main) return;

    const nodes = state.nodes;
    const servers = state.servers;
    const onlineNodes = nodes.filter((n) => n.online);
    const runningServers = servers.filter((s) => String(s.status || '').toLowerCase() === 'running').length;
    const totalFreeDiskGb = onlineNodes.reduce((acc, n) => acc + Number(n.disk_free_gb || 0), 0);

    main.innerHTML = `
      <div class="h-full overflow-y-auto p-4 sm:p-6 space-y-6 max-w-7xl mx-auto">
        <!-- Top KPI Strip -->
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
            <div>
              <p class="text-xs text-slate-400">Nodes Online</p>
              <p class="text-2xl font-mono font-semibold text-white mt-1">${onlineNodes.length} <span class="text-sm text-slate-500">/ ${nodes.length}</span></p>
            </div>
            <div class="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400"><i data-lucide="network" class="w-5 h-5"></i></div>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
            <div>
              <p class="text-xs text-slate-400">Total Servers</p>
              <p class="text-2xl font-mono font-semibold text-white mt-1">${servers.length}</p>
            </div>
            <div class="w-10 h-10 rounded-lg bg-sky-500/10 border border-sky-500/30 flex items-center justify-center text-sky-400"><i data-lucide="server" class="w-5 h-5"></i></div>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
            <div>
              <p class="text-xs text-slate-400">Online Servers</p>
              <p class="text-2xl font-mono font-semibold text-white mt-1">${runningServers} <span class="text-sm text-slate-500">/ ${servers.length}</span></p>
            </div>
            <div class="w-10 h-10 rounded-lg bg-violet-500/10 border border-violet-500/30 flex items-center justify-center text-violet-400"><i data-lucide="activity" class="w-5 h-5"></i></div>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between">
            <div>
              <p class="text-xs text-slate-400">Total Free Storage</p>
              <p class="text-2xl font-mono font-semibold text-white mt-1">${totalFreeDiskGb.toFixed(1)} <span class="text-sm text-slate-500">GB</span></p>
            </div>
            <div class="w-10 h-10 rounded-lg bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400"><i data-lucide="hard-drive" class="w-5 h-5"></i></div>
          </div>
        </div>

        <!-- Server Mesh (Hosts & Nodes) -->
        ${window.renderNodeMeshSection(nodes, servers)}

        <!-- Live Server Cards -->
        <section class="space-y-3">
          <div class="flex items-center justify-between">
            <div>
              <h2 class="text-sm font-semibold text-white flex items-center gap-2">
                <i data-lucide="server" class="w-4 h-4 text-emerald-400"></i>
                Managed Game Servers
              </h2>
              <p class="text-xs text-slate-400">Live instances aggregated from all online mesh nodes.</p>
            </div>
            <button onclick="openNewServerModal()" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i>Create / Import Server
            </button>
          </div>

          ${servers.length ? `
            <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              ${servers.map((srv) => {
                const k = serverKey(srv);
                const st = String(srv.status || 'offline').toLowerCase();
                const loaderLabel = [srv.loader, srv.version].filter(Boolean).join(' ') || 'Custom';
                return `
                  <div class="bg-panel border border-borderline hover:border-slate-600 rounded-xl p-4 flex flex-col justify-between gap-3.5 transition-all">
                    <div class="space-y-2">
                      <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                          <h3 class="text-base font-semibold text-white truncate">${escapeHtml(srv.name)}</h3>
                          <p class="text-[11px] font-mono text-slate-400 mt-0.5 truncate">${escapeHtml(loaderLabel)}${srv.port ? ` • :${srv.port}` : ''} • ${escapeHtml(srv.server_id)}</p>
                        </div>
                        ${statusBadgeHtml(srv.status)}
                      </div>
                      <div class="flex items-center gap-2 flex-wrap">
                        ${nodeBadgeHtml(srv.node_role, srv.node_name)}
                        <span class="px-2 py-0.5 rounded bg-canvas border border-borderline text-[11px] font-mono text-slate-300">${srv.pid ? `PID ${srv.pid}` : 'No PID'}</span>
                      </div>
                    </div>

                    <div class="grid grid-cols-3 gap-2 bg-canvas border border-borderline rounded-lg p-2.5 text-xs font-mono">
                      <div>
                        <span class="block text-[10px] text-slate-500">CPU</span>
                        <span class="text-amber-400">${Number(srv.cpu_percent || 0).toFixed(1)}%</span>
                      </div>
                      <div>
                        <span class="block text-[10px] text-slate-500">RAM</span>
                        <span class="text-sky-400">${Number(srv.ram_mb || 0)} MB</span>
                      </div>
                      <div>
                        <span class="block text-[10px] text-slate-500">Uptime</span>
                        <span class="text-slate-200">${formatUptime(srv.uptime_secs)}</span>
                      </div>
                    </div>

                    <p class="text-[11px] font-mono text-slate-500 truncate" title="${escapeHtml(srv.working_dir || '')}">
                      Dir: ${escapeHtml(srv.working_dir || '--')}
                    </p>

                    <div class="flex items-center justify-between gap-1.5 pt-2 border-t border-borderline flex-wrap">
                      ${st === 'offline'
                        ? `<button onclick="triggerPowerAction('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}', 'start')" class="px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="play" class="w-3 h-3"></i>Start</button>`
                        : `<button onclick="triggerPowerAction('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}', 'stop')" class="px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="square" class="w-3 h-3"></i>Stop</button>`
                      }
                      <div class="flex items-center gap-1.5">
                        <button onclick="selectServer('${escapeHtml(k)}', 'console')" class="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-slate-200 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="terminal" class="w-3 h-3 text-emerald-400"></i>Console</button>
                        <button onclick="selectServer('${escapeHtml(k)}', 'files')" class="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-slate-200 text-xs font-medium inline-flex items-center gap-1"><i data-lucide="folder-code" class="w-3 h-3 text-sky-400"></i>Files</button>
                        <button onclick="openTransferModal('${escapeHtml(k)}')" class="p-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-sky-400" title="Transfer Server"><i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i></button>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : `
            <div class="bg-panel border border-borderline rounded-xl p-8 text-center space-y-2">
              <p class="text-sm text-slate-300">No servers found on any online node.</p>
              <p class="text-xs text-slate-500">Create a server with an auto-installed loader or import an existing server .zip archive.</p>
            </div>
          `}
        </section>

        <!-- Cross-Node Transfers -->
        <div id="overview-transfers-wrap">
          ${window.renderTransfersSection(state.transfers)}
        </div>
      </div>
    `;
    lucide.createIcons({ nodes: [main] });
  }

  /* =========================================================================
     9. VIEW: LIVE CONSOLE + SMART / AUTOCOMPLETE
     ========================================================================= */
  function renderConsoleView() {
    const main = document.getElementById('main-content');
    const srv = getActiveServer();
    if (!main || !srv) return;
    const bounds = getRamBounds(srv);
    const isRunning = srv.status === 'running';
    const maxPlayers = Math.max(1, Number(srv.max_players || 20));

    main.innerHTML = `
      <div class="h-full flex flex-col p-3 sm:p-4 gap-3 overflow-hidden">
        <!-- Real Telemetry Strip -->
        <div class="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5 shrink-0">
          <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
            <span class="text-xs text-slate-400">CPU</span>
            <span id="metric-cpu" class="font-mono text-sm font-semibold text-amber-400">${Number(srv.cpu_percent || 0).toFixed(1)}%</span>
          </div>
          <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
            <span class="text-xs text-slate-400">RAM</span>
            <span id="metric-ram" class="font-mono text-sm font-semibold text-sky-400">${Number(srv.ram_mb || 0)} / ${bounds.ramMax} MB</span>
          </div>
          <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
            <span class="text-xs text-slate-400">TPS</span>
            <span id="metric-tps" class="font-mono text-sm font-semibold ${isRunning ? 'text-emerald-400' : 'text-slate-500'}">${isRunning ? `${Number(srv.tps ?? 20).toFixed(1)} TPS` : 'Offline'}</span>
          </div>
          <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
            <span class="text-xs text-slate-400">Players</span>
            <span id="metric-players" class="font-mono text-sm font-semibold text-violet-400">${Number(srv.players_online || 0)} / ${maxPlayers}</span>
          </div>
          <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
            <span class="text-xs text-slate-400">Process</span>
            <span id="metric-pid" class="font-mono text-sm font-semibold text-emerald-400">${srv.pid ? `PID ${srv.pid}` : 'Stopped'}</span>
          </div>
          <div class="bg-panel border border-borderline rounded-lg px-3.5 py-2.5 flex items-center justify-between">
            <span class="text-xs text-slate-400">Uptime</span>
            <span id="metric-uptime" class="font-mono text-sm font-semibold text-slate-200">${formatUptime(srv.uptime_secs)}</span>
          </div>
        </div>

        <!-- Terminal Card -->
        <div class="flex-1 min-h-0 bg-panel border border-borderline rounded-xl flex flex-col overflow-hidden relative">
          <div class="px-3 py-2 border-b border-borderline bg-[#12171e] flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div class="flex items-center gap-2 text-xs font-mono text-slate-400 min-w-0">
              <i data-lucide="terminal" class="w-3.5 h-3.5 text-emerald-400 shrink-0"></i>
              <span class="truncate">${escapeHtml(srv.executable || 'server')}</span>
              <span id="console-ws-badge"></span>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <select onchange="state.consoleLevelFilter=this.value; renderConsoleLogs();" class="bg-canvas border border-borderline rounded-md px-2 py-1 text-xs text-slate-300 focus:outline-none">
                <option value="ALL" ${state.consoleLevelFilter === 'ALL' ? 'selected' : ''}>All Levels</option>
                <option value="INFO" ${state.consoleLevelFilter === 'INFO' ? 'selected' : ''}>INFO</option>
                <option value="WARN" ${state.consoleLevelFilter === 'WARN' ? 'selected' : ''}>WARN</option>
                <option value="ERROR" ${state.consoleLevelFilter === 'ERROR' ? 'selected' : ''}>ERROR</option>
                <option value="CHAT" ${state.consoleLevelFilter === 'CHAT' ? 'selected' : ''}>CHAT</option>
              </select>
              <div class="relative">
                <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"></i>
                <input
                  type="text"
                  value="${escapeHtml(state.consoleFilter)}"
                  oninput="state.consoleFilter = this.value; renderConsoleLogs();"
                  placeholder="Filter logs..."
                  class="bg-canvas border border-borderline rounded-md pl-8 pr-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/60 w-32 sm:w-44"
                />
              </div>
              <button onclick="state.consoleAutoScroll = !state.consoleAutoScroll; renderConsoleView();" class="px-2 py-1 rounded-md border text-xs inline-flex items-center gap-1 ${state.consoleAutoScroll ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300' : 'bg-canvas border-borderline text-slate-400'}">
                <i data-lucide="arrow-down-to-line" class="w-3 h-3"></i><span class="hidden sm:inline">Auto-scroll</span>
              </button>
              <button onclick="connectServerConsole(getActiveServer())" class="p-1.5 rounded-md bg-canvas hover:bg-elevated border border-borderline text-slate-400 hover:text-white" title="Reconnect Console WS">
                <i data-lucide="refresh-cw" class="w-3 h-3"></i>
              </button>
              <button onclick="clearConsoleLogs()" class="p-1.5 rounded-md bg-canvas hover:bg-elevated border border-borderline text-slate-400 hover:text-white" title="Clear Console">
                <i data-lucide="trash-2" class="w-3 h-3"></i>
              </button>
            </div>
          </div>

          <div id="console-output" class="flex-1 min-h-0 overflow-y-auto p-3.5 font-mono text-xs sm:text-[13px] leading-relaxed bg-[#0a0d12] space-y-1"></div>

          <div class="px-3 py-1.5 border-t border-borderline bg-[#12171e] flex items-center gap-1.5 overflow-x-auto shrink-0">
            <span class="text-[11px] text-slate-500 mr-1 shrink-0">Quick:</span>
            ${['tps', 'list', 'save-all', 'time set day', 'weather clear', 'seed'].map((cmd) => `
              <button onclick="sendConsoleCommand('${cmd}')" class="px-2 py-0.5 rounded bg-elevated hover:bg-slate-700 border border-borderline text-[11px] font-mono text-slate-300 whitespace-nowrap">/${cmd}</button>
            `).join('')}
          </div>

          <div id="console-autocomplete" class="hidden absolute left-2 right-2 bottom-[52px] z-30 bg-elevated border border-emerald-500/40 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-64"></div>

          <form onsubmit="handleConsoleSubmit(event)" class="p-2 border-t border-borderline bg-panel flex items-center gap-2 shrink-0 relative z-20">
            <span class="text-emerald-400 font-mono text-sm pl-1.5 select-none">&gt;</span>
            <input
              id="console-input"
              type="text"
              autocomplete="off"
              placeholder="Send command to server stdin (type / for smart command suggestions)..."
              oninput="updateConsoleAutocomplete()"
              onkeydown="handleConsoleKeydown(event)"
              class="flex-1 bg-transparent text-sm font-mono text-white placeholder-slate-500 focus:outline-none py-1"
            />
            <button type="submit" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5">
              <span>Send</span><i data-lucide="corner-down-left" class="w-3.5 h-3.5"></i>
            </button>
          </form>
        </div>
      </div>
    `;

    updateConsoleStatusIndicator();
    renderConsoleLogs();
    lucide.createIcons({ nodes: [main] });
  }

  function renderConsoleLogs() {
    const out = document.getElementById('console-output');
    const srv = getActiveServer();
    if (!out || !srv) return;
    const sKey = serverKey(srv);
    const logs = state.consoleLogs[sKey] || [];

    const q = state.consoleFilter.trim().toLowerCase();
    const lvl = state.consoleLevelFilter;
    const filtered = logs.filter((l) => {
      if (lvl !== 'ALL' && l.level !== lvl) return false;
      if (q && !l.msg.toLowerCase().includes(q) && !l.level.toLowerCase().includes(q)) return false;
      return true;
    });

    const levelColor = { INFO: 'text-sky-400', WARN: 'text-amber-400', ERROR: 'text-rose-400', CHAT: 'text-emerald-400' };
    out.innerHTML = filtered.length
      ? filtered.map((l) => `
          <div class="flex items-start gap-2 hover:bg-white/[0.02] px-1 rounded">
            <span class="text-slate-600 shrink-0">[${escapeHtml(l.time)}]</span>
            <span class="font-semibold shrink-0 ${levelColor[l.level] || 'text-slate-400'}">[${l.level}]</span>
            <span class="${l.level === 'ERROR' ? 'text-rose-300' : l.level === 'WARN' ? 'text-amber-200' : 'text-slate-200'} break-all">${escapeHtml(l.msg)}</span>
          </div>
        `).join('')
      : `<div class="text-slate-500 italic py-4 text-center">${logs.length ? 'No logs matching filter.' : 'Waiting for console output...'}</div>`;

    if (state.consoleAutoScroll) out.scrollTop = out.scrollHeight;
  }

  function updateConsoleAutocomplete() {
    const input = document.getElementById('console-input');
    const popup = document.getElementById('console-autocomplete');
    if (!input || !popup) return;

    const raw = input.value;
    if (!raw.trim() || !raw.startsWith('/')) {
      closeConsoleAutocomplete();
      return;
    }

    const stripped = raw.slice(1);
    const hasSpace = stripped.includes(' ');
    const tokens = stripped.split(' ');

    if (!hasSpace) {
      const query = tokens[0].toLowerCase();
      const matches = MC_COMMANDS.filter((c) => c.name.startsWith(query) || c.name.includes(query))
        .sort((a, b) => (a.name.startsWith(query) === b.name.startsWith(query) ? a.name.localeCompare(b.name) : a.name.startsWith(query) ? -1 : 1));
      if (!matches.length) {
        closeConsoleAutocomplete();
        return;
      }
      state.acOpen = true;
      state.acMode = 'command';
      state.acActiveCmd = null;
      state.acSuggestions = matches.map((m) => ({ value: m.name, desc: m.desc, cmdObj: m }));
      state.acSelectedIdx = Math.max(0, Math.min(state.acSelectedIdx, state.acSuggestions.length - 1));
      renderAutocompletePopup(query);
    } else {
      const cmdName = tokens[0].toLowerCase();
      const cmdObj = MC_COMMANDS.find((c) => c.name === cmdName);
      if (!cmdObj) {
        closeConsoleAutocomplete();
        return;
      }
      const argIdx = tokens.length - 2;
      const currentArgQuery = tokens[tokens.length - 1] || '';
      const argDef = cmdObj.args[argIdx] || null;
      let argCandidates = [];
      if (argDef) {
        if (argDef.type === 'player' || argDef.type === 'player|coords') {
          argCandidates.push({ value: '@a', desc: 'All players' }, { value: '@p', desc: 'Nearest player' }, { value: '@s', desc: 'Executor' });
          if (argDef.type === 'player|coords') {
            argCandidates.push({ value: '~ ~ ~', desc: 'Relative coordinates' }, { value: '0 64 0', desc: 'World origin' });
          }
        } else if (argDef.type === 'enum' && argDef.values) {
          argCandidates = argDef.values.map((v) => ({ value: v, desc: `${argDef.name} option` }));
        } else if (argDef.type === 'coords') {
          argCandidates = [{ value: '~ ~ ~', desc: 'Relative coordinates' }];
        }
      }
      const qLower = currentArgQuery.toLowerCase();
      const filteredArgs = argCandidates.filter((c) => c.value.toLowerCase().includes(qLower));

      state.acOpen = true;
      state.acMode = 'arg';
      state.acActiveCmd = cmdObj;
      state.acArgIdx = argIdx;
      state.acSuggestions = filteredArgs;
      state.acSelectedIdx = Math.max(0, Math.min(state.acSelectedIdx, Math.max(0, filteredArgs.length - 1)));
      renderAutocompletePopup(currentArgQuery);
    }
  }

  function renderAutocompletePopup(query) {
    const popup = document.getElementById('console-autocomplete');
    if (!popup || !state.acOpen) return;

    let headerHtml = '';
    if (state.acMode === 'command') {
      headerHtml = `
        <div class="px-3 py-1.5 bg-[#12171e] border-b border-borderline flex items-center justify-between text-[11px] font-mono text-slate-400">
          <span>Minecraft Commands (${state.acSuggestions.length})</span>
          <span><kbd class="px-1 bg-canvas rounded">Tab</kbd> to complete</span>
        </div>
      `;
    } else if (state.acActiveCmd) {
      const cmd = state.acActiveCmd;
      const sigParts = cmd.args.map((a, idx) => {
        const bracket = a.required ? `&lt;${a.name}: ${a.type}&gt;` : `[${a.name}: ${a.type}]`;
        const isCurrent = idx === state.acArgIdx;
        const isPast = idx < state.acArgIdx;
        return `<span class="px-1.5 py-0.5 rounded ${
          isCurrent
            ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 font-semibold'
            : isPast ? 'text-slate-500 line-through' : 'text-slate-300 bg-canvas/60'
        }">${bracket}</span>`;
      }).join(' ');
      headerHtml = `
        <div class="px-3 py-2 bg-[#12171e] border-b border-borderline space-y-1">
          <div class="flex items-center flex-wrap gap-1.5 font-mono text-xs">
            <span class="text-emerald-400 font-bold">/${escapeHtml(cmd.name)}</span>
            ${sigParts || '<span class="text-slate-500 italic">(no arguments)</span>'}
          </div>
          <p class="text-[11px] text-slate-400">${escapeHtml(cmd.desc)}</p>
        </div>
      `;
    }

    const listHtml = state.acSuggestions.length
      ? `<div class="overflow-y-auto divide-y divide-borderline/50">
          ${state.acSuggestions.slice(0, 8).map((item, idx) => {
            const selected = idx === state.acSelectedIdx;
            const prefix = state.acMode === 'command' ? '/' : '';
            return `
              <button
                type="button"
                onmousedown="event.preventDefault(); applyAutocompleteSuggestion(${idx})"
                class="w-full px-3 py-2 text-left flex items-center justify-between gap-3 text-xs font-mono transition-colors ${
                  selected ? 'bg-emerald-500/15 text-white' : 'text-slate-300 hover:bg-slate-700/40'
                }"
              >
                <span class="truncate">${prefix}${highlightMatchGreen(item.value, query)}</span>
                <span class="text-[11px] font-sans text-slate-400 truncate max-w-[55%]">${escapeHtml(item.desc)}</span>
              </button>
            `;
          }).join('')}
        </div>`
      : '';

    popup.innerHTML = headerHtml + listHtml;
    popup.classList.remove('hidden');
  }

  function applyAutocompleteSuggestion(idx) {
    const input = document.getElementById('console-input');
    const item = state.acSuggestions[idx];
    if (!input || !item) return;

    if (state.acMode === 'command') {
      const hasArgs = item.cmdObj && item.cmdObj.args.length > 0;
      input.value = '/' + item.value + (hasArgs ? ' ' : '');
      state.acSelectedIdx = 0;
      input.focus();
      if (hasArgs) updateConsoleAutocomplete(); else closeConsoleAutocomplete();
    } else {
      const tokens = input.value.slice(1).split(' ');
      tokens[tokens.length - 1] = item.value;
      const nextArgExists = state.acActiveCmd && (state.acArgIdx + 1 < state.acActiveCmd.args.length);
      input.value = '/' + tokens.join(' ') + (nextArgExists ? ' ' : '');
      state.acSelectedIdx = 0;
      input.focus();
      if (nextArgExists) updateConsoleAutocomplete(); else closeConsoleAutocomplete();
    }
  }

  function closeConsoleAutocomplete() {
    state.acOpen = false;
    state.acSelectedIdx = 0;
    const popup = document.getElementById('console-autocomplete');
    if (popup) popup.classList.add('hidden');
  }

  function handleConsoleKeydown(e) {
    if (state.acOpen && state.acSuggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.acSelectedIdx = (state.acSelectedIdx + 1) % Math.min(8, state.acSuggestions.length);
        updateConsoleAutocomplete();
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const len = Math.min(8, state.acSuggestions.length);
        state.acSelectedIdx = (state.acSelectedIdx - 1 + len) % len;
        updateConsoleAutocomplete();
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        applyAutocompleteSuggestion(state.acSelectedIdx);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        closeConsoleAutocomplete();
        return;
      }
    }

    const input = e.target;
    if (!state.acOpen && e.key === 'ArrowUp') {
      e.preventDefault();
      if (state.cmdHistoryIdx < state.cmdHistory.length - 1) {
        state.cmdHistoryIdx++;
        input.value = state.cmdHistory[state.cmdHistoryIdx];
      }
    } else if (!state.acOpen && e.key === 'ArrowDown') {
      e.preventDefault();
      if (state.cmdHistoryIdx > 0) {
        state.cmdHistoryIdx--;
        input.value = state.cmdHistory[state.cmdHistoryIdx];
      } else {
        state.cmdHistoryIdx = -1;
        input.value = '';
      }
    }
  }

  function handleConsoleSubmit(e) {
    e.preventDefault();
    const input = document.getElementById('console-input');
    const val = input.value.trim();
    if (!val) return;
    closeConsoleAutocomplete();
    state.cmdHistory.unshift(val);
    if (state.cmdHistory.length > 50) state.cmdHistory.pop();
    state.cmdHistoryIdx = -1;
    sendConsoleCommand(val);
    input.value = '';
  }

  function clearConsoleLogs() {
    const srv = getActiveServer();
    if (!srv) return;
    state.consoleLogs[serverKey(srv)] = [];
    renderConsoleLogs();
  }

  /* =========================================================================
     10. VIEW: PERFORMANCE GRAPHS (REAL CPU % & RAM MB VIA CHART.JS)
     ========================================================================= */
  function destroyCharts() {
    Object.values(state.charts).forEach((c) => {
      if (c && typeof c.destroy === 'function') c.destroy();
    });
    state.charts = {};
  }

  function formatRamCapLabel(bounds) {
    if (bounds.hasJvmMax) {
      return bounds.ramMin
        ? `Allocated: -Xms ${bounds.ramMin} / -Xmx ${bounds.ramMax} MB`
        : `Allocated: -Xmx ${bounds.ramMax} MB`;
    }
    return `Host Cap: ${bounds.ramMax} MB`;
  }

  function renderPerformanceView() {
    destroyCharts();
    const main = document.getElementById('main-content');
    const srv = getActiveServer();
    if (!main || !srv) return;
    const bounds = getRamBounds(srv);
    const isRunning = srv.status === 'running';
    const maxPlayers = Math.max(1, Number(srv.max_players || 20));

    main.innerHTML = `
      <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold text-white">Real-Time Performance Telemetry</h2>
            <p class="text-xs text-slate-400">Live CPU %, RAM MB, TPS, and Players sampled every 3 seconds from <span class="font-mono text-slate-200">${escapeHtml(srv.node_name)}</span>.</p>
          </div>
          <div class="flex items-center gap-2">
            <div class="inline-flex rounded-lg bg-panel border border-borderline p-0.5 text-xs font-mono">
              ${['1m', '5m', '15m'].map((tf) => `
                <button onclick="state.perfTimeframe='${tf}'; renderPerformanceView();" class="px-2.5 py-1 rounded-md ${state.perfTimeframe === tf ? 'bg-elevated text-emerald-400 font-semibold' : 'text-slate-400 hover:text-white'}">${tf}</button>
              `).join('')}
            </div>
            <button onclick="state.perfPaused=!state.perfPaused; renderPerformanceView();" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium ${state.perfPaused ? 'bg-amber-500/15 border-amber-500/40 text-amber-300' : 'bg-panel border-borderline text-slate-300'}">
              <i data-lucide="${state.perfPaused ? 'play' : 'pause'}" class="w-3.5 h-3.5"></i>
              <span>${state.perfPaused ? 'Resume' : 'Pause'}</span>
            </button>
          </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div class="bg-panel border border-borderline rounded-xl p-4">
            <div class="flex items-center justify-between mb-2 text-xs">
              <span class="font-semibold text-slate-200">CPU Usage (%)</span>
              <span id="chart-val-cpu" class="font-mono text-amber-400">${Number(srv.cpu_percent || 0).toFixed(1)}%</span>
            </div>
            <div class="h-60"><canvas id="chart-cpu"></canvas></div>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4">
            <div class="flex items-center justify-between gap-2 mb-2 text-xs">
              <div class="flex items-center gap-2 min-w-0">
                <span class="font-semibold text-slate-200 shrink-0">Memory Usage (MB)</span>
                <span id="chart-ram-cap" class="font-mono text-[11px] text-slate-400 truncate">${escapeHtml(formatRamCapLabel(bounds))}</span>
              </div>
              <span id="chart-val-ram" class="font-mono text-sky-400 shrink-0">${Number(srv.ram_mb || 0)} / ${bounds.ramMax} MB</span>
            </div>
            <div class="h-60"><canvas id="chart-ram"></canvas></div>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4">
            <div class="flex items-center justify-between mb-2 text-xs">
              <span class="font-semibold text-slate-200">Server TPS</span>
              <span id="chart-val-tps" class="font-mono ${isRunning ? 'text-emerald-400' : 'text-slate-500'}">${isRunning ? `${Number(srv.tps ?? 20).toFixed(1)} TPS` : 'Offline'}</span>
            </div>
            <div class="h-60"><canvas id="chart-tps"></canvas></div>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4">
            <div class="flex items-center justify-between mb-2 text-xs">
              <span class="font-semibold text-slate-200">Players Online</span>
              <span id="chart-val-players" class="font-mono text-violet-400">${Number(srv.players_online || 0)} / ${maxPlayers}</span>
            </div>
            <div class="h-60"><canvas id="chart-players"></canvas></div>
          </div>
        </div>
      </div>
    `;
    lucide.createIcons({ nodes: [main] });
    initPerformanceCharts(srv);
  }

  function initPerformanceCharts(srv) {
    const sKey = serverKey(srv);
    const hist = state.metricsHistory[sKey] || { labels: [], cpu: [], ram: [], tps: [], players: [] };
    const n = state.perfTimeframe === '1m' ? 20 : state.perfTimeframe === '5m' ? 40 : 60;
    const labels = (hist.labels || []).slice(-n);
    const bounds = getRamBounds(srv);
    const maxPlayers = Math.max(1, Number(srv.max_players || 20));

    const base = {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { labels: { color: '#94a3b8', font: { family: 'JetBrains Mono', size: 11 }, boxWidth: 10 } },
      },
      scales: {
        x: { ticks: { color: '#64748b', maxTicksLimit: 6, font: { family: 'JetBrains Mono', size: 10 } }, grid: { color: '#1f2630' } },
        y: { ticks: { color: '#64748b', font: { family: 'JetBrains Mono', size: 10 } }, grid: { color: '#1f2630' } },
      },
    };

    const cpuCanvas = document.getElementById('chart-cpu');
    const ramCanvas = document.getElementById('chart-ram');
    const tpsCanvas = document.getElementById('chart-tps');
    const playersCanvas = document.getElementById('chart-players');
    if (!cpuCanvas || !ramCanvas || !tpsCanvas || !playersCanvas) return;

    state.charts.cpu = new Chart(cpuCanvas, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'CPU %',
          data: (hist.cpu || []).slice(-n),
          borderColor: '#f59e0b',
          backgroundColor: 'rgba(245,158,11,0.12)',
          fill: true,
          tension: 0.25,
          pointRadius: 0,
        }],
      },
      options: {
        ...base,
        scales: {
          ...base.scales,
          y: {
            ...base.scales.y,
            min: 0,
            max: 100,
            ticks: {
              ...base.scales.y.ticks,
              stepSize: 20,
              callback: (v) => `${v}%`,
            },
          },
        },
      },
    });

    const ramDatasets = [
      {
        label: 'RAM (MB)',
        data: (hist.ram || []).slice(-n),
        borderColor: '#38bdf8',
        backgroundColor: 'rgba(56,189,248,0.14)',
        fill: true,
        tension: 0.25,
        pointRadius: 0,
      },
      {
        label: bounds.hasJvmMax ? 'Max (-Xmx)' : 'Host Cap',
        data: labels.map(() => bounds.ramMax),
        borderColor: '#f43f5e',
        borderDash: [6, 4],
        borderWidth: 1.5,
        pointRadius: 0,
        fill: false,
      },
    ];
    if (bounds.ramMin) {
      ramDatasets.push({
        label: 'Min (-Xms)',
        data: labels.map(() => bounds.ramMin),
        borderColor: '#22c55e',
        borderDash: [4, 4],
        borderWidth: 1.5,
        pointRadius: 0,
        fill: false,
      });
    }

    state.charts.ram = new Chart(ramCanvas, {
      type: 'line',
      data: {
        labels,
        datasets: ramDatasets,
      },
      options: {
        ...base,
        scales: {
          ...base.scales,
          y: {
            ...base.scales.y,
            min: 0,
            max: bounds.effectiveMax,
          },
        },
      },
    });

    state.charts.tps = new Chart(tpsCanvas, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'TPS',
          data: (hist.tps || []).slice(-n),
          borderColor: '#22c55e',
          backgroundColor: 'rgba(34,197,94,0.14)',
          fill: true,
          tension: 0.25,
          pointRadius: 0,
        }],
      },
      options: {
        ...base,
        scales: {
          ...base.scales,
          y: {
            ...base.scales.y,
            min: 0,
            max: 20,
            ticks: {
              ...base.scales.y.ticks,
              stepSize: 5,
            },
          },
        },
      },
    });

    state.charts.players = new Chart(playersCanvas, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Players',
          data: (hist.players || []).slice(-n),
          borderColor: '#a78bfa',
          backgroundColor: 'rgba(167,139,250,0.14)',
          fill: true,
          tension: 0.25,
          pointRadius: 0,
        }],
      },
      options: {
        ...base,
        scales: {
          ...base.scales,
          y: {
            ...base.scales.y,
            min: 0,
            max: maxPlayers,
            ticks: {
              ...base.scales.y.ticks,
              precision: 0,
            },
          },
        },
      },
    });
  }

  function updatePerformanceChartsLive(srv) {
    if (state.perfPaused || !state.charts.cpu || !state.charts.ram || !state.charts.tps || !state.charts.players) return;
    const hist = state.metricsHistory[serverKey(srv)];
    if (!hist) return;

    const n = state.perfTimeframe === '1m' ? 20 : state.perfTimeframe === '5m' ? 40 : 60;
    const labels = (hist.labels || []).slice(-n);
    const bounds = getRamBounds(srv);
    const isRunning = srv.status === 'running';
    const maxPlayers = Math.max(1, Number(srv.max_players || 20));

    state.charts.cpu.data.labels = labels;
    state.charts.cpu.data.datasets[0].data = (hist.cpu || []).slice(-n);
    state.charts.cpu.update('none');

    state.charts.ram.data.labels = labels;
    state.charts.ram.data.datasets[0].data = (hist.ram || []).slice(-n);
    state.charts.ram.data.datasets[1].label = bounds.hasJvmMax ? 'Max (-Xmx)' : 'Host Cap';
    state.charts.ram.data.datasets[1].data = labels.map(() => bounds.ramMax);
    if (bounds.ramMin) {
      if (state.charts.ram.data.datasets.length < 3) {
        state.charts.ram.data.datasets.push({
          label: 'Min (-Xms)',
          data: labels.map(() => bounds.ramMin),
          borderColor: '#22c55e',
          borderDash: [4, 4],
          borderWidth: 1.5,
          pointRadius: 0,
          fill: false,
        });
      } else {
        state.charts.ram.data.datasets[2].data = labels.map(() => bounds.ramMin);
      }
    } else if (state.charts.ram.data.datasets.length > 2) {
      state.charts.ram.data.datasets.splice(2, 1);
    }
    state.charts.ram.options.scales.y.max = bounds.effectiveMax;
    state.charts.ram.update('none');

    state.charts.tps.data.labels = labels;
    state.charts.tps.data.datasets[0].data = (hist.tps || []).slice(-n);
    state.charts.tps.update('none');

    state.charts.players.data.labels = labels;
    state.charts.players.data.datasets[0].data = (hist.players || []).slice(-n);
    state.charts.players.options.scales.y.max = maxPlayers;
    state.charts.players.update('none');

    const cEl = document.getElementById('chart-val-cpu');
    const rEl = document.getElementById('chart-val-ram');
    const rCapEl = document.getElementById('chart-ram-cap');
    const tEl = document.getElementById('chart-val-tps');
    const pEl = document.getElementById('chart-val-players');
    if (cEl) cEl.textContent = `${Number(srv.cpu_percent || 0).toFixed(1)}%`;
    if (rEl) rEl.textContent = `${Number(srv.ram_mb || 0)} / ${bounds.ramMax} MB`;
    if (rCapEl) rCapEl.textContent = formatRamCapLabel(bounds);
    if (tEl) {
      tEl.textContent = isRunning ? `${Number(srv.tps ?? 20).toFixed(1)} TPS` : 'Offline';
      tEl.className = `font-mono ${isRunning ? 'text-emerald-400' : 'text-slate-500'}`;
    }
    if (pEl) pEl.textContent = `${Number(srv.players_online || 0)} / ${maxPlayers}`;
  }

  /* =========================================================================
     11. VIEW: STARTUP & CONFIG TAB (REAL BACKEND CONFIG + DELETE + TRANSFER)
     ========================================================================= */
  const UPDATABLE_LOADERS = ['vanilla', 'paper', 'fabric', 'forge', 'neoforge', 'horizon'];

  function getUpdaterState(srv) {
    const k = serverKey(srv);
    const srvLoader = String(srv.loader || '').toLowerCase();
    const defaultLoader = UPDATABLE_LOADERS.includes(srvLoader) ? srvLoader : 'paper';
    if (!state.updaterState[k]) {
      state.updaterState[k] = {
        loader: defaultLoader,
        versions: null,
        loadingVersions: false,
        selectedVersion: srv.version || '',
        customVersion: '',
        updating: false,
      };
    }
    return state.updaterState[k];
  }

  async function fetchUpdaterVersions(sKey, loader) {
    const u = state.updaterState[sKey];
    if (!u || u.loadingVersions) return;
    u.loadingVersions = true;
    if (state.activeServerKey === sKey && state.activeTab === 'startup') {
      renderStartupView();
    }

    try {
      const resp = await window.BackendAPI.getLoaderVersions(loader);
      const rawList = Array.isArray(resp) ? resp : (resp.versions || []);
      const versions = rawList
        .map((v) => (typeof v === 'string' ? v : (v.version || v.id || String(v))))
        .filter(Boolean);
      if (state.updaterState[sKey] && state.updaterState[sKey].loader === loader) {
        state.updaterState[sKey].versions = versions;
        if (!state.updaterState[sKey].selectedVersion && versions.length) {
          state.updaterState[sKey].selectedVersion = versions[0];
        }
      }
    } catch (_) {
      if (state.updaterState[sKey] && state.updaterState[sKey].loader === loader) {
        state.updaterState[sKey].versions = [];
      }
    } finally {
      if (state.updaterState[sKey]) {
        state.updaterState[sKey].loadingVersions = false;
      }
      if (state.activeServerKey === sKey && state.activeTab === 'startup') {
        renderStartupView();
      }
    }
  }

  function getStartupDraft(srv) {
    const k = serverKey(srv);
    if (!state.startupDrafts[k]) {
      state.startupDrafts[k] = {
        name: srv.name || '',
        executable: srv.executable || '',
        argsText: Array.isArray(srv.args) ? srv.args.join(' ') : '',
        argsMultiline: false,
        auto_restart: Boolean(srv.auto_restart),
        loader: srv.loader || '',
        version: srv.version || '',
        port: srv.port ?? '',
        dirty: {},
      };
    } else {
      const d = state.startupDrafts[k];
      if (!d.dirty) d.dirty = {};
      if (!d.dirty.loader && !d.loader && srv.loader) {
        d.loader = srv.loader;
      }
      if (!d.dirty.version && !d.version && srv.version) {
        d.version = srv.version;
      }
      if (!d.dirty.port && (d.port === '' || d.port === null || d.port === undefined) && srv.port !== null && srv.port !== undefined) {
        d.port = srv.port;
      }
    }
    return state.startupDrafts[k];
  }

  function renderStartupView() {
    const main = document.getElementById('main-content');
    const srv = getActiveServer();
    if (!main || !srv) return;
    const k = serverKey(srv);
    const d = getStartupDraft(srv);
    const u = getUpdaterState(srv);

    if (u.versions === null && !u.loadingVersions) {
      fetchUpdaterVersions(k, u.loader);
    }

    const parsedArgs = d.argsMultiline
      ? d.argsText.split('\n').map((x) => x.trim()).filter(Boolean)
      : d.argsText.trim().split(/\s+/).filter(Boolean);
    const previewCmd = [d.executable, ...parsedArgs].filter(Boolean).join(' ');

    const isOffline = String(srv.status || '').toLowerCase() === 'offline';
    const versionsList = Array.isArray(u.versions) ? u.versions.slice(0, 60) : [];
    const targetVersion = (u.customVersion || '').trim() || u.selectedVersion || (versionsList[0] || '');

    main.innerHTML = `
      <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-4xl mx-auto space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="text-base font-semibold text-white flex items-center gap-2">
              <i data-lucide="sliders" class="w-4 h-4 text-emerald-400"></i>
              Startup &amp; Server Configuration
            </h2>
            <p class="text-xs text-slate-400">Persists directly to the agent configuration on <span class="font-mono text-slate-200">${escapeHtml(srv.node_name)}</span>.</p>
          </div>
          <button onclick="saveServerStartupConfig()" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5">
            <i data-lucide="save" class="w-3.5 h-3.5"></i>Save Config
          </button>
        </div>

        <div class="bg-[#0a0d12] border border-emerald-500/30 rounded-xl p-4 space-y-1.5">
          <span class="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">Launch Command Preview</span>
          <pre id="startup-cmd-preview" class="font-mono text-xs text-emerald-300 whitespace-pre-wrap break-all">${escapeHtml(previewCmd || '(no executable configured)')}</pre>
        </div>

        <div class="bg-panel border border-borderline rounded-xl p-5 space-y-4 text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label class="block text-slate-300 font-medium mb-1">Server Name</label>
              <input id="st-name" type="text" value="${escapeHtml(d.name)}" oninput="updateStartupDraft('name', this.value)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500" />
            </div>
            <div>
              <label class="block text-slate-300 font-medium mb-1">Executable Path / Command</label>
              <input id="st-exec" type="text" value="${escapeHtml(d.executable)}" oninput="updateStartupDraft('executable', this.value)" placeholder="java or ./horizon-server" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label class="block text-slate-300 font-medium mb-1">Loader</label>
              <input id="st-loader" type="text" value="${escapeHtml(d.loader)}" oninput="updateStartupDraft('loader', this.value)" placeholder="fabric / paper / horizon" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
              <p class="text-[10px] mt-1 font-mono ${srv.loader ? 'text-emerald-400/80' : 'text-slate-500'}">${srv.loader ? 'auto-detected' : 'auto-detected if blank'}</p>
            </div>
            <div>
              <label class="block text-slate-300 font-medium mb-1">Version</label>
              <input id="st-version" type="text" value="${escapeHtml(d.version)}" oninput="updateStartupDraft('version', this.value)" placeholder="1.21.4" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
              <p class="text-[10px] mt-1 font-mono ${srv.version ? 'text-emerald-400/80' : 'text-slate-500'}">${srv.version ? 'auto-detected' : 'auto-detected if blank'}</p>
            </div>
            <div>
              <label class="block text-slate-300 font-medium mb-1">Port</label>
              <input id="st-port" type="number" value="${escapeHtml(d.port)}" oninput="updateStartupDraft('port', this.value)" placeholder="25565" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
              <p class="text-[10px] mt-1 font-mono ${srv.port ? 'text-emerald-400/80' : 'text-slate-500'}">${srv.port ? 'auto-detected' : 'auto-detected if blank'}</p>
            </div>
          </div>

          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="text-slate-300 font-medium">Arguments (${d.argsMultiline ? 'One per line' : 'Space-separated'})</label>
              <button type="button" onclick="toggleStartupArgsMode()" class="text-[11px] text-emerald-400 hover:underline font-mono">
                Switch to ${d.argsMultiline ? 'space-separated' : 'line-by-line'}
              </button>
            </div>
            <textarea id="st-args" rows="${d.argsMultiline ? 5 : 3}" oninput="updateStartupDraft('argsText', this.value)" class="w-full bg-canvas border border-borderline rounded-lg p-3 font-mono text-slate-200 focus:outline-none focus:border-emerald-500">${escapeHtml(d.argsText)}</textarea>
          </div>

          <label class="flex items-center justify-between p-3 rounded-lg bg-canvas border border-borderline cursor-pointer">
            <div>
              <p class="font-medium text-slate-200">Auto-Restart on Crash</p>
              <p class="text-[11px] text-slate-400">Automatically restart the server if it exits unexpectedly</p>
            </div>
            <input type="checkbox" ${d.auto_restart ? 'checked' : ''} onchange="updateStartupDraft('auto_restart', this.checked)" class="w-4 h-4 accent-emerald-500" />
          </label>
        </div>

        <!-- Update Server Software -->
        <div class="bg-panel border border-borderline rounded-xl p-5 space-y-4 text-xs">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 class="text-sm font-semibold text-white flex items-center gap-2">
                <i data-lucide="arrow-up-circle" class="w-4 h-4 text-emerald-400"></i>
                Update Server Software
              </h3>
              <p class="text-[11px] text-slate-400 mt-0.5">Download and swap the server binary/JAR in-place while preserving worlds, configs, and mods.</p>
            </div>
            <span class="px-2 py-0.5 rounded bg-elevated border border-borderline font-mono text-[11px] text-slate-300">
              Current: ${escapeHtml([srv.loader || 'unknown', srv.version || '--'].join(' '))}
            </span>
          </div>

          ${!isOffline ? `
            <div class="bg-amber-500/10 border border-amber-500/30 rounded-lg px-3 py-2 text-xs text-amber-300 flex items-center gap-2">
              <i data-lucide="alert-triangle" class="w-4 h-4 shrink-0"></i>
              <span>Stop the server before updating.</span>
            </div>
          ` : ''}

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
            <div>
              <label class="block text-slate-300 font-medium mb-1">Loader</label>
              <select id="upd-loader" onchange="handleUpdaterLoaderChange(this.value)" ${u.updating ? 'disabled' : ''} class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500">
                ${UPDATABLE_LOADERS.map((l) => `
                  <option value="${l}" ${u.loader === l ? 'selected' : ''}>${l}</option>
                `).join('')}
              </select>
            </div>
            <div>
              <label class="block text-slate-300 font-medium mb-1">Version (Live List)</label>
              <select id="upd-version-select" onchange="handleUpdaterVersionSelect(this.value)" ${u.loadingVersions || u.updating ? 'disabled' : ''} class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500">
                ${u.loadingVersions
                  ? '<option value="">Loading versions...</option>'
                  : versionsList.length
                    ? versionsList.map((v) => `<option value="${escapeHtml(v)}" ${u.selectedVersion === v ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')
                    : '<option value="latest">latest</option>'
                }
              </select>
            </div>
            <div>
              <label class="block text-slate-300 font-medium mb-1">Or Custom Version</label>
              <input id="upd-version-custom" type="text" value="${escapeHtml(u.customVersion)}" oninput="handleUpdaterCustomVersionInput(this.value)" placeholder="e.g. 26.4.1" ${u.updating ? 'disabled' : ''} class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span class="text-[11px] font-mono text-slate-400">
              Target: <span class="text-emerald-400">${escapeHtml(u.loader)} ${escapeHtml(targetVersion || '--')}</span>
            </span>
            <button
              type="button"
              onclick="submitUpdateServer()"
              ${!isOffline || u.updating || !targetVersion ? 'disabled' : ''}
              class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-elevated disabled:text-slate-500 disabled:border disabled:border-borderline disabled:cursor-not-allowed text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
            >
              <i data-lucide="${u.updating ? 'loader-2' : 'download'}" class="w-3.5 h-3.5 ${u.updating ? 'animate-spin' : ''}"></i>
              <span>${u.updating ? 'Updating...' : 'Update Server'}</span>
            </button>
          </div>
        </div>

        <!-- Migration & Danger Zone -->
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div class="bg-panel border border-borderline rounded-xl p-4 flex items-center justify-between gap-3">
            <div>
              <h3 class="text-xs font-semibold text-white">Cross-Node Migration</h3>
              <p class="text-[11px] text-slate-400 mt-0.5">Copy or move this server to another Host or Node.</p>
            </div>
            <button onclick="openTransferModal('${escapeHtml(k)}')" class="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-300 text-xs font-medium inline-flex items-center gap-1.5 shrink-0">
              <i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i>Transfer Server
            </button>
          </div>

          <div class="bg-panel border border-rose-500/30 rounded-xl p-4 flex items-center justify-between gap-3">
            <div>
              <h3 class="text-xs font-semibold text-rose-400">Delete Server</h3>
              <p class="text-[11px] text-slate-400 mt-0.5">Remove server registration (optionally wipe disk).</p>
            </div>
            <button onclick="confirmDeleteServerModal('${escapeHtml(srv.node_id)}', '${escapeHtml(srv.server_id)}', '${escapeHtml(srv.name)}')" class="px-3 py-1.5 rounded-lg bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 shrink-0">
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>Delete Server
            </button>
          </div>
        </div>
      </div>
    `;
    lucide.createIcons({ nodes: [main] });
  }

  function handleUpdaterLoaderChange(loader) {
    const srv = getActiveServer();
    if (!srv) return;
    const k = serverKey(srv);
    const u = getUpdaterState(srv);
    u.loader = loader;
    u.versions = null;
    u.selectedVersion = '';
    u.loadingVersions = false;
    fetchUpdaterVersions(k, loader);
  }

  function handleUpdaterVersionSelect(val) {
    const srv = getActiveServer();
    if (!srv) return;
    const u = getUpdaterState(srv);
    u.selectedVersion = val;
    u.customVersion = '';
    const customEl = document.getElementById('upd-version-custom');
    if (customEl) customEl.value = '';
    renderStartupView();
  }

  function handleUpdaterCustomVersionInput(val) {
    const srv = getActiveServer();
    if (!srv) return;
    const u = getUpdaterState(srv);
    u.customVersion = val;
  }

  async function submitUpdateServer() {
    const srv = getActiveServer();
    if (!srv) return;
    if (String(srv.status || '').toLowerCase() !== 'offline') {
      showToast('Stop the server before updating.', 'warn');
      return;
    }

    const k = serverKey(srv);
    const u = getUpdaterState(srv);
    const loader = document.getElementById('upd-loader')?.value || u.loader;
    const customVal = (document.getElementById('upd-version-custom')?.value ?? u.customVersion ?? '').trim();
    const selectVal = document.getElementById('upd-version-select')?.value || u.selectedVersion || '';
    const version = customVal || selectVal;

    if (!version) {
      showToast('Please select or enter a target version', 'warn');
      return;
    }

    u.updating = true;
    renderStartupView();

    try {
      const resp = await window.BackendAPI.updateServer(srv.node_id, srv.server_id, { loader, version });
      const prevVer = resp?.previous_version || srv.version || 'unknown';
      const nextVer = resp?.new_version || version;
      showToast(`Server updated: ${prevVer} → ${nextVer}`, 'success');
      delete state.startupDrafts[k];
      delete state.updaterState[k];
      await refreshFleet();
    } catch (err) {
      showToast(err.message || 'Failed to update server', 'error');
    } finally {
      if (state.updaterState[k]) {
        state.updaterState[k].updating = false;
      }
      if (state.activeServerKey === k && state.activeTab === 'startup') {
        renderStartupView();
      }
    }
  }

  function updateStartupDraft(field, value) {
    const srv = getActiveServer();
    if (!srv) return;
    const d = getStartupDraft(srv);
    d[field] = value;
    if (!d.dirty) d.dirty = {};
    d.dirty[field] = true;

    const parsedArgs = d.argsMultiline
      ? d.argsText.split('\n').map((x) => x.trim()).filter(Boolean)
      : d.argsText.trim().split(/\s+/).filter(Boolean);
    const preview = document.getElementById('startup-cmd-preview');
    if (preview) {
      preview.textContent = [d.executable, ...parsedArgs].filter(Boolean).join(' ') || '(no executable configured)';
    }
  }

  function toggleStartupArgsMode() {
    const srv = getActiveServer();
    if (!srv) return;
    const d = getStartupDraft(srv);
    const parts = d.argsMultiline
      ? d.argsText.split('\n').map((x) => x.trim()).filter(Boolean)
      : d.argsText.trim().split(/\s+/).filter(Boolean);
    d.argsMultiline = !d.argsMultiline;
    d.argsText = d.argsMultiline ? parts.join('\n') : parts.join(' ');
    renderStartupView();
  }

  async function saveServerStartupConfig() {
    const srv = getActiveServer();
    if (!srv) return;
    const d = getStartupDraft(srv);
    const args = d.argsMultiline
      ? d.argsText.split('\n').map((x) => x.trim()).filter(Boolean)
      : d.argsText.trim().split(/\s+/).filter(Boolean);
    const portNum = d.port !== '' && d.port !== null ? Number(d.port) : null;

    const payload = {
      name: d.name.trim() || null,
      executable: d.executable.trim() || null,
      args,
      auto_restart: Boolean(d.auto_restart),
      loader: d.loader.trim() || null,
      version: d.version.trim() || null,
      port: Number.isFinite(portNum) && portNum > 0 ? portNum : null,
    };

    try {
      await window.BackendAPI.updateServerConfig(srv.node_id, srv.server_id, payload);
      delete state.startupDrafts[serverKey(srv)];
      showToast('Server startup config saved', 'success');
      await refreshFleet();
    } catch (err) {
      showToast(err.message || 'Failed to save config', 'error');
    }
  }

  function confirmDeleteServerModal(nodeId, serverId, serverName) {
    openModal(`
      <div class="p-5 space-y-4">
        <div class="flex items-center gap-2 text-rose-400">
          <i data-lucide="alert-triangle" class="w-5 h-5"></i>
          <h3 class="text-sm font-semibold">Delete Server "${escapeHtml(serverName)}"?</h3>
        </div>
        <p class="text-xs text-slate-400">
          This removes <span class="font-mono text-slate-200">${escapeHtml(serverId)}</span> from node <span class="font-mono text-slate-200">${escapeHtml(nodeId)}</span>.
        </p>
        <label class="flex items-center gap-2.5 p-3 rounded-lg bg-canvas border border-rose-500/30 cursor-pointer text-xs">
          <input id="del-srv-files" type="checkbox" class="w-4 h-4 accent-rose-500" />
          <span class="text-rose-300 font-medium">Also delete files on disk (irreversible)</span>
        </label>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-3.5 py-1.5 rounded-lg bg-elevated text-xs text-slate-300">Cancel</button>
          <button type="button" onclick="executeDeleteServer('${escapeHtml(nodeId)}', '${escapeHtml(serverId)}')" class="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs text-white font-medium">Delete Server</button>
        </div>
      </div>
    `);
  }

  async function executeDeleteServer(nodeId, serverId) {
    const deleteFiles = Boolean(document.getElementById('del-srv-files')?.checked);
    try {
      await window.BackendAPI.deleteServer(nodeId, serverId, deleteFiles);
      closeModal();
      showToast(`Deleted server ${serverId}`, 'info');
      selectOverview();
      await refreshFleet();
    } catch (err) {
      showToast(err.message || 'Failed to delete server', 'error');
    }
  }

  /* =========================================================================
     12. VIEW: PLAYERS / REAL SERVER INFO TAB
     ========================================================================= */
  function renderInfoView() {
    const main = document.getElementById('main-content');
    const srv = getActiveServer();
    if (!main || !srv) return;
    const node = findNodeById(srv.node_id);

    main.innerHTML = `
      <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-5xl mx-auto space-y-5">
        <div>
          <h2 class="text-base font-semibold text-white flex items-center gap-2">
            <i data-lucide="info" class="w-4 h-4 text-emerald-400"></i>
            Server Runtime &amp; Host Info
          </h2>
          <p class="text-xs text-slate-400">Live runtime inspection reported by the node agent. Use the Console tab (<span class="font-mono text-emerald-400">/list</span>) to query in-game players.</p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="bg-panel border border-borderline rounded-xl p-4 space-y-3">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-400">Instance Details</h3>
            <dl class="space-y-2 text-xs font-mono">
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Server ID</dt><dd class="text-white">${escapeHtml(srv.server_id)}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Status</dt><dd>${statusBadgeHtml(srv.status)}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">PID</dt><dd class="text-slate-200">${srv.pid ?? 'Not running'}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Uptime</dt><dd class="text-slate-200">${formatUptime(srv.uptime_secs)}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Loader / Version</dt><dd class="text-sky-300">${escapeHtml([srv.loader, srv.version].filter(Boolean).join(' ') || '--')}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Port</dt><dd class="text-emerald-300">${srv.port ?? '--'}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Auto-Restart</dt><dd class="text-slate-200">${srv.auto_restart ? 'Enabled' : 'Disabled'}</dd></div>
            </dl>
          </div>

          <div class="bg-panel border border-borderline rounded-xl p-4 space-y-3">
            <h3 class="text-xs font-semibold uppercase tracking-wider text-slate-400">Host Machine</h3>
            <dl class="space-y-2 text-xs font-mono">
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Node</dt><dd>${nodeBadgeHtml(srv.node_role, srv.node_name)}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Node ID</dt><dd class="text-white">${escapeHtml(srv.node_id)}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Agent URL</dt><dd class="text-slate-200 truncate">${escapeHtml(node ? node.url : '--')}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Node Free Storage</dt><dd class="text-emerald-400">${node ? `${Number(node.disk_free_gb || 0).toFixed(1)} GB` : '--'}</dd></div>
              <div class="flex justify-between gap-2"><dt class="text-slate-400">Node RAM Used</dt><dd class="text-sky-400">${node ? `${(Number(node.ram_used_mb || 0) / 1024).toFixed(1)} / ${(Number(node.ram_total_mb || 0) / 1024).toFixed(1)} GB` : '--'}</dd></div>
            </dl>
          </div>
        </div>

        <div class="bg-panel border border-borderline rounded-xl p-4 space-y-2 text-xs font-mono">
          <div>
            <span class="text-slate-400">Working Directory: </span>
            <span class="text-slate-200 break-all">${escapeHtml(srv.working_dir || '--')}</span>
          </div>
          <div>
            <span class="text-slate-400">Executable: </span>
            <span class="text-emerald-300 break-all">${escapeHtml(srv.executable || '--')} ${escapeHtml((srv.args || []).join(' '))}</span>
          </div>
        </div>

        <div class="bg-panel border border-borderline rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <p class="text-xs text-slate-300">Want to list currently connected Minecraft players?</p>
          <button onclick="selectTab('console'); setTimeout(() => sendConsoleCommand('list'), 150);" class="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-mono">
            Run /list in Console
          </button>
        </div>
      </div>
    `;
    lucide.createIcons({ nodes: [main] });
  }

  /* =========================================================================
     13. CREATE / IMPORT SERVER MODAL
     ========================================================================= */
  let newServerModalTab = 'create'; // 'create' | 'import'

  function openNewServerModal(prefillNodeId = null) {
    const nodes = state.nodes;
    if (!nodes.length) {
      showToast('Add a node to the mesh first before creating a server.', 'warn');
      window.openAddNodeModal();
      return;
    }

    newServerModalTab = 'create';
    const onlineNodes = nodes.filter((n) => n.online);
    const defaultNode = (prefillNodeId && nodes.find((n) => n.id === prefillNodeId))
      || onlineNodes[0]
      || nodes[0];
    const nextPort = 25565 + state.servers.length;

    const nodeOptions = nodes.map((n) => {
      const roleTag = String(n.role || 'node').toUpperCase();
      const freeRam = Math.max(0, (Number(n.ram_total_mb || 0) - Number(n.ram_used_mb || 0)) / 1024).toFixed(1);
      const freeDisk = Number(n.disk_free_gb || 0).toFixed(1);
      const info = n.online ? `Free RAM: ${freeRam} GB | Free Disk: ${freeDisk} GB` : 'OFFLINE';
      return `<option value="${escapeHtml(n.id)}" ${n.id === defaultNode.id ? 'selected' : ''} ${n.online ? '' : 'disabled'}>[${roleTag}] ${escapeHtml(n.name)} — ${info}</option>`;
    }).join('');

    openModal(`
      <div class="px-5 py-3.5 border-b border-borderline flex items-center justify-between bg-[#12171e]">
        <h3 class="text-sm font-semibold text-white flex items-center gap-2">
          <i data-lucide="plus-circle" class="w-4 h-4 text-emerald-400"></i>
          Provision / Import Server
        </h3>
        <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-white"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>

      <div class="p-5 space-y-4 text-xs">
        <div>
          <label class="block text-slate-300 font-medium mb-1">Target Machine</label>
          <select id="ns-node-id" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500">
            ${nodeOptions}
          </select>
        </div>

        <div class="inline-flex w-full rounded-lg bg-canvas border border-borderline p-1">
          <button type="button" id="ns-tab-btn-create" onclick="switchNewServerTab('create')" class="flex-1 py-1.5 rounded-md font-medium bg-emerald-600 text-white">Auto-Install Loader</button>
          <button type="button" id="ns-tab-btn-import" onclick="switchNewServerTab('import')" class="flex-1 py-1.5 rounded-md font-medium text-slate-400 hover:text-white">Import .zip Server Folder</button>
        </div>

        <!-- TAB 1: AUTO-INSTALL LOADER -->
        <form id="ns-form-create" onsubmit="submitCreateServer(event)" class="space-y-3.5">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-slate-300 mb-1">Server Name</label>
              <input id="ns-name" required placeholder="e.g. Survival SMP" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500" />
            </div>
            <div>
              <label class="block text-slate-300 mb-1">Loader</label>
              <select id="ns-loader" onchange="handleNewServerLoaderChange()" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500">
                <option value="vanilla">Vanilla</option>
                <option value="paper">Paper</option>
                <option value="fabric" selected>Fabric</option>
                <option value="forge">Forge</option>
                <option value="neoforge">NeoForge</option>
                <option value="horizon">Horizon</option>
                <option value="custom">Custom</option>
              </select>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <div class="flex items-center justify-between mb-1">
                <label class="text-slate-300">Version</label>
                <button type="button" onclick="toggleCustomVersionInput()" class="text-[11px] text-emerald-400 hover:underline">Custom?</button>
              </div>
              <select id="ns-version-select" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white"></select>
              <input id="ns-version-custom" placeholder="e.g. 1.21.4" class="hidden w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
            <div>
              <label class="block text-slate-300 mb-1">Port</label>
              <input id="ns-port" type="number" value="${nextPort}" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label class="block text-slate-300 mb-1">Min MB</label>
                <input id="ns-ram-min" type="number" value="1024" class="w-full bg-canvas border border-borderline rounded-lg px-2 py-2 font-mono text-white" />
              </div>
              <div>
                <label class="block text-slate-300 mb-1">Max MB</label>
                <input id="ns-ram-max" type="number" value="4096" class="w-full bg-canvas border border-borderline rounded-lg px-2 py-2 font-mono text-white" />
              </div>
            </div>
          </div>

          <div id="ns-horizon-wrap" class="hidden">
            <label class="block text-slate-300 mb-1">Horizon GitHub Repo (optional)</label>
            <input id="ns-horizon-repo" placeholder="owner/repo (uses default if blank)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
          </div>

          <div id="ns-custom-wrap" class="hidden grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label class="block text-slate-300 mb-1">Custom Executable</label>
              <input id="ns-custom-exec" placeholder="java or ./server-bin" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
            <div>
              <label class="block text-slate-300 mb-1">Custom Args (space-separated)</label>
              <input id="ns-custom-args" placeholder="-jar server.jar nogui" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-4 pt-1">
            <label class="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input id="ns-eula" type="checkbox" checked class="w-4 h-4 accent-emerald-500" />
              <span>Accept Minecraft EULA</span>
            </label>
            <label class="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input id="ns-autorestart" type="checkbox" class="w-4 h-4 accent-emerald-500" />
              <span>Auto-restart on crash</span>
            </label>
          </div>

          <div id="ns-create-err" class="hidden text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2"></div>

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" onclick="closeModal()" class="px-3.5 py-2 rounded-lg bg-elevated text-slate-300">Cancel</button>
            <button id="ns-create-submit" type="submit" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium inline-flex items-center gap-1.5">
              <i data-lucide="download" class="w-3.5 h-3.5"></i>Create &amp; Install
            </button>
          </div>
        </form>

        <!-- TAB 2: IMPORT .ZIP -->
        <form id="ns-form-import" onsubmit="submitImportServerZip(event)" class="hidden space-y-3.5">
          <div>
            <label class="block text-slate-300 mb-1">Server Name</label>
            <input id="imp-name" required placeholder="e.g. Imported Modpack" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500" />
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label class="block text-slate-300 mb-1">Loader (optional)</label>
              <input id="imp-loader" placeholder="fabric / paper" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
            <div>
              <label class="block text-slate-300 mb-1">Version (optional)</label>
              <input id="imp-version" placeholder="1.21.4" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
            <div>
              <label class="block text-slate-300 mb-1">Port (optional)</label>
              <input id="imp-port" type="number" value="${nextPort}" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white" />
            </div>
          </div>
          <div>
            <label class="block text-slate-300 mb-1">Server Folder Archive (.zip)</label>
            <input id="imp-file" type="file" accept=".zip" required class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-slate-300 file:mr-3 file:py-1 file:px-3 file:rounded-md file:border-0 file:bg-elevated file:text-emerald-300 file:text-xs" />
          </div>

          <div id="imp-progress-wrap" class="hidden bg-canvas border border-borderline rounded-lg p-3 space-y-1.5">
            <div class="flex justify-between font-mono text-[11px]">
              <span id="imp-progress-label" class="text-emerald-300">Uploading...</span>
              <span id="imp-progress-pct" class="text-slate-300">0%</span>
            </div>
            <div class="h-1.5 bg-panel rounded-full overflow-hidden">
              <div id="imp-progress-bar" class="h-full bg-emerald-500 transition-all" style="width:0%"></div>
            </div>
          </div>

          <div id="imp-err" class="hidden text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2"></div>

          <div class="flex justify-end gap-2 pt-2">
            <button type="button" onclick="closeModal()" class="px-3.5 py-2 rounded-lg bg-elevated text-slate-300">Cancel</button>
            <button id="imp-submit" type="submit" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium inline-flex items-center gap-1.5">
              <i data-lucide="file-archive" class="w-3.5 h-3.5"></i>Import .zip
            </button>
          </div>
        </form>
      </div>
    `, '2xl');

    handleNewServerLoaderChange();
  }

  function switchNewServerTab(tab) {
    newServerModalTab = tab;
    const createForm = document.getElementById('ns-form-create');
    const importForm = document.getElementById('ns-form-import');
    const btnCreate = document.getElementById('ns-tab-btn-create');
    const btnImport = document.getElementById('ns-tab-btn-import');
    if (!createForm || !importForm) return;

    if (tab === 'create') {
      createForm.classList.remove('hidden');
      importForm.classList.add('hidden');
      btnCreate.className = 'flex-1 py-1.5 rounded-md font-medium bg-emerald-600 text-white';
      btnImport.className = 'flex-1 py-1.5 rounded-md font-medium text-slate-400 hover:text-white';
    } else {
      createForm.classList.add('hidden');
      importForm.classList.remove('hidden');
      btnImport.className = 'flex-1 py-1.5 rounded-md font-medium bg-emerald-600 text-white';
      btnCreate.className = 'flex-1 py-1.5 rounded-md font-medium text-slate-400 hover:text-white';
    }
  }

  let usingCustomVersion = false;

  function toggleCustomVersionInput() {
    usingCustomVersion = !usingCustomVersion;
    const sel = document.getElementById('ns-version-select');
    const inp = document.getElementById('ns-version-custom');
    if (!sel || !inp) return;
    if (usingCustomVersion) {
      sel.classList.add('hidden');
      inp.classList.remove('hidden');
      inp.focus();
    } else {
      sel.classList.remove('hidden');
      inp.classList.add('hidden');
    }
  }

  async function handleNewServerLoaderChange() {
    const loader = document.getElementById('ns-loader')?.value || 'fabric';
    const horizonWrap = document.getElementById('ns-horizon-wrap');
    const customWrap = document.getElementById('ns-custom-wrap');
    const sel = document.getElementById('ns-version-select');
    const inp = document.getElementById('ns-version-custom');

    if (horizonWrap) horizonWrap.classList.toggle('hidden', loader !== 'horizon');
    if (customWrap) customWrap.classList.toggle('hidden', loader !== 'custom');

    if (loader === 'custom') {
      usingCustomVersion = true;
      if (sel) sel.classList.add('hidden');
      if (inp) {
        inp.classList.remove('hidden');
        if (!inp.value) inp.value = 'custom';
      }
      return;
    }

    usingCustomVersion = false;
    if (sel) {
      sel.classList.remove('hidden');
      sel.innerHTML = `<option value="">Loading versions...</option>`;
    }
    if (inp) inp.classList.add('hidden');

    try {
      const resp = await window.BackendAPI.getLoaderVersions(loader);
      const rawList = Array.isArray(resp) ? resp : (resp.versions || []);
      const versions = rawList.map((v) => (typeof v === 'string' ? v : (v.version || v.id || String(v)))).filter(Boolean);
      if (sel) {
        if (versions.length) {
          sel.innerHTML = versions.slice(0, 60).map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('');
        } else {
          sel.innerHTML = `<option value="latest">latest</option><option value="1.21.4">1.21.4</option>`;
        }
      }
    } catch (_) {
      if (sel) {
        sel.innerHTML = `<option value="1.21.4">1.21.4</option><option value="1.21.1">1.21.1</option><option value="1.20.4">1.20.4</option><option value="latest">latest</option>`;
      }
    }
  }

  async function submitCreateServer(event) {
    event.preventDefault();
    const errEl = document.getElementById('ns-create-err');
    const btn = document.getElementById('ns-create-submit');
    if (errEl) errEl.classList.add('hidden');
    if (btn) btn.disabled = true;

    const nodeId = document.getElementById('ns-node-id').value;
    const loader = document.getElementById('ns-loader').value;
    const version = usingCustomVersion
      ? (document.getElementById('ns-version-custom').value.trim() || 'latest')
      : (document.getElementById('ns-version-select').value || 'latest');

    const portVal = Number(document.getElementById('ns-port').value);
    const ramMin = Number(document.getElementById('ns-ram-min').value);
    const ramMax = Number(document.getElementById('ns-ram-max').value);
    const horizonRepo = document.getElementById('ns-horizon-repo')?.value.trim() || null;
    const customExec = document.getElementById('ns-custom-exec')?.value.trim() || null;
    const customArgsRaw = document.getElementById('ns-custom-args')?.value.trim() || '';

    const payload = {
      name: document.getElementById('ns-name').value.trim(),
      loader,
      version,
      port: Number.isFinite(portVal) && portVal > 0 ? portVal : null,
      ram_min_mb: Number.isFinite(ramMin) && ramMin > 0 ? ramMin : null,
      ram_max_mb: Number.isFinite(ramMax) && ramMax > 0 ? ramMax : null,
      accept_eula: Boolean(document.getElementById('ns-eula').checked),
      auto_restart: Boolean(document.getElementById('ns-autorestart').checked),
      horizon_repo: loader === 'horizon' ? horizonRepo : null,
      executable: loader === 'custom' ? customExec : null,
      args: loader === 'custom' && customArgsRaw ? customArgsRaw.split(/\s+/).filter(Boolean) : null,
    };

    try {
      const resp = await window.BackendAPI.createServer(nodeId, payload);
      closeModal();
      showToast(resp.message || `Created server "${payload.name}"`, 'success');
      await refreshFleet();
      if (resp.server && resp.server.server_id) {
        selectServer(`${nodeId}::${resp.server.server_id}`, 'console');
      }
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Failed to create server';
        errEl.classList.remove('hidden');
      }
      if (btn) btn.disabled = false;
    }
  }

  async function submitImportServerZip(event) {
    event.preventDefault();
    const errEl = document.getElementById('imp-err');
    const btn = document.getElementById('imp-submit');
    const progWrap = document.getElementById('imp-progress-wrap');
    const progBar = document.getElementById('imp-progress-bar');
    const progPct = document.getElementById('imp-progress-pct');
    const progLabel = document.getElementById('imp-progress-label');

    if (errEl) errEl.classList.add('hidden');
    if (btn) btn.disabled = true;

    const nodeId = document.getElementById('ns-node-id').value;
    const file = document.getElementById('imp-file').files?.[0];
    if (!file) {
      if (btn) btn.disabled = false;
      return;
    }

    const params = {
      name: document.getElementById('imp-name').value.trim(),
      loader: document.getElementById('imp-loader').value.trim() || undefined,
      version: document.getElementById('imp-version').value.trim() || undefined,
      port: document.getElementById('imp-port').value.trim() || undefined,
    };

    if (progWrap) progWrap.classList.remove('hidden');

    try {
      const resp = await window.BackendAPI.importServerZip(nodeId, params, file, (pct) => {
        if (progBar) progBar.style.width = `${pct}%`;
        if (progPct) progPct.textContent = `${pct}%`;
        if (progLabel) progLabel.textContent = pct < 100 ? `Uploading ${file.name}...` : 'Extracting archive on node...';
      });
      closeModal();
      showToast(resp.message || `Imported server "${params.name}"`, 'success');
      await refreshFleet();
      if (resp.server && resp.server.server_id) {
        selectServer(`${nodeId}::${resp.server.server_id}`, 'startup');
      }
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Import failed';
        errEl.classList.remove('hidden');
      }
      if (btn) btn.disabled = false;
    }
  }

  /* =========================================================================
     14. CTRL+K COMMAND PALETTE
     ========================================================================= */
  function openCommandPalette() {
    state.paletteOpen = true;
    state.paletteIdx = 0;
    const overlay = document.getElementById('palette-overlay');
    const inp = document.getElementById('palette-input');
    if (overlay) overlay.classList.remove('hidden');
    if (inp) {
      inp.value = '';
      inp.focus();
    }
    renderCommandPaletteResults();
  }

  function closeCommandPalette() {
    state.paletteOpen = false;
    const overlay = document.getElementById('palette-overlay');
    if (overlay) overlay.classList.add('hidden');
  }

  function renderCommandPaletteResults() {
    const inp = document.getElementById('palette-input');
    const box = document.getElementById('palette-results');
    if (!inp || !box) return;
    const q = inp.value.trim().toLowerCase();

    const items = [
      { label: 'Fleet Overview', group: 'Navigation', icon: 'layout-grid', run: () => selectOverview() },
      ...state.servers.map((s) => {
        const k = serverKey(s);
        return {
          label: `${s.name} (${s.node_name})`,
          group: 'Servers',
          icon: 'server',
          run: () => selectServer(k, 'console'),
        };
      }),
      { label: 'Add Node to Mesh', group: 'Actions', icon: 'network', run: () => window.openAddNodeModal() },
      { label: 'Start Cross-Node Transfer', group: 'Actions', icon: 'arrow-left-right', run: () => window.openTransferModal() },
      { label: 'Create / Import New Server', group: 'Actions', icon: 'plus-circle', run: () => openNewServerModal() },
    ];

    if (state.activeServerKey) {
      items.push(
        { label: 'Open Console Tab', group: 'Current Server', icon: 'terminal', run: () => selectTab('console') },
        { label: 'Open Performance Tab', group: 'Current Server', icon: 'activity', run: () => selectTab('performance') },
        { label: 'Open File Explorer Tab', group: 'Current Server', icon: 'folder-code', run: () => selectTab('files') },
        { label: 'Open Startup & Config Tab', group: 'Current Server', icon: 'sliders', run: () => selectTab('startup') },
        { label: 'Open Mods / Plugins Tab', group: 'Current Server', icon: 'puzzle', run: () => selectTab('mods') },
        { label: 'Open Players / Info Tab', group: 'Current Server', icon: 'info', run: () => selectTab('info') }
      );
    }

    const filtered = items.filter((it) => !q || it.label.toLowerCase().includes(q) || it.group.toLowerCase().includes(q));
    state.paletteItems = filtered;
    state.paletteIdx = Math.max(0, Math.min(state.paletteIdx, Math.max(0, filtered.length - 1)));

    box.innerHTML = filtered.length ? filtered.map((it, idx) => `
      <button onclick="executePaletteItem(${idx})" class="w-full px-4 py-2 text-left flex items-center justify-between text-xs ${idx === state.paletteIdx ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-300 hover:bg-elevated'}">
        <span class="flex items-center gap-2.5"><i data-lucide="${it.icon}" class="w-3.5 h-3.5"></i>${highlightMatchGreen(it.label, q)}</span>
        <span class="text-[10px] font-mono text-slate-500">${it.group}</span>
      </button>
    `).join('') : `<div class="p-4 text-center text-xs text-slate-500">No matching commands.</div>`;
    lucide.createIcons({ nodes: [box] });
  }

  function executePaletteItem(idx) {
    const it = state.paletteItems[idx];
    closeCommandPalette();
    if (it && typeof it.run === 'function') it.run();
  }

  function handlePaletteKeydown(e) {
    if (e.key === 'Escape') { closeCommandPalette(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.paletteIdx = (state.paletteIdx + 1) % Math.max(1, state.paletteItems.length);
      renderCommandPaletteResults();
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const len = Math.max(1, state.paletteItems.length);
      state.paletteIdx = (state.paletteIdx - 1 + len) % len;
      renderCommandPaletteResults();
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      executePaletteItem(state.paletteIdx);
    }
  }

  /* =========================================================================
     15. GLOBAL SHORTCUTS, MASTER RENDER & BOOTSTRAP
     ========================================================================= */
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      state.paletteOpen ? closeCommandPalette() : openCommandPalette();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      if (state.activeServerKey && state.activeTab === 'files' && typeof window.hasActiveFileOpen === 'function' && window.hasActiveFileOpen()) {
        e.preventDefault();
        window.saveActiveFile();
      }
    }
  });

  function refreshUI() {
    renderServerRail();
    renderHeader();
    renderSubnav();

    if (state.activeServerKey === null) {
      renderOverview();
      return;
    }

    switch (state.activeTab) {
      case 'console': renderConsoleView(); break;
      case 'performance': renderPerformanceView(); break;
      case 'files': window.renderFilesView(); break;
      case 'startup': renderStartupView(); break;
      case 'mods': window.renderModsView(); break;
      case 'info': renderInfoView(); break;
      default: renderConsoleView(); break;
    }
  }

  // Export globals used by inline HTML handlers and sibling view modules
  window.serverKey = serverKey;
  window.getActiveServer = getActiveServer;
  window.escapeHtml = escapeHtml;
  window.formatBytes = formatBytes;
  window.formatUptime = formatUptime;
  window.showToast = showToast;
  window.openModal = openModal;
  window.closeModal = closeModal;
  window.statusBadgeHtml = statusBadgeHtml;
  window.nodeBadgeHtml = nodeBadgeHtml;
  window.refreshFleet = refreshFleet;
  window.refreshUI = refreshUI;
  window.startFastTransferPolling = startFastTransferPolling;

  window.selectOverview = selectOverview;
  window.selectServer = selectServer;
  window.selectTab = selectTab;
  window.handleLogout = handleLogout;
  window.handleRegisterPasskey = handleRegisterPasskey;
  window.triggerPowerAction = triggerPowerAction;
  window.confirmKillServer = confirmKillServer;

  window.connectServerConsole = connectServerConsole;
  window.sendConsoleCommand = sendConsoleCommand;
  window.renderConsoleLogs = renderConsoleLogs;
  window.clearConsoleLogs = clearConsoleLogs;
  window.updateConsoleAutocomplete = updateConsoleAutocomplete;
  window.applyAutocompleteSuggestion = applyAutocompleteSuggestion;
  window.handleConsoleKeydown = handleConsoleKeydown;
  window.handleConsoleSubmit = handleConsoleSubmit;

  window.openNewServerModal = openNewServerModal;
  window.switchNewServerTab = switchNewServerTab;
  window.toggleCustomVersionInput = toggleCustomVersionInput;
  window.handleNewServerLoaderChange = handleNewServerLoaderChange;
  window.submitCreateServer = submitCreateServer;
  window.submitImportServerZip = submitImportServerZip;

  window.getRamBounds = getRamBounds;
  window.renderPerformanceView = renderPerformanceView;
  window.renderStartupView = renderStartupView;

  window.updateStartupDraft = updateStartupDraft;
  window.toggleStartupArgsMode = toggleStartupArgsMode;
  window.saveServerStartupConfig = saveServerStartupConfig;
  window.handleUpdaterLoaderChange = handleUpdaterLoaderChange;
  window.handleUpdaterVersionSelect = handleUpdaterVersionSelect;
  window.handleUpdaterCustomVersionInput = handleUpdaterCustomVersionInput;
  window.submitUpdateServer = submitUpdateServer;
  window.confirmDeleteServerModal = confirmDeleteServerModal;
  window.executeDeleteServer = executeDeleteServer;

  window.openCommandPalette = openCommandPalette;
  window.closeCommandPalette = closeCommandPalette;
  window.renderCommandPaletteResults = renderCommandPaletteResults;
  window.executePaletteItem = executePaletteItem;
  window.handlePaletteKeydown = handlePaletteKeydown;

  window.addEventListener('DOMContentLoaded', async () => {
    try {
      const auth = await window.BackendAPI.getAuthStatus();
      if (auth && auth.authenticated === false) {
        window.location.href = auth.setup_complete ? '/login.html' : '/setup.html';
        return;
      }
      state.auth = auth || { authenticated: true, username: null };
    } catch (_) {
      // BackendAPI redirects on 401
    }

    await refreshFleet({ silent: false });

    const savedKey = sessionStorage.getItem(LAST_SERVER_STORAGE_KEY);
    if (savedKey && findServerByKey(savedKey)) {
      selectServer(savedKey, 'console');
    } else {
      selectOverview();
    }

    setInterval(() => {
      refreshFleet({ silent: true });
    }, 3000);
  });
})();
