# Security

What AgentScope stores, how secrets are protected, and the knobs you have. Self-hosted: everything below runs on your infrastructure, and no data leaves it except the model calls you turn on.

## What's stored

| Data                                   | Where                               | Notes                                                                                  |
| -------------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------- |
| Spans (inputs, outputs, tokens, costs) | ClickHouse (or Postgres)            | Payloads over 256 KB are replaced by a 4 KB preview. Scoped by project on every query. |
| Users, sessions, projects, issues      | Postgres                            | Passwords hashed by Better Auth (scrypt).                                              |
| AgentScope API keys                    | Postgres, **SHA-256 hash only**     | Shown once at creation. Revocation reaches ingest within seconds (Redis pub/sub).      |
| Model provider keys (Anthropic)        | Postgres, **AES-256-GCM encrypted** | Or not stored at all: see "No stored keys".                                            |

## API keys have one scope

- **Ingest** keys send spans and run CI evals. They can't read traces.
- **Read-only** keys use the read API and MCP server. They can't send data.
- **Feedback** keys can only send end-user feedback (`POST /v1/feedback`). They're meant to be public, in your frontend's code; the worst someone can do with one is add feedback to your runs. Revoke and replace it if that happens.

So the key in your agent's environment can't read your traces, and the key you give a coding agent can't write.

## Provider keys

- Encrypted with AES-256-GCM. The ciphertext is bound to its project and provider (GCM additional data), so a value copied into another project's row won't decrypt.
- Only the **worker** decrypts them, and only right before a replay, explanation or judge call. The dashboard never reads the key back; Settings shows the last 4 characters.
- Custom base URLs (gateways, proxies) must be public `https` hosts. Private, loopback, link-local and metadata addresses (`10.x`, `192.168.x`, `169.254.169.254`, `::1`, `*.internal` …) are rejected, as are URLs with credentials. `http://localhost` is allowed in development only.

### No stored keys

Set `AGENTSCOPE_PROVIDER_KEYS=env` on web and worker. Nothing is stored per project; every project uses the server's `ANTHROPIC_API_KEY` (and `ANTHROPIC_BASE_URL` if set). Good for single-team self-hosting, or when policy says keys stay in your secret manager.

### Rotating the encryption key

1. Generate a new key: `openssl rand -base64 32`.
2. Deploy web and worker with the new value in `AGENTSCOPE_ENCRYPTION_KEY` and the old one in `AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS`. Both work during the switch: each secret records which key sealed it.
3. Run `pnpm db:rotate-provider-keys` (re-encrypts every key with the new one; reports any it can't open).
4. Remove `AGENTSCOPE_ENCRYPTION_KEY_PREVIOUS`.

## PII masking

Settings → Privacy → **Turn on** masks personal data in span inputs, outputs and error messages before they are stored:

| Found                                                                                    | Stored as  |
| ---------------------------------------------------------------------------------------- | ---------- |
| Email addresses                                                                          | `[email]`  |
| Phone numbers (`+` international, or US-style `415-555-0123`)                            | `[phone]`  |
| Card numbers (13–19 digits that pass the Luhn check)                                     | `[card]`   |
| US SSNs (`123-45-6789`)                                                                  | `[ssn]`    |
| API keys and tokens: `sk-…`, AWS `AKIA…`, GitHub `ghp_…`, Slack `xox…`, JWTs, `Bearer …` | `[secret]` |

- It happens in the worker, before anything is written. Masked text can't be recovered.
- If the setting can't be read, the worker masks anyway (fails closed). A change takes up to a minute to apply.
- Span names, attribute values and already-stored spans aren't changed.
- The patterns are conservative, so ordinary ids, dates and prices are kept. They won't catch names or street addresses. For those, or to keep data from ever leaving your servers, also use the SDK's `redact` option (`redactKeys()`).

## Retention and deletion

**Retention.** Settings → Privacy → **Keep traces for** 7, 14, 30, 90, 180 or 365 days. The default is forever. The worker checks every hour and deletes whole traces whose first span is older than that. It also deletes what was derived from them: issue links, "Why did this fail?" answers, online scores, review-queue items and replay results. Issue counts keep their history.

**Deleting one user's data** (for example, a GDPR erasure request): Settings → Privacy → **Delete a user's data**. Enter the user id your agent sends (SDK `userId`, OTel `user.id` / `enduser.id`), tick the confirmation and click **Delete data**. Every trace with a span carrying that id is deleted at once, together with the data derived from it, and the page shows how many traces were removed.

Both kinds of deletion work the same way in Postgres and ClickHouse. ClickHouse uses lightweight deletes, so the data is gone from queries at once and from disk at the next merge.

**Kept on purpose:** dataset items and experiment results. They are copies you chose to keep, so remove a user's examples from your datasets yourself. Deleting a project removes all of its data.

## What leaves your servers

Nothing, unless you use a feature that calls a model: replay, "Why did this fail?" and online scoring send the relevant trace data to Anthropic with your key. The dashboard loads no third-party scripts or analytics, and its fonts are bundled at build time and served from your own domain.

## Dashboard

- Sign-in with Better Auth (email + password); `AGENTSCOPE_DISABLE_SIGNUP=1` closes registration.
- Every page and API route checks the session and scopes queries by the selected project; the project cookie is validated against your memberships on each request.
- Mutations are server actions that re-check the session.

## Reporting a problem

Open a private security advisory on the repository rather than a public issue.
