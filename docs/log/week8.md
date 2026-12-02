# Week 8 — Launch

**Demo:** a stranger gets a trace in under 5 minutes: landing → Get started → sign up → Create key → paste snippet → trace appears.

## Done

- [x] **Deploy-ready:** root `Dockerfile` (targets ingest, worker, web standalone, migrate; non-root, ~75 MB compressed each), `docker-compose.prod.yml`, `deploy/fly/*.fly.toml`, `docs/guide/deploy.md`. Fixes from a container smoke test: scripts use `--env-file-if-exists` (no `.env` in containers), worker `GET /health` on `WORKER_HEALTH_PORT` (wired into compose + Fly checks), `AGENTSCOPE_DISABLE_SIGNUP` for private installs.
- [x] **Landing page** at `/` (signed-out; zero client components), **docs site** at `/docs/*`: the guides rendered at build time with `marked` (static HTML, sidebar, "On this page", prev/next; links between guides rewritten). New `docs/guide/quickstart.md`.
- [x] **Onboarding:** an empty project shows "Send your first trace": Create key in place → snippet with the real key in TypeScript / Python / OpenTelemetry tabs → "Waiting for the first trace…" (page refreshes itself). Settings uses the same snippet. Filter bar hidden until there are traces. `/login?mode=signup` opens sign-up.
- [x] **Launch kit** `docs/launch/`: Show HN post, X thread, Reddit post, 90 s demo script, pre-launch checklist. Not posted.

## Not done (needs you)

- Actually deploying (needs Fly/managed DB accounts and secrets) and posting the launch.

## Checks

JS per page (gz): `/` 135, `/docs/*` 135, `/login` 133, `/overview` 141, `/traces` 143, `/datasets` 139, `/experiments` 140, `/settings` 144: all under 150 KB.
