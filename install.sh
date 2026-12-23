#!/usr/bin/env bash
set -euo pipefail

# Server Dash CLI Installer for Ubuntu / Linux
# Configures a machine as either:
#   - host: Controller (HTTPS web dashboard) + Agent (runs local game servers)
#   - node: Agent only (runs game servers and streams metrics/console/files to host)

ROLE=""
INSTALL_DIR="/opt/server-dash"
SERVERS_DIR="/servers"
REPO_URL="https://github.com/coolcatcolton12/server-dash.git"
SRC_DIR="${HOME}/server-dash"
AUTH_TOKEN=""
CONTROLLER_BIND="0.0.0.0:8080"
AGENT_BIND=""
RP_ID=""
RP_ORIGIN=""
SERVICE_USER="${SUDO_USER:-$USER}"
REMOTE_NODES=()
SKIP_SERVICE=0

usage() {
  cat <<'EOF'
Usage: ./install.sh [OPTIONS]

Options:
  --role <host|node>             Install role (interactive prompt if omitted)
  --install-dir <path>           Install prefix (default: /opt/server-dash)
  --servers-dir <path>           Game servers root directory (default: /servers)
  --repo <url>                   Git repository URL
  --src-dir <path>               Source checkout directory (default: ~/server-dash)
  --token <secret>               Shared bearer token (random if omitted)
  --controller-bind <addr:port>  Controller listen address (default: 0.0.0.0:8080)
  --agent-bind <addr:port>       Agent listen address (default: 127.0.0.1:9090 host, 0.0.0.0:9090 node)
  --rp-id <domain>               WebAuthn RP ID for host (default: hostname or dashboard.serv)
  --rp-origin <url>              WebAuthn RP Origin for host (default: https://<rp-id>:8080)
  --remote-node <id,name,url>    Add a remote agent node to controller.toml (repeatable)
  --user <username>              User to run systemd services as (default: current/sudo user)
  --skip-service                 Do not create/enable systemd service units
  -h, --help                     Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --role) ROLE="${2:-}"; shift 2 ;;
    --install-dir) INSTALL_DIR="${2:-}"; shift 2 ;;
    --servers-dir) SERVERS_DIR="${2:-}"; shift 2 ;;
    --repo) REPO_URL="${2:-}"; shift 2 ;;
    --src-dir) SRC_DIR="${2:-}"; shift 2 ;;
    --token) AUTH_TOKEN="${2:-}"; shift 2 ;;
    --controller-bind) CONTROLLER_BIND="${2:-}"; shift 2 ;;
    --agent-bind) AGENT_BIND="${2:-}"; shift 2 ;;
    --rp-id) RP_ID="${2:-}"; shift 2 ;;
    --rp-origin) RP_ORIGIN="${2:-}"; shift 2 ;;
    --remote-node) REMOTE_NODES+=("${2:-}"); shift 2 ;;
    --user) SERVICE_USER="${2:-}"; shift 2 ;;
    --skip-service) SKIP_SERVICE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 1 ;;
  esac
done

if [[ -z "$ROLE" ]]; then
  echo "========================================="
  echo "  Server Dash Installer"
  echo "========================================="
  echo "Select machine role:"
  echo "  1) Host (Controller + Agent - runs dashboard AND game servers)"
  echo "  2) Node (Agent only - runs game servers and streams to host)"
  read -rp "Enter choice [1/2]: " choice
  case "$choice" in
    1|host|HOST) ROLE="host" ;;
    2|node|NODE) ROLE="node" ;;
    *) echo "Invalid choice: $choice" >&2; exit 1 ;;
  esac
fi

if [[ "$ROLE" != "host" && "$ROLE" != "node" ]]; then
  echo "Error: --role must be 'host' or 'node' (got '$ROLE')" >&2
  exit 1
fi

if [[ -z "$AGENT_BIND" ]]; then
  if [[ "$ROLE" == "host" ]]; then
    AGENT_BIND="127.0.0.1:9090"
  else
    AGENT_BIND="0.0.0.0:9090"
  fi
fi

if [[ -z "$AUTH_TOKEN" ]]; then
  if command -v openssl >/dev/null 2>&1; then
    AUTH_TOKEN="$(openssl rand -hex 32)"
  else
    AUTH_TOKEN="$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')"
  fi
fi

if [[ -z "$RP_ID" ]]; then
  RP_ID="dashboard.serv"
fi
if [[ -z "$RP_ORIGIN" ]]; then
  RP_PORT="${CONTROLLER_BIND##*:}"
  RP_ORIGIN="https://${RP_ID}:${RP_PORT}"
fi

# Resolve sudo wrapper if not root
SUDO=""
if [[ "${EUID}" -ne 0 ]]; then
  if command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  else
    echo "Warning: Not running as root and sudo not found; system dirs/services may fail." >&2
  fi
fi

# Ensure git and curl exist
if ! command -v git >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then
  echo "Installing git and curl..."
  $SUDO apt-get update
  $SUDO apt-get install -y git curl build-essential
fi

# Ensure Rust toolchain exists for the target user
TARGET_HOME="$(eval echo "~${SERVICE_USER}")"
CARGO_BIN="${TARGET_HOME}/.cargo/bin/cargo"
if ! command -v cargo >/dev/null 2>&1 && [[ ! -x "$CARGO_BIN" ]]; then
  echo "Installing Rust toolchain via rustup for ${SERVICE_USER}..."
  if [[ "${EUID}" -eq 0 && "$SERVICE_USER" != "root" ]]; then
    su - "$SERVICE_USER" -c "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y"
  else
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
  fi
fi

if command -v cargo >/dev/null 2>&1; then
  CARGO_CMD="$(command -v cargo)"
elif [[ -x "$CARGO_BIN" ]]; then
  CARGO_CMD="$CARGO_BIN"
  export PATH="${TARGET_HOME}/.cargo/bin:${PATH}"
else
  echo "Error: cargo not found after installation attempt." >&2
  exit 1
fi

# Clone or update repository
if [[ -d "${SRC_DIR}/.git" ]]; then
  echo "Updating existing checkout at ${SRC_DIR}..."
  if [[ "${EUID}" -eq 0 && "$SERVICE_USER" != "root" ]]; then
    su - "$SERVICE_USER" -c "git -C '${SRC_DIR}' pull --ff-only"
  else
    git -C "$SRC_DIR" pull --ff-only
  fi
else
  echo "Cloning ${REPO_URL} into ${SRC_DIR}..."
  if [[ "${EUID}" -eq 0 && "$SERVICE_USER" != "root" ]]; then
    su - "$SERVICE_USER" -c "git clone '${REPO_URL}' '${SRC_DIR}'"
  else
    git clone "$REPO_URL" "$SRC_DIR"
  fi
fi

# Build release binaries
echo "Building release binaries for role '${ROLE}'..."
if [[ "$ROLE" == "host" ]]; then
  BUILD_ARGS="-p controller -p agent"
else
  BUILD_ARGS="-p agent"
fi

if [[ "${EUID}" -eq 0 && "$SERVICE_USER" != "root" ]]; then
  su - "$SERVICE_USER" -c "cd '${SRC_DIR}' && '${CARGO_CMD}' build --release ${BUILD_ARGS}"
else
  (cd "$SRC_DIR" && "$CARGO_CMD" build --release $BUILD_ARGS)
fi

# Create install and server directories
echo "Creating ${INSTALL_DIR} and ${SERVERS_DIR}..."
$SUDO mkdir -p "${INSTALL_DIR}/bin" "${SERVERS_DIR}"
if [[ "$ROLE" == "host" ]]; then
  $SUDO mkdir -p "${INSTALL_DIR}/certs"
fi

# Install binaries
$SUDO cp "${SRC_DIR}/target/release/agent" "${INSTALL_DIR}/bin/agent"
$SUDO chmod 755 "${INSTALL_DIR}/bin/agent"
if [[ "$ROLE" == "host" ]]; then
  $SUDO cp "${SRC_DIR}/target/release/controller" "${INSTALL_DIR}/bin/controller"
  $SUDO chmod 755 "${INSTALL_DIR}/bin/controller"
fi

# Generate agent.toml if missing
AGENT_CFG="${INSTALL_DIR}/agent.toml"
if [[ ! -f "$AGENT_CFG" ]]; then
  echo "Writing default ${AGENT_CFG}..."
  $SUDO tee "$AGENT_CFG" >/dev/null <<EOF
bind_addr = "${AGENT_BIND}"
auth_token = "${AUTH_TOKEN}"

# Add your game servers below, e.g.:
# [[servers]]
# id = "srv-smp"
# name = "Survival SMP"
# working_dir = "${SERVERS_DIR}/smp"
# executable = "java"
# args = ["-Xms2G", "-Xmx4G", "-jar", "server.jar", "nogui"]
# auto_restart = false
EOF
else
  echo "Keeping existing ${AGENT_CFG}."
fi

# Generate controller.toml and self-signed TLS cert if host
if [[ "$ROLE" == "host" ]]; then
  CERT_FILE="${INSTALL_DIR}/certs/cert.pem"
  KEY_FILE="${INSTALL_DIR}/certs/key.pem"
  if [[ ! -f "$CERT_FILE" || ! -f "$KEY_FILE" ]]; then
    if command -v openssl >/dev/null 2>&1; then
      echo "Generating self-signed TLS certificate for ${RP_ID}..."
      $SUDO openssl req -x509 -newkey rsa:2048 -nodes \
        -keyout "$KEY_FILE" \
        -out "$CERT_FILE" \
        -days 365 \
        -subj "/CN=${RP_ID}" \
        -addext "subjectAltName=DNS:${RP_ID},DNS:localhost,IP:127.0.0.1" >/dev/null 2>&1
    else
      echo "Warning: openssl not found; place cert.pem and key.pem in ${INSTALL_DIR}/certs/." >&2
    fi
  fi

  CTRL_CFG="${INSTALL_DIR}/controller.toml"
  if [[ ! -f "$CTRL_CFG" ]]; then
    echo "Writing default ${CTRL_CFG}..."
    {
      cat <<EOF
bind_addr = "${CONTROLLER_BIND}"
tls_cert = "${CERT_FILE}"
tls_key = "${KEY_FILE}"
rp_id = "${RP_ID}"
rp_origin = "${RP_ORIGIN}"
database_url = "sqlite:${INSTALL_DIR}/controller.db?mode=rwc"

[[nodes]]
id = "host-local"
name = "Host PC (Local)"
url = "http://127.0.0.1:${AGENT_BIND##*:}"
token = "${AUTH_TOKEN}"
EOF
      for entry in "${REMOTE_NODES[@]}"; do
        IFS=',' read -r nid nname nurl <<< "$entry"
        cat <<EOF

[[nodes]]
id = "${nid}"
name = "${nname}"
url = "${nurl}"
token = "${AUTH_TOKEN}"
EOF
      done
    } | $SUDO tee "$CTRL_CFG" >/dev/null
  else
    echo "Keeping existing ${CTRL_CFG}."
  fi
fi

# Set ownership so service user can read configs and write controller.db / /servers
$SUDO chown -R "${SERVICE_USER}:${SERVICE_USER}" "${INSTALL_DIR}" "${SERVERS_DIR}"

# Install systemd services
if [[ "$SKIP_SERVICE" -eq 0 && -d /run/systemd/system ]]; then
  echo "Installing systemd service for agent..."
  $SUDO tee /etc/systemd/system/server-dash-agent.service >/dev/null <<EOF
[Unit]
Description=Server Dash Agent Daemon
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}
Environment=AGENT_CONFIG=${INSTALL_DIR}/agent.toml
ExecStart=${INSTALL_DIR}/bin/agent
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

  if [[ "$ROLE" == "host" ]]; then
    echo "Installing systemd service for controller..."
    $SUDO tee /etc/systemd/system/server-dash-controller.service >/dev/null <<EOF
[Unit]
Description=Server Dash Controller (HTTPS)
After=network-online.target server-dash-agent.service
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
WorkingDirectory=${INSTALL_DIR}
Environment=CONTROLLER_CONFIG=${INSTALL_DIR}/controller.toml
ExecStart=${INSTALL_DIR}/bin/controller
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
  fi

  $SUDO systemctl daemon-reload
  $SUDO systemctl enable --now server-dash-agent.service
  if [[ "$ROLE" == "host" ]]; then
    $SUDO systemctl enable --now server-dash-controller.service
  fi
fi

echo ""
echo "========================================="
echo "  Installation complete (${ROLE})"
echo "========================================="
echo "Install dir : ${INSTALL_DIR}"
echo "Servers dir : ${SERVERS_DIR}"
echo "Agent config: ${INSTALL_DIR}/agent.toml"
echo "Auth token  : ${AUTH_TOKEN}"
if [[ "$ROLE" == "host" ]]; then
  echo "Controller  : ${INSTALL_DIR}/controller.toml"
  echo "Dashboard   : ${RP_ORIGIN}"
fi
echo ""
echo "NOTE: Use the same auth_token on host controller.toml [[nodes]] and node agent.toml."
