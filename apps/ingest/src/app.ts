import type { SpanStore } from "@agentscope/db";
import { IngestBatch } from "@agentscope/schema";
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
  store: Pick<SpanStore, "writeEvents">;
  /** Maps a request to a project id (via its API key), or null if unauthorized. */
  resolveProjectId: (req: Request) => Promise<string | null>;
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

      // Week 3: enqueue to the worker instead of writing inline.
      const spans = await deps.store.writeEvents(projectId, parsed.data.batch);
      return c.json({ accepted: parsed.data.batch.length, spans }, 202);
    },
  );

  return app;
}
