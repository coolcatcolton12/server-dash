# Server Dash API & Protocol Reference

Central HTTPS `controller` API documentation for the multi-PC game server management workspace (`shared`, `controller`, `agent`).

---

## Quick Start

### 1. TLS Certificates (`controller`)
By default, `controller/controller.toml` expects:
- Certificate: `certs/cert.pem`
- Private key: `certs/key.pem`

If you already generated local certs under `mkcert/cert.pem` and `mkcert/key.pem`, either copy them to `certs/` or update `tls_cert` and `tls_key` in `controller/controller.toml`. If the files are missing at startup, `controller` prints the expected paths and exits cleanly.

### 2. Configuration Files
Both binaries auto-generate default TOML files if missing:
- **Controller** (`CONTROLLER_CONFIG`, `./controller.toml`, or `./controller/controller.toml`):
  ```toml
  bind_addr = "0.0.0.0:8080"
  tls_cert = "certs/cert.pem"
  tls_key = "certs/key.pem"
  rp_id = "dashboard.serv"
  rp_origin = "https://dashboard.serv:8080"
  database_url = "sqlite:controller.db?mode=rwc"

  [[nodes]]
  id = "local"
  name = "Local PC"
  url = "http://127.0.0.1:9090"
  token = "change-me-secret-token"
  ```
- **Agent** (`AGENT_CONFIG`, `./agent.toml`, or `./agent/agent.toml`):
  ```toml
  bind_addr = "127.0.0.1:9090"
  auth_token = "change-me-secret-token"

  [[servers]]
  id = "srv-smp"
  name = "Survival SMP"
  working_dir = "./servers/smp"
  executable = "java"
  args = ["-Xms2G", "-Xmx4G", "-jar", "server.jar", "nogui"]
  auto_restart = false
  ```

### 3. Running
```bash
# Terminal 1: start agent on each server PC
cargo run -p agent

# Terminal 2: start central controller
cargo run -p controller
```

Set `CONTROLLER_STATIC_DIR=controller/static` to serve frontend files directly from disk during development instead of the embedded `rust-embed` bundle.

---

## Authentication, Sessions & Route Protection

Sessions use encrypted, signed cookies (`sd_session`) configured with:
- `HttpOnly`
- `SameSite=Strict`
- `Secure`
- `Path=/`
- 7-day expiry (backed by the SQLite `sessions` table)

The cookie encryption key is generated automatically on first startup and persisted in SQLite (`app_meta.cookie_key`).

### Middleware Rules
1. **Static assets** (`.css`, `.js`, `.png`, `.svg`, `.ico`, `.woff`, `.woff2`, `.ttf`, `.map`, `.webp`) and `GET /api/auth/status` are always accessible.
2. **No admin user exists** (`users` table empty):
   - Allowed: `/setup.html`, `POST /api/auth/setup`
   - Other `/api/*` routes → `401 Unauthorized` `{ "error": "Initial setup required" }`
   - Other page requests → `302 Found` redirect to `/setup.html`
3. **Admin user exists, unauthenticated**:
   - Allowed: `/login.html`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/passkey/login/*`
   - Other `/api/*` routes → `401 Unauthorized` `{ "error": "Authentication required" }`
   - Other page requests → `302 Found` redirect to `/login.html`
4. **Authenticated**:
   - Requests to `/setup.html` or `/login.html` redirect to `/`.

### Standard Error Schema
All error responses return JSON:
```json
{ "error": "Human-readable message" }
```

---

## Auth Endpoints

### `GET /api/auth/status`
Returns current setup and authentication state.

**Response `200 OK`:**
```json
{
  "setup_complete": true,
  "authenticated": true,
  "username": "admin"
}
```
(`username` is `null` when unauthenticated.)

### `POST /api/auth/setup`
Creates the initial admin account (Argon2 hashed), sets the session cookie, and permanently locks setup. Only succeeds when `0` users exist in SQLite.

**Request Body:**
```json
{ "username": "admin", "password": "strong-password-123" }
```
Password must be at least 8 characters.

**Response `200 OK`:**
```json
{ "ok": true, "username": "admin" }
```
**Errors:** `400 Bad Request` (validation), `403 Forbidden` (setup already complete).

### `POST /api/auth/login`
Verifies Argon2 password hash and sets the `sd_session` cookie.

**Request Body:**
```json
{ "username": "admin", "password": "strong-password-123" }
```

**Response `200 OK`:**
```json
{ "ok": true, "username": "admin" }
```
**Errors:** `401 Unauthorized` (invalid credentials).

### `POST /api/auth/logout`
Deletes the active session from SQLite and clears `sd_session`.

**Response `200 OK`:**
```json
{ "ok": true }
```

---

## WebAuthn Passkeys

Ensure `rp_id` and `rp_origin` in `controller.toml` match the exact HTTPS hostname and origin in the browser (e.g. `dashboard.serv` and `https://dashboard.serv:8080`).

### Registration Flow (Authenticated Only)

1. **`POST /api/auth/passkey/register/start`**
   - No body required.
   - Returns a `CreationChallengeResponse` (`{ "publicKey": { ... } }`) from `webauthn-rs`.
2. In the browser, base64url-decode `publicKey.challenge`, `publicKey.user.id`, and any `publicKey.excludeCredentials[i].id`, then call `navigator.credentials.create({ publicKey })`.
3. **`POST /api/auth/passkey/register/finish`**
   - Sends the base64url-encoded `RegisterPublicKeyCredential` JSON:
     ```json
     {
       "id": "...",
       "rawId": "...",
       "type": "public-key",
       "response": {
         "attestationObject": "...",
         "clientDataJSON": "..."
       },
       "extensions": {}
     }
     ```
   - **Response `200 OK`:**
     ```json
     { "ok": true, "name": "Passkey 2026-12-22 20:15 UTC" }
     ```

### Login Flow (Unauthenticated)

1. **`POST /api/auth/passkey/login/start`**
   - Optional body: `{ "username": "admin" }` (omit or set `null` to allow any registered passkey).
   - Sets an encrypted 5-minute `sd_webauthn_challenge` cookie and returns a `RequestChallengeResponse` (`{ "publicKey": { ... } }`).
   - Returns `400 Bad Request` `{ "error": "No passkeys registered" }` if none match.
2. In the browser, base64url-decode `publicKey.challenge` and `publicKey.allowCredentials[i].id`, then call `navigator.credentials.get({ publicKey })`.
3. **`POST /api/auth/passkey/login/finish`**
   - Sends the base64url-encoded `PublicKeyCredential` assertion JSON:
     ```json
     {
       "id": "...",
       "rawId": "...",
       "type": "public-key",
       "response": {
         "authenticatorData": "...",
         "clientDataJSON": "...",
         "signature": "...",
         "userHandle": null
       },
       "extensions": {}
     }
     ```
   - Verifies the assertion, updates credential counters if needed, clears the challenge cookie, and sets `sd_session`.
   - **Response `200 OK`:**
     ```json
     { "ok": true, "username": "admin" }
     ```

See [`controller/static/auth.js`](controller/static/auth.js) for a working browser implementation.

---

## Nodes & Servers API

All routes below require authentication (`401 Unauthorized` otherwise).

### `GET /api/nodes`
Polls all configured nodes concurrently (3s timeout) and returns host status and metrics.

**Response `200 OK`:**
```json
[
  {
    "id": "local",
    "name": "Local PC",
    "online": true,
    "cpu_percent": 14.2,
    "ram_used_mb": 8420,
    "ram_total_mb": 32768
  }
]
```
Offline/unreachable nodes are returned with `"online": false` and zeroed metrics.

### `GET /api/servers`
Aggregates all servers across all online nodes.

**Response `200 OK`:**
```json
[
  {
    "node_id": "local",
    "node_name": "Local PC",
    "server_id": "srv-smp",
    "name": "Survival SMP",
    "status": "running",
    "pid": 14820,
    "cpu_percent": 22.5,
    "ram_mb": 3120,
    "uptime_secs": 482
  }
]
```
Valid `status` values: `"offline"` | `"starting"` | `"running"` | `"stopping"`.

### `POST /api/servers/{node_id}/{server_id}/action`
Dispatches a power action to the target server.

**Request Body:**
```json
{ "action": "start" }
```
Valid `action` values:
- `"start"` — Spawns the configured executable in `working_dir`.
- `"stop"` — Writes `stop\n` to stdin, waits up to 15 seconds, then force-kills if still running.
- `"restart"` — Stops if active, then starts.
- `"kill"` — Immediately force-kills the process.

**Response `200 OK`:**
```json
{ "ok": true, "status": "running" }
```
**Errors:** `400 Bad Request` (already running / spawn failure), `404 Not Found` (unknown node or server), `502 Bad Gateway` (agent unreachable).

---

## Live Console WebSocket

### `WS /api/servers/{node_id}/{server_id}/console`
Bridges the browser WebSocket directly to the agent's console stream (authenticated upstream with `Authorization: Bearer <token>`).

On connect, the server immediately replays up to the last **500** buffered log lines, then streams live stdout/stderr lines.

### Server → Client Messages
```json
{ "type": "log", "line": "[20:15:01 INFO]: Done (4.213s)!" }
```
```json
{ "type": "status", "status": "running" }
```
```json
{ "type": "error", "message": "server 'srv-smp' is not running" }
```

### Client → Server Messages
```json
{ "type": "command", "command": "say Hello from dashboard" }
```
The agent appends `\n` and flushes directly to the server process's stdin.

---

## Sandboxed File Manager API

All paths are relative to the server's `working_dir`. The agent canonicalizes paths and rejects any `..`, rooted path, drive prefix, or symlink escaping `working_dir` with `403 Forbidden`.

### `GET /api/servers/{node_id}/{server_id}/files?path=`
Lists files and directories inside `path` (empty string for root).

**Response `200 OK`:**
```json
{
  "path": "",
  "entries": [
    {
      "name": "world",
      "is_dir": true,
      "size_bytes": 0,
      "modified": "2026-12-22T20:10:00Z"
    },
    {
      "name": "server.properties",
      "is_dir": false,
      "size_bytes": 1342,
      "modified": "2026-12-22T20:12:00Z"
    }
  ]
}
```

### `GET /api/servers/{node_id}/{server_id}/files/read?path=server.properties`
Reads a UTF-8 text file.

**Response `200 OK`:**
```json
{
  "path": "server.properties",
  "content": "motd=A Minecraft Server\nserver-port=25565\n"
}
```
Returns `415 Unsupported Media Type` if the file is not valid UTF-8.

### `POST /api/servers/{node_id}/{server_id}/files/write`
Writes UTF-8 content to a file (creating parent directories inside the sandbox if needed).

**Request Body:**
```json
{
  "path": "server.properties",
  "content": "motd=Updated MOTD\nserver-port=25565\n"
}
```
**Response `200 OK`:**
```json
{ "ok": true, "path": "server.properties" }
```

### `POST /api/servers/{node_id}/{server_id}/files/upload?path=plugins`
Uploads one or more files using `multipart/form-data` into the target directory. Filenames are sanitized to a single path component. Body limit is 100 MB.

**Response `200 OK`:**
```json
{ "uploaded": ["example-plugin.jar"] }
```

### `DELETE /api/servers/{node_id}/{server_id}/files?path=old-file.txt`
Deletes a file or an empty directory. Deleting the server's root `working_dir` is forbidden (`403`).

**Response `200 OK`:**
```json
{ "ok": true, "path": "old-file.txt" }
```

### `POST /api/servers/{node_id}/{server_id}/files/mkdir`
Creates a directory (and any missing parent directories inside the sandbox).

**Request Body:**
```json
{ "path": "plugins/my-plugin" }
```
**Response `200 OK`:**
```json
{ "ok": true, "path": "plugins/my-plugin" }
```
