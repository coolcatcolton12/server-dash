/**
 * Server Dash — Node Mesh & Cross-Node Transfer Modals
 */

import { api } from '../api.js';
import { state, serverKey, escapeHtml, formatBytes } from '../state.js';
import { openModal, closeModal, showToast, confirmDialog, refreshIcons } from '../ui.js';

export function normalizeNodeUrl(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/+$/, '');
  const hasPort = /:\d+(\/|$)/.test(trimmed);
  return `http://${trimmed}${hasPort ? '' : ':9090'}`;
}

export function openAddNodeModal({ onSuccess } = {}) {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">
        <i data-lucide="network" width="18" height="18" class="text-accent"></i>
        Add Mesh Node
      </h3>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
        <i data-lucide="x" width="16" height="16"></i>
      </button>
    </div>
    <form id="add-node-form">
      <div class="modal-body">
        <div class="form-group">
          <label class="form-label" for="node-name">Display Name</label>
          <input id="node-name" class="input" type="text" placeholder="Node 108" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="node-url">Agent Address / URL</label>
          <input id="node-url" class="input mono" type="text" placeholder="192.168.1.108 or http://192.168.1.108:9090" required />
          <span class="form-hint">If scheme or port is omitted, defaults to <span class="mono">http://&lt;ip&gt;:9090</span>.</span>
        </div>
        <div class="form-group">
          <label class="form-label" for="node-token">Shared Auth Token</label>
          <input id="node-token" class="input mono" type="password" placeholder="Agent auth_token from agent.toml" required />
        </div>
        <div class="form-group">
          <label class="form-label" for="node-role">Node Role</label>
          <select id="node-role" class="select">
            <option value="node" selected>Node (Worker Machine)</option>
            <option value="host">Host (Primary Controller Machine)</option>
          </select>
        </div>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button id="add-node-submit" type="submit" class="btn btn-primary">Verify &amp; Add Node</button>
      </div>
    </form>
  `, 'md', (box) => {
    box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
    const form = box.querySelector('#add-node-form');
    const submitBtn = box.querySelector('#add-node-submit');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = box.querySelector('#node-name').value.trim();
      const url = normalizeNodeUrl(box.querySelector('#node-url').value);
      const token = box.querySelector('#node-token').value.trim();
      const role = box.querySelector('#node-role').value;

      if (!name || !url || !token) return;

      submitBtn.disabled = true;
      submitBtn.textContent = 'Verifying...';
      try {
        await api.addNode({ name, url, token, role });
        showToast(`Node "${name}" added to mesh.`, 'success');
        closeModal();
        if (typeof onSuccess === 'function') await onSuccess();
      } catch (err) {
        showToast(err.message || 'Failed to add node', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Verify & Add Node';
      }
    });
  });
}

export function confirmRemoveNode(nodeId, nodeName, { onSuccess } = {}) {
  confirmDialog({
    title: 'Remove Node from Mesh',
    message: `Remove "${nodeName}" (${nodeId}) from the controller? Running servers on that machine will not be stopped, and you can re-add it later.`,
    confirmLabel: 'Remove Node',
    danger: true,
    onConfirm: async () => {
      await api.deleteNode(nodeId);
      showToast(`Removed node "${nodeName}".`, 'success');
      if (typeof onSuccess === 'function') await onSuccess();
    },
  });
}

export function openTransferModal({ sourceKey = null, sourcePath = '', onStarted } = {}) {
  const servers = state.servers;
  const onlineNodes = state.nodes.filter((n) => n.online);

  if (servers.length === 0) {
    showToast('No servers available to transfer.', 'warn');
    return;
  }
  if (state.nodes.length < 2) {
    showToast('Add at least two nodes to transfer servers or files between machines.', 'warn');
    return;
  }

  const initialSource = sourceKey && servers.some((s) => serverKey(s) === sourceKey)
    ? sourceKey
    : serverKey(servers[0]);

  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">
        <i data-lucide="arrow-left-right" width="18" height="18" class="text-info"></i>
        Cross-Node Peer-to-Peer Transfer
      </h3>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
        <i data-lucide="x" width="16" height="16"></i>
      </button>
    </div>
    <form id="transfer-form">
      <div class="modal-body">
        <div class="form-group">
          <label class="form-label" for="tr-source">Source Server</label>
          <select id="tr-source" class="select">
            ${servers.map((s) => `
              <option value="${escapeHtml(serverKey(s))}" ${serverKey(s) === initialSource ? 'selected' : ''}>
                ${escapeHtml(s.name)} (${escapeHtml(s.node_name)})
              </option>
            `).join('')}
          </select>
        </div>

        <div class="form-group">
          <label class="form-label" for="tr-path">Subpath (optional)</label>
          <input id="tr-path" class="input mono" type="text" value="${escapeHtml(sourcePath)}" placeholder="Leave blank to transfer entire server" />
          <span class="form-hint">Leave blank to migrate the entire server and auto-register it on the destination node.</span>
        </div>

        <div class="form-group">
          <label class="form-label" for="tr-target-node">Destination Node</label>
          <select id="tr-target-node" class="select" required></select>
          ${onlineNodes.length < 2 ? `<span class="form-hint text-warn">Note: some nodes are currently offline.</span>` : ''}
        </div>

        <div id="tr-full-server-fields" class="form-group">
          <label class="form-label" for="tr-new-name">New Server Name (optional)</label>
          <input id="tr-new-name" class="input" type="text" placeholder="Keep original server name" />
        </div>

        <div id="tr-subpath-fields" class="form-group hidden">
          <label class="form-label" for="tr-target-server">Destination Server (for file/folder copy)</label>
          <select id="tr-target-server" class="select"></select>
        </div>

        <label class="checkbox-row">
          <input id="tr-delete-source" type="checkbox" />
          <span>Move (delete source after verified transfer)</span>
        </label>
      </div>
      <div class="modal-footer">
        <button type="button" class="btn" data-modal-close>Cancel</button>
        <button id="tr-submit" type="submit" class="btn btn-primary">
          <i data-lucide="send" width="14" height="14"></i>
          Start Transfer
        </button>
      </div>
    </form>
  `, 'md', (box) => {
    box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
    const srcSel = box.querySelector('#tr-source');
    const pathInput = box.querySelector('#tr-path');
    const targetNodeSel = box.querySelector('#tr-target-node');
    const targetServerSel = box.querySelector('#tr-target-server');
    const fullFields = box.querySelector('#tr-full-server-fields');
    const subFields = box.querySelector('#tr-subpath-fields');
    const submitBtn = box.querySelector('#tr-submit');

    function syncDynamicFields() {
      const [srcNodeId] = srcSel.value.split('::');
      const otherNodes = state.nodes.filter((n) => n.id !== srcNodeId);
      const prevNode = targetNodeSel.value;

      targetNodeSel.innerHTML = otherNodes.map((n) => `
        <option value="${escapeHtml(n.id)}" ${n.id === prevNode ? 'selected' : ''}>
          ${escapeHtml(n.name)} (${n.online ? 'Online' : 'Offline'})
        </option>
      `).join('');

      const isSubpath = pathInput.value.trim().length > 0;
      fullFields.classList.toggle('hidden', isSubpath);
      subFields.classList.toggle('hidden', !isSubpath);

      if (isSubpath) {
        const destNodeId = targetNodeSel.value;
        const destServers = state.servers.filter((s) => s.node_id === destNodeId);
        targetServerSel.innerHTML = destServers.length
          ? destServers.map((s) => `<option value="${escapeHtml(s.server_id)}">${escapeHtml(s.name)}</option>`).join('')
          : `<option value="">No servers on destination node</option>`;
      }
    }

    srcSel.addEventListener('change', syncDynamicFields);
    pathInput.addEventListener('input', syncDynamicFields);
    targetNodeSel.addEventListener('change', syncDynamicFields);
    syncDynamicFields();

    box.querySelector('#transfer-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const [source_node_id, source_server_id] = srcSel.value.split('::');
      const target_node_id = targetNodeSel.value;
      const cleanPath = pathInput.value.trim();
      const delete_source = box.querySelector('#tr-delete-source').checked;

      if (!target_node_id) {
        showToast('Select a destination node.', 'warn');
        return;
      }

      const payload = {
        source_node_id,
        source_server_id,
        source_path: cleanPath || null,
        target_node_id,
        target_server_id: cleanPath ? (targetServerSel.value || null) : null,
        new_server_name: cleanPath ? null : (box.querySelector('#tr-new-name').value.trim() || null),
        delete_source,
      };

      submitBtn.disabled = true;
      submitBtn.textContent = 'Starting...';
      try {
        await api.startTransfer(payload);
        showToast('Peer-to-peer transfer started.', 'success');
        closeModal();
        if (typeof onStarted === 'function') await onStarted();
      } catch (err) {
        showToast(err.message || 'Transfer failed to start', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Start Transfer';
      }
    });
  });
}

export function renderTransferBadge(stateStr) {
  switch (String(stateStr || '').toLowerCase()) {
    case 'completed': return `<span class="badge badge-running">Completed</span>`;
    case 'running':   return `<span class="badge badge-info"><span class="badge-dot pulse-dot"></span>Running</span>`;
    case 'queued':    return `<span class="badge badge-warn">Queued</span>`;
    case 'failed':    return `<span class="badge badge-danger">Failed</span>`;
    default:          return `<span class="badge badge-neutral">${escapeHtml(stateStr)}</span>`;
  }
}

export function renderTransfersCardHtml(transfers = []) {
  if (!transfers.length) return '';
  return `
    <section>
      <div class="section-header">
        <h2 class="section-title">
          <i data-lucide="arrow-left-right" width="15" height="15" class="text-info"></i>
          Cross-Node Transfers (${transfers.length})
        </h2>
      </div>
      <div class="card" style="padding:0; overflow:hidden;">
        <div style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:13px;">
            <thead>
              <tr style="border-bottom:1px solid var(--border); background:var(--bg-panel-alt); text-align:left; color:var(--text-muted); font-size:11.5px; text-transform:uppercase;">
                <th style="padding:10px 14px;">Source</th>
                <th style="padding:10px 14px;">Target</th>
                <th style="padding:10px 14px;">Status</th>
                <th style="padding:10px 14px;">Progress</th>
                <th style="padding:10px 14px;">Details</th>
              </tr>
            </thead>
            <tbody>
              ${transfers.map((tr) => `
                <tr style="border-bottom:1px solid var(--border-subtle);">
                  <td style="padding:10px 14px;" class="mono">
                    ${escapeHtml(tr.source_node_id)}/${escapeHtml(tr.source_server_id)}${tr.source_path ? `/${escapeHtml(tr.source_path)}` : ''}
                  </td>
                  <td style="padding:10px 14px;" class="mono">
                    ${escapeHtml(tr.target_node_id)}/${escapeHtml(tr.target_server_id || 'new')}
                  </td>
                  <td style="padding:10px 14px;">${renderTransferBadge(tr.state)}</td>
                  <td style="padding:10px 14px;" class="mono text-secondary">
                    ${formatBytes(tr.bytes_transferred)} · ${tr.files_transferred || 0} files
                  </td>
                  <td style="padding:10px 14px; color:var(--text-secondary); max-width:280px;" class="truncate" title="${escapeHtml(tr.message)}">
                    ${escapeHtml(tr.message || '—')}
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}
