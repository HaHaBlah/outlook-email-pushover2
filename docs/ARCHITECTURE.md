# Technical Architecture

`outlook-email-pushover` is an AI-powered email triage service built around a platform-agnostic JavaScript core (`src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, `src/ui/`). It runs natively on **Cloudflare Workers** (`src/worker.js`) and can also be self-hosted on **Node.js** (`src/server.js`) without Cloudflare bindings.

> **Maintenance rule:** Keep this document up to date whenever modules, bindings, routes, providers, notifiers, storage behavior, or pipeline stages change.
>
> **Document structure:**
> - **Part I (Sections 1–9)** documents the **currently implemented** v1 codebase—every symbol, path, and behavior below is verified against `src/`.
> - **Part II (Sections 10–14)** specifies the **target extensible framework architecture (planned for Phases 5+)** designed to support personal web deploys, mobile apps with local models, and multi-tenant organization services from one shared core.

---

# Part I — Current Implementation (v1 Baseline)

## 1. High-Level Pipeline

```mermaid
flowchart TD
    E1["Cloudflare Email Routing<br/>worker.email()"] --> P["parseEmail()<br/>src/core/parse-email.js"]
    E2["HTTP Webhook<br/>POST /inbound/email"] --> AUTH["verifyToken(INGEST_TOKEN)<br/>src/routes/auth.js"]
    AUTH --> P
    P --> R["evaluatePreRules()<br/>src/core/rules.js"]
    R -->|Rule matched| Q["shouldSuppressForQuietHours()<br/>src/core/rules.js"]
    R -->|No rule match| AI["createModelInvoker() + model fallback loop<br/>src/providers/index.js"]
    AI --> V["Validate TRIAGE_SCHEMA & account_type<br/>src/core/triage.js"]
    V --> Q
    Q -->|Urgent & not suppressed & not dryRun| D["dispatchNotifications()<br/>Promise.allSettled -> src/notifiers/index.js"]
    Q -->|Non-urgent or suppressed| DONE["Return TriageResult"]
    D --> DONE
    P -.->|Unhandled error| ERR["notifyFailure()<br/>src/routes/inbound.js"]
    AI -.->|All models failed| ERR
```

---

## 2. Repository Structure

| Path | Responsibility |
|------|----------------|
| `src/worker.js` | Cloudflare Worker entry point exporting `fetch` and `email` handlers plus legacy helpers |
| `src/app.js` | Platform-agnostic Web `Request` / `Response` router (`handleRequest`) shared by Workers and Node.js |
| `src/server.js` | Standalone Node.js HTTP server adapter (`createNodeHandler`, `startNodeServer`, `createFileStore`) |
| `src/core/config.js` | Token lifecycle (`getOrInitToken`, `rotateToken`), `DEFAULT_MODELS`, `VALID_ACCOUNT_TYPES`, `TRIAGE_SCHEMA` |
| `src/core/store.js` | Key-value storage abstraction (`createKvStore`, `createMemoryStore`, `resolveStore`) |
| `src/core/settings.js` | Settings defaults, KV merge/save/reset, `getNotificationTargets`, `dispatchNotifications` |
| `src/core/parse-email.js` | Email parsing via `postal-mime`, RFC 2047 header decoding, HTML stripping, and webhook JSON extraction |
| `src/core/rules.js` | Deterministic sender/keyword/regex pre-triage rules and quiet-hours suppression |
| `src/core/triage.js` | Core `runTriage()` orchestration, prompt interpolation, sensitivity modifiers, schema validation, and payload formatting |
| `src/providers/` | Model invocation adapters (`cloudflare.js`, `openai.js`, `anthropic.js`, `gemini.js`), shared JSON/Clef normalization (`utils.js`), and `PROVIDER_CATALOG` (`index.js`) |
| `src/notifiers/` | Push adapters (`ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, `webhook`) and `NOTIFIER_REGISTRY` (`index.js`) |
| `src/routes/` | Route handlers for authentication (`auth.js`), settings (`settings.js`), diagnostics (`diagnostics.js`), and webhook ingest (`inbound.js`) |
| `src/ui/` | Single-page HTML settings template (`settingsHtml.js`), inline CSS (`styles.js`), and client scripts (`targetScript.js`, `clientScript.js`) |
| `src/*.d.ts`, `src/**/*.d.ts` | TypeScript declaration files checked via `tsc --noEmit` (`checkJs: true` in `tsconfig.json`) |
| `test/` | `node --test` unit test suites split by domain (`parse-email`, `rules`, `settings`, `triage`, `providers`, `notifiers`, `routes`, `worker`) |

---

## 3. Runtimes & Storage Abstraction

### Cloudflare Workers (`src/worker.js`)
- `fetch(request, env, _ctx)` delegates directly to `handleRequest(request, env)` in `src/app.js`.
- `email(message, env, _ctx)` reads `message.raw` as text, loads settings via `getSettings(env)`, parses the raw MIME email with `parseEmail()`, and calls `runTriage()` with `dispatchNotifications`. On failure, it calls `notifyFailure()` and rethrows the error.
- Bindings configured in `wrangler.jsonc`:
  - `AI` — Cloudflare Workers AI binding.
  - `SETTINGS_KV` — Cloudflare KV namespace for persisted settings and auto-generated tokens.
  - `vars`: `AI_MODELS` and `AI_GATEWAY_ID` (default `"email-triage"`).

### Node.js Adapter (`src/server.js`)
- `createNodeHandler(env)` translates Node `IncomingMessage` / `ServerResponse` into standard Web `Request` / `Response` objects and invokes `handleRequest(request, runtimeEnv)`.
- `startNodeServer({ port, env, dataFile })` starts `http.createServer` backed by either `createFileStore(dataFile)` (JSON file persistence on disk) or `createMemoryStore()`.

### Store Interface (`src/core/store.js`)
`resolveStore(env)` selects the backing store in order:
1. `env.SETTINGS_STORE` (custom/Node/test store implementing `getJson`, `putJson`, `getText`, `putText`)
2. `env.SETTINGS_KV` (wrapped via `createKvStore(kv)`)
3. `null` (read-only fallback using `DEFAULT_SETTINGS` and `env` variables)

---

## 4. Core Triage Pipeline

### 4.1 Email Parsing (`src/core/parse-email.js`)
`parseEmail(rawEmail, { maxBodyLength = 2000 })` normalizes heterogeneous inputs into `{ from, to, replyTo, subject, body, date, messageId }`:
1. **Webhook JSON payloads:** Detects objects or JSON strings (`extractFromJsonPayload`) supporting Resend Inbound (`data` wrapper), CloudMailin (`envelope`, `headers`, `plain`, `html`), Mailgun-style (`body-plain`, `body-html`), and generic JSON (`email` wrapper or top-level `from`/`sender`/`subject`/`body`/`text`/`html`).
2. **Raw MIME emails:** Parses via `postal-mime`, decodes RFC 2047 Base64/Q-encoded headers (`decodeMimeHeader`), prefers plain text, falls back to `stripHtml(parsed.html)`, and trims `body` to `maxBodyLength`.
3. **Fallback parser:** `parseEmailSimple()` extracts `From:`, `Subject:`, and stripped body if `PostalMime.parse` throws.

### 4.2 Deterministic Pre-Rules & Quiet Hours (`src/core/rules.js`)
Before invoking an AI model, `evaluatePreRules(email, settings)` checks rules in strict precedence order:
1. `neverUrgentSenders` → returns `is_urgent: false` (`AUTOMATED`)
2. `ignoreKeywords` → returns `is_urgent: false` (`AUTOMATED`)
3. `alwaysUrgentSenders` → returns `is_urgent: true` (`PERSONAL`)
4. `urgentKeywords` → returns `is_urgent: true` (`WORK`)

- **Sender patterns** (`matchesSenderPattern`): supports exact addresses (`a@b.com`), `@domain`, bare domains/subdomains (`domain.com`), and `*` wildcards.
- **Keyword patterns** (`matchesKeyword`): supports `/pattern/flags` regular expressions (falling back to literal substring match if invalid) and case-insensitive substring matching.
- **Quiet hours** (`shouldSuppressForQuietHours`): checks `[start, end)` in `HH:MM` adjusted by `timezoneOffsetMinutes` (handling overnight ranges where `start > end`). If `allowPriorityRules` is enabled (default `true`), rule-matched urgent emails (`_meta.source === "rule"`) bypass suppression; AI-classified urgent emails are suppressed.

### 4.3 AI Classification & Fallback (`src/core/triage.js` & `src/providers/`)
When no pre-rule matches:
1. `buildPrompt()` interpolates `{{sender}}`, `{{subject}}`, `{{body}}`, `{{to}}`, and `{{date}}` into `settings.urgencyPrompt` (appending the email block if no placeholders are present) and appends `sensitivity` guidance (`high` or `low`).
2. `getConfiguredModels(env, settings)` resolves the fallback model list from `settings.aiModels` → `env.AI_MODELS` → `DEFAULT_MODELS`.
3. `runTriage()` iterates through each configured model sequentially until one returns a valid object matching `TRIAGE_SCHEMA` (`is_urgent`, `account_type` in `PERSONAL | WORK | AUTOMATED | OTHER`, `reason`, `summary`). Errors per model are collected; if all models fail, `runTriage()` throws an aggregated error.
4. `TriageResult` includes `_meta` telemetry (`model`, `provider`, `source`, `matchedRule`, `suppressedByQuietHours`, `dispatched`, `fallbackAttempts`, `durationMs`, and `dispatch`).

---

## 5. AI Provider Layer (`src/providers/`)

`PROVIDER_CATALOG` (`src/providers/index.js`) registers four providers invoked via `createModelInvoker(settings, env)`:

| Provider ID | Adapter | Key Features |
|-------------|---------|--------------|
| `cloudflare` | `src/providers/cloudflare.js` | Calls `env.AI.run()`, optional AI Gateway (`AI_GATEWAY_ID`), Clef decision model normalization (`normalizeClefOutput`), `json_schema` (`TRIAGE_SCHEMA`) with automatic fallback to `json_object` when unsupported, reads both `response` and `choices[0].message.content`. |
| `openai` | `src/providers/openai.js` | Posts to `{baseUrl}/chat/completions` (OpenAI, OpenRouter, Groq, Ollama); omits API key requirement for `localhost`/`127.0.0.1`/`ollama`; retries without `response_format` on HTTP 400 `response_format` errors. |
| `anthropic` | `src/providers/anthropic.js` | Posts to `{baseUrl}/messages` with `x-api-key` and `anthropic-version: 2023-06-01`, extracting the first `text` content block. |
| `gemini` | `src/providers/gemini.js` | Posts to `{baseUrl}/models/{model}:generateContent` with `responseMimeType: "application/json"`. |

All LLM outputs pass through `parseModelJson()` (`src/providers/utils.js`), which strips markdown fences and extracts JSON objects if wrapped in surrounding prose.

---

## 6. Notification Layer (`src/notifiers/` & `src/core/settings.js`)

### Target Resolution & Filtering
- `getNotificationTargets(env)` reads `settings.notificationTargets` from the store; if empty, it falls back to a legacy Pushover target constructed from `env.PUSHOVER_APP_TOKEN` and `env.PUSHOVER_USER_KEY`.
- `dispatchNotifications(env, payload)` filters targets where `enabled !== false` and (if `target.accountTypes` is non-empty) `target.accountTypes.includes(payload.accountType)`.
- Active targets are invoked concurrently with `Promise.allSettled()`, returning `{ total, sent, failed, skipped, results }` so one failing channel does not block others.

### Supported Channels (`NOTIFIER_REGISTRY`)
- `ntfy` (`src/notifiers/ntfy.js`)
- `pushover` (`src/notifiers/pushover.js`)
- `telegram` (`src/notifiers/telegram.js` — also exports `fetchTelegramChats` for `getUpdates` chat discovery)
- `bark` (`src/notifiers/bark.js`)
- `gotify` (`src/notifiers/gotify.js`)
- `pushbullet` (`src/notifiers/pushbullet.js`)
- `discord` (`src/notifiers/discord.js`)
- `slack` (`src/notifiers/slack.js`)
- `webhook` (`src/notifiers/webhook.js`)

---

## 7. HTTP Routing, Auth & Settings UI

### Token Authentication (`src/routes/auth.js` & `src/core/config.js`)
- Two capability tokens are used: `ADMIN_TOKEN` (protects `/settings*` and `/test/*`) and `INGEST_TOKEN` (protects `POST /inbound/email`).
- `getOrInitToken(env, key)` returns `env[key]` if set, otherwise reads from the store or generates a UUID token (`crypto.randomUUID()`) and persists it on first use.
- `extractRequestToken()` checks `?token=`, `Authorization: Bearer <token>`, or a custom header (`X-Admin-Token` / `X-Ingest-Token`).
- `/settings/rotate-token` rotates `INGEST_TOKEN` or `ADMIN_TOKEN` in the store.

### Minimal Settings UI (`src/ui/`)
- Intentionally minimal while the backend is still incomplete and undergoing testing (dedicated UI work is deferred for later).
- Served as a single self-contained HTML response at `GET /settings` when `Accept` does not request `application/json`.
- Built by interpolating `settingsStyles` (`styles.js`), `settingsTargetScript` (`targetScript.js`), and `settingsClientScript` (`clientScript.js`) into `settingsHtml.js`—no build step, no frontend framework, and no top navigation bar, providing just enough surface to configure and test backend endpoints.
- Fetches provider metadata from `GET /providers` and notifier field schemas from `GET /notifiers` dynamically.

---

## 8. Security Boundaries & Core Invariants

### Trust Boundaries
- **Capability token boundaries:** `ADMIN_TOKEN` gates `/settings*` and `/test/*`; `INGEST_TOKEN` gates `POST /inbound/email` (`verifyToken()` in `src/routes/auth.js`). Unauthenticated public access is limited to `GET /`, `GET /providers`, and `GET /notifiers`.
- **Environment secret precedence:** `getOrInitToken()` (`src/core/config.js`) returns `env[key]` before checking `SETTINGS_KV` / `SETTINGS_STORE`, so env-pinned secrets override KV-stored or rotated tokens.
- **Untrusted inbound surface:** Raw MIME, HTML, and webhook JSON payloads from external senders are normalized by `parseEmail()` before prompt interpolation; deterministic `neverUrgentSenders` and `ignoreKeywords` rules run prior to AI invocation.
- **Runtime portability boundary:** Modules under `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` avoid Cloudflare-only globals so `src/server.js` (Node.js) and `src/worker.js` (Cloudflare Workers) share identical behavior.

### Core Invariants & Failure Modes
| Component | Invariant / Failure Behavior |
|-----------|------------------------------|
| `evaluatePreRules()` (`src/core/rules.js`) | Enforces strict precedence: `neverUrgentSenders` > `ignoreKeywords` > `alwaysUrgentSenders` > `urgentKeywords`. |
| `shouldSuppressForQuietHours()` (`src/core/rules.js`) | Suppresses AI-classified urgent alerts in `[start, end)`; overrides only for `source === "rule"` when `allowPriorityRules !== false`. |
| `runTriage()` (`src/core/triage.js`) | Validates `TRIAGE_SCHEMA` fields and `VALID_ACCOUNT_TYPES`, tries configured models sequentially, and throws an aggregated error if all models fail. |
| `dispatchNotifications()` (`src/core/settings.js`) | Executes enabled matching targets concurrently via `Promise.allSettled()` so one failing channel cannot block others. |
| `notifyFailure()` (`src/routes/inbound.js`, `src/worker.js`) | Secondary alert dispatch is wrapped in `try/catch` so notification errors do not mask the underlying triage failure. |

---

## 9. Quality Gates, Code Review & Testing Strategy

Verification follows a three-layer shift-left model (see [`docs/CODE_REVIEW.md`](./CODE_REVIEW.md) and [`REVIEW.md`](../REVIEW.md)):

- **Layer 1 — Deterministic Automated Gates (`npm run check`):**
  - **`npm run lint` (`eslint.config.js`):** Enforces ESM globals, `local/no-comments` (no comments in JS files to improve AI performance), `no-unused-vars` (`_` prefix), and warns when source/test files exceed 250 non-blank lines.
  - **`npm run typecheck`:** Runs `wrangler types && tsc --noEmit` across `src/**/*` using `.d.ts` files (`checkJs: true`).
  - **`npm test`:** Runs `node --test` over `test/*.test.js` using synthetic emails, `createMemoryStore()`, and mocked `fetch` / `env.AI` bindings (zero live network calls).
  - Enforced on every push and PR via [`.github/workflows/ci.yml`](../.github/workflows/ci.yml).
- **Layer 2 — Independent Clean-Context Review ([`REVIEW.md`](../REVIEW.md)):** A separate session or read-only reviewer verifies invariants, portability, doc sync, and filters false positives before merge.
- **Layer 3 — Risk-Tiered Human Review ([`docs/CODE_REVIEW.md`](./CODE_REVIEW.md) & [`.github/CODEOWNERS`](../.github/CODEOWNERS)):** Routes Tier 2 high-risk paths (auth, ingest, config, store, bindings, CI, governance) to mandatory maintainer approval and rollback verification.

---

# Part II — Target Extensible Framework Architecture (Planned — Phases 5+)

> **Status notice:** Everything in Part II describes the **planned target architecture** for Phases 5–8 in [`docs/PLAN.md`](./PLAN.md). Interfaces and adapters listed here (`EmailSource`, `PromptProfile`, `SecretVault`, `TenantContext`, Vercel/Upstash/OAuth/mobile/SaaS adapters) are **not yet implemented** in `src/`.

To support a **Personal Website**, a **Mobile App (with local/self-hosted models)**, and an **Organization SaaS** without duplicating triage logic, the framework evolves toward a **hexagonal (ports-and-adapters) architecture** around a zero-I/O, runtime-agnostic pure-JS core.

---

## 10. Hexagonal Architecture Overview

```mermaid
flowchart TD
    subgraph Sources["Inbound EmailSource Ports"]
        S1["Cloudflare Email Routing (Implemented)"]
        S2["HTTP Webhooks (Implemented)"]
        S3["Gmail OAuth + PubSub/History (Planned)"]
        S4["Microsoft Graph OAuth + Delta/Webhook (Planned)"]
        S5["JMAP / IMAP IDLE (Planned)"]
    end

    subgraph Core["Pure-JS Framework Core (Zero Platform Globals)"]
        C1["Normalizer -> Canonical EmailEnvelope"]
        C2["Deduplicator (tenantId + accountId + messageId)"]
        C3["Deterministic Pre-Rules"]
        C4["PromptProfile Composer (Categorized & Priority-Merged)"]
        C5["Model Cascade (Local Decision -> Local LLM -> Cloud LLM)"]
        C6["Quiet Hours & Priority Router"]
        C7["Lifecycle Hooks (beforeRules / afterTriage / beforeNotify)"]
        C1 --> C2 --> C3 --> C4 --> C5 --> C6 --> C7
        C3 -->|Rule matched| C6
    end

    subgraph Ports["Cross-Cutting Ports"]
        P1["StateStore (KV / Upstash / SQLite-D1 / Postgres / File)"]
        P2["SecretVault (Env / KV / OS Keychain / KMS)"]
        P3["TenantContext (default | orgId/userId)"]
        P4["AuthProvider (Capability Token | Passkey | OIDC/SSO)"]
    end

    subgraph Channels["Outbound NotificationChannel Ports"]
        N1["External Push (ntfy, Pushover, Telegram, Bark, Gotify, Pushbullet, Discord, Slack, Webhook)"]
        N2["Native Mobile Local Notifications (iOS UNUserNotificationCenter / Android)"]
        N3["Mobile Push Gateways (APNs / FCM) & Web Push"]
    end

    Sources --> C1
    Core <--> Ports
    C7 --> Channels
```

---

## 11. Core Engine & Categorized Prompt Composition

### 11.1 Canonical `EmailEnvelope` (Planned)
All inbound adapters (`EmailSource`) normalize incoming mail into a single runtime-agnostic `EmailEnvelope` before entering the triage pipeline:

- **Identity & threading:** `id`, `messageId`, `threadId`, `inReplyTo`, `sourceId`, `accountId`
- **Participants & metadata:** `from`, `to`, `cc`, `replyTo`, `subject`, `date`, `labels`, `headers`
- **Content:** `bodyText`, `bodyHtml` (sanitized/stripped on demand), `attachmentsMeta` (names/MIME types only—no raw binary passed to prompts by default)

### 11.2 Categorized & Priority-Driven Prompt Composition (`PromptProfile`) (Planned)
Instead of exposing a single monolithic `urgencyPrompt` string to end users, the framework exposes **structured categories and priority tiers** that compile internally into one prompt (or label set for decision models):

| Field | Purpose |
|-------|---------|
| `id` | Stable slug (e.g., `critical_security`, `work_blocker`, `personal_reply`, `newsletter_noise`) |
| `label` | User-facing category name |
| `priority` | Numeric/enum tier (`0` Ignore, `1` Low/Digest, `2` Normal/Work, `3` Critical/Immediate) |
| `notify` | Policy (`always`, `if_urgent`, `never`) |
| `promptGuidance` | User-editable criteria and examples for this category |
| `quietHoursOverride` | Whether matches in this category bypass quiet hours |
| `targetFilter` | Optional channel/target IDs or notification sound/priority overrides |

**Internal Compilation (`composePrompt(profile, email, settings)`):**
1. Merges enabled categories ordered by `priority` (highest first, `priority: 0` compiled as explicit negative exclusions) into a single deterministic instruction block.
2. Enforces a unified output contract (`is_urgent`, `priority`, `category_id`, `account_type`, `confidence`, `reason`, `summary`) so downstream routing can dispatch per category/priority rather than relying on a single boolean.
3. **Backward compatibility:** If a power user sets a raw `urgencyPrompt` override, `composePrompt()` falls back to legacy template interpolation (`{{sender}}`, `{{subject}}`, `{{body}}`, `{{to}}`, `{{date}}`).
4. **Decision-model projection:** For non-generative local classifiers that cannot follow long natural-language instructions, `PromptProfile` projects to discrete category labels, keyword priors, and per-category confidence thresholds.

### 11.3 Lifecycle Hooks & Middleware (Planned)
Host applications register lightweight hooks around `runTriage()` without forking core code:
- `beforeRules(ctx, envelope)` — custom enrichment, sender directory lookup, or PII redaction
- `beforeModel(ctx, envelope, prompt)` — quota enforcement, caching, or token-budget checks
- `afterTriage(ctx, envelope, result)` — metrics, structured audit logs, or SaaS billing events
- `beforeNotify(ctx, envelope, result, targets)` — per-user/org suppression, digest batching, or channel overrides
- `onError(ctx, envelope, err)` — custom telemetry and failure alerts

---

## 12. Pluggable Port Contracts

### 12.1 `EmailSource` (Inbound & Sync Connectors)
Supporting direct email sign-in alongside forwarding requires separating **push ingest** from **stateful sync**:

| Source Type | Mechanism | Best Fit | Key Constraints |
|-------------|-----------|----------|-----------------|
| **Cloudflare Email Routing** *(Implemented)* | Native `email()` Worker handler | Personal web on Cloudflare with custom domain | Requires domain DNS on Cloudflare |
| **HTTP Webhooks** *(Implemented)* | `POST /inbound/email` (CloudMailin, Resend, Mailgun, raw MIME) | Zero-domain serverless deploys | Requires user to set up forwarding rule or inbound address |
| **Microsoft Graph API** *(Planned)* | OAuth 2.0 (`Mail.Read`, `offline_access`) + Change Notification webhooks / `/delta` sync | Outlook.com, Hotmail, Microsoft 365 (Personal, Mobile, Org) | Azure App Registration; webhook subscriptions expire and must be renewed via cron/scheduler |
| **Gmail API** *(Planned)* | OAuth 2.0 (`gmail.readonly`) + Cloud Pub/Sub `users.watch` or `history.list` | Gmail & Google Workspace | Restricted scope triggers **Google OAuth Verification + annual CASA Tier 2 audit** if user mail passes through a remote server (exempt only for Google Cloud Testing mode `<= 100` users, pure on-device processing with no remote server, or Google Workspace Internal org-only apps) |
| **JMAP** *(Planned)* | Stateless HTTPS JSON + EventSource/Push (RFC 8620/8621) | Fastmail, Stalwart, modern self-hosted mail | Very serverless-friendly; limited to JMAP-capable providers |
| **IMAP / IMAP IDLE + XOAUTH2** *(Planned)* | Persistent TCP/TLS socket or periodic `UID` sync | iCloud, Yahoo, Proton Bridge, generic IMAP, mobile background | Not suitable for stateless short-lived serverless functions; requires Node/Docker worker or mobile background task |
| **Unified Mail Aggregators** *(Planned)* | Optional adapter (e.g., Aurinko, Nylas, Unipile) | Org SaaS wanting fast multi-provider launch | Per-mailbox third-party cost; vendor manages provider sync edge cases |

**Sync & Idempotency Ports:**
- `SyncCursorStore` tracks provider watermarks (`historyId`, `deltaLink`, `uidValidity`/`lastUid`, JMAP `state`).
- `DedupeStore` records `(tenantId, accountId, messageId)` with TTL so webhook retries, overlapping poll cycles, and forwarding loops never send duplicate notifications.

### 12.2 `ModelProvider` & Local Inference Cascade (Planned)
Extend `PROVIDER_CATALOG` (`src/providers/index.js`) so a provider can declare `kind: "llm" | "decision"` and support multi-stage cascades:

- **Generative LLMs:** Cloud APIs (`cloudflare`, `openai`, `anthropic`, `gemini`) and local/self-hosted LLM runtimes (`ollama`, `llama.cpp`, `mlc-llm`, Apple Foundation Models / Android AICore bridges via OpenAI-compatible or native host adapter).
- **Decision / Classification Models:** Fast, zero-token models returning `{ label, score, scoresByCategory }`—including `@cf/cloudflare/clef` (edge), `onnxruntime` / `transformers.js` (Node/Web/Mobile), Apple `CoreML`, and Android `LiteRT` / `MediaPipe`.
- **Two-Stage Cascade:** Run a local decision model first (milliseconds, $0, offline-capable). If confidence falls inside `[lowThreshold, highThreshold]`—or matches an escalated category—fall back to a local or cloud LLM.

### 12.3 `NotificationChannel` (Planned Extensions)
Keep the existing 9 external push channels in `NOTIFIER_REGISTRY` (`ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, `webhook`) and add:
- `local-mobile`: Host-injected bridge invoking iOS `UNUserNotificationCenter` or Android `NotificationManager` directly when triage runs on-device.
- `apns` / `fcm`: Direct mobile app push delivery when triage runs on a backend server (Personal Cloud Relay or Organization SaaS).
- `web-push`: Optional VAPID Web Push for browser/PWA notifications.

### 12.4 `StateStore`, `SecretVault` & `TenantContext` (Planned)
- **`TenantContext`:** `{ orgId, userId, accountId }` passed explicitly through core calls, defaulting to `"default"` in single-user mode so personal deployments pay zero complexity overhead.
- **`StateStore` adapters:**
  - *Implemented:* `SETTINGS_KV` (Cloudflare KV), `createFileStore` (Node JSON), `createMemoryStore` (tests/ephemeral).
  - *Planned:* `createUpstashStore` (HTTP Redis for Vercel/serverless), `createSqlStore` (Cloudflare D1, SQLite for Docker/mobile, PostgreSQL for Org SaaS).
- **`SecretVault`:** Dedicated port for OAuth refresh tokens, provider API keys, and channel secrets (`env`/KV for personal web, iOS Keychain / Android Keystore on mobile, KMS envelope encryption in Org SaaS).

### 12.5 `RuntimeHost` & Quick-Deploy Matrix

| Hoster / Runtime | Quick-Deploy Mechanism | State & Scheduler | Inbound & AI Fit | Key Trade-offs |
|------------------|------------------------|-------------------|------------------|----------------|
| **Cloudflare Workers** *(Implemented)* | Deploy to Cloudflare Button (`wrangler.jsonc`) | `SETTINGS_KV` *(implemented)*; D1 / Cron Triggers / Queues *(planned)* | Native `email()` routing + Webhooks + Workers AI | Strongest $0 all-in-one tier; 10–30s CPU/subrequest limits on Free plan |
| **Vercel** *(Planned)* | Deploy to Vercel Button + Upstash Marketplace integration | Upstash Redis (HTTP) + Vercel Cron | HTTP Webhooks, OAuth webhook push (`Gmail Pub/Sub`, `MS Graph`), JMAP | **No native SMTP/email routing**; **Hobby Cron limited to 1x/day** (sub-daily polling requires Pro, QStash, or external cron); no free built-in LLM |
| **Deno Deploy / Netlify** *(Planned)* | Deploy Button / Git template (`fetch` handler reuse) | Deno KV / Netlify Blobs + Cron/Scheduled Functions | HTTP Webhooks + OAuth push webhooks | Zero-boilerplate Web `Request`/`Response` reuse; no native SMTP |
| **Railway / Render / Fly.io / Docker** *(Planned)* | One-click template / `Dockerfile` (`src/server.js`) | SQLite volume or managed Postgres | Webhooks, OAuth polling, **persistent IMAP IDLE**, local Ollama / ONNX sidecar | Easiest non-serverless path for IMAP IDLE and self-hosted local models; free tiers are limited or sleep when idle |

---

## 13. Target Product Topologies (3 Environments)

### 13.1 Product 1 — Personal Website (Cloud Quick-Deploy or Self-Hosted)
- **Topology:** Single-tenant (`TenantContext = "default"`), capability-token or passkey auth, minimal or upgraded web UI.
- **Ingest:** Cloudflare Email Routing, CloudMailin/Resend webhooks, JMAP, or user-supplied BYO-OAuth credentials (keeping Google Cloud project in personal/Testing mode).
- **Inference & Delivery:** Cloudflare Workers AI, BYO cloud API key, or self-hosted Ollama → external push (`ntfy`, Pushover, Telegram, etc.).

### 13.2 Product 2 — Mobile App (iOS / Android)
- **Topology:** Consumes the pure-JS core inside the app runtime (e.g., React Native / Capacitor / embedded JS bridge) backed by local SQLite (`StateStore`) and OS Keychain/Keystore (`SecretVault`).
- **Ingest (2 modes):**
  1. *Fully On-Device Sync:* App holds user OAuth/IMAP/JMAP tokens locally and runs periodic background sync (`BGAppRefreshTask` on iOS, `WorkManager` on Android). Keeping Gmail OAuth tokens and email bodies strictly on-device avoids operating a remote server that processes user mail.
  2. *Silent-Push Wakeup Relay (for near-real-time iOS/Android):* Lightweight stateless relay receives a Gmail Pub/Sub or MS Graph ping (metadata only, no mail storage) and sends a silent APNs/FCM wakeup so the app fetches and triages the email locally.
- **Inference & Delivery:** Local decision model (`CoreML` / `LiteRT` / `ONNX`) → local quantized LLM (`llama.cpp` / `MLC-LLM`) or user's self-hosted Ollama over Tailscale/VPN, with optional cloud fallback → `local-mobile` OS notifications mapped to priority channels/sounds.

### 13.3 Product 3 — Organization / Multi-Tenant Service
- **Topology:** Horizontally scaled backend (Node.js/Docker workers or edge API + background job queue) with PostgreSQL (`StateStore`), Redis (`DedupeStore` + rate limiting), and KMS (`SecretVault`).
- **Auth & Governance:** OIDC/SAML SSO (`AuthProvider`), RBAC (`org_admin`, `member`), and hierarchical `PromptProfile` merging (`orgLockedPolicies` + `orgDefaults` + `userOverrides`).
- **Ingest & Compliance:** Enterprise Microsoft 365 tenant consent (`Mail.Read` / Exchange transport rule) or Google Workspace Internal / CASA Tier 2 verified app; structured audit logs (`afterTriage` hook) and metering; delivery to Slack, Microsoft Teams, webhooks, or managed mobile APNs/FCM.

---

## 14. Repository & Packaging Strategy

Should the three products live in separate GitHub repositories? **Yes—with this repository acting as the shared framework core and reference personal web deployment:**

| Artifact | Recommended Repo | Rationale |
|----------|------------------|-----------|
| **Framework Core + Reference Personal Website/Server** | **This repository** (evolving `src/core/`, `src/providers/`, `src/notifiers/` into a clean, exportable package boundary such as `@email-triage/core` alongside `src/worker.js`, `src/server.js`, and quick-deploy host adapters) | Keeps core triage logic, prompt composer, schemas, providers, notifiers, and automated tests in one versioned source of truth. Quick-deploy templates (Cloudflare, Vercel, Docker) can live here as thin entrypoints unless platform boilerplate diverges. |
| **Mobile App (iOS / Android)** | **Separate GitHub repository** (consumes the core package via npm/GitHub Packages/submodule) | Native mobile builds require Xcode/Gradle, CocoaPods, store metadata, signing certificates, native ONNX/CoreML/LiteRT bindings, and independent App Store / Play Store release cadences that would bloat this repo's CI (`npm run check`). |
| **Organization SaaS Platform** | **Separate (typically private) GitHub repository** (consumes the core package) | SaaS adds multi-tenant DB migrations, billing, SAML/OIDC SSO, KMS secrets, compliance/CASA audit boundaries, and proprietary org dashboards that have different security, licensing, and deployment lifecycles from an open-source personal tool. |
