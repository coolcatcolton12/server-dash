/**
 * Server Dash — Software Auto-Updater, Startup Config & Danger Zone
 */

import { api } from '../api.js';
import {
  state,
  LOADERS,
  serverKey,
  getActiveServer,
  escapeHtml,
} from '../state.js';
import {
  showToast,
  openModal,
  closeModal,
  refreshIcons,
} from '../ui.js';
import { openTransferModal } from './mesh.js';

function getUpdaterState(srv) {
  const sKey = serverKey(srv);
  if (!state.updater[sKey]) {
    state.updater[sKey] = {
      loader: (srv.loader || 'vanilla').toLowerCase(),
      version: srv.version || 'latest',
      customVersion: '',
      horizonRepo: '',
      loadingVersions: false,
      updating: false,
    };
  }
  return state.updater[sKey];
}

function getStartupDraft(srv) {
  const sKey = serverKey(srv);
  if (!state.startupDrafts[sKey]) {
    state.startupDrafts[sKey] = {
      name: srv.name || '',
      loader: srv.loader || '',
      version: srv.version || '',
      port: srv.port != null ? String(srv.port) : '',
      executable: srv.executable || '',
      argsText: (srv.args || []).join(' '),
      auto_restart: Boolean(srv.auto_restart),
      saving: false,
    };
  }
  return state.startupDrafts[sKey];
}

async function ensureLoaderVersions(loader) {
  if (loader === 'custom') return [];
  if (state.loaderVersions[loader]) return state.loaderVersions[loader];
  try {
    const versions = await api.getLoaderVersions(loader);
    state.loaderVersions[loader] = Array.isArray(versions) ? versions : [];
  } catch {
    state.loaderVersions[loader] = [];
  }
  return state.loaderVersions[loader];
}

function splitShellArgs(str) {
  const out = [];
  const regex = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = regex.exec(str)) !== null) {
    out.push(m[1] ?? m[2] ?? m[3]);
  }
  return out;
}

export async function renderStartupView(container, ctx) {
  const srv = getActiveServer();
  if (!srv) return;

  const sKey = serverKey(srv);
  const upd = getUpdaterState(srv);
  const draft = getStartupDraft(srv);
  const rerender = () => renderStartupView(container, ctx);

  if (upd.loader !== 'custom' && !state.loaderVersions[upd.loader] && !upd.loadingVersions) {
    upd.loadingVersions = true;
    ensureLoaderVersions(upd.loader).then(() => {
      upd.loadingVersions = false;
      if (state.activeServerKey === sKey && state.activeTab === 'startup') rerender();
    });
  }

  const versions = state.loaderVersions[upd.loader] || [];
  const isRunning = srv.status !== 'offline';
  const updaterLoaders = LOADERS.filter((l) => l.id !== 'custom');

  container.innerHTML = `
    <div class="view-scroll fade-in">
      <div class="view-container">
        <!-- Software Auto-Updater -->
        <section class="card" style="display:flex; flex-direction:column; gap:16px;">
          <div class="section-header" style="margin:0;">
            <h2 class="section-title">
              <i data-lucide="arrow-up-circle" width="15" height="15" class="text-accent"></i>
              In-Place Software Auto-Updater
            </h2>
            <span class="text-muted" style="font-size:12px;">Backs up previous binary/JAR to <span class="mono">.bak</span> · Worlds &amp; configs untouched</span>
          </div>

          ${isRunning ? `
            <div style="padding:10px 13px; border-radius:var(--radius-sm); background:var(--warn-dim); border:1px solid rgba(245,158,11,0.35); color:#fde68a; font-size:12.5px;">
              Stop the server before updating its software loader or version.
            </div>
          ` : ''}

          <form id="server-updater-form" class="grid-2" style="align-items:end;">
            <div class="form-group">
              <label class="form-label" for="upd-loader">Server Software</label>
              <select id="upd-loader" class="select">
                ${updaterLoaders.map((l) => `
                  <option value="${l.id}" ${upd.loader === l.id ? 'selected' : ''}>${l.label} — ${l.desc}</option>
                `).join('')}
              </select>
            </div>

            <div class="form-group">
              <label class="form-label" for="upd-version">Target Version</label>
              <select id="upd-version" class="select mono">
                <option value="latest" ${upd.version === 'latest' ? 'selected' : ''}>latest (auto-resolve)</option>
                ${versions.map((v) => `<option value="${escapeHtml(v)}" ${upd.version === v ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}
                <option value="__custom__" ${upd.version === '__custom__' ? 'selected' : ''}>Custom version tag...</option>
              </select>
            </div>

            ${upd.version === '__custom__' ? `
              <div class="form-group">
                <label class="form-label" for="upd-custom-ver">Custom Version</label>
                <input id="upd-custom-ver" class="input mono" type="text" value="${escapeHtml(upd.customVersion)}" placeholder="e.g. 1.21.4 or nightly-..." required />
              </div>
            ` : ''}

            ${upd.loader === 'horizon' ? `
              <div class="form-group">
                <label class="form-label" for="upd-horizon-repo">Horizon GitHub Repo Override (optional)</label>
                <input id="upd-horizon-repo" class="input mono" type="text" value="${escapeHtml(upd.horizonRepo)}" placeholder="Leave blank for official dl.playhorizon.dev" />
              </div>
            ` : ''}

            <div style="grid-column:1 / -1; display:flex; justify-content:flex-end;">
              <button type="submit" class="btn btn-primary" ${isRunning || upd.updating ? 'disabled' : ''}>
                <i data-lucide="download-cloud" width="15" height="15"></i>
                ${upd.updating ? 'Updating Server...' : 'Update Server Software'}
              </button>
            </div>
          </form>
        </section>

        <!-- Launch & Runtime Configuration -->
        <section class="card" style="display:flex; flex-direction:column; gap:16px;">
          <div class="section-header" style="margin:0;">
            <h2 class="section-title">
              <i data-lucide="sliders" width="15" height="15" class="text-info"></i>
              Launch Configuration
            </h2>
            <span class="mono text-muted" style="font-size:11.5px;">${escapeHtml(srv.working_dir || '')}</span>
          </div>

          <form id="startup-config-form" style="display:flex; flex-direction:column; gap:14px;">
            <div class="grid-2">
              <div class="form-group">
                <label class="form-label" for="cfg-name">Server Name</label>
                <input id="cfg-name" class="input" type="text" value="${escapeHtml(draft.name)}" required />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-port">Port</label>
                <input id="cfg-port" class="input mono" type="number" min="1" max="65535" value="${escapeHtml(draft.port)}" placeholder="25565" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-loader">Loader Metadata</label>
                <input id="cfg-loader" class="input mono" type="text" value="${escapeHtml(draft.loader)}" placeholder="fabric / vanilla / horizon" />
              </div>
              <div class="form-group">
                <label class="form-label" for="cfg-version">Version Metadata</label>
                <input id="cfg-version" class="input mono" type="text" value="${escapeHtml(draft.version)}" placeholder="1.21.4" />
              </div>
            </div>

            <div class="form-group">
              <label class="form-label" for="cfg-exec">Executable</label>
              <input id="cfg-exec" class="input mono" type="text" value="${escapeHtml(draft.executable)}" placeholder="java or ./horizon-server" required />
            </div>

            <div class="form-group">
              <label class="form-label" for="cfg-args">Launch Arguments</label>
              <input id="cfg-args" class="input mono" type="text" value="${escapeHtml(draft.argsText)}" placeholder="-Xms2G -Xmx4G -jar server.jar nogui" />
              <span class="form-hint">Space-separated arguments (use quotes for arguments containing spaces).</span>
            </div>

            <label class="checkbox-row">
              <input id="cfg-autorestart" type="checkbox" ${draft.auto_restart ? 'checked' : ''} />
              <span>Auto-restart server if process crashes unexpectedly</span>
            </label>

            <div style="display:flex; justify-content:flex-end; gap:8px;">
              <button type="button" id="cfg-reset-btn" class="btn">Reset</button>
              <button type="submit" class="btn btn-primary" ${draft.saving ? 'disabled' : ''}>
                <i data-lucide="save" width="14" height="14"></i>
                ${draft.saving ? 'Saving...' : 'Save Configuration'}
              </button>
            </div>
          </form>
        </section>

        <!-- Transfer & Danger Zone -->
        <section class="card" style="border-color:rgba(239,68,68,0.28); display:flex; flex-direction:column; gap:14px;">
          <h2 class="section-title text-danger" style="margin:0;">
            <i data-lucide="shield-alert" width="15" height="15"></i>
            Migration &amp; Danger Zone
          </h2>

          <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap; padding-bottom:12px; border-bottom:1px solid var(--border-subtle);">
            <div>
              <div style="font-weight:500;">Transfer Server to Another Node</div>
              <div class="text-muted" style="font-size:12.5px;">Peer-to-peer streaming transfer directly between agent nodes over LAN.</div>
            </div>
            <button type="button" id="btn-transfer-this-server" class="btn" ${state.nodes.length < 2 ? 'disabled' : ''}>
              <i data-lucide="arrow-left-right" width="14" height="14"></i>
              Transfer Server
            </button>
          </div>

          <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; flex-wrap:wrap;">
            <div>
              <div style="font-weight:500;">Delete Server</div>
              <div class="text-muted" style="font-size:12.5px;">Stop and remove this server from <span class="mono">${escapeHtml(srv.node_name)}</span>, optionally deleting its files on disk.</div>
            </div>
            <button type="button" id="btn-delete-this-server" class="btn btn-danger">
              <i data-lucide="trash-2" width="14" height="14"></i>
              Delete Server
            </button>
          </div>
        </section>
      </div>
    </div>
  `;

  refreshIcons(container);

  // Updater bindings
  container.querySelector('#upd-loader')?.addEventListener('change', async (e) => {
    upd.loader = e.target.value;
    upd.version = 'latest';
    await ensureLoaderVersions(upd.loader);
    rerender();
  });

  container.querySelector('#upd-version')?.addEventListener('change', (e) => {
    upd.version = e.target.value;
    rerender();
  });

  container.querySelector('#upd-custom-ver')?.addEventListener('input', (e) => {
    upd.customVersion = e.target.value;
  });

  container.querySelector('#upd-horizon-repo')?.addEventListener('input', (e) => {
    upd.horizonRepo = e.target.value;
  });

  container.querySelector('#server-updater-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const version = upd.version === '__custom__' ? upd.customVersion.trim() : upd.version;
    if (!version) {
      showToast('Enter a target version.', 'warn');
      return;
    }
    upd.updating = true;
    rerender();
    try {
      const res = await api.updateServer(srv.node_id, srv.server_id, {
        loader: upd.loader,
        version,
        horizon_repo: upd.loader === 'horizon' && upd.horizonRepo.trim() ? upd.horizonRepo.trim() : null,
      });
      showToast(res.message || `Updated server to ${res.new_version}`, 'success');
      delete state.startupDrafts[sKey];
      await ctx.refreshFleet();
    } catch (err) {
      showToast(err.message || 'Server update failed', 'error');
    } finally {
      upd.updating = false;
      rerender();
    }
  });

  // Startup config bindings
  container.querySelector('#cfg-reset-btn')?.addEventListener('click', () => {
    delete state.startupDrafts[sKey];
    rerender();
  });

  container.querySelector('#startup-config-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    draft.name = container.querySelector('#cfg-name').value.trim();
    draft.port = container.querySelector('#cfg-port').value.trim();
    draft.loader = container.querySelector('#cfg-loader').value.trim();
    draft.version = container.querySelector('#cfg-version').value.trim();
    draft.executable = container.querySelector('#cfg-exec').value.trim();
    draft.argsText = container.querySelector('#cfg-args').value.trim();
    draft.auto_restart = container.querySelector('#cfg-autorestart').checked;

    draft.saving = true;
    rerender();
    try {
      await api.updateServerConfig(srv.node_id, srv.server_id, {
        name: draft.name || undefined,
        executable: draft.executable || undefined,
        args: splitShellArgs(draft.argsText),
        auto_restart: draft.auto_restart,
        loader: draft.loader || undefined,
        version: draft.version || undefined,
        port: draft.port ? Number(draft.port) : undefined,
      });
      showToast('Launch configuration saved.', 'success');
      delete state.startupDrafts[sKey];
      await ctx.refreshFleet();
    } catch (err) {
      showToast(err.message || 'Failed to save configuration', 'error');
    } finally {
      draft.saving = false;
      rerender();
    }
  });

  // Transfer
  container.querySelector('#btn-transfer-this-server')?.addEventListener('click', () => {
    openTransferModal({
      sourceKey: sKey,
      onStarted: () => ctx.onTransferStarted(),
    });
  });

  // Delete server modal
  container.querySelector('#btn-delete-this-server')?.addEventListener('click', () => {
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title text-danger">Delete "${escapeHtml(srv.name)}"</h3>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
          <i data-lucide="x" width="16" height="16"></i>
        </button>
      </div>
      <div class="modal-body">
        <p style="margin:0; color:var(--text-secondary);">
          This will stop the server (if running) and remove it from <span class="mono">${escapeHtml(srv.node_name)}</span>.
        </p>
        <label class="checkbox-row">
          <input id="del-srv-files" type="checkbox" />
          <span class="text-danger">Also permanently delete all world &amp; server files on disk</span>
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button type="button" id="del-srv-confirm" class="btn btn-danger-solid">Delete Server</button>
      </div>
    `, 'sm', (box) => {
      box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
      box.querySelector('#del-srv-confirm').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget;
        const deleteFiles = box.querySelector('#del-srv-files').checked;
        btn.disabled = true;
        btn.textContent = 'Deleting...';
        try {
          await api.deleteServer(srv.node_id, srv.server_id, deleteFiles);
          showToast(`Deleted server "${srv.name}".`, 'success');
          closeModal();
          ctx.selectOverview();
          await ctx.refreshFleet();
        } catch (err) {
          showToast(err.message || 'Delete failed', 'error');
          btn.disabled = false;
          btn.textContent = 'Delete Server';
        }
      });
    });
  });
}
