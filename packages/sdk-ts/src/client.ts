import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { calculateCost } from "@agentscope/pricing";
import type { IngestEventInput, SpanType, ToolCall, UsageInput } from "@agentscope/schema";

export type { ToolCall };

import { toJsonSafe } from "./json.ts";

export interface AgentScopeOptions {
  /** Defaults to process.env.AGENTSCOPE_API_KEY. */
  apiKey?: string;
  /** Defaults to process.env.AGENTSCOPE_ENDPOINT or http://localhost:4000. */
  endpoint?: string;
  /** Send at most this often (ms). Default 1000. */
  flushIntervalMs?: number;
  /** Events per request. Default 100 (server max 500). */
  maxBatchSize?: number;
  /** Events held in memory before the oldest are dropped. Default 10,000. */
  maxQueueSize?: number;
  /** Turn tracing off entirely (e.g. in tests). Default true when an API key is present. */
  enabled?: boolean;
  /** Log SDK problems to the console. Default true. */
  debug?: boolean;
  /**
   * Fraction of traces to record, 0–1. Decided once per trace, so a trace is
   * always complete or absent. Default 1 (everything).
   */
  sampleRate?: number;
  /**
   * Called on every input and output before it leaves the process. Return the
   * value to send (e.g. with secrets masked). If it throws, the value is replaced
   * with "[redaction failed]" so nothing unredacted leaks. See `redactKeys()`.
   */
  redact?: Redactor;
  /** Injected for tests. */
  fetch?: typeof fetch;
  /** Injected for tests (sampling). */
  random?: () => number;
}

export type Redactor = (
  value: unknown,
  info: { field: "input" | "output"; name: string; type: SpanType },
) => unknown;

export interface SpanOptions {
  type?: SpanType;
  input?: unknown;
  model?: string;
  provider?: string;
  tags?: string[];
  attributes?: Record<string, string>;
  /** Only used on traces. */
  userId?: string;
  sessionId?: string;
  /**
   * Only used on traces. Opt-in guard against runaway agents: once the trace has spent
   * `maxCostUsd` or made `maxLlmCalls` LLM calls, the next wrapped LLM call throws
   * `BudgetExceededError` instead of calling the provider. Catch it to stop gracefully.
   */
  budget?: { maxCostUsd?: number; maxLlmCalls?: number };
  /**
   * Only used on traces. Every `type: "tool"` span that ends in this trace (and in traces
   * started inside it) is pushed here, sampled or not. The eval CLI uses it for tool scorers.
   */
  toolCalls?: ToolCall[];
}

/** Thrown (only when a trace has a `budget`) before an LLM call that would go over it. */
export class BudgetExceededError extends Error {
  readonly limit: "maxCostUsd" | "maxLlmCalls";
  readonly spentUsd: number;
  readonly llmCalls: number;
  constructor(
    limit: "maxCostUsd" | "maxLlmCalls",
    spentUsd: number,
    llmCalls: number,
    max: number,
  ) {
    super(
      limit === "maxCostUsd"
        ? `AgentScope budget exceeded: spent $${spentUsd.toFixed(4)} of $${max} on this trace`
        : `AgentScope budget exceeded: ${llmCalls} of ${max} LLM calls on this trace`,
    );
    this.name = "BudgetExceededError";
    this.limit = limit;
    this.spentUsd = spentUsd;
    this.llmCalls = llmCalls;
  }
}

/** Shared by every span of a trace that has a budget. */
interface Budget {
  maxCostUsd?: number;
  maxLlmCalls?: number;
  costUsd: number;
  llmCalls: number;
}

/** Values set while a span is running; sent with its end event. */
export interface SpanUpdate {
  output?: unknown;
  model?: string;
  usage?: UsageInput;
}

export interface SpanHandle {
  readonly id: string;
  readonly traceId: string;
  /** Record output/model/usage explicitly (otherwise the callback's return value is the output). */
  set(update: SpanUpdate): void;
  /** Start a child span. */
  span<T>(name: string, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
  span<T>(name: string, opts: SpanOptions, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
}

interface Ctx {
  traceId: string;
  spanId: string;
  sessionId?: string;
  userId?: string;
  sampled: boolean;
  budget?: Budget;
  toolCalls?: ToolCall[];
}

const CONTEXT_KEY = Symbol.for("agentscope.context");
const g = globalThis as Record<symbol, AsyncLocalStorage<Ctx> | undefined>;
if (!g[CONTEXT_KEY]) g[CONTEXT_KEY] = new AsyncLocalStorage<Ctx>();
const sharedContext = g[CONTEXT_KEY] as AsyncLocalStorage<Ctx>;

let defaultScope: AgentScope | undefined;
export const getDefaultScope = () => defaultScope;

export class AgentScope {
  /**
   * Shared by every AgentScope instance in the process, so a span opened by one
   * instance (e.g. the eval CLI) is the parent of spans from another (the user's agent).
   */
  private readonly als = sharedContext;
  private readonly apiKey: string | undefined;
  private readonly endpoint: string;
  private readonly flushIntervalMs: number;
  private readonly maxBatchSize: number;
  private readonly maxQueueSize: number;
  private readonly debug: boolean;
  private readonly fetchImpl: typeof fetch;
  private readonly sampleRate: number;
  private readonly redact: Redactor | undefined;
  private readonly random: () => number;
  readonly enabled: boolean;

  private queue: IngestEventInput[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private chain: Promise<void> = Promise.resolve();
  private warned = new Set<string>();
  /** Events dropped because the queue was full or delivery failed. */
  dropped = 0;

  constructor(opts: AgentScopeOptions = {}) {
    this.apiKey = opts.apiKey ?? process.env.AGENTSCOPE_API_KEY;
    this.endpoint = (
      opts.endpoint ??
      process.env.AGENTSCOPE_ENDPOINT ??
      "http://localhost:4000"
    ).replace(/\/$/, "");
    this.flushIntervalMs = opts.flushIntervalMs ?? 1000;
    this.maxBatchSize = Math.min(opts.maxBatchSize ?? 100, 500);
    this.maxQueueSize = opts.maxQueueSize ?? 10_000;
    this.debug = opts.debug ?? true;
    this.fetchImpl = opts.fetch ?? globalThis.fetch;
    this.sampleRate = Math.min(1, Math.max(0, opts.sampleRate ?? 1));
    this.redact = opts.redact;
    this.random = opts.random ?? Math.random;
    this.enabled = (opts.enabled ?? true) && Boolean(this.apiKey);
    if (opts.enabled !== false && !this.apiKey)
      this.warn("no-key", "no API key; tracing is disabled");

    defaultScope ??= this;
    // Send whatever is left when the process is about to exit naturally.
    process.once("beforeExit", () => void this.flush());
  }

  /** Runs `fn` as a new trace (root span). Nested `span()` calls attach to it automatically. */
  trace<T>(name: string, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
  trace<T>(name: string, opts: SpanOptions, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
  trace<T>(
    name: string,
    a: SpanOptions | ((s: SpanHandle) => Promise<T> | T),
    b?: (s: SpanHandle) => Promise<T> | T,
  ) {
    const [opts, fn] =
      typeof a === "function" ? [{}, a] : [a, b as (s: SpanHandle) => Promise<T> | T];
    return this.run(name, { type: "agent", ...opts }, fn, true);
  }

  /** Runs `fn` as a span under the current one (or as a new trace if there is none). */
  span<T>(name: string, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
  span<T>(name: string, opts: SpanOptions, fn: (span: SpanHandle) => Promise<T> | T): Promise<T>;
  span<T>(
    name: string,
    a: SpanOptions | ((s: SpanHandle) => Promise<T> | T),
    b?: (s: SpanHandle) => Promise<T> | T,
  ) {
    const [opts, fn] =
      typeof a === "function" ? [{}, a] : [a, b as (s: SpanHandle) => Promise<T> | T];
    return this.run(name, opts, fn, false);
  }

  /**
   * Low-level start/end for code that isn't a single callback (e.g. LLM wrappers).
   * Captures the current context synchronously.
   */
  startSpan(name: string, opts: SpanOptions = {}) {
    const parent = this.als.getStore();
    const type = opts.type ?? "custom";
    const ctx: Ctx = {
      traceId: parent?.traceId ?? randomUUID(),
      spanId: randomUUID(),
      sessionId: opts.sessionId ?? parent?.sessionId,
      userId: opts.userId ?? parent?.userId,
      // Children follow their trace's decision.
      sampled: parent ? parent.sampled : this.sampleRate >= 1 || this.random() < this.sampleRate,
      // A trace's budget is shared (same object) by all of its spans.
      budget:
        parent?.budget ?? (opts.budget ? { ...opts.budget, costUsd: 0, llmCalls: 0 } : undefined),
      toolCalls: parent?.toolCalls ?? opts.toolCalls,
    };
    // Opt-in budget: refuse an LLM call that would go over it. The only time the SDK throws.
    const b = ctx.budget;
    if (type === "llm" && b) {
      if (b.maxLlmCalls != null && b.llmCalls >= b.maxLlmCalls)
        throw new BudgetExceededError("maxLlmCalls", b.costUsd, b.llmCalls, b.maxLlmCalls);
      if (b.maxCostUsd != null && b.costUsd >= b.maxCostUsd)
        throw new BudgetExceededError("maxCostUsd", b.costUsd, b.llmCalls, b.maxCostUsd);
    }
    if (ctx.sampled)
      this.safely(() =>
        this.enqueue({
          type: "span-start",
          span: {
            id: ctx.spanId,
            traceId: ctx.traceId,
            parentId: parent?.spanId ?? null,
            name,
            type,
            startTime: new Date().toISOString(),
            input: this.clean(opts.input, "input", name, type),
            model: opts.model,
            provider: opts.provider,
            sessionId: ctx.sessionId,
            userId: ctx.userId,
            tags: opts.tags,
            attributes: opts.attributes,
          },
        }),
      );
    let ended = false;
    const update: SpanUpdate = {};
    return {
      ctx,
      set: (u: SpanUpdate) => Object.assign(update, u),
      end: (result: { output?: unknown; error?: unknown } = {}) => {
        if (ended) return;
        ended = true;
        const budget = ctx.budget;
        if (type === "llm" && budget) {
          // Counted even when not sampled: the budget protects the bill, not the trace.
          budget.llmCalls++;
          this.safely(() => {
            const m = update.model ?? opts.model;
            if (m && update.usage) budget.costUsd += calculateCost(m, update.usage) ?? 0;
          });
        }
        if (type === "tool" && ctx.toolCalls) {
          const err = result.error;
          ctx.toolCalls.push({
            name,
            input: opts.input,
            output: update.output ?? result.output,
            ...(err === undefined
              ? {}
              : { error: err instanceof Error ? err.message : String(err) }),
          });
        }
        if (!ctx.sampled) return;
        this.safely(() => {
          const err = result.error;
          this.enqueue({
            type: "span-end",
            span: {
              id: ctx.spanId,
              traceId: ctx.traceId,
              endTime: new Date().toISOString(),
              output: this.clean(update.output ?? result.output, "output", name, type),
              status: err === undefined ? "ok" : "error",
              errorMessage: err === undefined ? undefined : describeError(err),
              model: update.model,
              usage: update.usage,
            },
          });
        });
      },
    };
  }

  private async run<T>(
    name: string,
    opts: SpanOptions,
    fn: (s: SpanHandle) => Promise<T> | T,
    newTrace: boolean,
  ): Promise<T> {
    // A new trace inside another one keeps recording into the outer trace's tool calls.
    const outer = newTrace ? this.als.getStore()?.toolCalls : undefined;
    const o = outer && !opts.toolCalls ? { ...opts, toolCalls: outer } : opts;
    const start = () => this.startSpan(name, o);
    const s = newTrace ? this.als.run(undefined as unknown as Ctx, start) : start();
    const handle: SpanHandle = {
      id: s.ctx.spanId,
      traceId: s.ctx.traceId,
      set: s.set,
      span: ((n: string, a: unknown, b?: unknown) =>
        this.als.run(s.ctx, () =>
          (this.span as (...x: unknown[]) => unknown)(n, a, b),
        )) as SpanHandle["span"],
    };
    try {
      const out = await this.als.run(s.ctx, () => fn(handle));
      s.end({ output: out });
      return out;
    } catch (error) {
      s.end({ error });
      throw error; // user errors always propagate unchanged
    }
  }

  /** Sends everything queued. Call before a serverless function returns. */
  flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.chain = this.chain.then(() => this.drain()).catch(() => {});
    return this.chain;
  }

  /** Flushes and stops. */
  async shutdown(): Promise<void> {
    await this.flush();
  }

  private enqueue(event: IngestEventInput) {
    if (!this.enabled) return;
    if (this.queue.length >= this.maxQueueSize) {
      this.queue.shift();
      this.dropped++;
      this.warn("queue-full", `queue full (${this.maxQueueSize}); dropping oldest events`);
    }
    this.queue.push(event);
    if (this.queue.length >= this.maxBatchSize) void this.flush();
    else if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, this.flushIntervalMs);
      this.timer.unref?.();
    }
  }

  private async drain() {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.maxBatchSize);
      const ok = (await this.send(batch)) || (await sleep(500).then(() => this.send(batch)));
      if (!ok) {
        this.dropped += batch.length;
        this.warn("send-failed", `could not deliver ${batch.length} events; dropped`);
      }
    }
  }

  private async send(batch: IngestEventInput[]): Promise<boolean> {
    try {
      const res = await this.fetchImpl(`${this.endpoint}/v1/ingest`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ batch }),
      });
      if (res.status === 401) {
        this.warn("401", "API key rejected (401)");
        return true; // retrying won't help; treat as handled
      }
      if (res.status === 400) {
        this.warn("400", `batch rejected (400): ${(await res.text()).slice(0, 300)}`);
        return true;
      }
      return res.ok;
    } catch {
      return false;
    }
  }

  /** JSON-safe copy, then the user's redactor. Never throws. */
  private clean(value: unknown, field: "input" | "output", name: string, type: SpanType) {
    const safe = toJsonSafe(value);
    if (!this.redact || safe === undefined) return safe;
    try {
      return toJsonSafe(this.redact(safe, { field, name, type }));
    } catch (err) {
      this.warn("redact", `redact() threw (${errorMessage(err)}); value replaced`);
      return "[redaction failed]";
    }
  }

  private safely(fn: () => void) {
    try {
      fn();
    } catch (err) {
      this.warn("internal", `internal error: ${errorMessage(err)}`);
    }
  }

  private warn(key: string, msg: string) {
    if (!this.debug || this.warned.has(key)) return;
    this.warned.add(key);
    console.warn(`[agentscope] ${msg}`);
  }
}

function errorMessage(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 4000);
}

/**
 * What we store for a failed span: "Type: message" plus the top of the stack,
 * so you can see where it failed without your logs.
 */
export function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err).slice(0, 4000);
  const head = err.name && err.name !== "Error" ? `${err.name}: ${err.message}` : err.message;
  const frames = (err.stack ?? "")
    .split("\n")
    .filter((l) => l.trimStart().startsWith("at ") && !l.includes("node_modules/@agentscope"))
    .slice(0, 6)
    .map((l) => l.trim());
  return (frames.length ? `${head}\n${frames.join("\n")}` : head).slice(0, 4000);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
