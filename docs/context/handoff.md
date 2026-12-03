# Handoff: where to pick up (2026-12-03)

## Done and merged (private repo Aditya186-code/agentscope)

| PR  | What                                                                           |
| --- | ------------------------------------------------------------------------------ |
| #9  | Sessions (chat view, frustration signals)                                      |
| #10 | Online scoring (sampled judges, rules → Haiku → Opus cascade)                  |
| #11 | Read API (`/api/v1/*`, read-scoped keys) + `agentscope mcp` server             |
| #12 | Prompt version tracking (`/prompts`) + header layout fix                       |
| #13 | Cost advice ("Spend less" on Overview)                                         |
| #14 | Batch replay (`/replays`) + settings hydration fix                             |
| #15 | Virtualized trace tree (10k spans stay fast)                                   |
| #16 | Provider-key hardening (v2 format, rotation, env mode) + Security docs         |
| #17 | SDK budget guard (`budget: {maxCostUsd, maxLlmCalls}` → `BudgetExceededError`) |

At #17: `pnpm check` green, e2e 19/19, every page under the 150 KB gz JS budget (settings is the largest at 146 KB).

## Also merged: #18 cost-spike alerts + daily digest

Settings → Alerts has two new rules:

- **Cost per trace above normal by N×** compares the window with the 7 days before it.
- **Every day: send a digest** posts one message when created, then every 24 h.

There was no migration. See decisions.md.

## Also merged: #19 PII masking

Settings → Privacy → **Turn on**. The worker masks inputs, outputs and errors before storing them (migration `0011_redact_pii`).

## Also merged: #20 OTel dialects + Gemini prices

The OTLP ingest now reads OpenInference, the Vercel AI SDK and OpenLLMetry. Gemini 2.5 Pro and Flash are priced. The docs (ingest-api.md) cover dual-export.

## Also merged: #21 review queue

`/review` lets people judge runs with `g` / `b` / `s`. Runs get in from a trace's **Review later**, or as failed runs, low scores or a random sample. A verdict can add the run to a dataset, and the page shows judge-vs-human agreement (migration `0012_review_queue`).

## Also merged: #22 multi-agent graph

On the trace page, the **N agents** button (or `g`) opens a lazy-loaded graph. The logic is in `lib/agent-graph.ts`.

## Also merged: #23 theme, #24 speed, plus the tutorial

- **#23**: light/dark/system theme. Tokens use `light-dark()` and the toggle lives in `app/theme-toggle.tsx`.
- **#24**: the header badge streams in, `loading.tsx` shows skeletons, the router cache is on, and spans load in batches (`getSpans`).
- **Tutorial**: `docs/guide/tutorial.md` covers 15 minutes in mock mode. `e2e/tests/tutorial.spec.ts` runs the same steps; it uses `refunds.jsonl` and the mock's "always approve" prompt. Edit both together.

## Next (from docs/research/2026-12-gap-analysis.md quick wins)

In priority order:

Done since: #26 Claude Code / Agent SDK / Claude Platform OTel, and retention + delete a user's data (Settings → Privacy).

1. (done) Browser feedback endpoint.
2. (done) Claude Code skill: `agentscope skill install` (packages/cli/skill/SKILL.md).
3. (done) Tool-use evaluators (`tool_called`, `tool_sequence`, `tool_success`). (done) Full-text search over every span's input/output/error with `input:`/`output:`. (done) A2A / HTTP trace context (W3C traceparent, both SDKs).

## Things only the user can do

- **CI workflows** are on the local branch `chore/ci-workflows`. To push them, run `gh auth refresh -h github.com -s workflow` first.
- **Anthropic key**: add one in Settings. Replay, "Why did this fail?", judges and batch replay need it (mock mode is used otherwise).
- **Deploy**: follow `docs/guide/deploy.md` (not done; outward-facing).
- **Launch posts**: drafts are in `docs/launch` (not posted).

## Gotchas

- The worker's `tsx watch` sometimes misses changes, and the e2e failures look like "unknown secret format". Fix: stop `pnpm dev` and start it again.
- Push with the Aditya186-code token (see the memory notes). Never use `--delete-branch`. Never touch `nexum-postgres`.
