import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** The bundled Claude Code skill (packages/cli/skill/SKILL.md). */
export const SKILL_SOURCE = new URL("../skill/SKILL.md", import.meta.url);

/**
 * Copies the skill to `<base>/.claude/skills/agentscope/SKILL.md`, where base is the project
 * directory (default; `INIT_CWD` when run through `pnpm --dir`) or the home directory (`--user`). Returns the written path.
 */
export async function installSkill(opts: { user?: boolean; cwd?: string; home?: string } = {}) {
  const base = opts.user
    ? (opts.home ?? homedir())
    : (opts.cwd ?? process.env.INIT_CWD ?? process.cwd());
  const dir = join(base, ".claude", "skills", "agentscope");
  await mkdir(dir, { recursive: true });
  const path = join(dir, "SKILL.md");
  await writeFile(path, await readFile(SKILL_SOURCE, "utf8"));
  return path;
}
