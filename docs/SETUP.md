# Local setup

## Tools

| Tool             | Version        | Used for                                                    |
| ---------------- | -------------- | ----------------------------------------------------------- |
| Node.js          | 22+ (`.nvmrc`) | everything                                                  |
| pnpm             | 10             | workspaces, installs                                        |
| Docker + Compose | any recent     | Postgres, Redis (ClickHouse from week 3)                    |
| Turborepo        | via devDeps    | runs tasks across packages, caches results                  |
| TypeScript       | via devDeps    | types (`pnpm typecheck`)                                    |
| Biome            | via devDeps    | lint + format in one fast tool (replaces ESLint + Prettier) |
| Vitest           | via devDeps    | unit/integration tests                                      |
| tsx              | via devDeps    | runs TS directly in dev, no build step                      |
| curl / HTTPie    | system         | poking the API                                              |
| autocannon       | week 1 day 5   | load testing ingest                                         |
| Claude Code      | —              | daily pair programming (reads `CLAUDE.md` + `ROADMAP.md`)   |

Optional: TablePlus/DBeaver for Postgres (`localhost:5433`, user/pass/db `agentscope`), RedisInsight for Redis (`localhost:6380`).

## First-time setup

```bash
pnpm install
cp .env.example .env        # already done once; never commit .env
pnpm run bootstrap          # Postgres :5433 + Redis :6380, run migrations, seed dev org/project
pnpm db:create-key          # prints an API key once; put it in .env as AGENTSCOPE_API_KEY
pnpm check                  # lint + typecheck + tests — should be all green
pnpm dev                    # ingest API :4000 + dashboard http://localhost:3000
pnpm example                # in a second terminal: runs a traced support agent → watch the dashboard
```

Ports 5433/6380 (not the defaults) because a local Postgres/Redis already uses 5432/6379 on this machine.

## Testing everything locally

**1. Automated tests** (`pnpm infra:up` first — db tests run against separate `agentscope_test` databases in Postgres and ClickHouse, created and migrated automatically; every SpanStore test runs against both)

```bash
pnpm test                               # all packages
pnpm --filter @agentscope/schema test   # one package
pnpm --filter @agentscope/ingest exec vitest   # watch mode
```

**2. Manual smoke test against real infra** (with `pnpm dev` running)

```bash
# Health: expects 200 and both services "up"
curl -s localhost:4000/health

# Load the key into your shell first
export $(grep AGENTSCOPE_API_KEY .env)

# No/wrong key: expects 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST localhost:4000/v1/ingest -H 'content-type: application/json' -d '{"batch":[]}'

# Valid batch: expects 202 {"accepted":1}
curl -s -X POST localhost:4000/v1/ingest -H 'content-type: application/json' \
  -H "authorization: Bearer $AGENTSCOPE_API_KEY" \
  -d '{"batch":[{"type":"span-start","span":{"id":"s1","traceId":"t1","name":"agent","type":"agent","startTime":"2026-12-02T10:00:00Z"}}]}'

# Invalid batch: expects 400 with validation issues
curl -s -X POST localhost:4000/v1/ingest -H 'content-type: application/json' \
  -H "authorization: Bearer $AGENTSCOPE_API_KEY" -d '{"batch":[]}'

# Failure handling: stop Redis → /health returns 503 "degraded"; start it → 200 again
docker compose stop redis && curl -s localhost:4000/health
docker compose start redis
```

**3. Check that spans were stored**

```bash
docker compose exec postgres psql -U agentscope -c \
  "select id, parent_id, name, type, status, model, prompt_tokens from spans order by created_at desc limit 10"
pnpm db:studio     # or browse in Drizzle Studio
```

**4. Inspect data directly**

```bash
docker compose exec postgres psql -U agentscope    # SQL shell
docker compose exec redis redis-cli                # Redis shell
```

## Daily commands

| Command                           | Does                                                        |
| --------------------------------- | ----------------------------------------------------------- |
| `pnpm infra:up` / `infra:down`    | start/stop Postgres, Redis, ClickHouse (data persists)      |
| `pnpm infra:reset`                | wipe all local data and restart (then `pnpm run bootstrap`) |
| `pnpm db:generate` / `db:migrate` | create / apply migrations after schema changes              |
| `pnpm infra:logs`                 | follow container logs                                       |
| `pnpm dev`                        | run all apps in watch mode                                  |
| `pnpm check`                      | lint + typecheck + test — run before every commit           |
| `pnpm format`                     | auto-fix formatting and import order                        |
| `pnpm e2e`                        | browser tests of the critical flows (uses `pnpm dev`)       |

### GitHub sign-in (optional)

1. github.com → Settings → Developer settings → OAuth Apps → New OAuth App
2. Homepage `http://localhost:3000`, callback `http://localhost:3000/api/auth/callback/github`
3. Put `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` in `.env` and restart `pnpm dev`. The "Continue with GitHub" button appears on /login.

## Troubleshooting

- **`DATABASE_URL and REDIS_URL must be set`** → `cp .env.example .env`.
- **Port already in use** → change the host port in `docker-compose.yml` and `.env` together.
- **`/health` 503** → `docker compose ps`; run `pnpm infra:up`.
- **Weird stale results** → `rm -rf .turbo` (Turborepo cache).
