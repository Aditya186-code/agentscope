/** The system prompt text of an LLM request (Anthropic / OpenAI chat / Responses). Client-safe. */
export function systemText(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  const o = input as Record<string, unknown>;
  const text = (v: unknown): string =>
    typeof v === "string"
      ? v
      : Array.isArray(v)
        ? v.map((b) => (b && typeof b === "object" && "text" in b ? String(b.text) : "")).join("\n")
        : "";
  const parts: string[] = [];
  if (o.system !== undefined) parts.push(text(o.system));
  if (typeof o.instructions === "string") parts.push(o.instructions);
  if (Array.isArray(o.messages))
    for (const m of o.messages)
      if (
        m &&
        typeof m === "object" &&
        ["system", "developer"].includes((m as { role?: string }).role ?? "")
      )
        parts.push(text((m as { content?: unknown }).content));
  return parts.join("\n").trim();
}

/** Tool names of an LLM request. */
export function toolNames(input: unknown): string[] {
  const tools = (input as { tools?: unknown } | null)?.tools;
  if (!Array.isArray(tools)) return [];
  return tools
    .map((t) => {
      const fn = (t as { function?: { name?: unknown } })?.function ?? t;
      return typeof (fn as { name?: unknown })?.name === "string"
        ? (fn as { name: string }).name
        : "";
    })
    .filter(Boolean);
}
