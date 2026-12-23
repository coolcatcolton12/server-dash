(() => {
  'use strict';

  function roleBadgeHtml(role) {
    const isHost = String(role || 'node').toLowerCase() === 'host';
    return isHost
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-emerald-500/15 border border-emerald-500/40 text-emerald-300">HOST</span>`
      : `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold tracking-wider uppercase bg-sky-500/15 border border-sky-500/40 text-sky-300">NODE</span>`;
  }

  function storageBarColor(pct) {
    if (pct > 90) return 'bg-rose-500';
    if (pct > 75) return 'bg-amber-500';
    return 'bg-emerald-500';
  }

  function storageTextColor(pct) {
    if (pct > 90) return 'text-rose-400';
    if (pct > 75) return 'text-amber-400';
    return 'text-emerald-400';
  }

  function mbToGb(mb) {
    return (Number(mb || 0) / 1024);
  }

  function normalizeNodeUrl(raw) {
    let val = String(raw || '').trim();
    if (!val) return '';
    if (!/^https?:\/\//i.test(val)) {
      val = `http://${val}`;
    }
    try {
      const parsed = new URL(val);
      if (!parsed.port) {
        parsed.port = '9090';
      }
      return parsed.toString().replace(/\/+$/, '');
    } catch (_) {
      return val;
    }
  }

  function renderNodeMeshSection(nodes = [], servers = []) {
    const esc = window.escapeHtml;
    const cards = (nodes || []).map((node) => {
      const nodeServers = (servers || []).filter((s) => s.node_id === node.id);
      const srvCount = typeof node.server_count === 'number' ? node.server_count : nodeServers.length;
      const cpuPct = Math.min(100, Math.max(0, Number(node.cpu_percent || 0)));
      const ramUsedGb = mbToGb(node.ram_used_mb);
      const ramTotalGb = mbToGb(node.ram_total_mb);
      const ramPct = ramTotalGb > 0 ? Math.min(100, (ramUsedGb / ramTotalGb) * 100) : 0;

      const diskUsedGb = Number(node.disk_used_gb || 0);
      const diskTotalGb = Number(node.disk_total_gb || 0);
      const diskFreeGb = Number(node.disk_free_gb || Math.max(0, diskTotalGb - diskUsedGb));
      const diskPct = diskTotalGb > 0 ? Math.min(100, (diskUsedGb / diskTotalGb) * 100) : 0;

      const firstSrvKey = nodeServers.length ? window.serverKey(nodeServers[0]) : '';

      return `
        <div class="bg-panel border ${node.online ? 'border-borderline hover:border-slate-600' : 'border-rose-500/30 opacity-85'} rounded-xl p-4 flex flex-col justify-between gap-3.5 transition-all">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="w-2.5 h-2.5 rounded-full shrink-0 ${node.online ? 'bg-emerald-400' : 'bg-rose-500'}"></span>
                <h3 class="text-sm font-semibold text-white truncate">${esc(node.name)}</h3>
                ${roleBadgeHtml(node.role)}
              </div>
              <p class="text-[11px] font-mono text-slate-400 truncate mt-1">${esc(node.url || node.id)} • ${srvCount} server${srvCount === 1 ? '' : 's'}</p>
            </div>
            <span class="px-2 py-0.5 rounded-md text-[10px] font-mono border shrink-0 ${node.online ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}">
              ${node.online ? 'ONLINE' : 'OFFLINE'}
            </span>
          </div>

          <div class="space-y-2.5 text-xs font-mono">
            <div>
              <div class="flex justify-between text-slate-400 mb-1">
                <span>CPU</span>
                <span class="text-amber-400">${node.online ? cpuPct.toFixed(1) + '%' : '--'}</span>
              </div>
              <div class="h-1.5 bg-canvas rounded-full overflow-hidden">
                <div class="h-full bg-amber-500 rounded-full transition-all" style="width:${node.online ? cpuPct : 0}%"></div>
              </div>
            </div>

            <div>
              <div class="flex justify-between text-slate-400 mb-1">
                <span>RAM</span>
                <span class="text-sky-400">${node.online ? `${ramUsedGb.toFixed(1)} / ${ramTotalGb.toFixed(1)} GB` : '--'}</span>
              </div>
              <div class="h-1.5 bg-canvas rounded-full overflow-hidden">
                <div class="h-full bg-sky-500 rounded-full transition-all" style="width:${node.online ? ramPct : 0}%"></div>
              </div>
            </div>

            <div>
              <div class="flex justify-between text-slate-400 mb-1">
                <span>Storage</span>
                <span class="${node.online ? storageTextColor(diskPct) : 'text-slate-500'}">${node.online ? `${diskUsedGb.toFixed(1)} used • ${diskFreeGb.toFixed(1)} free / ${diskTotalGb.toFixed(1)} GB` : '--'}</span>
              </div>
              <div class="h-1.5 bg-canvas rounded-full overflow-hidden">
                <div class="h-full ${storageBarColor(diskPct)} rounded-full transition-all" style="width:${node.online ? diskPct : 0}%"></div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-between gap-1.5 pt-2.5 border-t border-borderline flex-wrap">
            <button
              onclick="openNewServerModal('${esc(node.id)}')"
              ${node.online ? '' : 'disabled'}
              class="flex-1 min-w-[110px] px-2.5 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium inline-flex items-center justify-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              <i data-lucide="plus" class="w-3.5 h-3.5"></i>
              <span>Create Server Here</span>
            </button>
            <button
              onclick="openTransferModal('${esc(firstSrvKey)}')"
              class="px-2.5 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-slate-200 text-xs font-medium inline-flex items-center gap-1"
              title="Transfer server or files"
            >
              <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-sky-400"></i>
              <span>Transfer</span>
            </button>
            <button
              onclick="confirmRemoveNode('${esc(node.id)}', '${esc(node.name)}')"
              class="px-2 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-400 text-xs font-medium inline-flex items-center gap-1"
              title="Remove node from mesh"
            >
              <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
              <span>Remove</span>
            </button>
          </div>
        </div>
      `;
    }).join('');

    return `
      <section class="space-y-3">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-white flex items-center gap-2">
              <i data-lucide="network" class="w-4 h-4 text-emerald-400"></i>
              Server Mesh (Hosts &amp; Nodes)
            </h2>
            <p class="text-xs text-slate-400">Connected machines available for hosting servers and cross-node transfers.</p>
          </div>
          <div class="flex items-center gap-2">
            <button onclick="openTransferModal()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-xs font-medium text-slate-200 transition-colors">
              <i data-lucide="arrow-left-right" class="w-3.5 h-3.5 text-sky-400"></i>
              <span>Transfer</span>
            </button>
            <button onclick="openAddNodeModal()" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i>
              <span>+ Add Node</span>
            </button>
          </div>
        </div>

        ${nodes.length ? `
          <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            ${cards}
          </div>
        ` : `
          <div class="bg-panel border border-borderline rounded-xl p-6 text-center space-y-2">
            <p class="text-sm text-slate-300">No mesh nodes configured yet.</p>
            <p class="text-xs text-slate-500">Add a Host or Node agent to start managing game servers.</p>
            <button onclick="openAddNodeModal()" class="mt-2 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium">
              <i data-lucide="plus" class="w-3.5 h-3.5"></i>Add First Node
            </button>
          </div>
        `}
      </section>
    `;
  }

  function transferStateBadge(stateStr) {
    const s = String(stateStr || 'queued').toLowerCase();
    const map = {
      queued: 'bg-slate-700/60 border-slate-600 text-slate-300',
      running: 'bg-amber-500/15 border-amber-500/40 text-amber-300 animate-pulse-fast',
      completed: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
      failed: 'bg-rose-500/15 border-rose-500/40 text-rose-300',
    };
    return `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono uppercase font-semibold border ${map[s] || map.queued}">${window.escapeHtml(s)}</span>`;
  }

  function renderTransfersSection(transfers = []) {
    const esc = window.escapeHtml;
    const list = (transfers || []).slice().reverse();

    return `
      <section class="space-y-3">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-sm font-semibold text-white flex items-center gap-2">
              <i data-lucide="arrow-left-right" class="w-4 h-4 text-sky-400"></i>
              Cross-Node Transfers
            </h2>
            <p class="text-xs text-slate-400">Live and recent server or folder migrations across mesh machines.</p>
          </div>
          <button onclick="openTransferModal()" class="px-2.5 py-1 rounded-lg bg-elevated hover:bg-slate-700 border border-borderline text-xs text-slate-300 inline-flex items-center gap-1">
            <i data-lucide="send" class="w-3 h-3"></i>New Transfer
          </button>
        </div>

        <div class="bg-panel border border-borderline rounded-xl divide-y divide-borderline">
          ${list.length ? list.map((tr) => {
            const mb = (Number(tr.bytes_transferred || 0) / (1024 * 1024)).toFixed(2);
            const pathLabel = tr.source_path ? `/${esc(tr.source_path)}` : 'Entire Server';
            return `
              <div class="p-3.5 flex flex-wrap items-center justify-between gap-3">
                <div class="min-w-0 space-y-1">
                  <div class="flex items-center gap-2 flex-wrap">
                    ${transferStateBadge(tr.state)}
                    <span class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-canvas border border-borderline text-slate-300">${tr.delete_source ? 'MOVE' : 'COPY'}</span>
                    <span class="text-xs font-mono text-white">
                      ${esc(tr.source_node_id)}/${esc(tr.source_server_id)} <span class="text-slate-500">(${pathLabel})</span>
                      <span class="text-emerald-400 mx-1">&rarr;</span>
                      ${esc(tr.target_node_id)}/${esc(tr.target_server_id)}
                    </span>
                  </div>
                  ${tr.message ? `<p class="text-xs text-slate-400 truncate">${esc(tr.message)}</p>` : ''}
                </div>
                <div class="text-right font-mono text-xs shrink-0">
                  <p class="text-sky-400">${mb} MB</p>
                  <p class="text-[11px] text-slate-400">${Number(tr.files_transferred || 0)} file${Number(tr.files_transferred || 0) === 1 ? '' : 's'}</p>
                </div>
              </div>
            `;
          }).join('') : `
            <div class="p-5 text-center text-xs text-slate-500">
              No active or recent transfers.
            </div>
          `}
        </div>
      </section>
    `;
  }

  function confirmRemoveNode(nodeId, nodeName) {
    const esc = window.escapeHtml;
    window.openModal(`
      <div class="p-5 space-y-4">
        <div class="flex items-center gap-2 text-rose-400">
          <i data-lucide="alert-triangle" class="w-5 h-5"></i>
          <h3 class="text-sm font-semibold">Remove Node "${esc(nodeName)}"?</h3>
        </div>
        <p class="text-xs text-slate-400">
          This disconnects <span class="font-mono text-slate-200">${esc(nodeId)}</span> from the controller mesh configuration. Running servers on the agent itself will not be deleted from disk.
        </p>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-3.5 py-1.5 rounded-lg bg-elevated text-xs text-slate-300">Cancel</button>
          <button type="button" onclick="executeRemoveNode('${esc(nodeId)}')" class="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs text-white font-medium">Remove Node</button>
        </div>
      </div>
    `);
  }

  async function executeRemoveNode(nodeId) {
    try {
      await window.BackendAPI.deleteNode(nodeId);
      window.closeModal();
      window.showToast(`Removed node "${nodeId}"`, 'success');
      if (window.state.activeServerKey && window.state.activeServerKey.startsWith(`${nodeId}::`)) {
        window.selectOverview();
      }
      await window.refreshFleet();
    } catch (err) {
      window.showToast(err.message || 'Failed to remove node', 'error');
    }
  }

  function openAddNodeModal() {
    window.openModal(`
      <div class="px-5 py-3.5 border-b border-borderline flex items-center justify-between bg-[#12171e]">
        <h3 class="text-sm font-semibold text-white flex items-center gap-2">
          <i data-lucide="network" class="w-4 h-4 text-emerald-400"></i>
          Add Mesh Machine (Host / Node)
        </h3>
        <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-white"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form onsubmit="submitAddNodeModal(event)" class="p-5 space-y-4 text-xs">
        <div>
          <label class="block text-slate-300 font-medium mb-1">Node Name</label>
          <input id="an-name" required placeholder="e.g. Node 108 (Garage Rig)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-emerald-500" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="sm:col-span-2">
            <label class="block text-slate-300 font-medium mb-1">IP Address or URL</label>
            <input id="an-url" required placeholder="192.168.1.108 or http://192.168.1.108:9090" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
            <p class="text-[11px] text-slate-500 mt-1">Bare IPs automatically default to <span class="font-mono">http://&lt;ip&gt;:9090</span>.</p>
          </div>
          <div>
            <label class="block text-slate-300 font-medium mb-1">Role</label>
            <select id="an-role" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500">
              <option value="node" selected>NODE</option>
              <option value="host">HOST</option>
            </select>
          </div>
        </div>
        <div>
          <label class="block text-slate-300 font-medium mb-1">Bearer Auth Token</label>
          <input id="an-token" type="password" required placeholder="Agent auth_token from agent.toml" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
        </div>
        <div id="an-error" class="hidden text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2"></div>
        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-3.5 py-2 rounded-lg bg-elevated text-slate-300">Cancel</button>
          <button id="an-submit" type="submit" class="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium inline-flex items-center gap-1.5">
            <i data-lucide="plus" class="w-3.5 h-3.5"></i>Add Node
          </button>
        </div>
      </form>
    `, 'lg');
  }

  async function submitAddNodeModal(event) {
    event.preventDefault();
    const errEl = document.getElementById('an-error');
    const btn = document.getElementById('an-submit');
    if (errEl) errEl.classList.add('hidden');
    if (btn) btn.disabled = true;

    const name = document.getElementById('an-name').value.trim();
    const url = normalizeNodeUrl(document.getElementById('an-url').value);
    const role = document.getElementById('an-role').value;
    const token = document.getElementById('an-token').value;

    try {
      await window.BackendAPI.addNode({ name, url, role, token });
      window.closeModal();
      window.showToast(`Added ${role.toUpperCase()} "${name}"`, 'success');
      await window.refreshFleet();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Failed to add node';
        errEl.classList.remove('hidden');
      }
      if (btn) btn.disabled = false;
    }
  }

  function openTransferModal(prefillSourceKey = null, prefillSourcePath = '') {
    const esc = window.escapeHtml;
    const servers = window.state?.servers || [];
    const nodes = window.state?.nodes || [];

    if (!servers.length) {
      window.showToast('Create or import a server before transferring.', 'warn');
      return;
    }
    if (!nodes.length) {
      window.showToast('No target nodes available.', 'warn');
      return;
    }

    const defaultSourceKey = prefillSourceKey && servers.some((s) => window.serverKey(s) === prefillSourceKey)
      ? prefillSourceKey
      : window.serverKey(servers[0]);
    const srcServer = servers.find((s) => window.serverKey(s) === defaultSourceKey) || servers[0];
    const defaultTargetNode = nodes.find((n) => n.id !== srcServer.node_id && n.online) || nodes.find((n) => n.online) || nodes[0];

    const sourceOptions = servers.map((s) => {
      const k = window.serverKey(s);
      const roleTag = String(s.node_role || 'node').toUpperCase();
      return `<option value="${esc(k)}" ${k === defaultSourceKey ? 'selected' : ''}>${esc(s.name)} — [${roleTag}] ${esc(s.node_name)} (${esc(s.server_id)})</option>`;
    }).join('');

    const targetNodeOptions = nodes.map((n) => {
      const roleTag = String(n.role || 'node').toUpperCase();
      const freeDisk = Number(n.disk_free_gb || 0).toFixed(1);
      const freeRam = Math.max(0, mbToGb(n.ram_total_mb) - mbToGb(n.ram_used_mb)).toFixed(1);
      const statusLabel = n.online ? `Free Disk: ${freeDisk} GB | Free RAM: ${freeRam} GB` : 'OFFLINE';
      return `<option value="${esc(n.id)}" ${n.id === defaultTargetNode.id ? 'selected' : ''} ${n.online ? '' : 'disabled'}>[${roleTag}] ${esc(n.name)} — ${statusLabel}</option>`;
    }).join('');

    window.openModal(`
      <div class="px-5 py-3.5 border-b border-borderline flex items-center justify-between bg-[#12171e]">
        <h3 class="text-sm font-semibold text-white flex items-center gap-2">
          <i data-lucide="arrow-left-right" class="w-4 h-4 text-sky-400"></i>
          Cross-Node Server / File Transfer
        </h3>
        <button type="button" onclick="closeModal()" class="text-slate-400 hover:text-white"><i data-lucide="x" class="w-4 h-4"></i></button>
      </div>
      <form onsubmit="submitTransferModal(event)" class="p-5 space-y-4 text-xs">
        <div>
          <label class="block text-slate-300 font-medium mb-1">Source Server</label>
          <select id="tr-source-key" onchange="updateTransferModalDynamic()" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500">
            ${sourceOptions}
          </select>
        </div>

        <div>
          <label class="block text-slate-300 font-medium mb-1">Subpath (optional — leave blank to transfer ENTIRE server)</label>
          <input id="tr-source-path" value="${esc(prefillSourcePath || '')}" oninput="updateTransferModalDynamic()" placeholder="e.g. world or mods/lithium.jar (blank = entire server)" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 font-mono text-white focus:outline-none focus:border-emerald-500" />
        </div>

        <div>
          <label class="block text-slate-300 font-medium mb-1">Target Node (compare Role, Free Storage &amp; Free RAM)</label>
          <select id="tr-target-node" onchange="updateTransferModalDynamic()" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500">
            ${targetNodeOptions}
          </select>
          <div id="tr-node-capacity" class="mt-2 p-2.5 rounded-lg bg-canvas border border-borderline flex items-center justify-between text-[11px] font-mono"></div>
        </div>

        <div id="tr-entire-wrap">
          <label class="block text-slate-300 font-medium mb-1">New Server Name on Target Node (optional)</label>
          <input id="tr-new-name" placeholder="Defaults to source server name" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500" />
        </div>

        <div id="tr-subpath-wrap" class="hidden">
          <label class="block text-slate-300 font-medium mb-1">Target Server on Target Node</label>
          <select id="tr-target-server" class="w-full bg-canvas border border-borderline rounded-lg px-3 py-2 text-white focus:outline-none focus:border-emerald-500"></select>
        </div>

        <label class="flex items-center gap-2.5 p-3 rounded-lg bg-canvas border border-borderline cursor-pointer">
          <input id="tr-delete-source" type="checkbox" class="w-4 h-4 accent-rose-500" />
          <div>
            <p class="font-medium text-slate-200">Delete source after verified transfer (Move)</p>
            <p class="text-[11px] text-slate-400">If unchecked, files are copied and the original remains untouched.</p>
          </div>
        </label>

        <div id="tr-error" class="hidden text-xs text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2"></div>

        <div class="flex justify-end gap-2 pt-2">
          <button type="button" onclick="closeModal()" class="px-3.5 py-2 rounded-lg bg-elevated text-slate-300">Cancel</button>
          <button id="tr-submit" type="submit" class="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-medium inline-flex items-center gap-1.5">
            <i data-lucide="send" class="w-3.5 h-3.5"></i>Start Transfer
          </button>
        </div>
      </form>
    `, '2xl');

    updateTransferModalDynamic();
  }

  function updateTransferModalDynamic() {
    const esc = window.escapeHtml;
    const nodes = window.state?.nodes || [];
    const servers = window.state?.servers || [];
    const pathVal = (document.getElementById('tr-source-path')?.value || '').trim();
    const targetNodeId = document.getElementById('tr-target-node')?.value;
    const node = nodes.find((n) => n.id === targetNodeId);

    const capEl = document.getElementById('tr-node-capacity');
    if (capEl && node) {
      const freeDisk = Number(node.disk_free_gb || 0).toFixed(1);
      const totalDisk = Number(node.disk_total_gb || 0).toFixed(1);
      const freeRam = Math.max(0, mbToGb(node.ram_total_mb) - mbToGb(node.ram_used_mb)).toFixed(1);
      const totalRam = mbToGb(node.ram_total_mb).toFixed(1);
      capEl.innerHTML = `
        <span class="flex items-center gap-2">${roleBadgeHtml(node.role)} <span class="text-slate-300">${esc(node.name)}</span></span>
        <span class="text-emerald-400">Free Storage: ${freeDisk} / ${totalDisk} GB</span>
        <span class="text-sky-400">Free RAM: ${freeRam} / ${totalRam} GB</span>
      `;
    }

    const entireWrap = document.getElementById('tr-entire-wrap');
    const subpathWrap = document.getElementById('tr-subpath-wrap');
    const targetSrvSelect = document.getElementById('tr-target-server');

    if (pathVal) {
      if (entireWrap) entireWrap.classList.add('hidden');
      if (subpathWrap) subpathWrap.classList.remove('hidden');
      if (targetSrvSelect) {
        const candidates = servers.filter((s) => s.node_id === targetNodeId);
        targetSrvSelect.innerHTML = candidates.length
          ? candidates.map((s) => `<option value="${esc(s.server_id)}">${esc(s.name)} (${esc(s.server_id)})</option>`).join('')
          : `<option value="">No servers on this node</option>`;
      }
    } else {
      if (entireWrap) entireWrap.classList.remove('hidden');
      if (subpathWrap) subpathWrap.classList.add('hidden');
    }
  }

  async function submitTransferModal(event) {
    event.preventDefault();
    const errEl = document.getElementById('tr-error');
    const btn = document.getElementById('tr-submit');
    if (errEl) errEl.classList.add('hidden');
    if (btn) btn.disabled = true;

    const sourceKey = document.getElementById('tr-source-key').value;
    const [sourceNodeId, ...rest] = sourceKey.split('::');
    const sourceServerId = rest.join('::');
    const sourcePathRaw = document.getElementById('tr-source-path').value.trim();
    const targetNodeId = document.getElementById('tr-target-node').value;
    const targetServerId = document.getElementById('tr-target-server')?.value || '';
    const newServerName = document.getElementById('tr-new-name')?.value.trim() || '';
    const deleteSource = Boolean(document.getElementById('tr-delete-source')?.checked);

    if (sourcePathRaw && !targetServerId) {
      if (errEl) {
        errEl.textContent = 'Target node must have a target server when transferring a subpath.';
        errEl.classList.remove('hidden');
      }
      if (btn) btn.disabled = false;
      return;
    }

    const payload = {
      source_node_id: sourceNodeId,
      source_server_id: sourceServerId,
      source_path: sourcePathRaw || null,
      target_node_id: targetNodeId,
      target_server_id: sourcePathRaw ? targetServerId : null,
      new_server_name: !sourcePathRaw && newServerName ? newServerName : null,
      delete_source: deleteSource,
    };

    try {
      await window.BackendAPI.startTransfer(payload);
      window.closeModal();
      window.showToast('Cross-node transfer started', 'info');
      if (typeof window.startFastTransferPolling === 'function') {
        window.startFastTransferPolling();
      }
      await window.refreshFleet();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Failed to start transfer';
        errEl.classList.remove('hidden');
      }
      if (btn) btn.disabled = false;
    }
  }

  window.renderNodeMeshSection = renderNodeMeshSection;
  window.renderTransfersSection = renderTransfersSection;
  window.openAddNodeModal = openAddNodeModal;
  window.submitAddNodeModal = submitAddNodeModal;
  window.confirmRemoveNode = confirmRemoveNode;
  window.executeRemoveNode = executeRemoveNode;
  window.openTransferModal = openTransferModal;
  window.updateTransferModalDynamic = updateTransferModalDynamic;
  window.submitTransferModal = submitTransferModal;
})();
