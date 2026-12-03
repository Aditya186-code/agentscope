import { describe, expect, it } from "vitest";
import { type AppDeps, bearerToken, createApp, MAX_BODY_BYTES } from "./app.ts";

const fakeQueue = () => {
  const jobs: Parameters<AppDeps["enqueue"]>[0][] = [];
  const enqueue: AppDeps["enqueue"] = async (job) => {
    jobs.push(job);
  };
  return { enqueue, jobs };
};
const deps = (over: Partial<AppDeps> = {}): AppDeps => ({
  checks: {},
  enqueue: fakeQueue().enqueue,
  enqueueExperiment: async () => {},
  getDataset: async () => null,
  getBaseline: async () => null,
  resolveProjectId: async () => "p1",
  enqueueFeedback: async () => {},
  resolveFeedbackProjectId: async () => "p1",
  ...over,
});

const up = async () => true;
const down = async () => false;

describe("GET /health", () => {
  it("returns 200 when all dependencies are up", async () => {
    const app = createApp(deps({ checks: { postgres: up, redis: up } }));
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "ok",
      services: { postgres: "up", redis: "up" },
    });
  });

  it("returns 503 when a dependency is down or throws", async () => {
    const boom = async () => {
      throw new Error("nope");
    };
    const app = createApp(deps({ checks: { postgres: down, redis: boom } }));
    const res = await app.request("/health");
    expect(res.status).toBe(503);
    expect((await res.json()).services).toEqual({ postgres: "down", redis: "down" });
  });
});

describe("POST /v1/ingest", () => {
  const { enqueue, jobs } = fakeQueue();
  const app = createApp(deps({ enqueue }));
  const post = (body: unknown, a = app) =>
    a.request("/v1/ingest", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("accepts a valid batch with 202", async () => {
    const res = await post({
      batch: [
        {
          type: "span-start",
          span: { id: "s1", traceId: "t1", name: "x", startTime: "2026-12-02T10:00:00Z" },
        },
      ],
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: 1 });
    expect(jobs.at(-1)?.projectId).toBe("p1");
    expect(jobs.at(-1)?.events[0]?.span.id).toBe("s1");
  });

  it("rejects an invalid batch with 400", async () => {
    const res = await post({ batch: [] });
    expect(res.status).toBe(400);
  });

  it("rejects malformed JSON with 400", async () => {
    const res = await app.request("/v1/ingest", { method: "POST", body: "{not json" });
    expect(res.status).toBe(400);
  });

  it("returns 401 when no project resolves", async () => {
    const res = await post({ batch: [] }, createApp(deps({ resolveProjectId: async () => null })));
    expect(res.status).toBe(401);
  });

  it("returns 413 for oversized bodies", async () => {
    const res = await app.request("/v1/ingest", {
      method: "POST",
      headers: { "content-type": "application/json", "content-length": String(MAX_BODY_BYTES + 1) },
      body: "x".repeat(MAX_BODY_BYTES + 1),
    });
    expect(res.status).toBe(413);
  });

  it("returns 503 (retryable) when the queue is down", async () => {
    const failing = createApp(
      deps({ enqueue: async () => Promise.reject(new Error("redis down")) }),
    );
    const res = await post(
      {
        batch: [
          {
            type: "span-start",
            span: { id: "s", traceId: "t", name: "x", startTime: "2026-12-02T10:00:00Z" },
          },
        ],
      },
      failing,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "unavailable", retry: true });
  });
});

describe("bearerToken", () => {
  const req = (auth?: string) =>
    new Request("http://x", auth ? { headers: { authorization: auth } } : {});
  it("extracts the token", () => {
    expect(bearerToken(req("Bearer as_live_abc"))).toBe("as_live_abc");
    expect(bearerToken(req("bearer as_live_abc"))).toBe("as_live_abc");
  });
  it("returns null for missing or other schemes", () => {
    expect(bearerToken(req())).toBeNull();
    expect(bearerToken(req("Basic abc"))).toBeNull();
    expect(bearerToken(req("Bearer"))).toBeNull();
  });
});

describe("experiments + datasets API", () => {
  const upload = {
    id: "6f1c1c1e-0000-4000-8000-000000000001",
    name: "prompt v2",
    results: [{ itemId: "i1", input: "q", output: "a", scores: { exact: { score: 1 } } }],
  };
  const post = (app: ReturnType<typeof createApp>, body: unknown, auth = "Bearer as_live_x") =>
    app.request("/v1/experiments", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: auth },
      body: JSON.stringify(body),
    });

  it("validates and enqueues an experiment → 202 with its id", async () => {
    const jobs: unknown[] = [];
    const app = createApp(deps({ enqueueExperiment: async (j) => void jobs.push(j) }));
    const res = await post(app, upload);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ id: upload.id });
    expect(jobs).toMatchObject([{ projectId: "p1", upload: { name: "prompt v2", scorers: [] } }]);
  });

  it("400 on a bad upload, 401 without a key, 503 when the queue is down", async () => {
    expect((await post(createApp(deps()), { ...upload, results: [] })).status).toBe(400);
    expect(
      (await post(createApp(deps({ resolveProjectId: async () => null })), upload)).status,
    ).toBe(401);
    const down = createApp(deps({ enqueueExperiment: () => Promise.reject(new Error("x")) }));
    expect((await post(down, upload)).status).toBe(503);
  });

  it("GET /v1/experiments/latest needs a dataset, 404s when there's no baseline", async () => {
    const app = createApp(
      deps({
        getBaseline: async (_p, ds, branch) =>
          ds === "refunds" && branch === "main"
            ? { id: "e1", name: "main run", branch, gitSha: null, results: [] }
            : null,
      }),
    );
    const get = (q: string) =>
      app.request(`/v1/experiments/latest${q}`, { headers: { authorization: "Bearer as_live_x" } });
    expect((await get("")).status).toBe(400);
    expect((await (await get("?dataset=refunds&branch=main")).json()).name).toBe("main run");
    expect((await get("?dataset=refunds&branch=dev")).status).toBe(404);
  });

  it("GET /v1/datasets/:name returns items or 404", async () => {
    const app = createApp(
      deps({
        getDataset: async (pid, name) =>
          pid === "p1" && name === "refunds"
            ? { id: "d1", name, items: [{ id: "i1", input: "q", expected: "a" }] }
            : null,
      }),
    );
    const get = (n: string) =>
      app.request(`/v1/datasets/${n}`, { headers: { authorization: "Bearer as_live_x" } });
    expect((await (await get("refunds")).json()).items).toHaveLength(1);
    expect((await get("nope")).status).toBe(404);
  });
});

describe("POST /v1/feedback", () => {
  const send = (app: ReturnType<typeof createApp>, body: unknown, headers = {}) =>
    app.request("/v1/feedback", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer k", ...headers },
      body: JSON.stringify(body),
    });

  it("validates, enqueues and answers 202 with CORS headers", async () => {
    const jobs: unknown[] = [];
    const app = createApp(deps({ enqueueFeedback: async (j) => void jobs.push(j) }));
    const res = await send(
      app,
      { traceId: "t1", score: "down", comment: "wrong order", userId: "u1" },
      {
        origin: "https://shop.example",
      },
    );
    expect(res.status).toBe(202);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(jobs).toEqual([
      expect.objectContaining({
        projectId: "p1",
        feedback: { traceId: "t1", score: "down", comment: "wrong order", userId: "u1" },
      }),
    ]);
    expect((await send(app, { traceId: "t1", score: 0.75 })).status).toBe(202);
  });

  it("answers the browser's preflight", async () => {
    const res = await createApp(deps()).request("/v1/feedback", {
      method: "OPTIONS",
      headers: {
        origin: "https://shop.example",
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization, content-type",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-headers")).toMatch(/authorization/i);
  });

  it("400 on bad input, 401 without a feedback or ingest key", async () => {
    const app = createApp(deps());
    expect((await send(app, { traceId: "t1", score: 2 })).status).toBe(400);
    expect((await send(app, { score: "up" })).status).toBe(400);
    expect((await send(app, { traceId: "t1", score: "meh" })).status).toBe(400);
    const locked = createApp(deps({ resolveFeedbackProjectId: async () => null }));
    expect((await send(locked, { traceId: "t1", score: "up" })).status).toBe(401);
  });
});
