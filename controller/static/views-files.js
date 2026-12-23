(() => {
  'use strict';

  const fileState = {
    currentPathByServer: {}, // serverKey -> current folder path ''
    dirCache: {},            // `${serverKey}::${path}` -> FileEntry[]
    loadingByServer: {},     // serverKey -> bool
    errorByServer: {},       // serverKey -> string | null
    filter: '',
    openTabs: [],            // { serverKey, path, content, originalContent, dirty, binary, binaryMsg, visualMode }
    activeFilePathByServer: {},
    uploadProgress: null,    // { pct, label } | null
    dragDepth: 0,
  };

  function joinPath(dir, name) {
    if (!dir) return name;
    return `${dir.replace(/\/+$/, '')}/${name}`;
  }

  function parentDirOf(path) {
    if (!path || !path.includes('/')) return '';
    return path.slice(0, path.lastIndexOf('/'));
  }

  function getFileIcon(name) {
    const n = name.toLowerCase();
    if (n.endsWith('.json')) return 'braces';
    if (n.endsWith('.yml') || n.endsWith('.yaml') || n.endsWith('.toml')) return 'file-sliders';
    if (n.endsWith('.properties')) return 'settings-2';
    if (n.endsWith('.jar') || n.endsWith('.so') || n.endsWith('.dll') || n.endsWith('.disabled') || n.endsWith('.zip') || n.endsWith('.tar.gz')) return 'package';
    if (n.endsWith('.log') || n.endsWith('.txt')) return 'file-text';
    return 'file';
  }

  function getFileIconColor(name) {
    const n = name.toLowerCase();
    if (n.endsWith('.json')) return 'text-amber-400';
    if (n.endsWith('.yml') || n.endsWith('.yaml') || n.endsWith('.toml')) return 'text-sky-400';
    if (n.endsWith('.properties')) return 'text-emerald-400';
    if (n.endsWith('.jar') || n.endsWith('.so') || n.endsWith('.dll') || n.endsWith('.disabled')) return 'text-rose-400';
    if (n.endsWith('.zip')) return 'text-violet-400';
    return 'text-slate-400';
  }

  async function loadDirectory(srv, dirPath, force = false) {
    const sKey = window.serverKey(srv);
    const cacheKey = `${sKey}::${dirPath}`;
    fileState.currentPathByServer[sKey] = dirPath;
    fileState.errorByServer[sKey] = null;

    if (!force && Array.isArray(fileState.dirCache[cacheKey])) {
      renderFilesView();
      return;
    }

    fileState.loadingByServer[sKey] = true;
    renderFilesView();

    try {
      const resp = await window.BackendAPI.listFiles(srv.node_id, srv.server_id, dirPath);
      const entries = (resp.entries || []).slice().sort((a, b) => {
        if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      fileState.dirCache[cacheKey] = entries;
      fileState.errorByServer[sKey] = null;
    } catch (err) {
      fileState.errorByServer[sKey] = err.message || 'Failed to load directory';
    } finally {
      fileState.loadingByServer[sKey] = false;
      if (window.state.activeServerKey === sKey && window.state.activeTab === 'files') {
        renderFilesView();
      }
    }
  }

  function refreshCurrentDirectory() {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const dir = fileState.currentPathByServer[sKey] || '';
    loadDirectory(srv, dir, true);
  }

  function navigateToFolder(dirPath) {
    const srv = window.getActiveServer();
    if (!srv) return;
    loadDirectory(srv, dirPath, false);
  }

  function renderBreadcrumbHtml(currentPath) {
    const esc = window.escapeHtml;
    const parts = currentPath ? currentPath.split('/').filter(Boolean) : [];
    let html = `<button type="button" onclick="navigateToFolder('')" class="px-1.5 py-0.5 rounded hover:bg-elevated text-emerald-400 font-mono text-[11px] font-semibold">root</button>`;
    let acc = '';
    parts.forEach((part) => {
      acc = acc ? `${acc}/${part}` : part;
      html += `<span class="text-slate-600">/</span><button type="button" onclick="navigateToFolder('${esc(acc)}')" class="px-1.5 py-0.5 rounded hover:bg-elevated text-slate-300 font-mono text-[11px] truncate max-w-[120px]">${esc(part)}</button>`;
    });
    return html;
  }

  function renderFilesView() {
    const main = document.getElementById('main-content');
    const srv = window.getActiveServer();
    if (!main || !srv) return;

    const esc = window.escapeHtml;
    const sKey = window.serverKey(srv);
    const currentPath = fileState.currentPathByServer[sKey] || '';
    const cacheKey = `${sKey}::${currentPath}`;
    const cachedEntries = fileState.dirCache[cacheKey];

    if (cachedEntries === undefined && !fileState.loadingByServer[sKey] && !fileState.errorByServer[sKey]) {
      loadDirectory(srv, currentPath, true);
      return;
    }

    const entries = cachedEntries || [];
    const q = fileState.filter.trim().toLowerCase();
    const filtered = q ? entries.filter((e) => e.name.toLowerCase().includes(q)) : entries;

    const srvTabs = fileState.openTabs.filter((t) => t.serverKey === sKey);
    const activePath = fileState.activeFilePathByServer[sKey] || null;
    const activeTabObj = srvTabs.find((t) => t.path === activePath) || null;

    main.innerHTML = `
      <div
        id="files-explorer-root"
        class="h-full flex flex-col md:flex-row overflow-hidden relative"
        ondragenter="handleFilesDragEnter(event)"
        ondragover="handleFilesDragOver(event)"
        ondragleave="handleFilesDragLeave(event)"
        ondrop="handleFilesDrop(event)"
      >
        <!-- Drag & Drop Overlay -->
        <div id="files-drop-overlay" class="hidden absolute inset-0 z-40 bg-emerald-950/80 backdrop-blur-xs border-2 border-dashed border-emerald-400 m-2 rounded-xl flex flex-col items-center justify-center pointer-events-none">
          <i data-lucide="upload-cloud" class="w-12 h-12 text-emerald-400 mb-2"></i>
          <p class="text-sm font-semibold text-white">Drop files to upload into <span class="font-mono text-emerald-300">/${esc(currentPath)}</span></p>
          <p class="text-xs text-slate-300 mt-1">.zip archives can be extracted automatically on drop</p>
        </div>

        <!-- Hidden File Inputs -->
        <input id="files-upload-input" type="file" multiple class="hidden" onchange="handleFileUploadInput(this.files)" />
        <input id="files-zip-input" type="file" accept=".zip" class="hidden" onchange="handleZipUploadInput(this.files)" />

        <!-- Left Explorer Pane -->
        <aside class="w-full md:w-80 lg:w-96 shrink-0 bg-panel border-b md:border-b-0 md:border-r border-borderline flex flex-col max-h-72 md:max-h-full">
          <!-- Toolbar -->
          <div class="px-3 py-2 border-b border-borderline bg-[#12171e] flex items-center justify-between gap-2">
            <span class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Explorer</span>
            <div class="flex items-center gap-1 flex-wrap">
              <button type="button" onclick="refreshCurrentDirectory()" title="Refresh" class="p-1.5 rounded hover:bg-elevated text-slate-400 hover:text-white"><i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i></button>
              <button type="button" onclick="promptCreateFileOrFolder('file')" title="New File" class="p-1.5 rounded hover:bg-elevated text-slate-400 hover:text-white"><i data-lucide="file-plus" class="w-3.5 h-3.5"></i></button>
              <button type="button" onclick="promptCreateFileOrFolder('folder')" title="New Folder" class="p-1.5 rounded hover:bg-elevated text-slate-400 hover:text-white"><i data-lucide="folder-plus" class="w-3.5 h-3.5"></i></button>
              <button type="button" onclick="document.getElementById('files-upload-input').click()" title="Upload Files" class="p-1.5 rounded hover:bg-elevated text-emerald-400 hover:text-emerald-300"><i data-lucide="upload" class="w-3.5 h-3.5"></i></button>
              <button type="button" onclick="document.getElementById('files-zip-input').click()" title="Upload & Extract .zip" class="p-1.5 rounded hover:bg-elevated text-violet-400 hover:text-violet-300"><i data-lucide="file-archive" class="w-3.5 h-3.5"></i></button>
              <button type="button" onclick="openTransferModal('${esc(sKey)}', '${esc(currentPath)}')" title="Transfer Current Folder to Another Node" class="p-1.5 rounded hover:bg-elevated text-sky-400 hover:text-sky-300"><i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>

          <!-- Breadcrumbs -->
          <div class="px-2.5 py-1.5 border-b border-borderline bg-canvas/60 flex items-center gap-1 flex-wrap">
            ${currentPath ? `<button type="button" onclick="navigateToFolder('${esc(parentDirOf(currentPath))}')" title="Up one level" class="p-1 rounded hover:bg-elevated text-slate-400 hover:text-white mr-0.5"><i data-lucide="arrow-up" class="w-3 h-3"></i></button>` : ''}
            ${renderBreadcrumbHtml(currentPath)}
          </div>

          <!-- Filter + Upload Progress -->
          <div class="p-2 border-b border-borderline space-y-2">
            <div class="relative">
              <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"></i>
              <input type="text" value="${esc(fileState.filter)}" oninput="updateFileFilter(this.value)" placeholder="Filter current folder..." class="w-full bg-canvas border border-borderline rounded-md pl-8 pr-2 py-1 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-emerald-500/60" />
            </div>
            ${fileState.uploadProgress ? `
              <div class="bg-canvas border border-borderline rounded-md p-2 space-y-1">
                <div class="flex justify-between text-[11px] font-mono">
                  <span class="text-emerald-300 truncate">${esc(fileState.uploadProgress.label)}</span>
                  <span class="text-slate-300">${fileState.uploadProgress.pct}%</span>
                </div>
                <div class="h-1.5 bg-panel rounded-full overflow-hidden">
                  <div class="h-full bg-emerald-500 transition-all" style="width:${fileState.uploadProgress.pct}%"></div>
                </div>
              </div>
            ` : ''}
          </div>

          <!-- Directory Listing -->
          <div id="file-list-container" class="flex-1 overflow-y-auto py-1 select-none text-xs">
            ${fileState.loadingByServer[sKey] ? `
              <div class="p-6 text-center text-slate-400 text-xs">Loading directory...</div>
            ` : fileState.errorByServer[sKey] ? `
              <div class="p-4 m-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 space-y-2">
                <p>${esc(fileState.errorByServer[sKey])}</p>
                <button type="button" onclick="refreshCurrentDirectory()" class="px-2.5 py-1 rounded bg-elevated text-slate-200">Retry</button>
              </div>
            ` : filtered.length ? filtered.map((entry) => {
              const fullPath = joinPath(currentPath, entry.name);
              const isSelected = !entry.is_dir && activePath === fullPath;
              const sizeStr = entry.is_dir ? 'DIR' : window.formatBytes(entry.size_bytes || 0);
              return `
                <div
                  onclick="${entry.is_dir ? `navigateToFolder('${esc(fullPath)}')` : `openFileInEditor('${esc(fullPath)}')`}"
                  oncontextmenu="openFileContextMenu(event, '${esc(fullPath)}', ${entry.is_dir ? 'true' : 'false'})"
                  class="group flex items-center justify-between gap-2 px-3 py-1.5 cursor-pointer ${isSelected ? 'bg-emerald-500/15 text-emerald-300' : 'text-slate-300 hover:bg-elevated/70'}"
                >
                  <div class="flex items-center gap-2 min-w-0">
                    <i data-lucide="${entry.is_dir ? 'folder' : getFileIcon(entry.name)}" class="w-4 h-4 shrink-0 ${entry.is_dir ? 'text-sky-400' : getFileIconColor(entry.name)}"></i>
                    <span class="truncate font-mono text-[12px]">${esc(entry.name)}</span>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <span class="text-[10px] font-mono text-slate-500 group-hover:hidden">${sizeStr}</span>
                    <div class="hidden group-hover:flex items-center gap-0.5" onclick="event.stopPropagation()">
                      <button type="button" onclick="promptRenameFile('${esc(fullPath)}')" title="Rename" class="p-1 rounded hover:bg-slate-700 text-slate-400 hover:text-white"><i data-lucide="pencil" class="w-3 h-3"></i></button>
                      <button type="button" onclick="openTransferModal('${esc(sKey)}', '${esc(fullPath)}')" title="Transfer to Node" class="p-1 rounded hover:bg-slate-700 text-sky-400 hover:text-sky-300"><i data-lucide="arrow-left-right" class="w-3 h-3"></i></button>
                      <button type="button" onclick="confirmDeleteFile('${esc(fullPath)}', ${entry.is_dir ? 'true' : 'false'})" title="Delete" class="p-1 rounded hover:bg-rose-500/20 text-rose-400"><i data-lucide="trash-2" class="w-3 h-3"></i></button>
                    </div>
                  </div>
                </div>
              `;
            }).join('') : `
              <div class="p-6 text-center text-slate-500 text-xs">
                ${q ? 'No files match filter.' : 'Folder is empty. Drag & drop files here to upload.'}
              </div>
            `}
          </div>
        </aside>

        <!-- Right Editor Pane -->
        <section class="flex-1 flex flex-col min-w-0 min-h-0 bg-canvas">
          <div class="h-9 shrink-0 bg-[#12171e] border-b border-borderline flex items-center overflow-x-auto">
            ${srvTabs.length ? srvTabs.map((t) => {
              const isAct = t.path === activePath;
              const name = t.path.split('/').pop();
              return `
                <div onclick="activateFileTab('${esc(t.path)}')" class="group h-full px-3 flex items-center gap-2 border-r border-borderline cursor-pointer text-xs font-mono whitespace-nowrap ${isAct ? 'bg-canvas text-white border-t-2 border-t-emerald-400' : 'text-slate-400 hover:bg-elevated/50'}">
                  <i data-lucide="${getFileIcon(name)}" class="w-3.5 h-3.5 ${getFileIconColor(name)}"></i>
                  <span>${esc(name)}</span>
                  ${t.dirty ? '<span class="w-2 h-2 rounded-full bg-amber-400" title="Unsaved changes"></span>' : ''}
                  <button type="button" onclick="event.stopPropagation(); closeFileTab('${esc(t.path)}')" class="p-0.5 rounded hover:bg-elevated text-slate-500 hover:text-white"><i data-lucide="x" class="w-3 h-3"></i></button>
                </div>
              `;
            }).join('') : `<span class="px-3 text-xs text-slate-500 font-mono">No open files</span>`}
          </div>

          <div class="flex-1 min-h-0 flex flex-col overflow-hidden">
            ${activeTabObj ? renderEditorPaneHtml(activeTabObj, sKey) : `
              <div class="flex-1 flex flex-col items-center justify-center text-slate-500 p-6 text-center">
                <i data-lucide="file-code-2" class="w-12 h-12 mb-3 text-slate-700"></i>
                <p class="text-sm text-slate-300">Select a file to view or edit</p>
                <p class="text-xs mt-1">Drag &amp; drop files anywhere in the explorer, or press <kbd class="px-1.5 py-0.5 bg-panel border border-borderline rounded font-mono text-[11px]">Ctrl+S</kbd> to save.</p>
              </div>
            `}
          </div>
        </section>
      </div>
    `;

    lucide.createIcons({ nodes: [main] });
    if (activeTabObj && !activeTabObj.binary && !activeTabObj.visualMode) {
      updateEditorLineNumbers();
    }
  }

  function updateFileFilter(val) {
    fileState.filter = val;
    renderFilesView();
  }

  function renderEditorPaneHtml(tab, sKey) {
    const esc = window.escapeHtml;
    const isProps = tab.path.endsWith('server.properties');

    if (tab.binary) {
      return `
        <div class="px-3.5 py-2 border-b border-borderline bg-panel/60 flex items-center justify-between gap-2 shrink-0">
          <span class="text-xs font-mono text-slate-300">${esc(tab.path)}</span>
          <div class="flex items-center gap-2">
            <button type="button" onclick="openTransferModal('${esc(sKey)}', '${esc(tab.path)}')" class="px-2.5 py-1 rounded-md bg-elevated hover:bg-slate-700 border border-borderline text-xs text-sky-300 inline-flex items-center gap-1">
              <i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i>Transfer
            </button>
          </div>
        </div>
        <div class="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-3">
          <div class="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400">
            <i data-lucide="file-warning" class="w-6 h-6"></i>
          </div>
          <div class="space-y-1 max-w-md">
            <p class="text-sm font-semibold text-white">Binary / Non-UTF-8 File</p>
            <p class="text-xs text-slate-400">${esc(tab.binaryMsg || 'This file cannot be edited as plain UTF-8 text.')}</p>
          </div>
        </div>
      `;
    }

    return `
      <div class="px-3.5 py-2 border-b border-borderline bg-panel/60 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-xs font-mono text-slate-300 truncate">${esc(tab.path)}</span>
          ${tab.dirty ? `<span class="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[10px] font-mono">UNSAVED</span>` : ''}
        </div>
        <div class="flex items-center gap-2">
          ${isProps ? `
            <div class="inline-flex rounded-md bg-canvas border border-borderline p-0.5 text-[11px]">
              <button type="button" onclick="togglePropsVisualMode(false)" class="px-2 py-0.5 rounded ${!tab.visualMode ? 'bg-elevated text-emerald-400' : 'text-slate-400'}">Raw</button>
              <button type="button" onclick="togglePropsVisualMode(true)" class="px-2 py-0.5 rounded ${tab.visualMode ? 'bg-elevated text-emerald-400' : 'text-slate-400'}">Visual</button>
            </div>
          ` : ''}
          <button type="button" onclick="saveActiveFile()" class="px-3 py-1 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1">
            <i data-lucide="save" class="w-3.5 h-3.5"></i>Save
          </button>
        </div>
      </div>
      ${tab.visualMode && isProps ? renderVisualPropertiesForm(tab) : `
        <div class="flex-1 min-h-0 flex overflow-hidden bg-[#0a0d12]">
          <div id="editor-gutter" class="editor-gutter w-12 shrink-0 bg-[#0d1117] border-r border-borderline py-3 pr-2.5 text-right font-mono text-xs text-slate-600 overflow-hidden">1</div>
          <textarea
            id="code-editor-textarea"
            spellcheck="false"
            oninput="handleEditorInput(this.value)"
            onscroll="const g=document.getElementById('editor-gutter'); if(g) g.scrollTop=this.scrollTop;"
            class="editor-textarea flex-1 bg-transparent text-slate-200 font-mono text-xs sm:text-[13px] p-3 focus:outline-none resize-none"
          >${esc(tab.content)}</textarea>
        </div>
      `}
    `;
  }

  function renderVisualPropertiesForm(tab) {
    const esc = window.escapeHtml;
    const map = {};
    tab.content.split('\n').forEach((l) => {
      const i = l.indexOf('=');
      if (i > 0 && !l.trim().startsWith('#')) {
        map[l.slice(0, i).trim()] = l.slice(i + 1).trim();
      }
    });

    window._updProp = (k, v) => {
      const lines = tab.content.split('\n');
      let hit = false;
      const updated = lines.map((l) => {
        if (!l.trim().startsWith('#') && l.trim().startsWith(`${k}=`)) {
          hit = true;
          return `${k}=${v}`;
        }
        return l;
      });
      if (!hit) updated.push(`${k}=${v}`);
      tab.content = updated.join('\n');
      tab.dirty = tab.content !== tab.originalContent;
    };

    return `
      <div class="flex-1 overflow-y-auto p-5 max-w-3xl grid grid-cols-1 sm:grid-cols-2 gap-4 content-start">
        <div class="sm:col-span-2">
          <label class="text-xs text-slate-400">MOTD</label>
          <input type="text" value="${esc(map['motd'] || '')}" oninput="_updProp('motd', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" />
        </div>
        <div>
          <label class="text-xs text-slate-400">Server Port</label>
          <input type="number" value="${esc(map['server-port'] || '25565')}" oninput="_updProp('server-port', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" />
        </div>
        <div>
          <label class="text-xs text-slate-400">Max Players</label>
          <input type="number" value="${esc(map['max-players'] || '20')}" oninput="_updProp('max-players', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" />
        </div>
        <div>
          <label class="text-xs text-slate-400">View Distance</label>
          <input type="number" value="${esc(map['view-distance'] || '10')}" oninput="_updProp('view-distance', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" />
        </div>
        <div>
          <label class="text-xs text-slate-400">Gamemode</label>
          <input type="text" value="${esc(map['gamemode'] || 'survival')}" oninput="_updProp('gamemode', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" />
        </div>
        <div>
          <label class="text-xs text-slate-400">Online Mode</label>
          <select onchange="_updProp('online-mode', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white">
            <option value="true" ${map['online-mode'] !== 'false' ? 'selected' : ''}>true</option>
            <option value="false" ${map['online-mode'] === 'false' ? 'selected' : ''}>false</option>
          </select>
        </div>
        <div>
          <label class="text-xs text-slate-400">Difficulty</label>
          <input type="text" value="${esc(map['difficulty'] || 'normal')}" oninput="_updProp('difficulty', this.value)" class="mt-1 w-full bg-panel border border-borderline rounded-lg px-3 py-2 text-xs font-mono text-white" />
        </div>
      </div>
    `;
  }

  function updateEditorLineNumbers() {
    const ta = document.getElementById('code-editor-textarea');
    const g = document.getElementById('editor-gutter');
    if (!ta || !g) return;
    const count = ta.value.split('\n').length;
    g.innerHTML = Array.from({ length: count }, (_, i) => i + 1).join('<br>');
  }

  function handleEditorInput(val) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const activePath = fileState.activeFilePathByServer[sKey];
    const tab = fileState.openTabs.find((t) => t.serverKey === sKey && t.path === activePath);
    if (!tab) return;
    tab.content = val;
    tab.dirty = tab.content !== tab.originalContent;
    updateEditorLineNumbers();
  }

  async function openFileInEditor(path) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const existing = fileState.openTabs.find((t) => t.serverKey === sKey && t.path === path);
    if (existing) {
      fileState.activeFilePathByServer[sKey] = path;
      renderFilesView();
      return;
    }

    try {
      const resp = await window.BackendAPI.readFile(srv.node_id, srv.server_id, path);
      const content = resp.content ?? '';
      fileState.openTabs.push({
        serverKey: sKey,
        path,
        content,
        originalContent: content,
        dirty: false,
        binary: false,
        binaryMsg: '',
        visualMode: false,
      });
      fileState.activeFilePathByServer[sKey] = path;
      renderFilesView();
    } catch (err) {
      const isBinary = err.status === 415 || /utf-?8|binary/i.test(err.message || '');
      if (isBinary) {
        fileState.openTabs.push({
          serverKey: sKey,
          path,
          content: '',
          originalContent: '',
          dirty: false,
          binary: true,
          binaryMsg: err.message || 'Binary or non-UTF-8 file cannot be opened in the text editor.',
          visualMode: false,
        });
        fileState.activeFilePathByServer[sKey] = path;
        renderFilesView();
      } else {
        window.showToast(err.message || `Failed to read ${path}`, 'error');
      }
    }
  }

  function activateFileTab(path) {
    const srv = window.getActiveServer();
    if (!srv) return;
    fileState.activeFilePathByServer[window.serverKey(srv)] = path;
    renderFilesView();
  }

  function closeFileTab(path) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const idx = fileState.openTabs.findIndex((t) => t.serverKey === sKey && t.path === path);
    if (idx !== -1) fileState.openTabs.splice(idx, 1);
    if (fileState.activeFilePathByServer[sKey] === path) {
      const rem = fileState.openTabs.filter((t) => t.serverKey === sKey);
      fileState.activeFilePathByServer[sKey] = rem.length ? rem[rem.length - 1].path : null;
    }
    renderFilesView();
  }

  function togglePropsVisualMode(v) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const tab = fileState.openTabs.find((t) => t.serverKey === sKey && t.path === fileState.activeFilePathByServer[sKey]);
    if (tab) {
      tab.visualMode = v;
      renderFilesView();
    }
  }

  async function saveActiveFile() {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const tab = fileState.openTabs.find((t) => t.serverKey === sKey && t.path === fileState.activeFilePathByServer[sKey]);
    if (!tab || tab.binary) return;

    try {
      await window.BackendAPI.writeFile(srv.node_id, srv.server_id, tab.path, tab.content);
      tab.originalContent = tab.content;
      tab.dirty = false;
      window.showToast(`Saved ${tab.path}`, 'success');
      renderFilesView();
    } catch (err) {
      window.showToast(err.message || `Failed to save ${tab.path}`, 'error');
    }
  }

  function hasActiveFileOpen() {
    const srv = window.getActiveServer();
    if (!srv) return false;
    return Boolean(fileState.activeFilePathByServer[window.serverKey(srv)]);
  }

  function promptCreateFileOrFolder(type, dirOverride = null) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const esc = window.escapeHtml;
    const sKey = window.serverKey(srv);
    const targetDir = dirOverride !== null ? dirOverride : (fileState.currentPathByServer[sKey] || '');

    window.openModal(`
      <form onsubmit="submitCreateFileOrFolder(event, '${type}', '${esc(targetDir)}')" class="p-5 space-y-4">
        <h3 class="text-sm font-semibold text-white">New ${type === 'folder' ? 'Folder' : 'File'} in /${esc(targetDir)}</h3>
        <input id="ff-create-name" required autofocus placeholder="${type === 'folder' ? 'folder-name' : 'filename.yml'}" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-500" />
        <div class="flex justify-end gap-2">
          <button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs text-slate-300">Cancel</button>
          <button type="submit" class="px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium">Create</button>
        </div>
      </form>
    `);
  }

  async function submitCreateFileOrFolder(event, type, targetDir) {
    event.preventDefault();
    const srv = window.getActiveServer();
    if (!srv) return;
    const rawName = document.getElementById('ff-create-name').value.trim().replace(/^[\/\\]+|[\/\\]+$/g, '');
    if (!rawName) return;
    const fullPath = joinPath(targetDir, rawName);

    try {
      if (type === 'folder') {
        await window.BackendAPI.mkdir(srv.node_id, srv.server_id, fullPath);
      } else {
        await window.BackendAPI.writeFile(srv.node_id, srv.server_id, fullPath, '');
      }
      window.closeModal();
      window.showToast(`Created ${fullPath}`, 'success');
      await loadDirectory(srv, targetDir, true);
      if (type === 'file') {
        await openFileInEditor(fullPath);
      }
    } catch (err) {
      window.showToast(err.message || `Failed to create ${type}`, 'error');
    }
  }

  function promptRenameFile(path) {
    const esc = window.escapeHtml;
    const baseName = path.split('/').pop();
    window.openModal(`
      <form onsubmit="submitRenameFile(event, '${esc(path)}')" class="p-5 space-y-4">
        <h3 class="text-sm font-semibold text-white">Rename "${esc(baseName)}"</h3>
        <input id="ff-rename-input" required autofocus value="${esc(baseName)}" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-sm font-mono text-white focus:outline-none focus:border-emerald-500" />
        <div class="flex justify-end gap-2">
          <button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs text-slate-300">Cancel</button>
          <button type="submit" class="px-3.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium">Rename</button>
        </div>
      </form>
    `);
  }

  async function submitRenameFile(event, oldPath) {
    event.preventDefault();
    const srv = window.getActiveServer();
    if (!srv) return;
    const newName = document.getElementById('ff-rename-input').value.trim().replace(/[\/\\]/g, '');
    if (!newName) return;
    const parent = parentDirOf(oldPath);
    const newPath = joinPath(parent, newName);

    try {
      await window.BackendAPI.renameFile(srv.node_id, srv.server_id, oldPath, newPath);
      const sKey = window.serverKey(srv);
      fileState.openTabs.forEach((t) => {
        if (t.serverKey === sKey && t.path === oldPath) t.path = newPath;
      });
      if (fileState.activeFilePathByServer[sKey] === oldPath) {
        fileState.activeFilePathByServer[sKey] = newPath;
      }
      window.closeModal();
      window.showToast(`Renamed to ${newName}`, 'success');
      await loadDirectory(srv, fileState.currentPathByServer[sKey] || '', true);
    } catch (err) {
      window.showToast(err.message || 'Rename failed', 'error');
    }
  }

  function confirmDeleteFile(path, isDir) {
    const esc = window.escapeHtml;
    window.openModal(`
      <div class="p-5 space-y-4">
        <h3 class="text-sm font-semibold text-rose-400">Delete ${isDir ? 'Folder' : 'File'}?</h3>
        <p class="text-xs font-mono text-slate-300 break-all">${esc(path)}</p>
        <div class="flex justify-end gap-2">
          <button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded bg-elevated text-xs text-slate-300">Cancel</button>
          <button type="button" onclick="executeDeleteFile('${esc(path)}')" class="px-3.5 py-1.5 rounded bg-rose-600 hover:bg-rose-500 text-xs text-white font-medium">Delete</button>
        </div>
      </div>
    `);
  }

  async function executeDeleteFile(path) {
    const srv = window.getActiveServer();
    if (!srv) return;
    try {
      await window.BackendAPI.deleteFile(srv.node_id, srv.server_id, path);
      window.closeModal();
      closeFileTab(path);
      window.showToast(`Deleted ${path}`, 'info');
      await loadDirectory(srv, fileState.currentPathByServer[window.serverKey(srv)] || '', true);
    } catch (err) {
      window.showToast(err.message || 'Delete failed', 'error');
    }
  }

  async function handleFileUploadInput(fileList) {
    const srv = window.getActiveServer();
    if (!srv || !fileList || !fileList.length) return;
    const sKey = window.serverKey(srv);
    const dir = fileState.currentPathByServer[sKey] || '';
    fileState.uploadProgress = { pct: 0, label: `Uploading ${fileList.length} file(s)...` };
    renderFilesView();

    try {
      await window.BackendAPI.uploadFiles(srv.node_id, srv.server_id, dir, fileList, (pct) => {
        fileState.uploadProgress = { pct, label: `Uploading ${fileList.length} file(s)...` };
        renderFilesView();
      });
      window.showToast(`Uploaded ${fileList.length} file(s)`, 'success');
      await loadDirectory(srv, dir, true);
    } catch (err) {
      window.showToast(err.message || 'Upload failed', 'error');
    } finally {
      fileState.uploadProgress = null;
      const inp = document.getElementById('files-upload-input');
      if (inp) inp.value = '';
      renderFilesView();
    }
  }

  async function handleZipUploadInput(fileList) {
    const srv = window.getActiveServer();
    if (!srv || !fileList || !fileList.length) return;
    const file = fileList[0];
    const sKey = window.serverKey(srv);
    const dir = fileState.currentPathByServer[sKey] || '';
    fileState.uploadProgress = { pct: 0, label: `Extracting ${file.name}...` };
    renderFilesView();

    try {
      const resp = await window.BackendAPI.uploadZip(srv.node_id, srv.server_id, dir, file, (pct) => {
        fileState.uploadProgress = { pct, label: pct < 100 ? `Uploading ${file.name}...` : `Extracting ${file.name}...` };
        renderFilesView();
      });
      window.showToast(`Extracted ${resp.extracted_files ?? ''} files from ${file.name}`, 'success');
      await loadDirectory(srv, dir, true);
    } catch (err) {
      window.showToast(err.message || 'Zip extraction failed', 'error');
    } finally {
      fileState.uploadProgress = null;
      const inp = document.getElementById('files-zip-input');
      if (inp) inp.value = '';
      renderFilesView();
    }
  }

  function handleFilesDragEnter(e) {
    e.preventDefault();
    fileState.dragDepth++;
    const ov = document.getElementById('files-drop-overlay');
    if (ov) ov.classList.remove('hidden');
  }

  function handleFilesDragOver(e) {
    e.preventDefault();
  }

  function handleFilesDragLeave(e) {
    e.preventDefault();
    fileState.dragDepth = Math.max(0, fileState.dragDepth - 1);
    if (fileState.dragDepth === 0) {
      const ov = document.getElementById('files-drop-overlay');
      if (ov) ov.classList.add('hidden');
    }
  }

  function handleFilesDrop(e) {
    e.preventDefault();
    fileState.dragDepth = 0;
    const ov = document.getElementById('files-drop-overlay');
    if (ov) ov.classList.add('hidden');

    const dropped = Array.from(e.dataTransfer?.files || []);
    if (!dropped.length) return;

    if (dropped.length === 1 && dropped[0].name.toLowerCase().endsWith('.zip')) {
      const zipFile = dropped[0];
      window._pendingDroppedZip = zipFile;
      const esc = window.escapeHtml;
      window.openModal(`
        <div class="p-5 space-y-4">
          <h3 class="text-sm font-semibold text-white flex items-center gap-2">
            <i data-lucide="file-archive" class="w-4 h-4 text-violet-400"></i>
            Zip Archive Dropped
          </h3>
          <p class="text-xs text-slate-300">
            How would you like to handle <span class="font-mono text-emerald-300">${esc(zipFile.name)}</span>?
          </p>
          <div class="flex flex-wrap justify-end gap-2 pt-2">
            <button type="button" onclick="closeModal()" class="px-3 py-1.5 rounded-lg bg-elevated text-xs text-slate-300">Cancel</button>
            <button type="button" onclick="closeModal(); handleFileUploadInput([window._pendingDroppedZip])" class="px-3.5 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-xs text-slate-200">Upload Raw .zip</button>
            <button type="button" onclick="closeModal(); handleZipUploadInput([window._pendingDroppedZip])" class="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs text-white font-medium">Upload &amp; Extract Here</button>
          </div>
        </div>
      `);
      return;
    }

    handleFileUploadInput(dropped);
  }

  function openFileContextMenu(e, path, isDir) {
    e.preventDefault();
    e.stopPropagation();
    const srv = window.getActiveServer();
    if (!srv) return;
    const esc = window.escapeHtml;
    const sKey = window.serverKey(srv);
    const parentDir = isDir ? path : parentDirOf(path);
    const menu = document.getElementById('file-context-menu');
    if (!menu) return;

    menu.innerHTML = `
      <button type="button" onclick="closeContextMenu(); promptCreateFileOrFolder('file', '${esc(parentDir)}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="file-plus" class="w-3.5 h-3.5 text-slate-400"></i>New File</button>
      <button type="button" onclick="closeContextMenu(); promptCreateFileOrFolder('folder', '${esc(parentDir)}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="folder-plus" class="w-3.5 h-3.5 text-slate-400"></i>New Folder</button>
      <div class="my-1 border-t border-borderline"></div>
      <button type="button" onclick="closeContextMenu(); promptRenameFile('${esc(path)}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs"><i data-lucide="pencil" class="w-3.5 h-3.5 text-slate-400"></i>Rename</button>
      <button type="button" onclick="closeContextMenu(); openTransferModal('${esc(sKey)}', '${esc(path)}')" class="w-full px-3 py-1.5 text-left hover:bg-slate-700/70 flex items-center gap-2 text-xs text-sky-300"><i data-lucide="arrow-left-right" class="w-3.5 h-3.5"></i>Transfer to Node</button>
      <div class="my-1 border-t border-borderline"></div>
      <button type="button" onclick="closeContextMenu(); confirmDeleteFile('${esc(path)}', ${isDir ? 'true' : 'false'})" class="w-full px-3 py-1.5 text-left hover:bg-rose-500/20 text-rose-400 flex items-center gap-2 text-xs"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i>Delete</button>
    `;
    menu.classList.remove('hidden');
    menu.style.left = Math.min(e.clientX, window.innerWidth - 215) + 'px';
    menu.style.top = Math.min(e.clientY, window.innerHeight - 220) + 'px';
    lucide.createIcons({ nodes: [menu] });
  }

  function closeContextMenu() {
    const menu = document.getElementById('file-context-menu');
    if (menu) menu.classList.add('hidden');
  }

  document.addEventListener('click', closeContextMenu);

  window.renderFilesView = renderFilesView;
  window.refreshCurrentDirectory = refreshCurrentDirectory;
  window.navigateToFolder = navigateToFolder;
  window.updateFileFilter = updateFileFilter;
  window.openFileInEditor = openFileInEditor;
  window.activateFileTab = activateFileTab;
  window.closeFileTab = closeFileTab;
  window.togglePropsVisualMode = togglePropsVisualMode;
  window.handleEditorInput = handleEditorInput;
  window.saveActiveFile = saveActiveFile;
  window.hasActiveFileOpen = hasActiveFileOpen;
  window.promptCreateFileOrFolder = promptCreateFileOrFolder;
  window.submitCreateFileOrFolder = submitCreateFileOrFolder;
  window.promptRenameFile = promptRenameFile;
  window.submitRenameFile = submitRenameFile;
  window.confirmDeleteFile = confirmDeleteFile;
  window.executeDeleteFile = executeDeleteFile;
  window.handleFileUploadInput = handleFileUploadInput;
  window.handleZipUploadInput = handleZipUploadInput;
  window.handleFilesDragEnter = handleFilesDragEnter;
  window.handleFilesDragOver = handleFilesDragOver;
  window.handleFilesDragLeave = handleFilesDragLeave;
  window.handleFilesDrop = handleFilesDrop;
  window.openFileContextMenu = openFileContextMenu;
  window.closeContextMenu = closeContextMenu;
})();
