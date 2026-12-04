#!/usr/bin/env bash
# Put AgentScope online at https://$AGENTSCOPE_HOST through a Cloudflare Tunnel.
#
#   scripts/public-up.sh            start (or update) the public stack
#   scripts/public-down.sh          stop it (data kept)
#
# First run: opens a Cloudflare login link (pick the zone for your domain), creates the
# tunnel + DNS record, and generates fresh production secrets. Later runs just start it.
#
# Nothing secret goes in the repo:
#   ~/.cloudflared/                  Cloudflare login cert + tunnel credentials (0600)
#   ~/.agentscope-public/env         production secrets (0600). Back it up: it holds the
#                                    encryption key for stored provider keys.
#   ~/.agentscope-public/tunnel/     tunnel config (routes) + a copy of the credentials
set -euo pipefail

HOST="${AGENTSCOPE_HOST:-agentscope.aditya-khanal.com.np}"
TUNNEL="${AGENTSCOPE_TUNNEL:-agentscope}"
STATE="${AGENTSCOPE_PUBLIC_DIR:-$HOME/.agentscope-public}"
CF_DIR="$HOME/.cloudflared"
CF_IMAGE="cloudflare/cloudflared:2026.12.0"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="agentscope-public"

say() { printf '\033[1m▸ %s\033[0m\n' "$*"; }
die() { printf '\033[31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker is required."
docker info >/dev/null 2>&1 || die "Docker isn't running."
umask 077
mkdir -p "$CF_DIR" "$STATE/tunnel"

# cloudflared in Docker, as the host user, with ~/.cloudflared mounted. Host networking:
# the default bridge falls back to public DNS servers that some networks block.
cf() {
  docker run --rm -i --network host --user "$(id -u):$(id -g)" -e HOME=/cf \
    -v "$CF_DIR:/cf/.cloudflared" "$CF_IMAGE" "$@"
}

# 1. Cloudflare login (once). Opens a link; choose the zone that holds $HOST.
if [[ ! -f "$CF_DIR/cert.pem" ]]; then
  say "Log in to Cloudflare: open the link below and pick the zone for ${HOST#*.}"
  cf tunnel login
  [[ -f "$CF_DIR/cert.pem" ]] || die "Login didn't finish (no cert.pem)."
fi

# 2. Tunnel (once).
TUNNEL_ID="$(cf tunnel list --name "$TUNNEL" --output json 2>/dev/null |
  python3 -c 'import json,sys; t=json.load(sys.stdin) or []; print(t[0]["id"] if t else "")')"
if [[ -z "$TUNNEL_ID" ]]; then
  say "Creating tunnel '$TUNNEL'"
  cf tunnel create "$TUNNEL" >/dev/null
  TUNNEL_ID="$(cf tunnel list --name "$TUNNEL" --output json |
    python3 -c 'import json,sys; print(json.load(sys.stdin)[0]["id"])')"
fi
[[ -f "$CF_DIR/$TUNNEL_ID.json" ]] ||
  die "Tunnel '$TUNNEL' exists but its credentials aren't in $CF_DIR. Delete it in the Cloudflare dashboard (Zero Trust → Networks → Tunnels) or set AGENTSCOPE_TUNNEL to a new name."

# 3. DNS: $HOST → tunnel (proxied CNAME). Fails safely if another record already uses the name.
if [[ ! -f "$STATE/tunnel/.dns-$HOST" ]]; then
  say "Pointing $HOST at the tunnel"
  cf tunnel route dns "$TUNNEL" "$HOST" ||
    die "Couldn't create the DNS record. If $HOST already exists in Cloudflare DNS, remove it and re-run."
  touch "$STATE/tunnel/.dns-$HOST"
fi

# 4. Tunnel routes: SDK traffic (/v1/*, /health) → ingest, everything else → dashboard.
install -m 600 "$CF_DIR/$TUNNEL_ID.json" "$STATE/tunnel/credentials.json"
cat > "$STATE/tunnel/tunnel.yml" <<EOF
tunnel: $TUNNEL_ID
credentials-file: /etc/agentscope/credentials.json
ingress:
  - hostname: $HOST
    path: ^/(v1/|health$)
    service: http://ingest:4000
  - hostname: $HOST
    service: http://web:3000
  - service: http_status:404
EOF

# 5. Production secrets (once). Fresh random values; never the dev .env.
ENV_FILE="$STATE/env"
if [[ ! -f "$ENV_FILE" ]]; then
  say "Generating production secrets in $ENV_FILE"
  rnd() { openssl rand -base64 "$1" | tr -d '\n'; }
  cat > "$ENV_FILE" <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
CLICKHOUSE_PASSWORD=$(openssl rand -hex 24)
BETTER_AUTH_SECRET=$(rnd 32)
AGENTSCOPE_ENCRYPTION_KEY=$(rnd 32)
BETTER_AUTH_URL=https://$HOST
AGENTSCOPE_PUBLIC_INGEST_URL=https://$HOST
# Set to true after you've created your account, then re-run public-up.sh.
AGENTSCOPE_DISABLE_SIGNUP=false
# Host ports (127.0.0.1 only) chosen so they don't clash with pnpm dev on 3000/4000.
WEB_HOST_PORT=3300
INGEST_HOST_PORT=4400
EOF
fi

# 6. Start everything (builds images the first time: a few minutes).
say "Starting AgentScope (first build takes a few minutes)"
export HOST_UID="$(id -u)" HOST_GID="$(id -g)" AGENTSCOPE_PUBLIC_DIR="$STATE"
docker compose -p "$PROJECT" --env-file "$ENV_FILE" \
  -f "$ROOT/docker-compose.prod.yml" -f "$ROOT/deploy/tunnel/docker-compose.tunnel.yml" \
  up -d --build --wait

# 7. Check it from the internet.
say "Waiting for https://$HOST"
for _ in $(seq 1 30); do
  if curl -fsS -o /dev/null "https://$HOST/health" && curl -fsS -o /dev/null "https://$HOST/login"; then
    printf '\n\033[32m✓ AgentScope is live: https://%s\033[0m\n' "$HOST"
    echo "  SDK: AGENTSCOPE_ENDPOINT=https://$HOST  (create a key in Settings → API keys)"
    if grep -q '^AGENTSCOPE_DISABLE_SIGNUP=false' "$ENV_FILE"; then
      echo "  Sign-up is OPEN. After creating your account, set AGENTSCOPE_DISABLE_SIGNUP=true"
      echo "  in $ENV_FILE and run this script again."
    fi
    exit 0
  fi
  sleep 2
done
die "Stack is up locally but https://$HOST isn't answering yet. Check: docker compose -p $PROJECT logs cloudflared"
