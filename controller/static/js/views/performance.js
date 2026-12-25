/**
 * Server Dash — Real-Time 2x2 Performance Telemetry Charts (Chart.js)
 */

import {
  state,
  serverKey,
  getActiveServer,
  getRamBounds,
  formatUptime,
} from '../state.js';
import { refreshIcons } from '../ui.js';

let charts = { cpu: null, ram: null, tps: null, players: null };

export function destroyPerformanceCharts() {
  Object.keys(charts).forEach((k) => {
    if (charts[k]) {
      charts[k].destroy();
      charts[k] = null;
    }
  });
}

function makeLineChart(canvasId, { label, data, labels, color, bgColor, min = 0, max = undefined, unit = '' }) {
  const ctx = document.getElementById(canvasId);
  if (!ctx || !window.Chart) return null;

  return new window.Chart(ctx, {
    type: 'line',
    data: {
      labels: [...labels],
      datasets: [{
        label,
        data: [...data],
        borderColor: color,
        backgroundColor: bgColor,
        borderWidth: 2,
        pointRadius: 0,
        pointHoverRadius: 4,
        fill: true,
        tension: 0.3,
        spanGaps: true,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          backgroundColor: '#11161f',
          borderColor: '#334157',
          borderWidth: 1,
          titleColor: '#eef2f7',
          bodyColor: '#cbd5e1',
          callbacks: {
            label: (c) => `${label}: ${c.parsed.y ?? '—'}${unit}`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(148, 163, 184, 0.07)' },
          ticks: { color: '#64748b', maxTicksLimit: 6, font: { family: 'JetBrains Mono', size: 10 } },
        },
        y: {
          min,
          suggestedMax: max,
          max: max !== undefined && label !== 'Players' ? max : undefined,
          grid: { color: 'rgba(148, 163, 184, 0.08)' },
          ticks: { color: '#64748b', font: { family: 'JetBrains Mono', size: 10 } },
        },
      },
    },
  });
}

export function renderPerformanceView(container) {
  const srv = getActiveServer();
  if (!srv) return;

  destroyPerformanceCharts();

  const sKey = serverKey(srv);
  const buf = state.telemetry[sKey] || { labels: [], cpu: [], ram: [], tps: [], players: [] };
  const bounds = getRamBounds(srv);
  const running = srv.status === 'running';

  container.innerHTML = `
    <div class="view-scroll fade-in">
      <div class="view-container">
        <section class="grid-kpi">
          <div class="kpi-card">
            <div>
              <div class="kpi-label">CPU Usage</div>
              <div id="perf-cpu-val" class="kpi-value mono">${running ? `${Number(srv.cpu_percent || 0).toFixed(1)}%` : '0.0%'}</div>
              <div class="kpi-sub">Normalized 0–100%</div>
            </div>
            <div class="kpi-icon"><i data-lucide="cpu" width="20" height="20"></i></div>
          </div>

          <div class="kpi-card">
            <div>
              <div class="kpi-label">Memory</div>
              <div id="perf-ram-val" class="kpi-value mono">${Math.round(srv.ram_mb || 0)} MB</div>
              <div class="kpi-sub">Cap: ${Math.round(bounds.capMb)} MB${bounds.minMb ? ` (min ${bounds.minMb} MB)` : ''}</div>
            </div>
            <div class="kpi-icon" style="color:var(--info);"><i data-lucide="memory-stick" width="20" height="20"></i></div>
          </div>

          <div class="kpi-card">
            <div>
              <div class="kpi-label">Tick Rate (TPS)</div>
              <div id="perf-tps-val" class="kpi-value mono">${running && srv.tps != null ? srv.tps.toFixed(1) : '—'}</div>
              <div class="kpi-sub">Target 20.0 TPS</div>
            </div>
            <div class="kpi-icon" style="color:var(--warn);"><i data-lucide="activity" width="20" height="20"></i></div>
          </div>

          <div class="kpi-card">
            <div>
              <div class="kpi-label">Players / Uptime</div>
              <div id="perf-players-val" class="kpi-value mono">${running ? `${srv.players_online || 0}/${srv.max_players || 0}` : '0'}</div>
              <div id="perf-uptime-val" class="kpi-sub">Uptime: ${formatUptime(srv.uptime_secs)}</div>
            </div>
            <div class="kpi-icon" style="color:var(--purple);"><i data-lucide="users" width="20" height="20"></i></div>
          </div>
        </section>

        <section class="grid-charts">
          <div class="card">
            <div class="section-header" style="margin-bottom:10px;">
              <h3 class="section-title">CPU Load (%)</h3>
              <span class="mono text-muted" style="font-size:11.5px;">0 – 100%</span>
            </div>
            <div style="height:220px;"><canvas id="chart-cpu"></canvas></div>
          </div>

          <div class="card">
            <div class="section-header" style="margin-bottom:10px;">
              <h3 class="section-title">Memory Consumption (MB)</h3>
              <span class="mono text-muted" style="font-size:11.5px;">0 – ${Math.round(bounds.capMb)} MB</span>
            </div>
            <div style="height:220px;"><canvas id="chart-ram"></canvas></div>
          </div>

          <div class="card">
            <div class="section-header" style="margin-bottom:10px;">
              <h3 class="section-title">Server TPS</h3>
              <span class="mono text-muted" style="font-size:11.5px;">0 – 20 TPS</span>
            </div>
            <div style="height:220px;"><canvas id="chart-tps"></canvas></div>
          </div>

          <div class="card">
            <div class="section-header" style="margin-bottom:10px;">
              <h3 class="section-title">Connected Players</h3>
              <span class="mono text-muted" style="font-size:11.5px;">Max ${srv.max_players || 20}</span>
            </div>
            <div style="height:220px;"><canvas id="chart-players"></canvas></div>
          </div>
        </section>
      </div>
    </div>
  `;

  refreshIcons(container);

  charts.cpu = makeLineChart('chart-cpu', {
    label: 'CPU',
    data: buf.cpu,
    labels: buf.labels,
    color: '#10b981',
    bgColor: 'rgba(16, 185, 129, 0.16)',
    min: 0,
    max: 100,
    unit: '%',
  });

  charts.ram = makeLineChart('chart-ram', {
    label: 'RAM',
    data: buf.ram,
    labels: buf.labels,
    color: '#38bdf8',
    bgColor: 'rgba(56, 189, 248, 0.16)',
    min: 0,
    max: Math.ceil(bounds.capMb),
    unit: ' MB',
  });

  charts.tps = makeLineChart('chart-tps', {
    label: 'TPS',
    data: buf.tps,
    labels: buf.labels,
    color: '#f59e0b',
    bgColor: 'rgba(245, 158, 11, 0.16)',
    min: 0,
    max: 20,
    unit: ' TPS',
  });

  charts.players = makeLineChart('chart-players', {
    label: 'Players',
    data: buf.players,
    labels: buf.labels,
    color: '#a78bfa',
    bgColor: 'rgba(167, 139, 250, 0.16)',
    min: 0,
    max: Math.max(5, srv.max_players || 20),
    unit: '',
  });
}

export function updatePerformanceLive(srv) {
  if (!srv) return;
  const sKey = serverKey(srv);
  const buf = state.telemetry[sKey];
  if (!buf) return;

  const running = srv.status === 'running';
  const cpuEl = document.getElementById('perf-cpu-val');
  const ramEl = document.getElementById('perf-ram-val');
  const tpsEl = document.getElementById('perf-tps-val');
  const playersEl = document.getElementById('perf-players-val');
  const uptimeEl = document.getElementById('perf-uptime-val');

  if (cpuEl) cpuEl.textContent = running ? `${Number(srv.cpu_percent || 0).toFixed(1)}%` : '0.0%';
  if (ramEl) ramEl.textContent = `${Math.round(srv.ram_mb || 0)} MB`;
  if (tpsEl) tpsEl.textContent = running && srv.tps != null ? srv.tps.toFixed(1) : '—';
  if (playersEl) playersEl.textContent = running ? `${srv.players_online || 0}/${srv.max_players || 0}` : '0';
  if (uptimeEl) uptimeEl.textContent = `Uptime: ${formatUptime(srv.uptime_secs)}`;

  const pairs = [
    [charts.cpu, buf.cpu],
    [charts.ram, buf.ram],
    [charts.tps, buf.tps],
    [charts.players, buf.players],
  ];
  for (const [chart, series] of pairs) {
    if (!chart) continue;
    chart.data.labels = [...buf.labels];
    chart.data.datasets[0].data = [...series];
    chart.update('none');
  }
}
