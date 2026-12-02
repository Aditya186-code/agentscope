# Week 2 · Day 2 — Settings, API keys, projects

**Goal:** a new user can go from sign-up to their first trace without touching the terminal key script.

## Done

- [x] **Settings page** (`/settings`): project name, project ID, ingest URL
- [x] **API keys**: create with a name → key shown **once** with a Copy button and a ready-to-paste setup snippet (env vars + SDK code with the real key filled in); table of keys with prefix, created, last used, status; **Revoke** with an inline confirm (no browser dialog), revoked keys stay listed in grey
- [x] **Project switcher** in the header: lists every project you can access, creates a new project, remembers the choice in a cookie (validated against your memberships on every request)
- [x] Header nav with active state (Traces / Settings)
- [x] Empty traces page now walks through: create a key → add it to your agent → run it
- [x] All changes go through server actions that re-check the session and only touch the current project
- [x] New db functions: `listApiKeys` (never returns the hash), `revokeApiKey` (only within the owning project), `createProject` (slug unique per org)
- [x] 65 tests passing (+2 db tests: cross-project revoke is refused; duplicate project names get unique slugs)

## Verified in a real browser (headless Chrome, scripted)

| Step                                 | Result                                                    |
| ------------------------------------ | --------------------------------------------------------- |
| Visit `/traces` signed out           | redirected to `/login`                                    |
| Create account                       | lands on empty traces page with setup steps               |
| Settings → create key "e2e laptop"   | key shown once                                            |
| Send a span with that key to ingest  | 202                                                       |
| Reload settings                      | key listed by prefix, "Last used: just now"               |
| Revoke → confirm                     | row shows "Revoked just now"                              |
| Traces                               | the span sent with the key appears in this user's project |
| Switcher → New project "Support bot" | header switches, project is empty                         |
| Switch back to Default               | trace visible again                                       |

The test account and its workspace were deleted afterwards.

## Notes

- Revoked keys keep working for up to 60 s because ingest caches key lookups (by design, see week 1 day 3). The page says so.
- The ingest URL shown in settings defaults to `http://localhost:4000`; set `AGENTSCOPE_PUBLIC_INGEST_URL` when deployed.
- Next: turn the scripted browser check into a real Playwright test suite (planned for week 2 day 5).
