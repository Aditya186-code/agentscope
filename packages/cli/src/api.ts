import type { ExperimentResult, ExperimentUpload } from "@agentscope/schema";

export interface DatasetResponse {
  id: string;
  name: string;
  items: { id: string; input: unknown; expected: unknown }[];
}

export interface BaselineResponse {
  id: string;
  name: string;
  branch: string | null;
  gitSha: string | null;
  results: ExperimentResult[];
}

/** Tiny client for the ingest API the CLI needs. */
export function createApi(o: { endpoint: string; apiKey: string; fetch?: typeof fetch }) {
  const f = o.fetch ?? fetch;
  const base = o.endpoint.replace(/\/$/, "");
  const headers = { authorization: `Bearer ${o.apiKey}`, "content-type": "application/json" };
  const fail = async (what: string, res: Response) => {
    const body = await res.text().catch(() => "");
    const hint =
      res.status === 401
        ? " (check AGENTSCOPE_API_KEY)"
        : res.status === 404
          ? ""
          : ` ${body.slice(0, 300)}`;
    return new Error(`${what}: HTTP ${res.status}${hint}`);
  };
  return {
    async dataset(name: string): Promise<DatasetResponse> {
      const res = await f(`${base}/v1/datasets/${encodeURIComponent(name)}`, { headers });
      if (res.status === 404) throw new Error(`No dataset named "${name}" in this project.`);
      if (!res.ok) throw await fail(`Fetching dataset "${name}"`, res);
      return (await res.json()) as DatasetResponse;
    },
    async baseline(dataset: string, branch?: string): Promise<BaselineResponse | null> {
      const q = new URLSearchParams({ dataset, ...(branch ? { branch } : {}) });
      const res = await f(`${base}/v1/experiments/latest?${q}`, { headers });
      if (res.status === 404) return null;
      if (!res.ok) throw await fail("Fetching the baseline", res);
      return (await res.json()) as BaselineResponse;
    },
    async upload(exp: ExperimentUpload): Promise<void> {
      // Retries are safe: the experiment id makes the upload idempotent.
      for (let attempt = 0; ; attempt++) {
        const res = await f(`${base}/v1/experiments`, {
          method: "POST",
          headers,
          body: JSON.stringify(exp),
        }).catch((err: Error) => err);
        if (!(res instanceof Error) && res.status === 202) return;
        if (attempt >= 2 || (!(res instanceof Error) && res.status < 500))
          throw res instanceof Error ? res : await fail("Uploading the experiment", res);
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      }
    },
  };
}
