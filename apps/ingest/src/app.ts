import { gunzipSync } from "node:zlib";
import type { ExperimentJob, FeedbackJob, IngestJob } from "@agentscope/queue";
import { ExperimentUpload, FeedbackInput, IngestBatch } from "@agentscope/schema";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { mapOtlp } from "./otlp/map.ts";
import { decodeTraceRequest } from "./otlp/protobuf.ts";
import type { ExportTraceServiceRequest } from "./otlp/types.ts";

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
  /** Hands end-user feedback to the worker. */
  enqueueFeedback: (job: FeedbackJob) => Promise<void>;
  /** Like resolveProjectId, for keys allowed to send feedback (feedback or ingest scope). */
  resolveFeedbackProjectId: (req: Request) => Promise<string | null>;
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

  // End-user feedback, usually straight from the customer's browser with a public
  // feedback-scoped key (it can do nothing else), so CORS is open and there are no cookies.
  app.use(
    "/v1/feedback",
    cors({
      origin: "*",
      allowMethods: ["POST", "OPTIONS"],
      allowHeaders: ["authorization", "content-type"],
      maxAge: 86_400,
    }),
  );
  app.post(
    "/v1/feedback",
    bodyLimit({
      maxSize: 16 * 1024,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
      const projectId = await deps.resolveFeedbackProjectId(c.req.raw);
      if (!projectId) return c.json({ error: "unauthorized" }, 401);
      const parsed = FeedbackInput.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success)
        return c.json({ error: "invalid_feedback", issues: parsed.error.issues.slice(0, 10) }, 400);
      try {
        await deps.enqueueFeedback({ projectId, feedback: parsed.data, receivedAt: Date.now() });
      } catch (err) {
        console.error("enqueue failed", err);
        return c.json({ error: "unavailable", retry: true }, 503);
      }
      return c.json({ accepted: 1 }, 202);
    },
  );

  // OpenTelemetry: OTLP/HTTP traces (protobuf or JSON, optionally gzip). Point an
  // OTel exporter at <ingest>/v1/traces with "Authorization: Bearer <key>".
  app.post(
    "/v1/traces",
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => c.json({ error: "payload_too_large" }, 413),
    }),
    async (c) => {
      const projectId = await deps.resolveProjectId(c.req.raw);
      if (!projectId) return c.json({ error: "unauthorized" }, 401);
      const type = c.req.header("content-type") ?? "";
      const proto = type.includes("protobuf");
      let body: Uint8Array = new Uint8Array(await c.req.arrayBuffer());
      let req: ExportTraceServiceRequest;
      try {
        if (c.req.header("content-encoding") === "gzip")
          body = gunzipSync(body, { maxOutputLength: 4 * MAX_BODY_BYTES });
        req = proto ? decodeTraceRequest(body) : JSON.parse(new TextDecoder().decode(body));
      } catch (err) {
        return c.json({ error: "invalid_otlp", message: String(err).slice(0, 200) }, 400);
      }
      const { events, rejected } = mapOtlp(req);
      try {
        for (let i = 0; i < events.length; i += 1000)
          await deps.enqueue({
            projectId,
            events: events.slice(i, i + 1000),
            receivedAt: Date.now(),
          });
      } catch (err) {
        console.error("enqueue failed", err);
        return c.json({ error: "unavailable", retry: true }, 503);
      }
      // ExportTraceServiceResponse: empty on full success.
      if (proto) return c.body(null, 200, { "content-type": "application/x-protobuf" });
      return c.json(
        rejected
          ? {
              partialSuccess: {
                rejectedSpans: rejected,
                errorMessage: "spans without ids or start time",
              },
            }
          : {},
        200,
      );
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
