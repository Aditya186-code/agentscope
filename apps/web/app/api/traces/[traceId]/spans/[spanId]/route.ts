import { store } from "@/lib/server";
import { getContext } from "@/lib/session";

/** Full span with input/output. Loaded only when a span is selected. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ traceId: string; spanId: string }> },
) {
  const { traceId, spanId } = await ctx.params;
  const app = await getContext();
  if (!app) return Response.json({ error: "unauthorized" }, { status: 401 });
  const span = await store.getSpan(app.project.projectId, traceId, spanId);
  if (!span) return Response.json({ error: "not_found" }, { status: 404 });
  return Response.json({
    id: span.id,
    input: span.input,
    output: span.output,
    attributes: span.attributes,
  });
}
