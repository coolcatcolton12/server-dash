/**
 * Server Dash — Automatic Server Creation & Configuration Wizard + Zip Import
 * Supports Vanilla, Fabric, Forge, NeoForge, Horizon, Paper, and Custom.
 */

import { api } from '../api.js';
import { state, LOADERS, escapeHtml } from '../state.js';
import { openModal, closeModal, showToast, refreshIcons } from '../ui.js';

async function loadVersionsFor(loader) {
  if (loader === 'custom') return [];
  if (state.loaderVersions[loader]) return state.loaderVersions[loader];
  try {
    const list = await api.getLoaderVersions(loader);
    state.loaderVersions[loader] = Array.isArray(list) ? list : [];
  } catch {
    state.loaderVersions[loader] = [];
  }
  return state.loaderVersions[loader];
}

export function openCreateServerModal({ prefillNodeId = null, onCreated } = {}) {
  const onlineNodes = state.nodes.filter((n) => n.online);
  if (onlineNodes.length === 0) {
    showToast('At least one online node is required to create a server.', 'warn');
    return;
  }

  let activeTab = 'auto'; // 'auto' | 'import'
  let selectedLoader = 'vanilla';
  const defaultNodeId = prefillNodeId && onlineNodes.some((n) => n.id === prefillNodeId)
    ? prefillNodeId
    : onlineNodes[0].id;

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">
        <i data-lucide="plus-circle" width="18" height="18" class="text-accent"></i>
        Create or Import Server
      </h3>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
        <i data-lucide="x" width="16" height="16"></i>
      </button>
    </div>

    <div style="padding:12px 20px 0; border-bottom:1px solid var(--border-subtle); background:var(--bg-panel-alt);">
      <div class="tab-pills" style="margin-bottom:12px;">
        <button type="button" class="tab-pill active" data-wiz-tab="auto">Auto-Install Wizard</button>
        <button type="button" class="tab-pill" data-wiz-tab="import">Import .zip Archive</button>
      </div>
    </div>

    <!-- TAB 1: AUTO-INSTALL WIZARD -->
    <form id="wizard-auto-form">
      <div class="modal-body">
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="wiz-node">Target Node</label>
            <select id="wiz-node" class="select" required>
              ${onlineNodes.map((n) => `
                <option value="${escapeHtml(n.id)}" ${n.id === defaultNodeId ? 'selected' : ''}>
                  ${escapeHtml(n.name)} (${n.disk_free_gb ? `${n.disk_free_gb.toFixed(1)} GB free` : 'Online'})
                </option>
              `).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="wiz-name">Server Name</label>
            <input id="wiz-name" class="input" type="text" placeholder="Survival SMP" required />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Server Software</label>
          <div id="wiz-loader-grid" class="loader-grid">
            ${LOADERS.map((l) => `
              <button type="button" class="loader-card ${l.id === selectedLoader ? 'active' : ''}" data-pick-loader="${l.id}">
                <span class="loader-card-title">${escapeHtml(l.label)}</span>
                <span class="loader-card-desc">${escapeHtml(l.desc)}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="wiz-version">Version</label>
            <select id="wiz-version" class="select mono">
              <option value="latest">latest (recommended)</option>
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="wiz-port">Server Port</label>
            <input id="wiz-port" class="input mono" type="number" min="1024" max="65535" value="25565" />
          </div>
        </div>

        <div id="wiz-custom-ver-wrap" class="form-group hidden">
          <label class="form-label" for="wiz-custom-ver">Custom Version Tag</label>
          <input id="wiz-custom-ver" class="input mono" type="text" placeholder="e.g. 1.21.4 or nightly-2026-12-25-..." />
        </div>

        <div id="wiz-ram-wrap" class="grid-2">
          <div class="form-group">
            <label class="form-label" for="wiz-ram-min">Min RAM (MB)</label>
            <input id="wiz-ram-min" class="input mono" type="number" min="256" step="256" value="1024" />
          </div>
          <div class="form-group">
            <label class="form-label" for="wiz-ram-max">Max RAM (MB)</label>
            <input id="wiz-ram-max" class="input mono" type="number" min="512" step="512" value="4096" />
          </div>
        </div>

        <div id="wiz-horizon-wrap" class="form-group hidden">
          <label class="form-label" for="wiz-horizon-repo">Horizon GitHub Repo Override (optional)</label>
          <input id="wiz-horizon-repo" class="input mono" type="text" placeholder="Leave blank for official dl.playhorizon.dev builds" />
          <span class="form-hint">Horizon downloads the native Rust binary for the target node's OS/arch and auto-configures executable permissions &amp; config.</span>
        </div>

        <div id="wiz-custom-exec-wrap" class="grid-2 hidden">
          <div class="form-group">
            <label class="form-label" for="wiz-exec">Executable</label>
            <input id="wiz-exec" class="input mono" type="text" placeholder="./server-binary or java" />
          </div>
          <div class="form-group">
            <label class="form-label" for="wiz-args">Arguments</label>
            <input id="wiz-args" class="input mono" type="text" placeholder="-jar server.jar nogui" />
          </div>
        </div>

        <div style="display:flex; gap:18px; flex-wrap:wrap;">
          <label class="checkbox-row">
            <input id="wiz-eula" type="checkbox" checked />
            <span>Accept Minecraft EULA automatically</span>
          </label>
          <label class="checkbox-row">
            <input id="wiz-autorestart" type="checkbox" />
            <span>Auto-restart on crash</span>
          </label>
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button id="wiz-auto-submit" type="submit" class="btn btn-primary">
          <i data-lucide="download" width="14" height="14"></i>
          Install &amp; Configure Server
        </button>
      </div>
    </form>

    <!-- TAB 2: IMPORT .ZIP -->
    <form id="wizard-import-form" class="hidden">
      <div class="modal-body">
        <div class="grid-2">
          <div class="form-group">
            <label class="form-label" for="imp-node">Target Node</label>
            <select id="imp-node" class="select" required>
              ${onlineNodes.map((n) => `
                <option value="${escapeHtml(n.id)}" ${n.id === defaultNodeId ? 'selected' : ''}>${escapeHtml(n.name)}</option>
              `).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="imp-name">Server Name</label>
            <input id="imp-name" class="input" type="text" placeholder="Imported World" required />
          </div>
          <div class="form-group">
            <label class="form-label" for="imp-loader">Loader (optional, auto-detected)</label>
            <select id="imp-loader" class="select">
              <option value="">Auto-detect</option>
              ${LOADERS.map((l) => `<option value="${l.id}">${l.label}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label" for="imp-port">Port (optional)</label>
            <input id="imp-port" class="input mono" type="number" min="1024" max="65535" placeholder="25565" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label" for="imp-file">Server Archive (.zip)</label>
          <input id="imp-file" class="input" type="file" accept=".zip" required />
          <span class="form-hint">Streams directly to the node and auto-detects executable (horizon-server, fabric, paper, forge, server.jar).</span>
        </div>

        <div id="imp-progress-wrap" class="metric-bar-row hidden">
          <div class="metric-bar-head"><span>Uploading &amp; extracting...</span><span id="imp-progress-pct" class="mono">0%</span></div>
          <div class="progress-track"><div id="imp-progress-fill" class="progress-fill" style="width:0%;"></div></div>
        </div>
      </div>

      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button id="wiz-import-submit" type="submit" class="btn btn-primary">
          <i data-lucide="upload" width="14" height="14"></i>
          Import Server
        </button>
      </div>
    </form>
  `, 'lg', (box) => {
    box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));

    const autoForm = box.querySelector('#wizard-auto-form');
    const importForm = box.querySelector('#wizard-import-form');
    const verSel = box.querySelector('#wiz-version');
    const customVerWrap = box.querySelector('#wiz-custom-ver-wrap');
    const ramWrap = box.querySelector('#wiz-ram-wrap');
    const horizonWrap = box.querySelector('#wiz-horizon-wrap');
    const customExecWrap = box.querySelector('#wiz-custom-exec-wrap');

    // Switch wizard tabs
    box.querySelectorAll('[data-wiz-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.wizTab;
        box.querySelectorAll('[data-wiz-tab]').forEach((b) => b.classList.toggle('active', b === btn));
        autoForm.classList.toggle('hidden', activeTab !== 'auto');
        importForm.classList.toggle('hidden', activeTab !== 'import');
      });
    });

    async function refreshVersionOptions(loader) {
      ramWrap.classList.toggle('hidden', loader === 'horizon' || loader === 'custom');
      horizonWrap.classList.toggle('hidden', loader !== 'horizon');
      customExecWrap.classList.toggle('hidden', loader !== 'custom');

      if (loader === 'custom') {
        verSel.innerHTML = `<option value="custom">custom</option>`;
        customVerWrap.classList.add('hidden');
        return;
      }

      verSel.innerHTML = `<option value="latest">Loading versions...</option>`;
      const list = await loadVersionsFor(loader);
      verSel.innerHTML = [
        `<option value="latest">latest (recommended)</option>`,
        ...list.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`),
        `<option value="__custom__">Custom version...</option>`,
      ].join('');
      customVerWrap.classList.add('hidden');
    }

    // Loader card clicks
    box.querySelectorAll('[data-pick-loader]').forEach((card) => {
      card.addEventListener('click', () => {
        selectedLoader = card.dataset.pickLoader;
        box.querySelectorAll('[data-pick-loader]').forEach((c) => c.classList.toggle('active', c === card));
        refreshVersionOptions(selectedLoader);
      });
    });

    verSel.addEventListener('change', () => {
      customVerWrap.classList.toggle('hidden', verSel.value !== '__custom__');
    });

    refreshVersionOptions(selectedLoader);

    // Auto-install submit
    autoForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nodeId = box.querySelector('#wiz-node').value;
      const name = box.querySelector('#wiz-name').value.trim();
      const version = verSel.value === '__custom__'
        ? box.querySelector('#wiz-custom-ver').value.trim()
        : verSel.value;
      const port = Number(box.querySelector('#wiz-port').value) || 25565;
      const ramMin = Number(box.querySelector('#wiz-ram-min').value) || 1024;
      const ramMax = Number(box.querySelector('#wiz-ram-max').value) || 4096;
      const accept_eula = box.querySelector('#wiz-eula').checked;
      const auto_restart = box.querySelector('#wiz-autorestart').checked;
      const horizonRepo = box.querySelector('#wiz-horizon-repo').value.trim();
      const customExec = box.querySelector('#wiz-exec').value.trim();
      const customArgs = box.querySelector('#wiz-args').value.trim();

      if (!name || !version) {
        showToast('Server name and version are required.', 'warn');
        return;
      }

      const payload = {
        name,
        loader: selectedLoader,
        version,
        port,
        accept_eula,
        auto_restart,
      };

      if (selectedLoader !== 'horizon' && selectedLoader !== 'custom') {
        payload.ram_min_mb = ramMin;
        payload.ram_max_mb = Math.max(ramMin, ramMax);
      }
      if (selectedLoader === 'horizon' && horizonRepo) {
        payload.horizon_repo = horizonRepo;
      }
      if (selectedLoader === 'custom') {
        if (customExec) payload.executable = customExec;
        if (customArgs) payload.args = customArgs.split(/\s+/).filter(Boolean);
      }

      const submitBtn = box.querySelector('#wiz-auto-submit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Installing (downloading)...';

      try {
        const res = await api.createServer(nodeId, payload);
        showToast(res.message || `Server "${name}" created!`, 'success', 5500);
        closeModal();
        if (typeof onCreated === 'function') {
          await onCreated(nodeId, res.server?.server_id);
        }
      } catch (err) {
        showToast(err.message || 'Server provisioning failed', 'error', 6000);
        submitBtn.disabled = false;
        submitBtn.innerHTML = `<i data-lucide="download" width="14" height="14"></i> Install &amp; Configure Server`;
        refreshIcons(submitBtn);
      }
    });

    // Import .zip submit
    importForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const nodeId = box.querySelector('#imp-node').value;
      const name = box.querySelector('#imp-name').value.trim();
      const loader = box.querySelector('#imp-loader').value;
      const port = box.querySelector('#imp-port').value.trim();
      const file = box.querySelector('#imp-file').files?.[0];

      if (!name || !file) return;

      const submitBtn = box.querySelector('#wiz-import-submit');
      const progWrap = box.querySelector('#imp-progress-wrap');
      const progPct = box.querySelector('#imp-progress-pct');
      const progFill = box.querySelector('#imp-progress-fill');

      submitBtn.disabled = true;
      submitBtn.textContent = 'Importing...';
      progWrap.classList.remove('hidden');

      try {
        const res = await api.importServerZip(
          nodeId,
          { name, loader: loader || undefined, port: port || undefined },
          file,
          (pct) => {
            progPct.textContent = `${pct}%`;
            progFill.style.width = `${pct}%`;
          }
        );
        showToast(res.message || `Imported server "${name}"`, 'success');
        closeModal();
        if (typeof onCreated === 'function') {
          await onCreated(nodeId, res.server?.server_id);
        }
      } catch (err) {
        showToast(err.message || 'Import failed', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Import Server';
      }
    });
  });
}
