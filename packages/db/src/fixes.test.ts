import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_DATABASE_URL } from "../test/env.ts";
import { createDb } from "./client.ts";
import {
  createFix,
  diffText,
  fixState,
  getFix,
  lineDiff,
  listFixes,
  proposeFix,
  setFixStatus,
  VERIFY_AFTER_MS,
} from "./fixes.ts";
import { createReplayBatch } from "./replay-batches.ts";
import { issues, organizations, projects } from "./schema.ts";

describe("fix helpers", () => {
  it("proposes a fix only when done, something fixed and nothing broke", () => {
    expect(proposeFix({ fixed: 4, broke: 0, pending: 0 }).ok).toBe(true);
    expect(proposeFix({ fixed: 4, broke: 1, pending: 0 })).toEqual({
      ok: false,
      reason: "It broke 1 run that worked.",
    });
    expect(proposeFix({ fixed: 0, broke: 0, pending: 0 }).ok).toBe(false);
    expect(proposeFix({ fixed: 3, broke: 0, pending: 2 }).ok).toBe(false);
  });

  it("derives verified / recurring from the issue's last run", () => {
    const applied = new Date("2026-12-01T00:00:00Z");
    const before = new Date("2026-11-30T00:00:00Z");
    const f = { status: "applied" as const, appliedAt: applied };
    expect(fixState(f, before, applied.getTime() + 1000)).toBe("applied");
    expect(fixState(f, before, applied.getTime() + VERIFY_AFTER_MS)).toBe("verified");
    expect(fixState(f, new Date(applied.getTime() + 5000), applied.getTime() + 9e9)).toBe(
      "recurring",
    );
    expect(fixState({ status: "proposed", appliedAt: null }, before)).toBe("proposed");
  });

  it("diffs prompts line by line", () => {
    const d = lineDiff(
      "You help.\nBe brief.\nNever guess.",
      "You help.\nAsk for the order id.\nNever guess.",
    );
    expect(d).toEqual([
      { op: " ", text: "You help." },
      { op: "-", text: "Be brief." },
      { op: "+", text: "Ask for the order id." },
      { op: " ", text: "Never guess." },
    ]);
    expect(diffText(d, 0)).toBe("- Be brief.\n+ Ask for the order id.");
    const long = Array.from({ length: 20 }, (_, i) => `l${i}`);
    const changed = [...long];
    changed[10] = "X";
    expect(diffText(lineDiff(long.join("\n"), changed.join("\n")), 1)).toBe(
      "  l9\n- l10\n+ X\n  l11",
    );
    expect(lineDiff("a", "a")).toEqual([{ op: " ", text: "a" }]);
  });
});

const { db, client } = createDb(TEST_DATABASE_URL, { max: 2 });
afterAll(() => client.end());
let pid: string;
let issueId: string;
beforeAll(async () => {
  const [org] = await db
    .insert(organizations)
    .values({ name: "f", slug: `f-${crypto.randomUUID()}` })
    .returning();
  const [p] = await db
    .insert(projects)
    .values({ orgId: org?.id as string, name: "f", slug: "f" })
    .returning();
  pid = p?.id as string;
  const [i] = await db
    .insert(issues)
    .values({
      projectId: pid,
      fingerprint: "fp",
      kind: "error",
      title: "Order lookup fails",
      agent: "support",
      lastSeen: new Date(Date.now() - 3_600_000),
    })
    .returning();
  issueId = i?.id as string;
});

describe("fixes", () => {
  it("creates once per batch, lists with the issue, and tracks status", async () => {
    const batch = await createReplayBatch(db, pid, {
      name: "fix",
      source: `issue:${issueId}`,
      edits: { system: "new" },
      items: [],
    });
    const input = {
      issueId,
      batchId: batch.id,
      datasetId: null,
      edits: { system: "new", model: "claude-sonnet-5-5" },
      before: { system: "old", model: "claude-haiku-5-5" },
      promptVersion: "abcd1234",
      fixed: 4,
      broke: 0,
      total: 5,
    };
    const f = await createFix(db, pid, input);
    const again = await createFix(db, pid, input);
    expect(again.id).toBe(f.id);

    const list = await listFixes(db, pid, { issueId });
    expect(list.map((x) => [x.id, x.issueTitle, x.state])).toEqual([
      [f.id, "Order lookup fails", "proposed"],
    ]);

    expect(
      await setFixStatus(db, pid, f.id, "applied", " https://github.com/acme/api/pull/7 "),
    ).toBe(true);
    const got = await getFix(db, pid, f.id);
    expect(got?.state).toBe("applied");
    expect(got?.note).toBe("https://github.com/acme/api/pull/7");
    expect(got?.appliedAt).toBeInstanceOf(Date);

    // Other projects can't see or change it.
    expect(await getFix(db, crypto.randomUUID(), f.id)).toBeNull();
    expect(await setFixStatus(db, crypto.randomUUID(), f.id, "dismissed")).toBe(false);
    expect(await listFixes(db, pid, { issueId: "nope" })).toEqual([]);
  });
});
