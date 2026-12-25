/**
 * Server Dash — Main Application Bootstrapper & Event Controller
 */

import { api } from './api.js';
import {
  state,
  serverKey,
  getActiveServer,
  recordTelemetrySample,
} from './state.js';
import {
  showToast,
  closeModal,
  openCommandPalette,
  closeCommandPalette,
  registerPaletteProvider,
  initGlobalOverlays,
  refreshIcons,
} from './ui.js';
import {
  renderServerRail,
  renderHeader,
  renderSubnav,
  renderActiveView,
  updateLiveViewInPlace,
} from './shell.js';
import { openCreateServerModal } from './views/create-server.js';
import { openAddNodeModal, openTransferModal } from './views/mesh.js';
import { closeFileContextMenu, hasActiveFileOpen, saveActiveFile } from './views/files.js';

let fleetPollTimer = null;
let fastTransferTimer = null;

function stopFastTransferPolling() {
  if (fastTransferTimer) {
    clearInterval(fastTransferTimer);
    fastTransferTimer = null;
  }
}

function startFastTransferPolling() {
  if (fastTransferTimer) return;
  fastTransferTimer = setInterval(async () => {
    try {
      const transfers = await api.getTransfers();
      state.transfers = Array.isArray(transfers) ? transfers : [];
      const anyActive = state.transfers.some((t) => t.state === 'queued' || t.state === 'running');
      if (!anyActive) {
        stopFastTransferPolling();
        await refreshFleet({ silent: true });
      } else if (!state.activeServerKey) {
        updateLiveViewInPlace(ctx);
      }
    } catch { /* ignore transient poll errors */ }
  }, 1500);
}

async function refreshFleet({ silent = false } = {}) {
  try {
    const [nodes, servers, transfers] = await Promise.all([
      api.getNodes(),
      api.getServers(),
      api.getTransfers().catch(() => []),
    ]);

    state.nodes = Array.isArray(nodes) ? nodes : [];
    state.servers = Array.isArray(servers) ? servers : [];
    state.transfers = Array.isArray(transfers) ? transfers : [];
    state.fleetLoading = false;
    state.fleetError = null;

    recordTelemetrySample(state.servers);

    if (state.activeServerKey && !getActiveServer()) {
      state.activeServerKey = null;
    }

    if (state.transfers.some((t) => t.state === 'queued' || t.state === 'running')) {
      startFastTransferPolling();
    }

    if (silent) {
      updateLiveViewInPlace(ctx);
    } else {
      renderAll();
    }
  } catch (err) {
    state.fleetLoading = false;
    state.fleetError = err.message || 'Failed to load fleet status';
    if (!silent) {
      showToast(state.fleetError, 'error');
      renderAll();
    }
  }
}

function renderAll() {
  renderServerRail(ctx);
  renderHeader(ctx);
  renderSubnav(ctx);
  renderActiveView(ctx);
}

const ctx = {
  refreshFleet,

  selectOverview() {
    state.activeServerKey = null;
    renderAll();
  },

  selectServer(key, tab = null) {
    state.activeServerKey = key;
    if (tab) state.activeTab = tab;
    renderAll();
  },

  selectTab(tab) {
    if (state.activeTab === tab) return;
    state.activeTab = tab;
    renderSubnav(ctx);
    renderActiveView(ctx);
  },

  async powerAction(nodeId, serverId, action) {
    try {
      const res = await api.powerAction(nodeId, serverId, action);
      showToast(`Power action "${action}" sent (${res.status || 'ok'}).`, 'success');
      await refreshFleet({ silent: true });
    } catch (err) {
      showToast(err.message || `Failed to ${action} server`, 'error');
    }
  },

  openCreateServerModal(prefillNodeId = null) {
    openCreateServerModal({
      prefillNodeId,
      onCreated: async (nodeId, serverId) => {
        await refreshFleet({ silent: true });
        if (nodeId && serverId) {
          ctx.selectServer(`${nodeId}::${serverId}`, 'console');
        } else {
          renderAll();
        }
      },
    });
  },

  async onTransferStarted() {
    startFastTransferPolling();
    await refreshFleet({ silent: true });
  },

  openPalette() {
    openCommandPalette();
  },

  async registerPasskey() {
    try {
      const res = await api.registerPasskey();
      showToast(`Registered passkey: ${res.name || 'Success'}`, 'success');
    } catch (err) {
      showToast(err.message || 'Passkey registration failed', 'error');
    }
  },

  async logout() {
    try {
      await api.logout();
    } finally {
      window.location.href = '/login.html';
    }
  },
};

function buildPaletteItems() {
  const items = [
    { icon: 'layout-grid', label: 'Fleet Overview', hint: 'Navigation', run: () => ctx.selectOverview() },
    { icon: 'plus-circle', label: 'Create / Import Server', hint: 'Wizard', run: () => ctx.openCreateServerModal() },
    { icon: 'network', label: 'Add Mesh Node', hint: 'Mesh', run: () => openAddNodeModal({ onSuccess: () => refreshFleet() }) },
    { icon: 'arrow-left-right', label: 'Transfer Server / Files Between Nodes', hint: 'Transfer', run: () => openTransferModal({ onStarted: () => ctx.onTransferStarted() }) },
    { icon: 'fingerprint', label: 'Register WebAuthn Passkey', hint: 'Security', run: () => ctx.registerPasskey() },
  ];

  for (const srv of state.servers) {
    const key = serverKey(srv);
    items.push({
      icon: 'server',
      label: `${srv.name} (${srv.node_name})`,
      hint: `${srv.status} · Console`,
      run: () => ctx.selectServer(key, 'console'),
    });
    items.push({
      icon: 'folder-tree',
      label: `${srv.name} — File Explorer`,
      hint: srv.node_name,
      run: () => ctx.selectServer(key, 'files'),
    });
    items.push({
      icon: 'package',
      label: `${srv.name} — Mods & Modrinth`,
      hint: srv.node_name,
      run: () => ctx.selectServer(key, 'mods'),
    });
  }

  return items;
}

function bindStaticShellButtons() {
  document.getElementById('btn-overview')?.addEventListener('click', () => ctx.selectOverview());
  document.getElementById('btn-palette')?.addEventListener('click', () => openCommandPalette());
  document.getElementById('btn-create-server')?.addEventListener('click', () => ctx.openCreateServerModal());

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#file-context-menu')) {
      closeFileContextMenu();
    }
  });

  document.addEventListener('keydown', (e) => {
    const isMod = e.ctrlKey || e.metaKey;
    if (isMod && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.paletteOpen) closeCommandPalette();
      else openCommandPalette();
      return;
    }
    if (isMod && e.key.toLowerCase() === 's') {
      if (state.activeServerKey && state.activeTab === 'files' && hasActiveFileOpen()) {
        e.preventDefault();
        saveActiveFile();
      }
      return;
    }
    if (e.key === 'Escape') {
      closeFileContextMenu();
      if (state.paletteOpen) closeCommandPalette();
      else closeModal();
    }
  });
}

async function bootstrap() {
  refreshIcons();
  initGlobalOverlays();
  registerPaletteProvider(buildPaletteItems);
  bindStaticShellButtons();

  try {
    const auth = await api.getAuthStatus();
    if (!auth.setup_complete) {
      window.location.href = '/setup.html';
      return;
    }
    if (!auth.authenticated) {
      window.location.href = '/login.html';
      return;
    }
    state.auth.authenticated = true;
    state.auth.username = auth.username || 'admin';
  } catch {
    // Middleware handles redirect if unauthenticated
  }

  renderAll();
  await refreshFleet();

  fleetPollTimer = setInterval(() => {
    if (document.visibilityState === 'visible') {
      refreshFleet({ silent: true });
    }
  }, 4000);
}

document.addEventListener('DOMContentLoaded', bootstrap);
