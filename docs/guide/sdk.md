# TypeScript SDK reference

Package `@agentscope/sdk` (source: `packages/sdk-ts/src`). It is a private workspace package for now: add `"@agentscope/sdk": "workspace:*"` to a package in this repo. Node only (it uses `node:async_hooks` and `node:crypto`).

Exports: `AgentScope`, `wrapAnthropic`, `redactKeys`, `describeError`, `getDefaultScope`, and the types `AgentScopeOptions`, `SpanOptions`, `SpanHandle`, `SpanUpdate`, `Redactor`, `ToolCall`, `TraceCarrier`, and `parseTraceparent`.

## Quick example

```ts
import { AgentScope, redactKeys, wrapAnthropic } from "@agentscope/sdk";
import Anthropic from "@anthropic-ai/sdk";

const scope = new AgentScope({ redact: redactKeys() });
const claude = wrapAnthropic(new Anthropic(), scope);

await scope.trace("support-agent", { input: { question }, userId, sessionId }, async (t) => {
  const res = await claude.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 1024,
    messages,
  });
  const docs = await t.span("search_docs", { type: "retrieval", input: { q } }, () => search(q));
  return answer; // recorded as the trace output
});
```

`examples/support-agent/src/index.ts` is a complete, runnable example.

## Constructor options

`new AgentScope(options?)`. All options are optional.

| Option            | Type           | Default                                                      | Notes                                                                                          |
| ----------------- | -------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `apiKey`          | `string`       | `process.env.AGENTSCOPE_API_KEY`                             | With no key, tracing is disabled and one warning is logged.                                    |
| `endpoint`        | `string`       | `process.env.AGENTSCOPE_ENDPOINT` or `http://localhost:4000` | Trailing `/` is removed. Events go to `<endpoint>/v1/ingest`.                                  |
| `flushIntervalMs` | `number`       | `1000`                                                       | Longest time an event waits in memory before a send starts.                                    |
| `maxBatchSize`    | `number`       | `100`                                                        | Events per request; capped at 500 (the server limit). Reaching it triggers an immediate flush. |
| `maxQueueSize`    | `number`       | `10000`                                                      | Events held in memory; when full, the oldest event is dropped.                                 |
| `enabled`         | `boolean`      | `true`                                                       | `false` turns tracing off (e.g. in tests). Tracing is also off when there is no API key.       |
| `debug`           | `boolean`      | `true`                                                       | Log SDK problems with `console.warn`, at most once per problem type.                           |
| `sampleRate`      | `number` (0–1) | `1`                                                          | Fraction of traces to record. Values outside 0–1 are clamped.                                  |
| `redact`          | `Redactor`     | none                                                         | Called on every input and output before it is queued. See [Redaction](#redaction).             |
| `fetch`           | `typeof fetch` | `globalThis.fetch`                                           | For tests.                                                                                     |
| `random`          | `() => number` | `Math.random`                                                | For tests (sampling).                                                                          |

The first `AgentScope` created becomes the default scope (`getDefaultScope()`), which `wrapAnthropic` uses when no scope is passed. Each instance registers a `process.once("beforeExit")` handler that flushes remaining events.

The read-only property `enabled` tells you whether the instance will send anything. The counter `dropped` counts events lost because the queue was full or delivery failed.

## Creating spans

### `trace(name, [options], fn)`

Runs `fn` as a new trace: a root span with `type: "agent"` (override with `options.type`). It always starts a new trace, even when called inside another span. Returns `fn`'s result.

### `span(name, [options], fn)`

Runs `fn` as a child of the current span (found through `AsyncLocalStorage`). If there is no current span, it starts a new trace. Default `type` is `"custom"`.

For both, `fn` receives a `SpanHandle`. The span starts before `fn` runs and ends when `fn`'s promise settles:

- On success, the return value becomes the span's `output` (unless `set({ output })` was called).
- On error, the span gets `status: "error"` and an error message (see [Errors](#errors)); the original error is rethrown unchanged.

Concurrent traces stay separate; spans started inside `Promise.all` all attach to the right parent.

### `SpanOptions`

| Field        | Type                                                    | Notes                                                                                                                                                                                                      |
| ------------ | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`       | `"agent" \| "llm" \| "tool" \| "retrieval" \| "custom"` | Shown as the colour in the trace view.                                                                                                                                                                     |
| `input`      | `unknown`                                               | Snapshotted as JSON when the span starts, then redacted.                                                                                                                                                   |
| `model`      | `string`                                                | For LLM spans.                                                                                                                                                                                             |
| `provider`   | `string`                                                | e.g. `"anthropic"`.                                                                                                                                                                                        |
| `tags`       | `string[]`                                              | Max 50 tags, 64 chars each (server limits). Filterable in the dashboard.                                                                                                                                   |
| `attributes` | `Record<string, string>`                                | Free-form string key/values, shown in the inspector.                                                                                                                                                       |
| `userId`     | `string`                                                | Meant for traces; inherited by child spans. Filterable in the dashboard.                                                                                                                                   |
| `sessionId`  | `string`                                                | Meant for traces; inherited by child spans.                                                                                                                                                                |
| `budget`     | `{ maxCostUsd?: number; maxLlmCalls?: number }`         | Opt-in, on traces only. See [Budget guard](#budget-guard).                                                                                                                                                 |
| `parent`     | `string \| Headers \| object`                           | On traces only. Continue another agent's trace: a W3C `traceparent`, or headers / A2A metadata carrying one. See [Agents calling agents](#agents-calling-agents-a2a-http).                                 |
| `toolCalls`  | `ToolCall[]`                                            | On traces only. Every tool span that ends in the trace (or in a trace started inside it) is pushed here, sampled or not: `{ name, input, output, error? }`. Used by [tool scorers](evals.md#tool-scorers). |

### `SpanHandle`

| Member                          | Does                                                                                       |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| `id`, `traceId`                 | The span and trace ids (UUIDs generated in the SDK).                                       |
| `set({ output, model, usage })` | Records values that are sent with the end event. `output` here wins over the return value. |
| `span(name, [options], fn)`     | Starts a child span of this handle (same as `scope.span` inside this span's callback).     |

`usage` has `promptTokens`, `completionTokens`, `cacheReadTokens`, `cacheWriteTokens` (integers ≥ 0, each defaults to 0). `promptTokens` means uncached input tokens. Cost is computed on the server when the span has both a known `model` and `usage`; send `model` with `set()` (or on the start options) for custom LLM spans.

### `startSpan(name, options?)` (low level)

For code that isn't a single callback, such as LLM wrappers. It captures the current context synchronously and returns `{ ctx, set(update), end({ output?, error? }) }`. `end` is idempotent. Unlike `span()`, it does not make the new span the current context for code that runs afterwards, so spans started later won't nest under it.

## Sending: `flush()` and `shutdown()`

- `flush()`: sends everything queued and returns a promise that resolves when done. Flushes are chained, so they never overlap. Call it before a serverless function returns.
- `shutdown()`: currently the same as `await flush()`. The instance keeps working afterwards.

Events are also sent automatically every `flushIntervalMs`, whenever `maxBatchSize` events are queued, and on `beforeExit`. The flush timer is `unref`'d, so it never keeps the process alive.

## `wrapAnthropic(client, scope?)`

Returns a proxy around an Anthropic client. `messages.create` and `beta.messages.create` calls become `llm` spans named `anthropic.messages.create`, with:

- `input`: the full request params (kept for replay in week 4)
- `provider: "anthropic"`, `model` from the response (or the request if the call failed)
- `usage`: `input_tokens` → `promptTokens`, `output_tokens` → `completionTokens`, `cache_read_input_tokens` → `cacheReadTokens`, `cache_creation_input_tokens` → `cacheWriteTokens`
- `output`: `{ content, stop_reason }`
- on failure: `status: "error"` with the API error

The wrapper returns the SDK's own promise unchanged, so `.withResponse()` and similar helpers keep working.

**Not traced:** streaming calls (`stream: true` and `messages.stream()`) pass through untraced. Calls are also untraced when no scope is passed and no `AgentScope` has been created yet. An LLM call made outside any trace becomes its own single-span trace.

## `wrapOpenAI(client, scope?)`

Same idea for the `openai` package: `chat.completions.create` and `responses.create` become `llm` spans (`provider: "openai"`). OpenAI counts cached prompt tokens inside `prompt_tokens`; they're recorded as cache reads so cost uses the cached rate. The output is `{ message, finish_reason }` (chat) or `{ output, status }` (responses), so truncated answers (`finish_reason: "length"`) are detected as issues. Streaming calls pass through untraced. Replay currently works for Anthropic calls only.

```ts
import OpenAI from "openai";
import { wrapOpenAI } from "@agentscope/sdk";
const openai = wrapOpenAI(new OpenAI(), scope);
```

Costs: Claude, common OpenAI models and Gemini 2.5 Pro / Flash are priced built in (`packages/pricing`). For any other model (other Gemini models, newer models, self-hosted) or your own contract rate, add a price under **Settings → Model prices**.

## `wrapMcpClient(client, scope?)`

Wraps an MCP client (`@modelcontextprotocol/sdk` `Client`). Every `callTool()` becomes a `tool` span named after the tool, with the arguments as `input`, the result (`structuredContent`, else `content`) as `output`, and `mcp.server` / `mcp.method` attributes. A result with `isError: true` marks the span failed but is returned to your code unchanged, as MCP intends. Other client methods are untouched.

```ts
import { wrapMcpClient } from "@agentscope/sdk";
const mcp = wrapMcpClient(new Client({ name: "my-agent", version: "1.0.0" }));
```

## Other languages and OpenTelemetry

- **Python:** `sdk-python/` (same behaviour: `@scope.trace`, `wrap_anthropic`, `wrap_mcp_session`). See its [README](../../sdk-python/README.md).
- **Anything with OpenTelemetry:** point the OTLP exporter at `<ingest>/v1/traces` ([ingest API](ingest-api.md#post-v1traces-opentelemetry)).

## Redaction

`redact(value, info)` runs on every span `input` and `output` after the value is converted to plain JSON and before it is queued. `info` is `{ field: "input" | "output", name, type }`. Return the value to send; its result is made JSON-safe again.

- If the redactor throws, the value is replaced with the string `"[redaction failed]"` and one warning is logged, so nothing unredacted leaks.
- Only `input` and `output` pass through the redactor. Span names, tags, attributes, `userId`, `sessionId` and error messages are sent as given.

### `redactKeys(keys?, options?)`

A ready-made redactor.

```ts
new AgentScope({ redact: redactKeys(["email"], { patterns: [/\b\d{16}\b/g] }) });
```

- **Key matching:** a value is replaced when its object key, lower-cased with `_` and `-` removed, **starts or ends with** any listed key (also normalised). This applies at any depth, including inside arrays.
- **Default keys:** `password`, `passwd`, `secret`, `token`, `apikey`, `authorization`, `cookie`, `ssn`, `creditcard`, `cardnumber`. Your `keys` are added to these.
- Examples: `access_token`, `x-api-key`, `Authorization`, `client_secret` are masked; `max_tokens` is not (it ends in `tokens`). A key that starts with `token`, such as `tokens` or `token_count`, is masked.
- **Patterns:** `options.patterns` are regexes applied to every string value. Use the `g` flag to replace every match; without it only the first match in each string is replaced.
- **Options:** `replacement` (default `"[redacted]"`); `defaults: false` uses only your keys.

## Sampling

`sampleRate` is decided once per trace, when the root span starts. Child spans follow their trace's decision, so a trace is either complete or absent. Unsampled spans still run your code normally; nothing is queued for them. With `sampleRate: 1` (default) the random function isn't called.

## Budget guard

A looping agent can burn through a lot of money before anyone notices. Give a trace a budget and the SDK stops it:

```ts
import { BudgetExceededError } from "@agentscope/sdk";

try {
  await scope.trace("support-agent", { budget: { maxCostUsd: 0.5, maxLlmCalls: 20 } }, runAgent);
} catch (err) {
  if (err instanceof BudgetExceededError) {
    // err.limit is "maxCostUsd" or "maxLlmCalls"; err.spentUsd and err.llmCalls say how far it got
    return "Sorry, this request needs a human.";
  }
  throw err;
}
```

- The budget covers every LLM span in the trace, including those inside nested spans and the ones `wrapAnthropic` / `wrapOpenAI` create.
- The check runs **before** each LLM call. Once the trace has made `maxLlmCalls` calls, or has spent at least `maxCostUsd`, the next call throws `BudgetExceededError` and the provider is never called. One call can go over the cost limit, because its cost is only known after it returns.
- Cost is computed from the model's token usage with the same price table as the dashboard. Models missing from that table count toward `maxLlmCalls` but add $0.
- LLM calls are counted even in traces that sampling skipped.
- Without a `budget`, nothing changes. This is the only place the SDK throws on purpose, and you have to opt in.

## Agents calling agents (A2A, HTTP)

When one agent calls another (an A2A message, an HTTP request, a queue job), pass the trace along and both show up as **one trace**, with the callee's spans under the caller's step. It uses the W3C `traceparent` format, so it also joins with OpenTelemetry services and the [Python SDK](../../sdk-python/README.md).

Caller: add the current span to the message metadata or request headers.

```ts
await scope.span("ask billing agent", { type: "tool" }, async () => {
  const message = { role: "user", parts: [{ kind: "text", text }], metadata: scope.inject({}) };
  return a2aClient.sendMessage({ message });
  // HTTP: fetch(url, { headers: scope.inject({ "content-type": "application/json" }) })
});
```

Callee: continue that trace.

```ts
await scope.trace("billing-agent", { parent: message.metadata /* or req.headers */ }, run);
```

- `scope.inject(carrier)` sets `carrier.traceparent` (or `headers.set(...)` on a `Headers`) and returns the carrier. Outside a span it does nothing. `scope.traceparent()` returns the string itself.
- `parent` accepts the string, a `Headers`, or any object with a `traceparent` key (any case). A missing or malformed value starts a new trace as usual.
- Both agents must send to the **same project**. If the caller isn't traced by AgentScope, the callee's spans have no root and won't be listed, so only pass `parent` from callers you trace.
- The caller's sampling decision wins (flag `01` / `00`), so a trace is complete or absent across agents.
- Span ids are W3C-shaped (32-hex trace id, 16-hex span id).

## End-user feedback

Let your users rate answers (thumbs up/down, a score, a comment) and see it on the run.

1. In your backend, return the trace id with the answer:

   ```ts
   const { answer, traceId } = await scope.trace("support-agent", { userId }, async (span) => ({
     answer: await runAgent(question),
     traceId: span.traceId,
   }));
   ```

2. Create a **Feedback** key (Settings → API keys). It can only send feedback, so it's safe in browser code.
3. In your frontend:

   ```ts
   import { sendFeedback } from "@agentscope/sdk/feedback"; // tiny, browser-safe, no Node APIs

   await sendFeedback({
     endpoint: "https://ingest.your-agentscope.example",
     key: "as_live_…", // the feedback key
     traceId,
     score: "down", // "up", "down" or 0–1
     comment: "It refunded the wrong order",
     userId: currentUser.id, // optional; their next rating of this run replaces this one
   });
   ```

`sendFeedback` resolves `true` when accepted and never throws. The run's page shows **👍 n 👎 n**, with the comments on hover. The review queue can pull in every run with a thumbs down (**Thumbs down from users**). A server-side ingest key works for `POST /v1/feedback` too. See [Ingest API](ingest-api.md#post-v1feedback).

## Errors

When a span's callback throws (or an Anthropic call rejects), `errorMessage` is built by `describeError(err)`:

- For `Error` objects: `"Name: message"` (just `"message"` when the name is plain `Error`), followed by up to 6 stack frames (`at ...` lines), skipping frames from the SDK itself.
- For anything else: `String(err)`.
- Capped at 4,000 characters (the server accepts up to 4,096).

The dashboard shows the first line as the error and the frames in a collapsible block.

## Payload snapshots

Inputs and outputs are copied to JSON when recorded, so later mutation by your code doesn't change what is sent. The copy never throws: circular references become `"[Circular]"`, `BigInt` becomes a string, `Map` becomes an object, `Set` an array, functions `"[Function name]"`, and `Error`s `{ name, message }`. If serialisation still fails, `String(value)` is used. The server truncates any input/output longer than 256 K JSON characters.

## Guarantees

| Guarantee                   | How                                                                                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Never throws into your code | Recording is wrapped in try/catch; internal errors produce one warning. Your own errors are rethrown unchanged. (The opt-in budget guard is the exception.) |
| Never blocks your code      | Events go into an in-memory queue; sending happens in the background. No network call on the traced path.                                                   |
| Batching                    | One request per `maxBatchSize` events (default 100), at least every `flushIntervalMs` (default 1 s).                                                        |
| Bounded memory              | At most `maxQueueSize` events (default 10,000); the oldest are dropped first and counted in `dropped`.                                                      |
| Retries                     | A failed request (network error or non-2xx) is retried once after 500 ms. If that fails, the batch is dropped and counted in `dropped`.                     |
| Rejected batches            | A 401 (bad key) or 400 (invalid batch) response is not retried; the batch is dropped with a warning (not counted in `dropped`).                             |
| Quiet                       | Each kind of problem (`no-key`, `queue-full`, `send-failed`, `401`, `400`, `redact`, `internal`) is logged once per instance, only when `debug` is true.    |
| Safe retries                | Span ids are generated by the SDK, and the server upserts by id, so a resent batch doesn't create duplicates.                                               |
