import { type AgentScope, getDefaultScope } from "./client.ts";

interface McpCallResult {
  content?: { type?: string; text?: string }[];
  structuredContent?: unknown;
  isError?: boolean;
}
type CallTool = (
  params: { name: string; arguments?: unknown },
  ...rest: unknown[]
) => Promise<unknown>;

/**
 * Records every MCP `client.callTool()` (the official `@modelcontextprotocol/sdk`
 * Client) as a `tool` span: tool name, arguments, result, which server served it,
 * and `isError` results as failed spans. Everything else on the client is untouched.
 */
export function wrapMcpClient<T extends object>(client: T, scope?: AgentScope): T {
  return new Proxy(client, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (prop !== "callTool" || typeof value !== "function") return value;
      const call = value.bind(target) as CallTool;
      return async (params: { name: string; arguments?: unknown }, ...rest: unknown[]) => {
        const s = scope ?? getDefaultScope();
        if (!s) return call(params, ...rest);
        let server: string | undefined;
        try {
          server = (
            target as { getServerVersion?: () => { name?: string } | undefined }
          ).getServerVersion?.()?.name;
        } catch {}
        return s
          .span(
            params?.name || "mcp tool",
            {
              type: "tool",
              input: params?.arguments ?? {},
              attributes: {
                "mcp.method": "tools/call",
                ...(server ? { "mcp.server": server } : {}),
              },
            },
            async (span) => {
              const res = (await call(params, ...rest)) as McpCallResult;
              span.set({ output: res?.structuredContent ?? res?.content ?? res });
              if (res?.isError) {
                const text = res.content
                  ?.map((c) => c.text ?? "")
                  .join(" ")
                  .trim();
                // Tool-level errors don't throw in MCP; mark the span failed but return normally.
                throw Object.assign(new Error(text || "MCP tool returned isError"), {
                  __mcpResult: res,
                });
              }
              return res;
            },
          )
          .catch((err: Error & { __mcpResult?: unknown }) => {
            if (err?.__mcpResult) return err.__mcpResult;
            throw err;
          });
      };
    },
  });
}
