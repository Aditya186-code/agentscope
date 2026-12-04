import { describe, expect, it } from "vitest";
import {
  fmtDelta,
  fmtScore,
  parseJsonl,
  parseLoose,
  previousRuns,
  scoreTone,
  toEditable,
} from "./evals";

describe("eval helpers", () => {
  it("parseLoose: JSON when valid, text otherwise, empty → undefined", () => {
    expect(parseLoose('{"a":1}')).toEqual({ a: 1 });
    expect(parseLoose("where is it?")).toBe("where is it?");
    expect(parseLoose("  ")).toBeUndefined();
    expect(toEditable({ a: 1 })).toBe('{\n  "a": 1\n}');
  });
  it("parseJsonl keeps good lines and reports bad ones", () => {
    const { items, errors } = parseJsonl(
      '{"input":"a","expected":"b"}\n\nnot json\n{"expected":1}\n',
    );
    expect(items).toEqual([{ input: "a", expected: "b" }]);
    expect(errors).toEqual(["Line 3: not valid JSON", 'Line 4: needs an "input" field']);
  });
  it("formats scores and deltas", () => {
    expect(fmtScore(0.756)).toBe("76%");
    expect(fmtScore(null)).toBe("—");
    expect(scoreTone(1)).toBe("text-ok");
    expect(scoreTone(0)).toBe("text-error");
    expect(scoreTone(0.5)).toBe("text-warn");
    expect(fmtDelta(-0.25)).toBe("−25");
    expect(fmtDelta(0)).toBe("±0");
  });
});

describe("previousRuns", () => {
  it("links each experiment to the previous one on the same dataset", () => {
    const m = previousRuns([
      { id: "c", datasetId: "d1", createdAt: "2026-12-03" },
      { id: "x", datasetId: "d2", createdAt: "2026-12-02" },
      { id: "a", datasetId: "d1", createdAt: "2026-12-01" },
      { id: "b", datasetId: "d1", createdAt: "2026-12-02" },
      { id: "n", datasetId: null, createdAt: "2026-12-04" },
    ]);
    expect(Object.fromEntries(m)).toEqual({ b: "a", c: "b" });
  });
});
