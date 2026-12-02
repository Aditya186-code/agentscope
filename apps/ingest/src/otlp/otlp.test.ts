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
