/**
 * Server Dash — Modrinth Browser, 1-Click Installer & Mod Auto-Updater
 */

import { api } from '../api.js';
import {
  state,
  serverKey,
  getActiveServer,
  escapeHtml,
  formatBytes,
  formatDownloads,
} from '../state.js';
import { showToast, confirmDialog, refreshIcons } from '../ui.js';

function defaultFolderFor(srv) {
  const loader = String(srv?.loader || '').toLowerCase();
  return loader === 'paper' || loader === 'purpur' ? 'plugins' : 'mods';
}

function defaultModrinthLoader(srv) {
  const loader = String(srv?.loader || '').toLowerCase();
  if (['fabric', 'forge', 'neoforge', 'paper', 'purpur'].includes(loader)) return loader;
  return 'fabric';
}

function getModsState(srv) {
  const sKey = serverKey(srv);
  if (!state.mods[sKey]) {
    state.mods[sKey] = {
      folder: defaultFolderFor(srv),
      entries: null,
      loadingEntries: false,
      filter: '',
      // Modrinth search
      query: '',
      loader: defaultModrinthLoader(srv),
      version: srv.version || '',
      results: [],
      searching: false,
      installingId: null,
      // Update checker
      checkingUpdates: false,
      applyingUpdates: false,
      updateReport: null, // ModUpdateCheckResponse
    };
  }
  return state.mods[sKey];
}

async function loadInstalledFolder(srv, ms, force = false) {
  if (!force && ms.entries !== null) return;
  ms.loadingEntries = true;
  try {
    const res = await api.listFiles(srv.node_id, srv.server_id, ms.folder);
    ms.entries = (res.entries || []).filter((e) => !e.is_dir);
  } catch {
    ms.entries = [];
  } finally {
    ms.loadingEntries = false;
  }
}

function updateStatusBadge(item) {
  if (!item) return '';
  switch (item.status) {
    case 'update_available':
      return `<span class="badge badge-warn">Update: ${escapeHtml(item.latest_version || 'new')}</span>`;
    case 'up_to_date':
      return `<span class="badge badge-running">Up to date</span>`;
    case 'incompatible':
      return `<span class="badge badge-danger">Incompatible</span>`;
    default:
      return `<span class="badge badge-neutral">Custom / Local</span>`;
  }
}

export async function renderModsView(container) {
  const srv = getActiveServer();
  if (!srv) return;
  const ms = getModsState(srv);

  if (ms.entries === null) {
    container.innerHTML = `<div class="empty-state" style="height:100%;">Loading ${escapeHtml(ms.folder)}/...</div>`;
    await loadInstalledFolder(srv, ms, true);
  }

  const rerender = () => renderModsView(container);

  const filter = ms.filter.trim().toLowerCase();
  const installed = (ms.entries || []).filter((e) => !filter || e.name.toLowerCase().includes(filter));

  const updateMap = {};
  const availableUpdates = [];
  if (ms.updateReport && Array.isArray(ms.updateReport.items)) {
    for (const item of ms.updateReport.items) {
      updateMap[item.filename] = item;
      if (item.status === 'update_available' && item.download_url && item.latest_filename) {
        availableUpdates.push(item);
      }
    }
  }

  container.innerHTML = `
    <div class="view-scroll fade-in">
      <div class="view-container">
        <!-- Installed Mods / Plugins + Auto-Updater -->
        <section class="card" style="display:flex; flex-direction:column; gap:14px;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
            <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
              <h2 class="section-title" style="margin:0;">
                <i data-lucide="package" width="15" height="15" class="text-accent"></i>
                Installed (${installed.length})
              </h2>
              <div class="tab-pills">
                <button type="button" class="tab-pill ${ms.folder === 'mods' ? 'active' : ''}" data-mods-folder="mods">mods/</button>
                <button type="button" class="tab-pill ${ms.folder === 'plugins' ? 'active' : ''}" data-mods-folder="plugins">plugins/</button>
              </div>
            </div>

            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <input id="mods-filter-input" class="input input-sm" style="width:180px;" type="text" placeholder="Filter installed..." value="${escapeHtml(ms.filter)}" />
              <button type="button" id="mods-check-updates-btn" class="btn btn-sm btn-soft-accent" ${ms.checkingUpdates ? 'disabled' : ''}>
                <i data-lucide="refresh-cw" width="13" height="13" class="${ms.checkingUpdates ? 'spin' : ''}"></i>
                ${ms.checkingUpdates ? 'Checking...' : 'Check Updates'}
              </button>
              ${availableUpdates.length > 0 ? `
                <button type="button" id="mods-update-all-btn" class="btn btn-sm btn-primary" ${ms.applyingUpdates ? 'disabled' : ''}>
                  <i data-lucide="download-cloud" width="13" height="13"></i>
                  ${ms.applyingUpdates ? 'Updating...' : `Update All (${availableUpdates.length})`}
                </button>
              ` : ''}
              <label class="btn btn-sm" style="cursor:pointer;">
                <i data-lucide="upload" width="13" height="13"></i>
                Upload .jar
                <input id="mods-upload-input" type="file" multiple accept=".jar,.zip" class="hidden" />
              </label>
            </div>
          </div>

          ${installed.length === 0 ? `
            <div class="empty-state" style="padding:24px;">
              <div>No files found in <span class="mono">${escapeHtml(ms.folder)}/</span>. Search Modrinth below or upload a <span class="mono">.jar</span>.</div>
            </div>
          ` : `
            <div style="display:flex; flex-direction:column; gap:6px;">
              ${installed.map((entry) => {
                const disabled = entry.name.endsWith('.disabled');
                const canToggle = entry.name.endsWith('.jar') || entry.name.endsWith('.jar.disabled');
                const upd = updateMap[entry.name];
                return `
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:12px; padding:9px 12px; border-radius:var(--radius-sm); background:var(--bg-input); border:1px solid var(--border-subtle); opacity:${disabled ? '0.62' : '1'};">
                    <div style="min-width:0; display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
                      <i data-lucide="package" width="15" height="15" style="color:${disabled ? 'var(--text-muted)' : 'var(--purple)'}; flex-shrink:0;"></i>
                      <div style="min-width:0;">
                        <div class="mono truncate" style="font-size:12.5px; font-weight:500;">${escapeHtml(entry.name)}</div>
                        <div class="text-muted" style="font-size:11px;">
                          ${formatBytes(entry.size_bytes)}
                          ${upd?.project_title ? ` · ${escapeHtml(upd.project_title)}` : ''}
                          ${upd?.current_version ? ` (${escapeHtml(upd.current_version)})` : ''}
                        </div>
                      </div>
                      ${disabled ? `<span class="badge badge-neutral">Disabled</span>` : ''}
                      ${updateStatusBadge(upd)}
                    </div>

                    <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                      ${upd && upd.status === 'update_available' && upd.download_url ? `
                        <button type="button" class="btn btn-xs btn-primary" data-apply-single="${escapeHtml(entry.name)}" ${ms.applyingUpdates ? 'disabled' : ''}>
                          Update
                        </button>
                      ` : ''}
                      ${canToggle ? `
                        <button type="button" class="btn btn-xs" data-toggle-mod="${escapeHtml(entry.name)}">
                          ${disabled ? 'Enable' : 'Disable'}
                        </button>
                      ` : ''}
                      <button type="button" class="btn btn-xs btn-danger" data-delete-mod="${escapeHtml(entry.name)}" title="Delete">
                        <i data-lucide="trash-2" width="12" height="12"></i>
                      </button>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </section>

        <!-- Modrinth Search & 1-Click Installer -->
        <section class="card" style="display:flex; flex-direction:column; gap:16px;">
          <div class="section-header" style="margin:0;">
            <h2 class="section-title">
              <i data-lucide="sparkles" width="15" height="15" class="text-accent"></i>
              Modrinth Browser &amp; 1-Click Installer
            </h2>
            <span class="text-muted" style="font-size:12px;">Installs directly to <span class="mono">${escapeHtml(ms.folder)}/</span> on ${escapeHtml(srv.node_name)}</span>
          </div>

          <form id="modrinth-search-form" style="display:flex; gap:10px; flex-wrap:wrap;">
            <input id="mr-query" class="input" style="flex:1; min-width:220px;" type="text" placeholder="Search mods or plugins (e.g. Sodium, Lithium, WorldEdit, LuckPerms)..." value="${escapeHtml(ms.query)}" />
            <select id="mr-loader" class="select" style="width:140px;">
              ${['fabric', 'forge', 'neoforge', 'paper', 'purpur'].map((l) => `
                <option value="${l}" ${ms.loader === l ? 'selected' : ''}>${l.charAt(0).toUpperCase() + l.slice(1)}</option>
              `).join('')}
            </select>
            <input id="mr-version" class="input mono" style="width:130px;" type="text" placeholder="MC Version" value="${escapeHtml(ms.version)}" />
            <button type="submit" class="btn btn-primary" ${ms.searching ? 'disabled' : ''}>
              <i data-lucide="search" width="14" height="14"></i>
              ${ms.searching ? 'Searching...' : 'Search'}
            </button>
          </form>

          ${ms.results.length === 0 ? `
            <div class="empty-state" style="padding:26px;">
              <i data-lucide="compass" width="28" height="28"></i>
              <div>Search Modrinth to browse and install compatible mods or plugins in one click.</div>
            </div>
          ` : `
            <div class="grid-cards">
              ${ms.results.map((proj) => `
                <div style="display:flex; flex-direction:column; justify-content:space-between; gap:12px; padding:14px; border-radius:var(--radius-md); background:var(--bg-input); border:1px solid var(--border-subtle);">
                  <div style="display:flex; gap:12px; align-items:flex-start;">
                    ${proj.icon_url
                      ? `<img src="${escapeHtml(proj.icon_url)}" alt="" style="width:44px; height:44px; border-radius:8px; object-fit:cover; flex-shrink:0; background:var(--bg-elevated);" />`
                      : `<div style="width:44px; height:44px; border-radius:8px; background:var(--bg-elevated); display:flex; align-items:center; justify-content:center; flex-shrink:0;"><i data-lucide="box" width="20" height="20" class="text-muted"></i></div>`
                    }
                    <div style="min-width:0; flex:1;">
                      <div style="font-weight:600; font-size:14px;" class="truncate">${escapeHtml(proj.title)}</div>
                      <div class="text-muted" style="font-size:11.5px;">by ${escapeHtml(proj.author || 'unknown')} · ${formatDownloads(proj.downloads)} downloads</div>
                      <p style="margin:6px 0 0; font-size:12.5px; color:var(--text-secondary); display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden;">
                        ${escapeHtml(proj.description || '')}
                      </p>
                    </div>
                  </div>
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                    <div style="display:flex; gap:4px; flex-wrap:wrap; overflow:hidden; max-height:22px;">
                      ${(proj.categories || []).slice(0, 3).map((c) => `<span class="badge badge-neutral" style="font-size:10.5px;">${escapeHtml(c)}</span>`).join('')}
                    </div>
                    <button type="button" class="btn btn-xs btn-soft-accent" data-install-mr="${escapeHtml(proj.project_id)}" ${ms.installingId === proj.project_id ? 'disabled' : ''}>
                      <i data-lucide="download" width="12" height="12"></i>
                      ${ms.installingId === proj.project_id ? 'Installing...' : 'Install'}
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </section>
      </div>
    </div>
  `;

  refreshIcons(container);

  // Switch folder
  container.querySelectorAll('[data-mods-folder]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      ms.folder = btn.dataset.modsFolder;
      ms.entries = null;
      ms.updateReport = null;
      await loadInstalledFolder(srv, ms, true);
      rerender();
    });
  });

  // Filter installed
  container.querySelector('#mods-filter-input')?.addEventListener('input', (e) => {
    ms.filter = e.target.value;
    rerender();
  });

  // Upload jars
  container.querySelector('#mods-upload-input')?.addEventListener('change', async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    try {
      await api.mkdir(srv.node_id, srv.server_id, ms.folder).catch(() => {});
      await api.uploadFiles(srv.node_id, srv.server_id, ms.folder, files);
      showToast(`Uploaded ${files.length} file(s) to ${ms.folder}/`, 'success');
      await loadInstalledFolder(srv, ms, true);
      rerender();
    } catch (err) {
      showToast(err.message || 'Upload failed', 'error');
    }
  });

  // Enable / Disable
  container.querySelectorAll('[data-toggle-mod]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.toggleMod;
      const from = `${ms.folder}/${name}`;
      const to = name.endsWith('.disabled') ? `${ms.folder}/${name.slice(0, -9)}` : `${ms.folder}/${name}.disabled`;
      try {
        await api.renameFile(srv.node_id, srv.server_id, from, to);
        await loadInstalledFolder(srv, ms, true);
        rerender();
      } catch (err) {
        showToast(err.message || 'Failed to toggle mod', 'error');
      }
    });
  });

  // Delete mod
  container.querySelectorAll('[data-delete-mod]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const name = btn.dataset.deleteMod;
      confirmDialog({
        title: 'Delete Mod / Plugin',
        message: `Remove "${name}" from ${ms.folder}/?`,
        confirmLabel: 'Delete',
        danger: true,
        onConfirm: async () => {
          await api.deleteFile(srv.node_id, srv.server_id, `${ms.folder}/${name}`);
          showToast(`Deleted ${name}`, 'success');
          await loadInstalledFolder(srv, ms, true);
          rerender();
        },
      });
    });
  });

  // Check updates
  container.querySelector('#mods-check-updates-btn')?.addEventListener('click', async () => {
    ms.checkingUpdates = true;
    rerender();
    try {
      const report = await api.checkModUpdates(srv.node_id, srv.server_id, {
        folder: ms.folder,
        loader: ms.loader || undefined,
        game_version: ms.version || undefined,
      });
      ms.updateReport = report;
      const count = (report.items || []).filter((i) => i.status === 'update_available').length;
      showToast(count > 0 ? `${count} mod update(s) available!` : 'All Modrinth mods are up to date.', count > 0 ? 'info' : 'success');
    } catch (err) {
      showToast(err.message || 'Update check failed', 'error');
    } finally {
      ms.checkingUpdates = false;
      rerender();
    }
  });

  // Apply updates helper
  async function applyUpdates(items) {
    if (!items.length) return;
    ms.applyingUpdates = true;
    rerender();
    try {
      const res = await api.applyModUpdates(srv.node_id, srv.server_id, {
        folder: ms.folder,
        updates: items.map((i) => ({
          old_filename: i.filename,
          new_filename: i.latest_filename,
          download_url: i.download_url,
        })),
      });
      showToast(`Updated ${(res.updated || []).length} mod(s).`, 'success');
      if (res.failed?.length) showToast(`Failed: ${res.failed.join(', ')}`, 'warn');
      ms.updateReport = null;
      await loadInstalledFolder(srv, ms, true);
    } catch (err) {
      showToast(err.message || 'Failed to apply updates', 'error');
    } finally {
      ms.applyingUpdates = false;
      rerender();
    }
  }

  container.querySelector('#mods-update-all-btn')?.addEventListener('click', () => applyUpdates(availableUpdates));
  container.querySelectorAll('[data-apply-single]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = updateMap[btn.dataset.applySingle];
      if (item) applyUpdates([item]);
    });
  });

  // Modrinth search
  container.querySelector('#modrinth-search-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    ms.query = container.querySelector('#mr-query').value.trim();
    ms.loader = container.querySelector('#mr-loader').value;
    ms.version = container.querySelector('#mr-version').value.trim();
    ms.searching = true;
    rerender();
    try {
      ms.results = await api.searchModrinth(ms.query, ms.loader, ms.version, 24);
    } catch (err) {
      showToast(err.message || 'Modrinth search failed', 'error');
    } finally {
      ms.searching = false;
      rerender();
    }
  });

  // Modrinth install
  container.querySelectorAll('[data-install-mr]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const projectId = btn.dataset.installMr;
      ms.installingId = projectId;
      rerender();
      try {
        const res = await api.installModrinth(srv.node_id, srv.server_id, {
          project_id: projectId,
          loader: ms.loader || undefined,
          game_version: ms.version || undefined,
          dest_dir: ms.folder,
        });
        showToast(`Installed ${res.filename} (${res.version_number})`, 'success');
        await loadInstalledFolder(srv, ms, true);
      } catch (err) {
        showToast(err.message || 'Installation failed', 'error');
      } finally {
        ms.installingId = null;
        rerender();
      }
    });
  });
}
