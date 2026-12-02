# Week 7 — Breadth

**Demo:** a Python agent and an OTel-instrumented app both show up; a Slack/webhook alert fires.

## Done

- [x] **OTLP ingest** `POST /v1/traces`: OTLP/HTTP protobuf (hand-written decoder, no dependency) or JSON, gzip; maps OTel GenAI semconv (new + legacy attribute names, message events) to spans; chunks big exports into queue jobs; OTLP-style `partialSuccess`. 7 tests; verified live (span in ClickHouse with cost).
- [x] **Python SDK** `sdk-python/`: stdlib only, `@scope.trace` / `@scope.span` (sync, async, context managers), contextvars nesting, background sender with retry + bounded queue, `wrap_anthropic` (sync/async), redaction, sampling. 36 tests; live 202 verified.
- [x] **MCP**: `wrapMcpClient` (TS) and `wrap_mcp_session` (Python): each tool call → `tool` span with server name; `isError` → failed span.
- [x] **Alerts**: tables `alert_rules` / `alert_events` (migration 0004); error rate, cost, p95, volume checked every minute, eval score drop checked on experiment save; Slack or generic webhook; cooldown + resolve; Settings → Alerts with Send test / Pause / Delete and recent events. 9 unit tests + `e2e/tests/alerts.spec.ts` (local webhook receives the test + a 50-point score-drop alert).

## Checks

`pnpm check` green, `pnpm e2e` 9/9, Python `unittest` 36/36.
