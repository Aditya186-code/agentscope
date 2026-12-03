# Ingest API

The ingest service (`apps/ingest`) listens on `http://localhost:4000` locally (`INGEST_PORT`). The SDK is the normal client; this page is for writing other clients or debugging. Schemas live in `packages/schema/src/span.ts`; the handler in `apps/ingest/src/app.ts`.

## `POST /v1/ingest`

### Headers

| Header          | Value                                                                                |
| --------------- | ------------------------------------------------------------------------------------ |
| `Authorization` | `Bearer as_live_<43 chars>`: a project API key from Settings or `pnpm db:create-key` |
| `Content-Type`  | `application/json`                                                                   |

A key belongs to exactly one project; every event in the request is stored in that project.

### Body

```json
{
  "batch": [
    {
      "type": "span-start",
      "span": {
        "id": "6f1c0c1e-0d7a-4b1e-9a51-2f0c2b8f4a10",
        "traceId": "0b7e3c52-6c1d-4f43-8d55-1f8a6a2f9e77",
        "parentId": null,
        "name": "support-agent",
        "type": "agent",
        "startTime": "2026-12-02T10:00:00.000Z",
        "input": { "question": "Where is order 4471?" },
        "userId": "u_42",
        "sessionId": "session-u_42",
        "tags": ["mock"],
        "attributes": { "release": "1.4.0" }
      }
    },
    {
      "type": "span-start",
      "span": {
        "id": "a2d9...",
        "traceId": "0b7e3c52-6c1d-4f43-8d55-1f8a6a2f9e77",
        "parentId": "6f1c0c1e-0d7a-4b1e-9a51-2f0c2b8f4a10",
        "name": "anthropic.messages.create",
        "type": "llm",
        "provider": "anthropic",
        "model": "claude-opus-5-5",
        "startTime": "2026-12-02T10:00:00.050Z",
        "input": { "messages": [{ "role": "user", "content": "Where is order 4471?" }] }
      }
    },
    {
      "type": "span-end",
      "span": {
        "id": "a2d9...",
        "traceId": "0b7e3c52-6c1d-4f43-8d55-1f8a6a2f9e77",
        "endTime": "2026-12-02T10:00:01.900Z",
        "status": "ok",
        "model": "claude-opus-5-5",
        "output": {
          "content": [{ "type": "text", "text": "Let me look that up." }],
          "stop_reason": "tool_use"
        },
        "usage": {
          "promptTokens": 2000,
          "completionTokens": 300,
          "cacheReadTokens": 10000,
          "cacheWriteTokens": 0
        }
      }
    }
  ]
}
```

A span is normally sent as two events with the same `id`: `span-start` when it begins and `span-end` when it finishes. They can arrive in the same batch or different batches, in either order.

### `span-start` fields

| Field        | Type                                          | Required | Rules                                                       |
| ------------ | --------------------------------------------- | -------- | ----------------------------------------------------------- |
| `id`         | string                                        | yes      | 1–128 chars, unique per project (generate it client-side)   |
| `traceId`    | string                                        | yes      | 1–128 chars; all spans of one run share it                  |
| `parentId`   | string or `null`                              | no       | 1–128 chars; `null` (default) marks the root span           |
| `name`       | string                                        | yes      | 1–256 chars                                                 |
| `type`       | `agent`, `llm`, `tool`, `retrieval`, `custom` | no       | default `custom`                                            |
| `startTime`  | string                                        | yes      | ISO 8601 date-time; a UTC offset (e.g. `+02:00`) is allowed |
| `input`      | any JSON                                      | no       | truncated by the worker above 256 K chars (see below)       |
| `model`      | string                                        | no       | ≤ 128 chars                                                 |
| `provider`   | string                                        | no       | ≤ 64 chars                                                  |
| `sessionId`  | string                                        | no       | ≤ 256 chars                                                 |
| `userId`     | string                                        | no       | ≤ 256 chars                                                 |
| `tags`       | string[]                                      | no       | ≤ 50 tags, each ≤ 64 chars; default `[]`                    |
| `attributes` | object of string → string                     | no       | default `{}`                                                |

### `span-end` fields

| Field          | Type            | Required | Rules                                                                                                   |
| -------------- | --------------- | -------- | ------------------------------------------------------------------------------------------------------- |
| `id`           | string          | yes      | same id as the start event                                                                              |
| `traceId`      | string          | yes      | 1–128 chars                                                                                             |
| `endTime`      | string          | yes      | ISO 8601 date-time                                                                                      |
| `output`       | any JSON        | no       | truncated above 256 K chars                                                                             |
| `status`       | `ok` or `error` | no       | default `ok`                                                                                            |
| `errorMessage` | string          | no       | ≤ 4,096 chars                                                                                           |
| `model`        | string          | no       | ≤ 128 chars                                                                                             |
| `usage`        | object          | no       | `promptTokens`, `completionTokens`, `cacheReadTokens`, `cacheWriteTokens`: integers ≥ 0, each default 0 |

`promptTokens` is uncached input tokens; cache reads and writes are separate and priced separately. Cost (`cost_usd`) is computed by the worker when a span's model and usage arrive in the **same batch** and the model is in the price table (`packages/pricing`); otherwise cost is left empty. The SDK always puts `model` on the end event of LLM spans, so this holds for SDK users.

### Limits

| Limit                   | Value                              | What happens                                                                                            |
| ----------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Request body            | 5 MB (5,242,880 bytes)             | `413`                                                                                                   |
| Events per batch        | 1–500                              | `400`                                                                                                   |
| `input` / `output` size | 256 K characters of JSON (262,144) | Accepted, then stored as `{ "_truncated": true, "originalChars": n, "preview": "<first 4,096 chars>" }` |

### Responses

Checks run in this order: body size, then API key, then validation, then enqueue.

| Status | Body                                            | Meaning / what a client should do                                                                                                    |
| ------ | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `202`  | `{ "accepted": <number of events> }`            | Validated and queued. Spans appear in the dashboard once the worker has written them (normally well under a second).                 |
| `400`  | `{ "error": "invalid_batch", "issues": [...] }` | Body isn't valid JSON or doesn't match the schema. `issues` has up to 20 Zod issues (`path`, `message`, ...). Don't retry unchanged. |
| `401`  | `{ "error": "unauthorized" }`                   | Missing, malformed, unknown or revoked key. Don't retry.                                                                             |
| `413`  | `{ "error": "payload_too_large" }`              | Body over 5 MB. Split the batch.                                                                                                     |
| `503`  | `{ "error": "unavailable", "retry": true }`     | The queue (Redis) is unreachable. Retry later.                                                                                       |
| `500`  | `{ "error": "internal_error" }`                 | Unexpected server error.                                                                                                             |

A `202` means the batch is in the queue, not yet in the database. The worker retries a failed write up to 8 times with exponential backoff.

### Idempotency

Rows are keyed by `(project, span id)`. Writes are upserts that keep existing values unless the new event provides one, so:

- Sending the same batch twice doesn't create duplicates. Clients can safely retry after a timeout or `503`.
- Start and end events merge into one row regardless of order or batch.
- A later event can fill in fields (for example `model` or `usage`) that an earlier one left out. It can't clear a field back to empty.

### Revocation

Revoking a key in the dashboard takes effect immediately: the dashboard publishes the key id on Redis and ingest drops its cached copy. If that message is missed, the key stops working within 60 s (the cache lifetime).

### Example

```bash
export AGENTSCOPE_API_KEY=as_live_...   # your key
curl -s -X POST localhost:4000/v1/ingest \
  -H 'content-type: application/json' \
  -H "authorization: Bearer $AGENTSCOPE_API_KEY" \
  -d '{"batch":[{"type":"span-start","span":{"id":"s1","traceId":"t1","name":"agent","type":"agent","startTime":"2026-12-02T10:00:00Z"}}]}'
# {"accepted":1}
```

## `POST /v1/feedback`

End-user feedback on a run, usually sent from the browser. It needs a **feedback** key (or an ingest key). CORS is open to any origin, and no cookies are used.

```json
{ "traceId": "…", "score": "down", "comment": "Wrong order", "userId": "cust-1" }
```

| field     | type                             | notes                                                    |
| --------- | -------------------------------- | -------------------------------------------------------- |
| `traceId` | string, 1–128                    | the run being rated                                      |
| `score`   | `"up"` \| `"down"` \| number 0–1 | up = 1, down = 0                                         |
| `comment` | string ≤ 2000, optional          |                                                          |
| `userId`  | string ≤ 256, optional           | one rating per trace and user; sending again replaces it |

`202 {"accepted":1}`, `400 invalid_feedback`, `401`, `413` (over 16 KB), `503`. The worker stores it; the trace doesn't have to exist yet. The SDK helper is `sendFeedback` from `@agentscope/sdk/feedback`.

## `GET /health`

No authentication. Checks Postgres (`select 1`) and Redis (`PING`).

| Status | Body                                                                                             |
| ------ | ------------------------------------------------------------------------------------------------ |
| `200`  | `{ "status": "ok", "services": { "postgres": "up", "redis": "up" } }`                            |
| `503`  | `{ "status": "degraded", "services": { "postgres": "up", "redis": "down" } }` (any service down) |

## `POST /v1/traces` (OpenTelemetry)

OTLP/HTTP traces, so any OpenTelemetry-instrumented app can send to AgentScope without our SDK. Accepts `application/x-protobuf` or `application/json`, optionally `Content-Encoding: gzip`, same `Authorization` header and 5 MB limit.

```bash
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=http://localhost:4000/v1/traces
OTEL_EXPORTER_OTLP_TRACES_HEADERS="Authorization=Bearer as_live_..."
```

Mapping (OTel GenAI semantic conventions; several generations of attribute names are accepted because the spec is still changing):

| OTel                                                                                                     | AgentScope                               |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `gen_ai.operation.name` = chat / text_completion / generate_content, or any span with a `gen_ai.*.model` | `llm` span                               |
| `gen_ai.operation.name` = execute_tool, or `gen_ai.tool.name`                                            | `tool` span (named after the tool)       |
| `gen_ai.operation.name` = invoke_agent / create_agent; root spans otherwise                              | `agent` span                             |
| `gen_ai.operation.name` = embeddings, `db.system`                                                        | `retrieval` span                         |
| `gen_ai.response.model` / `gen_ai.request.model`                                                         | `model` (cost computed for known models) |
| `gen_ai.usage.input_tokens` / `output_tokens` / cache tokens (old `prompt_`/`completion_` names too)     | usage                                    |
| `gen_ai.input.messages` + `gen_ai.system_instructions`, `gen_ai.prompt.N.*`, message events              | `input`                                  |
| `gen_ai.output.messages`, `gen_ai.completion.N.*`, `gen_ai.choice` events                                | `output`                                 |
| `gen_ai.tool.call.arguments` / `.result`                                                                 | tool `input` / `output`                  |
| status `ERROR`, `exception` event                                                                        | `status: "error"`, `Type: message`       |
| `user.id` / `enduser.id`, `session.id` / `gen_ai.conversation.id`                                        | user, session                            |
| `gen_ai.provider.name` / `gen_ai.system`, resource `service.name`                                        | provider, `service.name` attribute       |

Other frameworks' attribute dialects are read too, so their traces show up with no AgentScope SDK:

| Dialect (who emits it)                                                                      | Read                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **OpenInference** (Arize Phoenix instrumentors: LlamaIndex, CrewAI, OpenAI Agents, DSPy, …) | `openinference.span.kind` (LLM → llm, TOOL → tool, AGENT → agent, RETRIEVER / EMBEDDING / RERANKER → retrieval), `llm.input_messages.N.message.*` / `llm.output_messages.N.message.*` (incl. multi-part contents and tool calls), `llm.model_name`, `llm.provider`, `llm.token_count.*` (cached tokens are taken out of the prompt count), `tool.name`, `input.value` / `output.value` |
| **Vercel AI SDK** (`experimental_telemetry: { isEnabled: true }`)                           | Only `ai.*.doGenerate` / `doStream` spans are LLM calls. The outer `ai.generateText` / `ai.streamText` span is an agent span with no usage, so cost isn't counted twice. Also read: `ai.toolCall` spans, `ai.prompt` / `ai.prompt.messages`, `ai.response.text` / `toolCalls`, `ai.usage.*`, `ai.model.*`, and `ai.telemetry.metadata.userId` / `sessionId`.                           |
| **Claude Code / Agent SDK / Claude Platform**                                               | `claude_code.*` and `anthropic.*` spans, counted once across client and server spans. See [Claude Code & Agent SDK](claude.md).                                                                                                                                                                                                                                                        |
| **OpenLLMetry / Traceloop**                                                                 | `gen_ai.prompt.N.*` / `gen_ai.completion.N.*`, `traceloop.span.kind` (workflow / agent → agent, tool → tool), `traceloop.entity.name` / `input` / `output`, `traceloop.association.properties.user_id` / `session_id`                                                                                                                                                                  |

Token usage is only read on LLM spans, because wrapper spans in several frameworks repeat their children's totals. Other attributes are kept as span attributes (up to 64, values capped at 1 KB), so anything not mapped still shows in the inspector. Responses follow OTLP: `200` with an empty body (protobuf) or `{}` (JSON); spans missing ids or a start time are reported in `partialSuccess.rejectedSpans`. `400 invalid_otlp`, `401`, `413`, `503` as for `/v1/ingest`.

### Keep your current tracing backend

AgentScope is just another OTLP endpoint, so you can send to it alongside Datadog, Grafana or Honeycomb. In the OpenTelemetry Collector, add a second exporter to the traces pipeline:

```yaml
exporters:
  otlphttp/agentscope:
    traces_endpoint: https://ingest.your-agentscope.example/v1/traces
    headers: { Authorization: "Bearer ${env:AGENTSCOPE_API_KEY}" }
service:
  pipelines:
    traces:
      exporters: [otlp/datadog, otlphttp/agentscope] # existing exporter(s) + AgentScope
```

Without a Collector, add a second `BatchSpanProcessor(new OTLPTraceExporter({ url, headers }))` to your tracer provider (Python: `tracer_provider.add_span_processor(BatchSpanProcessor(OTLPSpanExporter(endpoint=..., headers=...)))`).

## `GET /v1/datasets/:name`

Same `Authorization` header. Returns the project's dataset by name with all items, oldest first, for an eval runner:

```json
{
  "id": "…",
  "name": "refunds",
  "items": [{ "id": "…", "input": { "question": "…" }, "expected": "…" }]
}
```

`404 {"error":"not_found"}` if there's no dataset with that name in the key's project.

## `GET /v1/experiments/latest?dataset=<name>&branch=<branch>`

The newest experiment on that dataset (and branch, if given) with all results: the CLI's `--baseline`. `400` without `dataset`, `404` when there's none.

## `POST /v1/experiments`

Uploads one experiment (schema: `ExperimentUpload` in `packages/schema/src/eval.ts`). Body limit 5 MB, 1–5,000 results.

```json
{
  "id": "0b7f…uuid (client-generated; resending is a no-op)",
  "name": "prompt v2",
  "datasetId": "…optional",
  "gitSha": "…",
  "branch": "main",
  "scorers": [{ "type": "contains", "ignoreCase": true }],
  "metadata": { "system": "…" },
  "results": [
    {
      "itemId": "…",
      "input": "…",
      "expected": "…",
      "output": "…",
      "traceId": "…",
      "scores": { "contains": { "score": 1 } },
      "costUsd": 0.002,
      "latencyMs": 830
    }
  ]
}
```

Scores are 0–1 (`reason` optional). Responses: `202 {"id"}`, `400 invalid_experiment` (with issues), `401`, `413`, `503 {"retry":true}` if the queue is down. The worker saves it within a second or two; a `datasetId` from another project is dropped.
