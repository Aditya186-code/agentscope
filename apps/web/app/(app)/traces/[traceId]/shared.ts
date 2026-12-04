/** Shared by the trace page (server) and its client parts: span colours and the view cookie. */
/** Span type → its colour class (matches the --agent/--llm/... tokens). */
export const TYPE_COLOR: Record<string, string> = {
  agent: "bg-agent",
  llm: "bg-llm",
  tool: "bg-tool",
  retrieval: "bg-retrieval",
  custom: "bg-custom",
};

/** Trace page views. Plain module: the server page reads the cookie too. */
export type View = "transcript" | "tree";
/** Cookie, so the server renders the remembered view first (no flash). */
export const VIEW_COOKIE = "as_trace_view";
