import { limitOf, readApi } from "@/lib/read-api";
import { store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/sessions?days=7&limit=50 */
export const GET = readApi(async (projectId, url) => {
  const days = Math.min(Math.max(Number(url.searchParams.get("days")) || 7, 1), 90);
  const sessions = await store.listSessions(projectId, {
    since: new Date(Date.now() - days * 86_400_000),
    limit: limitOf(url, 50, 500),
  });
  return { sessions };
});
