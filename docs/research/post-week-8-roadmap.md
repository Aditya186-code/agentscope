# AgentScope after week 8: gap analysis, roadmap and positioning

Written 2 December 2026. Based on `docs/research/competitive-landscape.md` (sources and citations are there) and on the current plan in `docs/PLAN.md` and `ROADMAP.md`. This is a proposal. Nothing here changes the week 4–8 scope.

---

## 1. Summary

- **The market consolidated.** Langfuse went to ClickHouse, Arize to Dynatrace, Galileo to Cisco/Splunk, Traceloop to ServiceNow, Helicone to Mintlify (maintenance mode), and Humanloop shut down. The independent developer-first players are LangSmith, Braintrust, Laminar, Opik, Logfire, Raindrop and a group of new seed-stage startups.
- **Breadth is not winnable.** Langfuse is free, MIT-licensed, built on the same ClickHouse stack, and already has sessions, agent graphs, alerts, an AI assistant, a gateway and evals. AgentScope wins only with a sharper workflow that is visibly better at one job.
- **Replay is no longer unique, but no one has done it well yet.** Laminar reruns from a checkpoint with cached LLM calls, but your code has to run locally. Kitaru re-runs agent code with recorded tool answers. HoneyHive and the playgrounds re-open a single prompt. Nobody combines no-code replay from any step in the browser + divergence detection + step-level diff + "save as regression test" + batch replay in CI. That combination is still open.
- **The money is moving to "why did it fail" and silent failures.** That means automatic issue grouping, loop and stuck detection, and root-cause explanations. Raindrop raised a $50M total on this, and five or more 2026 seed rounds target it. Incumbents bolted on generic topic clustering; none ships agent-specific detectors with Sentry-style issues.
- **Recommended wedge:** _"Find out why your agent failed and prove the fix in five minutes."_ Target TypeScript/Python product engineers at small teams shipping tool-using agents, Claude-first.

---

## 2. Gap analysis

### 2.1 Where the current plan is already differentiated

| Area                                                                                     | Why it holds up                                                                                                                                                                                                                   | How strong                                                                                                            |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| **Server-side replay from any step with recorded tool mocks + divergence stop** (week 4) | Laminar needs your code running with an env var and CLI. Kitaru re-runs your code. Playgrounds re-run one prompt and lose tool context. Replaying in the browser with zero setup is unique, as is an honest "diverged here" stop. | Strong, **if** it ships polished and quickly. The window is roughly 6–12 months before Laminar or LangSmith close it. |
| **Trace → dataset → CI gate in one flow** (weeks 5–6)                                    | Braintrust has the CI action, Kitaru has cohorts in CI, and Langfuse has the pieces but not one flow. Tying replay results into CI is new.                                                                                        | Medium. Only the integration is new, not the parts.                                                                   |
| **Speed budgets and keyboard-first UI**                                                  | Users do complain that LangSmith slows on large datasets and Langfuse slows under load. But Langfuse v4 claims "milliseconds" and handles 200K-observation traces; AgentScope's 10k-span trace is still untested.                 | Weak as a headline and good as a quality bar. Only claim it with a public, reproducible benchmark.                    |
| **Claude-first** (`wrapAnthropic`, Claude judges)                                        | Most tools are OpenAI-first. Phoenix only added Claude Agent SDK and Managed Agents tracing in Oct 2026.                                                                                                                          | Medium. A real niche if pushed (see §4).                                                                              |
| **No seat pricing, simple model** (not decided yet)                                      | Per-seat pricing and price cliffs are the most common complaint.                                                                                                                                                                  | Medium. Easy to copy, but it lowers friction.                                                                         |

### 2.2 Where AgentScope is behind

The "Competitors with it" column only lists products confirmed to have the feature.

| Gap                                              | Competitors with it                                              | Severity                                          |
| ------------------------------------------------ | ---------------------------------------------------------------- | ------------------------------------------------- |
| Automatic clustering of traces + an AI assistant | LangSmith, Braintrust, Langfuse (Halo), PostHog, Laminar, Sentry | High: expected at the top of the market           |
| Sessions / multi-turn view and multi-turn evals  | Langfuse, LangSmith, Phoenix                                     | High: table stakes                                |
| Online evals (score production samples)          | Langfuse, LangSmith, Braintrust, Phoenix, Opik, HoneyHive        | High: table stakes                                |
| Human annotation queues                          | Langfuse, LangSmith, Braintrust                                  | Medium                                            |
| Prompt management / versioning                   | Nearly all; Datadog does lightweight "prompt tracking"           | Medium (stays a non-goal as a CMS; see §3)        |
| Multi-provider cost + framework integrations     | All. The `packages/pricing` table covers Claude models only      | **High: blocks non-Claude users**                 |
| Self-host story                                  | Langfuse (MIT), Laminar (Apache), Opik (Apache), Phoenix (ELv2)  | Medium-high for privacy-sensitive buyers          |
| SSO, RBAC, audit logs, retention controls        | All paid tiers                                                   | Medium (blocks companies past about 20 engineers) |
| Agent graph / multi-agent view                   | Langfuse, Datadog                                                | Medium                                            |
| Browser/computer-use session recording           | Laminar                                                          | Low (niche)                                       |

### 2.3 What users complain about, and the opening each one leaves

| Complaint                                                      | Opening for AgentScope                                                                                                                            |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Tells me it failed, not why"                                  | Root-cause explanation that points at the exact step, then opens replay prefilled with the suggested fix                                          |
| Loops and silent failures go unnoticed                         | Built-in detectors (loop, stuck, no progress, tool error swallowed, claimed-but-not-called tool, budget blowout), grouped into issues with alerts |
| Per-seat pricing and cliffs                                    | Unlimited seats on every tier; usage-priced; BYO provider key for replay and judges with no markup                                                |
| LangChain lock-in; playground can't re-open other SDKs' traces | Framework-neutral, OTel-first ingest. Replay works from the recorded raw request, so any SDK that records it works                                |
| Multi-agent traces unreadable                                  | Agent graph built from spans with handoffs named and explained                                                                                    |
| Evals are hard to set up                                       | Evals created from real failures in one click; judges proposed from the issue's description                                                       |
| Self-host is heavy (4+ services)                               | A small single-node mode (Postgres-only `SpanStore` already exists) next to the ClickHouse scale mode                                             |
| Vendor risk (Braintrust key breach, Humanloop shutdown)        | Provider keys never stored by default; export everything; a published exit plan; source-available server                                          |

### 2.4 Table stakes that are missing and would block adoption

These are not differentiators, but without them many evaluators leave in the first session:

1. **Published npm package and a Python SDK** (Python is planned for week 7).
2. **OpenAI, Gemini and Bedrock wrappers + a multi-provider price table.** Today an unknown model gets no cost. Most teams use two or more providers.
3. **Framework integrations through OTel:** Vercel AI SDK, OpenAI Agents SDK, LangGraph, Claude Agent SDK, Pydantic AI, CrewAI. Accept OpenInference and OpenLLMetry attribute dialects as well as GenAI semconv.
4. **Sessions view** (currently under "Later").
5. **Online evals with sampling** (currently under "Later").
6. **Data retention settings, delete-by-user/trace (GDPR), and export** (JSONL / Parquet / OTLP out).
7. **Team invites and roles** (currently under "Later").
8. **Public read API** (traces, spans, scores) so people can build on it.
9. **Security page:** how provider keys are stored, encryption, subprocessors, region. After the Braintrust incident, buyers ask.
10. **Accurate trace totals.** The known gap where duplicate batches double-count list totals in ClickHouse must be fixed before cost alerts ship.

---

## 3. Ranked roadmap, weeks 9–20

Ranking is by **impact ÷ effort**, adjusted for how much the item strengthens the wedge. Effort: S ≈ 2–3 days, M ≈ 1 week, L ≈ 2 weeks (one developer plus Claude Code).

### 3.1 Ranked list

| Rank | Item                                                           | Impact     | Effort | Why                                                                                                                                                                                                           | What makes it best-in-class                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------- | ---------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | **Agent Issues: deterministic failure detectors + grouping**   | Very high  | M      | The "Sentry for agents" promise. Directly answers the top two complaints (why, silent failures). Cheap: no LLM needed for v1.                                                                                 | Detectors run in the worker on every trace: repeated identical tool call (same name + args hash ≥ N times), no-progress loop (rising tokens, same state), max-steps hit, tool error swallowed (error span followed by "success" output), LLM claims a tool result for a tool it never called, refusal, truncation (`stop_reason=max_tokens`), cost or latency far above the agent's p95. Group by fingerprint (agent + detector + step name + error class), like Sentry. Issue page: first/last seen, count, affected users, example traces, "Replay this", "Add to dataset", resolve/regress tracking per release. |
| 2    | **"Why did this fail?" (Claude-powered root-cause assistant)** | Very high  | M      | Every top competitor has an assistant, but theirs are chat boxes. Ours should end in an action.                                                                                                               | One keystroke on a trace or issue. Output: the culprit step (linked), a one-paragraph cause, confidence, and a **proposed fix opened directly in replay** (edited system prompt or tool description). Uses the project's own key or ours with a cap. Grounded only in span data, with every claim linked to a span. Later: run it on whole issue groups to label clusters.                                                                                                                                                                                                                                          |
| 3    | **Replay v2: batch replay + live tool endpoint**               | Very high  | L      | Turns week-4 replay from a demo into a regression engine and closes the Laminar gap.                                                                                                                          | (a) **Batch replay:** select N traces (or an issue group), apply one change, replay all of them, get a pass/diverge/improve table, save as an experiment, run in CI. (b) **Live tools:** the user exposes a signed HTTPS endpoint (SDK helper `serveTools()`) or a local tunnel via CLI. On divergence, AgentScope calls the real tool instead of stopping. Allowlist of tools; dry-run flag; per-call approval for side-effecting tools. (c) Show the "divergence point" with a token-level diff of the LLM output.                                                                                                |
| 4    | **Sessions / conversations view + multi-turn evals**           | High       | M      | Table stakes; most real agents are chat-based.                                                                                                                                                                | Session timeline with each turn's trace inline, user frustration markers (re-asks, "no that's wrong"), session-level cost, and a session-level judge. Keyboard: `j/k` across turns.                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 5    | **Online evals with sampling + budget cap**                    | High       | M      | Table stakes; feeds issues and alerts.                                                                                                                                                                        | Per-rule sampling (e.g. 5% of `support-agent`, 100% of error traces), a hard monthly $ cap, and judges from week 5 reused. Add a **cheap-first cascade**: deterministic checks → small model (Haiku-class) → large judge only when uncertain. That borrows Galileo's "cheap evaluator" idea without training models.                                                                                                                                                                                                                                                                                                |
| 6    | **Cost and loop alerts with budget guard**                     | High       | S      | Surprise bills are a top pain; it builds on the week-7 alerts.                                                                                                                                                | Anomaly alerts per agent (cost/trace vs a rolling p95, not only fixed thresholds), an alert on a new issue or a regressed issue, and a daily digest. Optional SDK **budget guard**: `maxCostUsd` / `maxSteps` per trace that throws a typed error the user can catch. This is opt-in, so it stays consistent with "never throw into user code" by default.                                                                                                                                                                                                                                                          |
| 7    | **AgentScope MCP server + public API**                         | High       | S      | Developers now debug inside Claude Code and Cursor. Letting the coding agent pull the failing trace, the issue and the replay result is a cheap, strong differentiator (PostHog ships one for LLM analytics). | Tools: `list_issues`, `get_trace`, `explain_trace`, `replay_step`, `run_eval`. Read-only by default; scoped tokens.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 8    | **OTel GenAI-first ingest with dialect adapters**              | High       | M      | Reaches every framework without new SDKs. The semconv spec is still "Development" and moved to its own repo in June 2026, so robust mapping matters more than purity.                                         | Map GenAI semconv (1.37+ and the new repo), OpenInference, OpenLLMetry, Vercel AI SDK and Logfire attributes into the span model, with a test fixture for each. Show "unmapped attributes" in the inspector. Document how to dual-export (keep Datadog/Grafana and add AgentScope).                                                                                                                                                                                                                                                                                                                                 |
| 9    | **Human review queues (keyboard-first)**                       | Medium     | M      | Needed for judge calibration and for teams with domain experts.                                                                                                                                               | Queue built from issues, low judge scores or random samples. One-key labels (`1–5`, `p` pass, `f` fail), a free-text note, and a "becomes dataset item" toggle. Judge-vs-human agreement tracked per rubric, so users know whether to trust the judge.                                                                                                                                                                                                                                                                                                                                                              |
| 10   | **Multi-agent graph view**                                     | Medium     | M      | Multi-agent traces are a known pain; Langfuse and Datadog have graphs.                                                                                                                                        | Graph derived from spans (agent → sub-agent → tool) with call counts and error/latency per edge; click an edge to filter the spans. Handoff payloads shown inline. Built on the existing tree; no new heavy dependency. Check bundle size; render with SVG.                                                                                                                                                                                                                                                                                                                                                         |
| 11   | **PII detection and redaction at ingest**                      | Medium     | M      | Enterprise blocker; it pairs with self-host.                                                                                                                                                                  | Server-side detectors (regex + checksum for cards, emails, phones, keys/tokens; optional NER later) run in the worker; per-project policy: mask / hash / drop; a "PII found" badge with counts. SDK `redactKeys()` stays the first line of defense.                                                                                                                                                                                                                                                                                                                                                                 |
| 12   | **Self-host package**                                          | Medium     | M      | Privacy-sensitive buyers and OSS credibility.                                                                                                                                                                 | Two modes: **small** (one container + Postgres, using the existing `PostgresSpanStore`) for under about 1M spans/day, and **scale** (Helm: ingest, worker, web, ClickHouse, Redis). One `docker compose up`. Upgrade-tested migrations.                                                                                                                                                                                                                                                                                                                                                                             |
| 13   | **Prompt version tracking (not a prompt CMS)**                 | Medium     | S      | Users want "did prompt v12 make it worse", not another editor.                                                                                                                                                | Hash the system prompt + tool definitions on every LLM span automatically, give versions a friendly name, and compare cost/score/issue rate by version. No hosted prompt store (that stays a non-goal).                                                                                                                                                                                                                                                                                                                                                                                                             |
| 14   | **MCP server observability**                                   | Medium     | M      | Sentry, Datadog and Grafana cover MCP _clients_ generically; MCP _server_ authors are underserved.                                                                                                            | A server-side middleware for the MCP TypeScript and Python SDKs: per-tool RED metrics, argument-schema errors, which client/model called what, and linking to the client trace when both sides are instrumented (W3C trace context in `_meta`).                                                                                                                                                                                                                                                                                                                                                                     |
| 15   | **Teams: invites, roles, SSO (OIDC), audit log**               | Medium     | M      | Needed for paid conversion past small teams.                                                                                                                                                                  | Never sell SSO only on an enterprise tier; include basic OIDC in Team.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 16   | **Billing + usage metering**                                   | Medium     | M      | Needed to charge; see §5 for pricing.                                                                                                                                                                         | Metered by stored GB or spans, visible in-app before overage.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 17   | **More SDKs**                                                  | Low-medium | L each | OTel adapters cover Go, Java and .NET.                                                                                                                                                                        | Python parity first (week 7), then rely on OTel for others. Write native SDKs only on repeated demand.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 18   | **Cost advice ("how to spend less")**                          | Medium     | S–M    | "Every tool tracks what you spent; none tells you how to spend less."                                                                                                                                         | Per agent: prompt-cache hit rate and the missed-cache $ (Claude cache tokens are already recorded), a "this step could use a smaller model" suggestion verified by batch replay on a cheaper model.                                                                                                                                                                                                                                                                                                                                                                                                                 |

### 3.2 Proposed schedule

| Weeks | Theme                   | Items                                                                                                                  | Demo                                                                                          |
| ----- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 9     | Table stakes I          | Multi-provider pricing + OpenAI wrapper, fix the duplicate-total gap, retention/delete/export, publish the npm package | An OpenAI agent shows correct cost; delete a user's traces                                    |
| 10    | Issues                  | #1 Agent Issues + #6 loop/cost alerts                                                                                  | A looping agent creates an issue and a Slack alert within 1 min                               |
| 11    | Why                     | #2 root-cause assistant → opens replay                                                                                 | One key on a failed trace → culprit step → fix → replay passes                                |
| 12    | Sessions + online evals | #4, #5                                                                                                                 | A chat session shows a frustration marker; sampled judge scores appear                        |
| 13–14 | Replay v2               | #3 batch replay + live tool endpoint, saved as a CI experiment                                                         | Replay 50 failed traces with a new prompt; 41 fixed, 6 diverged, 3 worse; the PR gate uses it |
| 15    | Dev-loop                | #7 MCP server + public API, #13 prompt version tracking                                                                | Claude Code fixes an agent using AgentScope tools                                             |
| 16    | OTel breadth            | #8 dialect adapters; integration guides for 6 frameworks                                                               | A Vercel AI SDK app and a LangGraph app show up with no AgentScope SDK                        |
| 17    | Review + multi-agent    | #9 review queues, #10 agent graph                                                                                      | Label 20 traces with the keyboard in 2 minutes; see judge agreement                           |
| 18    | Trust                   | #11 PII, security page, key-storage hardening                                                                          | PII badge on a trace; a "no stored keys" mode works                                           |
| 19    | Self-host               | #12 small + scale modes                                                                                                | `docker compose up` to the first trace in 3 minutes                                           |
| 20    | Monetize                | #15 teams/SSO, #16 billing                                                                                             | A paid team plan end to end                                                                   |

Then: #14 MCP server observability, #18 cost advice, more SDKs. These go under ROADMAP "Later" when the owner updates it.

### 3.3 Items considered and ranked low (for now)

- **Full prompt CMS / playground product:** crowded (every competitor), low differentiation. Version tracking (#13) covers the real need.
- **Gateway/proxy:** Langfuse, Logfire, Maxim and Helicone all have one; it would also put AgentScope on the hot path, against the SDK rule.
- **Browser-agent session recording:** Laminar owns it; niche.
- **Agent/prompt auto-optimizer** (Opik-style): interesting but research-heavy; revisit after batch replay exists, since batch replay is its foundation.
- **Training custom small judge models** (Galileo Luna-style): too expensive; use the cheap-model cascade instead.

---

## 4. Positioning recommendations

### 4.1 Target user

**Primary:** a product engineer at a 2–30 person company shipping a tool-using agent (support, ops, coding, data) in TypeScript or Python, mostly on Claude, with no dedicated ML or eval team. They debug in the terminal and in Claude Code, hate per-seat pricing, and are on call when the agent misbehaves.

**Not the target (yet):** ML platform teams (Arize, W&B), enterprises buying from their APM vendor (Datadog, Dynatrace, Splunk), LangChain-only shops (LangSmith).

### 4.2 Wedge

> **"Find out why your agent failed, and prove the fix, in five minutes."**

The loop: issue detected → one-key "why" → replay with the fix from that step → diff → save as a regression test → CI blocks the next regression. Every roadmap item above either feeds this loop or removes a reason not to adopt it.

### 4.3 Headline differentiators (lead with these three)

1. **Replay and diff from any step, no code to run.** Edit the prompt or model in the browser, re-run from step N with recorded tool results, see exactly where the run diverges, and batch-replay a whole failure group. Live tools are optional through your own endpoint. _Proof point for the launch: a 30-second video._
2. **Agent Issues, not just traces.** Loops, stuck agents, swallowed tool errors, hallucinated tool results and cost blow-ups are detected automatically and grouped like Sentry issues, with a Claude-powered "why" that points at the step and proposes a fix.
3. **Fast, keyboard-first, fair pricing.** Every view under 200 ms at 1M spans, `j/k` everywhere, unlimited seats, BYO model key with no markup. Publish the benchmark rather than just claiming it.

**Messaging cautions:**

- "Sentry for agents" is a good shorthand for engineers, but Sentry itself now sells agent and MCP monitoring. Use the phrase as an analogy ("issues, not logs"), not as the brand promise.
- Don't claim "the only tool with replay". Laminar and Kitaru have forms of it. Say what is true: _no-code, server-side, any step, with divergence detection and batch replay_.
- Don't lead with "OpenTelemetry-native". Everyone says it, and the spec is not stable. Lead with "works with your framework" and show the list.

### 4.4 Claude-first angle

Being explicitly **the best place to debug Claude agents** is a credible niche while incumbents are OpenAI-first:

- First-class Claude Agent SDK and Claude Managed Agents tracing (Phoenix added this in Oct 2026, so move soon).
- Prompt-caching analytics: cache hit rate, $ saved and $ missed per agent. This data is already captured (`cache_read_tokens`, `cache_write_tokens`).
- Extended-thinking and tool-use rendering in the inspector.
- Claude as the default judge and "why" model, with BYO key.

Keep the product provider-neutral (see table stakes); Claude-first is the marketing focus, not a lock-in.

### 4.5 Pricing strategy (proposal)

| Plan       | Price                          | Includes                                                                            | Notes                                                                                                  |
| ---------- | ------------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Free       | $0                             | about 100k spans or 1 GB/mo, 30-day retention, unlimited seats, replay with BYO key | More generous than LangSmith/Laminar free tiers, in line with Langfuse Hobby                           |
| Team       | about $39/mo flat              | about 1M spans or 10 GB, 90 days, issues, online evals, alerts, OIDC SSO            | Undercuts Braintrust's $249 and LangSmith's per-seat model; close to Langfuse Core $29 and Logfire $49 |
| Usage      | per extra GB or per 100k spans | Published, graduated rates shown in-app                                             | No hidden overage                                                                                      |
| Enterprise | custom                         | self-host support, SAML/SCIM, audit, data residency                                 | Later                                                                                                  |

Principles: **never charge per seat; never mark up model tokens; always show projected cost before overage.** LLM features (judges, "why") run on the customer's key by default, or on AgentScope's key with a visible monthly cap.

### 4.6 Open-source strategy (decision needed)

Options seen in the market:

| Model                                | Example                      | Upside                                         | Downside                                             |
| ------------------------------------ | ---------------------------- | ---------------------------------------------- | ---------------------------------------------------- |
| MIT everything                       | Langfuse                     | Maximum adoption and trust                     | Anyone can host it; hard to monetize as a small team |
| Apache everything                    | Laminar, Opik                | Same                                           | Same                                                 |
| Source-available server (ELv2 / FSL) | Phoenix (ELv2), Sentry (FSL) | Free self-host and trust; blocks hosted clones | Some OSS purists object                              |
| Open SDK only                        | Logfire                      | Simple                                         | No self-host credibility; weak against Langfuse      |

**Recommendation:** MIT for the SDKs, CLI, GitHub Action and OTel mappers (these must be open for trust and for contributions). Put the server under **FSL** (it becomes Apache 2.0 after two years) with free self-host for internal use. This answers the "what if you get acquired or shut down" question that Humanloop's shutdown raised, without handing a hosted clone to a larger competitor. Decide before the week 8 launch post, because changing a license later is painful.

### 4.7 Trust and security (do early)

The Braintrust breach (May 2026) exposed **stored org-level provider keys**, the same kind of data AgentScope stores for replay and judges. Recommended:

- Envelope encryption with a KMS-held key-encryption key, per-project data keys, and decryption only inside the worker that makes the call. Never decrypt in the web process.
- A **"no stored key" mode**: the browser sends the key for one replay session, held in memory only, or replay runs through the CLI on the user's machine.
- Scoped, revocable keys with a usage log ("key used for replay of trace X by user Y").
- A public security page before launch.

---

## 5. Risks to this plan

| Risk                                               | Mitigation                                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Langfuse ships no-code step replay                 | Ship batch replay + issues + CI as one loop; their breadth slows focused UX                   |
| Root-cause assistant gives confident wrong answers | Every claim links to a span; show confidence; offer "replay to verify" instead of asserting   |
| LLM costs of online evals and "why"                | Sampling, hard caps, cheap-model cascade, BYO key                                             |
| Detectors are noisy (false-positive issues)        | Start with high-precision detectors; per-detector mute; a precision metric from user feedback |
| Solo bandwidth                                     | One headline feature per week, as in weeks 1–8; table stakes in thin slices                   |
