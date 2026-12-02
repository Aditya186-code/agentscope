export interface Command {
  id: string;
  title: string;
  group: "Search" | "Go to" | "Filters" | "Projects" | "Account";
  /** Extra words that should match, e.g. "expensive" for the cost filter. */
  keywords?: string;
  hint?: string;
  run: () => void | Promise<void>;
}

/**
 * Ranks commands for a query: title prefix > word prefix > substring > keyword.
 * Every query word must match somewhere. Empty query keeps the original order.
 */
export function rankCommands<T extends Pick<Command, "title" | "keywords" | "group">>(
  commands: T[],
  query: string,
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return commands;
  const words = q.split(/\s+/);
  const scored: Array<{ c: T; score: number; i: number }> = [];
  commands.forEach((c, i) => {
    const title = c.title.toLowerCase();
    const hay = `${title} ${c.group.toLowerCase()} ${c.keywords?.toLowerCase() ?? ""}`;
    if (!words.every((w) => hay.includes(w))) return;
    let score = 0;
    if (title.startsWith(q)) score += 100;
    else if (title.split(/\s+/).some((w) => w.startsWith(words[0] ?? ""))) score += 50;
    else if (title.includes(q)) score += 25;
    scored.push({ c, score, i });
  });
  return scored.sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.c);
}
