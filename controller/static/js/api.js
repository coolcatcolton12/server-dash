/**
 * Server Dash — Typed HTTP & WebSocket API Client
 * Every path and HTTP method matches controller/src/main.rs & API.md.
 */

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

function redirectOnUnauthorized() {
  const path = window.location.pathname;
  if (path !== '/login.html' && path !== '/setup.html') {
    window.location.href = '/login.html';
  }
}

async function requestJson(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'same-origin',
  });

  if (res.status === 401 && !options.skipAuthRedirect) {
    redirectOnUnauthorized();
    throw new Error('Authentication required (401)');
  }

  const text = await res.text();
  let data = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function xhrUpload(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;

    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const pct = Math.min(100, Math.round((ev.loaded / ev.total) * 100));
          onProgress(pct, ev.loaded, ev.total);
        } else {
          onProgress(0, ev.loaded || 0, 0);
        }
      };
    }

    xhr.onload = () => {
      if (xhr.status === 401) {
        redirectOnUnauthorized();
        reject(new Error('Authentication required (401)'));
        return;
      }

      let data = {};
      if (xhr.responseText) {
        try {
          data = JSON.parse(xhr.responseText);
        } catch {
          data = { error: xhr.responseText };
        }
      }

      if (xhr.status >= 200 && xhr.status < 300) {
        if (typeof onProgress === 'function') onProgress(100, 1, 1);
        resolve(data);
      } else {
        const err = new Error(data.error || `Upload failed (${xhr.status})`);
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.onabort = () => reject(new Error('Upload aborted'));
    xhr.send(formData);
  });
}

function serverBase(nodeId, serverId) {
  return `/api/servers/${encodeURIComponent(nodeId)}/${encodeURIComponent(serverId)}`;
}

export const api = {
  /* -----------------------------------------------------------------------
     Authentication & WebAuthn Passkeys
     ----------------------------------------------------------------------- */
  getAuthStatus() {
    return requestJson('/api/auth/status', { skipAuthRedirect: true });
  },

  setup(username, password) {
    return requestJson('/api/auth/setup', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      skipAuthRedirect: true,
    });
  },

  login(username, password) {
    return requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
      skipAuthRedirect: true,
    });
  },

  logout() {
    return requestJson('/api/auth/logout', { method: 'POST' });
  },

  async loginWithPasskey(username = null) {
    if (!window.PublicKeyCredential) {
      throw new Error('Passkeys (WebAuthn) are not supported in this browser.');
    }

    const startData = await requestJson('/api/auth/passkey/login/start', {
      method: 'POST',
      body: JSON.stringify({ username: username || null }),
      skipAuthRedirect: true,
    });

    const publicKey = startData.publicKey;
    publicKey.challenge = base64UrlToBytes(publicKey.challenge);
    if (Array.isArray(publicKey.allowCredentials)) {
      publicKey.allowCredentials = publicKey.allowCredentials.map((cred) => ({
        ...cred,
        id: typeof cred.id === 'string' ? base64UrlToBytes(cred.id) : cred.id,
      }));
    }

    const credential = await navigator.credentials.get({ publicKey });
    if (!credential) {
      throw new Error('Passkey sign-in was cancelled.');
    }

    const payload = {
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

    return requestJson('/api/auth/passkey/login/finish', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuthRedirect: true,
    });
  },

  async registerPasskey() {
    if (!window.PublicKeyCredential) {
      throw new Error('Passkeys (WebAuthn) are not supported in this browser.');
    }

    const startData = await requestJson('/api/auth/passkey/register/start', {
      method: 'POST',
      body: JSON.stringify({}),
    });

    const publicKey = startData.publicKey;
    publicKey.challenge = base64UrlToBytes(publicKey.challenge);
    if (publicKey.user && typeof publicKey.user.id === 'string') {
      publicKey.user.id = base64UrlToBytes(publicKey.user.id);
    }
    if (Array.isArray(publicKey.excludeCredentials)) {
      publicKey.excludeCredentials = publicKey.excludeCredentials.map((cred) => ({
        ...cred,
        id: typeof cred.id === 'string' ? base64UrlToBytes(cred.id) : cred.id,
      }));
    }

    const credential = await navigator.credentials.create({ publicKey });
    if (!credential) {
      throw new Error('Passkey registration was cancelled.');
    }

    const payload = {
      id: credential.id,
      rawId: bytesToBase64Url(credential.rawId),
      type: credential.type,
      response: {
        attestationObject: bytesToBase64Url(credential.response.attestationObject),
        clientDataJSON: bytesToBase64Url(credential.response.clientDataJSON),
      },
      extensions: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
    };

    return requestJson('/api/auth/passkey/register/finish', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /* -----------------------------------------------------------------------
     Mesh Nodes
     ----------------------------------------------------------------------- */
  getNodes() {
    return requestJson('/api/nodes');
  },

  addNode(payload) {
    return requestJson('/api/nodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteNode(nodeId) {
    return requestJson(`/api/nodes/${encodeURIComponent(nodeId)}`, {
      method: 'DELETE',
    });
  },

  /* -----------------------------------------------------------------------
     Servers & Lifecycle
     ----------------------------------------------------------------------- */
  getServers() {
    return requestJson('/api/servers');
  },

  createServer(nodeId, payload) {
    return requestJson(`/api/nodes/${encodeURIComponent(nodeId)}/servers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  importServerZip(nodeId, params = {}, file, onProgress) {
    const qs = new URLSearchParams();
    const form = new FormData();
    Object.entries(params || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === '') return;
      qs.set(k, String(v));
    });
    form.append('file', file, file.name);
    const query = qs.toString() ? `?${qs.toString()}` : '';
    return xhrUpload(
      `/api/nodes/${encodeURIComponent(nodeId)}/servers/import-zip${query}`,
      form,
      onProgress
    );
  },

  updateServerConfig(nodeId, serverId, payload) {
    return requestJson(`${serverBase(nodeId, serverId)}/config`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
  },

  updateServer(nodeId, serverId, payload) {
    return requestJson(`${serverBase(nodeId, serverId)}/update`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deleteServer(nodeId, serverId, deleteFiles = false) {
    return requestJson(
      `${serverBase(nodeId, serverId)}?delete_files=${deleteFiles ? 'true' : 'false'}`,
      { method: 'DELETE' }
    );
  },

  powerAction(nodeId, serverId, action) {
    return requestJson(`${serverBase(nodeId, serverId)}/action`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
  },

  openConsoleWS(nodeId, serverId, { onMessage, onClose, onOpen } = {}) {
    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${wsProto}//${window.location.host}${serverBase(nodeId, serverId)}/console`;
    const ws = new WebSocket(url);

    ws.onopen = () => {
      if (typeof onOpen === 'function') onOpen(ws);
    };

    ws.onmessage = (event) => {
      if (typeof onMessage !== 'function') return;
      try {
        onMessage(JSON.parse(event.data));
      } catch {
        onMessage({ type: 'log', line: String(event.data) });
      }
    };

    ws.onclose = (event) => {
      if (typeof onClose === 'function') onClose(event);
    };

    ws.onerror = () => {
      if (typeof onMessage === 'function') {
        onMessage({ type: 'error', message: 'Console WebSocket connection error' });
      }
    };

    return ws;
  },

  /* -----------------------------------------------------------------------
     Sandboxed File Manager
     ----------------------------------------------------------------------- */
  listFiles(nodeId, serverId, path = '') {
    return requestJson(`${serverBase(nodeId, serverId)}/files?path=${encodeURIComponent(path || '')}`);
  },

  readFile(nodeId, serverId, path) {
    return requestJson(`${serverBase(nodeId, serverId)}/files/read?path=${encodeURIComponent(path)}`);
  },

  writeFile(nodeId, serverId, path, content) {
    return requestJson(`${serverBase(nodeId, serverId)}/files/write`, {
      method: 'POST',
      body: JSON.stringify({ path, content }),
    });
  },

  mkdir(nodeId, serverId, path) {
    return requestJson(`${serverBase(nodeId, serverId)}/files/mkdir`, {
      method: 'POST',
      body: JSON.stringify({ path }),
    });
  },

  renameFile(nodeId, serverId, from, to) {
    return requestJson(`${serverBase(nodeId, serverId)}/files/rename`, {
      method: 'POST',
      body: JSON.stringify({ from, to }),
    });
  },

  deleteFile(nodeId, serverId, path) {
    return requestJson(`${serverBase(nodeId, serverId)}/files?path=${encodeURIComponent(path)}`, {
      method: 'DELETE',
    });
  },

  uploadFiles(nodeId, serverId, path, fileList, onProgress) {
    const form = new FormData();
    for (const file of Array.from(fileList || [])) {
      form.append('file', file, file.name);
    }
    return xhrUpload(
      `${serverBase(nodeId, serverId)}/files/upload?path=${encodeURIComponent(path || '')}`,
      form,
      onProgress
    );
  },

  uploadZip(nodeId, serverId, path, file, onProgress) {
    const form = new FormData();
    form.append('file', file, file.name);
    return xhrUpload(
      `${serverBase(nodeId, serverId)}/files/upload-zip?path=${encodeURIComponent(path || '')}`,
      form,
      onProgress
    );
  },

  /* -----------------------------------------------------------------------
     Loaders & Modrinth
     ----------------------------------------------------------------------- */
  getLoaderVersions(loader) {
    return requestJson(`/api/loaders/${encodeURIComponent(loader)}/versions`);
  },

  searchModrinth(q, loader, version, limit = 24) {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (loader) params.set('loader', loader);
    if (version) params.set('version', version);
    if (limit) params.set('limit', String(limit));
    return requestJson(`/api/modrinth/search?${params.toString()}`);
  },

  installModrinth(nodeId, serverId, payload) {
    return requestJson(`${serverBase(nodeId, serverId)}/mods/modrinth`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  checkModUpdates(nodeId, serverId, payload = {}) {
    return requestJson(`${serverBase(nodeId, serverId)}/mods/check-updates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  applyModUpdates(nodeId, serverId, payload) {
    return requestJson(`${serverBase(nodeId, serverId)}/mods/apply-updates`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  /* -----------------------------------------------------------------------
     Cross-Node Transfers
     ----------------------------------------------------------------------- */
  startTransfer(payload) {
    return requestJson('/api/transfers', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getTransfers() {
    return requestJson('/api/transfers');
  },

  getTransfer(id) {
    return requestJson(`/api/transfers/${encodeURIComponent(id)}`);
  },
};
