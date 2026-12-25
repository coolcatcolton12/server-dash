/**
 * Server Dash — Live WebSocket Console with History & Command Autocomplete
 */

import { api } from '../api.js';
import {
  state,
  serverKey,
  getActiveServer,
  escapeHtml,
  MAX_CONSOLE_LINES,
} from '../state.js';
import { showToast, refreshIcons } from '../ui.js';

const MC_COMMANDS = [
  { cmd: 'say ', desc: 'Broadcast a message to all players' },
  { cmd: 'list', desc: 'List connected players' },
  { cmd: 'stop', desc: 'Gracefully stop the server' },
  { cmd: 'save-all', desc: 'Flush world data to disk' },
  { cmd: 'whitelist list', desc: 'Show whitelisted players' },
  { cmd: 'whitelist add ', desc: 'Add a player to the whitelist' },
  { cmd: 'whitelist remove ', desc: 'Remove a player from the whitelist' },
  { cmd: 'op ', desc: 'Grant operator privileges' },
  { cmd: 'deop ', desc: 'Revoke operator privileges' },
  { cmd: 'kick ', desc: 'Kick a player from the server' },
  { cmd: 'ban ', desc: 'Ban a player from the server' },
  { cmd: 'pardon ', desc: 'Unban a player' },
  { cmd: 'gamemode survival ', desc: 'Set player gamemode to survival' },
  { cmd: 'gamemode creative ', desc: 'Set player gamemode to creative' },
  { cmd: 'time set day', desc: 'Set world time to morning' },
  { cmd: 'weather clear', desc: 'Clear the weather' },
  { cmd: 'gamerule keepInventory true', desc: 'Enable keepInventory gamerule' },
  { cmd: 'tps', desc: 'Display server ticks per second' },
];

let reconnectTimer = null;
let acSelected = 0;

function stripAnsi(str) {
  return String(str || '').replace(/\x1b\[[0-9;]*[a-zA-Z]/g, '');
}

function classifyLogLine(line) {
  const clean = stripAnsi(line);
  if (/(\bERROR\b|\bFATAL\b|\bException\b|Caused by:)/i.test(clean)) return 'level-error';
  if (/(\bWARN\b|\bWARNING\b)/i.test(clean)) return 'level-warn';
  return 'level-info';
}

function appendEntry(sKey, entry) {
  if (!state.consoleLogs[sKey]) state.consoleLogs[sKey] = [];
  const arr = state.consoleLogs[sKey];
  arr.push(entry);
  if (arr.length > MAX_CONSOLE_LINES) arr.splice(0, arr.length - MAX_CONSOLE_LINES);

  if (state.activeServerKey === sKey && state.activeTab === 'console') {
    renderConsoleLogLines();
  }
}

export function disconnectConsole() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (state.consoleWs) {
    try {
      state.consoleWs.onclose = null;
      state.consoleWs.close();
    } catch { /* ignore */ }
    state.consoleWs = null;
  }
  state.consoleWsKey = null;
  state.consoleWsState = 'disconnected';
}

export function connectConsole(srv, { onStatusUpdate } = {}) {
  const sKey = serverKey(srv);
  if (state.consoleWs && state.consoleWsKey === sKey && state.consoleWs.readyState <= WebSocket.OPEN) {
    return;
  }

  disconnectConsole();
  state.consoleWsKey = sKey;
  state.consoleWsState = 'connecting';
  updateWsBadge();

  if (!state.consoleLogs[sKey]) {
    state.consoleLogs[sKey] = [];
  }

  const ws = api.openConsoleWS(srv.node_id, srv.server_id, {
    onOpen: () => {
      state.consoleWsState = 'connected';
      updateWsBadge();
    },
    onMessage: (msg) => {
      if (msg.type === 'log') {
        const clean = stripAnsi(msg.line);
        appendEntry(sKey, { text: clean, cls: classifyLogLine(clean) });
      } else if (msg.type === 'status') {
        appendEntry(sKey, { text: `[system] Server status changed to: ${msg.status}`, cls: 'level-system' });
        if (typeof onStatusUpdate === 'function') onStatusUpdate(msg.status);
      } else if (msg.type === 'error') {
        appendEntry(sKey, { text: `[error] ${msg.message}`, cls: 'level-error' });
      }
    },
    onClose: () => {
      if (state.consoleWsKey !== sKey) return;
      state.consoleWsState = 'disconnected';
      updateWsBadge();
      if (state.activeServerKey === sKey) {
        reconnectTimer = setTimeout(() => {
          const active = getActiveServer();
          if (active && serverKey(active) === sKey) {
            connectConsole(active, { onStatusUpdate });
          }
        }, 3000);
      }
    },
  });

  state.consoleWs = ws;
}

function updateWsBadge() {
  const el = document.getElementById('console-ws-badge');
  if (!el) return;
  if (state.consoleWsState === 'connected') {
    el.className = 'badge badge-running';
    el.innerHTML = `<span class="badge-dot pulse-dot"></span>Live Stream`;
  } else if (state.consoleWsState === 'connecting') {
    el.className = 'badge badge-warn';
    el.innerHTML = `<span class="badge-dot pulse-dot"></span>Connecting`;
  } else {
    el.className = 'badge badge-offline';
    el.innerHTML = `<span class="badge-dot"></span>Disconnected`;
  }
}

function renderConsoleLogLines() {
  const out = document.getElementById('console-output');
  const srv = getActiveServer();
  if (!out || !srv) return;

  const sKey = serverKey(srv);
  const logs = state.consoleLogs[sKey] || [];
  const q = state.consoleFilter.trim().toLowerCase();
  const filtered = q ? logs.filter((l) => l.text.toLowerCase().includes(q)) : logs;

  if (filtered.length === 0) {
    out.innerHTML = `<div class="text-muted" style="padding:8px 0;">${
      q ? 'No log lines match the filter.' : 'Waiting for console output...'
    }</div>`;
    return;
  }

  out.innerHTML = filtered
    .map((entry) => `<div class="console-line ${entry.cls}">${escapeHtml(entry.text)}</div>`)
    .join('');

  if (state.consoleAutoScroll) {
    out.scrollTop = out.scrollHeight;
  }
}

function sendCommand(rawCmd) {
  const cmd = String(rawCmd || '').trim();
  const srv = getActiveServer();
  if (!cmd || !srv) return;

  if (!state.consoleWs || state.consoleWs.readyState !== WebSocket.OPEN) {
    showToast('Console WebSocket is not connected.', 'warn');
    return;
  }

  state.consoleWs.send(JSON.stringify({ type: 'command', command: cmd }));
  appendEntry(serverKey(srv), { text: `> ${cmd}`, cls: 'level-cmd' });

  if (state.consoleHistory[state.consoleHistory.length - 1] !== cmd) {
    state.consoleHistory.push(cmd);
    if (state.consoleHistory.length > 100) state.consoleHistory.shift();
  }
  state.consoleHistoryIdx = state.consoleHistory.length;
}

export function renderConsoleView(container, ctx) {
  const srv = getActiveServer();
  if (!srv) return;

  connectConsole(srv, {
    onStatusUpdate: () => ctx.refreshFleet({ silent: true }),
  });

  container.innerHTML = `
    <div class="console-shell fade-in">
      <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:8px;">
          <span id="console-ws-badge" class="badge badge-offline"><span class="badge-dot"></span>Disconnected</span>
          <input
            id="console-filter-input"
            type="text"
            class="input input-sm"
            style="width:220px;"
            placeholder="Filter logs..."
            value="${escapeHtml(state.consoleFilter)}"
          />
        </div>
        <div style="display:flex; align-items:center; gap:8px;">
          <label class="checkbox-row" style="font-size:12.5px; color:var(--text-secondary);">
            <input id="console-autoscroll" type="checkbox" ${state.consoleAutoScroll ? 'checked' : ''} />
            <span>Auto-scroll</span>
          </label>
          <button type="button" id="console-clear-btn" class="btn btn-sm">
            <i data-lucide="eraser" width="14" height="14"></i>
            Clear
          </button>
          <button type="button" id="console-reconnect-btn" class="btn btn-sm">
            <i data-lucide="refresh-cw" width="14" height="14"></i>
            Reconnect
          </button>
        </div>
      </div>

      <div class="console-box">
        <div id="console-output" class="console-output"></div>

        <form id="console-form" class="console-input-bar">
          <div id="console-ac" class="console-autocomplete hidden"></div>
          <span class="mono text-accent" style="font-weight:700;">&gt;</span>
          <input
            id="console-cmd-input"
            type="text"
            autocomplete="off"
            placeholder="Send a command to server stdin (e.g. list, say hello, save-all)..."
            style="flex:1; background:transparent; border:none; outline:none; color:var(--text-primary); font-family:var(--font-mono); font-size:13px;"
          />
          <button type="submit" class="btn btn-sm btn-primary">Send</button>
        </form>
      </div>
    </div>
  `;

  refreshIcons(container);
  updateWsBadge();
  renderConsoleLogLines();

  const outEl = container.querySelector('#console-output');
  const filterEl = container.querySelector('#console-filter-input');
  const autoScrollEl = container.querySelector('#console-autoscroll');
  const cmdInput = container.querySelector('#console-cmd-input');
  const acBox = container.querySelector('#console-ac');

  outEl.addEventListener('scroll', () => {
    const atBottom = outEl.scrollHeight - outEl.scrollTop - outEl.clientHeight < 28;
    if (state.consoleAutoScroll !== atBottom) {
      state.consoleAutoScroll = atBottom;
      autoScrollEl.checked = atBottom;
    }
  });

  autoScrollEl.addEventListener('change', () => {
    state.consoleAutoScroll = autoScrollEl.checked;
    if (state.consoleAutoScroll) outEl.scrollTop = outEl.scrollHeight;
  });

  filterEl.addEventListener('input', () => {
    state.consoleFilter = filterEl.value;
    renderConsoleLogLines();
  });

  container.querySelector('#console-clear-btn').addEventListener('click', () => {
    state.consoleLogs[serverKey(srv)] = [];
    renderConsoleLogLines();
  });

  container.querySelector('#console-reconnect-btn').addEventListener('click', () => {
    disconnectConsole();
    connectConsole(srv, { onStatusUpdate: () => ctx.refreshFleet({ silent: true }) });
  });

  function getMatches() {
    const val = cmdInput.value.trimStart().toLowerCase();
    if (!val) return [];
    return MC_COMMANDS.filter((c) => c.cmd.toLowerCase().startsWith(val) && c.cmd.toLowerCase() !== val).slice(0, 6);
  }

  function renderAc() {
    const matches = getMatches();
    if (!matches.length) {
      acBox.classList.add('hidden');
      acBox.innerHTML = '';
      return;
    }
    if (acSelected >= matches.length) acSelected = 0;
    acBox.classList.remove('hidden');
    acBox.innerHTML = matches.map((m, idx) => `
      <button type="button" class="palette-item ${idx === acSelected ? 'selected' : ''}" data-ac-cmd="${escapeHtml(m.cmd)}" style="padding:6px 10px;">
        <span class="mono" style="font-size:12.5px;">${escapeHtml(m.cmd)}</span>
        <span class="text-muted" style="font-size:11.5px;">${escapeHtml(m.desc)}</span>
      </button>
    `).join('');
    acBox.querySelectorAll('[data-ac-cmd]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => {
        e.preventDefault();
        cmdInput.value = btn.dataset.acCmd;
        acBox.classList.add('hidden');
        cmdInput.focus();
      });
    });
  }

  cmdInput.addEventListener('input', () => {
    acSelected = 0;
    renderAc();
  });

  cmdInput.addEventListener('keydown', (e) => {
    const matches = getMatches();
    if (!acBox.classList.contains('hidden') && matches.length) {
      if (e.key === 'Tab') {
        e.preventDefault();
        cmdInput.value = matches[acSelected].cmd;
        acBox.classList.add('hidden');
        return;
      }
      if (e.key === 'Escape') {
        acBox.classList.add('hidden');
        return;
      }
    }

    if (e.key === 'ArrowUp') {
      if (state.consoleHistory.length === 0) return;
      e.preventDefault();
      state.consoleHistoryIdx = Math.max(0, state.consoleHistoryIdx - 1);
      cmdInput.value = state.consoleHistory[state.consoleHistoryIdx] || '';
    } else if (e.key === 'ArrowDown') {
      if (state.consoleHistory.length === 0) return;
      e.preventDefault();
      state.consoleHistoryIdx = Math.min(state.consoleHistory.length, state.consoleHistoryIdx + 1);
      cmdInput.value = state.consoleHistory[state.consoleHistoryIdx] || '';
    }
  });

  container.querySelector('#console-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const cmd = cmdInput.value;
    if (!cmd.trim()) return;
    sendCommand(cmd);
    cmdInput.value = '';
    acBox.classList.add('hidden');
  });
}
