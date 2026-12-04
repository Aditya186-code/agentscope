import type { TraceEnv } from "@agentscope/db";
import { cookies } from "next/headers";

/** Which runs the dashboard shows: production (default), eval runs only, or all. */
export const ENV_COOKIE = "as_env";
export type EnvChoice = "prod" | "eval" | "all";
export const ENV_CHOICES: { value: EnvChoice; label: string }[] = [
  { value: "prod", label: "Production" },
  { value: "eval", label: "Evals" },
  { value: "all", label: "All" },
];

export const parseEnv = (v: string | undefined | null): EnvChoice =>
  v === "eval" || v === "all" ? v : "prod";

/** The selected environment as a store filter (undefined = everything). */
export const toStoreEnv = (c: EnvChoice): TraceEnv | undefined => (c === "all" ? undefined : c);

export async function getEnv(): Promise<EnvChoice> {
  return parseEnv((await cookies()).get(ENV_COOKIE)?.value);
}
