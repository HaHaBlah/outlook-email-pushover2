# Plan

## Product Vision & Users
Receive or sync incoming emails (implemented in v1) and, in planned phases, multi-source chats (starting with **Telegram** personal messages via the official MTProto User API), generic webhooks, and event/OS notifications—triaged with deterministic rules and selectable AI models (cloud or local) to deliver targeted push alerts.

1. **Personal web & self-hosted users** — 1-click cloud deploy (Cloudflare Workers, plus planned Vercel/Deno/Docker templates) or self-hosted Node.js for email, personal chat (Telegram MTProto first, plus bridges/webhooks), and event triage.
2. **Mobile app users (planned)** — On-device email and Android notification (`NotificationListenerService` for Discord, WhatsApp, SMS, and any app) triage using local decision models or self-hosted/cloud LLMs with native OS notifications.
3. **Organizations (planned)** — Multi-tenant managed triage across enterprise mail and team chat (Slack, Microsoft Teams, Discord, WhatsApp Business) with org SSO, policy governance, and enterprise channels.

## Scope

### Implemented (v1 Baseline + Phases 5–8 Framework)
See [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) for verified module and pipeline details, and `GET /notifiers` / `GET /providers` for live schemas:
- Zero-GitHub (`npm run quick-deploy` / `npx`) and 1-click Cloudflare deploy with auto-provisioned `SETTINGS_KV` and `AI`.
- Dual email ingest: native Cloudflare Email Routing (`email()`) and zero-domain HTTP webhook (`POST /inbound/email`, supporting CloudMailin, Resend Inbound, Mailgun, and raw MIME).
- Capability-token protected minimal **single-page harness** at `/settings?token=<ADMIN_TOKEN>` (no top nav bar).
- Canonical `MessageEnvelope` / `EnvelopeBatch`, `TenantContext`, lifecycle hooks (`beforeRules`, `beforeModel`, `afterTriage`, `beforeNotify`, `onError`), optional `ConversationBuffer` burst coalescing/sliding context/alert cooldown, categorized `PromptProfile` engine (`composePrompt`), `DedupeStore` / `SyncCursorStore` abstractions, and `package.json` export boundaries (`.`, `./core`, `./providers`, `./notifiers`, `./app`, `./server`, `./worker`).
- Configurable AI providers (`cloudflare`, `openai`-compatible, `anthropic`, `gemini`, `local-decision` two-stage cascade, plus `@cf/cloudflare/clef`) with sequential model fallback, deterministic typed sender/conversation/keyword pre-rules, quiet hours (with `quietHoursOverride`), and full-body `summarize` toggle.
- Multi-target concurrent push dispatch (`ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, `webhook`, `local-mobile`, `apns`, `fcm`) with thread grouping/collapse semantics, `android_notification` normalizer, `org-policy.js` inheritance (`orgLockedPolicies` / `orgDefaults` / `userOverrides`), pluggable `AuthProvider` hooks, and step-by-step pipeline testing (`/test/inbound`, `/test/message`, `/test/ai`, `/test/notify/:targetId`, `/test/notify`, `/test/telegram/chats`).

### Roadmap Scope (External Product Repos & Optional Follow-Ons)
All Phases 1–8 framework ports and adapters are implemented in `src/`. Remaining items live in separate product repos or optional deployment enhancements per [`docs/TARGET_ARCHITECTURE.md#repository--packaging-strategy`](./TARGET_ARCHITECTURE.md#repository--packaging-strategy):
- Native iOS/Android app shells, Xcode/Gradle builds, signing, and on-device `CoreML`/`LiteRT`/`ONNX` model packaging.
- Hosted multi-tenant SaaS billing, SAML/OIDC dashboard UX, and org policy admin UI.
- Optional zero-dev-cost enhancements: VAPID Web Push / PWA notifications, richer `/settings` UI beyond the minimal harness, email-sending notifiers (`send_email` / SMTP / BYO-key API), and fork upstream sync workflows.

### Repository Boundaries (Cost & Packaging)
- Native mobile builds and hosted multi-tenant SaaS billing/SSO live in separate product repos per [`docs/TARGET_ARCHITECTURE.md#repository--packaging-strategy`](./TARGET_ARCHITECTURE.md#repository--packaging-strategy) so this repo stays zero-cost to self-deploy and maintain. Under self-deploy, any option whose developer cost stays flat as users grow is permitted.

---

## Phases

### Phase 1: Core Reliability & Pipeline Tests
- [x] Fix `invokeModel` to read both `aiData.response` and `aiData.choices?.[0]?.message?.content` so `cloudflare/auto` and Gemma 4 work.
- [x] Parse MIME emails properly (`postal-mime`) including base64, quoted-printable, HTML stripping, and non-English subjects.
- [x] Add `ADMIN_TOKEN` and `INGEST_TOKEN` auth helpers (auto-generated in KV on first request if unset in env).
- [x] Replace public `/test` with protected step-by-step endpoints: `/test/inbound`, `/test/ai`, and `/test/notify/:targetId`.
- [x] Add `POST /inbound/email` webhook handler (supporting CloudMailin and Resend Inbound payloads) feeding the same core triage pipeline as `email()`.
- [x] Expand `test/worker.test.js` to cover all Phase 1 behavior and pass `npm test`.

### Phase 2: Modular Core, Notifiers & Providers
- [x] Extract platform-agnostic `src/core/` (`triage.js`, `parse-email.js`, `config.js`) with zero Cloudflare-specific globals.
- [x] Implement `src/notifiers/` registry supporting `ntfy`, `pushover`, `telegram`, `bark`, `gotify`, `pushbullet`, `discord`, `slack`, and generic `webhook`, dispatching to all enabled targets via `Promise.allSettled`.
- [x] Implement `src/providers/` supporting Workers AI chat/JSON, `@cf/cloudflare/clef`, and OpenAI-compatible endpoints.
- [x] Add unit tests for every notifier adapter, multi-target/duplicate dispatch, and provider fallback.

### Phase 3: Minimal Settings UI & One-Click Deploy
- [x] Configure KV binding (`SETTINGS_KV`) in `wrangler.jsonc` for auto-provisioning on Deploy button click.
- [x] Serve a clean, single-page HTML UI at `/settings` (no nav bar) to edit rules/prompt, AI model/provider, and notification targets, with inline test buttons for each pipeline step and each notifier.
- [x] Update `README.md` with the Deploy to Cloudflare button, zero-domain setup (CloudMailin / Resend Inbound), custom-domain setup, and pipeline verification steps.

### Phase 4: Multi-Provider Triage, Pre-Triage Rules, Self-Hosting & Modular Refactor
- [x] Add Anthropic (`src/providers/anthropic.js`) and Google Gemini (`src/providers/gemini.js`) adapters alongside Cloudflare Workers AI and OpenAI-compatible providers.
- [x] Implement deterministic sender/keyword/regex pre-rules and quiet-hours suppression (`src/core/rules.js`).
- [x] Add platform-agnostic store abstraction (`src/core/store.js`) and self-hosted Node.js HTTP server adapter (`src/server.js`).
- [x] Add settings export/import/reset, token rotation (`/settings/*`), unsaved target test (`/test/notify`), and Telegram chat discovery (`/test/telegram/chats`).
- [x] Split router/routes/UI (`src/app.js`, `src/routes/`, `src/ui/`) and domain unit tests (`test/*.test.js`), enforcing lint (`local/no-comments`) and `tsc --noEmit` in CI.

### Phase 5: Framework Core Abstractions, Multi-Source Envelopes & Categorized Prompt Engine
- [x] Introduce canonical `MessageEnvelope` (supporting `source.kind: "email" | "chat" | "event" | "notification"`, typed sender identifiers, conversation metadata, `quotedMessage`, and structural signals), `TenantContext` (defaulting to single-user `"default"`), and pipeline lifecycle hooks (`beforeRules`, `beforeModel`, `afterTriage`, `beforeNotify`, `onError`).
- [x] Add optional `ConversationBuffer` / burst-coalescing port (per-conversation debounce window + `maxWaitMs`, urgent fast-path bypass, structural noise pre-filters, sliding context window separating already-triaged context from new messages, and alert cooldown/escalation) with stateless immediate bypass for email.
- [x] Implement categorized / priority-based prompt profiles (`PromptProfile` + source-aware `composePrompt()` rendering structured email vs. chronological chat transcripts) merged internally into a single LLM prompt, while preserving backward compatibility with raw `urgencyPrompt` overrides and generalizing pre-rules to match typed sender IDs/handles and conversations.
- [x] Add `DedupeStore` / `SyncCursorStore` interfaces and package export boundaries (`core`, `providers`, `notifiers`, `app`) ready for external consumers.

### Phase 6: Multi-Hoster Quick-Deploy, Storage Adapters & Generic Multi-Source Webhook
- [x] Add Upstash Redis (`createUpstashStore`) and SQL/D1 (`createSqlStore`) adapters implementing the `StateStore` interface, plus runtime `ConversationBuffer` adapters (in-memory/SQLite for Node/Docker; optional Cloudflare Durable Objects with `alarm()` for stateful chat buffering on Workers without breaking KV-only email deploys).
- [x] Add generic `POST /inbound/message` multi-source webhook route (`INGEST_TOKEN`) accepting normalized `MessageEnvelope` payloads for Apple Shortcuts, Android Tasker, n8n, Zapier, and external chat relays.
- [x] Extend the `/settings` UI harness to edit Phase 5 settings (`PromptProfile` categories, `preferPromptProfile`, `alwaysUrgentConversations` / `ignoreConversations`, and per-target `categories` filtering), wire `DedupeStore` on inbound routes, and add a protected `POST /test/message` route plus Test Pipeline chat/message form (first full multi-source user E2E milestone per [`docs/E2E_TESTING.md`](./E2E_TESTING.md)).
- [x] Add Vercel serverless adapter (`api/` or Web handler wrapper + `vercel.json` + Deploy to Vercel guide) and Deno Deploy / Docker packaging (`Dockerfile` + `docker-compose.yml`).

### Phase 7: Direct Email & Chat Connectors (First Personal Chat Platform: Telegram MTProto)
- [x] Define unified `MessageSource` connector interface and `SecretVault` abstraction for encrypted OAuth, MTProto session, and bot token storage/refresh.
- [x] Implement **Telegram Personal Account (`MessageSource`, first working personal chat platform)** via official MTProto User API (`api_id`/`api_hash` + encrypted read-only session on `src/server.js`/Docker or lightweight relay to `POST /inbound/message`) with structural noise pre-filters (DM/group/mention/reply/muted chat filtering) and `ConversationBuffer` burst coalescing (first real-account user E2E milestone per [`docs/E2E_TESTING.md`](./E2E_TESTING.md)).
- [x] Implement Microsoft Graph (`Mail.Read` OAuth + webhook/delta sync), Gmail API (`gmail.readonly` OAuth + Pub/Sub/history sync), JMAP (serverless-friendly), and IMAP/IDLE (Node/Docker/mobile) email connectors.
- [x] Add follow-on chat and event connectors: **WhatsApp** (personal via Matrix/`mautrix-whatsapp` or Linked-Device bridge -> `POST /inbound/message`; optional WhatsApp Business Cloud API for orgs), **Discord** (official Bot API for team/server channels; Android notifications or opt-in user-token/bridge relay for personal accounts, noting user-side ToS/ban risk), Slack Events API, Microsoft Teams (Graph Change Notifications), Telegram Bot API, Matrix client-server sync, and ops/event webhook adapters.

### Phase 8: Local Decision Models, Mobile SDK Bridge & Multi-Tenant Readiness
- [x] Extend `ModelProvider` contract to support local classification/decision models (score + threshold) and multi-stage model cascades (fast local classifier -> LLM fallback for uncertain emails/bursts).
- [x] Add `local-mobile` and `apns`/`fcm` notification channel contracts (including `groupKey`/`conversationId` collapsing/update semantics for chat threads), Android `NotificationListenerService` ingest bridge guide (zero-API on-device Discord/WhatsApp/SMS/all-app triage), and mobile runtime bridge guide.
- [x] Add org policy inheritance (`orgLockedPolicies` + `orgDefaults` + `userOverrides`) and pluggable `AuthProvider` hooks for external multi-tenant SaaS consumers.
