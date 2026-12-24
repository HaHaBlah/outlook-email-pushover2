# Technical Architecture

Covers the **currently implemented v1 + Phases 5–8 codebase** verified against `src/`. For product topologies and separate Mobile/SaaS repository boundaries, read [`docs/TARGET_ARCHITECTURE.md`](./TARGET_ARCHITECTURE.md) and [`docs/MOBILE_BRIDGE.md`](./MOBILE_BRIDGE.md). For review invariants and CI gates, read [`REVIEW.md`](../REVIEW.md).

`outlook-email-pushover` is an AI email triage service built around a **portable core** (`src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, `src/app.js`). It runs on **Cloudflare Workers** (`src/worker.js`) and standalone **Node.js** (`src/server.js`) with identical routing and triage behavior.

---

## Pipeline

```mermaid
flowchart TD
    E1["Cloudflare Email Routing<br/>worker.email()"] --> P["parseEmail()<br/>src/core/parse-email.js"]
    E2["HTTP Webhooks<br/>POST /inbound/email & POST /inbound/message"] --> AUTH["authorizeRequest() / AUTH_PROVIDER<br/>src/routes/auth.js"]
    AUTH --> P
    P --> ENV["emailToEnvelope() / normalizeInboundMessagePayload()<br/>src/core/envelope.js / inbound-message.js"]
    ENV --> OPT["DedupeStore & Buffer Adapters (Persistent / DO)<br/>sync-stores.js / stores/persistent-buffer.js / cloudflare-do-buffer.js"]
    OPT --> R["beforeRules + evaluatePreRules()<br/>src/core/rules.js"]
    R -->|Rule matched| Q["shouldSuppressForQuietHours() + Cooldown<br/>rules.js / triage.js"]
    R -->|No rule match| PR["PromptProfile composePrompt() or Legacy<br/>src/core/prompt-profile.js"]
    PR --> AI["beforeModel + runDecisionStage() + createModelInvoker()<br/>src/providers/index.js & decision.js"]
    AI --> V["Validate schema, account_type & category policy<br/>src/core/triage.js"]
    V --> Q
    Q -->|Urgent & not suppressed & not dryRun| D["beforeNotify + dispatchNotifications()<br/>Promise.allSettled -> src/notifiers/index.js"]
    Q -->|Non-urgent or suppressed| DONE["afterTriage -> Return TriageResult"]
    D --> DONE
    P -.->|Unhandled error| ERR["onError / notifyFailure()<br/>context.js / routes/inbound.js"]
    AI -.->|All models failed| ERR
```

---

## Module Map

| Path | Responsibility |
|------|----------------|
| `src/index.js` | Package root export boundary re-exporting `core`, `providers`, `notifiers`, `connectors`, and `handleRequest` |
| `src/worker.js` | Cloudflare Worker entry point (`fetch`, `email`) and legacy Pushover/helper exports |
| `src/app.js` | Shared Web `Request` / `Response` router (`handleRequest`) used by Workers and Node.js |
| `src/server.js` | Node.js HTTP server adapter (`createNodeHandler`, `startNodeServer`, `createFileStore` with `delete`) |
| `src/core/index.js` | Core barrel export boundary (`./core` in `package.json` `exports`; `.` maps to `./src/index.js`) |
| `src/core/config.js` | Token lifecycle (`getExistingToken`, `isSetupPending`, `setInitialToken`, `getOrInitToken`, `rotateToken`), `DEFAULT_MODELS`, `VALID_ACCOUNT_TYPES`, `TRIAGE_SCHEMA`, `TRIAGE_SCHEMA_NO_SUMMARY`, `TRIAGE_SCHEMA_CATEGORIZED`, `TRIAGE_SCHEMA_CATEGORIZED_NO_SUMMARY`, `getTriageSchema` |
| `src/core/context.js` | `DEFAULT_TENANT_CONTEXT`, `resolveTenantContext`, `isDefaultTenant`, `tenantScopeKey`, `normalizeHooks`, `runLifecycleHook` |
| `src/core/envelope.js` | Canonical `MessageEnvelope` / `EnvelopeBatch` (`VALID_SOURCE_KINDS`, `VALID_CONVERSATION_TYPES`, `parseSenderIdentity`, `formatEnvelopeSender`, `isEnvelopeBatch`, `isMessageEnvelope`, `normalizeEnvelope`, `emailToEnvelope`) |
| `src/core/store.js` | Store abstraction (`createKvStore`, `createMemoryStore`, `createUpstashStore`, `createSqlStore`, `resolveStore`) with optional `expirationTtl` and `delete(key)` |
| `src/core/secret-vault.js` | Encrypted Web Crypto AES-256-GCM `SecretVault` (`createMemorySecretVault`, `createEncryptedSecretVault`, `resolveSecretVault`, `sanitizeSettingsForExport`) |
| `src/core/org-policy.js` | Multi-tenant policy inheritance (`resolveEffectiveSettings`, `getOrgPolicy`, `saveOrgPolicy`, `applyOrgPolicyIfPresent`) |
| `src/core/auth-provider.js` | Pluggable `AuthProvider` hooks (`createCapabilityTokenAuthProvider`, `createRbacAuthProvider`) |
| `src/core/stores/upstash.js` | Upstash Redis REST `StateStore` adapter (`createUpstashStore`) |
| `src/core/stores/sql.js` | Portable SQL/D1/SQLite/Postgres `StateStore` adapter (`createSqlStore`) |
| `src/core/stores/persistent-buffer.js` | `StateStore`-backed `ConversationBuffer` adapter (`createPersistentConversationBuffer`) |
| `src/core/inbound-message.js` | Multi-source webhook normalizer (`normalizeInboundMessagePayload`) for `POST /inbound/message` and `POST /test/message` |
| `src/connectors/` | `CONNECTOR_CATALOG`, `base.js` (`createConnectorRunner`, `createWebhookRelay`, `createConnectorHealth`), `oauth.js`, `crypto-utils.js`, email (`ms-graph`, `gmail`, `jmap`, `imap`), chat (`telegram-mtproto`, `slack`, `discord`, `whatsapp`, `teams`, `telegram-bot`, `matrix`), and events (`ops-webhook`, `android-notification`) |
| `src/runtimes/node-imap-transport.js` | Node `node:net`/`node:tls` socket transport for IMAP/IDLE (`createNodeImapTransport`) |
| `src/runtimes/sqlite-store.js` | Node `node:sqlite` wrapper (`createNodeSqliteStore`) |
| `src/runtimes/cloudflare-do-buffer.js` | Optional Cloudflare Durable Object buffer (`ConversationBufferDO`, `createDurableObjectBufferClass`, `createDurableObjectBufferClient`) |
| `src/runtimes/vercel.js` | Vercel Web handler adapter (`createVercelHandler`, `handleVercelRequest`) |
| `src/runtimes/deno.js` | Deno Deploy & Deno KV adapter (`createDenoKvStore`, `createDenoHandler`, `startDenoServer`) |
| `src/core/sync-stores.js` | `DedupeStore` & `SyncCursorStore` (`buildDedupeKey`, `buildCursorKey`, `createMemoryDedupeStore`, `createStoreBackedDedupeStore`, `createMemorySyncCursorStore`, `createStoreBackedSyncCursorStore`) |
| `src/core/conversation-buffer.js` | Optional `ConversationBuffer` (`DEFAULT_BUFFER_CONFIG`, `resolveBatchMode`, `evaluateStructuralFilter`, `createConversationBuffer`) for chat burst coalescing, sliding context, noise filtering, and alert cooldown/escalation |
| `src/core/prompt-profile.js` | `DEFAULT_PROMPT_PROFILE`, `normalizePromptProfile`, `projectProfileForDecisionModel`, `renderLegacyPrompt`, `composePrompt` |
| `src/core/settings.js` | `DEFAULT_SETTINGS`, `DEFAULT_RULES` (incl. `alwaysUrgentConversations`, `ignoreConversations`), `promptProfile`, tenant-scoped storage keys, `getNotificationTargets`, `dispatchNotifications` (with optional `categories` / `targets` filtering) |
| `src/core/parse-email.js` | Email parsing via `postal-mime`, RFC 2047 `decodeMimeHeader`, `stripHtml`, webhook JSON extraction, `parseEmailSimple` fallback |
| `src/core/rules.js` | Deterministic pre-rules (`evaluatePreRules` for legacy emails, `MessageEnvelope`, and `EnvelopeBatch`), typed sender/conversation matchers (`matchesSenderPattern`, `matchesConversationPattern`), keyword/regex matching, quiet hours (`shouldSuppressForQuietHours` with `quietHoursOverride`) |
| `src/core/triage.js` | `triageEnvelope()` & `runTriage()` orchestration, dedupe, lifecycle hooks, `PromptProfile`/legacy prompt selection, category policy enforcement, schema validation, cooldown tracking, payload formatting |
| `src/core/notification-format.js` | Channel-agnostic title, `From:`/`To:` metadata, UTF-8/character truncation, markup escaping (`escapeMarkupBounded`) |
| `src/providers/` | `PROVIDER_CATALOG` (`index.js` with `kind: "llm" | "decision"`), `cloudflare.js`, `openai.js`, `anthropic.js`, `gemini.js`, `decision.js` (`createLocalDecisionProvider`, `normalizeDecisionOutput`, `createModelCascade`), JSON/Clef helpers (`utils.js`) |
| `src/notifiers/` | `NOTIFIER_REGISTRY` (`index.js`) and 12 channel adapters (`ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, `webhook`, `local-mobile`, `apns`, `fcm`) with thread grouping/collapse support |
| `src/routes/` | Auth helpers (`auth.js` incl. `authorizeRequest`, `ADMIN_SESSION_COOKIE`, `constantTimeEqual`, `wantsHtml`, `isSameOriginRequest`), first-run setup & login (`setup.js`), settings routes (`settings.js` with `sanitizeSettingsForExport`), diagnostics (`diagnostics.js` incl. `POST /test/message`), webhook ingest & `notifyFailure` (`inbound.js` incl. `POST /inbound/message` and `resolveDedupeStore`) |
| `src/ui/` | Zero-build **single-page harness** (`setupHtml.js`, `settingsHtml.js`, `styles.js`, `uiHelpers.js`, `targetScript.js`, `profileScript.js`, `testPipelineScript.js`, `clientScript.js`) with light/dark theme, Quick Start wizard, channel autofill, browser timezone autofill, sticky save bar, and JSON import |
| `src/*.d.ts`, `src/**/*.d.ts` | TypeScript declarations checked via `tsc --noEmit` (`checkJs: true`) |
| `scripts/deploy-cloudflare.js` | Zero-GitHub Cloudflare deploy CLI (Wrangler OAuth, deploy, `stdin` secret setup) |
| `test/` | **Offline** `node --test` suites split by domain (`parse-email`, `rules`, `settings`, `triage`, `triage-pipeline`, `envelope`, `conversation-buffer`, `prompt-profile`, `sync-stores`, `stores`, `inbound-message`, `runtimes`, `secret-vault`, `telegram-mtproto`, `email-connectors`, `chat-event-connectors`, `decision-cascade`, `mobile-notifiers`, `multi-tenant`, `providers`, `notifiers`, `notifiers-full`, `notification-format`, `routes`, `deploy-script`, `worker`) |

---

## Runtimes & Storage

- **Cloudflare Workers (`src/worker.js`):** `fetch(request, env, _ctx)` delegates to `handleRequest(request, env)`. `email(message, env, _ctx)` reads `message.raw`, loads settings via `getSettings(env)`, parses via `parseEmail()`, and calls `runTriage()` with `dispatchNotifications`; unhandled errors invoke `notifyFailure()` and rethrow. Configured in [`wrangler.jsonc`](../wrangler.jsonc) with `AI` and `SETTINGS_KV` (zero required `vars`; `DEFAULT_SETTINGS.aiGatewayId` defaults to `""` for direct Workers AI).
- **Node.js (`src/server.js`):** `createNodeHandler(env)` adapts Node HTTP messages into standard Web `Request` / `Response` objects for `handleRequest()`. `startNodeServer({ port, env, dataFile })` persists state via `createFileStore(dataFile)` or `createMemoryStore()`.
- **Store resolution (`src/core/store.js`):** `resolveStore(env)` selects `env.SETTINGS_STORE` → `createKvStore(env.SETTINGS_KV)` → `createSqlStore(env.SETTINGS_DB)` → `createUpstashStore(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN)` → `null` (read-only defaults from `DEFAULT_SETTINGS` and `env`).

---

## Core Triage Pipeline

### Email Parsing (`src/core/parse-email.js`)
`parseEmail(rawEmail, { maxBodyLength = 2000 })` returns `{ from, to, replyTo, subject, body, date, messageId }`:
1. **Webhook JSON payloads (`extractFromJsonPayload`):** Supports Resend Inbound (`data` wrapper), CloudMailin (`envelope`, `headers`, `plain`, `html`), Mailgun-style (`body-plain`, `body-html`), and generic JSON (`email` wrapper or top-level `from`/`sender`/`subject`/`body`/`text`/`html`).
2. **Raw MIME:** Parses via `postal-mime`, decodes RFC 2047 Base64/Q-encoded headers (`decodeMimeHeader`), prefers plain text over `stripHtml(parsed.html)`, and trims `body` to `maxBodyLength`.
3. **Fallback:** `parseEmailSimple()` extracts `From:`, `To:`, `Subject:`, and stripped body if `PostalMime.parse` throws.

### Pre-Rules & Quiet Hours (`src/core/rules.js`)
`evaluatePreRules(input, settings)` accepts legacy emails, canonical `MessageEnvelope`, or `EnvelopeBatch` (`messages` only, excluding already-triaged `contextMessages`) in strict precedence:
1. `neverUrgentSenders` (for a batch: matches only when all new messages match) → `is_urgent: false` (`AUTOMATED`, `priority: 0`)
2. `ignoreConversations` → `is_urgent: false` (`AUTOMATED`, `priority: 0`)
3. `ignoreKeywords` → `is_urgent: false` (`AUTOMATED`, `priority: 0`)
4. `alwaysUrgentSenders` (for a batch: matches when any new message matches) → `is_urgent: true` (`PERSONAL`, `priority: 3`)
5. `alwaysUrgentConversations` → `is_urgent: true` (`WORK`, `priority: 3`)
6. `urgentKeywords` → `is_urgent: true` (`WORK`, `priority: 2`)

- **Sender patterns (`matchesSenderPattern`):** Exact address (`a@b.com`), `@domain`, bare domain/subdomain (`domain.com`), `*` wildcards, untyped `id`/`handle`/`displayName` matching, and typed prefixes (`id:`, `handle:`, `name:`, `email:`).
- **Conversation patterns (`matchesConversationPattern`):** Exact `id`, case-insensitive `name`, `*` wildcards, and typed prefixes (`id:`, `type:`, `name:`).
- **Keyword patterns (`matchesKeyword`):** Case-insensitive substring or `/pattern/flags` regex evaluated against `subject + "\n" + body`.
- **Quiet hours (`shouldSuppressForQuietHours`):** Checks `[start, end)` (`HH:MM`, handling overnight wraparound `start > end`) adjusted by `timezoneOffsetMinutes`. Suppresses AI-classified urgent alerts; bypasses suppression for `source === "rule"` when `allowPriorityRules !== false` or when a matched `PromptProfile` category sets `quietHoursOverride: true`.

### Multi-Source Envelopes, Buffering, Categorized Prompts & AI Fallback
- **`TenantContext` & Lifecycle Hooks (`src/core/context.js`):** Defaults to `{ orgId: "default", userId: "default", accountId: "default" }` (preserving the legacy `"settings"` storage key); supports `beforeRules`, `beforeModel` (prompt rewrite or `{ verdict }` short-circuit), `afterTriage`, `beforeNotify`, and error-isolated `onError`.
- **`ConversationBuffer` (`src/core/conversation-buffer.js`):** Optional per-conversation chat buffer with stateless immediate bypass for email/non-buffered kinds, structural noise pre-filters (`system_event`, `empty_message`, `muted_conversation`, `unmentioned_group` with mention/reply/VIP/burst exceptions), urgent fast-path flush, `debounceMs`/`maxWaitMs`/`maxBatchSize` windowing, TTL/size-bounded sliding `contextMessages`, and alert cooldown with priority escalation.
- **`DedupeStore` & `SyncCursorStore` (`src/core/sync-stores.js`):** In-memory and `StateStore`-backed adapters scoped by tenant/account (`expirationTtl` enforced on `createKvStore` and `createMemoryStore`).
- **AI Classification (`src/core/triage.js`, `src/core/prompt-profile.js`):**
  1. `triageEnvelope()` selects `composePrompt()` when a `PromptProfile` is configured (unless overridden by a custom raw `urgencyPrompt`) or for default chat envelopes/batches, and `renderLegacyPrompt()` otherwise (preserving v1 `{{sender}}`, `{{subject}}`, `{{body}}`, `{{to}}`, `{{date}}` markers). `runTriage()` wraps email inputs via `emailToEnvelope()` and delegates to `triageEnvelope()`.
  2. `getConfiguredModels(env, settings)` resolves model order from `settings.aiModels` → `env.AI_MODELS` → `DEFAULT_MODELS`.
  3. `triageEnvelope()` iterates models sequentially, validating `getTriageSchema(settings.summarize !== false, { categorized })` and `VALID_ACCOUNT_TYPES` (`PERSONAL`, `WORK`, `AUTOMATED`, `OTHER`), applying `PromptProfile` category policies (`notify: "always" | "never"`, `quietHoursOverride`, `targetFilter`), and throwing an aggregated error only if all models fail.
  4. When `settings.summarize === false` or a model (such as `@cf/cloudflare/clef`) returns an empty `summary`, `_meta.summarized` becomes `false` and `formatNotificationPayload()` passes the full bounded body (or chronological chat transcript).
  5. `TriageResult` includes `priority`, `category_id`, and `confidence`, and `_meta` records `model`, `provider`, `source` (`"ai" | "decision" | "rule" | "hook" | "dedupe"`), `matchedRule`, `suppressedByQuietHours`, `suppressedByCooldown`, `deduplicated`, `quietHoursOverride`, `categoryId`, `priority`, `dispatched`, `summarized`, `fallbackAttempts`, `durationMs`, `tenant`, optional `cascade` (`{ stage, escalated, decisionScore, decisionLabel, escalationReason? }`), and `dispatch`.
- **Package export boundaries (`package.json`):** Exposes `.` (`./src/index.js`), `./core`, `./providers`, `./notifiers`, `./connectors`, `./app`, `./server`, `./worker`, `./stores`, `./runtimes/vercel`, `./runtimes/deno`, and `./runtimes/cloudflare-do`.

---

## AI Providers (`src/providers/`)

`PROVIDER_CATALOG` (`src/providers/index.js`) registers five adapters (`kind: "llm" | "decision"`), with LLM adapters invoked via `createModelInvoker(settings, env)`:

| Provider ID | Adapter | Key Behavior & Gotchas |
|-------------|---------|------------------------|
| `cloudflare` | `cloudflare.js` | `kind: "llm"`. Calls `env.AI.run()` with optional AI Gateway (`AI_GATEWAY_ID`); normalizes `@cf/cloudflare/clef` via `normalizeClefOutput()`; uses `json_object` for `cloudflare/auto`, `json_schema` with `json_object` fallback on schema/JSON-mode errors for other models; reads `response` or `choices[0].message.content`. |
| `openai` | `openai.js` | `kind: "llm"`. Posts to `{baseUrl}/chat/completions` (OpenAI, OpenRouter, Groq, Ollama); allows keyless requests when `baseUrl` includes `localhost`, `127.0.0.1`, or `ollama`; retries without `response_format` on HTTP 400 `response_format` errors. |
| `anthropic` | `anthropic.js` | `kind: "llm"`. Posts to `{baseUrl}/messages` with `x-api-key` and `anthropic-version: 2023-06-01`, reading the first `text` block. |
| `gemini` | `gemini.js` | `kind: "llm"`. Posts to `{baseUrl}/models/{model}:generateContent` with `responseMimeType: "application/json"`. |
| `local-decision` | `decision.js` | `kind: "decision"`. Stage 1 local classifier (`createLocalDecisionProvider`, `normalizeDecisionOutput`, `createModelCascade`) scoring extracted message text (never compiled LLM prompts). Rejected by `createModelInvoker()` and filtered out of `/settings` `#aiProvider`. |

All text responses pass through `parseModelJson()` (`src/providers/utils.js`), stripping markdown code fences and extracting JSON objects from surrounding prose.

---

## Notification Layer (`src/notifiers/` & `src/core/settings.js`)

- **Target resolution:** `getNotificationTargets(env)` reads `settings.notificationTargets`, falling back to a legacy Pushover target from `env.PUSHOVER_APP_TOKEN` and `env.PUSHOVER_USER_KEY` when none are saved.
- **Dispatch:** `dispatchNotifications(env, payload, options)` uses `options.targets` when provided or resolves targets via `getNotificationTargets(env, options.tenant)`, filters targets with `enabled !== false`, matching `accountTypes` (when non-empty), and matching `categories` (when non-empty and `payload.categoryId` is set), then runs all active targets concurrently via `Promise.allSettled()` so one failure stays isolated.
- **Channels (`NOTIFIER_REGISTRY`):** 12 adapters — `ntfy`, `pushover`, `telegram` (plus `fetchTelegramChats` for `getUpdates` and `replaceMessageId` `editMessageText`), `bark`, `gotify`, `pushbullet`, `discord`, `slack`, `webhook`, `local-mobile`, `apns`, and `fcm`.
- **Full-message channel formatting (`summarized === false`):** `src/core/notification-format.js` (`buildEmailTitle`, `buildMetadataLines`, `buildFooterLines`, `composeBoundedMessage`, `escapeMarkupBounded`) preserves headers/footers while bounding bodies to channel limits:
  - **Bark (`bark.js`):** Title `120` chars, `From: ... | To: ...` native `subtitle` (`180` chars, overflowing full metadata lines to body header if longer), `3500`-char body, switches to `application/x-www-form-urlencoded` POST body when query length exceeds `1000`.
  - **Discord (`discord.js`):** Embed `title` (`256`), `author` (`256`), inline `From`/`To` `fields` (`256`), `3800`-char `description`, category `footer`.
  - **Telegram (`telegram.js`) & Slack (`slack.js`):** Entity-safe HTML (`4096` chars) or mrkdwn (`12000` chars) with formatted subject/`From`/`To` header and italicized/plain footer, falling back to plain `composeBoundedMessage` if header+footer overhead leaves no body budget.
  - **Pushover (`pushover.js`) & ntfy (`ntfy.js`):** Pushover clamps priority to `[-2, 2]`, caps title at `250` and both summarized and full messages at `1024` chars (priority `2` defaults `retry: 60`, `expire: 3600`), and returns `{ request }` when provided; ntfy caps title at `150` chars, body at `4000` UTF-8 bytes, RFC 2047 UTF-8 Base64-encodes non-Latin-1 header values, and deterministically sanitizes `X-Sequence-ID` to `^[A-Za-z0-9_-]{1,64}$`.
  - **Gotify (`gotify.js`), Pushbullet (`pushbullet.js`) & Webhook (`webhook.js`):** Gotify and Pushbullet cap title at `150` chars with full `From:`/`To:` header + body; `webhook.js` uses the caller's `title` (`120` chars via `runTriage()`, `150` fallback when omitted) and emits structured `to`, `body`, `date`, `summarized`, and `timestamp` fields.

---

## HTTP Routing, Auth & Single-Page Harness (`src/routes/`, `src/ui/`)

- **Auth & Tokens (`src/routes/auth.js`, `src/routes/setup.js`, `src/core/auth-provider.js`, `src/core/config.js`):** Every protected route calls `authorizeRequest()` — delegating to `env.AUTH_PROVIDER` (`createRbacAuthProvider()`, returning `401` or `403` when roles fail, restricting `/settings/rotate-token` to `org_admin`, omitting global `_meta.ingestToken` for non-admin principals, and pinning `auth.tenant` on `POST /inbound/message` against `payload.tenant` spoofing) or falling back to capability tokens (`ADMIN_TOKEN` for `/settings*` and `/test/*`, `INGEST_TOKEN` for `POST /inbound/email` and `POST /inbound/message`). `verifyToken()` / `authorizeRequest()` compare against `getExistingToken()` via `constantTimeEqual()` without silently mutating the store on unauthenticated requests; first-run browser deploys claim the workspace once via `POST /setup/init` (`isSetupPending()`). `extractRequestToken()` checks `?token=`, `Authorization: Bearer <token>`, `X-Admin-Token` / `X-Ingest-Token`, and (on admin routes only, never inbound webhooks) the `et_admin_token` `HttpOnly; SameSite=Strict` cookie (same-origin CSRF enforced on non-`GET`/`HEAD` cookie requests).
- **Routes (`src/app.js`):** Delegated to `setup.js`, `settings.js`, `diagnostics.js` (incl. `POST /test/message`), and `inbound.js` (`POST /inbound/email`, `POST /inbound/message`); public discovery/landing endpoints are `GET /` (plain text for non-HTML, setup/login HTML for browsers), `GET /providers`, and `GET /notifiers`. See [`docs/API.md`](./API.md) for the full HTTP contract.
- **Zero-build single-page harness (`src/ui/`):** `GET /` and unauthenticated browser `GET /settings` (`401`) render `setupHtml.js`; authenticated `GET /settings` serves `settingsHtml` composed from `styles.js`, `uiHelpers.js`, `targetScript.js`, `profileScript.js`, `testPipelineScript.js`, and `clientScript.js`, sending `X-Admin-Token` headers (or the `HttpOnly` session cookie) and querying `/providers` and `/notifiers` dynamically.

---

## Trust Boundaries & Failure Modes

- **Capability token, `AUTH_PROVIDER` & secret boundaries:** `authorizeRequest()` gates all state mutations, diagnostics, and webhook ingest; `env[key]` overrides KV/file tokens, so `/settings/rotate-token` does not replace env-pinned secrets. Under `AUTH_PROVIDER`, `POST /inbound/message` enforces `auth.tenant` and ignores untrusted `payload.tenant` hints, and `orgLockedPolicies` (`src/core/org-policy.js`) cannot be weakened by `userOverrides` (and are never baked into raw user settings on save/reset). `SecretVault` entries are AES-256-GCM encrypted at rest and recursively stripped by `sanitizeSettingsForExport()`.
- **Untrusted inbound surface:** Raw MIME, HTML, and webhook JSON from external senders are normalized by `parseEmail()` or `normalizeInboundMessagePayload()` (bounded by `MAX_INBOUND_BYTES`) before prompt interpolation, and deterministic `neverUrgentSenders` / `ignoreConversations` / `ignoreKeywords` rules filter traffic prior to AI invocation.
- **Portable core boundary:** `src/core/`, `src/providers/`, `src/notifiers/`, `src/routes/`, and `src/app.js` use standard Web/JS APIs only so `src/server.js` stays behaviorally identical to `src/worker.js`.
- **Error isolation:** `dispatchNotifications()` uses `Promise.allSettled()`; unhandled failures in `worker.email()`, `POST /inbound/email`, `POST /inbound/message` (skipped when `ConversationBufferDO` already sets `alerted: true`), and `ConversationBufferDO.flushPending()` (`reportDoFailure`) run alerting inside a secondary `try/catch` so alert errors never hide the root error.
