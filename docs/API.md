# HTTP API & Webhook Reference

All HTTP routes execute via `handleRequest` in [`src/app.js`](../src/app.js) identically on Cloudflare Workers and standalone Node.js.

---

## Authentication

`extractRequestToken()` ([`src/routes/auth.js`](../src/routes/auth.js)) checks credentials in order:
1. Query parameter: `?token=<TOKEN>`
2. Bearer header: `Authorization: Bearer <TOKEN>`
3. Custom header: `X-Admin-Token: <ADMIN_TOKEN>` (for `/settings*`, `/test/*`) or `X-Ingest-Token: <INGEST_TOKEN>` (for `/inbound/email`, `/inbound/message`)
4. `HttpOnly` session cookie: `et_admin_token` (**admin/diagnostic routes only** — never accepted on `/inbound/email` or `/inbound/message`). Cookie-authenticated non-`GET`/`HEAD` requests require a matching same-origin `Origin` or `Sec-Fetch-Site: same-origin` header (`403 Forbidden` otherwise).

Tokens are compared with `constantTimeEqual()` against `getExistingToken()` (unauthenticated reads never silently mutate the store). When `env.ADMIN_TOKEN` or `env.INGEST_TOKEN` is unset, tokens are initialized explicitly via first-run `POST /setup/init` or `getOrInitToken()` (when reading `INGEST_TOKEN` from authenticated `/settings`). When `env.ADMIN_TOKEN` or `env.INGEST_TOKEN` is set, it always takes precedence over store-persisted tokens.

When a pluggable `env.AUTH_PROVIDER` (`createRbacAuthProvider` in `src/core/auth-provider.js`) is attached, `authorizeRequest()` delegates authentication, returns `401 Unauthorized` when unauthenticated or `403 Forbidden` when role requirements fail (e.g., `org_admin` required on `/settings/rotate-token`), and pins tenant isolation strictly to the authenticated `auth.tenant` (ignoring untrusted `payload.tenant` hints on `POST /inbound/message`).

> **Security best practice:** Send `Authorization: Bearer <TOKEN>` or `X-Admin-Token` / `X-Ingest-Token` headers from programmatic and webhook clients so credentials stay out of URL logs and browser history.

---

## Public Discovery & Health Endpoints

| Method | Path | Response |
|--------|------|----------|
| `GET` | `/` | Plain-text health check (`Email triage worker is active.`) for API/non-HTML clients; when `Accept` prefers `text/html`, redirects `302 /settings` if authenticated, else renders the first-run **Setup** page (`isSetupPending()`) or **Sign In** page |
| `POST` | `/setup/init` | One-time workspace claim (only when `isSetupPending()` is true — no `env.ADMIN_TOKEN`, no `env.AUTH_PROVIDER`, no stored `ADMIN_TOKEN` or `settings`; otherwise `403`). Rejects cross-origin `Origin` / `Sec-Fetch-Site` headers (`403`) while allowing headerless non-browser calls. Accepts optional `{ "adminToken": "..." }` (min 8 chars), initializes `ADMIN_TOKEN` + `INGEST_TOKEN`, sets `HttpOnly; SameSite=Strict` cookie (`Secure` on HTTPS), and returns `{ "success": true, "adminToken": "...", "redirectUrl": "/settings?welcome=1" }` |
| `POST` | `/setup/login` | Rejects cross-origin browser headers (`403`). Verifies `{ "token": "..." }` against `ADMIN_TOKEN` via `constantTimeEqual()`, sets `HttpOnly; SameSite=Strict` cookie, and returns `{ "success": true, "redirectUrl": "/settings" }` (`401` on invalid token) |
| `POST` | `/setup/logout` | Rejects cross-origin browser headers (`403`). Clears `et_admin_token` cookie and returns `{ "success": true }` |
| `GET` | `/providers` | `{ providers: [...] }` metadata from `PROVIDER_CATALOG` (includes `kind: "llm" | "decision"` and `local-decision`) |
| `GET` | `/notifiers` | `{ notifiers: [...] }` channel schemas and field definitions from `NOTIFIER_REGISTRY` (12 channels incl. `local-mobile`, `apns`, `fcm`) |

---

## Webhook Ingest (`INGEST_TOKEN`)

### `POST /inbound/email`
Ingests an incoming email, runs pre-rules/AI triage (with `DedupeStore` when `Message-ID` is present), and dispatches push notifications when urgent.

- **Auth:** `INGEST_TOKEN` (`?token=`, `Bearer`, or `X-Ingest-Token`)
- **Accepted payloads:**
  - **Raw RFC 5322 MIME** (`From:`, `Subject:`, multipart text/HTML, Base64/quoted-printable)
  - **CloudMailin JSON** (`envelope`, `headers`, `plain`, `html`)
  - **Resend Inbound JSON** (`data` wrapper or top-level `from`, `to`, `subject`, `text`, `html`)
  - **Mailgun-style / generic JSON** (`sender`/`from`, `subject`, `body`/`text`/`plain`/`body-plain`/`html`/`body-html`, or nested `email` object)
- **Responses:**
  - `200 OK`: `{ "status": "processed", "triage": { ...TriageResult } }`
  - `401 Unauthorized`: Invalid or missing `INGEST_TOKEN`
  - `403 Forbidden`: Authenticated `AUTH_PROVIDER` principal lacks required role
  - `405 Method not allowed`: Non-`POST` request
  - `500 Internal Server Error`: `{ "error": "Email processing failed", "details": "..." }` (also invokes `notifyFailure()` if `notifyOnError !== false`)

### `POST /inbound/message`
Ingests a canonical `MessageEnvelope` or shorthand JSON payload (Apple Shortcuts, Android Tasker, n8n, Zapier, external chat relays), applies `DedupeStore`, routes chat bursts to `CONVERSATION_BUFFER_DO` / `CONVERSATION_BUFFER` when bound, and dispatches urgent alerts.

- **Auth:** `INGEST_TOKEN` (`?token=`, `Bearer`, or `X-Ingest-Token`)
- **Size limit:** `MAX_INBOUND_BYTES` (default `524288` bytes; returns `413` if exceeded)
- **Accepted payloads:** Canonical `MessageEnvelope` (or `{ "envelope": ... }`) or shorthand fields (`source`, `provider`, `app`, `channel`, `conversation`, `conversationId`, `conversationName`, `conversationType`, `sender`/`from`, `subject`/`title`, `bodyText`/`body`/`text`/`message`, `signals`, `quotedMessage`, `messageId`, `eventType`, `batchMode`, `attachmentsMeta`).
- **Responses:**
  - `200 OK`: `{ "status": "processed", "triage": { ...TriageResult } }` (immediate mode) or `{ "status": "buffered" | "dropped" | "ignored" | "flushed", ... }` (buffered mode)
  - `400 Bad Request`: Invalid JSON or missing content (`text`/`body`/`subject`/`attachmentsMeta`)
  - `401 Unauthorized`: Invalid or missing `INGEST_TOKEN`
  - `403 Forbidden`: Authenticated `AUTH_PROVIDER` principal lacks required role
  - `405 Method not allowed`: Non-`POST` request
  - `413 Payload Too Large`: Body exceeds `MAX_INBOUND_BYTES`
  - `500 Internal Server Error`: `{ "error": "Message processing failed", "details": "..." }` (also invokes `notifyFailure()` if `notifyOnError !== false`)

---

## Settings Management (`ADMIN_TOKEN`)

All `/settings*` routes require `ADMIN_TOKEN` (or `env.AUTH_PROVIDER`, returning `401 Unauthorized` / `403 Forbidden` — `/settings/rotate-token` requires `org_admin`).

| Method | Path | Behavior |
|--------|------|----------|
| `GET` | `/settings` | Serves the HTML settings app by default (upgrading `?token=` auth to an `HttpOnly` cookie), or `{ ...settings, _meta: { ingestToken, tenant, envPinnedAdmin, envPinnedIngest, hasEnvPushover } }` when `Accept` includes `application/json`. Unauthenticated browser HTML requests return `401` with the setup/sign-in HTML page (no secrets); non-HTML requests return `401 Unauthorized` |
| `POST` | `/settings` | Partial merge update (normalizing `rules`, `cascade`, optional `promptProfile` / `preferPromptProfile`, and `notificationTargets` with optional `categories` filtering; strips forbidden vault keys); returns `200` `{ "success": true, "settings": ... }` (`405` for other methods on `/settings`) |
| `GET` | `/settings/export` | Downloads settings JSON (`Content-Disposition: attachment; filename="email-triage-settings.json"`) |
| `POST` | `/settings/import` | Merges and saves exported settings JSON; returns `200` `{ "success": true, "settings": ... }` |
| `POST` | `/settings/reset` | Resets rules, AI settings, and prompt to `DEFAULT_SETTINGS` (`{ "keepTargets": true }` preserves `notificationTargets`); returns `200` `{ "success": true, "settings": ... }` |
| `POST` | `/settings/rotate-token` | Rotates `"INGEST_TOKEN"` (default) or `"ADMIN_TOKEN"` (`{ "key": "ADMIN_TOKEN" }`) in the store (refreshing the `HttpOnly` cookie when rotating non-env-pinned `ADMIN_TOKEN` from a cookie session); returns `200` `{ "success": true, "key": "...", "token": "...", "envPinned": false }`. Rotate env/secret-pinned tokens via `npx wrangler secret put`. |

---

## Pipeline Diagnostics (`ADMIN_TOKEN`)

All `/test/*` routes require `ADMIN_TOKEN` (or `env.AUTH_PROVIDER`, returning `401 Unauthorized` / `403 Forbidden`).

### `GET` or `POST /test/inbound`
Runs a **synthetic** built-in email (`GET`) or supplied JSON/raw MIME payload (`POST`) through the full parse → pre-rules/AI triage → notification dispatch pipeline.
- Returns `TriageResult` (`200`) or `{ "status": "error", "error": "..." }` (`502`).

### `POST /test/ai`
Dry-runs pre-rules and AI classification without dispatching notifications (`dryRun: true`).
- **Body JSON:** `{ "sender": "...", "to": "...", "subject": "...", "body": "...", "date": "..." }` (`to` and `date` optional)
- Returns `TriageResult` (`200`) or `{ "status": "error", "error": "..." }` (`502`).

### `POST /test/message`
Tests a canonical `MessageEnvelope` or shorthand multi-source message payload (`dryRun` defaults to `true`).
- Returns `TriageResult` (`200`), `{ "status": "error", "error": "..." }` (`400` on invalid JSON/payload), or `502` on triage failure.

### `POST /test/notify`
Sends a test alert to an unsaved target JSON payload (e.g. `{ "type": "ntfy", "topic": "..." }`).
- Returns `{ "status": "sent", "message": "Test notification sent successfully" }` (`200`, including `"result"` when defined), `{ "status": "error", "message": "Target payload with type is required" }` (`400`), or `{ "status": "error", "message": "..." }` (`502`).

### `GET` or `POST /test/notify/:targetId`
Sends a test alert to a saved target matched by `target.id` or `target.type`.
- Returns `{ "targetId": "...", "status": "sent", "message": "Test notification sent successfully" }` (`200`, including `"result"` when defined), `404` (`{ "targetId": "...", "status": "error", "message": "Target not found: ..." }`), or `502` (`{ "targetId": "...", "status": "error", "message": "..." }`).

### `POST /test/telegram/chats`
Calls Telegram's `getUpdates` API using `{ "botToken": "..." }` to list recent `chatId` values.
- Returns `{ "status": "ok", "chats": [...] }` (`200`) or `{ "status": "error", "message": "..." }` (`400`).

---

## `TriageResult` Schema

```json
{
  "is_urgent": true,
  "account_type": "WORK",
  "reason": "Direct request requiring approval today.",
  "summary": "Sender asked for contract approval before 5pm.",
  "priority": 2,
  "category_id": "work_blocker",
  "confidence": 0.92,
  "_meta": {
    "model": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    "provider": "cloudflare",
    "source": "ai",
    "matchedRule": null,
    "suppressedByQuietHours": false,
    "suppressedByCooldown": false,
    "deduplicated": false,
    "quietHoursOverride": false,
    "categoryId": "work_blocker",
    "priority": 2,
    "dispatched": true,
    "summarized": true,
    "fallbackAttempts": 0,
    "durationMs": 412,
    "tenant": { "orgId": "default", "userId": "default", "accountId": "default" },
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

`_meta.source` is `"ai"`, `"decision"` (when resolved locally by Stage 1 cascade), `"rule"`, `"hook"` (when short-circuited by `beforeModel`), or `"dedupe"` (when skipped by `DedupeStore`). When cascade is enabled, `_meta.cascade` reports `{ stage, escalated, decisionScore, decisionLabel, escalationReason? }`. When using legacy v1 prompts without a `PromptProfile`, `category_id` is `null`, `confidence` is `null` unless supplied by the model, and `priority` falls back to rule priority or `settings.defaultPriority` (`0` when non-urgent).

---

## Sanitized `curl` Examples

```bash
# 1. Read saved settings JSON (header auth)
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
