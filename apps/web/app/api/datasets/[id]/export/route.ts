import { getDataset, listDatasetItems, toJsonl } from "@agentscope/db";
import { db } from "@/lib/server";
import { getContext } from "@/lib/session";

/** Download a dataset as JSONL: {"input":…,"expected":…} per line. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const app = await getContext();
  if (!app) return Response.json({ error: "unauthorized" }, { status: 401 });
  const dataset = await getDataset(db, app.project.projectId, id);
  if (!dataset) return Response.json({ error: "not_found" }, { status: 404 });
  const items = await listDatasetItems(db, app.project.projectId, id, 100_000);
  const file = `${dataset.name.replace(/[^\w.-]+/g, "_")}.jsonl`;
  return new Response(`${toJsonl(items)}\n`, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "content-disposition": `attachment; filename="${file}"`,
    },
  });
}
