import type { ExperimentJob, IngestJob } from "@agentscope/queue";
import { ExperimentUpload, IngestBatch } from "@agentscope/schema";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

export type HealthCheck = () => Promise<boolean>;

export const MAX_BODY_BYTES = 5 * 1024 * 1024;

/** Extracts the key from `Authorization: Bearer <key>`. */
export function bearerToken(req: Request): string | null {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token.trim() : null;
}

export interface AppDeps {
  checks: Record<string, HealthCheck>;
  /** Hands a validated batch to the worker (BullMQ in production). */
  enqueue: (job: IngestJob) => Promise<void>;
  /** Hands an uploaded experiment to the worker. */
  enqueueExperiment: (job: ExperimentJob) => Promise<void>;
  /** A dataset's items by name (for `agentscope eval run`), or null. */
  getDataset: (projectId: string, name: string) => Promise<DatasetPayload | null>;
  /** Newest experiment on a dataset (by name), optionally on a branch: the CI baseline. */
  getBaseline: (
    projectId: string,
    dataset: string,
    branch?: string,
  ) => Promise<BaselinePayload | null>;
  /** Maps a request to a project id (via its API key), or null if unauthorized. */
  resolveProjectId: (req: Request) => Promise<string | null>;
}

export interface DatasetPayload {
  id: string;
  name: string;
  items: { id: string; input: unknown; expected: unknown }[];
}

export interface BaselinePayload {
  id: string;
  name: string;
  branch: string | null;
  gitSha: string | null;
  results: unknown[];
}

/** Built as a factory so tests can inject fake dependencies. */
export function createApp(deps: AppDeps) {
  const app = new Hono();

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: "internal_error" }, 500);
  });

  app.get("/health", async (c) => {
    const entries = await Promise.all(
      Object.entries(deps.checks).map(async ([name, check]) => {
        const ok = await check().catch(() => false);
        return [name, ok ? "up" : "down"] as const;
      }),
    );
    const services = Object.fromEntries(entries);
    const healthy = entries.every(([, s]) => s === "up");
    return c.json({ status: healthy ? "ok" : "degraded", services }, healthy ? 200 : 503);
  });

  app.post(
    "/v1/ingest",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
      const projectId = await deps.resolveProjectId(c.req.raw);
      if (!projectId) return c.json({ error: "unauthorized" }, 401);

      const body = await c.req.json().catch(() => null);
      const parsed = IngestBatch.safeParse(body);
      if (!parsed.success) {
        return c.json({ error: "invalid_batch", issues: parsed.error.issues.slice(0, 20) }, 400);
      }

      // Validate → enqueue → 202. The worker writes spans (CLAUDE.md: heavy work in the worker).
      try {
        await deps.enqueue({ projectId, events: parsed.data.batch, receivedAt: Date.now() });
      } catch (err) {
        console.error("enqueue failed", err);
        return c.json({ error: "unavailable", retry: true }, 503);
      }
      return c.json({ accepted: parsed.data.batch.length }, 202);
    },
  );

  app.post(
    "/v1/experiments",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
      const projectId = await deps.resolveProjectId(c.req.raw);
      if (!projectId) return c.json({ error: "unauthorized" }, 401);
      const parsed = ExperimentUpload.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        return c.json(
          { error: "invalid_experiment", issues: parsed.error.issues.slice(0, 20) },
          400,
        );
      try {
        await deps.enqueueExperiment({ projectId, upload: parsed.data });
      } catch (err) {
        console.error("enqueue failed", err);
        return c.json({ error: "unavailable", retry: true }, 503);
      }
      return c.json({ id: parsed.data.id }, 202);
    },
  );

  app.get("/v1/experiments/latest", async (c) => {
    const projectId = await deps.resolveProjectId(c.req.raw);
    if (!projectId) return c.json({ error: "unauthorized" }, 401);
    const dataset = c.req.query("dataset");
    if (!dataset) return c.json({ error: "dataset query param required" }, 400);
    const exp = await deps.getBaseline(projectId, dataset, c.req.query("branch") || undefined);
    if (!exp) return c.json({ error: "not_found" }, 404);
    return c.json(exp);
  });

  app.get("/v1/datasets/:name", async (c) => {
    const projectId = await deps.resolveProjectId(c.req.raw);
    if (!projectId) return c.json({ error: "unauthorized" }, 401);
    const dataset = await deps.getDataset(projectId, c.req.param("name"));
    if (!dataset) return c.json({ error: "not_found" }, 404);
    return c.json(dataset);
  });

  return app;
}
