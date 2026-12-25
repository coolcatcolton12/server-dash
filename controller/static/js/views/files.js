/**
 * Server Dash — VS Code-Style File Explorer & Code Editor
 */

import { api } from '../api.js';
import {
  state,
  serverKey,
  getActiveServer,
  escapeHtml,
  formatBytes,
} from '../state.js';
import {
  openModal,
  closeModal,
  confirmDialog,
  showToast,
  refreshIcons,
} from '../ui.js';
import { openTransferModal } from './mesh.js';

function getFileState(sKey) {
  if (!state.files[sKey]) {
    state.files[sKey] = {
      dirs: {},          // { [dirPath]: FileEntry[] }
      loadingDirs: {},   // { [dirPath]: boolean }
      expanded: { '': true },
      selectedDir: '',   // target directory for new file/folder/upload
      filter: '',
      tabs: [],          // [{ path, name, content, originalContent, dirty, visualProps }]
      activeTabPath: null,
      uploadProgress: null,
    };
  }
  return state.files[sKey];
}

function joinPath(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

function parentDirOf(path) {
  const idx = String(path || '').lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function baseNameOf(path) {
  const idx = String(path || '').lastIndexOf('/');
  return idx >= 0 ? path.slice(idx + 1) : String(path || '');
}

function fileIconInfo(name, isDir, isOpen = false) {
  if (isDir) {
    return { icon: isOpen ? 'folder-open' : 'folder', color: '#f59e0b' };
  }
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.yml') || lower.endsWith('.yaml') || lower.endsWith('.toml')) {
    return { icon: 'file-json', color: '#38bdf8' };
  }
  if (lower.endsWith('.properties') || lower.endsWith('.cfg') || lower.endsWith('.conf') || lower.endsWith('.ini')) {
    return { icon: 'sliders-horizontal', color: '#10b981' };
  }
  if (lower.endsWith('.jar') || lower.endsWith('.zip') || lower.endsWith('.gz') || lower.endsWith('.tar')) {
    return { icon: 'package', color: '#a78bfa' };
  }
  if (lower.endsWith('.log') || lower.endsWith('.txt') || lower.endsWith('.md')) {
    return { icon: 'file-text', color: '#94a3b8' };
  }
  if (lower.endsWith('.sh') || lower.endsWith('.bat') || lower.endsWith('.js') || lower.endsWith('.rs')) {
    return { icon: 'file-code', color: '#34d399' };
  }
  return { icon: 'file', color: '#64748b' };
}

function sortEntries(entries) {
  return [...(entries || [])].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
  });
}

async function fetchDir(srv, dirPath = '', force = false) {
  const sKey = serverKey(srv);
  const fs = getFileState(sKey);
  if (!force && fs.dirs[dirPath]) return fs.dirs[dirPath];
  fs.loadingDirs[dirPath] = true;
  try {
    const res = await api.listFiles(srv.node_id, srv.server_id, dirPath);
    fs.dirs[dirPath] = sortEntries(res.entries || []);
  } catch (err) {
    showToast(err.message || `Failed to list /${dirPath}`, 'error');
    if (!fs.dirs[dirPath]) fs.dirs[dirPath] = [];
  } finally {
    fs.loadingDirs[dirPath] = false;
  }
  return fs.dirs[dirPath];
}

export function closeFileContextMenu() {
  const menu = document.getElementById('file-context-menu');
  if (menu) menu.classList.add('hidden');
}

export function hasActiveFileOpen() {
  const srv = getActiveServer();
  if (!srv) return false;
  const fs = getFileState(serverKey(srv));
  return Boolean(fs.activeTabPath);
}

export async function saveActiveFile() {
  const srv = getActiveServer();
  if (!srv) return;
  const fs = getFileState(serverKey(srv));
  const tab = fs.tabs.find((t) => t.path === fs.activeTabPath);
  if (!tab) return;

  try {
    await api.writeFile(srv.node_id, srv.server_id, tab.path, tab.content);
    tab.originalContent = tab.content;
    tab.dirty = false;
    showToast(`Saved ${tab.name}`, 'success');
    const container = document.getElementById('main-content');
    if (container && state.activeTab === 'files') {
      renderFilesView(container, lastCtx);
    }
  } catch (err) {
    showToast(err.message || `Failed to save ${tab.name}`, 'error');
  }
}

let lastCtx = null;

function renderTreeNodesHtml(fs, dirPath, depth) {
  const entries = fs.dirs[dirPath];
  if (!entries) {
    if (fs.loadingDirs[dirPath]) {
      return `<div class="tree-row text-muted" style="padding-left:${14 + depth * 16}px;">Loading...</div>`;
    }
    return '';
  }

  const filter = fs.filter.trim().toLowerCase();
  const filtered = filter
    ? entries.filter((e) => e.is_dir || e.name.toLowerCase().includes(filter))
    : entries;

  if (filtered.length === 0 && depth === 0) {
    return `<div class="empty-state" style="padding:20px; font-size:12.5px;">Directory is empty</div>`;
  }

  return filtered.map((entry) => {
    const fullPath = joinPath(dirPath, entry.name);
    const isOpen = Boolean(fs.expanded[fullPath]);
    const isActiveFile = !entry.is_dir && fs.activeTabPath === fullPath;
    const isSelectedDir = entry.is_dir && fs.selectedDir === fullPath;
    const { icon, color } = fileIconInfo(entry.name, entry.is_dir, isOpen);

    let html = `
      <div
        class="tree-row ${isActiveFile ? 'active-file' : isSelectedDir ? 'selected' : ''}"
        style="padding-left:${10 + depth * 16}px;"
        data-tree-path="${escapeHtml(fullPath)}"
        data-tree-dir="${entry.is_dir ? '1' : '0'}"
        title="${escapeHtml(fullPath)}"
      >
        <span class="tree-chevron ${isOpen ? 'open' : ''}">
          ${entry.is_dir ? `<i data-lucide="chevron-right" width="13" height="13"></i>` : ''}
        </span>
        <i data-lucide="${icon}" width="14" height="14" style="color:${color}; flex-shrink:0;"></i>
        <span class="tree-name">${escapeHtml(entry.name)}</span>
        ${!entry.is_dir ? `<span class="tree-size">${formatBytes(entry.size_bytes)}</span>` : ''}
      </div>
    `;

    if (entry.is_dir && isOpen) {
      html += renderTreeNodesHtml(fs, fullPath, depth + 1);
    }
    return html;
  }).join('');
}

function renderBreadcrumbsHtml(path) {
  const parts = String(path || '').split('/').filter(Boolean);
  let accum = '';
  const crumbs = [
    `<button type="button" class="ide-crumb" data-crumb-dir="">root</button>`,
  ];
  parts.forEach((part, idx) => {
    accum = accum ? `${accum}/${part}` : part;
    const isLast = idx === parts.length - 1;
    crumbs.push(`<span class="text-muted">/</span>`);
    crumbs.push(`<button type="button" class="ide-crumb ${isLast ? 'current' : ''}" data-crumb-dir="${escapeHtml(accum)}">${escapeHtml(part)}</button>`);
  });
  return crumbs.join('');
}

function renderVisualPropertiesHtml(tab) {
  const map = {};
  tab.content.split('\n').forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const eq = line.indexOf('=');
    if (eq > 0) {
      map[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
  });

  const fields = [
    { key: 'motd', label: 'MOTD', type: 'text', full: true, fallback: 'A Minecraft Server' },
    { key: 'server-port', label: 'Server Port', type: 'number', fallback: '25565' },
    { key: 'max-players', label: 'Max Players', type: 'number', fallback: '20' },
    { key: 'view-distance', label: 'View Distance', type: 'number', fallback: '10' },
    { key: 'simulation-distance', label: 'Simulation Distance', type: 'number', fallback: '10' },
    { key: 'gamemode', label: 'Gamemode', type: 'select', options: ['survival', 'creative', 'adventure', 'spectator'], fallback: 'survival' },
    { key: 'difficulty', label: 'Difficulty', type: 'select', options: ['peaceful', 'easy', 'normal', 'hard'], fallback: 'normal' },
    { key: 'online-mode', label: 'Online Mode', type: 'select', options: ['true', 'false'], fallback: 'true' },
    { key: 'white-list', label: 'Whitelist', type: 'select', options: ['false', 'true'], fallback: 'false' },
    { key: 'pvp', label: 'PvP Enabled', type: 'select', options: ['true', 'false'], fallback: 'true' },
    { key: 'level-seed', label: 'World Seed', type: 'text', fallback: '' },
  ];

  return `
    <div style="flex:1; overflow-y:auto; padding:20px; max-width:780px;">
      <div class="grid-2">
        ${fields.map((f) => {
          const val = map[f.key] ?? f.fallback;
          const spanStyle = f.full ? 'grid-column:1 / -1;' : '';
          if (f.type === 'select') {
            return `
              <div class="form-group" style="${spanStyle}">
                <label class="form-label">${escapeHtml(f.label)} <span class="mono text-muted">(${f.key})</span></label>
                <select class="select" data-prop-key="${escapeHtml(f.key)}">
                  ${f.options.map((opt) => `<option value="${opt}" ${String(val) === opt ? 'selected' : ''}>${opt}</option>`).join('')}
                </select>
              </div>
            `;
          }
          return `
            <div class="form-group" style="${spanStyle}">
              <label class="form-label">${escapeHtml(f.label)} <span class="mono text-muted">(${f.key})</span></label>
              <input class="input mono" type="${f.type}" value="${escapeHtml(val)}" data-prop-key="${escapeHtml(f.key)}" />
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

function updatePropertyValue(tab, key, value) {
  const lines = tab.content.split('\n');
  let found = false;
  const next = lines.map((line) => {
    if (!line.trim().startsWith('#') && line.trim().startsWith(`${key}=`)) {
      found = true;
      return `${key}=${value}`;
    }
    return line;
  });
  if (!found) next.push(`${key}=${value}`);
  tab.content = next.join('\n');
  tab.dirty = tab.content !== tab.originalContent;
}

export async function renderFilesView(container, ctx) {
  lastCtx = ctx;
  const srv = getActiveServer();
  if (!srv) return;
  const sKey = serverKey(srv);
  const fs = getFileState(sKey);

  if (!fs.dirs['']) {
    container.innerHTML = `<div class="empty-state" style="height:100%;">Loading file tree...</div>`;
    await fetchDir(srv, '', true);
  }

  const activeTab = fs.tabs.find((t) => t.path === fs.activeTabPath) || null;
  const isPropsFile = activeTab && activeTab.name.toLowerCase() === 'server.properties';
  const lineCount = activeTab ? activeTab.content.split('\n').length : 0;
  const gutterHtml = activeTab
    ? Array.from({ length: lineCount }, (_, i) => `<div>${i + 1}</div>`).join('')
    : '';

  container.innerHTML = `
    <div id="ide-root" class="ide-layout fade-in">
      <!-- Left VS Code Explorer Sidebar -->
      <aside class="ide-sidebar">
        <div class="ide-sidebar-header">
          <span>Explorer</span>
          <div class="ide-sidebar-actions">
            <button type="button" class="btn btn-ghost btn-icon btn-xs" title="New File" data-ide-action="new-file">
              <i data-lucide="file-plus" width="14" height="14"></i>
            </button>
            <button type="button" class="btn btn-ghost btn-icon btn-xs" title="New Folder" data-ide-action="new-folder">
              <i data-lucide="folder-plus" width="14" height="14"></i>
            </button>
            <button type="button" class="btn btn-ghost btn-icon btn-xs" title="Refresh Explorer" data-ide-action="refresh">
              <i data-lucide="refresh-cw" width="13" height="13"></i>
            </button>
          </div>
        </div>

        <div class="ide-filter-wrap">
          <input
            id="ide-filter-input"
            type="text"
            class="input input-sm"
            placeholder="Filter files..."
            value="${escapeHtml(fs.filter)}"
          />
        </div>

        <div id="ide-tree" class="ide-tree">
          ${renderTreeNodesHtml(fs, '', 0)}
        </div>

        <div class="ide-sidebar-footer">
          <div class="mono text-muted truncate" style="font-size:11px;">
            Target: /${escapeHtml(fs.selectedDir || '')}
          </div>
          ${fs.uploadProgress !== null ? `
            <div class="metric-bar-row">
              <div class="metric-bar-head"><span>Uploading...</span><span class="mono">${fs.uploadProgress}%</span></div>
              <div class="progress-track"><div class="progress-fill" style="width:${fs.uploadProgress}%;"></div></div>
            </div>
          ` : ''}
          <div style="display:flex; gap:6px;">
            <label class="btn btn-xs" style="flex:1; cursor:pointer;">
              <i data-lucide="upload" width="12" height="12"></i>
              Upload
              <input id="ide-upload-input" type="file" multiple class="hidden" />
            </label>
            <label class="btn btn-xs" style="flex:1; cursor:pointer;">
              <i data-lucide="file-archive" width="12" height="12"></i>
              Extract Zip
              <input id="ide-zip-input" type="file" accept=".zip" class="hidden" />
            </label>
          </div>
        </div>
      </aside>

      <!-- Right Editor Pane -->
      <section class="ide-main">
        <!-- Editor Tab Strip -->
        <div class="ide-tabs">
          ${fs.tabs.length === 0 ? `
            <div style="display:flex; align-items:center; padding:0 14px; font-size:12px; color:var(--text-muted);">
              No open editors
            </div>
          ` : fs.tabs.map((tab) => {
            const { icon, color } = fileIconInfo(tab.name, false);
            return `
              <div class="ide-tab ${tab.path === fs.activeTabPath ? 'active' : ''}" data-activate-tab="${escapeHtml(tab.path)}">
                <i data-lucide="${icon}" width="13" height="13" style="color:${color};"></i>
                <span>${escapeHtml(tab.name)}</span>
                ${tab.dirty ? `<span class="ide-tab-dirty" title="Unsaved changes"></span>` : ''}
                <span class="ide-tab-close" data-close-tab="${escapeHtml(tab.path)}" title="Close">
                  <i data-lucide="x" width="12" height="12"></i>
                </span>
              </div>
            `;
          }).join('')}
        </div>

        <!-- Breadcrumbs & Actions Toolbar -->
        <div class="ide-toolbar">
          <div class="ide-breadcrumbs">
            ${renderBreadcrumbsHtml(activeTab ? activeTab.path : fs.selectedDir)}
          </div>
          ${activeTab ? `
            <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
              ${isPropsFile ? `
                <div class="tab-pills">
                  <button type="button" class="tab-pill ${!activeTab.visualProps ? 'active' : ''}" data-props-mode="raw" style="padding:3px 9px; font-size:11.5px;">Code</button>
                  <button type="button" class="tab-pill ${activeTab.visualProps ? 'active' : ''}" data-props-mode="visual" style="padding:3px 9px; font-size:11.5px;">Visual</button>
                </div>
              ` : ''}
              <button type="button" class="btn btn-xs" data-ide-action="download-active" title="Download file">
                <i data-lucide="download" width="13" height="13"></i>
              </button>
              <button type="button" id="ide-save-btn" class="btn btn-xs ${activeTab.dirty ? 'btn-primary' : ''}" data-ide-action="save-active">
                <i data-lucide="save" width="13" height="13"></i>
                Save
              </button>
            </div>
          ` : ''}
        </div>

        <!-- Editor Body -->
        ${activeTab ? (
          isPropsFile && activeTab.visualProps
            ? renderVisualPropertiesHtml(activeTab)
            : `
              <div class="ide-editor-wrap">
                <div id="ide-gutter" class="ide-gutter">${gutterHtml}</div>
                <textarea id="ide-textarea" class="ide-textarea" spellcheck="false">${escapeHtml(activeTab.content)}</textarea>
              </div>
            `
        ) : `
          <div class="empty-state" style="flex:1;">
            <i data-lucide="code-2" width="38" height="38" style="color:var(--border-strong);"></i>
            <div style="color:var(--text-primary); font-weight:500;">Select a file from the explorer to edit</div>
            <div style="font-size:12.5px; max-width:380px;">
              Right-click any file or folder for rename, download, transfer, or delete. Drag &amp; drop files or <span class="mono">.zip</span> archives anywhere here to upload.
            </div>
          </div>
        `}

        <!-- VS Code Status Bar -->
        <div class="ide-statusbar">
          <span>${activeTab ? escapeHtml(activeTab.path) : `/${escapeHtml(fs.selectedDir || '')}`}</span>
          <span id="ide-cursor-pos">${activeTab ? `Ln 1, Col 1 · ${lineCount} lines · UTF-8` : 'Ready'}</span>
        </div>
      </section>

      <!-- Drag & Drop Overlay -->
      <div id="ide-drop-overlay" class="ide-drop-overlay hidden">
        <i data-lucide="upload-cloud" width="40" height="40" class="text-accent"></i>
        <div style="font-size:15px; font-weight:600;">Drop files or .zip archive to upload</div>
        <div class="text-muted mono" style="font-size:12px;">Target folder: /${escapeHtml(fs.selectedDir || '')}</div>
      </div>
    </div>
  `;

  refreshIcons(container);
  bindFilesEvents(container, srv, fs, activeTab, ctx);
}

function bindFilesEvents(container, srv, fs, activeTab, ctx) {
  const sKey = serverKey(srv);

  const rerender = () => renderFilesView(container, ctx);

  // Filter
  const filterInput = container.querySelector('#ide-filter-input');
  if (filterInput) {
    filterInput.addEventListener('input', () => {
      fs.filter = filterInput.value;
      const treeEl = container.querySelector('#ide-tree');
      if (treeEl) {
        treeEl.innerHTML = renderTreeNodesHtml(fs, '', 0);
        refreshIcons(treeEl);
        bindTreeRows(treeEl, srv, fs, rerender, ctx);
      }
    });
  }

  // Breadcrumbs
  container.querySelectorAll('[data-crumb-dir]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = btn.dataset.crumbDir || '';
      if (activeTab && target === activeTab.path) return;
      fs.selectedDir = target;
      const parts = target.split('/').filter(Boolean);
      let acc = '';
      fs.expanded[''] = true;
      for (const p of parts) {
        acc = acc ? `${acc}/${p}` : p;
        fs.expanded[acc] = true;
        if (!fs.dirs[acc]) await fetchDir(srv, acc, true);
      }
      rerender();
    });
  });

  // Tree rows
  const treeEl = container.querySelector('#ide-tree');
  if (treeEl) bindTreeRows(treeEl, srv, fs, rerender, ctx);

  // Sidebar actions
  container.querySelectorAll('[data-ide-action]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.ideAction;
      if (act === 'new-file') promptCreateEntry(srv, fs, 'file', fs.selectedDir, rerender);
      if (act === 'new-folder') promptCreateEntry(srv, fs, 'folder', fs.selectedDir, rerender);
      if (act === 'refresh') {
        const expandedDirs = Object.keys(fs.expanded).filter((d) => fs.expanded[d]);
        await Promise.all(expandedDirs.map((d) => fetchDir(srv, d, true)));
        rerender();
      }
      if (act === 'save-active') await saveActiveFile();
      if (act === 'download-active' && activeTab) downloadTextFile(activeTab.name, activeTab.content);
    });
  });

  // Upload files & zip
  const uploadInput = container.querySelector('#ide-upload-input');
  if (uploadInput) {
    uploadInput.addEventListener('change', async () => {
      if (!uploadInput.files?.length) return;
      await doUploadFiles(srv, fs, fs.selectedDir, uploadInput.files, rerender);
      uploadInput.value = '';
    });
  }

  const zipInput = container.querySelector('#ide-zip-input');
  if (zipInput) {
    zipInput.addEventListener('change', async () => {
      if (!zipInput.files?.length) return;
      await doUploadZip(srv, fs, fs.selectedDir, zipInput.files[0], rerender);
      zipInput.value = '';
    });
  }

  // Tabs
  container.querySelectorAll('[data-activate-tab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-close-tab]')) return;
      fs.activeTabPath = el.dataset.activateTab;
      fs.selectedDir = parentDirOf(fs.activeTabPath);
      rerender();
    });
  });

  container.querySelectorAll('[data-close-tab]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const path = el.dataset.closeTab;
      const idx = fs.tabs.findIndex((t) => t.path === path);
      if (idx >= 0) fs.tabs.splice(idx, 1);
      if (fs.activeTabPath === path) {
        fs.activeTabPath = fs.tabs.length ? fs.tabs[Math.max(0, idx - 1)].path : null;
      }
      rerender();
    });
  });

  // Props mode toggle
  container.querySelectorAll('[data-props-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!activeTab) return;
      activeTab.visualProps = btn.dataset.propsMode === 'visual';
      rerender();
    });
  });

  // Visual properties inputs
  container.querySelectorAll('[data-prop-key]').forEach((input) => {
    const ev = input.tagName === 'SELECT' ? 'change' : 'input';
    input.addEventListener(ev, () => {
      if (!activeTab) return;
      updatePropertyValue(activeTab, input.dataset.propKey, input.value);
      const saveBtn = container.querySelector('#ide-save-btn');
      if (saveBtn) saveBtn.classList.toggle('btn-primary', activeTab.dirty);
    });
  });

  // Code textarea
  const ta = container.querySelector('#ide-textarea');
  const gutter = container.querySelector('#ide-gutter');
  const cursorPos = container.querySelector('#ide-cursor-pos');
  if (ta && activeTab) {
    ta.addEventListener('scroll', () => {
      if (gutter) gutter.scrollTop = ta.scrollTop;
    });

    const syncCursor = () => {
      const before = ta.value.slice(0, ta.selectionStart);
      const lines = before.split('\n');
      const total = ta.value.split('\n').length;
      if (cursorPos) {
        cursorPos.textContent = `Ln ${lines.length}, Col ${lines[lines.length - 1].length + 1} · ${total} lines · UTF-8`;
      }
    };

    ta.addEventListener('click', syncCursor);
    ta.addEventListener('keyup', syncCursor);

    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.value = ta.value.slice(0, start) + '  ' + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = start + 2;
        ta.dispatchEvent(new Event('input'));
      }
    });

    ta.addEventListener('input', () => {
      activeTab.content = ta.value;
      activeTab.dirty = activeTab.content !== activeTab.originalContent;
      if (gutter) {
        const count = ta.value.split('\n').length;
        gutter.innerHTML = Array.from({ length: count }, (_, i) => `<div>${i + 1}</div>`).join('');
      }
      const saveBtn = container.querySelector('#ide-save-btn');
      if (saveBtn) saveBtn.classList.toggle('btn-primary', activeTab.dirty);
      syncCursor();
    });
  }

  // Drag & Drop upload
  const ideRoot = container.querySelector('#ide-root');
  const dropOverlay = container.querySelector('#ide-drop-overlay');
  if (ideRoot && dropOverlay) {
    let dragDepth = 0;
    ideRoot.addEventListener('dragenter', (e) => {
      e.preventDefault();
      dragDepth++;
      dropOverlay.classList.remove('hidden');
    });
    ideRoot.addEventListener('dragover', (e) => e.preventDefault());
    ideRoot.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) dropOverlay.classList.add('hidden');
    });
    ideRoot.addEventListener('drop', async (e) => {
      e.preventDefault();
      dragDepth = 0;
      dropOverlay.classList.add('hidden');
      const files = e.dataTransfer?.files;
      if (!files || !files.length) return;
      if (files.length === 1 && files[0].name.toLowerCase().endsWith('.zip')) {
        await doUploadZip(srv, fs, fs.selectedDir, files[0], rerender);
      } else {
        await doUploadFiles(srv, fs, fs.selectedDir, files, rerender);
      }
    });
  }
}

function bindTreeRows(treeEl, srv, fs, rerender, ctx) {
  treeEl.querySelectorAll('[data-tree-path]').forEach((row) => {
    const path = row.dataset.treePath;
    const isDir = row.dataset.treeDir === '1';

    row.addEventListener('click', async () => {
      if (isDir) {
        fs.selectedDir = path;
        fs.expanded[path] = !fs.expanded[path];
        if (fs.expanded[path] && !fs.dirs[path]) {
          await fetchDir(srv, path, true);
        }
        rerender();
      } else {
        await openFileInEditor(srv, fs, path, rerender);
      }
    });

    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, srv, fs, path, isDir, rerender, ctx);
    });
  });
}

async function openFileInEditor(srv, fs, path, rerender) {
  const existing = fs.tabs.find((t) => t.path === path);
  if (existing) {
    fs.activeTabPath = path;
    fs.selectedDir = parentDirOf(path);
    rerender();
    return;
  }

  try {
    const res = await api.readFile(srv.node_id, srv.server_id, path);
    const name = baseNameOf(path);
    fs.tabs.push({
      path,
      name,
      content: res.content,
      originalContent: res.content,
      dirty: false,
      visualProps: name.toLowerCase() === 'server.properties',
    });
    fs.activeTabPath = path;
    fs.selectedDir = parentDirOf(path);
    rerender();
  } catch (err) {
    showToast(err.message || `Cannot open ${baseNameOf(path)} (binary or unreadable)`, 'warn');
  }
}

function downloadTextFile(filename, content) {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function openContextMenu(x, y, srv, fs, path, isDir, rerender, ctx) {
  const menu = document.getElementById('file-context-menu');
  if (!menu) return;

  const targetDir = isDir ? path : parentDirOf(path);
  menu.innerHTML = `
    ${!isDir ? `
      <button type="button" class="ctx-item" data-ctx="open">
        <i data-lucide="file-edit" width="14" height="14"></i>Open in Editor
      </button>
      <button type="button" class="ctx-item" data-ctx="download">
        <i data-lucide="download" width="14" height="14"></i>Download File
      </button>
    ` : `
      <button type="button" class="ctx-item" data-ctx="new-file">
        <i data-lucide="file-plus" width="14" height="14"></i>New File Here
      </button>
      <button type="button" class="ctx-item" data-ctx="new-folder">
        <i data-lucide="folder-plus" width="14" height="14"></i>New Folder Here
      </button>
    `}
    <button type="button" class="ctx-item" data-ctx="rename">
      <i data-lucide="pencil" width="14" height="14"></i>Rename / Move
    </button>
    <button type="button" class="ctx-item" data-ctx="transfer">
      <i data-lucide="arrow-left-right" width="14" height="14"></i>Transfer to Node...
    </button>
    <div class="ctx-sep"></div>
    <button type="button" class="ctx-item danger" data-ctx="delete">
      <i data-lucide="trash-2" width="14" height="14"></i>Delete
    </button>
  `;

  menu.style.left = `${Math.min(x, window.innerWidth - 220)}px`;
  menu.style.top = `${Math.min(y, window.innerHeight - 240)}px`;
  menu.classList.remove('hidden');
  refreshIcons(menu);

  menu.querySelectorAll('[data-ctx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const act = btn.dataset.ctx;
      closeFileContextMenu();
      if (act === 'open') await openFileInEditor(srv, fs, path, rerender);
      if (act === 'download') {
        try {
          const res = await api.readFile(srv.node_id, srv.server_id, path);
          downloadTextFile(baseNameOf(path), res.content);
        } catch (err) {
          showToast(err.message || 'Only UTF-8 text files can be downloaded directly.', 'warn');
        }
      }
      if (act === 'new-file') promptCreateEntry(srv, fs, 'file', targetDir, rerender);
      if (act === 'new-folder') promptCreateEntry(srv, fs, 'folder', targetDir, rerender);
      if (act === 'rename') promptRenameEntry(srv, fs, path, rerender);
      if (act === 'transfer') {
        openTransferModal({
          sourceKey: serverKey(srv),
          sourcePath: path,
          onStarted: () => ctx.onTransferStarted(),
        });
      }
      if (act === 'delete') {
        confirmDialog({
          title: `Delete ${isDir ? 'Folder' : 'File'}`,
          message: `Permanently delete "${path}"?`,
          confirmLabel: 'Delete',
          danger: true,
          onConfirm: async () => {
            await api.deleteFile(srv.node_id, srv.server_id, path);
            fs.tabs = fs.tabs.filter((t) => t.path !== path);
            if (fs.activeTabPath === path) fs.activeTabPath = fs.tabs[0]?.path || null;
            await fetchDir(srv, parentDirOf(path), true);
            showToast(`Deleted ${baseNameOf(path)}`, 'success');
            rerender();
          },
        });
      }
    });
  });
}

function promptCreateEntry(srv, fs, type, targetDir, rerender) {
  const isFolder = type === 'folder';
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">New ${isFolder ? 'Folder' : 'File'}</h3>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
        <i data-lucide="x" width="16" height="16"></i>
      </button>
    </div>
    <form id="create-entry-form">
      <div class="modal-body">
        <div class="form-group">
          <label class="form-label">${isFolder ? 'Folder' : 'File'} Name (in /${escapeHtml(targetDir || '')})</label>
          <input id="entry-name-input" class="input mono" type="text" placeholder="${isFolder ? 'config' : 'notes.txt'}" required />
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Create</button>
      </div>
    </form>
  `, 'sm', (box) => {
    box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
    const input = box.querySelector('#entry-name-input');
    setTimeout(() => input.focus(), 20);
    box.querySelector('#create-entry-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = input.value.trim().replace(/^\/+/, '');
      if (!name) return;
      const fullPath = joinPath(targetDir, name);
      try {
        if (isFolder) {
          await api.mkdir(srv.node_id, srv.server_id, fullPath);
        } else {
          await api.writeFile(srv.node_id, srv.server_id, fullPath, '');
        }
        await fetchDir(srv, targetDir, true);
        fs.expanded[targetDir] = true;
        closeModal();
        showToast(`Created ${name}`, 'success');
        if (!isFolder) {
          await openFileInEditor(srv, fs, fullPath, rerender);
        } else {
          rerender();
        }
      } catch (err) {
        showToast(err.message || 'Creation failed', 'error');
      }
    });
  });
}

function promptRenameEntry(srv, fs, oldPath, rerender) {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">Rename / Move</h3>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
        <i data-lucide="x" width="16" height="16"></i>
      </button>
    </div>
    <form id="rename-entry-form">
      <div class="modal-body">
        <div class="form-group">
          <label class="form-label">New Path</label>
          <input id="rename-input" class="input mono" type="text" value="${escapeHtml(oldPath)}" required />
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Rename</button>
      </div>
    </form>
  `, 'sm', (box) => {
    box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
    const input = box.querySelector('#rename-input');
    setTimeout(() => { input.focus(); input.select(); }, 20);
    box.querySelector('#rename-entry-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const newPath = input.value.trim().replace(/^\/+/, '');
      if (!newPath || newPath === oldPath) return closeModal();
      try {
        await api.renameFile(srv.node_id, srv.server_id, oldPath, newPath);
        const tab = fs.tabs.find((t) => t.path === oldPath);
        if (tab) {
          tab.path = newPath;
          tab.name = baseNameOf(newPath);
          if (fs.activeTabPath === oldPath) fs.activeTabPath = newPath;
        }
        await fetchDir(srv, parentDirOf(oldPath), true);
        if (parentDirOf(newPath) !== parentDirOf(oldPath)) {
          await fetchDir(srv, parentDirOf(newPath), true);
        }
        closeModal();
        showToast(`Renamed to ${newPath}`, 'success');
        rerender();
      } catch (err) {
        showToast(err.message || 'Rename failed', 'error');
      }
    });
  });
}

async function doUploadFiles(srv, fs, dirPath, fileList, rerender) {
  fs.uploadProgress = 0;
  rerender();
  try {
    const res = await api.uploadFiles(srv.node_id, srv.server_id, dirPath, fileList, (pct) => {
      fs.uploadProgress = pct;
      const bar = document.querySelector('.ide-sidebar-footer .progress-fill');
      if (bar) bar.style.width = `${pct}%`;
    });
    showToast(`Uploaded ${(res.uploaded || []).length} file(s).`, 'success');
    await fetchDir(srv, dirPath, true);
  } catch (err) {
    showToast(err.message || 'Upload failed', 'error');
  } finally {
    fs.uploadProgress = null;
    rerender();
  }
}

async function doUploadZip(srv, fs, dirPath, file, rerender) {
  fs.uploadProgress = 0;
  rerender();
  try {
    const res = await api.uploadZip(srv.node_id, srv.server_id, dirPath, file, (pct) => {
      fs.uploadProgress = pct;
      const bar = document.querySelector('.ide-sidebar-footer .progress-fill');
      if (bar) bar.style.width = `${pct}%`;
    });
    showToast(`Extracted ${res.extracted_files || 0} file(s) into /${dirPath || ''}`, 'success');
    await fetchDir(srv, dirPath, true);
  } catch (err) {
    showToast(err.message || 'Zip extraction failed', 'error');
  } finally {
    fs.uploadProgress = null;
    rerender();
  }
}
