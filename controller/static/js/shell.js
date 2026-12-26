/**
 * Server Dash — Application Shell (Server Rail, Top Header, Sub-Navigation, View Router)
 */

import {
  state,
  serverKey,
  getActiveServer,
  serverShortCode,
  escapeHtml,
} from './state.js';
import {
  statusBadgeHtml,
  roleBadgeHtml,
  loaderBadgeHtml,
  statusDotColor,
  confirmDialog,
  refreshIcons,
} from './ui.js';
import { renderOverview, updateOverviewLive } from './views/overview.js';
import { renderConsoleView, disconnectConsole } from './views/console.js';
import { renderPerformanceView, destroyPerformanceCharts, updatePerformanceLive } from './views/performance.js';
import { renderFilesView } from './views/files.js';
import { renderModsView } from './views/mods.js';
import { renderStartupView } from './views/startup.js';

const SERVER_TABS = [
  { id: 'console',     label: 'Console',     icon: 'terminal' },
  { id: 'performance', label: 'Performance', icon: 'activity' },
  { id: 'files',       label: 'Files',       icon: 'folder-tree' },
  { id: 'mods',        label: 'Mods & Modrinth', icon: 'package' },
  { id: 'startup',     label: 'Updates & Config', icon: 'sliders' },
];

export function renderServerRail(ctx) {
  lastRailSig = railSignature();
  const overviewBtn = document.getElementById('btn-overview');
  if (overviewBtn) {
    overviewBtn.classList.toggle('active', state.activeServerKey === null);
  }

  const listEl = document.getElementById('rail-servers');
  if (!listEl) return;

  listEl.innerHTML = state.servers.map((srv) => {
    const key = serverKey(srv);
    const active = state.activeServerKey === key;
    return `
      <button
        type="button"
        class="rail-btn ${active ? 'active' : ''}"
        data-rail-server="${escapeHtml(key)}"
        title="${escapeHtml(srv.name)} (${escapeHtml(srv.node_name)}) — ${escapeHtml(srv.status)}"
      >
        <span>${escapeHtml(serverShortCode(srv.name))}</span>
        <span class="rail-status-dot" style="background:${statusDotColor(srv.status)};"></span>
      </button>
    `;
  }).join('');

  listEl.querySelectorAll('[data-rail-server]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.selectServer(btn.dataset.railServer));
  });
}

export function renderHeader(ctx) {
  lastHeaderSig = headerSignature();
  const header = document.getElementById('top-header');
  if (!header) return;

  const srv = getActiveServer();
  const userControls = `
    <div style="display:flex; align-items:center; gap:6px;">
      <button type="button" class="btn btn-sm btn-ghost" data-hdr-action="palette" title="Command Palette (Ctrl+K)">
        <i data-lucide="search" width="14" height="14"></i>
        <kbd>Ctrl+K</kbd>
      </button>
      <button type="button" class="btn btn-sm" data-hdr-action="passkey" title="Register a WebAuthn Passkey">
        <i data-lucide="fingerprint" width="14" height="14"></i>
        <span>Passkey</span>
      </button>
      <button type="button" class="btn btn-sm btn-ghost" data-hdr-action="logout" title="Sign Out (${escapeHtml(state.auth.username || 'admin')})">
        <i data-lucide="log-out" width="14" height="14"></i>
      </button>
    </div>
  `;

  if (!srv) {
    header.innerHTML = `
      <div class="header-left">
        <i data-lucide="server" width="18" height="18" class="text-accent"></i>
        <h1 class="header-title">Server Dash</h1>
        <span class="header-subtitle">Multi-Node Control Plane</span>
      </div>
      <div class="header-right">
        <button type="button" class="btn btn-sm" data-hdr-action="refresh">
          <i data-lucide="refresh-cw" width="14" height="14"></i>
          Refresh
        </button>
        ${userControls}
      </div>
    `;
  } else {
    const isOffline = srv.status === 'offline';
    const isBusy = srv.status === 'starting' || srv.status === 'stopping';
    header.innerHTML = `
      <div class="header-left" style="overflow:hidden;">
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-hdr-action="overview" title="Back to Fleet Overview">
          <i data-lucide="arrow-left" width="16" height="16"></i>
        </button>
        <div style="display:flex; align-items:center; gap:8px; min-width:0; flex-wrap:wrap;">
          <h1 class="header-title truncate">${escapeHtml(srv.name)}</h1>
          ${statusBadgeHtml(srv.status)}
          ${roleBadgeHtml(srv.node_role, srv.node_name)}
          ${loaderBadgeHtml(srv.loader, srv.version)}
          ${srv.port ? `<span class="mono text-muted" style="font-size:12px;">:${srv.port}</span>` : ''}
        </div>
      </div>

      <div class="header-right">
        <div style="display:flex; align-items:center; gap:6px;">
          ${isOffline ? `
            <button type="button" class="btn btn-sm btn-primary" data-hdr-power="start">
              <i data-lucide="play" width="13" height="13"></i>Start
            </button>
          ` : `
            <button type="button" class="btn btn-sm btn-warn" data-hdr-power="restart" ${isBusy ? 'disabled' : ''}>
              <i data-lucide="rotate-cw" width="13" height="13"></i>Restart
            </button>
            <button type="button" class="btn btn-sm btn-danger" data-hdr-power="stop" ${srv.status === 'stopping' ? 'disabled' : ''}>
              <i data-lucide="square" width="13" height="13"></i>Stop
            </button>
            <button type="button" class="btn btn-sm btn-danger" data-hdr-power="kill" title="Force Kill Process">
              <i data-lucide="skull" width="13" height="13"></i>
            </button>
          `}
        </div>
        ${userControls}
      </div>
    `;
  }

  refreshIcons(header);

  header.querySelectorAll('[data-hdr-action]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.hdrAction;
      if (act === 'overview') ctx.selectOverview();
      if (act === 'refresh') ctx.refreshFleet();
      if (act === 'palette') ctx.openPalette();
      if (act === 'passkey') ctx.registerPasskey();
      if (act === 'logout') ctx.logout();
    });
  });

  if (srv) {
    header.querySelectorAll('[data-hdr-power]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.hdrPower;
        if (action === 'kill') {
          confirmDialog({
            title: `Force Kill "${srv.name}"?`,
            message: 'Force-killing immediately terminates the process without saving chunks. Use Stop whenever possible.',
            confirmLabel: 'Force Kill',
            danger: true,
            onConfirm: () => ctx.powerAction(srv.node_id, srv.server_id, 'kill'),
          });
        } else {
          ctx.powerAction(srv.node_id, srv.server_id, action);
        }
      });
    });
  }
}

export function renderSubnav(ctx) {
  const nav = document.getElementById('server-subnav');
  if (!nav) return;

  const srv = getActiveServer();
  if (!srv) {
    nav.classList.add('hidden');
    nav.innerHTML = '';
    return;
  }

  nav.classList.remove('hidden');
  nav.innerHTML = SERVER_TABS.map((tab) => `
    <button type="button" class="subnav-tab ${state.activeTab === tab.id ? 'active' : ''}" data-subnav-tab="${tab.id}">
      <i data-lucide="${tab.icon}" width="15" height="15"></i>
      <span>${tab.label}</span>
    </button>
  `).join('');

  refreshIcons(nav);
  nav.querySelectorAll('[data-subnav-tab]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.selectTab(btn.dataset.subnavTab));
  });
}

export function renderActiveView(ctx) {
  const main = document.getElementById('main-content');
  if (!main) return;

  const srv = getActiveServer();
  if (!srv) {
    destroyPerformanceCharts();
    disconnectConsole();
    renderOverview(main, ctx);
    return;
  }

  if (state.activeTab !== 'performance') {
    destroyPerformanceCharts();
  }

  switch (state.activeTab) {
    case 'console':
      renderConsoleView(main, ctx);
      break;
    case 'performance':
      renderPerformanceView(main, ctx);
      break;
    case 'files':
      renderFilesView(main, ctx);
      break;
    case 'mods':
      renderModsView(main, ctx);
      break;
    case 'startup':
      renderStartupView(main, ctx);
      break;
    default:
      renderConsoleView(main, ctx);
  }
}

let lastRailSig = null;
let lastHeaderSig = null;

function railSignature() {
  return `${state.activeServerKey || ''}|${state.servers.map((s) => `${serverKey(s)}:${s.name}:${s.status}`).join(',')}`;
}

function headerSignature() {
  const srv = getActiveServer();
  if (!srv) return `overview|${state.auth.username || ''}`;
  return `srv|${serverKey(srv)}|${srv.name}|${srv.status}|${srv.loader || ''}|${srv.version || ''}|${srv.port || ''}|${state.auth.username || ''}`;
}

export function updateLiveViewInPlace(ctx) {
  const rSig = railSignature();
  if (rSig !== lastRailSig) {
    lastRailSig = rSig;
    renderServerRail(ctx);
  }

  const hSig = headerSignature();
  if (hSig !== lastHeaderSig) {
    lastHeaderSig = hSig;
    renderHeader(ctx);
  }

  const srv = getActiveServer();
  if (!srv) {
    const main = document.getElementById('main-content');
    if (main) updateOverviewLive(main, ctx);
    return;
  }

  if (state.activeTab === 'performance') {
    updatePerformanceLive(srv);
  }
}
