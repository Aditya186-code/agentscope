import "server-only";
import { authSchema, provisionWorkspace } from "@agentscope/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { db } from "./server";

export const githubEnabled = Boolean(
  process.env.GITHUB_CLIENT_ID && process.env.GITHUB_CLIENT_SECRET,
);

/** Self-hosted installs can close sign-up after the team has joined (`AGENTSCOPE_DISABLE_SIGNUP=true`). */
export const signupEnabled = process.env.AGENTSCOPE_DISABLE_SIGNUP !== "true";

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg", schema: authSchema }),
  emailAndPassword: { enabled: true, minPasswordLength: 8, disableSignUp: !signupEnabled },
  // GitHub sign-in turns on when both env vars are set (see docs/SETUP.md).
  socialProviders: githubEnabled
    ? {
        github: {
          clientId: process.env.GITHUB_CLIENT_ID as string,
          clientSecret: process.env.GITHUB_CLIENT_SECRET as string,
          disableImplicitSignUp: !signupEnabled,
        },
      }
    : {},
  session: {
    // Signed session cookie is trusted for 5 min, so most page loads skip the session query.
    cookieCache: { enabled: true, maxAge: 5 * 60 },
  },
  databaseHooks: {
    user: {
      create: {
        // Local installs: the first person to sign up takes over the seeded "dev" org (and its traces).
        after: async (user) => {
          await provisionWorkspace(db, user, { claimOrgSlug: "dev" });
        },
      },
    },
  },
  plugins: [nextCookies()],
});
