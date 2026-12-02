# Week 2 · Day 1 — Login and workspaces

**Goal:** the dashboard needs an account, and every account sees only its own traces.

## Week 2 plan

| Day   | Work                                                                                                                | Done when                                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **1** | Login (email + password), auto-created workspace, protected pages                                                   | Signed-out visitors land on /login; each user sees only their project                     |
| 2     | Settings: API keys (create, show once, revoke), "send your first trace" snippet with the real key, project switcher | A new user goes from sign-up to first trace without the terminal key script               |
| 3     | Trace search + filters: status, name, model, tag, user, time range, cost/duration; state in the URL                 | "errors in the last hour costing > $0.05" is one shareable link                           |
| 4     | `⌘K` command palette; bundle analysis → first-load JS under budget                                                  | Every page reachable from the keyboard; JS ≤ 150 KB or a measured, written-down exception |
| 5     | SDK: redaction hook + sampling; GitHub sign-in (if OAuth app is ready); week 2 demo                                 | Week 2 demo from the roadmap works end to end                                             |

## Done today

- [x] Better Auth (email + password, 8+ char passwords) on Postgres via Drizzle: `users`, `sessions`, `accounts`, `verifications` + our `memberships` table (migration `0001_auth`)
- [x] On sign-up, `provisionWorkspace` gives the user a workspace:
  - the **first** person to sign up on a local install takes over the seeded `Dev` org, so existing traces and the API key in `.env` keep working
  - everyone after that gets a new `<Name>'s workspace` with a `Default` project
- [x] `/login`: one form that switches between sign in and create account; clear error messages
- [x] All app pages moved under `app/(app)/`, which requires a session; header shows org / project and a Sign out button
- [x] Span payload API returns 401 when signed out; all queries scoped to the user's project
- [x] Session cookie cache (5 min) so most page loads don't query the sessions table
- [x] 63 tests passing (3 new workspace tests)

## Verified by hand

| Check                | Result                                                    |
| -------------------- | --------------------------------------------------------- |
| `/traces` signed out | 307 → `/login`                                            |
| First sign-up        | joins `Dev` org, sees the existing `support-agent` traces |
| Second sign-up       | gets "Second's workspace", sees "No traces yet"           |
| Span API signed out  | 401                                                       |
| Wrong password       | 401 "Invalid email or password"                           |

Test accounts were deleted afterwards, so **your** first sign-up claims the `Dev` org.

## Not done yet

- GitHub sign-in needs a GitHub OAuth app (client id + secret) — Day 5 if available.
- One project per user for now; the switcher comes with the settings page (Day 2).
