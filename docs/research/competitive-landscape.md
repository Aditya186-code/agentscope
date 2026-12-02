# Competitive landscape: agent observability and evals (December 2026)

Research date: 2 December 2026. Sources are listed at the end and cited inline as [n].

**How to read this.** Facts with a citation come from the vendor's own page or from press coverage. Pricing changes often, so check the live page before you rely on a number. Anything I could not confirm is marked **unverified**. Third-party pricing sites often disagreed with each other; where they did, I used the vendor's own page.

---

## 1. The market in one page

**2026 was a consolidation year.** Most of the well-known independents were bought:

| Company                  | What happened                                             | When                                 | Source   |
| ------------------------ | --------------------------------------------------------- | ------------------------------------ | -------- |
| Humanloop                | Team joined Anthropic; platform shut down, data deleted   | Aug–Sep 8, 2025                      | [27][28] |
| Weights & Biases (Weave) | Owned by CoreWeave; now sold as part of "CoreWeave Forge" | 2025; Forge from Oct 2026            | [20][21] |
| Langfuse                 | Acquired by ClickHouse; stays MIT, cloud keeps running    | Jan 16, 2026                         | [4][5]   |
| Helicone                 | Joined Mintlify; product in maintenance mode              | Mar 3, 2026                          | [14][15] |
| Traceloop (OpenLLMetry)  | Acquired by ServiceNow; OpenLLMetry stays Apache 2.0      | Mar–May 2026                         | [36][37] |
| Galileo                  | Acquired by Cisco; now "Splunk Agent Observability"       | Closed May 22, 2026                  | [31][32] |
| Arize (Phoenix, AX)      | Acquired by Dynatrace for $915M                           | Announced Aug 13, closed Oct 1, 2026 | [11][12] |

**What this means for a new entrant:**

- The big APM vendors (Datadog, Dynatrace, Splunk/Cisco, ServiceNow, Sentry) now all sell "agent observability" bundled into their platforms. They win on procurement, not on agent-specific workflow.
- Independent, developer-first products that are still independent: **LangSmith, Braintrust, Laminar, Opik (Comet), Pydantic Logfire, HoneyHive, AgentOps, Maxim, PostHog (LLM analytics), Raindrop**.
- Money is flowing into **"silent failure" detection** for agents in production: Raindrop (CRV-led Series A, $50M total, Sep 2026) [40], plus several 2026 seed and pre-seed rounds: Laminar $3M [23], ChatSee $6.5M, Lemma $2.3M, Voker $2.2M, Canyon Code $5M, FriskAI $3.6M, Respan (formerly Keywords AI) $5M [41]. The round sizes come from press and aggregator coverage.

**Features that became standard in 2026** at the top products:

1. **Automatic clustering of production traces** into topics or failure patterns: LangSmith Insights [8], Braintrust Topics/Patterns [10], PostHog clusters [43], Laminar Signals [24].
2. **An AI assistant over your traces**: LangSmith Chat (formerly Polly) [9], Braintrust Loop [10], Langfuse Halo [6], Sentry Seer Agent [44], W&B ARIA [21].
3. **Rerunning from a step of a recorded run**: Laminar debugger [24][25], Kitaru by ZenML [42], HoneyHive session replay into the playground [29], AgentOps "time travel" (unverified detail) [33].
4. **OpenTelemetry ingest**: nearly everyone accepts OTLP. The OTel GenAI conventions are still marked "Development", not stable [38].

---

## 2. Comparison table

Legend: Y = yes, P = partial or limited, N = no, ? = not found. A **(u)** means the cell is from general product knowledge and was not re-verified for this report.

| Product                   | License / self-host                                                   | Tracing                                 | OTel ingest              | Datasets + offline evals   | Online evals                     | Rerun / replay from step                                  | Prompt mgmt              | Auto clustering / AI assistant                         | Entry paid price                                                  |
| ------------------------- | --------------------------------------------------------------------- | --------------------------------------- | ------------------------ | -------------------------- | -------------------------------- | --------------------------------------------------------- | ------------------------ | ------------------------------------------------------ | ----------------------------------------------------------------- |
| **Langfuse**              | MIT core, free self-host; EE license for SCIM, audit logs etc. [2][3] | Y, sessions, agent graphs [6]           | Y (u)                    | Y                          | Y (LLM judge + code evals) [6]   | P (playground from trace) (u)                             | Y                        | Halo assistant, Pulse outliers [6]                     | $29/mo Core, unit-based [1]                                       |
| **LangSmith**             | Closed; self-host Enterprise only [7]                                 | Y                                       | Y, `/otel` endpoint [45] | Y                          | Y                                | P (playground from trace; format gaps) [46]               | Y (Prompt Hub) (u)       | Insights clustering, Chat (Polly) [8][9]               | $39/seat/mo Plus [7]                                              |
| **Braintrust**            | Closed; on-prem/hosted on Enterprise [16]                             | Y (Brainstore DB)                       | Y (u)                    | Y, strongest eval UX       | Y                                | P (playground from trace)                                 | Y (u)                    | Topics, Patterns, Loop agent [10]                      | $249/mo Pro [16]                                                  |
| **Arize Phoenix / AX**    | Phoenix: Elastic License 2.0, free self-host [13]                     | Y (OpenInference)                       | Y                        | Y                          | Y                                | P (playground)                                            | Y                        | AX: assistant (u)                                      | AX Pro $50/mo (third-party) [17]                                  |
| **Helicone**              | Open source (u); maintenance mode [15]                                | Proxy only                              | P                        | P                          | P                                | N                                                         | Y (u)                    | N                                                      | $79/mo Pro (third-party) [18]                                     |
| **W&B Weave**             | Closed SaaS (Weave SDK open) (u)                                      | Y                                       | Y [21]                   | Y                          | Y (monitors)                     | P                                                         | P                        | ARIA agent [21]                                        | $60/mo Pro (third-party) [20]                                     |
| **HoneyHive**             | Closed; self-host on Enterprise (unverified) [22]                     | Y, OTel-based                           | Y                        | Y                          | Y, 25+ evaluators (third-party)  | P: replay session in playground [29]                      | Y (u)                    | ?                                                      | Free, then Enterprise (contact sales) [22]                        |
| **Laminar**               | Apache 2.0, free self-host [23]                                       | Y, browser session recording            | Y (u)                    | Y                          | Y (Signals)                      | **Y: checkpoint rerun, cached LLM calls** [24][25]        | N (u)                    | Signals (natural-language detectors + clustering) [24] | $30/mo Pro, 3 GB [26]                                             |
| **AgentOps**              | MIT SDK; app open source (third-party) [34]                           | Y, session replay                       | ?                        | P                          | ?                                | P "time travel" (unverified depth) [33]                   | N (u)                    | ?                                                      | about $40/mo (unverified) [33]                                    |
| **Pydantic Logfire**      | SDK MIT; backend closed; self-host Enterprise [19]                    | Y, full-stack OTel                      | Y (OTel-native)          | Y (pydantic-evals)         | P                                | N                                                         | Y + playground [39]      | NL-to-SQL [39]                                         | $49/mo Team [19]                                                  |
| **Datadog**               | Closed                                                                | Y, agent execution graph [47]           | Y (semconv 1.37+) [38]   | Y (Experiments) [47]       | Y                                | N                                                         | P (prompt tracking) [47] | Bits AI (u)                                            | Free 40k LLM spans; Pro about $160/mo for 100k (third-party) [48] |
| **Galileo → Splunk**      | Closed                                                                | Y                                       | Y (u)                    | Y                          | Y, Luna-2 small eval models [31] | N                                                         | P                        | Insights engine (u)                                    | Now Splunk pricing (unverified) [31]                              |
| **Humanloop**             | Shut down Sep 8, 2025 [27]                                            | –                                       | –                        | –                          | –                                | –                                                         | –                        | –                                                      | –                                                                 |
| **Opik (Comet)**          | Apache 2.0, full backend self-hostable [30]                           | Y, threads (u)                          | Y [30]                   | Y                          | Y (LLM-judge rules)              | N                                                         | Y                        | Agent Optimizer (prompt/agent tuning) [30]             | $19/mo Pro Cloud (third-party) [30]                               |
| **Raindrop**              | Closed                                                                | Y (production trajectories)             | ?                        | Simulations (preview) [40] | Y: silent-failure detection      | N                                                         | N                        | Y: issue detection [40]                                | Event-based, no public price                                      |
| **Kitaru (ZenML)**        | Open source (u)                                                       | Reads LangSmith/Braintrust traces       | –                        | Y: frozen cohorts in CI    | N                                | **Y: re-runs agent code with recorded tool answers** [42] | N                        | N                                                      | ?                                                                 |
| **Sentry**                | FSL source-available (u)                                              | Agent + MCP monitoring on Business [44] | Y (u)                    | N                          | N                                | N                                                         | N                        | Seer Agent (credits from Dec 8, 2026) [44]             | Business tier                                                     |
| **PostHog LLM analytics** | MIT core (u)                                                          | Y                                       | Y (u)                    | P                          | P                                | N                                                         | P                        | Daily trace clustering, AI analysis [43]               | 100k events free, then $0.00035/event [43]                        |

---

## 3. Competitor profiles

### Langfuse (ClickHouse)

- **Positioning:** the default open-source LLM engineering platform. It is now owned by ClickHouse, so it runs on the same storage engine AgentScope uses.
- **Features:** tracing with sessions and agent graphs, prompt management, datasets, experiments, LLM-as-judge and code evaluators (GA May 2026), annotation queues, alerts to Slack/PagerDuty/webhooks/GitHub Actions, Pulse outlier detection, the Halo NL assistant, Skill Management (beta), and an AI Gateway (public beta, Nov 2026) that groups coding-agent sessions [6][49]. All product features have been MIT since June 2025 [2].
- **v4 (Aug 2026):** a single denormalized observations table. Large table loads drop "from seconds to milliseconds", dashboards are "at least 10x faster", and the site banner claims "up to 165x faster" (the source of that number is not documented) [6]. The trace viewer is built for 200K-observation traces with virtualization [50].
- **Pricing:** Hobby free (50k units, 30-day access); Core $29 (100k units, then $8 per 100k, graduated); Pro $199 (3-year retention, SOC2/HIPAA); Teams add-on +$300 (SSO, RBAC); Enterprise $2,499 [1].
- **Strengths:** free MIT self-host, broad framework coverage, ships fast, now backed by a large company.
- **Weaknesses and complaints:** self-hosting needs Postgres, ClickHouse (min 2 CPU / 8 GiB), Redis and S3 [51]; SSO costs $300/mo on cloud; multi-agent traces with identical generation names are hard to target [52]; weak native alerting until v4; engineer-focused, not built for PMs [53]. One blog claims no MCP support (unverified and probably out of date) [54].
- **Threat level to AgentScope: highest.** It is free, MIT, on the same stack, and already has sessions, alerts, an assistant and agent graphs.

### LangSmith (LangChain)

- **Positioning:** an agent engineering platform tied to LangChain and LangGraph, with deployment (Agent Server, Fleet) bundled in.
- **Features:** tracing, OTLP ingest at `/otel` [45], datasets, offline and online evals, annotation queues, multi-turn evals, Insights Agent (clusters traces into categories; Plus and Enterprise; GA Oct 2025) [8], LangSmith Chat (formerly Polly), GA Mar 2026, opens with Cmd+I [9], and Prompt Hub/playground.
- **Pricing:** Developer free (1 seat, 5k traces); Plus $39/seat/mo (10k traces); Enterprise custom with self-host/hybrid. Base retention is 14 days, extended 180 days [7]. Overage rates are not shown on the page; third-party figures conflict [55].
- **Strengths:** deep LangGraph integration, a mature eval workflow, an AI assistant and clustering already shipped.
- **Weaknesses and complaints:** per-seat pricing "adds up quickly"; strongly coupled to LangChain; the UI slows on large datasets; the playground can't faithfully open traces from some SDK formats (for example the OpenAI Agents SDK) [46][53][56]; US-only data below Enterprise [54].

### Braintrust

- **Positioning:** evals-first platform for teams that take evaluation seriously; strong with AI-native companies.
- **Features:** experiments and compare view, playgrounds, Brainstore (its own trace database), Topics (automatic clustering, every plan), Patterns (recurring issues with evidence and next step), the Loop agent, human review, and a GitHub Action that posts eval results on PRs [10][57].
- **Pricing:** Starter $0 (1 GB, 10k scores, 14-day retention); Pro $249/mo (5 GB, 50k scores, 30 days); unlimited users on all tiers; Enterprise custom with on-prem [16].
- **Strengths:** best-in-class eval and CI workflow, no seat fees.
- **Weaknesses and complaints:** a steep $249 jump [52]; an earlier "early-stage, sparse docs" reputation [56]; **May 2026 breach of an AWS account: all customers told to rotate org-level AI provider keys stored in Braintrust** [58][59]. This matters because AgentScope also stores provider keys for replay.

### Arize Phoenix / Arize AX (Dynatrace)

- **Positioning:** ML-observability heritage. Phoenix is the free, source-available tool; AX is the enterprise SaaS. Dynatrace now owns both and says it will keep supporting them [11][12].
- **Features:** OpenInference conventions (LLM, Tool, Agent, Retriever span kinds), trajectory and session evals, online evals, a prompt playground with saved views, tracing for Claude Agent SDK and Claude Managed Agents (Oct 2026) [60].
- **Pricing:** Phoenix free to self-host under Elastic License 2.0 [13]. AX Free (25k spans, 15 days); AX Pro $50/mo for 50k spans (third-party) [17]; Enterprise custom.
- **Weaknesses:** the UI and concepts feel built for data scientists; setup is harder; a large price jump to enterprise [52][54].

### Helicone (Mintlify)

- **Positioning:** proxy/gateway-based LLM logging. It processed 14.2T tokens for 16k+ orgs before the acquisition (third-party) [14].
- **Status:** joined Mintlify on Mar 3, 2026, and is in maintenance mode [14][15]. Plans were Hobby free, Pro $79, Team $799 (third-party) [18].
- **Weakness:** it is a proxy, so it has no span-level agent visibility [54]. **Its users need a new home.**

### W&B Weave (CoreWeave)

- **Positioning:** LLM tracing and evals inside the W&B / CoreWeave Forge bundle.
- **Features:** tracing, evals, monitors, an OTLP endpoint, "Agent Lens", ARIA agent billed per token [20][21].
- **Pricing:** Free / Pro $60/mo / Enterprise (third-party); the free tier is about 1 GB/mo of ingestion [20].
- **Weakness:** built for ML teams; product teams struggle with it [56].

### HoneyHive

- **Positioning:** enterprise agent observability and evals; OTel-based; $7.4M seed led by Insight Partners (Apr 2025) [61].
- **Features:** step-by-step session replay, replay of chat sessions in the playground, online evaluation (third-party: 25+ evaluators), datasets [29].
- **Pricing:** free Developer tier, then Enterprise by quote [22]. Opaque pricing is a common complaint [52].

### Laminar

- **Positioning:** open-source (Apache 2.0, written in Rust) observability for long-running agents. Used by Browser Use and OpenHands; $3M seed in Mar 2026 [23].
- **Features:** a readable "feed" trace view; browser session recordings synced to traces; **a debugger that reruns from a checkpoint**: earlier LLM responses are served from the recording and "only your change and what follows it run live" [24][25]; Signals (describe a failure pattern in plain English, it finds and clusters matches across traces); a SQL editor over traces; evals on production datasets [24].
- **Pricing:** Free (1 GB, 7 days, 1 seat); Pro $30 (3 GB, $2/GB, 3 months); Scale $250 (100 GB, $1/GB, 1 year, $50 Signals credit) [26].
- **Takeaway: Laminar is the closest competitor to AgentScope's replay plan.** The difference is that its rerun runs your own code in your environment (env var plus CLI). AgentScope's plan re-runs the LLM call server-side from the browser, with no code running.

### AgentOps

- **Positioning:** early agent-observability brand with "session replay" and "time travel debugging".
- **Status:** the MIT Python SDK was updated June 2026; the TS SDK lags behind Python [34][52]. The public pricing page was missing in mid and late 2026 [33]. Third-party figures: about 5k events free, Pro from about $40/mo (unverified).
- **Takeaway:** the brand is strong but momentum looks weak. Not a primary threat.

### Pydantic Logfire

- **Positioning:** full-stack OTel observability with first-class AI support, closely tied to Pydantic AI.
- **Features:** OTel-native tracing of app plus LLM; pydantic-evals (code-first evals, datasets from production traces); prompt management with versioning and a playground; AI gateway; natural-language-to-SQL [39].
- **Pricing (from Jan 2026):** free 10M records/mo; Team $49 (5 seats, $2 per 1M extra records); Growth $249; self-host only on Enterprise [19].
- **Strengths:** a very generous free tier and one tool for app and agent traces. **Weakness:** Python-centric.

### Datadog LLM / Agent Observability

- **Features:** agent execution graph (GA), Experiments, Prompt Tracking, MCP client monitoring, OTel GenAI semconv 1.37+ ingest [38][47][62].
- **Pricing:** billed only on LLM spans; free up to 40k LLM spans/mo; Pro about $160/mo annual for 100k (third-party tracker) [48].
- **Weaknesses:** costly at scale, with a complaint about an automatic premium when LLM spans appear [52]; generic APM-style UI.

### Galileo (now Splunk Agent Observability)

- **Positioning:** evaluation and guardrails using small evaluation models (Luna-2, often under 200 ms) instead of per-call LLM-judge fees [31].
- **Status:** Cisco closed the acquisition May 22, 2026; being folded into Splunk Observability [31][32]. galileo.ai pricing reportedly redirects to Splunk (unverified).
- **Takeaway:** cheap, fast evaluators are a real idea worth copying (see roadmap).

### Humanloop

- Shut down on Sep 8, 2025, after the team joined Anthropic. Billing stopped Jul 30, 2025, and all data was deleted [27][28]. It is a cautionary tale customers remember: **"what happens to my data if you get acquired?"** is now a real buying question.

### Opik (Comet)

- **Positioning:** Apache 2.0 open-source observability, evals and optimization; the whole backend is self-hostable [30].
- **Features:** tracing, online evaluation rules with LLM judges, guardrails, Agent Optimizer SDK (automatic prompt and agent tuning), OTel ingest for any language [30].
- **Pricing:** free OSS; Pro Cloud $19/mo (third-party) [30].

### Notable newer companies

| Company                                          | Focus                                                                                                                                                          | Notes                                                                             |
| ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Raindrop**                                     | Production monitoring for silent failures: hallucination, tool misuse, regressions after model upgrades; "Simulations" test changes against production traffic | CRV-led Series A, $50M total, Sep 2026; customers Vercel, Framer, Clay [40]       |
| **Kitaru (ZenML)**                               | Replays agent code over recorded production sessions; tool calls answered from the recording by name and args; immutable cohorts run in CI                     | Reads LangSmith and Braintrust traces; complements, not replaces [42]             |
| **Voker**                                        | Agent analytics for product teams (intents, corrections, resolutions)                                                                                          | YC; free 2k events, from $80/mo; positions next to Langfuse [53]                  |
| **Maxim AI**                                     | Simulation, evals, observability, Bifrost gateway                                                                                                              | Per-seat: $29 / $49 per seat (third-party) [63]                                   |
| **Lemma, ChatSee, FriskAI, Canyon Code, Respan** | Silent-failure detection, "failure memory", agent audit trails                                                                                                 | 2026 pre-seed and seed rounds [41]                                                |
| **Sentry**                                       | Agent monitoring and MCP monitoring on the Business tier; Seer AI debugging agent                                                                              | **It owns the "Sentry for X" mental model and now monitors agents directly** [44] |
| **PostHog**                                      | LLM analytics with daily clustering (UMAP + HDBSCAN) and AI trace analysis; usage-priced, no seats                                                             | [43]                                                                              |
| **MLflow 3**                                     | Open-source GenAI tracing, LLM judges, Databricks-managed                                                                                                      | [64]                                                                              |

---

## 4. What users complain about (across products)

From HN threads, practitioner write-ups and vendor-neutral reviews. Many listicles are vendor-written, so I gave more weight to HN comments.

1. **Pricing that punishes growth:** per-seat fees (LangSmith, Maxim), platform cliffs (Braintrust $249), Datadog's LLM premium, opaque "contact sales" (HoneyHive, Arize enterprise) [52][53][54][56].
2. **"Tells me _that_ it failed, not _why_":** "Every tool tells you a failure happened. None of them tell you why." [52] One HN commenter wanted to know whether a deviation came from model drift, context window or tool failure, and could only tell in hindsight [65].
3. **Silent failures and loops go unnoticed:** agents loop and burn credits while dashboards show healthy spans and no errors [66][67]. Tools record a tool span but never check that the action really happened [52].
4. **Multi-agent and cross-framework traces break:** you see that Agent A called Agent B but not why; identical span names make agents hard to tell apart [52].
5. **Framework lock-in:** LangSmith is "strongly coupled with LangChain"; playgrounds can't faithfully re-open traces from other SDKs [46][56].
6. **Evals feel secondary and hard to set up:** people want real-time evals, custom evals without "PhD-level setup", human-in-the-loop, and something "our product team can actually use" [56].
7. **Self-hosting is heavy:** Langfuse needs four services; the UI slows under ingest load if ClickHouse is undersized [51].
8. **Cost tracking without cost advice:** "Every tool tracks what you spent. No tool tells you how to spend less." [52]
9. **Trust and vendor risk:** the Braintrust key breach [58] and the Humanloop shutdown [27] make data custody and exit paths part of the buying decision.

---

## 5. Sources

1. Langfuse pricing — https://langfuse.com/pricing
2. Langfuse self-host pricing — https://langfuse.com/pricing-self-host
3. Langfuse open source / EE modules — https://langfuse.com/open-source
4. ClickHouse acquires Langfuse — https://clickhouse.com/blog/clickhouse-acquires-langfuse-open-source-llm-observability
5. Langfuse joins ClickHouse — https://langfuse.com/blog/announcing-acquisition ; SiliconANGLE coverage https://siliconangle.com/?p=728064
6. Langfuse v4 changelog — https://langfuse.com/changelog/2026-08-17-langfuse-v4 ; v4 docs https://langfuse.com/docs/v4
7. LangSmith pricing — https://www.langchain.com/pricing
8. LangSmith Insights — https://docs.langchain.com/langsmith/insights ; https://blog.langchain.com/insights-agent-multiturn-evals-langsmith
9. LangSmith Chat / Polly GA — https://www.langchain.com/blog/polly-langsmith-ga ; https://docs.langchain.com/langsmith/polly
10. Braintrust Topics / Patterns / Loop — https://braintrust.dev/docs/observe/topics ; https://www.braintrust.dev/blog/patterns-topics-loop-faq
11. Dynatrace completes Arize acquisition — https://dynatrace.com/news/blog/dynatrace-completes-acquisition-of-arize
12. Dynatrace to acquire Arize ($915M) — https://www.dynatrace.com/news/press-release/dynatrace-to-acquire-arize/ ; https://www.itpro.com/business/acquisition/dynatrace-acquires-observability-firm-arize-in-usd915m-deal
13. Phoenix license — https://www.arize.com/docs/phoenix/self-hosting/license.md
14. Mintlify acquires Helicone — https://www.mintlify.com/blog/mintlify-acquires-helicone
15. Helicone maintenance mode / migration — https://dev.to/spanlens/helicone-was-acquired-by-mintlify-here-is-a-migration-checklist-if-you-are-moving-off-41m3
16. Braintrust pricing — https://www.braintrust.dev/pricing
17. Arize pricing — https://www.arize.com/pricing/ ; third-party summary https://markaicode.com/pricing/arize-phoenix-pricing
18. Helicone pricing (third-party) — https://inference.net/content/helicone-pricing-alternatives/
19. Logfire pricing change — https://pydantic.dev/articles/logfire-pricing-change ; https://pydantic.dev/pricing
20. W&B Weave pricing (third-party) — https://markaicode.com/pricing/wandb-weave-pricing/ ; https://www.deepinspect.ai/blog/weights-and-biases-weave-pricing
21. CoreWeave Forge pricing — https://coreweave.com/forge-pricing
22. HoneyHive pricing — https://www.honeyhive.ai/pricing
23. Laminar seed — https://tech.eu/2026/03/17/agent-debugging-startup-laminar-raises-3m-seed-to-tackle-the-observability-gap-in-ai-agents/ ; repo https://github.com/lmnr-ai/lmnr
24. Laminar launch post — https://laminar.sh/blog/2026-03-16-laminar-launch
25. Laminar debugger docs — https://laminar.sh/docs/debugger/introduction ; https://laminar.sh/docs/guides/browser-use-debugger
26. Laminar pricing — https://laminar.sh/pricing
27. Humanloop changelog (sunset) — https://humanloop.com/docs/changelog
28. TechCrunch on Humanloop team joining Anthropic — https://techcrunch.com/2025/08/13/anthropic-nabs-humanloop-team-as-competition-for-enterprise-ai-talent-heats-up
29. HoneyHive homepage — https://www.honeyhive.ai/
30. Opik repo and pricing — https://github.com/comet-ml/opik ; https://www.comet.com/site/pricing
31. Cisco / Splunk Galileo — https://www.splunk.com/en_us/about-splunk/acquisitions/galileo.html ; Luna-2 https://galileo.ai/blog/introducing-luna-2-purpose-built-models-for-reliable-ai-evaluations-guardrailing
32. Cisco blog, intent to acquire Galileo — https://blogs.cisco.com/news/cisco-announces-the-intent-to-acquire-galileo
33. AgentOps (third-party) — https://inference.net/content/agentops-alternatives/ ; https://www.activepieces.com/blog/agentops-pricing-plans-tiers-and-costs-2026-guide
34. AgentOps GitHub — https://github.com/AgentOps-AI
35. Traceloop joins ServiceNow — https://www.traceloop.com/blog/traceloop-is-joining-servicenow
36. Consolidation overview — https://www.developersdigest.tech/blog/llm-observability-acquisitions-2026
37. OTel GenAI agent spans spec — https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/ ; status write-up https://dev.to/azena-ai/opentelemetrys-genai-semantic-conventions-are-not-stable-yet-heres-what-actually-shipped-in-2026-3mke
38. Logfire AI observability / evals — https://pydantic.dev/logfire/ai-observability ; https://pydantic.dev/logfire/evals
39. Raindrop Series A — https://thenextweb.com/news/raindrop-series-a-50m-crv-agent-failures-simulations ; https://lsvp.com/stories/production-monitoring-for-an-increasingly-agentic-world-announcing-raindrops-series-a/
40. 2026 seed/pre-seed rounds — https://www.siliconangle.com/2026/06/12/chatsee-raises-6-5m-build-failure-memory-enterprise-ai-agents/ ; https://www.unite.ai/lemma-raises-2-3m-pre-seed-to-tackle-silent-ai-agent-failures-in-production/ ; https://siliconangle.com/2026/08/11/friskai-launches-3-6m-show-enterprises-ai-agents/
41. Kitaru — https://www.zenml.io/blog/introducing-the-new-kitaru ; https://docs.zenml.io/kitaru/guides/regression-suite
42. PostHog LLM analytics clustering and pricing — https://posthog.com/blog/llm-analytics-clustering-how-it-works ; https://posthog.com/llm-analytics/pricing
43. Sentry Seer Agent / pricing — https://sentry.io/about/press-releases/sentry-launches-seer-agent/ ; https://sentry.io/pricing ; MCP https://sentry.io/resources/mcp-observability/
44. LangSmith OpenTelemetry — https://docs.langchain.com/langsmith/trace-with-opentelemetry
45. LangSmith playground format gap — https://forum.langchain.com/t/prompt-playground-does-not-support-the-responses-api/730 ; https://www.zenml.io/blog/langsmith-vs-braintrust
46. Datadog Agent Observability — https://www.datadoghq.com/products/ai/agent-observability/ ; prompt tracking https://www.datadoghq.com/blog/llm-prompt-tracking/ ; experiments https://www.datadoghq.com/blog/llm-experiments.md
47. Datadog pricing tracker (third-party) — https://pricingsaas.com/companies/datadog.llm-observability/diffs/2026W21
48. Langfuse AI Gateway beta — https://langfuse.com/changelog/2026-11-04-ai-gateway-public-beta.md
49. Langfuse trace viewer for 200K observations — https://langfuse-docs-5nqam74c0-langfuse.vercel.app/blog/2025-01-rendering-long-running-traces
50. Langfuse self-host scaling — https://langfuse.com/self-hosting/configuration/scaling
51. "What's actually missing" review — https://dev.to/utibe_okodi_339fb47a13ef5/i-evaluated-every-ai-agent-observability-tool-on-the-market-heres-whats-actually-missing-54c
52. Launch HN: Voker — https://news.ycombinator.com/item?id=48109962 ; HN observability opinions https://news.ycombinator.com/item?id=42441258
53. "What each gets wrong" review — https://dev.to/soufian_azzaoui_85ea1c030/i-tried-langsmith-langfuse-helicone-and-phoenix-heres-what-each-gets-wrong-2cjk
54. LangSmith overage (third-party, conflicting) — https://inference.net/content/langsmith-pricing/ ; https://www.zenml.io/blog/langsmith-pricing
55. Ask HN: AI evals tools feel half-baked — https://news.ycombinator.com/item?id=44194187
56. Braintrust CI — https://www.braintrust.dev/docs/evaluate/run-in-ci
57. TechCrunch, Braintrust breach — https://techcrunch.com/2026/05/06/ai-evaluation-startup-braintrust-confirms-breach-tells-every-customer-to-rotate-sensitive-keys/
58. SecurityWeek, Braintrust key rotation — https://www.securityweek.com/ai-firm-braintrust-prompts-api-key-rotation-after-data-breach/
59. Phoenix release notes — https://arize.com/docs/phoenix/release-notes ; Oct 2026 https://arize.com/docs/phoenix/release-notes/10-2026/10-16-2026-claude-managed-agents-tracing-and-gemini-4-argon
60. HoneyHive funding — https://www.honeyhive.ai/blog/honeyhive-raises-7-4m
61. Datadog MCP client monitoring — https://www.datadoghq.com/blog/mcp-client-monitoring/
62. Maxim pricing — https://getmaxim.ai/evals/pricing
63. MLflow 3 GenAI — https://docs.databricks.com/aws/en/mlflow3/genai/
64. Ask HN: monitoring AI agents in production — https://news.ycombinator.com/item?id=47301395
65. Loop detection write-up — https://dev.to/ceaksan/an-ai-agent-got-stuck-in-a-loop-the-monitoring-tools-saw-nothing-1ai
66. JetBrains on agent loops — https://www.jetbrains.com/pages/ai-agents/architecture/ai-agent-loops/
