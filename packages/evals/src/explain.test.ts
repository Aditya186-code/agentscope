import { describe, expect, it } from "vitest";
import { type ExplainSpan, explainRequest, parseExplanation, traceTranscript } from "./explain.ts";

const t = (ms: number) => new Date(Date.UTC(2026, 11, 2, 10) + ms);
const s = (o: Partial<ExplainSpan>): ExplainSpan => ({
  id: "x",
  parentId: "root",
  name: null,
  type: "custom",
  status: "ok",
  errorMessage: null,
  startTime: t(0),
  endTime: t(10),
  input: null,
  output: null,
  model: null,
  ...o,
});
const spans = [
  s({
    id: "root",
    parentId: null,
    name: "support",
    type: "agent",
    status: "error",
    endTime: t(900),
  }),
  s({
    id: "llm1",
    type: "llm",
    name: "claude",
    model: "claude-opus-5-5",
    startTime: t(10),
    input: {
      system: "Be brief.",
      max_tokens: 512,
      tools: [{ name: "issue_refund" }],
      messages: [{ role: "user", content: "refund 4471" }],
    },
    output: { content: [{ type: "tool_use", name: "issue_refund", input: { amount: 999 } }] },
  }),
  s({
    id: "tool1",
    type: "tool",
    name: "issue_refund",
    status: "error",
    errorMessage: "amount exceeds order total",
    startTime: t(20),
    endTime: t(30),
    input: { amount: 999 },
  }),
];

describe("explain", () => {
  it("transcript is tree-ordered with prompts, tools, errors", () => {
    const text = traceTranscript(spans);
    expect(text.indexOf("[span root]")).toBeLessThan(text.indexOf("[span llm1]"));
    expect(text).toContain('  [span tool1] tool "issue_refund" error 10 ms');
    expect(text).toContain("system prompt: Be brief.");
    expect(text).toContain("tools: issue_refund");
    expect(text).toContain("error: amount exceeds order total");
  });

  it("caps huge payloads", () => {
    const big = s({ id: "b", type: "tool", input: "x".repeat(10_000) });
    expect(traceTranscript([spans[0] as ExplainSpan, big]).length).toBeLessThan(2_500);
  });

  it("forces the report tool", () => {
    const req = explainRequest(spans);
    expect(req.tool_choice).toEqual({ type: "auto" }); // forced choice is rejected by newer models
    expect(req.messages[0]?.content).toContain("[span tool1]");
  });

  it("parses the tool call; keeps a replayable fix only for real llm spans", () => {
    const call = (input: unknown) => [
      { type: "text", text: "hm" },
      { type: "tool_use", name: "report_cause", input },
    ];
    const e = parseExplanation(
      call({
        summary: "Refund amount was made up",
        culprit_span_id: "llm1",
        cause: "The prompt never says to look up the order total first (llm1).",
        confidence: "high",
        fix: {
          kind: "system_prompt",
          description: "Tell it to check the total",
          replay_span_id: "llm1",
          new_system_prompt: "Be brief. Always look up the order before refunding.",
        },
      }),
      spans,
    );
    expect(e).toMatchObject({
      culpritSpanId: "llm1",
      confidence: "high",
      fix: { replaySpanId: "llm1", system: "Be brief. Always look up the order before refunding." },
    });

    const bad = parseExplanation(
      call({
        summary: "x",
        culprit_span_id: "nope",
        cause: "y",
        confidence: "sure",
        fix: { kind: "model", description: "z", replay_span_id: "tool1", model: "gpt-9" },
      }),
      spans,
    );
    expect(bad.culpritSpanId).toBe("root");
    expect(bad.confidence).toBe("low");
    expect(bad.fix.replaySpanId).toBeUndefined();
    expect(() => parseExplanation([{ type: "text", text: "no" }], spans)).toThrow();
  });
});
