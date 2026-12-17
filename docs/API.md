# HTTP API & Webhook Reference

All HTTP routes are handled by `handleRequest` in [`src/app.js`](../src/app.js) and work identically on Cloudflare Workers and the standalone Node.js server.

---

## Authentication

Protected endpoints accept credentials via any of three locations (checked in order by `extractRequestToken` in [`src/routes/auth.js`](../src/routes/auth.js)):

1. Query parameter: `?token=<TOKEN>`
2. Bearer header: `Authorization: Bearer <TOKEN>`
3. Custom header:
   - `X-Admin-Token: <ADMIN_TOKEN>` for `/settings*` and `/test/*`
   - `X-Ingest-Token: <INGEST_TOKEN>` for `/inbound/email`

If `ADMIN_TOKEN` or `INGEST_TOKEN` is not configured in environment variables/secrets, `getOrInitToken()` auto-generates a UUID on first request and persists it in `SETTINGS_KV` / `SETTINGS_STORE`.

> **Security recommendation:** Prefer `Authorization: Bearer <TOKEN>` or `X-Admin-Token` / `X-Ingest-Token` headers over `?token=` query parameters for programmatic and webhook clients so credentials are not recorded in URL access logs or browser history.

---

## Public Discovery & Health Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/` (or any unmatched path) | Plain-text health check (`Email triage worker is active.`) |
| `GET` | `/providers` | Returns `{ providers: [...] }` metadata from `PROVIDER_CATALOG` |
| `GET` | `/notifiers` | Returns `{ notifiers: [...] }` channel schemas and form field definitions from `NOTIFIER_REGISTRY` |

---

## Webhook Ingest (`INGEST_TOKEN`)

### `POST /inbound/email`
Ingests an incoming email, runs pre-rules/AI triage, and dispatches mobile push notifications if urgent.

- **Auth:** `INGEST_TOKEN` (`?token=`, `Bearer`, or `X-Ingest-Token`)
- **Accepted payloads:**
  - **Raw RFC 5322 MIME text** (e.g., `From:`, `Subject:`, multipart text/HTML, Base64/quoted-printable)
  - **CloudMailin JSON** (`envelope`, `headers`, `plain`, `html`)
  - **Resend Inbound JSON** (`data` wrapper or top-level `from`, `to`, `subject`, `text`, `html`)
  - **Mailgun-style / generic JSON** (`sender`/`from`, `subject`, `body`/`text`/`plain`/`body-plain`/`html`/`body-html`, or nested `email` object)
- **Responses:**
  - `200 OK`: `{ "status": "processed", "triage": { ...TriageResult } }`
  - `401 Unauthorized`: Invalid or missing `INGEST_TOKEN`
  - `405 Method not allowed`: Non-`POST` request
  - `500 Internal Server Error`: `{ "error": "Email processing failed", "details": "..." }` (also triggers `notifyFailure` if `notifyOnError` is enabled)

---

## Settings Management (`ADMIN_TOKEN`)

All `/settings*` routes require `ADMIN_TOKEN`.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/settings` | Returns the single-page HTML Settings UI (default) or JSON settings + `_meta.ingestToken` when `Accept: application/json` is sent |
| `POST` | `/settings` | Partial merge update of settings (`rules` and `notificationTargets` are normalized and persisted); returns `{ success: true, settings }` |
| `GET` | `/settings/export` | Downloads full settings JSON (`Content-Disposition: attachment; filename="email-triage-settings.json"`) |
| `POST` | `/settings/import` | Merges/saves an exported settings JSON payload; returns `{ success: true, settings }` |
| `POST` | `/settings/reset` | Resets rules, AI settings, and prompt to `DEFAULT_SETTINGS` (`{ "keepTargets": true }` preserves `notificationTargets`); returns `{ success: true, settings }` |
| `POST` | `/settings/rotate-token` | Rotates `"INGEST_TOKEN"` (default) or `"ADMIN_TOKEN"` (`{ "key": "ADMIN_TOKEN" }`) in the store and returns `{ success, key, token }`. Note: if `ADMIN_TOKEN` or `INGEST_TOKEN` is pinned in `env` / Worker secrets, `getOrInitToken()` returns `env[key]` first—rotate pinned secrets via `npx wrangler secret put`. |

---

## Pipeline Diagnostics (`ADMIN_TOKEN`)

All `/test/*` routes require `ADMIN_TOKEN`.

### `GET` or `POST /test/inbound`
Runs a synthetic or supplied email through the **full** parse → pre-rules/AI triage → notification dispatch pipeline.
- `GET`: Uses a built-in urgent sample email.
- `POST`: Parses the request body (JSON or raw MIME) via `parseEmail()`.
- Returns `TriageResult` (`200`) or `{ "status": "error", "error": "..." }` (`502`).

### `POST /test/ai`
Dry-runs pre-rules and AI classification **without** dispatching notifications (`dryRun: true`).
- Body JSON: `{ "sender": "...", "subject": "...", "body": "..." }`
- Returns `TriageResult` (`200`) or `{ "status": "error", "error": "..." }` (`502`).

### `POST /test/notify`
Sends a test notification using an unsaved target configuration object in the request body (e.g. `{ "type": "ntfy", "topic": "..." }`).
- Returns `{ "status": "sent", "message": "...", "result": ... }` (`200`), `400` if `type` is missing, or `502` on delivery error.

### `GET` or `POST /test/notify/:targetId`
Sends a test notification to a saved target matched by `target.id` or `target.type`.
- Returns `{ "targetId": "...", "status": "sent", "message": "Test notification sent successfully", "result": ... }` (`200`), `404` (`{ "targetId": "...", "status": "error", "message": "Target not found: ..." }`), or `502` on delivery error.

### `POST /test/telegram/chats`
Calls Telegram's `getUpdates` API with `{ "botToken": "..." }` to discover recent `chatId` values.
- Returns `{ "status": "ok", "chats": [...] }` (`200`) or `{ "status": "error", "message": "..." }` (`400`).

---

## `TriageResult` Schema

```json
{
  "is_urgent": true,
  "account_type": "WORK",
  "reason": "Direct request requiring approval today.",
  "summary": "Sender asked for contract approval before 5pm.",
  "_meta": {
    "model": "cloudflare/auto",
    "provider": "cloudflare",
    "source": "ai",
    "matchedRule": null,
    "suppressedByQuietHours": false,
    "dispatched": true,
    "fallbackAttempts": 0,
    "durationMs": 412,
    "dispatch": {
      "total": 1,
      "sent": 1,
      "failed": 0,
      "skipped": 0,
      "results": [{ "id": "target-1", "type": "ntfy", "status": "sent" }]
    }
  }
}
```

---

## Sanitized `curl` Examples

```bash
# 1. Read saved settings JSON (using header auth)
curl -sS https://your-worker.workers.dev/settings \
  -H "Accept: application/json" \
  -H "X-Admin-Token: test-admin-token"

# 2. Dry-run pre-rules + AI triage without sending notifications
curl -sS -X POST https://your-worker.workers.dev/test/ai \
  -H "Authorization: Bearer test-admin-token" \
  -H "Content-Type: application/json" \
  -d '{"sender":"billing@example.com","subject":"Action required today","body":"Please confirm before 5pm."}'

# 3. Send a JSON payload to the webhook ingest route
curl -sS -X POST https://your-worker.workers.dev/inbound/email \
  -H "X-Ingest-Token: test-ingest-token" \
  -H "Content-Type: application/json" \
  -d '{"from":"alice@example.com","subject":"Urgent follow-up","text":"Can you review the contract?"}'
```
