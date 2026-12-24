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

### `POST /api/servers/{node_id}/{server_id}/files/rename`
Renames or moves a file/directory within the sandboxed working directory.

**Request Body:**
```json
{ "from": "mods/sodium.jar", "to": "mods/sodium.jar.disabled" }
```
**Response `200 OK`:**
```json
{ "ok": true, "from": "mods/sodium.jar", "to": "mods/sodium.jar.disabled" }
```

### `POST /api/servers/{node_id}/{server_id}/files/upload-zip?path=`
Streams a `.zip` archive to the agent and extracts it safely into the target directory (zip-slip protected; strips a single redundant wrapper folder). No hard 100 MB body cap.

**Response `200 OK`:**
```json
{ "ok": true, "extracted_files": 42, "path": "plugins" }
```

---

## Node Mesh Management

Nodes are persisted in SQLite (`nodes` table) and seeded on startup from `controller.toml` (`INSERT OR IGNORE`).

### `GET /api/nodes`
Returns all configured Host and Node machines with live CPU, RAM, **storage (`disk_used_gb`, `disk_total_gb`, `disk_free_gb`, `servers_dir`)**, and `server_count`.

### `POST /api/nodes`
Verifies connectivity and Bearer token against the agent, then adds the node to SQLite. If `url` omits scheme/port (e.g. `192.168.1.108`), defaults to `http://192.168.1.108:9090`.

**Request Body:**
```json
{ "name": "Node 108", "url": "192.168.1.108", "token": "<SHARED_TOKEN>", "role": "node" }
```

### `DELETE /api/nodes/{node_id}`
Removes a node from the controller mesh.

---

## Automated Server Provisioning & Zip Import

### `GET /api/loaders/{loader}/versions`
Returns live release versions for `vanilla`, `paper`, `fabric`, `forge`, `neoforge`, `horizon`, or `custom`.

### `POST /api/nodes/{node_id}/servers`
Downloads and configures a real server directly on the chosen node (`vanilla`, `paper`, `fabric`, `forge`, `neoforge`, `horizon`, or `custom`), registers it in `agent.toml`, and returns `201 Created`.

**Request Body:**
```json
{
  "name": "Creative Fabric",
  "loader": "fabric",
  "version": "1.21.4",
  "port": 25568,
  "ram_min_mb": 1024,
  "ram_max_mb": 4096,
  "accept_eula": true,
  "auto_restart": false
}
```

### `POST /api/nodes/{node_id}/servers/import-zip?name=&loader=&version=&port=`
Streams a full server `.zip` folder directly to `<servers_dir>/<id>` on the chosen node, auto-detects executable (`horizon-server`, `unix_args.txt`, `fabric.jar`, `paper.jar`, `server.jar`), and registers it in `agent.toml`.

### `PUT /api/servers/{node_id}/{server_id}/config`
Updates `name`, `executable`, `args`, `auto_restart`, `loader`, `version`, and/or `port` and persists to `agent.toml`.

### `DELETE /api/servers/{node_id}/{server_id}?delete_files=false`
Stops the server if running, removes it from `agent.toml`, and optionally deletes its working directory.

---

## Modrinth Browser & 1-Click Installer

### `GET /api/modrinth/search?q=&loader=&version=&limit=20`
Searches Modrinth v2 and returns matching projects (`project_id`, `slug`, `title`, `description`, `icon_url`, `downloads`, `author`, `categories`, `versions`).

### `POST /api/servers/{node_id}/{server_id}/mods/modrinth`
Resolves the best matching `.jar` release on Modrinth and streams it directly from Modrinth into the server's `mods/` (or `plugins/`) folder on the target node.

**Request Body:**
```json
{ "project_id": "AANobbMI", "loader": "fabric", "game_version": "1.21.4" }
```

### `POST /api/servers/{node_id}/{server_id}/mods/check-updates`
Hashes all `.jar` / `.jar.disabled` files inside the target folder (via agent `GET /agent/servers/{server_id}/files/hashes?path=`) and checks Modrinth batch APIs (`/v2/version_files` and `/v2/version_files/update`) to classify each file as `update_available`, `up_to_date`, `incompatible`, or `not_on_modrinth`.

**Request Body (all fields optional; defaults inferred from server metadata):**
```json
{ "folder": "mods", "loader": "fabric", "game_version": "1.21.4" }
```

### `POST /api/servers/{node_id}/{server_id}/mods/apply-updates`
Downloads selected updated `.jar` files (preserving `.disabled` suffix if disabled) and deletes replaced old files.

**Request Body:**
```json
{
  "folder": "mods",
  "updates": [
    {
      "old_filename": "sodium-mc1.21.4-0.6.0.jar",
      "new_filename": "sodium-mc1.21.4-0.6.5.jar",
      "download_url": "https://cdn.modrinth.com/..."
    }
  ]
}
```

### `POST /api/servers/{node_id}/{server_id}/update`
Updates an offline server's software loader/version in-place (`vanilla`, `paper`, `fabric`, `forge`, `neoforge`, `horizon`), backing up the previous `.jar` or `horizon-server` binary to `.bak` and leaving worlds, mods, plugins, and configs untouched. Returns `409 Conflict` if the server is running.

**Request Body:**
```json
{ "loader": "fabric", "version": "1.21.4" }
```

> **Note:** `GET /api/servers` now also returns `ram_min_mb`, `ram_max_mb` (auto-parsed from `-Xms`/`-Xmx` or `@user_jvm_args.txt`), normalized `cpu_percent` (`0.0..=100.0`), live `tps` (`0.0..=20.0`), `players_online`, and `max_players` (from local SLP ping + `server.properties`), plus auto-detected `loader`, `version`, and `port` when not explicitly set in `agent.toml`.

---

## Cross-Node File & Server Transfers

### `POST /api/transfers`
Instructs the target node to pull a streaming `tar` archive directly from the source node over LAN (peer-to-peer, zero controller disk/RAM buffering). Omit `source_path` to transfer the entire server and auto-register it on the target node.

**Request Body:**
```json
{
  "source_node_id": "node-108",
  "source_server_id": "terratonic",
  "source_path": null,
  "target_node_id": "host-187",
  "new_server_name": "Terratonic",
  "delete_source": false
}
```
Returns `202 Accepted` with `TransferStatus`.

### `GET /api/transfers` & `GET /api/transfers/{id}`
Returns live transfer status (`queued` | `running` | `completed` | `failed`), `bytes_transferred`, `files_transferred`, and `message`.

