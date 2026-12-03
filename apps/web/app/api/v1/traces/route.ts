import { parseFilters } from "@/lib/filters";
import { limitOf, readApi } from "@/lib/read-api";
import { store } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/v1/traces?q=&status=&name=&model=&tag=&user=&session=&range=&cost=&dur=&limit=&cursor= */
export const GET = readApi(async (projectId, url) => {
  const { db: filters } = parseFilters(Object.fromEntries(url.searchParams));
  const page = await store.listTraces(projectId, {
    filters,
    limit: limitOf(url, 50, 200),
    cursor: url.searchParams.get("cursor"),
  });
  return page;
});
