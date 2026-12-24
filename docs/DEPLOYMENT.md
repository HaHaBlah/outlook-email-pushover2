# Deployment & Configuration Guide

Covers deploying `outlook-email-pushover` on Cloudflare Workers or self-hosted Node.js, environment variables, observability, and rollback.

---

## Deployment Options

### Option A: Zero-GitHub One-Command Deploy (Recommended)
Deploy straight from a terminal with only a Cloudflare account (no GitHub account or Cloudflare GitHub App required):

```bash
npx --yes github:HaHaBlah/Email-Push-Notifications
```

Or from a local checkout:

```bash
npm install
npm run quick-deploy
```

[`scripts/deploy-cloudflare.js`](../scripts/deploy-cloudflare.js) authenticates via `wrangler login`, deploys the Worker (auto-provisioning `SETTINGS_KV` and `AI`), inspects existing secrets (`wrangler secret list --format json`) so re-deploys preserve existing tokens, uploads missing `ADMIN_TOKEN` / `INGEST_TOKEN` values via `wrangler secret bulk` over `stdin`, and prints your Settings UI and Webhook Ingest URLs. Run `node scripts/deploy-cloudflare.js --help` for supported flags (`--name`, `--account-id`, `--admin-token`, `--ingest-token`, `--rotate-tokens`, `--skip-secrets`, `--dry-run`).

### Option B: One-Click Cloudflare Deploy (Requires GitHub)
Use the **Deploy to Cloudflare Workers** button in [`README.md`](../README.md) to provision `SETTINGS_KV` and `AI` from [`wrangler.jsonc`](../wrangler.jsonc) with **zero required environment variables**. Then open the deployed Worker URL (`/`), click **Create Workspace & Open Settings** (generates `ADMIN_TOKEN` and `INGEST_TOKEN` in `SETTINGS_KV` and sets an `HttpOnly; SameSite=Strict` session cookie), copy/bookmark the one-time token shown in the welcome banner, and finish the 3-step Quick Start checklist. Note: Cloudflare KV is eventually consistent globally, so if deploying to a public URL and you want to eliminate the brief first-run claim window, prefer Option A (`npm run quick-deploy`) or pin `ADMIN_TOKEN` with `npx wrangler secret put ADMIN_TOKEN`.

> **Troubleshooting `"Your GitHub authorization has expired"`:** Uninstall **Cloudflare Workers and Pages** under **GitHub → Settings → Applications → Installed GitHub Apps** and retry, or use **Option A** above.

### Option C: Manual CLI Deploy (`workers.dev` + Webhook Ingest)
```bash
npm install
npm run deploy
```

Optionally pin tokens as Wrangler secrets (otherwise `ADMIN_TOKEN` and `INGEST_TOKEN` are initialized via first-run `POST /setup/init`, and `INGEST_TOKEN` is also lazily initialized on authenticated `GET /settings` JSON):

```bash
npx wrangler secret put ADMIN_TOKEN
npx wrangler secret put INGEST_TOKEN
```

Open `https://<your-worker>.<subdomain>.workers.dev/settings?token=<ADMIN_TOKEN>`, copy the **Webhook Ingest URL**, and point **CloudMailin** (`@cloudmailin.net`) or **Resend Inbound** (`@<id>.resend.app`) at it.

### Option D: Custom Domain (Cloudflare Email Routing)
1. Enable **Email Routing** on your Cloudflare domain and route an address or catch-all to the `outlook-email-pushover` Worker (`email()` handler in [`src/worker.js`](../src/worker.js)).
2. Deploy (`npm run quick-deploy` or `npm run deploy`) and configure rules/targets in `/settings?token=<ADMIN_TOKEN>`.

### Option E: Self-Hosted Node.js & Docker
[`src/server.js`](../src/server.js) and [`scripts/start-server.js`](../scripts/start-server.js) run the full router and triage pipeline without Cloudflare bindings:

```bash
npm start
# Or via Docker Compose (add --profile ollama to include a local Ollama sidecar):
docker compose up -d
```

For programmatic embedding:

```js
import { startNodeServer } from "./src/server.js";

await startNodeServer({
  port: 8787,
  dataFile: "./data/settings.json",
  env: {
    ADMIN_TOKEN: process.env.ADMIN_TOKEN,
    INGEST_TOKEN: process.env.INGEST_TOKEN,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY
  }
});
```

Set `SQLITE_FILE=/data/triage.sqlite` to persist via Node's `node:sqlite` (`createNodeSqliteStore`) and `ENABLE_CONVERSATION_BUFFER=true` to enable persistent chat burst coalescing (`createPersistentConversationBuffer`).

### Option F: Vercel (with Upstash Redis)
Deploy via [`vercel.json`](../vercel.json) and [`api/index.js`](../api/index.js) (`src/runtimes/vercel.js`). Provision an Upstash Redis database and set `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `ADMIN_TOKEN`, `INGEST_TOKEN`, and your LLM provider key (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `GEMINI_API_KEY`).

### Option G: Deno Deploy
Deploy [`deno.js`](../deno.js) with [`deno.json`](../deno.json) (`src/runtimes/deno.js`). State automatically persists in Deno KV when available (`createDenoKvStore`).

### Option H: Cloudflare Workers with Optional Durable Object Chat Buffering
Keep [`wrangler.jsonc`](../wrangler.jsonc) for KV-only email deploys. To enable stateful multi-request chat burst coalescing with Durable Object `alarm()`, deploy using [`wrangler.do.jsonc`](../wrangler.do.jsonc):

```bash
npx wrangler deploy --config wrangler.do.jsonc
```

> **Provider note:** The `cloudflare` provider requires the Workers `AI` binding, and on a fresh store (`getSettings()` in [`src/core/settings.js`](../src/core/settings.js)) `aiProvider` defaults to `"cloudflare"` without reading `env.AI_PROVIDER`. For self-hosted Node.js, open `/settings` (or seed `dataFile` / `POST /settings`) to set `aiProvider` to `"openai"` (including OpenRouter, Groq, or local Ollama), `"anthropic"`, or `"gemini"`.

---

## Local Development

1. Copy `.dev.vars.example` to `.dev.vars` (keep secrets out of Git):
   ```bash
   cp .dev.vars.example .dev.vars
   ```
2. Start the local Worker at `http://localhost:8787`:
   ```bash
   npm run dev
   ```
3. Stream live production logs with `npm run tail`.

---

## Environment Variables & Secrets

Set variables in [`wrangler.jsonc`](../wrangler.jsonc) (`vars`), `.dev.vars` (local dev), or `npx wrangler secret put <KEY>` (production):

| Variable | Purpose | Default |
|----------|---------|---------|
| `ADMIN_TOKEN` | Protects `/settings*` and `/test/*` | Auto-generated UUID in KV/store |
| `INGEST_TOKEN` | Protects `POST /inbound/email` and `POST /inbound/message` | Auto-generated UUID in KV/store |
| `AI_PROVIDER` | Fallback provider when saved `settings.aiProvider` is empty (cold start defaults to `cloudflare`) | `cloudflare` |
| `AI_MODELS` | Comma-separated model fallback order (`cloudflare/auto` requires AI Gateway Unified Billing credits) | `@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/google/gemma-4-26b-a4b-it,@cf/meta/llama-3.1-8b-instruct,cloudflare/auto` |
| `AI_GATEWAY_ID` | Optional Cloudflare AI Gateway ID (blank runs direct Workers AI) | `""` |
| `OPENAI_API_KEY` | API key for OpenAI-compatible provider | — |
| `OPENAI_BASE_URL` | Base URL for OpenAI-compatible endpoints (OpenRouter, Groq, Ollama) | `https://api.openai.com/v1` |
| `ANTHROPIC_API_KEY` | API key for Anthropic Claude | — |
| `GEMINI_API_KEY` | API key for Google Gemini | — |
| `PUSHOVER_APP_TOKEN` | Legacy Pushover app token fallback when no targets are saved | — |
| `PUSHOVER_USER_KEY` | Legacy Pushover user key fallback when no targets are saved | — |
| `UPSTASH_REDIS_REST_URL` | Optional Upstash Redis REST URL for `createUpstashStore()` | — |
| `UPSTASH_REDIS_REST_TOKEN` | Optional Upstash Redis REST Bearer token | — |
| `UPSTASH_REDIS_PREFIX` | Optional key prefix for `createUpstashStore()` | `""` |
| `SETTINGS_DB` | Optional SQL/D1 binding consumed by `createSqlStore()` | — |
| `MAX_INBOUND_BYTES` | Maximum accepted byte size for `POST /inbound/message` | `524288` |
| `SQLITE_FILE` | Path to SQLite database for `scripts/start-server.js` (`createNodeSqliteStore`) | — |
| `DATA_FILE` | Path to JSON file store for `scripts/start-server.js` (`createFileStore`) | — |
| `ENABLE_CONVERSATION_BUFFER` | Enable persistent chat burst buffering in `scripts/start-server.js` (`true` / `1`) | `false` |
| `SECRET_VAULT_KEY` | Master passphrase for `createEncryptedSecretVault()` (AES-256-GCM) | — |
| `AUTH_PROVIDER` | Optional runtime-injected `AuthProvider` (`createRbacAuthProvider()`) replacing capability tokens | — |
| `BUFFER_DEBOUNCE_MS` | Idle debounce window for persistent chat buffer | `10000` |
| `BUFFER_MAX_WAIT_MS` | Maximum wait before forcing a chat burst flush | `45000` |
| `BUFFER_ALERT_COOLDOWN_MS` | Alert cooldown window per conversation | `0` |

**Precedence:** On a fresh/empty store, `getSettings()` (`src/core/settings.js`) uses `DEFAULT_SETTINGS` (`aiProvider: "cloudflare"`) while reading `env.AI_MODELS` and `env.AI_GATEWAY_ID`. Once settings are saved via `/settings`, saved values override env defaults (`env.AI_PROVIDER` only applies when `stored.aiProvider` is empty). Conversely, `env.ADMIN_TOKEN` and `env.INGEST_TOKEN` always override store-persisted tokens (`getOrInitToken()` in [`src/core/config.js`](../src/core/config.js)), so rotate env-pinned tokens via `npx wrangler secret put`.

---

## Channel & Rule Setup Notes

Configure pre-rules, quiet hours, and targets directly in `/settings` (field schemas are served live from `GET /notifiers`; pattern syntax and formatting limits live in [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)). Three channel gotchas to watch:
- **Discord:** Set the destination Discord channel's notification setting to **All Messages** so webhook messages trigger mobile push alerts.
- **Telegram:** Click the chat-discovery helper in `/settings` (or call `POST /test/telegram/chats`) after messaging your bot to populate `chatId`.
- **ntfy (`ntfy.sh`):** Unauthenticated publishes from Cloudflare Workers share egress IPs and can hit `ntfy.sh`'s daily quota (`42908`); configure a Bearer token, a self-hosted/alternate `server`, or use Pushover/Telegram.

---

## Observability & Monitoring

- **Cloudflare Observability:** [`wrangler.jsonc`](../wrangler.jsonc) enables `"observability": { "enabled": true }` for Worker traces and logs.
- **Live tailing:** Run `npm run tail` (`wrangler tail`) for real-time errors and `console.log` events.
- **Failure alerts:** With `notifyOnError !== false`, unhandled errors in `email()`, `POST /inbound/email`, or `POST /inbound/message` trigger `notifyFailure()` (`Email Triage Failed`).
- **Triage telemetry:** `TriageResult._meta` reports `model`, `provider`, `source`, `matchedRule`, `suppressedByQuietHours`, `dispatched`, `summarized`, `fallbackAttempts`, `durationMs`, and `dispatch`.

---

## Rollback & Recovery

1. **List and roll back Worker deployments:**
   ```bash
   npx wrangler deployments
   npx wrangler rollback
   # Or non-interactively to a specific version:
   npx wrangler rollback <VERSION_ID> --message "Revert <reason>"
   ```
   *(Rollbacks assume compatible `SETTINGS_KV` and `AI` bindings.)*
2. **Revert in Git and close the feedback loop:**
   ```bash
   git revert <commit-sha>
   npm run check
   ```
   Add an **offline** regression test in `test/` and update [`REVIEW.md#learned-rules`](../REVIEW.md#learned-rules) for recurring bug classes.
3. **Back up and restore settings:** Export JSON via `GET /settings/export` before major changes and restore via `POST /settings/import`. For self-hosted Node.js (`src/server.js`), back up `dataFile` (e.g., `./data/settings.json`) with restricted filesystem permissions.
