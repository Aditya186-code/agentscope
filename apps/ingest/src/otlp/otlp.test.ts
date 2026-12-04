import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { type AppDeps, createApp } from "../app.ts";
import { mapOtlp, nanosToIso } from "./map.ts";
import { decodeTraceRequest } from "./protobuf.ts";

const T = "5b8efff798038103d269b633813fc60c";
const ns = (ms: number) => String(BigInt(1_767_225_600_000 + ms) * 1_000_000n);
const kv = (key: string, v: string | number) =>
  typeof v === "number"
    ? { key, value: Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v } }
    : { key, value: { stringValue: v } };

const request = {
  resourceSpans: [
    {
      resource: { attributes: [kv("service.name", "travel-bot")] },
      scopeSpans: [
        {
          spans: [
            {
              traceId: T,
              spanId: "aaaaaaaaaaaaaaaa",
              name: "invoke_agent planner",
              startTimeUnixNano: ns(0),
              endTimeUnixNano: ns(900),
              attributes: [kv("gen_ai.operation.name", "invoke_agent"), kv("user.id", "u-7")],
            },
            {
              traceId: T,
              spanId: "bbbbbbbbbbbbbbbb",
              parentSpanId: "aaaaaaaaaaaaaaaa",
              name: "chat claude-sonnet-5-5",
              startTimeUnixNano: ns(10),
              endTimeUnixNano: ns(600),
              attributes: [
                kv("gen_ai.operation.name", "chat"),
                kv("gen_ai.provider.name", "anthropic"),
                kv("gen_ai.request.model", "claude-sonnet-5-5"),
                kv("gen_ai.request.max_tokens", 1024),
                kv("gen_ai.usage.input_tokens", 120),
                kv("gen_ai.usage.output_tokens", 30),
                kv(
                  "gen_ai.input.messages",
                  '[{"role":"user","parts":[{"type":"text","content":"Book Rome"}]}]',
                ),
                kv(
                  "gen_ai.output.messages",
                  '[{"role":"assistant","parts":[{"type":"text","content":"Done"}]}]',
                ),
                kv("http.status_code", 200),
              ],
            },
            {
              traceId: T,
              spanId: "cccccccccccccccc",
              parentSpanId: "aaaaaaaaaaaaaaaa",
              name: "execute_tool",
              startTimeUnixNano: ns(610),
              endTimeUnixNano: ns(800),
              attributes: [
                kv("gen_ai.operation.name", "execute_tool"),
                kv("gen_ai.tool.name", "book_flight"),
                kv("gen_ai.tool.call.arguments", '{"to":"FCO"}'),
              ],
              status: { code: 2, message: "no seats" },
            },
            { traceId: T, spanId: "", name: "broken", startTimeUnixNano: ns(0) },
          ],
        },
      ],
    },
  ],
};

describe("OTLP mapping", () => {
  it("maps GenAI semconv: types, model, usage, messages, tool, errors, attributes", () => {
    const { events, rejected } = mapOtlp(request);
    expect(rejected).toBe(1);
    const starts = events.filter((e) => e.type === "span-start").map((e) => e.span);
    const ends = events.filter((e) => e.type === "span-end").map((e) => e.span);
    expect(starts.map((s) => [s.name, s.type, s.parentId])).toEqual([
      ["invoke_agent planner", "agent", null],
      ["chat claude-sonnet-5-5", "llm", "aaaaaaaaaaaaaaaa"],
      ["book_flight", "tool", "aaaaaaaaaaaaaaaa"],
    ]);
    expect(starts[0]).toMatchObject({
      userId: "u-7",
      attributes: { "service.name": "travel-bot" },
    });
    expect(starts[1]).toMatchObject({
      model: "claude-sonnet-5-5",
      provider: "anthropic",
      input: { model: "claude-sonnet-5-5", max_tokens: 1024, messages: [{ role: "user" }] },
      attributes: { "http.status_code": "200", "service.name": "travel-bot" },
    });
    expect(ends[1]).toMatchObject({
      usage: { promptTokens: 120, completionTokens: 30 },
      output: [{ role: "assistant" }],
    });
    expect(starts[2]?.input).toEqual({ to: "FCO" });
    expect(ends[2]).toMatchObject({ status: "error", errorMessage: "no seats" });
  });

  it("reads OpenLLMetry-style indexed prompts", () => {
    const { events } = mapOtlp({
      resourceSpans: [
        {
          scopeSpans: [
            {
              spans: [
                {
                  traceId: T,
                  spanId: "dddddddddddddddd",
                  name: "anthropic.chat",
                  startTimeUnixNano: ns(0),
                  endTimeUnixNano: ns(5),
                  attributes: [
                    kv("gen_ai.system", "Anthropic"),
                    kv("gen_ai.request.model", "claude-opus-5-5"),
                    kv("gen_ai.prompt.0.role", "user"),
                    kv("gen_ai.prompt.0.content", "hi"),
                    kv("gen_ai.completion.0.content", "hello"),
                    kv("gen_ai.usage.prompt_tokens", 3),
                  ],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(events[0]?.span).toMatchObject({
      type: "llm",
      input: { messages: [{ role: "user", content: "hi" }] },
    });
    expect(events[1]?.span).toMatchObject({
      output: [{ content: "hello" }],
      usage: { promptTokens: 3 },
    });
  });

  it("converts nanos precisely", () => {
    expect(nanosToIso("1767225600123456789")).toBe("2026-01-01T00:00:00.123Z");
    expect(nanosToIso("0")).toBeNull();
  });
});

/** Hand-encoded protobuf for one span, to test the decoder without a protobuf library. */
function encodeProtoSpan(): Uint8Array {
  const varint = (n: number | bigint) => {
    let v = BigInt(n);
    const out: number[] = [];
    while (v >= 0x80n) {
      out.push(Number(v & 0x7fn) | 0x80);
      v >>= 7n;
    }
    out.push(Number(v));
    return out;
  };
  const bytes = (field: number, b: number[] | Uint8Array) => [
    ...varint((field << 3) | 2),
    ...varint(b.length),
    ...b,
  ];
  const str = (field: number, s: string) => bytes(field, [...new TextEncoder().encode(s)]);
  const fixed64 = (field: number, v: bigint) => {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, v, true);
    return [...varint((field << 3) | 1), ...b];
  };
  const hexBytes = (h: string) => [...Buffer.from(h, "hex")];
  const keyValue = (k: string, v: number[]) => [...str(1, k), ...bytes(2, v)];
  const span = [
    ...bytes(1, hexBytes(T)),
    ...bytes(2, hexBytes("eeeeeeeeeeeeeeee")),
    ...str(5, "chat"),
    ...fixed64(7, BigInt(ns(0))),
    ...fixed64(8, BigInt(ns(250))),
    ...bytes(9, keyValue("gen_ai.request.model", str(1, "claude-haiku-5-5"))),
    ...bytes(9, keyValue("gen_ai.usage.input_tokens", [...varint(3 << 3), ...varint(42)])),
    ...bytes(15, [...varint(3 << 3), ...varint(1)]),
  ];
  const resource = bytes(1, bytes(1, keyValue("service.name", str(1, "svc"))));
  const scopeSpans = bytes(2, [...bytes(1, str(1, "my-scope")), ...bytes(2, span)]);
  return new Uint8Array(bytes(1, [...resource, ...scopeSpans]));
}

describe("OTLP protobuf", () => {
  it("decodes ids, times, attributes and status", () => {
    const req = decodeTraceRequest(encodeProtoSpan());
    const s = req.resourceSpans?.[0]?.scopeSpans?.[0]?.spans?.[0];
    expect(s).toMatchObject({
      traceId: T,
      spanId: "eeeeeeeeeeeeeeee",
      name: "chat",
      status: { code: 1 },
    });
    const { events } = mapOtlp(req);
    expect(events[0]?.span).toMatchObject({ type: "llm", model: "claude-haiku-5-5" });
    expect(events[1]?.span).toMatchObject({ usage: { promptTokens: 42 } });
  });
  it("rejects garbage instead of hanging", () => {
    expect(() => decodeTraceRequest(new Uint8Array([0x0a, 0xff, 0xff, 0xff]))).toThrow();
  });
});

describe("POST /v1/traces", () => {
  const deps = (jobs: unknown[]): AppDeps => ({
    checks: {},
    enqueue: async (j) => void jobs.push(j),
    enqueueExperiment: async () => {},
    getDataset: async () => null,
    getBaseline: async () => null,
    resolveProjectId: async (req) => (req.headers.get("authorization") ? "p1" : null),
    enqueueFeedback: async () => {},
    resolveFeedbackProjectId: async () => null,
  });
  const auth = { authorization: "Bearer as_live_x" };

  it("accepts gzip protobuf (the OTel default) and JSON with partial success", async () => {
    const jobs: { events: unknown[] }[] = [];
    const app = createApp(deps(jobs));
    const pb = await app.request("/v1/traces", {
      method: "POST",
      headers: { ...auth, "content-type": "application/x-protobuf", "content-encoding": "gzip" },
      body: gzipSync(encodeProtoSpan()),
    });
    expect(pb.status).toBe(200);
    expect(pb.headers.get("content-type")).toContain("protobuf");
    const js = await app.request("/v1/traces", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: JSON.stringify(request),
    });
    expect(await js.json()).toMatchObject({ partialSuccess: { rejectedSpans: 1 } });
    expect(jobs.map((j) => j.events.length)).toEqual([2, 6]);
  });
  it("401 without a key, 400 on a bad body", async () => {
    const app = createApp(deps([]));
    expect((await app.request("/v1/traces", { method: "POST", body: "{}" })).status).toBe(401);
    const bad = await app.request("/v1/traces", {
      method: "POST",
      headers: { ...auth, "content-type": "application/json" },
      body: "{nope",
    });
    expect(bad.status).toBe(400);
  });
});

/** One resource, one scope, these spans (parents listed first). */
const req = (...spans: Record<string, unknown>[]) => ({
  resourceSpans: [{ scopeSpans: [{ spans: spans.map((s) => ({ traceId: T, ...s })) }] }],
});
const mapped = (r: ReturnType<typeof req>) => {
  const { events, rejected } = mapOtlp(r as Parameters<typeof mapOtlp>[0]);
  expect(rejected).toBe(0);
  return {
    starts: events.filter((e) => e.type === "span-start").map((e) => e.span),
    ends: events.filter((e) => e.type === "span-end").map((e) => e.span),
  };
};
const span = (id: string, name: string, attributes: unknown[], parent?: string) => ({
  spanId: id.repeat(16).slice(0, 16),
  ...(parent ? { parentSpanId: parent.repeat(16).slice(0, 16) } : {}),
  name,
  startTimeUnixNano: ns(0),
  endTimeUnixNano: ns(100),
  attributes,
});

describe("OTLP dialects", () => {
  it("OpenInference (Phoenix, LlamaIndex, CrewAI): kinds, messages, tool calls, cached usage", () => {
    const { starts, ends } = mapped(
      req(
        span("a", "Agent.run", [kv("openinference.span.kind", "AGENT"), kv("session.id", "s-1")]),
        span(
          "b",
          "ChatCompletion",
          [
            kv("openinference.span.kind", "LLM"),
            kv("llm.model_name", "gpt-4.1"),
            kv("llm.provider", "openai"),
            kv("llm.input_messages.0.message.role", "system"),
            kv("llm.input_messages.0.message.content", "Be brief."),
            kv("llm.input_messages.1.message.role", "user"),
            kv("llm.input_messages.1.message.contents.0.message_content.text", "Weather in"),
            kv("llm.input_messages.1.message.contents.1.message_content.text", "Rome?"),
            kv("llm.output_messages.0.message.role", "assistant"),
            kv("llm.output_messages.0.message.tool_calls.0.tool_call.function.name", "weather"),
            kv(
              "llm.output_messages.0.message.tool_calls.0.tool_call.function.arguments",
              '{"city":"Rome"}',
            ),
            kv("llm.token_count.prompt", 1000),
            kv("llm.token_count.completion", 20),
            kv("llm.token_count.prompt_details.cache_read", 800),
            kv("llm.invocation_parameters", '{"temperature":0}'),
          ],
          "a",
        ),
        span(
          "c",
          "weather",
          [
            kv("openinference.span.kind", "TOOL"),
            kv("tool.name", "weather"),
            kv("input.value", '{"city":"Rome"}'),
            kv("output.value", "18C"),
          ],
          "a",
        ),
        span("d", "retrieve", [kv("openinference.span.kind", "RETRIEVER")], "a"),
      ),
    );
    expect(starts.map((s) => s.type)).toEqual(["agent", "llm", "tool", "retrieval"]);
    expect(starts[0]?.sessionId).toBe("s-1");
    expect(starts[1]).toMatchObject({
      model: "gpt-4.1",
      provider: "openai",
      input: {
        model: "gpt-4.1",
        messages: [
          { role: "system", content: "Be brief." },
          { role: "user", content: "Weather in\nRome?" },
        ],
      },
    });
    // the raw message keys aren't copied into attributes; other ones are kept
    expect(Object.keys(starts[1]?.attributes ?? {})).toEqual([
      "openinference.span.kind",
      "llm.invocation_parameters",
    ]);
    expect(ends[1]).toMatchObject({
      output: [
        {
          role: "assistant",
          tool_calls: [{ name: "weather", arguments: { city: "Rome" } }],
        },
      ],
      // 1000 prompt tokens include 800 cache reads
      usage: { promptTokens: 200, cacheReadTokens: 800, completionTokens: 20 },
    });
    expect(starts[2]).toMatchObject({ name: "weather", input: { city: "Rome" } });
    expect(ends[2]?.output).toBe("18C");
  });

  it("Vercel AI SDK: only doGenerate is an LLM call (no double cost), tool calls, metadata", () => {
    const usage = [kv("ai.usage.inputTokens", 500), kv("ai.usage.outputTokens", 40)];
    const { starts, ends } = mapped(
      req(
        span("a", "ai.generateText", [
          kv("ai.operationId", "ai.generateText"),
          kv("ai.model.id", "claude-sonnet-5-5"),
          kv("ai.model.provider", "anthropic.messages"),
          kv("ai.prompt", '{"prompt":"Plan a trip"}'),
          kv("ai.response.text", "Rome it is"),
          kv("ai.telemetry.metadata.userId", "u-9"),
          ...usage,
        ]),
        span(
          "b",
          "ai.generateText.doGenerate",
          [
            kv("ai.operationId", "ai.generateText.doGenerate"),
            kv("ai.model.id", "claude-sonnet-5-5"),
            kv("ai.model.provider", "anthropic.messages"),
            kv(
              "ai.prompt.messages",
              '[{"role":"user","content":[{"type":"text","text":"Plan a trip"}]}]',
            ),
            kv("ai.response.toolCalls", '[{"toolName":"search","args":{"q":"Rome"}}]'),
            kv("ai.usage.cachedInputTokens", 100),
            ...usage,
          ],
          "a",
        ),
        span(
          "c",
          "ai.toolCall",
          [
            kv("ai.operationId", "ai.toolCall"),
            kv("ai.toolCall.name", "search"),
            kv("ai.toolCall.args", '{"q":"Rome"}'),
            kv("ai.toolCall.result", '["Rome, Italy"]'),
          ],
          "a",
        ),
      ),
    );
    expect(starts.map((s) => [s.name, s.type])).toEqual([
      ["ai.generateText", "agent"],
      ["ai.generateText.doGenerate", "llm"],
      ["search", "tool"],
    ]);
    expect(starts[0]).toMatchObject({ userId: "u-9", input: { prompt: "Plan a trip" } });
    expect(ends[0]?.usage).toBeUndefined(); // the wrapper repeats its child's usage
    expect(ends[0]?.output).toBe("Rome it is");
    expect(starts[1]).toMatchObject({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
      input: { model: "claude-sonnet-5-5", messages: [{ role: "user" }] },
    });
    expect(ends[1]).toMatchObject({
      usage: { promptTokens: 400, cacheReadTokens: 100, completionTokens: 40 },
      output: { tool_calls: [{ toolName: "search" }] },
    });
    expect(starts[2]?.input).toEqual({ q: "Rome" });
    expect(ends[2]?.output).toEqual(["Rome, Italy"]);
  });

  it("OpenLLMetry / Traceloop: workflow + task kinds, entity input/output, association ids", () => {
    const { starts, ends } = mapped(
      req(
        span("a", "support.workflow", [
          kv("traceloop.span.kind", "workflow"),
          kv("traceloop.entity.name", "support"),
          kv("traceloop.entity.input", '{"inputs":{"q":"refund?"}}'),
          kv("traceloop.entity.output", '{"outputs":"done"}'),
          kv("traceloop.association.properties.user_id", "u-3"),
          kv("traceloop.association.properties.session_id", "chat-3"),
        ]),
        span("b", "lookup.task", [kv("traceloop.span.kind", "task")], "a"),
        span("c", "refund.tool", [kv("traceloop.span.kind", "tool")], "a"),
      ),
    );
    expect(starts.map((s) => [s.name, s.type])).toEqual([
      ["support", "agent"],
      ["lookup.task", "custom"],
      ["refund.tool", "tool"],
    ]);
    expect(starts[0]).toMatchObject({
      userId: "u-3",
      sessionId: "chat-3",
      input: { inputs: { q: "refund?" } },
    });
    expect(ends[0]?.output).toEqual({ outputs: "done" });
  });

  it("Claude Code / Agent SDK: interaction → llm_request + tool, bare token names, opt-in content", () => {
    const bool = (key: string, v: boolean) => ({ key, value: { boolValue: v } });
    const { starts, ends } = mapped(
      req(
        span("a", "claude_code.interaction", [
          kv("span.type", "claude_code.interaction"),
          kv("user_prompt", "fix the failing test"),
          kv("session.id", "cc-session-1"),
          kv("user.id", "u-9"),
        ]),
        span(
          "b",
          "claude_code.llm_request",
          [
            kv("model", "claude-opus-5-5"),
            kv("gen_ai.system", "anthropic"),
            kv("gen_ai.request.model", "claude-opus-5-5"),
            kv("input_tokens", 50),
            kv("output_tokens", 200),
            kv("cache_read_tokens", 9000),
            kv("cache_creation_tokens", 300),
            kv("stop_reason", "tool_use"),
          ],
          "a",
        ),
        span(
          "c",
          "claude_code.tool",
          [kv("tool_name", "Bash"), kv("full_command", "pnpm test"), kv("tool_use_id", "tu_1")],
          "a",
        ),
        {
          ...span(
            "d",
            "claude_code.tool.execution",
            [bool("success", false), kv("error", "ShellError")],
            "c",
          ),
        },
        span("e", "claude_code.interaction", [kv("user_prompt", "<REDACTED>")]),
      ),
    );
    expect(starts.map((s) => [s.name, s.type])).toEqual([
      ["claude_code.interaction", "agent"],
      ["claude_code.llm_request", "llm"],
      ["Bash", "tool"],
      ["claude_code.tool.execution", "custom"],
      ["claude_code.interaction", "agent"],
    ]);
    expect(starts[0]).toMatchObject({
      input: "fix the failing test",
      sessionId: "cc-session-1",
      userId: "u-9",
    });
    expect(starts[1]).toMatchObject({ model: "claude-opus-5-5", provider: "anthropic" });
    expect(ends[1]?.usage).toEqual({
      promptTokens: 50, // already excludes cache tokens
      completionTokens: 200,
      cacheReadTokens: 9000,
      cacheWriteTokens: 300,
    });
    expect(starts[2]?.input).toEqual({ command: "pnpm test" });
    expect(ends[3]).toMatchObject({ status: "error", errorMessage: "ShellError" });
    expect(starts[4]?.input).toBeUndefined(); // redacted prompts aren't stored
  });

  it("Claude Code: the developer's email is the user, the repo becomes a tag on the run", () => {
    const r = req(
      span("a", "claude_code.interaction", [kv("user.id", "anon-1"), kv("session.id", "s")]),
      span("b", "claude_code.tool", [kv("tool_name", "mcp__github__create_issue")], "a"),
    );
    const withResource = {
      resourceSpans: [
        {
          resource: {
            attributes: [
              kv("service.name", "claude-code"),
              kv("user.email", "dev@acme.test"),
              kv("vcs.owner.name", "acme"),
              kv("vcs.repository.name", "billing"),
            ],
          },
          scopeSpans: r.resourceSpans[0]?.scopeSpans,
        },
      ],
    };
    const { starts } = mapped(withResource as ReturnType<typeof req>);
    expect(starts[0]).toMatchObject({ userId: "dev@acme.test", tags: ["repo:acme/billing"] });
    expect(starts[1]).toMatchObject({ name: "mcp__github__create_issue", tags: [] });

    // Span attribute wins; no email → the anonymous id; repo from the remote URL.
    const plain = mapped(
      req(
        span("c", "claude_code.interaction", [
          kv("user.id", "anon-2"),
          kv("vcs.repository.url.full", "git@github.com:acme/web.git"),
        ]),
        span("d", "claude_code.interaction", [kv("user.email", "x@y.z"), kv("repo", "mono")]),
      ),
    );
    expect(plain.starts[0]).toMatchObject({ userId: "anon-2", tags: ["repo:acme/web"] });
    expect(plain.starts[1]).toMatchObject({ userId: "x@y.z", tags: ["repo:mono"] });
  });

  it("Claude Platform: CLIENT + SERVER messages.create counted once, cache inside input, tools", () => {
    const usage = [
      kv("gen_ai.operation.name", "chat"),
      kv("gen_ai.provider.name", "anthropic"),
      kv("gen_ai.request.model", "claude-sonnet-5-5"),
      kv("gen_ai.usage.input_tokens", 1500), // includes the 1000 cache read + 200 write
      kv("gen_ai.usage.output_tokens", 40),
      kv("gen_ai.usage.cache_read.input_tokens", 1000),
      kv("gen_ai.usage.cache_write.input_tokens", 200),
    ];
    const { starts, ends } = mapped(
      req(
        {
          ...span("a", "anthropic.messages.create", [
            ...usage,
            kv("anthropic.session.id", "sesn_1"),
          ]),
          kind: 3,
        },
        { ...span("b", "anthropic.messages.create", usage, "a"), kind: "SPAN_KIND_SERVER" },
        span(
          "c",
          "anthropic.model_request",
          [kv("gen_ai.request.model", "claude-sonnet-5-5")],
          "b",
        ),
        span(
          "d",
          "anthropic.tool_use web_search",
          [
            kv("gen_ai.operation.name", "execute_tool"),
            kv("gen_ai.tool.name", "web_search"),
            kv("gen_ai.tool.call.arguments", '{"query":"otel"}'),
            kv("anthropic.tool_result.content", "3 results"),
          ],
          "b",
        ),
        // API-only export (Console destination): a root SERVER span still counts.
        { ...span("e", "anthropic.messages.create", usage), kind: 2 },
      ),
    );
    expect(starts.map((s) => [s.name, s.type])).toEqual([
      ["anthropic.messages.create", "llm"],
      ["anthropic.messages.create", "llm"],
      ["anthropic.model_request", "custom"],
      ["web_search", "tool"],
      ["anthropic.messages.create", "llm"],
    ]);
    const counted = {
      promptTokens: 300,
      completionTokens: 40,
      cacheReadTokens: 1000,
      cacheWriteTokens: 200,
    };
    expect(ends[0]?.usage).toEqual(counted);
    expect(ends[1]?.usage).toBeUndefined();
    expect(ends[2]?.usage).toBeUndefined();
    expect(ends[4]?.usage).toEqual(counted);
    expect(starts[0]?.sessionId).toBe("sesn_1");
    expect(starts[3]?.input).toEqual({ query: "otel" });
    expect(ends[3]?.output).toBe("3 results");
  });
});
