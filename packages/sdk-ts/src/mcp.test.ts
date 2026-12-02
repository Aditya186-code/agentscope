import { describe, expect, it } from "vitest";
import { AgentScope } from "./client.ts";
import { wrapMcpClient } from "./mcp.ts";

function scopeWithSink() {
  const events: { type: string; span: Record<string, unknown> }[] = [];
  const scope = new AgentScope({
    apiKey: "as_live_test",
    fetch: async (_u, init) => {
      events.push(...JSON.parse(String(init?.body)).batch);
      return new Response(null, { status: 202 });
    },
  });
  return { scope, events };
}

const fakeClient = () => ({
  getServerVersion: () => ({ name: "weather-server", version: "1.0.0" }),
  callTool: async (p: { name: string; arguments?: Record<string, unknown> }) =>
    p.name === "broken"
      ? { isError: true, content: [{ type: "text", text: "city not found" }] }
      : { content: [{ type: "text", text: `sunny in ${p.arguments?.city}` }] },
  listTools: async () => ({ tools: [] }),
});

describe("wrapMcpClient", () => {
  it("records tool calls with server, args and result; isError marks the span failed", async () => {
    const { scope, events } = scopeWithSink();
    const client = wrapMcpClient(fakeClient(), scope);
    const ok = await scope.trace("agent", () =>
      client.callTool({ name: "forecast", arguments: { city: "Oslo" } }),
    );
    const bad = await client.callTool({ name: "broken", arguments: {} });
    await client.listTools();
    await scope.flush();
    expect(ok).toEqual({ content: [{ type: "text", text: "sunny in Oslo" }] });
    expect(bad).toMatchObject({ isError: true }); // returned, not thrown
    const starts = events.filter((e) => e.type === "span-start").map((e) => e.span);
    const ends = events.filter((e) => e.type === "span-end").map((e) => e.span);
    const tool = starts.find((s) => s.name === "forecast");
    expect(tool).toMatchObject({
      type: "tool",
      input: { city: "Oslo" },
      attributes: { "mcp.server": "weather-server", "mcp.method": "tools/call" },
    });
    expect(tool?.parentId).toBe(starts.find((s) => s.name === "agent")?.id);
    expect(ends.find((e) => e.id === tool?.id)).toMatchObject({
      status: "ok",
      output: [{ type: "text", text: "sunny in Oslo" }],
    });
    const brokenId = starts.find((s) => s.name === "broken")?.id;
    expect(ends.find((e) => e.id === brokenId)).toMatchObject({ status: "error" });
    expect(String(ends.find((e) => e.id === brokenId)?.errorMessage)).toContain("city not found");
  });
});
