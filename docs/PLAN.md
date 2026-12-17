# Plan

## What this should do
Receive or sync incoming emails, analyze them for urgency and category/priority using user-editable rules and selectable AI models (cloud or local), and deliver mobile or platform notifications to one or more configured targets.

## Who will use it
1. **Personal web & self-hosted users** — 1-click cloud deploy (Cloudflare Workers, and planned Vercel/Deno/Docker templates) or self-hosted Node.js.
2. **Mobile app users (planned product)** — Background email triage on iOS/Android using local decision models or self-hosted/cloud LLMs with native OS notifications.
3. **Organizations (planned product)** — Multi-tenant managed triage service with org SSO, policy governance, and enterprise notification channels.

## Must have (v1 Baseline — Implemented)
- **1-click deploy** via Deploy to Cloudflare button with auto-provisioned KV namespace for settings.
- **No-domain inbound option ($0 creator cost, no expiry):** Support HTTP webhook ingest (`POST /inbound/email?token=<INGEST_TOKEN>`) compatible with free tiers of CloudMailin (`@cloudmailin.net`) and Resend Inbound (`@<id>.resend.app`), alongside native Cloudflare Email Routing (`email()` handler) for users with a domain.
- **Passwordless settings UI:** Single minimal settings page protected by an auto-generated secret capability URL (`/settings?token=<ADMIN_TOKEN>`) or optional Cloudflare Access, with no top nav bar or UI bloat.
- **Configurable AI:** Selectable provider and model (default: Cloudflare Workers AI `cloudflare/auto` -> Llama 3.3 -> Gemma 4 -> Llama 3.1; optional Clef decision model and OpenAI-compatible, Anthropic, and Gemini endpoints) plus user-editable urgency rules/prompt.
- **Multi-target mobile push:** Ordered list of notification targets supporting multiple channels at once and duplicate accounts of the same channel. Supported adapters:
  - `ntfy` (default, zero-account, auto-generated high-entropy topic + optional custom server/token)
  - `pushover` (`app_token`, `user_key`, `sound`, `priority`)
  - `telegram` (`bot_token`, `chat_id`, plus helper endpoint to detect `chat_id` from `getUpdates`)
  - `bark` (iOS APNs URL/key, optional custom server, sound/level)
  - `gotify` (server URL + app token)
  - `pushbullet` (`access_token`)
  - `discord` (webhook URL, with mobile-push channel-setting note in UI)
  - `slack` (incoming webhook URL)
  - `webhook` (generic JSON `POST` URL + custom headers for Apprise, Home Assistant, n8n)
- **Step-by-step pipeline testing:** Every stage is independently testable via `/settings` buttons and protected endpoints:
  1. Inbound status / simulated email ingest check (`GET /test/inbound`, `POST /test/inbound`)
  2. AI triage dry-run without sending notifications (`POST /test/ai`)
  3. Per-target push delivery test (`POST /test/notify/:targetId`)

## Nice to have & Roadmap Scope
- Docker packaging for the self-hosted Node.js runtime (`src/server.js`) and 1-click adapters for additional hosters (Vercel + Upstash Redis, Deno Deploy, Railway/Render/Fly).
- Direct OAuth / protocol email connectors (Microsoft Graph, Gmail API, JMAP, IMAP/IDLE) alongside forwarding/webhooks.
- Categorized, priority-driven prompt builder merged internally for LLMs and projected to labels/thresholds for local decision models.
- Package-ready core exports (`@email-triage/core` boundary) so separate Mobile App and Organization SaaS repositories can consume the same triage engine.
- Upstream update guide / GitHub Actions sync workflow for forked repos.
- Dedicated UI redesign after backend stabilization.

## Not doing (in v1 Core)
- No email-sending notifiers (`send_email` binding) — alerts must be push/local/webhook notifications.
- No bloated multi-page dashboard or top navigation bar in the minimal `/settings` test harness (`src/ui/`).
- No native mobile UI or multi-tenant SaaS billing/SSO inside this repository — those belong in separate product repositories consuming the framework core (see [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md#14-repository--packaging-strategy)).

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

### Phase 5: Framework Core Abstractions & Categorized Prompt Engine
- [ ] Introduce canonical `EmailEnvelope`, `TenantContext` (defaulting to single-user `"default"`), and pipeline lifecycle hooks (`beforeRules`, `beforeModel`, `afterTriage`, `beforeNotify`, `onError`).
- [ ] Implement categorized / priority-based prompt profiles (`PromptProfile` + `composePrompt()`) merged internally into a single LLM prompt, while preserving backward compatibility with raw `urgencyPrompt` overrides.
- [ ] Add `DedupeStore` / `SyncCursorStore` interfaces and package export boundaries (`core`, `providers`, `notifiers`, `app`) ready for external consumers.

### Phase 6: Multi-Hoster Quick-Deploy & Storage Adapters
- [ ] Add Upstash Redis (`createUpstashStore`) and SQL/D1 (`createSqlStore`) adapters implementing the `StateStore` interface.
- [ ] Add Vercel serverless adapter (`api/` or Web handler wrapper + `vercel.json` + Deploy to Vercel guide) and Deno Deploy / Docker packaging (`Dockerfile` + `docker-compose.yml`).

### Phase 7: Direct Email Sign-In & Sync Connectors
- [ ] Define `EmailSource` connector interface and `SecretVault` abstraction for encrypted OAuth token storage and refresh.
- [ ] Implement Microsoft Graph (`Mail.Read` OAuth + webhook/delta sync) and Gmail API (`gmail.readonly` OAuth + Pub/Sub/history sync) connectors.
- [ ] Implement JMAP (serverless-friendly) and IMAP/IDLE (Node/Docker/mobile) connectors.

### Phase 8: Local Decision Models, Mobile SDK Bridge & Multi-Tenant Readiness
- [ ] Extend `ModelProvider` contract to support local classification/decision models (score + threshold) and multi-stage model cascades (fast local classifier -> LLM fallback for uncertain cases).
- [ ] Add `local-mobile` and `apns`/`fcm` notification channel contracts and mobile runtime bridge guide.
- [ ] Add org policy inheritance (`orgLockedPolicies` + `orgDefaults` + `userOverrides`) and pluggable `AuthProvider` hooks for external multi-tenant SaaS consumers.