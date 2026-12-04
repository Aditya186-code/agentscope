# Dashboard

The dashboard (`apps/web`) runs at http://localhost:3000 with `pnpm dev`. Every page except `/login` needs a session; signed-out visitors are redirected to `/login`. `/` redirects to `/traces`.

## Pages

### Login (`/login`)

One form that switches between **Sign in** and **Create account** (name, email, password of at least 8 characters). Wrong credentials show "Invalid email or password". A **Continue with GitHub** button appears when `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set (setup steps in `docs/SETUP.md`).

On sign-up you get a workspace:

- The **first** account on a local install takes over the seeded `Dev` org and its `Default` project, so existing traces and the key in `.env` keep working.
- Every later account gets a new `<Name>'s workspace` org with a `Default` project.

Sessions are cached in a cookie for 5 minutes, so most page loads don't query the sessions table.

### Home (`/overview`)

Health of the selected project for a time range (`1h`, `24h`, `7d`, `30d`; `?range=` in the URL; refreshes every 15 s), or an exact zoomed window (`?from=&to=`, epoch ms).

- **Headline numbers:** runs, error rate, p95 latency (p50 below), cost (tokens below), each with the change **vs the previous period of the same length** (green = better, red = worse; error rate in percentage points). Each one links to the runs behind it.
- **Charts:** runs (OK and failed, stacked), error rate, latency (p95 line, p50 dashed, the band between them) and cost. The previous period is the faint dashed line.
  - Hover, or focus a chart with `Tab` and use `←`/`→`, to read one time bucket (and the previous period).
  - **Click** a bucket (or press `Enter`) to open those runs: `/traces?from=&to=`, shown as a removable chip on Traces.
  - **Drag** across a chart to zoom Home into that window; **Reset zoom** goes back.
  - **Table** under each chart lists every value.
- **Needs attention:** open issues, newest first; **New** marks issues first seen in this window.
- **Agents:** runs, failure rate and p95 per agent (most failures first). **Cost by model:** cost, calls and p95 per model.
- **Most expensive runs** in the window.

All of it follows the **Production / Evals / All** switch in the sidebar (eval runs are hidden by default).

### Sidebar

Present on every signed-in page. `[` collapses it to icons (remembered); on phones it's a drawer behind the menu button.

- **Project switcher:** lists every project you can access and has **+ New project**. The choice is stored in the `as_project` cookie and checked against your memberships on every request.
- **Production / Evals / All:** which runs Home, Traces and Sessions show. Eval runs are root spans tagged `eval` (the CLI adds it). Stored in the `as_env` cookie.
- **Search or jump to…** opens the `⌘K` palette. Navigation: Home; Observe (Traces, Sessions, Issues); Improve (Review, Replays, Prompts, Datasets, Experiments); Docs and Settings.
- Your name, **Sign out**, the keyboard-shortcuts list (`?`) and the theme button.

**Theme:** the theme button (also on the docs and landing pages) cycles **System → Light → Dark**. The palette has "Theme: light / dark / match system" too. The choice is saved in this browser and applied before the page paints, so there's no flash. **System** follows your OS setting.

### Traces list (`/traces`)

Newest traces first, 50 per page, with **Older traces →** / **← Newest** links (cursor pagination). Columns: status (✓ OK, or ✕ Failed / "N failed" with the number of failed steps; failed rows also get a red edge), run name and tags, input preview, step count, duration, tokens, cost, user, start time (relative; hover for the exact time). The whole row is clickable; clicking a tag or user filters by it. The list refreshes every 5 s while the tab is visible and you're on the first page.

When the project has no traces, the page shows the three setup steps (create a key, add it to your agent, run it).

#### Filters

One **query bar** holds every filter as text, e.g. `status:error model:claude-opus-5-5 cost>0.05 refund`. Words search the runs; `key:value` tokens filter. Keys: `status:` (`error`/`ok`), `agent:` (or `name:`), `model:`, `tag:`, `user:`, `session:`, `prompt:`, `last:` (or `range:`), `cost>` (USD), `dur>` (seconds). Quote values with spaces (`agent:"store assistant"`). Focusing the bar shows clickable examples. The Status, Time, Agent, Model and Tag controls next to it write the same filters, and the bar rewrites itself to match. `×` clears everything.

**Views** saves the current filters under a name (kept per project in this browser) and offers quick views: errors in the last hour, errors today, slow (≥ 10 s), expensive (≥ $0.05).

| Filter  | URL param | Matches                                                                                                                                                                                       |
| ------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Words   | `q`       | the run name and every step's input, output and error message, case-insensitive. `input:refund` or `output:"not found"` narrows it to inputs or outputs. Applied 250 ms after you stop typing |
| Status  | `status`  | `ok` or `error` (a trace is an error if any span failed)                                                                                                                                      |
| Time    | `range`   | `15m`, `1h`, `24h`, `7d`, `30d` (traces started within that window)                                                                                                                           |
| Agent   | `name`    | exact root span name                                                                                                                                                                          |
| Model   | `model`   | any span in the trace used this model                                                                                                                                                         |
| Tag     | `tag`     | root span has this tag                                                                                                                                                                        |
| User    | `user`    | root span `userId`                                                                                                                                                                            |
| `cost>` | `cost`    | total trace cost in USD, e.g. `0.05`                                                                                                                                                          |
| `dur>`  | `dur`     | root span duration in seconds, e.g. `2.5`                                                                                                                                                     |

The Agent, Model and Tag dropdowns are filled from the last 30 days of data. The bar applies 250 ms after you stop typing (or on `Enter`); half-typed tokens like `status:err` are ignored rather than searched. Active controls are highlighted.

All filter state lives in the URL, so reload, the back button and shared links work, and pagination keeps the filters. For example, errors in the last hour costing at least $0.05:

```
/traces?status=error&range=1h&cost=0.05
```

Invalid values (unknown status, negative numbers, `range=1y`) are ignored, never an error. If nothing matches you get "No traces match these filters" with a Clear link.

### Sessions (`/sessions`, `/sessions/[id]`)

Runs that share a `sessionId` (TS `sessionId`, Python `session_id`, OTel `session.id`) are one conversation. The list shows each session's first message, user, turns, failed turns ("2 of 3"), length (first to last turn), tokens, cost and last activity (24h / 7d / 30d). Opening one shows the session's totals and the turns in one of two views, remembered in cookies: **Chat** (bubbles; each turn shows its latency, cost, online scores and a link to its run) or **List** (one row per turn: status, what the user said, what the agent answered, scores, latency, cost). **Oldest first / Newest first** flips the order. A turn is flagged **pushback** when the user says the last answer was wrong ("no, that's not what I asked", "still doesn't work") and **asked again** when they repeat nearly the same question. Failed turns link straight to "Why did this fail?". "As trace list" opens the same runs in Traces (`?session=`), and a run that belongs to a session links back to it from its header.

### Review (`/review`)

A queue of runs for a human to judge, one at a time. The add-runs controls sit at the top. Fill it from a run's page (**Review later** in the header), or from the review page with up to 100 runs at a time:

- failed runs from the last 24 h
- runs that scored under 50% in online scoring in the last 7 days
- runs your end users gave a thumbs down in the last 7 days (see [End-user feedback](sdk.md#end-user-feedback))
- a random sample from the last 24 h

A run is only queued once.

Each item shows the run's input and output, its online scores and why it was queued. Judge it with **Good** (`g`), **Bad** (`b`) or **Skip** (`s`, which moves it to the back of the queue). Press `n` to write a note.

**Also add to** turns a verdict into a test case. The run's input goes into the chosen dataset:

- a good run gets its output as the expected answer
- a bad run gets your note (write the right answer) as the expected answer

Datasets feed experiments and the CI gate. The page remembers the chosen dataset.

Reviewed runs show **Reviewed: good / bad** on their trace page. The page lists the last 10 verdicts with who gave them. **Judges vs reviewers** shows, per online-scoring rule, how often the judge (pass = score ≥ 50%) agreed with human verdicts on the same runs. Under about 80%, fix the rubric before trusting the judge.

### Batch replays (`/replays`)

Test a prompt change on real traffic before shipping it. Start from **↻ Try an edit** on a Prompts row (runs that used that version) or **↻ Replay runs with a fix** on an issue (that issue's runs). Edit the system prompt (and optionally the model), pick how many recent runs (up to 50), and each run is replayed from its first LLM call with the edit, reusing the original tool results, exactly like a single replay. The batch page fills in live:

| Result   | Meaning                                                                     |
| -------- | --------------------------------------------------------------------------- |
| Fixed    | the original run failed; the replay completed                               |
| Broke    | the original was OK; the replay hit the turn limit                          |
| Changed  | both completed with a different final answer (open Compare and read it)     |
| Same     | both completed with the same final answer                                   |
| Diverged | the replay called a tool the original didn't, so there's no recorded result |
| Errored  | the replay couldn't run (no key, bad request, model API error)              |

Every row links to the side-by-side compare. Replays call Claude with the project's key, and replayed calls don't count toward the Prompts page stats.

### Spend less (bottom of Home)

Looks at the last 7 days of LLM calls (per model and prompt version) and says how to cut the bill, with a monthly $ estimate for each tip:

- **Cache the prompt prefix** (Claude): 20+ calls that all send at least 1,024 prompt tokens, under 30% read from cache. The estimate assumes the shortest prompt of those calls is the shared part, so it's an upper bound on what `cache_control` saves.
- **Keep the start of the prompt identical** (OpenAI and others that cache automatically): same signal, but the fix is ordering: static content first, per-request data last.
- **Cache writes are rarely reused**: more tokens written to cache than read back, so you pay the 1.25× write price for nothing (cache expires between calls, or the cached part changes).
- **Try a smaller model**: 50+ calls on Opus/Fable (→ Sonnet 5.5) or Sonnet (→ Haiku 5.5) with short answers (< 400 output tokens). Always check quality first with a replay or an eval run.

Tips under $1/month are hidden. A table shows cost, cache hit rate and what caching already saved per model. Custom model prices (Settings) are used.

### Prompts (`/prompts`)

Every LLM call gets a `prompt.version` attribute at ingest: an 8-character hash of its system prompt (Anthropic `system`, OpenAI system/developer messages, Responses `instructions`) and tool definitions. The conversation itself isn't part of it, so the same prompt with different user messages is one version. Set `prompt.version` yourself (e.g. `support-v12`) to name a version; we never overwrite it. The page lists versions used in the last 7 / 30 / 90 days (numbered v1, v2… oldest first) with calls, error rate, average latency, cost and tokens per call, average online score, and the share of runs that hit an issue. Expand a row for the full prompt and tool names; "N runs →" opens those runs in Traces (`?prompt=`).

### Online scoring (Settings → Online scoring)

A rule judges a sample of finished production runs against a rubric: pick an agent (or all), a sample % (deterministic per run, so replicas agree), a rubric and a monthly budget. Each run goes through a cheap-first cascade: a failed or empty run scores 0 with no model call; otherwise Claude Haiku grades it 1–5, and only a 3/5 ("unsure") goes to Opus when escalation is on. Judges run with the project's Anthropic key; scoring for a rule stops when its month's spend reaches the budget (it can go over by at most a few in-flight calls). Scores appear as chips in the trace header (hover for the judge's reason); the rule list shows the last 7 days' count, average and runs below 50%, plus this month's spend.

### Issues (`/issues`, `/issues/[id]`)

Every run is checked about 30 s after its last span arrives, and runs that go wrong the same way are grouped into one issue (like Sentry groups errors). Detectors:

| Issue                | When                                                                          | Grouped by                        |
| -------------------- | ----------------------------------------------------------------------------- | --------------------------------- |
| Error                | the run failed; blames the earliest failed step with no failed children       | agent + step + normalized message |
| Swallowed tool error | a tool failed but the run finished OK                                         | agent + tool                      |
| Tool loop            | the same tool with the same arguments 3+ times in one run                     | agent + tool                      |
| Runaway run          | 25+ LLM calls in one run                                                      | agent                             |
| Truncated response   | `stop_reason: max_tokens` (or `finish_reason: length`)                        | agent + step                      |
| Unknown tool         | the model called a tool that wasn't in the request's `tools`                  | agent + tool                      |
| Stuck run            | started 10+ minutes ago and never finished                                    | agent                             |
| Expensive run        | one run cost ≥ `AGENTSCOPE_ISSUE_MAX_RUN_COST` (default $1; `0` turns it off) | agent                             |

The list shows open / resolved / ignored issues: title, kind (red for failures, amber for "worked, but badly"), a **New** badge for issues first seen in the last 24 hours, the step it happens at, a 14-day bar sparkline, run count, agent, and first/last seen (`j`/`k`, `Enter`). An issue page explains the detector and shows runs per day. If "Why did this fail?" has already run on the latest run, its answer is shown as steps (what happened → likely culprit, linked to the step → suggested fix); otherwise one click asks for it. Recent runs are listed with status, input, user, duration and cost, and each opens at the failing step. **Resolve** an issue and it reopens as "regressed" if it happens again. The nav shows the open count, and a trace page shows the issues found in it. Add an alert with "An agent issue is new or regressed" to get each one in Slack.

**Fix loop.** When "Why did this fail?" suggests a prompt or model change, the issue page shows **Test this fix on N runs**. It replays the issue's runs with that change, no retyping. If the replays fix at least one run and break none, the batch page shows **Ship this fix** with the prompt diff. Shipping does two things:

- It saves the fixed runs as a regression dataset (`issue-<id>-regressions`: input → the fixed answer), so `agentscope eval run` in CI keeps the fix from regressing.
- It records the fix, with a copyable `claude "apply AgentScope fix <id>"` that applies it in your repo through the MCP server and skill.

**Mark applied** (with the PR link) resolves the issue. The fix then shows **Verified** after a day without new runs, or **Still happening** if the issue comes back. All fixes are under Issues → **Fixes** (`/issues/fixes`).

### Tools & skills (`/tools`)

Every skill, sub-agent, MCP server and tool your agents called, with calls, failure rate, last error, p50 · p95, sub-agent cost and a 14-day trend. You can filter by kind and by window (24h / 7d / 30d). A row opens its runs, and the failure rate opens only the runs where it failed. Home shows the top five failing ones. Details and how calls are grouped: [Tools, skills & MCP](tools.md).

### Claude Code (`/claude-code`)

Your team's Claude Code usage: spend, prompts, developers, failed tool calls and permission waits against the previous window, spend per day, per-developer and per-repo tables, skills / sub-agents / MCP servers, and spend by model. Setup and the variables it needs: [Claude Code team view](claude.md#team-view-claude-code).

### Trace detail (`/traces/[traceId]`)

**Header:** the run's name and status (**N failed steps**, **Running** or **OK**), then labelled facts: duration, steps, tokens, cost, user, session (links to the conversation) and the trace ID with a copy button. **Why did this fail?** is the main button when something failed (**Explain this run** otherwise). Below: detected issues, online scores, user feedback and, on replays, **Compare with original →**.

**Two views (left), remembered per browser.** Press `t` to switch.

- **Transcript** (default for agent runs up to 300 steps): the run as a story. The input, what the model said at each step (with "thought first" when it reasoned, "→ tool" for the calls it made, and a warning when it hit max tokens), each tool call on one line with its arguments and result (failures in red), sub-agents as collapsible cards, and the final output.
- **Tree**: spans in a collapsible tree, each with a coloured bar on one shared time axis, so you can see what ran in parallel and what was slow. LLM spans show their model and cost; parents show **∑**, the total cost of everything under them. Failed spans are red. Spans whose parent is missing are shown as roots. Virtualized, so 10k-span runs stay fast.

**Find** (`/` or `⌘F`): highlights steps whose name, model or type match; `Enter` / `⇧Enter` jump to the next / previous match, `Esc` closes. `e` / `⇧E` jump to the next / previous failed step.

**Inspector (right):** details for the selected step: duration, model, tokens (with cache read/write), cost and the error (SDK stack frames fold into "N stack frames"). Tabs:

- LLM steps: **Messages** (the prompt and response as a conversation: system, user, assistant, tool calls `→`, tool results `←`, thinking), **Input** and **Output** as JSON, **Metadata**.
- Other steps: **Input & output** as JSON, **Metadata** (ids, status, user, session, tags, attributes).

Each section has a copy button. Payloads over 60 KB show trimmed with **Show all**.

Payloads are not part of the page load. The inspector fetches them from `/api/traces/:traceId/spans/:spanId` when you select a span and caches them in the browser for the session. Large payloads appear as `{ "_truncated": true, ... }` with a preview (see [ingest-api.md](ingest-api.md#limits)).

The selected span is kept in the URL as `?span=<id>`, so a link opens the trace with that span selected.

**Replay from here (LLM spans):** opens a dialog prefilled with the call's system prompt, model and max tokens. Edit any of them and press **Replay with changes** (`⌘↵`). The worker re-sends that call through the project's Anthropic key, then keeps the agent loop going: each tool call whose name + arguments match one in the original run gets the recorded result; a call the original never made stops the replay with status **diverged**. Replays are saved as new traces tagged `replay` (at most 10 model turns). Only the fields you changed are sent, so untouched prompt blocks (and their `cache_control`) stay as they were.

**+ Dataset (any span):** saves the span's input as a test case and its output as the expected answer (LLM spans: the reply text). Both are editable; text that isn't JSON is stored as a string. Pick a dataset or type a new name.

#### Why did this fail? (`w`)

The **Why did this fail?** button (or `w`, or `?why=1` from an issue page) sends the run to Claude with this project's Anthropic key (Settings → Model provider; it's decrypted only in the worker). It gets the span tree with prompts, tool inputs/outputs and errors (capped at ~80 KB) and must answer through a structured tool call: a one-line summary, the **culprit step** (the root cause, not where the error surfaced), the cause, a confidence and a **suggested fix**. If the fix is a prompt, model or max_tokens change on an LLM step, **Replay with this fix** opens the replay dialog on that step already filled in. Answers are stored per trace (`Ask again` for a fresh one) and show their model and cost.

**Agent graph** (multi-agent runs). When more than one agent ran, the header shows **N agents** (or press `g`). It opens a graph with one card per agent:

- **Grouping:** agent spans with the same name are grouped, and the root counts as an agent.
- **Arrows:** an arrow means one agent called another, with ×N for repeated calls.
- **Each card:** how often the agent ran, its LLM calls, its tools (most used first), its cost, its errors and its total run time. Every other step counts toward its nearest agent above it.
- **Navigation:** click a card to jump to that agent's first span.

It is built in the browser from the spans already loaded, and loads only when opened.

### Compare (`/compare?a=<original>&b=<replay>`)

Opened automatically after starting a replay, or via **Compare with original →** on a replay trace. Two columns: the original from the replayed step onward, and the replay. Each step shows its type, model or tool name, text output (tool calls as `→ name(args)`), tokens, cost and duration; the replay column header shows deltas (red = more, green = less). Replayed tool steps are marked **recorded result** or **not in original run**. Status at the top: Running…, Completed, Diverged, Hit turn limit or Failed (with the reason). The page refreshes every 1.5 s until the replay finishes.

### Datasets (`/datasets`, `/datasets/[id]`)

List with item and experiment counts; create one by name. A dataset page shows its items (input, expected, source trace link) with **Edit** / **Delete**, **+ Add item**, **Import JSONL** (one `{"input": …, "expected": …}` per line; bad lines are skipped and reported; max 10,000 per file), **Export** (same format) and **Delete…**, plus links to recent experiments on it. Up to 1,000 items are shown.

### Experiments (`/experiments`, `/experiments/[id]`, `/experiments/compare?a=&b=`)

- **List:** score (mean of all scorers), **vs previous** (Δ points against the previous run on the same dataset, the automatic baseline, with a one-click compare), per-scorer means, items/errors, cost, p50, branch@sha. Tick any two rows and press **Compare A ↔ B** (the older one is A).
- **Detail:** summary tiles, **Compare with previous** when the dataset has an earlier run, and every result: input, expected, output (or error), scores (hover for the reason), latency, cost, trace link. Long values expand on click; `{"message": "…"}` inputs show as their text.
- **Compare:** a one-line verdict ("B is worse", "B is better, nothing regressed", …), per-scorer A / B / Δ (points), counts of regressed / improved / same / only-in-A / only-in-B items (click to filter), then each item side by side. Regressions come first (worst first, red edge), then improvements (green edge). Items are matched by dataset item id, else by identical input. **Swap A ↔ B** flips the baseline.

### Settings (`/settings`)

Split into tabs (`/settings?tab=`): **API keys** (default), **Model provider** (key and model prices), **Online scoring**, **Alerts**, **Privacy** and **Project**. Each tab loads only its own data and code. `⌘K` → "Settings: Alerts" (etc.) jumps straight to one.

- **API keys:** create a key with a name. The full key is shown **once**, with a Copy button and a ready-to-paste snippet (env vars with the key and ingest URL filled in, plus SDK code). Only a SHA-256 hash is stored. The table lists each key's prefix, created and last-used times, and status. **Revoke…** asks for an inline confirmation; revoked keys stay listed in grey and stop working immediately.
- **Model provider:** this project's Anthropic API key, used only for replays. Write-only: after saving you see `•••• last4`; **Replace** or **Remove** it. Stored AES-256-GCM encrypted (key from `AGENTSCOPE_ENCRYPTION_KEY`, else derived from `BETTER_AUTH_SECRET`). Optional base URL (https; `http://localhost` allowed outside production, which the e2e test uses for a fake API).
- **Model prices:** USD per 1M tokens (input, output, cache read) for any model id, or to override the built-in prices. Models seen in this project with no price are listed (their spans show no cost). Applies to spans received about a minute after saving.
- **Privacy:** **Turn on** PII masking and the worker replaces emails, phone numbers, card numbers (Luhn-checked), US SSNs and API keys/tokens (Anthropic/OpenAI `sk-…`, AWS, GitHub, Slack, JWT, `Bearer …`) in span inputs, outputs and error messages with `[email]`, `[phone]`, `[card]`, `[ssn]`, `[secret]` before storing. Span names, attributes and spans already stored are left alone. See [Security](security.md#pii-masking). **Keep traces for** sets retention, and **Delete a user's data** erases one user's traces ([Security](security.md#retention-and-deletion)).
- **Alerts:** rules that post to a Slack incoming webhook (`{text}`) or any https webhook (JSON with `text`, `rule`, `metric`, `value`, `kind`). Metrics: error rate, cost, p95 duration, trace volume (checked every minute over a window, 1–1440 min), **cost per trace spike** (the window's cost per trace vs the 7 days before it; the threshold is a multiplier, e.g. 3 = "3× normal", so more traffic at the same cost per trace never fires it), and eval score drop (checked when an experiment is saved, against the previous one on the same dataset; the message links the compare page). A **daily digest** rule posts one message when it's created and then every 24 h: traces, error rate, spend and p95 for the last day vs the day before, plus open agent issues. Rates need a minimum number of traces; a firing rule re-notifies only after its cooldown and sends one "Resolved" message. **Send test**, **Pause** and **Delete** per rule; recent events listed below. Webhook URLs are encrypted like provider keys.
- **Project:** organisation, project name, project ID and the ingest URL (`AGENTSCOPE_PUBLIC_INGEST_URL`, default `http://localhost:4000`).

All changes are server actions that re-check the session and only touch the current project.

### Command palette (`⌘K` / `Ctrl+K`)

Opened from anywhere signed in, or from the header button. Its code loads only the first time you open it.

| Group    | Commands                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------- |
| Go to    | Traces, Settings, Create an API key                                                                                  |
| Filters  | Show errors, Errors in the last hour, Last 24 hours, Expensive traces (≥ $0.05), Slow traces (≥ 10 s), Clear filters |
| Projects | Switch to `<project>` for each of your other projects                                                                |
| Account  | Sign out                                                                                                             |
| Search   | `Search traces for "<text>"` for whatever you typed (listed last, so commands win on `Enter`)                        |

Matching: every word you type must appear in the command's title, group or hidden keywords (for example "cost", "failed", "logout"). Titles that start with your text rank first.

## Keyboard shortcuts

Shortcuts on the list, trace and review pages are ignored while you're typing in a text field.

| Where            | Key                            | Action                            |
| ---------------- | ------------------------------ | --------------------------------- |
| Anywhere         | `⌘K` / `Ctrl+K`                | open or close the command palette |
| Traces list      | `j` / `↓`                      | next trace                        |
| Traces list      | `k` / `↑`                      | previous trace                    |
| Traces list      | `Enter`                        | open the highlighted trace        |
| Traces list      | `/`                            | focus search                      |
| Filter fields    | `Enter`                        | apply cost / duration / user      |
| Filter fields    | `Esc`                          | leave the field                   |
| Trace detail     | `j` / `↓`                      | next span                         |
| Trace detail     | `k` / `↑`                      | previous span                     |
| Trace detail     | `←` / `h`                      | collapse the selected span        |
| Trace detail     | `→` / `l`                      | expand the selected span          |
| Trace detail     | `g`                            | agent graph (multi-agent runs)    |
| Trace detail     | `Esc`                          | back to the traces list           |
| Review           | `g` / `b` / `s`                | good / bad / skip                 |
| Review           | `n`                            | write a note (`Esc` leaves it)    |
| Palette          | `↑` / `↓`, `Ctrl+P` / `Ctrl+N` | move selection                    |
| Palette          | `Enter`                        | run the selected command          |
| Palette          | `Esc`                          | close                             |
| Project switcher | `Esc`                          | close                             |

## Planned
