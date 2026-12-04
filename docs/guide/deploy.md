# Deploying AgentScope

AgentScope runs as three services built from one root `Dockerfile`, plus a one-shot migration:

| Target    | What it runs                                     | Port | Health check                                 |
| --------- | ------------------------------------------------ | ---- | -------------------------------------------- |
| `ingest`  | Hono ingest API (`apps/ingest`)                  | 4000 | `GET /health`                                |
| `worker`  | BullMQ worker (`apps/worker`)                    | none | `GET :$WORKER_HEALTH_PORT/health` (optional) |
| `web`     | Next.js dashboard, standalone build              | 3000 | `GET /login`                                 |
| `migrate` | Postgres migrations + ClickHouse DDL, then exits | none | exit code 0                                  |

All images are `node:22-alpine` and run as the non-root `node` user. Workspace packages ship TypeScript source, so ingest, worker and migrate run under `tsx`. `migrate` is the worker image with a different command. Approximate sizes (uncompressed / compressed): ingest 322 MB / 73 MB, worker and migrate 355 MB / 76 MB, web 305 MB / 76 MB.

Backing services: Postgres 17, Redis 7 and, optionally, ClickHouse. Without `CLICKHOUSE_URL`, spans are stored in Postgres, which is fine for small installs.

## 1. Self-host with Docker Compose

`docker-compose.prod.yml` runs everything on one host: postgres, redis, clickhouse, migrate, ingest, worker, web. Only web and ingest publish ports, and only on `127.0.0.1`. Put a TLS proxy (Caddy, nginx) in front of them.

```sh
git clone <your-repo-url> agentscope && cd agentscope
cat > .env.prod <<EOF
POSTGRES_PASSWORD=$(openssl rand -hex 24)
CLICKHOUSE_PASSWORD=$(openssl rand -hex 24)
BETTER_AUTH_SECRET=$(openssl rand -base64 32)
AGENTSCOPE_ENCRYPTION_KEY=$(openssl rand -base64 32)
BETTER_AUTH_URL=https://agentscope.example.com
AGENTSCOPE_PUBLIC_INGEST_URL=https://ingest.agentscope.example.com
EOF
docker compose -f docker-compose.prod.yml --env-file .env.prod up -d --build --wait
curl -s localhost:4000/health
```

Then open the dashboard (`localhost:3000`, or your proxy URL), sign up, and create an ingest API key under **Settings → API keys**. Point the SDK at it with `AGENTSCOPE_ENDPOINT=<public ingest URL>` and `AGENTSCOPE_API_KEY=<key>`.

- **Upgrade:** `git pull`, then run the same `up -d --build --wait` command. `migrate` runs again before the apps restart (migrations are idempotent).
- **Ports:** set `WEB_HOST_PORT` / `INGEST_HOST_PORT` in `.env.prod` to change the host ports (defaults 3000 / 4000).
- **Create a key from the CLI** (optional): `docker compose -f docker-compose.prod.yml --env-file .env.prod run --rm migrate tsx src/scripts/create-key.ts <orgSlug>/<projectSlug> <name>`.
- **Backups:** `docker compose ... exec postgres pg_dump -U agentscope agentscope > backup.sql`, plus the `chdata` volume (or ClickHouse `BACKUP`). Back up `.env.prod` separately. It holds the encryption key.
- `.env.prod` is git-ignored (`.env.*`). Don't use the repo's dev `.env` for production.

## 2. Managed: Fly.io + Neon + Upstash + ClickHouse Cloud

Example configs are in `deploy/fly/` (`ingest.fly.toml`, `worker.fly.toml`, `web.fly.toml`). Run every command from the repo root. App names default to `agentscope-ingest`, `agentscope-worker` and `agentscope-web`; edit `app =` if they are taken. Put all apps in the same region as the database (`primary_region`).

1. **Create the apps.**

   ```sh
   fly auth login
   fly apps create agentscope-ingest
   fly apps create agentscope-worker
   fly apps create agentscope-web
   ```
2. **Postgres.** Create a Neon project (or `fly postgres create` / Fly Managed Postgres) and copy the connection string, e.g. `postgres://user:pass@ep-xxx.us-east-2.aws.neon.tech/agentscope?sslmode=require`. On Neon, use the direct (non-pooler) host; the apps keep their own pools of 10.
3. **Redis.** `fly redis create` (Upstash) or any Upstash or Redis Cloud database. Requirements:
   - Eviction policy must be `noeviction`, because BullMQ loses jobs otherwise.
   - BullMQ polls constantly, so a per-command plan gets expensive. Pick a fixed-price plan or run Redis on its own Fly machine.
   - Fly-internal Redis hosts are IPv6-only. Append `?family=6` to the URL (ioredis defaults to IPv4), e.g. `redis://default:pass@fly-xxx.upstash.io:6379?family=6`. Use `rediss://` for TLS endpoints.
4. **ClickHouse (optional).** Create a ClickHouse Cloud service. URL format: `https://default:<password>@<id>.<region>.clickhouse.cloud:8443/agentscope`. Migrations create the `agentscope` database. Skip this step to keep spans in Postgres.
5. **Secrets.** Generate them once and keep a copy in your password manager:

   ```sh
   AUTH=$(openssl rand -base64 32); ENC=$(openssl rand -base64 32)
   fly secrets set -a agentscope-worker DATABASE_URL=... REDIS_URL=... CLICKHOUSE_URL=... \
     BETTER_AUTH_SECRET="$AUTH" AGENTSCOPE_ENCRYPTION_KEY="$ENC"
   fly secrets set -a agentscope-web DATABASE_URL=... REDIS_URL=... CLICKHOUSE_URL=... \
     BETTER_AUTH_SECRET="$AUTH" AGENTSCOPE_ENCRYPTION_KEY="$ENC"
   fly secrets set -a agentscope-ingest DATABASE_URL=... REDIS_URL=...
   ```
6. **Set the public URLs.** In `web.fly.toml`, set `BETTER_AUTH_URL` and `AGENTSCOPE_PUBLIC_INGEST_URL` (defaults: `https://agentscope-web.fly.dev`, `https://agentscope-ingest.fly.dev`).
7. **Deploy the worker first.** Its `release_command` runs the migrations before the new version starts. Then deploy ingest and web.

   ```sh
   fly deploy . --config deploy/fly/worker.fly.toml --dockerfile Dockerfile
   fly deploy . --config deploy/fly/ingest.fly.toml --dockerfile Dockerfile
   fly deploy . --config deploy/fly/web.fly.toml   --dockerfile Dockerfile
   ```
8. **Verify.** `curl https://agentscope-ingest.fly.dev/health` should return `{"status":"ok",...}`. Then open the web URL, sign up, and create an API key in Settings.

GitHub sign-in (optional): create an OAuth app with the callback `<BETTER_AUTH_URL>/api/auth/callback/github`, then `fly secrets set -a agentscope-web GITHUB_CLIENT_ID=... GITHUB_CLIENT_SECRET=...`.

## 2b. From your own machine: Cloudflare Tunnel

Puts the Compose stack online at `https://<your host>` without a server or open ports. It's only up while the machine is on, so use it for demos and personal use.

```sh
scripts/public-up.sh     # start or update (AGENTSCOPE_HOST=agentscope.example.com to change the host)
scripts/public-down.sh   # stop; data is kept (--purge deletes it)
```

The first run opens a Cloudflare login link: pick the zone that holds the host. It then:

- creates a tunnel and a proxied DNS record
- writes fresh secrets to `~/.agentscope-public/env` (back this file up)
- builds and starts the stack plus `cloudflared` (`deploy/tunnel/docker-compose.tunnel.yml`)

Routing uses one hostname: `/v1/*` and `/health` go to ingest, everything else to the dashboard. The SDK endpoint is therefore the same URL as the dashboard.

Sign-up starts open. Once you've created your account, set `AGENTSCOPE_DISABLE_SIGNUP=true` in `~/.agentscope-public/env` and run `public-up.sh` again.

Credentials stay outside the repo, in `~/.cloudflared/` and `~/.agentscope-public/`. Host ports 3300 and 4400 avoid clashing with `pnpm dev`.

## 3. Checklist

- [ ] **Secrets are random and not reused:** `BETTER_AUTH_SECRET` (≥ 32 chars), `AGENTSCOPE_ENCRYPTION_KEY` (`openssl rand -base64 32`), and the database passwords. Store them as platform secrets, never in the image or the repo.
- [ ] **`BETTER_AUTH_URL` is the exact public dashboard URL** (scheme + host, no trailing slash). If it is wrong, logins fail with origin errors and OAuth callbacks break.
- [ ] **Back up `AGENTSCOPE_ENCRYPTION_KEY`.** If you lose or change it, every stored provider key (used for replays) is unreadable and users must re-enter them. Without it set, the key is derived from `BETTER_AUTH_SECRET`, so rotating that secret has the same effect. Web and worker must have the same value. To rotate it, see [Security](security.md#rotating-the-encryption-key).
- [ ] **`AGENTSCOPE_PUBLIC_INGEST_URL`** is the URL users' SDKs reach. It is shown in Settings.
- [ ] **TLS** is terminated in front of web and ingest. Postgres, Redis and ClickHouse are not public.
- [ ] **Redis** uses `noeviction` and is persistent (AOF), so queued spans survive a restart.
- [ ] **Sign-up is open:** anyone who can reach the dashboard can create an account (and gets their own workspace). Restrict access at the proxy if that matters to you.
- [ ] **Scaling:**
  - Ingest is stateless (auth cache is per-process, revocations arrive via Redis pub/sub). Add machines behind the load balancer freely.
  - The worker scales with `WORKER_CONCURRENCY` (default 64; jobs mostly wait in the micro-batcher, so raise it before adding machines) and then with more worker machines. Replays run at concurrency 4 per worker.
  - Every worker runs the hourly ClickHouse purge of deleted projects. That is harmless with several workers, just redundant.
  - The web app holds no state beyond its DB/Redis pools. Scale it horizontally.
- [ ] **Worker health:** set `WORKER_HEALTH_PORT` (compose and the Fly config use 8080) for a private `GET /health` (200 when Redis and Postgres answer). Logs print a summary line every 10 s while busy.
- [ ] **Close sign-up** once your team has joined: `AGENTSCOPE_DISABLE_SIGNUP=true` on web (hides the link and rejects new email and GitHub accounts).

## Environment variables

| Variable                                   | Used by                             | Required             | Notes                                                                                                                 |
| ------------------------------------------ | ----------------------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                             | ingest, worker, web, migrate        | yes                  | Postgres URL. Add `?sslmode=require` for managed Postgres.                                                            |
| `REDIS_URL`                                | ingest, worker, web                 | yes                  | Queue + key-revocation pub/sub. `rediss://` for TLS, `?family=6` on Fly private networking.                           |
| `CLICKHOUSE_URL`                           | worker, web, migrate                | no                   | `http(s)://user:pass@host:port/db`. Unset → spans stored in Postgres. Ingest doesn't need it.                         |
| `SPAN_STORE`                               | worker, web                         | no                   | `postgres` forces the Postgres span store even when `CLICKHOUSE_URL` is set.                                          |
| `BETTER_AUTH_SECRET`                       | web (+ worker if no encryption key) | yes                  | Signs sessions. ≥ 32 random chars.                                                                                    |
| `BETTER_AUTH_URL`                          | web                                 | yes                  | Public dashboard URL, e.g. `https://agentscope.example.com`.                                                          |
| `AGENTSCOPE_ENCRYPTION_KEY`                | web, worker                         | strongly recommended | 32 bytes, base64. Encrypts provider API keys at rest. Must match on web and worker.                                   |
| `AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS`       | web, worker                         | during a rotation    | Old key(s), comma-separated, so existing secrets still decrypt until `pnpm db:rotate-provider-keys` re-encrypts them. |
| `AGENTSCOPE_PROVIDER_KEYS`                 | web, worker                         | no                   | `env` = store no project keys; every project uses the server's `ANTHROPIC_API_KEY`.                                   |
| `AGENTSCOPE_PUBLIC_INGEST_URL`             | web                                 | recommended          | Ingest URL shown in Settings (default `http://localhost:4000`).                                                       |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | web                                 | no                   | Turn on GitHub sign-in when both are set.                                                                             |
| `INGEST_PORT`                              | ingest                              | no                   | Listen port, default 4000.                                                                                            |
| `PORT`, `HOSTNAME`                         | web                                 | no                   | Set in the image (`3000`, `0.0.0.0`).                                                                                 |
| `WORKER_HEALTH_PORT`                       | worker                              | no                   | Serves `GET /health` on this port when set.                                                                           |
| `AGENTSCOPE_DISABLE_SIGNUP`                | web                                 | no                   | `true` closes sign-up (existing users can still sign in).                                                             |
| `WORKER_CONCURRENCY`                       | worker                              | no                   | Ingest job concurrency, default 64.                                                                                   |
| `POSTGRES_PASSWORD`, `CLICKHOUSE_PASSWORD` | compose only                        | yes (compose)        | Passwords for the bundled databases.                                                                                  |
| `WEB_HOST_PORT`, `INGEST_HOST_PORT`        | compose only                        | no                   | Host ports (default 3000 / 4000).                                                                                     |

SDK side (in your agent, not the server): `AGENTSCOPE_API_KEY`, `AGENTSCOPE_ENDPOINT`.
