import { clip, readApi } from "@/lib/read-api";
import { store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/traces/:traceId/spans/:spanId → one span with input/output (large payloads clipped). */
export const GET = readApi<{ traceId: string; spanId: string }>(
  async (projectId, url, { traceId, spanId }) => {
    const span = await store.getSpan(projectId, traceId, spanId);
    if (!span) return null;
    const full = url.searchParams.get("full") === "1";
    return full ? span : { ...span, input: clip(span.input), output: clip(span.output) };
  },
);
