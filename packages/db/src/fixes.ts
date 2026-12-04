import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./client.ts";
import { fixes, issues } from "./schema.ts";

export type Fix = typeof fixes.$inferSelect;
export type FixStatus = Fix["status"];
/** What the UI shows: the stored status, refined by what the issue did since. */
export type FixState = "proposed" | "applied" | "verified" | "recurring" | "dismissed";

/** An applied fix is verified once its issue has gone this long without a new run. */
export const VERIFY_AFTER_MS = 24 * 3_600_000;

/** A batch result is a proven fix when it fixed at least one run, broke none and is done. */
export function proposeFix(c: { fixed: number; broke: number; pending: number }): {
  ok: boolean;
  reason: string;
} {
  if (c.pending > 0) return { ok: false, reason: "Some replays are still running." };
  if (c.broke > 0)
    return { ok: false, reason: `It broke ${c.broke} run${c.broke === 1 ? "" : "s"} that worked.` };
  if (c.fixed === 0) return { ok: false, reason: "It didn't fix any failed run." };
  return { ok: true, reason: "" };
}

export function fixState(
  f: Pick<Fix, "status" | "appliedAt">,
  issueLastSeen: Date,
  now = Date.now(),
): FixState {
  if (f.status !== "applied" || !f.appliedAt) return f.status;
  if (issueLastSeen.getTime() > f.appliedAt.getTime()) return "recurring";
  return now - f.appliedAt.getTime() >= VERIFY_AFTER_MS ? "verified" : "applied";
}

export const FIX_STATES: Record<FixState, { label: string; explain: string }> = {
  proposed: { label: "Proposed", explain: "Proven on replays; not in the code yet." },
  applied: { label: "Applied", explain: "In the code; waiting for a day without new runs." },
  verified: { label: "Verified", explain: "No new runs of the issue since it was applied." },
  recurring: { label: "Still happening", explain: "The issue had new runs after it was applied." },
  dismissed: { label: "Dismissed", explain: "Not going to ship." },
};

/** The one-liner that hands a fix to Claude Code (the AgentScope skill knows it). */
export const fixCommand = (id: string) => `claude "apply AgentScope fix ${id}"`;

export type DiffLine = { op: " " | "+" | "-"; text: string };

/**
 * Line diff (LCS). Big inputs (> 4M cells) fall back to "all removed, all added" so a
 * huge prompt can't stall a request.
 */
export function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split("\n");
  const y = b.split("\n");
  if (a === b) return x.map((text) => ({ op: " ", text }));
  if (x.length * y.length > 4_000_000)
    return [
      ...x.map((text) => ({ op: "-" as const, text })),
      ...y.map((text) => ({ op: "+" as const, text })),
    ];
  const n = x.length;
  const m = y.length;
  const w = m + 1;
  const L = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      L[i * w + j] =
        x[i] === y[j]
          ? (L[(i + 1) * w + j + 1] as number) + 1
          : Math.max(L[(i + 1) * w + j] as number, L[i * w + j + 1] as number);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ op: " ", text: x[i] as string });
      i++;
      j++;
    } else if ((L[(i + 1) * w + j] as number) >= (L[i * w + j + 1] as number))
      out.push({ op: "-", text: x[i++] as string });
    else out.push({ op: "+", text: y[j++] as string });
  }
  while (i < n) out.push({ op: "-", text: x[i++] as string });
  while (j < m) out.push({ op: "+", text: y[j++] as string });
  return out;
}

/** Unified-diff text (only changed lines plus `context` lines around them). */
export function diffText(lines: DiffLine[], context = 2): string {
  const keep = new Set<number>();
  lines.forEach((l, i) => {
    if (l.op === " ") return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++)
      keep.add(k);
  });
  const out: string[] = [];
  let last = -1;
  for (const i of [...keep].sort((a, b) => a - b)) {
    if (last >= 0 && i > last + 1) out.push("…");
    const l = lines[i] as DiffLine;
    out.push(`${l.op} ${l.text}`);
    last = i;
  }
  return out.join("\n");
}

export async function createFix(
  db: Db,
  projectId: string,
  f: Pick<
    Fix,
    | "issueId"
    | "batchId"
    | "datasetId"
    | "edits"
    | "before"
    | "promptVersion"
    | "fixed"
    | "broke"
    | "total"
  >,
): Promise<Fix> {
  const [row] = await db
    .insert(fixes)
    .values({ ...f, projectId })
    .onConflictDoNothing({ target: fixes.batchId })
    .returning();
  if (row) return row;
  // Already shipped from this batch: return that one.
  const [existing] = await db
    .select()
    .from(fixes)
    .where(and(eq(fixes.projectId, projectId), eq(fixes.batchId, f.batchId as string)));
  if (!existing) throw new Error("failed to create fix");
  return existing;
}

const withIssue = {
  fix: fixes,
  issueTitle: issues.title,
  issueKind: issues.kind,
  issueAgent: issues.agent,
  issueLastSeen: issues.lastSeen,
  issueStatus: issues.status,
};

export type FixWithIssue = Fix & {
  issueTitle: string;
  issueKind: string;
  issueAgent: string;
  issueLastSeen: Date;
  issueStatus: string;
  state: FixState;
};

const flatten = (r: {
  fix: Fix;
  issueTitle: string;
  issueKind: string;
  issueAgent: string;
  issueLastSeen: Date;
  issueStatus: string;
}): FixWithIssue => ({
  ...r.fix,
  issueTitle: r.issueTitle,
  issueKind: r.issueKind,
  issueAgent: r.issueAgent,
  issueLastSeen: r.issueLastSeen,
  issueStatus: r.issueStatus,
  state: fixState(r.fix, r.issueLastSeen),
});

export async function listFixes(
  db: Db,
  projectId: string,
  o: { issueId?: string; limit?: number } = {},
): Promise<FixWithIssue[]> {
  if (o.issueId && !/^[0-9a-f-]{36}$/i.test(o.issueId)) return [];
  const rows = await db
    .select(withIssue)
    .from(fixes)
    .innerJoin(issues, eq(issues.id, fixes.issueId))
    .where(
      and(eq(fixes.projectId, projectId), o.issueId ? eq(fixes.issueId, o.issueId) : undefined),
    )
    .orderBy(desc(fixes.createdAt))
    .limit(Math.min(Math.max(o.limit ?? 50, 1), 200));
  return rows.map(flatten);
}

export async function getFix(db: Db, projectId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select(withIssue)
    .from(fixes)
    .innerJoin(issues, eq(issues.id, fixes.issueId))
    .where(and(eq(fixes.projectId, projectId), eq(fixes.id, id)));
  return row ? flatten(row) : null;
}

/** Marks a fix applied (with an optional PR link / note), dismissed, or back to proposed. */
export async function setFixStatus(
  db: Db,
  projectId: string,
  id: string,
  status: FixStatus,
  note?: string,
): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const rows = await db
    .update(fixes)
    .set({
      status,
      appliedAt: status === "applied" ? new Date() : null,
      ...(note !== undefined ? { note: note.trim().slice(0, 500) || null } : {}),
    })
    .where(and(eq(fixes.projectId, projectId), eq(fixes.id, id)))
    .returning({ id: fixes.id });
  return rows.length > 0;
}

/** The fix shipped from a batch, if any. */
export async function fixForBatch(db: Db, projectId: string, batchId: string) {
  const [row] = await db
    .select({ id: fixes.id, issueId: fixes.issueId, status: fixes.status })
    .from(fixes)
    .where(and(eq(fixes.projectId, projectId), eq(fixes.batchId, batchId)));
  return row ?? null;
}
