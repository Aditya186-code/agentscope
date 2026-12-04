# Dashboard redesign brief (Dec 2026)

Built from two inputs: market/user research (GitHub issues and discussions of Langfuse, Phoenix and Opik; vendor docs and changelogs for Braintrust, Laminar, Sentry, LangSmith, Honeycomb, Grafana, Linear and Vercel; Hacker News) and a screenshot audit of every current page in light, dark and mobile.

## What users told the market (ranked)

1. Don't take views away. Langfuse's session redesign drew "Utter garbage… saved views have completely vanished". **Rule: new layouts ship next to the old one, behind a toggle, until the new one is clearly better.**
2. Chat-only trace views break non-chatbot agents. Users want Transcript, Tree and Timeline.
3. Trace lists hide recovered errors: a green run with a failed tool inside.
4. Large traces (200+ spans) and huge prompts are slow and hard to read.
5. "Why did it cost that much?" Users want per-step cost plus subtree totals.
6. Experiment compare must answer "is this better?": baseline, deltas, order by regressions, full-output diff.
7. Raw JSON everywhere. Users want readable rendering with Pretty / JSON / Raw switches.
8. Keyboard: j/k that actually loads the span, `e` for the next error, ⌘F inside a trace.

## What our audit found

- **Navigation:** nine flat tabs, no grouping; Replays and Compare are orphans; mobile header is broken.
- **Typography:** 7+ arbitrary px sizes; mono and sans mixed in one line; `--faint` fails WCAG AA (2.9:1) yet carries meaning.
- **Dark surfaces:** bg and surface nearly identical, so cards blur.
- **Actions:** primary actions look different on every page; "Why did this fail?" looks like the links next to it; disabled buttons look enabled.
- **Data noise:** eval/CI runs mix with production runs and inflate stats.
- **Empty values:** shown five ways ("–", "—", "None", "(no output)", "$0").
- **Charts:** a 24h range renders one bar at the far right; the duration chart is blank with a single bucket; only start/end ticks; nothing is clickable.
- **Bugs:**
  - Experiment compare: the scores column overflows into the output column.
  - Issues table: columns are misaligned.
  - Review: shows "(no output)" for runs that have output.

## Principles

1. **Answer, then explain.** Every page opens with the one thing you need (is it broken? what changed? what costs most?), and every number links to the rows behind it.
2. **One workflow, visible:** Observe → Triage → Fix → Evaluate. The navigation is that workflow.
3. **Dense but calm.** 13px UI text, 28–32px rows, hairlines instead of nested cards, one accent, color only with meaning and always paired with text or an icon.
4. **Keyboard-first everywhere.** `?` shows the shortcuts on every page; ⌘K reaches anything, including a pasted trace id.
5. **Fast by construction.** Under 150 KB of JS per page, server-rendered, prefetch on hover, virtualized lists, no layout shift, 120 ms motion for disclosure only.
6. **Never remove a view without an opt-out.**

## Information architecture

A left sidebar (collapsible to icons; a drawer on mobile):

- **Home**: what's broken, what changed, the worst offenders (replaces Overview).
- **Observe**
  - Traces
  - Sessions
  - Issues (badge)
- **Improve**
  - Review
  - Replays
  - Prompts
  - Datasets
  - Experiments
- **Bottom of the sidebar**
  - Docs
  - Settings
  - project switcher
  - theme
  - user

**Production vs eval:** a global "Environment" switch (Production / Evals / All). Eval runs (tag `eval`) are hidden from Home, Traces and Sessions by default.

## Design system

- **Type scale:** 11 / 12 / 13 / 15 / 20 / 28. Numbers, ids, tokens and cost use mono with tabular figures; labels are never mono.
- **Spacing and radius:** a 4px grid; radius 6 for controls, 10 for panels.
- **Color:**
  - Neutrals are rebuilt in OKLCH for even steps.
  - Dark surfaces get real separation.
  - `faint` is raised to at least 4.5:1, plus a non-text `subtle` tone for borders and ticks.
  - Status: red = error, amber = warning or recovered error, green = improvement deltas only.
  - Span types keep their own muted hues.
- **Components:**
  - Button (primary, secondary, ghost, danger; a real disabled state)
  - Badge
  - Kbd
  - Stat (value, delta vs previous period, sparkline)
  - DataTable (sortable headers, row hover and arrow, sticky header, column alignment rules)
  - Tabs with counts as pills
  - Panel
  - EmptyState (title, why, the next action)
  - CodeBlock (copy button, horizontal scroll cue)
  - JsonView (Pretty / JSON / Raw)
  - Empty values always shown as "—"

## Charts

Dependency-free canvas or SVG, data downsampled on the server to about one point per pixel.

- Ticks at sensible steps for the range (hours, days).
- A crosshair with a tooltip showing every series at that time.
- Click a bar or point → the traces filtered to that window.
- Drag across the chart → zoom into that time range.
- The previous period shown as a faint ghost line, with a delta in the header.
- Breakdown by agent, model or tool (top 5 + "other", in a fixed color order).
- Error rate as a line, not hidden inside the bar.
- Latency p50/p95 as an area band.
- Cost stacked by model.
- A legend for two or more series, and a table view.
- Palette validated for color-blind readers in light and dark mode.

## Key pages

- **Home**
  - New and regressed issues
  - Four KPIs with deltas (runs, error rate, p95, cost)
  - The interactive charts
  - Top failing agents and tools
  - Most expensive runs
  - "Spend less" tips
- **Traces**
  - Single query bar (`status:error model:… output:"…"`) plus saved views
  - Each row shows: status icon + text, name, an input preview, a count of failed steps inside the run (catches recovered errors), duration, tokens, cost, user, time
  - Sortable columns
- **Trace**
  - A header block with title, status, key facts as labelled stats, copy id, and a primary "Why did this fail?" button
  - Views:
    - **Transcript** (default for agent runs): reasoning above the tool call it caused; tool calls with a one-line argument preview; sub-agents as collapsible cards.
    - **Tree**
    - **Timeline**: a strip synced to the content.
  - The selected view is remembered.
  - Each step shows its own cost plus a ∑ subtree total.
  - The inspector shows Messages / Input / Output / Metadata with Pretty / JSON / Raw.
  - Large payloads are virtualized as plain text.
  - Keys:
    - `j`/`k` to move
    - `←`/`→` to collapse or expand
    - `e` / `⇧e` for the next or previous error
    - `⌘f` to search the trace
    - `g` for the agent graph
- **Issues / Issue**
  - Aligned table with sparklines.
  - The issue page:
    - shows the explanation as a sequence of events with a "likely culprit" linked to the span
    - lists recent runs with input, status and user, not bare hashes
- **Sessions**
  - Chat and List views (toggle, remembered); per-turn latency, cost and scores; newest-first toggle.
- **Experiments**
  - Auto baseline; an aggregate delta row; per-item green/red deltas; order by regressions; pin two runs for a full-output diff.
- **Review**
  - Add-runs controls on top; `?` cheatsheet; shortcuts pause while typing; newest-first toggle.
- **Settings**
  - Section nav (Keys, Model provider, Scoring, Alerts, Privacy, Project); destructive actions as danger buttons.

## Phases (each one PR, checks and e2e green, budget held)

1. **Foundation**:
   - Next upgrade
   - tokens and type scale
   - components
   - sidebar shell + mobile drawer
   - Environment switch
   - `?` shortcuts overlay
2. Home + chart engine.
3. Trace page (Transcript / Tree / Timeline, inspector, keys).
4. Traces list (query bar, failed-step count, previews).
5. Issues + Sessions.
6. Experiments + Review + Datasets + Prompts + Replays.
7. Settings, Login, Docs, Landing; mobile pass; final audit against this brief.
