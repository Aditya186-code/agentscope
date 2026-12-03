import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { TOOLS } from "./mcp.ts";
import { installSkill, SKILL_SOURCE } from "./skill.ts";

const dir = await mkdtemp(join(tmpdir(), "as-skill-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

describe("skill", () => {
  it("has frontmatter and names every MCP tool", async () => {
    const text = await readFile(SKILL_SOURCE, "utf8");
    expect(text).toMatch(/^---\nname: agentscope\ndescription: .{50,}\n---\n/);
    for (const t of TOOLS) expect(text).toContain(t.name);
  });

  it("installs into the project or the home directory", async () => {
    const p = await installSkill({ cwd: join(dir, "proj") });
    expect(p).toBe(join(dir, "proj", ".claude", "skills", "agentscope", "SKILL.md"));
    expect(await readFile(p, "utf8")).toContain("# Debugging an agent with AgentScope");
    const u = await installSkill({ user: true, home: join(dir, "home") });
    expect(u).toBe(join(dir, "home", ".claude", "skills", "agentscope", "SKILL.md"));
  });
});
