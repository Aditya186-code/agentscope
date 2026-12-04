#!/usr/bin/env bash
# Take AgentScope offline (stops the tunnel and every container).
#
#   scripts/public-down.sh           stop; data, secrets and the tunnel are kept
#   scripts/public-down.sh --purge   also delete the database volumes (all traces, users)
#
# The DNS record and tunnel stay in Cloudflare, so public-up.sh brings it back as it was.
set -euo pipefail

STATE="${AGENTSCOPE_PUBLIC_DIR:-$HOME/.agentscope-public}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PROJECT="agentscope-public"

[[ -f "$STATE/env" ]] || { echo "Nothing to stop: $STATE/env not found."; exit 0; }

args=(down --remove-orphans)
if [[ "${1:-}" == "--purge" ]]; then
  read -r -p "Delete ALL AgentScope data (traces, users, keys)? Type 'delete' to confirm: " ok
  [[ "$ok" == "delete" ]] || { echo "Cancelled."; exit 1; }
  args+=(--volumes)
fi

export HOST_UID="$(id -u)" HOST_GID="$(id -g)" AGENTSCOPE_PUBLIC_DIR="$STATE"
docker compose -p "$PROJECT" --env-file "$STATE/env" \
  -f "$ROOT/docker-compose.prod.yml" -f "$ROOT/deploy/tunnel/docker-compose.tunnel.yml" \
  "${args[@]}"
echo "✓ AgentScope is offline."
