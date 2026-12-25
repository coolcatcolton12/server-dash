/**
 * Server Dash — Shared UI Helpers (Icons, Toasts, Modals, Badges, Command Palette)
 */

import { state, serverKey, escapeHtml, loaderMeta } from './state.js';

export function refreshIcons(root = document) {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons({ attrs: { 'stroke-width': 1.85 }, nameAttr: 'data-lucide' });
  }
}

export function showToast(message, type = 'info', durationMs = 4200) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const iconMap = {
    success: 'check-circle-2',
    error: 'alert-circle',
    warn: 'alert-triangle',
    info: 'info',
  };
  const colorMap = {
    success: 'text-accent',
    error: 'text-danger',
    warn: 'text-warn',
    info: 'text-info',
  };

  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `
    <i data-lucide="${iconMap[type] || 'info'}" width="16" height="16" class="${colorMap[type] || 'text-info'}" style="flex-shrink:0; margin-top:2px;"></i>
    <div style="flex:1; min-width:0; word-break:break-word;">${escapeHtml(message)}</div>
  `;
  container.appendChild(el);
  refreshIcons(el);

  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'opacity 180ms ease, transform 180ms ease';
    setTimeout(() => el.remove(), 200);
  }, durationMs);
}

export function statusBadgeHtml(status) {
  const s = String(status || 'offline').toLowerCase();
  const label = s.charAt(0).toUpperCase() + s.slice(1);
  const pulse = s === 'running' || s === 'starting' || s === 'stopping' ? 'pulse-dot' : '';
  return `<span class="badge badge-${escapeHtml(s)}"><span class="badge-dot ${pulse}"></span>${escapeHtml(label)}</span>`;
}

export function roleBadgeHtml(role, nodeName = null) {
  const r = String(role || 'node').toLowerCase();
  const isHost = r === 'host';
  const cls = isHost ? 'badge-purple' : 'badge-info';
  const text = nodeName ? `${nodeName}` : (isHost ? 'Host' : 'Node');
  return `<span class="badge ${cls}"><i data-lucide="${isHost ? 'cpu' : 'server'}" width="11" height="11"></i>${escapeHtml(text)}</span>`;
}

export function loaderBadgeHtml(loader, version = null) {
  if (!loader) return '';
  const meta = loaderMeta(loader);
  const label = version ? `${meta.label} ${version}` : meta.label;
  return `<span class="badge ${meta.badge}">${escapeHtml(label)}</span>`;
}

export function statusDotColor(status) {
  switch (String(status || '').toLowerCase()) {
    case 'running': return 'var(--accent)';
    case 'starting':
    case 'stopping': return 'var(--warn)';
    default: return '#475569';
  }
}

export function openModal(html, size = 'md', onMount = null) {
  const overlay = document.getElementById('modal-overlay');
  const box = document.getElementById('modal-box');
  if (!overlay || !box) return;

  box.className = `modal-box ${size === 'lg' ? 'modal-lg' : size === 'xl' ? 'modal-xl' : size === 'sm' ? 'modal-sm' : ''}`;
  box.innerHTML = html;
  overlay.classList.remove('hidden');
  refreshIcons(box);

  if (typeof onMount === 'function') {
    onMount(box);
  }
}

export function closeModal() {
  const overlay = document.getElementById('modal-overlay');
  const box = document.getElementById('modal-box');
  if (overlay) overlay.classList.add('hidden');
  if (box) box.innerHTML = '';
}

export function confirmDialog({ title, message, confirmLabel = 'Confirm', danger = false, onConfirm }) {
  openModal(`
    <div class="modal-header">
      <h3 class="modal-title">${escapeHtml(title)}</h3>
      <button type="button" class="btn btn-ghost btn-icon btn-sm" data-modal-close>
        <i data-lucide="x" width="16" height="16"></i>
      </button>
    </div>
    <div class="modal-body">
      <p style="margin:0; color:var(--text-secondary);">${escapeHtml(message)}</p>
    </div>
    <div class="modal-footer">
      <button type="button" class="btn" data-modal-close>Cancel</button>
      <button type="button" id="confirm-dialog-ok" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}">${escapeHtml(confirmLabel)}</button>
    </div>
  `, 'sm', (box) => {
    box.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
    const okBtn = box.querySelector('#confirm-dialog-ok');
    if (okBtn) {
      okBtn.addEventListener('click', async () => {
        okBtn.disabled = true;
        try {
          await onConfirm();
          closeModal();
        } catch (err) {
          showToast(err.message || 'Action failed', 'error');
          okBtn.disabled = false;
        }
      });
    }
  });
}

/* -------------------------------------------------------------------------
   Global Command Palette (Ctrl+K)
   ------------------------------------------------------------------------- */
let paletteActionsProvider = null;

export function registerPaletteProvider(fn) {
  paletteActionsProvider = fn;
}

export function openCommandPalette() {
  const overlay = document.getElementById('palette-overlay');
  const input = document.getElementById('palette-input');
  if (!overlay || !input) return;

  state.paletteOpen = true;
  state.paletteSelectedIndex = 0;
  overlay.classList.remove('hidden');
  input.value = '';
  renderCommandPaletteResults();
  setTimeout(() => input.focus(), 10);
}

export function closeCommandPalette() {
  const overlay = document.getElementById('palette-overlay');
  if (overlay) overlay.classList.add('hidden');
  state.paletteOpen = false;
}

function getFilteredPaletteItems() {
  const input = document.getElementById('palette-input');
  const q = (input ? input.value : '').trim().toLowerCase();
  const items = typeof paletteActionsProvider === 'function' ? paletteActionsProvider() : [];
  if (!q) return items;
  return items.filter((item) => {
    const hay = `${item.label} ${item.hint || ''} ${item.group || ''}`.toLowerCase();
    return hay.includes(q);
  });
}

export function renderCommandPaletteResults() {
  const container = document.getElementById('palette-results');
  if (!container) return;

  const items = getFilteredPaletteItems();
  if (state.paletteSelectedIndex >= items.length) {
    state.paletteSelectedIndex = Math.max(0, items.length - 1);
  }

  if (items.length === 0) {
    container.innerHTML = `<div class="empty-state" style="padding:24px;">No matching commands or servers</div>`;
    return;
  }

  container.innerHTML = items.map((item, idx) => `
    <button type="button" class="palette-item ${idx === state.paletteSelectedIndex ? 'selected' : ''}" data-palette-idx="${idx}">
      <span style="display:flex; align-items:center; gap:10px; min-width:0;">
        <i data-lucide="${escapeHtml(item.icon || 'terminal')}" width="15" height="15" class="text-secondary"></i>
        <span class="truncate">${escapeHtml(item.label)}</span>
      </span>
      <span class="text-muted" style="font-size:11.5px; flex-shrink:0;">${escapeHtml(item.hint || '')}</span>
    </button>
  `).join('');

  refreshIcons(container);
  container.querySelectorAll('[data-palette-idx]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.paletteIdx);
      const target = items[idx];
      closeCommandPalette();
      if (target && typeof target.run === 'function') target.run();
    });
  });
}

export function handlePaletteKeydown(event) {
  const items = getFilteredPaletteItems();
  if (event.key === 'Escape') {
    event.preventDefault();
    closeCommandPalette();
    return;
  }
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    state.paletteSelectedIndex = items.length ? (state.paletteSelectedIndex + 1) % items.length : 0;
    renderCommandPaletteResults();
    return;
  }
  if (event.key === 'ArrowUp') {
    event.preventDefault();
    state.paletteSelectedIndex = items.length ? (state.paletteSelectedIndex - 1 + items.length) % items.length : 0;
    renderCommandPaletteResults();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    const target = items[state.paletteSelectedIndex];
    closeCommandPalette();
    if (target && typeof target.run === 'function') target.run();
  }
}

export function initGlobalOverlays() {
  const modalOverlay = document.getElementById('modal-overlay');
  if (modalOverlay) {
    modalOverlay.addEventListener('click', (e) => {
      if (e.target === modalOverlay) closeModal();
    });
  }

  const paletteOverlay = document.getElementById('palette-overlay');
  if (paletteOverlay) {
    paletteOverlay.addEventListener('click', (e) => {
      if (e.target === paletteOverlay) closeCommandPalette();
    });
  }

  const paletteInput = document.getElementById('palette-input');
  if (paletteInput) {
    paletteInput.addEventListener('input', () => {
      state.paletteSelectedIndex = 0;
      renderCommandPaletteResults();
    });
    paletteInput.addEventListener('keydown', handlePaletteKeydown);
  }
}
