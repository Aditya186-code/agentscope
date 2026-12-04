import type { IngestEventInput } from "@agentscope/schema";
import { IngestBatch } from "@agentscope/schema";
import { describe, expect, it, vi } from "vitest";
import {
  AgentScope,
  BudgetExceededError,
  parseTraceparent,
  redactKeys,
  type ToolCall,
  wrapAnthropic,
} from "./index.ts";

const KEY = "as_live_test";

function setup(opts: { status?: number; fail?: boolean } = {}) {
  const batches: IngestEventInput[][] = [];
  const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    if (opts.fail) throw new Error("network down");
    const body = JSON.parse(String(init?.body));
    // Every batch the SDK sends must pass the server's schema.
    expect(IngestBatch.safeParse(body).success).toBe(true);
    batches.push(body.batch);
    return new Response("{}", { status: opts.status ?? 202 });
  }) as unknown as typeof globalThis.fetch;
  const scope = new AgentScope({ apiKey: KEY, fetch, flushIntervalMs: 10_000, debug: false });
  const events = () => batches.flat();
  return { scope, fetch, events };
}

const starts = (events: IngestEventInput[]) =>
  events.flatMap((e) => (e.type === "span-start" ? [e.span] : []));
const ends = (events: IngestEventInput[]) =>
  events.flatMap((e) => (e.type === "span-end" ? [e.span] : []));

describe("trace + span", () => {
  it("nests spans under the trace automatically and records outputs", async () => {
    const { scope, events } = setup();
    const result = await scope.trace("agent", { input: { q: "hi" } }, async (t) => {
      await t.span("plan", { type: "llm" }, async () => "a plan");
      await scope.span("search", { type: "tool" }, async () => {
        await scope.span("inner", async () => 1);
      });
      return "done";
    });
    expect(result).toBe("done");
    await scope.flush();

    const s = starts(events());
    const byName = Object.fromEntries(s.map((x) => [x.name, x]));
    expect(byName.agent?.parentId).toBeNull();
    expect(byName.plan?.parentId).toBe(byName.agent?.id);
    expect(byName.search?.parentId).toBe(byName.agent?.id);
    expect(byName.inner?.parentId).toBe(byName.search?.id);
    expect(new Set(s.map((x) => x.traceId)).size).toBe(1);
    expect(byName.agent?.input).toEqual({ q: "hi" });

    const e = ends(events());
    expect(e.find((x) => x.id === byName.agent?.id)?.output).toBe("done");
    expect(e).toHaveLength(4);
  });

  it("records a skill with its name attribute", async () => {
    const { scope, events } = setup();
    await scope.trace("agent", () => scope.skill("pdf", async () => "ok"));
    await scope.flush();
    const skill = starts(events()).find((x) => x.name === "pdf");
    expect(skill?.attributes).toMatchObject({ "skill.name": "pdf" });
    expect(skill?.parentId).not.toBeNull();
  });

  it("keeps concurrent traces separate", async () => {
    const { scope, events } = setup();
    await Promise.all(
      ["a", "b"].map((n) =>
        scope.trace(n, async () => {
          await new Promise((r) => setTimeout(r, 5));
          await scope.span(`${n}-child`, async () => null);
        }),
      ),
    );
    await scope.flush();
    const s = starts(events());
    const root = (n: string) => s.find((x) => x.name === n);
    expect(s.find((x) => x.name === "a-child")?.parentId).toBe(root("a")?.id);
    expect(s.find((x) => x.name === "b-child")?.parentId).toBe(root("b")?.id);
  });

  it("records errors and rethrows the user's error unchanged", async () => {
    const { scope, events } = setup();
    const boom = new Error("tool failed");
    await expect(
      scope.trace("agent", () => scope.span("tool", () => Promise.reject(boom))),
    ).rejects.toBe(boom);
    await scope.flush();
    const e = ends(events());
    expect(e.every((x) => x.status === "error")).toBe(true);
    expect(e[0]?.errorMessage?.split("\n")[0]).toBe("tool failed");
  });

  it("never throws into user code when delivery fails", async () => {
    const { scope } = setup({ fail: true });
    await expect(scope.trace("agent", async () => 42)).resolves.toBe(42);
    await expect(scope.flush()).resolves.toBeUndefined();
    expect(scope.dropped).toBe(2);
  });

  it("handles values JSON can't encode", async () => {
    const { scope, events } = setup();
    const circular: Record<string, unknown> = { n: 10n };
    circular.self = circular;
    await scope.trace("agent", { input: circular }, async () => null);
    await scope.flush();
    expect(starts(events())[0]?.input).toEqual({ n: "10", self: "[Circular]" });
  });

  it("does nothing without an API key", async () => {
    const fetch = vi.fn() as unknown as typeof globalThis.fetch;
    const scope = new AgentScope({ apiKey: "", fetch, debug: false });
    await expect(scope.trace("x", async () => 1)).resolves.toBe(1);
    await scope.flush();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("batching", () => {
  it("sends in batches of maxBatchSize", async () => {
    const batches: number[] = [];
    const fetch = (async (_u: unknown, init?: RequestInit) => {
      batches.push(JSON.parse(String(init?.body)).batch.length);
      return new Response("{}", { status: 202 });
    }) as typeof globalThis.fetch;
    const scope = new AgentScope({
      apiKey: KEY,
      fetch,
      maxBatchSize: 10,
      flushIntervalMs: 10_000,
      debug: false,
    });
    await scope.trace("root", async () => {
      for (let i = 0; i < 12; i++) await scope.span(`s${i}`, async () => i);
    });
    await scope.flush();
    expect(batches.reduce((a, b) => a + b)).toBe(26);
    expect(Math.max(...batches)).toBeLessThanOrEqual(10);
  });

  it("drops oldest events when the queue is full", async () => {
    const { fetch } = setup();
    const small = new AgentScope({
      apiKey: KEY,
      fetch,
      maxQueueSize: 3,
      maxBatchSize: 100,
      flushIntervalMs: 10_000,
      debug: false,
    });
    await small.trace("r", async () => {
      await small.span("a", async () => 1);
    });
    expect(small.dropped).toBe(1);
  });
});

describe("budget guard", () => {
  const llm = (n: number) => async (_params?: unknown) => ({
    model: "claude-opus-5-5",
    content: [{ type: "text", text: `answer ${n}` }],
    stop_reason: "end_turn",
    usage: { input_tokens: 100_000, output_tokens: 1000 }, // $0.40 + $0.02 on Opus 5.5
  });

  it("stops before the call that would go over maxLlmCalls, with a typed error", async () => {
    const { scope, events } = setup();
    const calls = vi.fn(llm(1));
    const client = wrapAnthropic({ messages: { create: calls } }, scope);
    const err = await scope
      .trace("looping-agent", { budget: { maxLlmCalls: 3 } }, async () => {
        for (let i = 0; i < 10; i++)
          await client.messages.create({ model: "claude-opus-5-5", max_tokens: 10, messages: [] });
      })
      .catch((e) => e);
    expect(err).toBeInstanceOf(BudgetExceededError);
    expect(err).toMatchObject({ limit: "maxLlmCalls", llmCalls: 3 });
    expect(calls).toHaveBeenCalledTimes(3); // the 4th never reached the provider
    await scope.flush();
    const root = ends(events()).find((e) => e.status === "error");
    expect(root?.errorMessage).toContain("3 of 3 LLM calls");
  });

  it("tracks cost across nested spans and stops at maxCostUsd", async () => {
    const { scope } = setup();
    const calls = vi.fn(llm(2));
    const client = wrapAnthropic({ messages: { create: calls } }, scope);
    const err = await scope
      .trace("agent", { budget: { maxCostUsd: 1 } }, async (t) => {
        for (let i = 0; i < 10; i++)
          await t.span("step", async () =>
            client.messages.create({ model: "claude-opus-5-5", max_tokens: 10, messages: [] }),
          );
      })
      .catch((e) => e);
    expect(err).toMatchObject({ name: "BudgetExceededError", limit: "maxCostUsd" });
    expect(calls).toHaveBeenCalledTimes(3); // $0.42 × 3 = $1.26 ≥ $1
    expect(err.spentUsd).toBeCloseTo(1.26);
  });

  it("never throws without a budget, and budgets don't leak between traces", async () => {
    const { scope } = setup();
    const calls = vi.fn(llm(3));
    const client = wrapAnthropic({ messages: { create: calls } }, scope);
    await scope.trace("limited", { budget: { maxLlmCalls: 1 } }, async () => {
      await client.messages.create({ model: "claude-opus-5-5", max_tokens: 10, messages: [] });
    });
    await scope.trace("free", async () => {
      for (let i = 0; i < 5; i++)
        await client.messages.create({ model: "claude-opus-5-5", max_tokens: 10, messages: [] });
    });
    expect(calls).toHaveBeenCalledTimes(6);
  });
});

describe("wrapAnthropic", () => {
  const fakeClient = (impl: (p: Record<string, unknown>) => Promise<unknown>) => ({
    messages: { create: impl },
    beta: { messages: { create: impl } },
    other: 1,
  });

  it("records an llm span with request, response, model and usage", async () => {
    const { scope, events } = setup();
    const client = wrapAnthropic(
      fakeClient(async () => ({
        model: "claude-opus-5-5",
        content: [{ type: "text", text: "hello" }],
        stop_reason: "end_turn",
        usage: {
          input_tokens: 100,
          output_tokens: 20,
          cache_read_input_tokens: 50,
          cache_creation_input_tokens: 0,
        },
      })),
      scope,
    );
    expect(client.other).toBe(1);
    await scope.trace("agent", async () => {
      await client.messages.create({ model: "claude-opus-5-5", max_tokens: 10, messages: [] });
      await client.beta.messages.create({ model: "claude-opus-5-5", max_tokens: 10, messages: [] });
    });
    await scope.flush();
    const llm = starts(events()).filter((s) => s.type === "llm");
    expect(llm).toHaveLength(2);
    expect(llm[0]).toMatchObject({
      model: "claude-opus-5-5",
      provider: "anthropic",
      input: { max_tokens: 10 },
    });
    const end = ends(events()).find((e) => e.id === llm[0]?.id);
    expect(end).toMatchObject({
      model: "claude-opus-5-5",
      usage: { promptTokens: 100, completionTokens: 20, cacheReadTokens: 50, cacheWriteTokens: 0 },
      output: { stop_reason: "end_turn" },
    });
  });

  it("records API errors and still rejects for the caller", async () => {
    const { scope, events } = setup();
    const client = wrapAnthropic(
      fakeClient(() => Promise.reject(new Error("overloaded"))),
      scope,
    );
    await expect(client.messages.create({ model: "m", messages: [] })).rejects.toThrow(
      "overloaded",
    );
    await scope.flush();
    const end = ends(events())[0];
    expect(end?.status).toBe("error");
    expect(end?.errorMessage?.split("\n")[0]).toBe("overloaded");
  });

  it("passes streaming calls through untraced", async () => {
    const { scope, events } = setup();
    const client = wrapAnthropic(
      fakeClient(async () => "stream"),
      scope,
    );
    await client.messages.create({ model: "m", stream: true });
    await scope.flush();
    expect(events()).toHaveLength(0);
  });
});

describe("sampling", () => {
  it("drops whole traces, never partial ones", async () => {
    const batches: IngestEventInput[][] = [];
    const fetch = (async (_u: unknown, init?: RequestInit) => {
      batches.push(JSON.parse(String(init?.body)).batch);
      return new Response("{}", { status: 202 });
    }) as typeof globalThis.fetch;
    const rolls = [0.1, 0.9, 0.3];
    const scope = new AgentScope({
      apiKey: KEY,
      fetch,
      sampleRate: 0.5,
      random: () => rolls.shift() ?? 0,
      flushIntervalMs: 10_000,
      debug: false,
    });
    for (const n of ["kept", "skipped", "kept2"])
      await scope.trace(n, async () => {
        await scope.span(`${n}-child`, async () => {
          await scope.span(`${n}-grandchild`, async () => 1);
        });
      });
    await scope.flush();
    const names = starts(batches.flat()).map((s) => s.name);
    expect(names.sort()).toEqual(
      ["kept", "kept-child", "kept-grandchild", "kept2", "kept2-child", "kept2-grandchild"].sort(),
    );
    expect(ends(batches.flat())).toHaveLength(6);
  });

  it("sampleRate 0 sends nothing but still runs user code", async () => {
    const { fetch } = setup();
    const scope = new AgentScope({ apiKey: KEY, fetch, sampleRate: 0, debug: false });
    await expect(scope.trace("x", async () => 7)).resolves.toBe(7);
    await scope.flush();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("redaction", () => {
  it("applies redact() to inputs and outputs before sending", async () => {
    const batches: IngestEventInput[][] = [];
    const fetch = (async (_u: unknown, init?: RequestInit) => {
      batches.push(JSON.parse(String(init?.body)).batch);
      return new Response("{}", { status: 202 });
    }) as typeof globalThis.fetch;
    const scope = new AgentScope({
      apiKey: KEY,
      fetch,
      debug: false,
      redact: redactKeys(["email"], { patterns: [/\b\d{16}\b/] }),
    });
    await scope.trace(
      "login",
      {
        input: {
          email: "a@b.c",
          password: "hunter2",
          headers: { Authorization: "Bearer x", "x-api-key": "k" },
          max_tokens: 100,
          token_count: 5,
          secret_key: "s",
          note: "card 4242424242424242 ok, 4111111111111111",
        },
      },
      async () => ({ access_token: "t", ok: true }),
    );
    await scope.flush();
    expect(starts(batches.flat())[0]?.input).toEqual({
      email: "[redacted]",
      password: "[redacted]",
      headers: { Authorization: "[redacted]", "x-api-key": "[redacted]" },
      max_tokens: 100,
      token_count: 5,
      secret_key: "[redacted]",
      note: "card [redacted] ok, [redacted]",
    });
    expect(ends(batches.flat())[0]?.output).toEqual({ access_token: "[redacted]", ok: true });
  });

  it("never leaks the raw value when redact() throws", async () => {
    const { fetch, events } = setup();
    const scope = new AgentScope({
      apiKey: KEY,
      fetch,
      debug: false,
      redact: () => {
        throw new Error("bug");
      },
    });
    await expect(scope.trace("x", { input: { secret: 1 } }, async () => 2)).resolves.toBe(2);
    await scope.flush();
    expect(starts(events())[0]?.input).toBe("[redaction failed]");
  });
});

describe("error capture", () => {
  it("records error type and top stack frames", async () => {
    const { scope, events } = setup();
    await expect(
      scope.trace("agent", () => {
        throw new TypeError("cannot read x");
      }),
    ).rejects.toThrow(TypeError);
    await scope.flush();
    const msg = ends(events())[0]?.errorMessage ?? "";
    expect(msg.split("\n")[0]).toBe("TypeError: cannot read x");
    expect(msg).toContain("at ");
  });
});

describe("shared context", () => {
  it("spans from a second AgentScope instance nest under the first one's trace", async () => {
    const sentA: unknown[] = [];
    const sentB: unknown[] = [];
    const mk = (sink: unknown[]) =>
      new AgentScope({
        apiKey: "as_live_test",
        fetch: async (_u, init) => {
          sink.push(...JSON.parse(String(init?.body)).batch);
          return new Response(null, { status: 202 });
        },
      });
    const a = mk(sentA);
    const b = mk(sentB);
    await a.trace("eval", async () => b.span("agent", async () => "ok"));
    await Promise.all([a.flush(), b.flush()]);
    const root = sentA.find((e) => (e as { type: string }).type === "span-start") as {
      span: { id: string; traceId: string };
    };
    const child = sentB.find((e) => (e as { type: string }).type === "span-start") as {
      span: { parentId: string; traceId: string };
    };
    expect(child.span.traceId).toBe(root.span.traceId);
    expect(child.span.parentId).toBe(root.span.id);
  });
});

describe("toolCalls", () => {
  it("records tool spans of the trace, nested traces included, even when tracing is off", async () => {
    const off = new AgentScope({ enabled: false, debug: false });
    const calls: ToolCall[] = [];
    await off.trace("eval", { toolCalls: calls }, async () => {
      await off.span("lookup", { type: "tool", input: { id: 1 } }, async () => "found");
      await off.span("think", async () => "not a tool");
      // the agent opens its own trace inside the eval's
      await off.trace("agent", async () => {
        await off
          .span("refund", { type: "tool", input: { id: 1 } }, async () => {
            throw new Error("denied");
          })
          .catch(() => {});
      });
    });
    await off.span("outside", { type: "tool" }, async () => 1);
    expect(calls).toEqual([
      { name: "lookup", input: { id: 1 }, output: "found" },
      { name: "refund", input: { id: 1 }, output: undefined, error: "denied" },
    ]);
  });
});

describe("trace context (A2A / HTTP)", () => {
  it("uses W3C-shaped ids and injects traceparent into headers and metadata", async () => {
    const { scope, events } = setup();
    let meta: Record<string, unknown> = {};
    const headers = new Headers();
    await scope.trace("planner", async () => {
      await scope.span("call billing agent", async () => {
        meta = scope.inject({ kind: "message" });
        scope.inject(headers);
      });
    });
    await scope.flush();
    const [root, call] = starts(events());
    expect(root?.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(call?.id).toMatch(/^[0-9a-f]{16}$/);
    expect(meta).toEqual({ kind: "message", traceparent: `00-${root?.traceId}-${call?.id}-01` });
    expect(headers.get("traceparent")).toBe(meta.traceparent);
    expect(scope.traceparent()).toBeUndefined(); // outside any span
  });

  it("continues a remote trace from a traceparent, headers or A2A metadata", async () => {
    const { scope, events } = setup();
    const tp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01";
    await scope.trace("billing-agent", { parent: { traceparent: tp } }, async () => {
      await scope.span("lookup", async () => 1);
    });
    await scope.trace("from-headers", { parent: new Headers({ TraceParent: tp }) }, () => 1);
    await scope.trace("malformed", { parent: "00-xyz" }, () => 1);
    await scope.flush();
    const s = starts(events());
    expect(s[0]).toMatchObject({
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      parentId: "00f067aa0ba902b7",
    });
    expect(s[1]).toMatchObject({ traceId: s[0]?.traceId, parentId: s[0]?.id });
    expect(s[2]).toMatchObject({ traceId: s[0]?.traceId, parentId: "00f067aa0ba902b7" });
    expect(s[3]?.traceId).not.toBe(s[0]?.traceId);
    expect(s[3]?.parentId).toBeNull();
  });

  it("parseTraceparent rejects bad input and reads the sampled flag", () => {
    expect(parseTraceparent("00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00")).toEqual({
      traceId: "4bf92f3577b34da6a3ce929d0e0e4736",
      spanId: "00f067aa0ba902b7",
      sampled: false,
    });
    expect(parseTraceparent(`00-${"0".repeat(32)}-00f067aa0ba902b7-01`)).toBeNull();
    expect(parseTraceparent({ traceparent: 42 })).toBeNull();
    expect(parseTraceparent(undefined)).toBeNull();
  });

  it("an unsampled remote parent keeps the whole trace out", async () => {
    const { scope, events } = setup();
    const tp = "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00";
    await scope.trace("billing-agent", { parent: tp }, () => 1);
    await scope.flush();
    expect(events()).toHaveLength(0);
  });
});
