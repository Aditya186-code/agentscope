import { DatasetItemInput } from "@agentscope/schema";

export * from "./eval-format";

export const MAX_IMPORT_LINES = 10_000;

/** Parses JSONL into dataset items; bad lines are reported, not fatal. */
export function parseJsonl(text: string): {
  items: DatasetItemInput[];
  errors: string[];
} {
  const items: DatasetItemInput[] = [];
  const errors: string[] = [];
  const lines = text.split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (!line.trim()) continue;
    if (items.length >= MAX_IMPORT_LINES) {
      errors.push(`Stopped at ${MAX_IMPORT_LINES.toLocaleString()} items`);
      break;
    }
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      errors.push(`Line ${i + 1}: not valid JSON`);
      continue;
    }
    const parsed = DatasetItemInput.safeParse(value);
    if (parsed.success) items.push(parsed.data);
    else errors.push(`Line ${i + 1}: needs an "input" field`);
  }
  return { items, errors };
}
