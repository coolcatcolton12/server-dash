(() => {
  'use strict';

  const modsState = {
    folderByServer: {},     // serverKey -> 'mods' | 'plugins' | 'modules'
    entriesByServer: {},    // `${serverKey}::${folder}` -> FileEntry[]
    loadingByServer: {},    // serverKey -> bool
    errorByServer: {},      // serverKey -> string | null
    filter: '',
    uploadProgress: null,   // { pct, label } | null
    // Modrinth updates state
    updatesByKey: {},       // `${serverKey}::${folder}` -> ModUpdateCheckResponse
    checkingUpdates: false,
    applyingUpdates: false,
    // Modrinth state
    mrQuery: '',
    mrLoaderByServer: {},   // serverKey -> 'fabric' | 'forge' | 'neoforge' | 'paper' | 'purpur'
    mrVersionByServer: {},  // serverKey -> string
    mrResults: [],
    mrSearched: false,
    mrLoading: false,
    mrError: null,
    mrInstallingId: null,
  };

  function defaultFolderForServer(srv) {
    const loader = String(srv.loader || '').toLowerCase();
    if (loader === 'paper' || loader === 'purpur') return 'plugins';
    if (loader === 'horizon') return 'modules';
    return 'mods';
  }

  function defaultModrinthLoader(srv) {
    const loader = String(srv.loader || '').toLowerCase();
    if (['fabric', 'forge', 'neoforge', 'paper', 'purpur'].includes(loader)) {
      return loader;
    }
    return 'fabric';
  }

  function getTargetFolder(srv) {
    const sKey = window.serverKey(srv);
    if (!modsState.folderByServer[sKey]) {
      modsState.folderByServer[sKey] = defaultFolderForServer(srv);
    }
    return modsState.folderByServer[sKey];
  }

  async function loadModsFolder(srv, force = false) {
    const sKey = window.serverKey(srv);
    const folder = getTargetFolder(srv);
    const cacheKey = `${sKey}::${folder}`;

    if (!force && Array.isArray(modsState.entriesByServer[cacheKey])) {
      renderModsView();
      return;
    }

    modsState.loadingByServer[sKey] = true;
    modsState.errorByServer[sKey] = null;
    renderModsView();

    try {
      const resp = await window.BackendAPI.listFiles(srv.node_id, srv.server_id, folder);
      const entries = (resp.entries || []).filter((e) => !e.is_dir).sort((a, b) => a.name.localeCompare(b.name));
      modsState.entriesByServer[cacheKey] = entries;
      modsState.errorByServer[sKey] = null;
    } catch (err) {
      const msg = err.message || '';
      if (err.status === 404 || /not found|does not exist|no such file/i.test(msg)) {
        modsState.entriesByServer[cacheKey] = [];
        modsState.errorByServer[sKey] = null;
      } else {
        modsState.errorByServer[sKey] = msg || `Failed to load /${folder}`;
      }
    } finally {
      modsState.loadingByServer[sKey] = false;
      if (window.state.activeServerKey === sKey && window.state.activeTab === 'mods') {
        renderModsView();
      }
    }
  }

  function isToggleableExtension(name) {
    return /\.(jar|so|dll)(\.disabled)?$/i.test(name);
  }

  function formatDownloads(num) {
    const n = Number(num || 0);
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
  }

  function renderModsView() {
    const main = document.getElementById('main-content');
    const srv = window.getActiveServer();
    if (!main || !srv) return;

    const esc = window.escapeHtml;
    const sKey = window.serverKey(srv);
    const folder = getTargetFolder(srv);
    const cacheKey = `${sKey}::${folder}`;

    if (modsState.entriesByServer[cacheKey] === undefined && !modsState.loadingByServer[sKey] && !modsState.errorByServer[sKey]) {
      loadModsFolder(srv, true);
      return;
    }

    if (!modsState.mrLoaderByServer[sKey]) {
      modsState.mrLoaderByServer[sKey] = defaultModrinthLoader(srv);
    }
    if (modsState.mrVersionByServer[sKey] === undefined) {
      modsState.mrVersionByServer[sKey] = srv.version || '';
    }

    const mrLoader = modsState.mrLoaderByServer[sKey];
    const mrVersion = modsState.mrVersionByServer[sKey];
    const allFiles = modsState.entriesByServer[cacheKey] || [];
    const q = modsState.filter.trim().toLowerCase();
    const list = q ? allFiles.filter((f) => f.name.toLowerCase().includes(q)) : allFiles;
    const updateResp = modsState.updatesByKey[cacheKey] || null;
    const updateItems = Array.isArray(updateResp?.items) ? updateResp.items : [];
    const updateMap = {};
    updateItems.forEach((item) => {
      if (item && item.filename) updateMap[item.filename] = item;
    });
    const availableUpdates = updateItems.filter((item) => item.status === 'update_available');
    const targetLabel = [updateResp?.loader || mrLoader, updateResp?.game_version || mrVersion].filter(Boolean).join(' ');

    main.innerHTML = `
      <div class="h-full overflow-y-auto p-4 sm:p-6 max-w-7xl mx-auto">
        <div class="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">

          <!-- LEFT: INSTALLED MODS / PLUGINS / MODULES -->
          <section class="xl:col-span-6 space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 class="text-base font-semibold text-white flex items-center gap-2">
                  <i data-lucide="puzzle" class="w-4 h-4 text-emerald-400"></i>
                  Installed <span class="font-mono text-emerald-400">/${esc(folder)}</span>
                </h2>
                <p class="text-xs text-slate-400">Toggle files to rename <span class="font-mono">.jar/.so</span> &harr; <span class="font-mono">.disabled</span> on disk.</p>
              </div>
              <div class="flex items-center gap-1.5">
                <div class="inline-flex rounded-lg bg-panel border border-borderline p-0.5 text-[11px] font-mono">
                  ${['mods', 'plugins', 'modules'].map((f) => `
                    <button type="button" onclick="switchModsFolder('${f}')" class="px-2.5 py-1 rounded-md transition-colors ${folder === f ? 'bg-elevated text-emerald-400 font-semibold' : 'text-slate-400 hover:text-white'}">${f}</button>
                  `).join('')}
                </div>
                <button
                  type="button"
                  onclick="checkModsForUpdates()"
                  ${modsState.checkingUpdates || modsState.applyingUpdates ? 'disabled' : ''}
                  title="Check Modrinth for updates"
                  class="px-2.5 py-1.5 rounded-lg bg-panel hover:bg-elevated border border-borderline text-xs text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <i data-lucide="${modsState.checkingUpdates ? 'loader-2' : 'sparkles'}" class="w-3.5 h-3.5 text-amber-400 ${modsState.checkingUpdates ? 'animate-spin' : ''}"></i>
                  <span>${modsState.checkingUpdates ? 'Checking...' : 'Check Updates'}</span>
                </button>
                <button type="button" onclick="refreshModsFolder()" title="Refresh" class="p-1.5 rounded-lg bg-panel hover:bg-elevated border border-borderline text-slate-300">
                  <i data-lucide="refresh-cw" class="w-3.5 h-3.5"></i>
                </button>
              </div>
            </div>

            <!-- Upload Dropzone -->
            <input id="mods-upload-input" type="file" multiple accept=".jar,.so,.dll,.disabled,.zip" class="hidden" onchange="handleModsFileUpload(this.files)" />
            <div
              onclick="document.getElementById('mods-upload-input').click()"
              ondragover="event.preventDefault(); this.classList.add('border-emerald-500', 'bg-emerald-500/5')"
              ondragleave="this.classList.remove('border-emerald-500', 'bg-emerald-500/5')"
              ondrop="event.preventDefault(); this.classList.remove('border-emerald-500', 'bg-emerald-500/5'); handleModsFileUpload(event.dataTransfer.files)"
              class="border-2 border-dashed border-borderline hover:border-emerald-500/60 bg-panel/60 rounded-xl p-4 text-center cursor-pointer transition-colors"
            >
              <i data-lucide="upload-cloud" class="w-6 h-6 text-emerald-400 mx-auto mb-1"></i>
              <p class="text-xs font-medium text-slate-200">Drag &amp; drop <span class="font-mono">.jar</span> / <span class="font-mono">.so</span> / <span class="font-mono">.dll</span> files here, or click to browse</p>
              <p class="text-[11px] text-slate-500 mt-0.5">Uploads directly into <span class="font-mono">/${esc(folder)}</span> on ${esc(srv.node_name)}</p>
            </div>

            ${modsState.uploadProgress ? `
              <div class="bg-panel border border-borderline rounded-lg p-3 space-y-1.5">
                <div class="flex justify-between text-xs font-mono">
                  <span class="text-emerald-300 truncate">${esc(modsState.uploadProgress.label)}</span>
                  <span class="text-slate-300">${modsState.uploadProgress.pct}%</span>
                </div>
                <div class="h-1.5 bg-canvas rounded-full overflow-hidden">
                  <div class="h-full bg-emerald-500 transition-all" style="width:${modsState.uploadProgress.pct}%"></div>
                </div>
              </div>
            ` : ''}

            <!-- Search Installed -->
            <div class="relative">
              <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"></i>
              <input type="text" value="${esc(modsState.filter)}" oninput="updateModsFilter(this.value)" placeholder="Filter installed files in /${esc(folder)}..." class="w-full bg-panel border border-borderline rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
            </div>

            ${availableUpdates.length ? `
              <div class="bg-amber-500/10 border border-amber-500/30 rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <div class="flex items-center gap-2 text-xs text-amber-200 min-w-0">
                  <i data-lucide="arrow-up-circle" class="w-4 h-4 text-amber-400 shrink-0"></i>
                  <span class="truncate"><span class="font-semibold">${availableUpdates.length}</span> update(s) available${targetLabel ? ` for <span class="font-mono text-amber-100">${esc(targetLabel)}</span>` : ''}</span>
                </div>
                <button
                  type="button"
                  onclick="applyAllModUpdates()"
                  ${modsState.applyingUpdates ? 'disabled' : ''}
                  class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
                >
                  <i data-lucide="${modsState.applyingUpdates ? 'loader-2' : 'download'}" class="w-3.5 h-3.5 ${modsState.applyingUpdates ? 'animate-spin' : ''}"></i>
                  <span>${modsState.applyingUpdates ? 'Updating...' : `Update All (${availableUpdates.length})`}</span>
                </button>
              </div>
            ` : ''}

            <!-- Installed Files List -->
            <div class="bg-panel border border-borderline rounded-xl divide-y divide-borderline">
              ${modsState.loadingByServer[sKey] ? `
                <div class="p-6 text-center text-xs text-slate-400">Loading /${esc(folder)}...</div>
              ` : modsState.errorByServer[sKey] ? `
                <div class="p-4 text-xs text-rose-300 flex items-center justify-between">
                  <span>${esc(modsState.errorByServer[sKey])}</span>
                  <button type="button" onclick="refreshModsFolder()" class="px-2.5 py-1 rounded bg-elevated text-slate-200">Retry</button>
                </div>
              ` : list.length ? list.map((file) => {
                const disabled = file.name.toLowerCase().endsWith('.disabled');
                const canToggle = isToggleableExtension(file.name);
                const sizeStr = window.formatBytes(file.size_bytes || 0);
                const upd = updateMap[file.name] || null;
                const safeArg = esc(file.name.replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
                const verFallback = updateResp?.game_version || mrVersion || 'target';
                let statusBadge = '';
                if (upd) {
                  if (upd.status === 'update_available') {
                    const currV = upd.current_version || '?';
                    const nextV = upd.latest_version || '?';
                    statusBadge = `<span class="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-mono">${esc(currV)} &rarr; ${esc(nextV)}</span>`;
                  } else if (upd.status === 'up_to_date') {
                    statusBadge = `<span class="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-[10px] font-mono">Up to date</span>`;
                  } else if (upd.status === 'incompatible') {
                    statusBadge = `<span class="px-1.5 py-0.5 rounded bg-slate-500/15 border border-slate-500/30 text-slate-300 text-[10px] font-mono">No build for ${esc(verFallback)}</span>`;
                  } else if (upd.status === 'not_on_modrinth') {
                    statusBadge = `<span class="px-1.5 py-0.5 rounded bg-canvas border border-borderline text-slate-500 text-[10px] font-mono">Local</span>`;
                  }
                }
                return `
                  <div class="p-3.5 flex items-center justify-between gap-3 ${disabled ? 'opacity-60' : ''}">
                    <div class="flex items-center gap-3 min-w-0">
                      <div class="w-8 h-8 rounded-lg bg-elevated border border-borderline flex items-center justify-center shrink-0 ${disabled ? 'text-slate-500' : 'text-emerald-400'}">
                        <i data-lucide="package" class="w-4 h-4"></i>
                      </div>
                      <div class="min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                          <p class="text-xs font-mono font-semibold text-white truncate">${esc(file.name)}</p>
                          ${statusBadge}
                        </div>
                        <p class="text-[11px] font-mono text-slate-400 mt-0.5">${sizeStr}${disabled ? ' • Disabled' : ''}</p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2.5 shrink-0">
                      ${upd && upd.status === 'update_available' ? `
                        <button
                          type="button"
                          onclick="applySingleModUpdate('${safeArg}')"
                          ${modsState.applyingUpdates ? 'disabled' : ''}
                          class="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                          title="Update ${esc(file.name)} to ${esc(upd.latest_version || 'latest')}"
                        >
                          <i data-lucide="arrow-up-circle" class="w-3 h-3"></i>
                          <span>Update</span>
                        </button>
                      ` : ''}
                      ${canToggle ? `
                        <button
                          type="button"
                          onclick="toggleModFile('${safeArg}')"
                          class="w-10 h-5 rounded-full relative transition-colors ${disabled ? 'bg-slate-700' : 'bg-emerald-500'}"
                          title="${disabled ? 'Enable' : 'Disable'}"
                        >
                          <span class="absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${disabled ? '' : 'translate-x-5'}"></span>
                        </button>
                      ` : ''}
                      <button
                        type="button"
                        onclick="deleteModFile('${safeArg}')"
                        class="p-1.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 text-rose-400"
                        title="Delete file"
                      >
                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                      </button>
                    </div>
                  </div>
                `;
              }).join('') : `
                <div class="p-6 text-center text-xs text-slate-500">
                  No files found in <span class="font-mono">/${esc(folder)}</span>. Upload a file or install from Modrinth.
                </div>
              `}
            </div>
          </section>

          <!-- RIGHT: MODRINTH BROWSER -->
          <section class="xl:col-span-6 space-y-4">
            <div>
              <h2 class="text-base font-semibold text-white flex items-center gap-2">
                <i data-lucide="compass" class="w-4 h-4 text-sky-400"></i>
                Modrinth Browser
              </h2>
              <p class="text-xs text-slate-400">Search and 1-click install mods or plugins directly into <span class="font-mono text-emerald-400">/${esc(folder)}</span>.</p>
            </div>

            <form onsubmit="submitModrinthSearch(event)" class="bg-panel border border-borderline rounded-xl p-3.5 space-y-3">
              <div class="flex gap-2">
                <div class="relative flex-1">
                  <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2"></i>
                  <input id="mr-query" type="text" value="${esc(modsState.mrQuery)}" oninput="modsState.mrQuery=this.value" placeholder="Search Lithium, EssentialsX, LuckPerms..." class="w-full bg-canvas border border-borderline rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500" />
                </div>
                <button type="submit" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium inline-flex items-center gap-1.5 shrink-0">
                  <i data-lucide="search" class="w-3.5 h-3.5"></i>Search
                </button>
              </div>
              <div class="grid grid-cols-2 gap-2.5">
                <div>
                  <label class="block text-[11px] text-slate-400 mb-1">Loader</label>
                  <select id="mr-loader" onchange="updateModrinthLoader(this.value)" class="w-full bg-canvas border border-borderline rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-emerald-500">
                    ${['fabric', 'forge', 'neoforge', 'paper', 'purpur'].map((l) => `
                      <option value="${l}" ${mrLoader === l ? 'selected' : ''}>${l}</option>
                    `).join('')}
                  </select>
                </div>
                <div>
                  <label class="block text-[11px] text-slate-400 mb-1">Minecraft Version</label>
                  <input id="mr-version" type="text" value="${esc(mrVersion)}" oninput="updateModrinthVersion(this.value)" placeholder="e.g. 1.21.4 (optional)" class="w-full bg-canvas border border-borderline rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-emerald-500" />
                </div>
              </div>
            </form>

            ${modsState.mrLoading ? `
              <div class="bg-panel border border-borderline rounded-xl p-8 text-center text-xs text-slate-400">
                Searching Modrinth...
              </div>
            ` : modsState.mrError ? `
              <div class="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-xs text-rose-300">
                ${esc(modsState.mrError)}
              </div>
            ` : modsState.mrResults.length ? `
              <div class="space-y-2.5">
                ${modsState.mrResults.map((proj) => {
                  const isInstalling = modsState.mrInstallingId === proj.project_id;
                  return `
                    <div class="bg-panel border border-borderline hover:border-slate-600 rounded-xl p-3.5 flex items-start justify-between gap-3 transition-colors">
                      <div class="flex items-start gap-3 min-w-0">
                        ${proj.icon_url
                          ? `<img src="${esc(proj.icon_url)}" alt="" class="w-10 h-10 rounded-lg object-cover bg-canvas border border-borderline shrink-0" />`
                          : `<div class="w-10 h-10 rounded-lg bg-elevated border border-borderline flex items-center justify-center text-emerald-400 shrink-0"><i data-lucide="box" class="w-5 h-5"></i></div>`
                        }
                        <div class="min-w-0">
                          <div class="flex items-center gap-2 flex-wrap">
                            <h3 class="text-sm font-semibold text-white truncate">${esc(proj.title)}</h3>
                            <span class="text-[11px] text-slate-400">by ${esc(proj.author || 'unknown')}</span>
                            <span class="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-1.5 py-0.5 rounded">${formatDownloads(proj.downloads)} dl</span>
                          </div>
                          <p class="text-xs text-slate-400 line-clamp-2 mt-1">${esc(proj.description || '')}</p>
                          ${Array.isArray(proj.categories) && proj.categories.length ? `
                            <div class="flex items-center gap-1 flex-wrap mt-1.5">
                              ${proj.categories.slice(0, 4).map((c) => `<span class="px-1.5 py-0.5 rounded bg-canvas border border-borderline text-[10px] font-mono text-slate-400">${esc(c)}</span>`).join('')}
                            </div>
                          ` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onclick="installModrinthProject('${esc(proj.project_id)}')"
                        ${modsState.mrInstallingId ? 'disabled' : ''}
                        class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-medium inline-flex items-center gap-1 shrink-0"
                      >
                        <i data-lucide="${isInstalling ? 'loader-2' : 'download'}" class="w-3.5 h-3.5 ${isInstalling ? 'animate-spin' : ''}"></i>
                        <span>${isInstalling ? 'Installing...' : 'Install'}</span>
                      </button>
                    </div>
                  `;
                }).join('')}
              </div>
            ` : `
              <div class="bg-panel border border-borderline rounded-xl p-8 text-center text-xs text-slate-500">
                ${modsState.mrSearched ? 'No Modrinth projects matched your query.' : 'Search Modrinth above to browse compatible mods & plugins.'}
              </div>
            `}
          </section>

        </div>
      </div>
    `;

    lucide.createIcons({ nodes: [main] });
  }

  function switchModsFolder(folder) {
    const srv = window.getActiveServer();
    if (!srv) return;
    modsState.folderByServer[window.serverKey(srv)] = folder;
    loadModsFolder(srv, false);
  }

  function refreshModsFolder() {
    const srv = window.getActiveServer();
    if (!srv) return;
    loadModsFolder(srv, true);
  }

  function updateModsFilter(val) {
    modsState.filter = val;
    renderModsView();
  }

  function updateModrinthLoader(val) {
    const srv = window.getActiveServer();
    if (!srv) return;
    modsState.mrLoaderByServer[window.serverKey(srv)] = val;
  }

  function updateModrinthVersion(val) {
    const srv = window.getActiveServer();
    if (!srv) return;
    modsState.mrVersionByServer[window.serverKey(srv)] = val;
  }

  async function toggleModFile(filename) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const folder = getTargetFolder(srv);
    const isDisabled = filename.toLowerCase().endsWith('.disabled');
    const targetName = isDisabled ? filename.slice(0, -'.disabled'.length) : `${filename}.disabled`;

    try {
      await window.BackendAPI.renameFile(
        srv.node_id,
        srv.server_id,
        `${folder}/${filename}`,
        `${folder}/${targetName}`
      );
      window.showToast(`${targetName} (${isDisabled ? 'enabled' : 'disabled'})`, 'info');
      delete modsState.updatesByKey[`${window.serverKey(srv)}::${folder}`];
      await loadModsFolder(srv, true);
    } catch (err) {
      window.showToast(err.message || 'Failed to toggle file', 'error');
    }
  }

  async function deleteModFile(filename) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const folder = getTargetFolder(srv);
    try {
      await window.BackendAPI.deleteFile(srv.node_id, srv.server_id, `${folder}/${filename}`);
      window.showToast(`Deleted ${filename}`, 'info');
      delete modsState.updatesByKey[`${window.serverKey(srv)}::${folder}`];
      await loadModsFolder(srv, true);
    } catch (err) {
      window.showToast(err.message || 'Failed to delete file', 'error');
    }
  }

  async function handleModsFileUpload(fileList) {
    const srv = window.getActiveServer();
    if (!srv || !fileList || !fileList.length) return;
    const folder = getTargetFolder(srv);
    modsState.uploadProgress = { pct: 0, label: `Uploading ${fileList.length} file(s) to /${folder}...` };
    renderModsView();

    try {
      await window.BackendAPI.uploadFiles(srv.node_id, srv.server_id, folder, fileList, (pct) => {
        modsState.uploadProgress = { pct, label: `Uploading to /${folder}...` };
        renderModsView();
      });
      window.showToast(`Uploaded ${fileList.length} file(s) to /${folder}`, 'success');
      delete modsState.updatesByKey[`${window.serverKey(srv)}::${folder}`];
      await loadModsFolder(srv, true);
    } catch (err) {
      window.showToast(err.message || 'Upload failed', 'error');
    } finally {
      modsState.uploadProgress = null;
      const inp = document.getElementById('mods-upload-input');
      if (inp) inp.value = '';
      renderModsView();
    }
  }

  async function submitModrinthSearch(event) {
    event.preventDefault();
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const q = (document.getElementById('mr-query')?.value ?? modsState.mrQuery).trim();
    const loader = document.getElementById('mr-loader')?.value || modsState.mrLoaderByServer[sKey] || '';
    const version = (document.getElementById('mr-version')?.value ?? modsState.mrVersionByServer[sKey] ?? '').trim();

    modsState.mrQuery = q;
    modsState.mrLoaderByServer[sKey] = loader;
    modsState.mrVersionByServer[sKey] = version;
    modsState.mrLoading = true;
    modsState.mrError = null;
    modsState.mrSearched = true;
    renderModsView();

    try {
      const results = await window.BackendAPI.searchModrinth(q, loader, version);
      modsState.mrResults = Array.isArray(results) ? results : (results.hits || []);
    } catch (err) {
      modsState.mrError = err.message || 'Modrinth search failed';
      modsState.mrResults = [];
    } finally {
      modsState.mrLoading = false;
      renderModsView();
    }
  }

  async function installModrinthProject(projectId) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const folder = getTargetFolder(srv);
    const loader = modsState.mrLoaderByServer[sKey] || null;
    const gameVersion = (modsState.mrVersionByServer[sKey] || '').trim() || null;

    modsState.mrInstallingId = projectId;
    renderModsView();

    try {
      const resp = await window.BackendAPI.installModrinth(srv.node_id, srv.server_id, {
        project_id: projectId,
        loader,
        game_version: gameVersion,
        dest_dir: folder,
      });
      window.showToast(`Installed ${resp.filename || 'mod'} (${resp.version_number || ''})`, 'success');
      delete modsState.updatesByKey[`${sKey}::${folder}`];
      await loadModsFolder(srv, true);
    } catch (err) {
      window.showToast(err.message || 'Modrinth install failed', 'error');
    } finally {
      modsState.mrInstallingId = null;
      renderModsView();
    }
  }

  async function checkModsForUpdates() {
    const srv = window.getActiveServer();
    if (!srv || modsState.checkingUpdates || modsState.applyingUpdates) return;
    const sKey = window.serverKey(srv);
    const folder = getTargetFolder(srv);
    const cacheKey = `${sKey}::${folder}`;
    const mrLoader = (document.getElementById('mr-loader')?.value || modsState.mrLoaderByServer[sKey] || defaultModrinthLoader(srv)).trim() || null;
    const mrVersion = (document.getElementById('mr-version')?.value ?? modsState.mrVersionByServer[sKey] ?? srv.version ?? '').trim() || null;

    modsState.checkingUpdates = true;
    renderModsView();

    try {
      const resp = await window.BackendAPI.checkModUpdates(srv.node_id, srv.server_id, {
        folder,
        loader: mrLoader,
        game_version: mrVersion,
      });
      modsState.updatesByKey[cacheKey] = resp;
      const items = Array.isArray(resp?.items) ? resp.items : [];
      const avail = items.filter((i) => i.status === 'update_available').length;
      if (avail > 0) {
        window.showToast(`Found ${avail} mod update(s) in /${folder}`, 'info');
      } else {
        window.showToast(`No pending updates found in /${folder}`, 'success');
      }
    } catch (err) {
      window.showToast(err.message || 'Failed to check mod updates', 'error');
    } finally {
      modsState.checkingUpdates = false;
      if (window.state.activeServerKey === sKey && window.state.activeTab === 'mods') {
        renderModsView();
      }
    }
  }

  async function applyModUpdateEntries(srv, folder, cacheKey, entries) {
    if (!entries.length || modsState.applyingUpdates) return;
    const sKey = window.serverKey(srv);
    modsState.applyingUpdates = true;
    renderModsView();

    try {
      const resp = await window.BackendAPI.applyModUpdates(srv.node_id, srv.server_id, {
        folder,
        updates: entries,
      });
      const updated = Array.isArray(resp?.updated) ? resp.updated : [];
      const failed = Array.isArray(resp?.failed) ? resp.failed : [];
      if (updated.length && !failed.length) {
        window.showToast(`Updated ${updated.length} mod(s)`, 'success');
      } else if (updated.length && failed.length) {
        window.showToast(`Updated ${updated.length} mod(s); ${failed.length} failed (${failed.join(', ')})`, 'warn');
      } else if (failed.length) {
        window.showToast(`Failed to update: ${failed.join(', ')}`, 'error');
      } else {
        window.showToast('No mods were updated', 'info');
      }
      delete modsState.updatesByKey[cacheKey];
      await loadModsFolder(srv, true);
    } catch (err) {
      window.showToast(err.message || 'Failed to apply mod updates', 'error');
    } finally {
      modsState.applyingUpdates = false;
      if (window.state.activeServerKey === sKey && window.state.activeTab === 'mods') {
        renderModsView();
      }
    }
  }

  async function applySingleModUpdate(filename) {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const folder = getTargetFolder(srv);
    const cacheKey = `${sKey}::${folder}`;
    const items = modsState.updatesByKey[cacheKey]?.items || [];
    const item = items.find((i) => i.filename === filename && i.status === 'update_available');
    if (!item || !item.latest_filename || !item.download_url) {
      window.showToast('No downloadable update found for this file', 'warn');
      return;
    }
    await applyModUpdateEntries(srv, folder, cacheKey, [{
      old_filename: item.filename,
      new_filename: item.latest_filename,
      download_url: item.download_url,
    }]);
  }

  async function applyAllModUpdates() {
    const srv = window.getActiveServer();
    if (!srv) return;
    const sKey = window.serverKey(srv);
    const folder = getTargetFolder(srv);
    const cacheKey = `${sKey}::${folder}`;
    const items = modsState.updatesByKey[cacheKey]?.items || [];
    const entries = items
      .filter((i) => i.status === 'update_available' && i.latest_filename && i.download_url)
      .map((i) => ({
        old_filename: i.filename,
        new_filename: i.latest_filename,
        download_url: i.download_url,
      }));
    if (!entries.length) {
      window.showToast('No applicable updates available', 'info');
      return;
    }
    await applyModUpdateEntries(srv, folder, cacheKey, entries);
  }

  window.renderModsView = renderModsView;
  window.switchModsFolder = switchModsFolder;
  window.refreshModsFolder = refreshModsFolder;
  window.updateModsFilter = updateModsFilter;
  window.updateModrinthLoader = updateModrinthLoader;
  window.updateModrinthVersion = updateModrinthVersion;
  window.toggleModFile = toggleModFile;
  window.deleteModFile = deleteModFile;
  window.handleModsFileUpload = handleModsFileUpload;
  window.submitModrinthSearch = submitModrinthSearch;
  window.installModrinthProject = installModrinthProject;
  window.checkModsForUpdates = checkModsForUpdates;
  window.applySingleModUpdate = applySingleModUpdate;
  window.applyAllModUpdates = applyAllModUpdates;
})();
