/**
 * Server Dash — Multi-Node Fleet Overview
 */

import {
  state,
  serverKey,
  escapeHtml,
  formatMb,
  formatUptime,
  getRamBounds,
} from '../state.js';
import {
  statusBadgeHtml,
  roleBadgeHtml,
  loaderBadgeHtml,
  refreshIcons,
} from '../ui.js';
import {
  openAddNodeModal,
  confirmRemoveNode,
  openTransferModal,
  renderTransfersCardHtml,
} from './mesh.js';

function barClassForPct(pct) {
  if (pct >= 88) return 'danger';
  if (pct >= 70) return 'warn';
  return '';
}

export function renderOverview(container, ctx) {
  const { nodes, servers, transfers, fleetLoading, fleetError } = state;

  const onlineNodes = nodes.filter((n) => n.online).length;
  const runningServers = servers.filter((s) => s.status === 'running').length;
  const totalPlayers = servers.reduce((acc, s) => acc + (s.status === 'running' ? (s.players_online || 0) : 0), 0);
  const totalRamUsedMb = nodes.reduce((acc, n) => acc + (n.online ? (n.ram_used_mb || 0) : 0), 0);
  const totalRamCapMb = nodes.reduce((acc, n) => acc + (n.online ? (n.ram_total_mb || 0) : 0), 0);

  container.innerHTML = `
    <div class="view-scroll fade-in">
      <div class="view-container">
        ${fleetError ? `
          <div class="auth-alert" style="display:flex; align-items:center; justify-content:space-between; gap:12px;">
            <span>${escapeHtml(fleetError)}</span>
            <button type="button" class="btn btn-sm" data-action="refresh-fleet">Retry</button>
          </div>
        ` : ''}

        <!-- Fleet KPI Summary -->
        <section class="grid-kpi">
          <div class="kpi-card">
            <div>
              <div class="kpi-label">Mesh Nodes</div>
              <div class="kpi-value">${onlineNodes} <span class="text-muted" style="font-size:15px; font-weight:500;">/ ${nodes.length}</span></div>
              <div class="kpi-sub">${onlineNodes === nodes.length && nodes.length > 0 ? 'All nodes online' : `${nodes.length - onlineNodes} offline`}</div>
            </div>
            <div class="kpi-icon"><i data-lucide="network" width="20" height="20"></i></div>
          </div>

          <div class="kpi-card">
            <div>
              <div class="kpi-label">Active Servers</div>
              <div class="kpi-value">${runningServers} <span class="text-muted" style="font-size:15px; font-weight:500;">/ ${servers.length}</span></div>
              <div class="kpi-sub">${servers.length - runningServers} stopped or offline</div>
            </div>
            <div class="kpi-icon"><i data-lucide="server" width="20" height="20"></i></div>
          </div>

          <div class="kpi-card">
            <div>
              <div class="kpi-label">Players Online</div>
              <div class="kpi-value">${totalPlayers}</div>
              <div class="kpi-sub">Across all running servers</div>
            </div>
            <div class="kpi-icon" style="color:var(--info);"><i data-lucide="users" width="20" height="20"></i></div>
          </div>

          <div class="kpi-card">
            <div>
              <div class="kpi-label">Mesh Memory</div>
              <div class="kpi-value">${formatMb(totalRamUsedMb)}</div>
              <div class="kpi-sub">of ${formatMb(totalRamCapMb)} total host RAM</div>
            </div>
            <div class="kpi-icon" style="color:var(--purple);"><i data-lucide="memory-stick" width="20" height="20"></i></div>
          </div>
        </section>

        <!-- Node Mesh Section -->
        <section>
          <div class="section-header">
            <h2 class="section-title">
              <i data-lucide="cpu" width="15" height="15" class="text-accent"></i>
              Node Mesh (${nodes.length})
            </h2>
            <div style="display:flex; gap:8px;">
              <button type="button" class="btn btn-sm" data-action="open-transfer" ${nodes.length < 2 || servers.length === 0 ? 'disabled' : ''}>
                <i data-lucide="arrow-left-right" width="14" height="14"></i>
                Transfer
              </button>
              <button type="button" class="btn btn-sm btn-soft-accent" data-action="add-node">
                <i data-lucide="plus" width="14" height="14"></i>
                Add Node
              </button>
            </div>
          </div>

          ${nodes.length === 0 && !fleetLoading ? `
            <div class="card empty-state">
              <i data-lucide="network" width="28" height="28"></i>
              <div>No nodes configured yet. Add an agent node to get started.</div>
            </div>
          ` : `
            <div class="grid-cards">
              ${nodes.map((n) => {
                const cpuPct = n.online ? Math.min(100, Math.max(0, Number(n.cpu_percent || 0))) : 0;
                const ramPct = n.online && n.ram_total_mb > 0 ? Math.min(100, (n.ram_used_mb / n.ram_total_mb) * 100) : 0;
                const diskPct = n.online && n.disk_total_gb > 0 ? Math.min(100, (n.disk_used_gb / n.disk_total_gb) * 100) : 0;
                return `
                  <div class="card" style="display:flex; flex-direction:column; gap:14px;">
                    <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
                      <div style="min-width:0;">
                        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                          <span style="font-weight:600; font-size:15px;">${escapeHtml(n.name)}</span>
                          ${roleBadgeHtml(n.role)}
                          <span class="badge ${n.online ? 'badge-running' : 'badge-danger'}">
                            <span class="badge-dot ${n.online ? 'pulse-dot' : ''}"></span>
                            ${n.online ? 'Online' : 'Offline'}
                          </span>
                        </div>
                        <div class="mono text-muted truncate" style="font-size:11.5px; margin-top:4px;">${escapeHtml(n.url)}</div>
                      </div>
                      <div style="display:flex; gap:4px; flex-shrink:0;">
                        <button type="button" class="btn btn-ghost btn-icon btn-sm" title="Create server on ${escapeHtml(n.name)}" data-create-on-node="${escapeHtml(n.id)}" ${!n.online ? 'disabled' : ''}>
                          <i data-lucide="plus" width="15" height="15"></i>
                        </button>
                        <button type="button" class="btn btn-ghost btn-icon btn-sm" title="Remove node" data-remove-node="${escapeHtml(n.id)}" data-remove-node-name="${escapeHtml(n.name)}">
                          <i data-lucide="trash-2" width="14" height="14"></i>
                        </button>
                      </div>
                    </div>

                    <div style="display:flex; flex-direction:column; gap:9px;">
                      <div class="metric-bar-row">
                        <div class="metric-bar-head">
                          <span>CPU</span>
                          <span class="mono">${n.online ? `${cpuPct.toFixed(1)}%` : '—'}</span>
                        </div>
                        <div class="progress-track"><div class="progress-fill ${barClassForPct(cpuPct)}" style="width:${cpuPct}%;"></div></div>
                      </div>

                      <div class="metric-bar-row">
                        <div class="metric-bar-head">
                          <span>Memory</span>
                          <span class="mono">${n.online ? `${formatMb(n.ram_used_mb)} / ${formatMb(n.ram_total_mb)}` : '—'}</span>
                        </div>
                        <div class="progress-track"><div class="progress-fill info ${barClassForPct(ramPct)}" style="width:${ramPct}%;"></div></div>
                      </div>

                      <div class="metric-bar-row">
                        <div class="metric-bar-head">
                          <span>Disk (${escapeHtml(n.servers_dir || 'servers')})</span>
                          <span class="mono">${n.online && n.disk_total_gb > 0 ? `${n.disk_used_gb.toFixed(1)} / ${n.disk_total_gb.toFixed(1)} GB` : '—'}</span>
                        </div>
                        <div class="progress-track"><div class="progress-fill purple ${barClassForPct(diskPct)}" style="width:${diskPct}%;"></div></div>
                      </div>
                    </div>

                    <div style="display:flex; align-items:center; justify-content:space-between; font-size:12px; color:var(--text-muted); border-top:1px solid var(--border-subtle); padding-top:10px;">
                      <span>${n.server_count || 0} server${n.server_count === 1 ? '' : 's'}</span>
                      <span class="mono">${n.online && n.disk_free_gb > 0 ? `${n.disk_free_gb.toFixed(1)} GB free` : ''}</span>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </section>

        <!-- Server Fleet Section -->
        <section>
          <div class="section-header">
            <h2 class="section-title">
              <i data-lucide="boxes" width="15" height="15" class="text-accent"></i>
              Game Servers (${servers.length})
            </h2>
            <button type="button" class="btn btn-sm btn-primary" data-action="create-server">
              <i data-lucide="plus" width="14" height="14"></i>
              New Server
            </button>
          </div>

          ${servers.length === 0 && !fleetLoading ? `
            <div class="card empty-state">
              <i data-lucide="server-off" width="32" height="32"></i>
              <div style="color:var(--text-primary); font-weight:500;">No game servers provisioned yet</div>
              <div style="max-width:420px; font-size:13px;">Launch a Vanilla, Fabric, Forge, NeoForge, Horizon, or Paper server automatically in seconds.</div>
              <button type="button" class="btn btn-primary" data-action="create-server" style="margin-top:6px;">
                <i data-lucide="plus" width="15" height="15"></i>
                Create Your First Server
              </button>
            </div>
          ` : `
            <div class="grid-cards">
              ${servers.map((srv) => {
                const key = serverKey(srv);
                const bounds = getRamBounds(srv);
                const ramPct = Math.min(100, bounds.capMb > 0 ? ((srv.ram_mb || 0) / bounds.capMb) * 100 : 0);
                const isRunning = srv.status === 'running';
                const isOffline = srv.status === 'offline';

                return `
                  <div class="card card-interactive" data-open-server="${escapeHtml(key)}" style="display:flex; flex-direction:column; gap:13px;">
                    <div style="display:flex; align-items:flex-start; justify-content:space-between; gap:10px;">
                      <div style="min-width:0;">
                        <div style="font-size:15px; font-weight:600; color:var(--text-primary);" class="truncate">${escapeHtml(srv.name)}</div>
                        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-top:6px;">
                          ${statusBadgeHtml(srv.status)}
                          ${roleBadgeHtml(srv.node_role, srv.node_name)}
                          ${loaderBadgeHtml(srv.loader, srv.version)}
                        </div>
                      </div>
                      ${srv.port ? `<span class="mono text-muted" style="font-size:11.5px; flex-shrink:0;">:${srv.port}</span>` : ''}
                    </div>

                    <div style="display:grid; grid-template-columns:repeat(3, 1fr); gap:8px; background:var(--bg-input); border:1px solid var(--border-subtle); border-radius:var(--radius-sm); padding:9px 10px; font-size:12px;">
                      <div>
                        <div class="text-muted" style="font-size:10.5px;">CPU</div>
                        <div class="mono" style="font-weight:600;">${isRunning ? `${Number(srv.cpu_percent || 0).toFixed(1)}%` : '0%'}</div>
                      </div>
                      <div>
                        <div class="text-muted" style="font-size:10.5px;">TPS</div>
                        <div class="mono" style="font-weight:600;">${isRunning && srv.tps != null ? srv.tps.toFixed(1) : '—'}</div>
                      </div>
                      <div>
                        <div class="text-muted" style="font-size:10.5px;">Players</div>
                        <div class="mono" style="font-weight:600;">${isRunning ? `${srv.players_online || 0}/${srv.max_players || 0}` : '—'}</div>
                      </div>
                    </div>

                    <div class="metric-bar-row">
                      <div class="metric-bar-head">
                        <span>RAM</span>
                        <span class="mono">${Math.round(srv.ram_mb || 0)} MB / ${Math.round(bounds.capMb)} MB</span>
                      </div>
                      <div class="progress-track"><div class="progress-fill info" style="width:${ramPct}%;"></div></div>
                    </div>

                    <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; border-top:1px solid var(--border-subtle); padding-top:10px;">
                      <span class="text-muted mono" style="font-size:11.5px;">Up: ${formatUptime(srv.uptime_secs)}</span>
                      <div style="display:flex; gap:6px;" data-stop-propagation>
                        ${isOffline ? `
                          <button type="button" class="btn btn-xs btn-soft-accent" data-power="start" data-node="${escapeHtml(srv.node_id)}" data-srv="${escapeHtml(srv.server_id)}">
                            <i data-lucide="play" width="12" height="12"></i>Start
                          </button>
                        ` : `
                          <button type="button" class="btn btn-xs btn-warn" data-power="restart" data-node="${escapeHtml(srv.node_id)}" data-srv="${escapeHtml(srv.server_id)}">
                            <i data-lucide="rotate-cw" width="12" height="12"></i>Restart
                          </button>
                          <button type="button" class="btn btn-xs btn-danger" data-power="stop" data-node="${escapeHtml(srv.node_id)}" data-srv="${escapeHtml(srv.server_id)}">
                            <i data-lucide="square" width="12" height="12"></i>Stop
                          </button>
                        `}
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </section>

        <!-- Cross-Node Transfers -->
        ${renderTransfersCardHtml(transfers)}
      </div>
    </div>
  `;

  refreshIcons(container);

  // Wire events
  container.querySelectorAll('[data-action="refresh-fleet"]').forEach((b) =>
    b.addEventListener('click', () => ctx.refreshFleet())
  );
  container.querySelectorAll('[data-action="add-node"]').forEach((b) =>
    b.addEventListener('click', () => openAddNodeModal({ onSuccess: () => ctx.refreshFleet() }))
  );
  container.querySelectorAll('[data-action="open-transfer"]').forEach((b) =>
    b.addEventListener('click', () => openTransferModal({ onStarted: () => ctx.onTransferStarted() }))
  );
  container.querySelectorAll('[data-action="create-server"]').forEach((b) =>
    b.addEventListener('click', () => ctx.openCreateServerModal())
  );
  container.querySelectorAll('[data-create-on-node]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.openCreateServerModal(b.dataset.createOnNode);
    })
  );
  container.querySelectorAll('[data-remove-node]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      confirmRemoveNode(b.dataset.removeNode, b.dataset.removeNodeName, {
        onSuccess: () => ctx.refreshFleet(),
      });
    })
  );
  container.querySelectorAll('[data-open-server]').forEach((card) =>
    card.addEventListener('click', () => ctx.selectServer(card.dataset.openServer))
  );
  container.querySelectorAll('[data-power]').forEach((btn) =>
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.powerAction(btn.dataset.node, btn.dataset.srv, btn.dataset.power);
    })
  );
}
