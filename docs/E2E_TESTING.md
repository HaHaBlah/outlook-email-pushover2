# User End-to-End Testing Plan

Stage-by-stage **live** verification runbooks (Stages 1–5, all implemented in `src/`). Automated mocked checks remain in `npm run check`; deploy flags, CLI troubleshooting, and rollback commands live in [`docs/DEPLOYMENT.md`](./DEPLOYMENT.md); route contracts and schemas live in [`docs/API.md`](./API.md).

## Leading Words & Feedback Loop

- **offline** — deterministic mocked `npm run check` gate (`eslint`, `wrangler types && tsc --noEmit`, `node --test`).
- **live** — real runtime, real LLM provider, real transport, and real device notification.
- **canary** — isolated staging Worker (`--name email-triage-canary`) or local Node port, disposable push channel (e.g., private `ntfy` topic or test Telegram group), and **synthetic** payloads.
- **`green` / `red`** — binary observable outcome: positive probes deliver as specified (`green`); auth, noise, and suppression probes reject or stay silent (`red`).
- **sign-off** — exhaustive exit gate closing a stage before advancing.

When any **live** probe fails, add an **offline** regression test in `test/` (plus a 1-line check in [`REVIEW.md#learned-rules`](../REVIEW.md#learned-rules) for recurring failure classes) before closing **sign-off**.

---

## Shared Pre-Flight & Canary Setup

1. Confirm `npm run check` exits `0`.
2. Provision an isolated **canary** target (Worker `--name email-triage-canary` or local `src/server.js` with a temp `dataFile`) and a disposable push channel (e.g., private `ntfy` topic plus one mobile channel you rely on; note unauthenticated `https://ntfy.sh` can return `42908` from Cloudflare Workers shared egress IPs, so prefer an authenticated `ntfy.sh` token, custom ntfy `server`, or Pushover/Telegram).
3. Keep credentials in `.dev.vars` or Wrangler secrets (`npx wrangler secret put`), using **synthetic** domains and dummy tokens (`example.com`, `test-admin-token`) in saved logs.
4. Export current config via `GET /settings/export` before mutating rules or prompts.
5. Keep `npm run tail` (Cloudflare Workers) or server stdout (Node.js) open during every probe so silent model fallback errors surface immediately.

---

## Stage 1 — v1 Baseline: Deploy, UI, Email Ingest, Rules, Multi-Provider & Push

*Status: **Implemented (Phases 1–4)** — runnable today.*

### Entry Paths & First-Run Setup
- **Option A (`npm run quick-deploy`):** Provisions `SETTINGS_KV` / `AI`, creates missing `ADMIN_TOKEN` / `INGEST_TOKEN` secrets while preserving existing ones, and prints URLs. See [`docs/DEPLOYMENT.md#option-a-zero-github-one-command-deploy-recommended`](./DEPLOYMENT.md#option-a-zero-github-one-command-deploy-recommended).
- **Option B (Deploy to Cloudflare Workers button):** Provisions `SETTINGS_KV` and `AI` from [`wrangler.jsonc`](../wrangler.jsonc) with zero required environment variables. Open `/` in a browser, click **Create Workspace & Open Settings** to initialize `ADMIN_TOKEN` and `INGEST_TOKEN` in `SETTINGS_KV` and start an `HttpOnly` session cookie (non-HTML `GET /settings` without a token returns `401 Unauthorized`).
- **Gateway check:** `aiGatewayId` defaults to `""` (direct Workers AI). Only set **AI Gateway ID (optional)** if routing through an existing Cloudflare AI Gateway.

### Stage 1 Probes

| # | Probe | Action | Completion Criterion (`green` / `red`) |
|---|-------|--------|----------------------------------------|
| 1.1 | **Deploy & token idempotency** | Run `npm run quick-deploy -- --name email-triage-canary` twice (or restart `startNodeServer` with `dataFile`). Hit `/settings` and `POST /inbound/email` without tokens. | Second deploy preserves tokens (`ADMIN_TOKEN` still returns `200`, `green`); unauthenticated requests return `401` (`red`). |
| 1.2 | **Settings UI & backup round-trip** | In `/settings`, click **Add Target**, configure **canary** channel (use **Detect Chat ID** for Telegram), click **Save All Settings**, reload page, click **Export JSON**, click **Reset Defaults** (keeps targets), then re-import via `POST /settings/import`. Rotate `INGEST_TOKEN`: click **Rotate Ingest Token** for store-generated tokens (Option B / unpinned Node.js), or run `npx wrangler secret put INGEST_TOKEN` / `npm run quick-deploy -- --name email-triage-canary --rotate-tokens` for env-pinned tokens (Option A / Option C; `rotateToken()` does not override `env.INGEST_TOKEN`). | Fields survive reload, backup re-imports cleanly, targets remain after reset (`green`); after rotation matching your token mode, old ingest URL returns `401` (`red`) and new URL works (`green`). |
| 1.3 | **Delivery, escaping & full-body mode** | Click target **Test** (or `POST /test/notify/:targetId`) for static delivery smoke (`defaultPayload`). Uncheck **Summarize email with AI** (`summarize: false`), raise **Max Body Characters** (default `2000`, e.g., to `5000`), click **Save All Settings**, and run **Test Full Pipeline** / `POST /test/inbound` with subject/body containing `<script>&"emoji 🚨"` and `>2500` chars (check both summarized and unsummarized modes if testing Slack escaping). Restore defaults and save. | Static target test and pipeline push arrive in `<15s` with intact HTML/mrkdwn/UTF-8 (`green`); full-body mode preserves `From:`/`To:` header and footer within channel limits (`green`). |
| 1.4 | **Real LLM & fallback loop** | Run **Sample: Urgent Reply**, **Sample: Newsletter**, and **Sample: Outage** via **Test AI Dry Run** (repeat on any BYO provider configured). Prepend an invalid model name in **Models (comma-separated fallback order):** (`aiModels`), save, and re-run (inspect JSON/Network response for `_meta.fallbackAttempts`). | Dry runs send `0` pushes (`red`); real model returns valid JSON classification; invalid first model falls back with `_meta.fallbackAttempts === 1` (`green`). |
| 1.5 | **Pre-rules & wall-clock quiet hours** | Add one sender to both `neverUrgentSenders` and `alwaysUrgentSenders`. Enable quiet hours covering current local time (`timezoneOffsetMinutes`). Run `/test/inbound` (inspect JSON/Network response for `_meta.suppressedByQuietHours`) for (a) dual-listed sender, (b) AI-urgent email, (c) `alwaysUrgentSenders`-only sender. | (a) `_meta.matchedRule.rule === "neverUrgentSenders"`, `0` pushes (`red`); (b) `_meta.suppressedByQuietHours: true`, `0` pushes (`red`); (c) bypasses quiet hours when `allowPriorityRules` is enabled and delivers push (`green`). |
| 1.6 | **Real external email transport** | Send real plain-text, HTML-only, non-ASCII UTF-8 subject, and forwarded emails via `POST /inbound/email` (CloudMailin/Resend Inbound or `curl`) and/or Cloudflare Email Routing (`worker.email()`). | Urgent mail delivers cleanly formatted push with no raw HTML/MIME artifacts (`green`); newsletter stays silent (`red`). |
| 1.7 | **Failure alerting & rollback drill** | With `notifyOnError` enabled, temporarily break provider key/models and send a **canary** email. Then execute `npx wrangler rollback` (or `git revert`). | `Email Triage Failed` arrives without hiding root `500`/log error (`green`); rollback restores healthy Worker (`green`). |

**Stage 1 sign-off:** Every probe `1.1–1.7` passes `green`/`red` on at least one **live** runtime (`src/worker.js` or `src/server.js`) and one real mobile push target, with cleanup or rollback verified.

---

## Stage 2 — Phase 5 Core: Multi-Source Envelopes, Categorized Prompts, Buffering & Exports

*Status: **Implemented (Phases 5–8)** — HTTP/JSON routes + headless core/connectors available today.*

### Current Surface Boundaries
- **Deployed HTTP/JSON (`POST /settings`, `/test/ai`, `/test/inbound`, `POST /test/message`, `POST /inbound/email`, `POST /inbound/message`):** Supports `promptProfile`, `preferPromptProfile`, `rules.alwaysUrgentConversations`, `rules.ignoreConversations`, and target `categories`, and forwards `parsed.messageId` into `runTriage()` with `DedupeStore` wired on inbound routes.
- **Library modules implemented (Phase 7):** `SecretVault`, `SyncCursorStore`, and direct OAuth/MTProto/webhook connectors are available via `outlook-email-pushover/connectors` and `outlook-email-pushover/core` (mount behind `INGEST_TOKEN` or your host route).
- **Verified notes:**
  - `/settings` now edits `promptProfile`, `preferPromptProfile`, `alwaysUrgentConversations`, `ignoreConversations`, and target `categories` losslessly on **Save All Settings** (Phase 6).
  - Before PR merge, Deploy button and `npx` point at `main`; run `npm run quick-deploy -- --name email-triage-canary` from the branch checkout to test unreleased commits.

### Stage 2 Probes

| # | Probe | Action | Completion Criterion (`green` / `red`) |
|---|-------|--------|----------------------------------------|
| 2.1 | **Zero-regression v1 upgrade** | Deploy Phase 5 over the Stage 1 **canary** store without editing `"settings"`. Re-run probes `1.2` and `1.6`. | Existing `urgencyPrompt` and targets work unchanged; response adds `priority`, `category_id`, `confidence`, and `_meta.tenant` (`green`). |
| 2.2 | **Live `PromptProfile`, override & routing** | `POST /settings` with `preferPromptProfile: true`, `promptProfile` (`critical_security` `notify: "always"` + `quietHoursOverride: true`; `work_blocker` `notify: "if_urgent"`; `newsletter_noise` `notify: "never"`), and two `ntfy` targets (one filtered to `categories: ["critical_security"]`). Enable quiet hours covering now and run `/test/ai` + `/test/inbound` for all three scenarios. | `critical_security` bypasses quiet hours and hits both targets (or only `targetFilter.targetIds` when set, `green`); `work_blocker` sets `suppressedByQuietHours: true` (`red`); `newsletter_noise` returns `is_urgent: false`, `priority: 0` (`red`). |
| 2.3 | **Conversation rules, prompt fallback & reset** | Save `alwaysUrgentConversations: ["name:Project Falcon"]` and `ignoreConversations: ["name:digest-ignore"]` via `POST /settings`; test matching subjects via `/test/ai` (`formatVerdict()` reports `priority=` and `category=`). Save a custom `urgencyPrompt` with `preferPromptProfile: false`, run `/test/ai`, then click **Reset Defaults**. | Priority rule returns `via rule:alwaysUrgentConversations` (`priority: 3`, `green`); ignore rule returns `is_urgent: false` (`red`); custom prompt reverts `category_id` to `null` (`green`); reset sets `promptProfile: null`, clears conversation arrays, and keeps targets (`green`). |
| 2.4 | **Headless chat burst, context, cooldown & dedupe** | Run a local Node **canary** script importing `outlook-email-pushover/core`, `outlook-email-pushover/providers`, and `outlook-email-pushover/notifiers` against a **live** LLM and **canary** push target: (a) ingest *"hey"*, *"u awake?"*, *"prod db is down"* within `debounceMs`; (b) send same-priority urgent follow-up inside `alertCooldownMs`; (c) send `priority: 3` escalation; (d) send *"actually nvm fixed"*; (e) replay same `messageId` via `DedupeStore`. | (a) `1` LLM call and `1` push (`green`); (b) `suppressedByCooldown: true` (`red`); (c) escalation pushes (`green`); (d) `RECENT CONTEXT` yields `0` pushes (`red`); (e) replay returns `_meta.deduplicated: true` with `0` LLM calls (`red`). |
| 2.5 | **Package export boundaries** | From an external temp directory or `node --input-type=module`, import `outlook-email-pushover`, `outlook-email-pushover/core`, `outlook-email-pushover/providers`, `outlook-email-pushover/notifiers`, and `outlook-email-pushover/app`, and run a synthetic `triageEnvelope` against a live provider. | Every export subpath resolves cleanly in Node ESM with zero internal-path imports (`green`). |

**Stage 2 sign-off:** Probes `2.1–2.5` pass `green`/`red` against real LLM and **canary** push delivery, confirming zero regressions over Stage 1.

---

## Planned Stage Acceptance Contracts (Stages 3–5)

Promote each contract below into executable probes (matching `src/` routes, UI labels, and flags) in the same commit that implements its phase in [`docs/PLAN.md`](./PLAN.md).

### Stage 3 — Phase 6: Multi-Hoster, Durable Storage, UI & `POST /inbound/message`
*Status: **Implemented (Phase 6)** — runnable today.*

| # | Probe | Action | Completion Criterion (`green` / `red`) |
|---|-------|--------|----------------------------------------|
| 3.1 | **Lossless `/settings` UI for Phase 5/6 fields** | Edit `alwaysUrgentConversations`, `ignoreConversations`, `preferPromptProfile`, `promptProfile` categories, and per-target `categories`, save, reload, and export JSON. | All fields survive reload and **Save All Settings** never drops target `categories` (`green`). |
| 3.2 | **`POST /inbound/message` auth, limits & dedupe** | Call `POST /inbound/message` without token (`401`), with oversized body (`413`), invalid JSON (`400`), valid shorthand/envelope payload, and exact replay with same `messageId`. | Auth/size/schema rejects fire cleanly (`red`); replay returns `_meta.deduplicated: true` with `0` extra LLM calls (`green`). |
| 3.3 | **`POST /test/message` dry-run & full dispatch** | Run **Test Message Dry Run** and **Test Message Full Pipeline** using `chatOutage` / `groupNoise` / `eventAlert` presets. | Dry run sends `0` pushes (`red`); full pipeline dispatches formatted chat/event alert (`green`). |
| 3.4 | **Multi-hoster storage & DO `alarm()` burst coalescing** | Run `createNodeSqliteStore` / `docker compose up`, Vercel + Upstash Redis, Deno Deploy, and `wrangler.do.jsonc` (`CONVERSATION_BUFFER_DO`). Send 2 chat messages within `debounceMs` and restart/trigger `alarm()`. | State, dedupe TTLs, and cursors survive restarts; DO `alarm()` coalesces burst into `1` triage call while KV-only `wrangler.jsonc` stays unaffected (`green`). |

**Stage 3 sign-off:** Probes `3.1–3.4` pass `green`/`red` on target runtime(s) with lossless UI round-trip and restart persistence verified.

### Stage 4 — Phase 7: Direct Email & Chat Connectors (Telegram MTProto First)
*Status: **Implemented (Phase 7)** — runnable via `outlook-email-pushover/connectors` and Node/Docker.*

| # | Probe | Action | Completion Criterion (`green` / `red`) |
|---|-------|--------|----------------------------------------|
| 4.1 | **Telegram Personal Account (MTProto)** | Authorize via `authorizeTelegramSession()` with `api_id`/`api_hash` into `createEncryptedSecretVault()`, start `createTelegramMtprotoConnector()` with `ConversationBuffer` / `createWebhookRelay()`, restart, and send DM, `@mention`, reply, unmentioned group chatter, and muted chat message. | Reconnects without re-login; write/read-receipt methods throw `read-only` (`red`); unmentioned/muted chatter drops pre-LLM (`red`); DM/mention/reply trigger alerts with `pts` cursor persisted and FloodWait backoff verified (`green`). |
| 4.2 | **Direct email connectors** | Run `createMsGraphConnector`, `createGmailConnector`, `createJmapConnector`, and `createImapConnector` (+ `createNodeImapTransport`) with `createOAuthTokenManager` and expired access token. | OAuth refreshes silently into `SecretVault`; MS Graph `validationToken` / `clientState`, Gmail Pub/Sub push, JMAP `StateChange`, and IMAP `EXAMINE` / `UID` cursors resume across restarts (`green`). |
| 4.3 | **Follow-on chat & event connectors** | Send invalid and valid webhooks to `slack`, `whatsapp_cloud`, `telegram_bot`, `teams`, `matrix` appservice, plus unsigned `ops_webhook` behind `INGEST_TOKEN`, and Discord Bot Gateway `HELLO`/`IDENTIFY`/`MESSAGE_CREATE`. | Invalid or missing HMAC/secret/token returns `401` (`red`, unless `allowUnsigned: true`); valid events normalize cleanly and ops events set `batchMode: "immediate"` (`green`). |
| 4.4 | **Secret boundary probe** | Inspect `GET /settings` (JSON) and `GET /settings/export` after seeding vault entries or forbidden keys (`mtprotoSession`, `secretVault`). | `sanitizeSettingsForExport()` omits all vault/session keys (`red` if any leak). |

**Stage 4 sign-off:** Telegram MTProto runs `>= 1h` through a forced restart on **canary** DMs/groups with zero duplicate alerts and zero leaked secrets; each implemented connector completes one live ingest + restart-resume cycle.

### Stage 5 — Phase 8: Local Decision Cascade, Mobile SDK Bridge & Multi-Tenant Readiness
*Status: **Implemented (Phase 8)** — runnable via `outlook-email-pushover/core`, `/providers`, `/notifiers`, and `/connectors`.*

| # | Probe | Action | Completion Criterion (`green` / `red`) |
|---|-------|--------|----------------------------------------|
| 5.1 | **Two-stage local decision cascade** | Enable `cascade: { enabled: true, lowThreshold: 0.3, highThreshold: 0.75 }` (or pass `decisionInvoker` / `createModelCascade`) and run clear newsletter noise, clear outage, and ambiguous email. | Clear noise/urgent resolve locally (`_meta.source: "decision"`, `escalated: false`, `0` LLM calls, `green`); ambiguous or errored Stage 1 items escalate to LLM (`_meta.cascade.escalated: true`, `green`). |
| 5.2 | **Mobile channels & Android bridge** | Run `normalizeAndroidNotification()` with Discord, WhatsApp `MessagingStyle`, SMS, and ongoing notifications; dispatch `local-mobile`, `apns`, `fcm`, `ntfy`, `bark`, and `telegram` (`replaceMessageId`) with `groupKey`. | Ongoing alerts return `null` (`red`); mobile/push payloads emit `groupKey`/`thread-id`/`apns-collapse-id`/`collapse_key`/`X-Sequence-ID` and `editMessageText` (`green`). |
| 5.3 | **Multi-tenant policy locking & RBAC `AuthProvider`** | Attach `createRbacAuthProvider()`, save `orgLockedPolicies` for `orgA`, and probe `/settings`, `/settings/rotate-token`, and `POST /inbound/message` as unauthenticated, `member-a`, `admin-a`, and `member-b` (attempting `tenant: orgA` spoof). | Unauthenticated returns `401` (`red`); non-admin `/settings/rotate-token` returns `403` (`red`); `orgLockedPolicies` cannot be weakened by user overrides (`red`); `orgB` spoof stays scoped to `orgB` (`red`). |

**Stage 5 sign-off:** Local cascade telemetry verifies LLM cost reduction + escalation accuracy, physical mobile background delivery holds per [`docs/MOBILE_BRIDGE.md`](./MOBILE_BRIDGE.md), and every cross-tenant negative probe stays `red`.

---

## Cleanup

Delete temporary **canary** Workers (`npx wrangler delete --name email-triage-canary`) and disposable Email Routing / webhook integrations when finished, or restore production state via `npx wrangler rollback` and `POST /settings/import`.
