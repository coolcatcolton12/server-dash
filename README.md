# Server Dash

Lightweight, multi-PC game server management backend built in Rust as a Cargo workspace with three crates:

- **`shared`** — Common `serde` protocol types exchanged between controller, agent, and frontend.
- **`controller`** — Central HTTPS web server (`axum 0.8`, `axum-server` + `rustls`, `sqlx` SQLite, `argon2`, `webauthn-rs 0.6`, `rust-embed`).
- **`agent`** — Standalone daemon for Linux and Windows that manages game server processes, streams console output (with 500-line history buffer), collects host & per-PID metrics via `sysinfo`, and exposes a sandboxed file manager.

See [API.md](API.md) for the full REST, WebSocket, and WebAuthn protocol specification.

## Quick Install on Ubuntu / Linux

Run the interactive CLI installer to configure a machine as a **Host** (Controller + Agent) or **Node** (Agent only):

```bash
curl -fsSL https://raw.githubusercontent.com/coolcatcolton12/server-dash/main/install.sh -o install.sh
chmod +x install.sh
./install.sh
```

Or non-interactively:

```bash
# Host PC (Controller + Agent)
./install.sh --role host --token "<SHARED_SECRET>" \
  --remote-node "node-108,Node 108,http://192.168.1.108:9090"

# Node PC (Agent only)
./install.sh --role node --token "<SHARED_SECRET>"
```

## Development

```bash
cargo check --workspace
cargo test --workspace
```

Set `CONTROLLER_STATIC_DIR=controller/static` to serve frontend files directly from disk during development instead of the embedded `rust-embed` bundle.
