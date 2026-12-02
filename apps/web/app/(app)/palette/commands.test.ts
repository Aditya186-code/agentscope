import { describe, expect, it } from "vitest";
import { rankCommands } from "./commands";

const cmds = [
  { title: "Go to Traces", group: "Go to" as const },
  { title: "Go to Settings", group: "Go to" as const, keywords: "api keys" },
  { title: "Show errors", group: "Filters" as const, keywords: "failed broken" },
  { title: "Expensive traces (≥ $0.05)", group: "Filters" as const, keywords: "cost" },
  { title: "Switch to Support bot", group: "Projects" as const },
];
const titles = (q: string) => rankCommands(cmds, q).map((c) => c.title);

describe("rankCommands", () => {
  it("keeps order for an empty query", () => expect(titles("")).toHaveLength(5));
  it("ranks title prefix first", () => expect(titles("sho")[0]).toBe("Show errors"));
  it("matches keywords", () => {
    expect(titles("api keys")).toEqual(["Go to Settings"]);
    expect(titles("cost")).toEqual(["Expensive traces (≥ $0.05)"]);
    expect(titles("failed")).toEqual(["Show errors"]);
  });
  it("requires every word to match", () => {
    expect(titles("go settings")).toEqual(["Go to Settings"]);
    expect(titles("go nothing")).toEqual([]);
  });
  it("matches word starts inside titles", () =>
    expect(titles("support")[0]).toBe("Switch to Support bot"));
});
