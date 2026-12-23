(() => {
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

  function base64UrlToBytes(b64url) {
    const pad = '='.repeat((4 - (b64url.length % 4)) % 4);
    const base64 = (b64url + pad).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      bytes[i] = raw.charCodeAt(i);
    }
    return bytes;
  }

  function bytesToBase64Url(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function postJson(url, body) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
  }

  const setupForm = document.getElementById('setup-form');
  if (setupForm) {
    setupForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearError();
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      try {
        await postJson('/api/auth/setup', { username, password });
        window.location.href = '/';
      } catch (err) {
        showError(err.message);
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
      try {
        await postJson('/api/auth/login', { username, password });
        window.location.href = '/';
      } catch (err) {
        showError(err.message);
      }
    });
  }

  const passkeyBtn = document.getElementById('passkey-login-btn');
  if (passkeyBtn) {
    passkeyBtn.addEventListener('click', async () => {
      clearError();
      if (!window.PublicKeyCredential) {
        showError('Passkeys are not supported in this browser.');
        return;
      }
      try {
        const usernameInput = document.getElementById('username');
        const username = usernameInput && usernameInput.value.trim() ? usernameInput.value.trim() : null;
        const startData = await postJson('/api/auth/passkey/login/start', { username });
        const publicKey = startData.publicKey;
        publicKey.challenge = base64UrlToBytes(publicKey.challenge);
        if (Array.isArray(publicKey.allowCredentials)) {
          publicKey.allowCredentials = publicKey.allowCredentials.map((cred) => ({
            ...cred,
            id: base64UrlToBytes(cred.id),
          }));
        }

        const credential = await navigator.credentials.get({ publicKey });
        if (!credential) {
          throw new Error('Passkey sign-in was cancelled.');
        }

        const assertionPayload = {
          id: credential.id,
          rawId: bytesToBase64Url(credential.rawId),
          type: credential.type,
          response: {
            authenticatorData: bytesToBase64Url(credential.response.authenticatorData),
            clientDataJSON: bytesToBase64Url(credential.response.clientDataJSON),
            signature: bytesToBase64Url(credential.response.signature),
            userHandle: credential.response.userHandle
              ? bytesToBase64Url(credential.response.userHandle)
              : null,
          },
          extensions: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
        };

        await postJson('/api/auth/passkey/login/finish', assertionPayload);
        window.location.href = '/';
      } catch (err) {
        showError(err.message || 'Passkey sign-in failed.');
      }
    });
  }
})();
