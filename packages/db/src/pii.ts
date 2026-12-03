import type { IngestEvent } from "@agentscope/schema";
import { eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { projects } from "./schema.ts";

/**
 * Server-side PII masking (Settings → Privacy). One regex pass per string; each match is
 * replaced by a label like `[email]` so the trace still reads naturally.
 *
 * Deliberately conservative: a masked value can't be recovered, so patterns only match
 * shapes that are almost never anything else (card numbers must pass Luhn, phones need
 * separators or a leading +, secrets need a known prefix).
 */

const PATTERNS: [label: string, source: string][] = [
  // Secrets first: a key can contain digit runs that look like other things.
  ["secret", String.raw`\bsk-[A-Za-z0-9_-]{20,}`], // Anthropic (sk-ant-…), OpenAI
  ["secret", String.raw`\bAKIA[0-9A-Z]{16}\b`], // AWS access key id
  ["secret", String.raw`\bgh[pousr]_[A-Za-z0-9]{36,}\b`], // GitHub
  ["secret", String.raw`\bxox[abprs]-[A-Za-z0-9-]{10,}`], // Slack
  ["secret", String.raw`\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}`], // JWT
  ["secret", String.raw`\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*`],
  ["email", String.raw`\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b`],
  ["card", String.raw`\b\d(?:[ -]?\d){12,18}\b`], // checked with Luhn below
  ["ssn", String.raw`\b\d{3}-\d{2}-\d{4}\b`],
  // International (+ prefix, any grouping; 8–15 digits checked below) or US-style 415-555-0123.
  [
    "phone",
    String.raw`\+\d{1,3}(?:[\s.-]?\(?\d{1,5}\)?){1,5}\b|\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b`,
  ],
];

const RE = new RegExp(PATTERNS.map(([, s]) => `(${s})`).join("|"), "g");
const LABELS = PATTERNS.map(([l]) => `[${l}]`);

function luhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function maskString(s: string): string {
  // Cheap pre-check: every pattern needs a digit, an @, or a known secret prefix.
  if (!/[\d@]|sk-|eyJ|Bearer|xox|AKIA|gh[pousr]_/.test(s)) return s;
  return s.replace(RE, (match, ...groups: unknown[]) => {
    const i = groups.findIndex((g, j) => j < LABELS.length && g !== undefined);
    const label = LABELS[i];
    if (!label) return match;
    if (label === "[card]" && !luhn(match.replace(/\D/g, ""))) return match;
    if (label === "[phone]") {
      const n = match.replace(/\D/g, "").length;
      if (n < 8 || n > 15) return match;
    }
    return label;
  });
}

/** Masks PII in every string of a JSON-like value (keys are left alone). Never throws. */
export function redactPii<T>(value: T): T {
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === "string") return maskString(v);
    if (depth > 64 || v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = walk(x, depth + 1);
    return out;
  };
  try {
    return walk(value, 0) as T;
  } catch {
    return value;
  }
}

/** Masks the free-text parts of ingest events: inputs, outputs and error messages. */
export function redactEvents(events: IngestEvent[]): IngestEvent[] {
  return events.map((e) => {
    if (e.type === "span-start")
      return e.span.input === undefined
        ? e
        : { ...e, span: { ...e.span, input: redactPii(e.span.input) } };
    const span = { ...e.span };
    if (span.output !== undefined) span.output = redactPii(span.output);
    if (span.errorMessage !== undefined) span.errorMessage = redactPii(span.errorMessage);
    return { ...e, span };
  });
}

export async function projectRedactsPii(db: Db, projectId: string): Promise<boolean> {
  const [row] = await db
    .select({ on: projects.redactPii })
    .from(projects)
    .where(eq(projects.id, projectId));
  return row?.on ?? false;
}

export async function setProjectRedactPii(db: Db, projectId: string, on: boolean) {
  await db.update(projects).set({ redactPii: on }).where(eq(projects.id, projectId));
}
