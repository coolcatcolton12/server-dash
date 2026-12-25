/**
 * Server Dash — Authentication Pages (login.html & setup.html)
 */

import { api } from './api.js';

function initIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

function showError(msg) {
  const el = document.getElementById('auth-error');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
}

function clearError() {
  const el = document.getElementById('auth-error');
  if (!el) return;
  el.textContent = '';
  el.classList.add('hidden');
}

function setLoading(btn, loading, loadingText) {
  if (!btn) return;
  if (loading) {
    btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = loadingText;
  } else {
    btn.disabled = false;
    if (btn.dataset.origHtml) {
      btn.innerHTML = btn.dataset.origHtml;
      initIcons();
    }
  }
}

document.addEventListener('DOMContentLoaded', () => {
  initIcons();

  const setupForm = document.getElementById('setup-form');
  if (setupForm) {
    setupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearError();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      const btn = document.getElementById('setup-submit-btn');

      setLoading(btn, true, 'Creating account...');
      try {
        await api.setup(username, password);
        window.location.href = '/';
      } catch (err) {
        showError(err.message || 'Setup failed.');
        setLoading(btn, false);
      }
    });
  }

  const loginForm = document.getElementById('login-form');
  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearError();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      const btn = document.getElementById('login-submit-btn');

      setLoading(btn, true, 'Signing in...');
      try {
        await api.login(username, password);
        window.location.href = '/';
      } catch (err) {
        showError(err.message || 'Invalid credentials.');
        setLoading(btn, false);
      }
    });
  }

  const passkeyBtn = document.getElementById('passkey-login-btn');
  if (passkeyBtn) {
    passkeyBtn.addEventListener('click', async () => {
      clearError();
      const usernameInput = document.getElementById('username');
      const username = usernameInput && usernameInput.value.trim() ? usernameInput.value.trim() : null;
      setLoading(passkeyBtn, true, 'Waiting for Passkey...');
      try {
        await api.loginWithPasskey(username);
        window.location.href = '/';
      } catch (err) {
        showError(err.message || 'Passkey sign-in failed.');
        setLoading(passkeyBtn, false);
      }
    });
  }
});
