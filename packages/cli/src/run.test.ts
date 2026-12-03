import { AgentScope } from "@agentscope/sdk";
import { describe, expect, it } from "vitest";
import { type EvalModule, runEval } from "./run.ts";

/** Fake ingest: one dataset, an optional baseline, records uploads. */
function fakeIngest(baselineScores?: number[]) {
  const uploads: { name: string; results: unknown[]; branch?: string }[] = [];
  const items = [
    { id: "i1", input: { q: "2+2" }, expected: "4" },
    { id: "i2", input: { q: "3+3" }, expected: "6" },
  ];
  const fetch = (async (url: string | URL, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url));
    if (u.pathname === "/v1/datasets/math") return Response.json({ id: "d1", name: "math", items });
    if (u.pathname === "/v1/datasets/nope") return new Response("", { status: 404 });
    if (u.pathname === "/v1/experiments/latest")
      return baselineScores
        ? Response.json({
            id: "base1",
            name: "main@abc",
            branch: "main",
            gitSha: "abc",
            results: items.map((it, i) => ({
              itemId: it.id,
              input: it.input,
              output: it.expected,
              scores: { exact: { score: baselineScores[i] } },
            })),
          })
        : new Response("", { status: 404 });
    if (u.pathname === "/v1/experiments" && init?.method === "POST") {
      uploads.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ id: "x" }), { status: 202 });
    }
    if (u.pathname === "/v1/ingest") return new Response("", { status: 202 });
    return new Response("", { status: 500 });
  }) as typeof globalThis.fetch;
  return { fetch, uploads };
}

const deps = (
  mod: EvalModule,
  fetch: typeof globalThis.fetch,
  files: Record<string, string> = {},
) => ({
  importEntry: async () => mod,
  fetch,
  git: { sha: "deadbeefcafe", branch: "feat/x" },
  writeFile: async (p: string, t: string) => {
    files[p] = t;
  },
  log: () => {},
});
const opts = {
  dataset: "math",
  entry: "agent.eval.ts",
  endpoint: "http://ingest.test",
  apiKey: "as_live_test",
};
const add = (input: unknown) => {
  const q = (input as { q: string }).q;
  const [a, b] = q.split("+").map(Number);
  return String((a as number) + (b as number));
};

describe("runEval", () => {
  it("runs, scores (default exact), uploads with git info and passes", async () => {
    const ing = fakeIngest();
    const out = await runEval(opts, deps({ default: async (i) => add(i) }, ing.fetch));
    expect(out.exitCode).toBe(0);
    expect(ing.uploads).toHaveLength(1);
    expect(ing.uploads[0]).toMatchObject({ name: "feat/x@deadbee", branch: "feat/x" });
    expect(ing.uploads[0]?.results).toHaveLength(2);
  });

  it("records the agent's tool spans for tool scorers", async () => {
    const ing = fakeIngest();
    // The user's agent has its own AgentScope instance and opens its own trace.
    const agent = new AgentScope({ enabled: false, debug: false });
    const out = await runEval(
      opts,
      deps(
        {
          default: (input) =>
            agent.trace("calculator", () =>
              agent.span("add", { type: "tool", input }, async () => add(input)),
            ),
          scorers: [
            { type: "tool_called", tool: "add" },
            { type: "tool_sequence", tools: ["add", "add"] },
          ],
        },
        ing.fetch,
      ),
    );
    expect(out.exitCode).toBe(0);
    const results = ing.uploads[0]?.results as { scores: Record<string, { score: number }> }[];
    expect(results.map((r) => r.scores.tool_called?.score)).toEqual([1, 1]);
    expect(results.map((r) => r.scores.tool_sequence?.score)).toEqual([0.5, 0.5]);
  });

  it("fails CI when the score drops vs the baseline and writes the PR summary", async () => {
    const ing = fakeIngest([1, 1]);
    const files: Record<string, string> = {};
    const out = await runEval(
      { ...opts, baseline: "main", failOn: "score<-0.05", summary: "out.md" },
      deps({ default: async () => "4" }, ing.fetch, files), // wrong for 3+3
    );
    expect(out.exitCode).toBe(1);
    expect(out.checks[0]).toMatchObject({ failed: true });
    expect(files["out.md"]).toContain("❌ AgentScope eval failed");
    expect(files["out.md"]).toContain("1 regressed");
  });

  it("validates inputs before running anything", async () => {
    const ing = fakeIngest();
    await expect(runEval({ ...opts, failOn: "speed<1" }, deps({}, ing.fetch))).rejects.toThrow(
      /Bad --fail-on/,
    );
    await expect(runEval(opts, deps({}, ing.fetch))).rejects.toThrow(/must export a function/);
    await expect(
      runEval(opts, deps({ default: add, scorers: [{ type: "regex" }] }, ing.fetch)),
    ).rejects.toThrow(/scorers\[0\]/);
    await expect(
      runEval({ ...opts, dataset: "nope" }, deps({ default: add }, ing.fetch)),
    ).rejects.toThrow(/No dataset named "nope"/);
  });

  it("--no-upload skips the upload; a missing baseline skips baseline rules", async () => {
    const ing = fakeIngest();
    const out = await runEval(
      { ...opts, upload: false, baseline: "main", failOn: "score<-0.05" },
      deps({ default: async (i) => add(i) }, ing.fetch),
    );
    expect(ing.uploads).toHaveLength(0);
    expect(out.checks[0]?.skipped).toBe("no baseline");
    expect(out.exitCode).toBe(0);
  });
});
