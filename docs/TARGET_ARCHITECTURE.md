# Target Extensible Framework Architecture (Phases 5–8 Implemented in `src/`)

> **Status:** **Phases 5–8 framework ports and adapters are now implemented in `src/`** (canonical envelopes, `ConversationBuffer` / persistent / Durable Object adapters, `POST /inbound/message`, multi-hoster packaging, `SecretVault`, `MessageSource` connectors incl. read-only Telegram MTProto, two-stage local decision cascade, `local-mobile`/`apns`/`fcm` channels, Android `NotificationListenerService` normalizer, `orgLockedPolicies` inheritance, and pluggable `AuthProvider` hooks — see [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) and [`docs/MOBILE_BRIDGE.md`](./MOBILE_BRIDGE.md)). Native mobile app builds and hosted multi-tenant SaaS billing/SSO live in separate product repos per [`#repository--packaging-strategy`](#repository--packaging-strategy).

To support a **Personal Website**, a **Mobile App (with local/self-hosted models)**, and an **Organization SaaS** across emails, chats, webhooks, and event streams from one shared codebase, the framework evolves toward a **hexagonal (ports-and-adapters) architecture** around a zero-I/O, **portable core**.

---

## Hexagonal Architecture Overview

```mermaid
flowchart TD
    subgraph Sources["Inbound MessageSource Ports"]
        S1["Cloudflare Email Routing (Implemented)"]
        S2["HTTP Webhooks: /inbound/email & /inbound/message (Implemented)"]
        S3["Direct Email Connectors: Gmail, MS Graph, JMAP, IMAP (Implemented)"]
        S4["Chat Connectors: Telegram MTProto First, Slack, Teams, Matrix, WhatsApp & Discord Bot (Implemented)"]
        S5["Event & OS Streams: GitHub/Ops, Home Assistant, Android NotificationListener (Implemented)"]
    end

    subgraph Core["Pure-JS Framework Core (Implemented — Zero Platform Globals)"]
        C1["Normalizer -> Canonical MessageEnvelope"]
        C2["Deduplicator (tenantId + accountId + messageId)"]
        C2B["Optional ConversationBuffer & Burst Coalescer (bypassed by email)"]
        C3["Deterministic Pre-Rules & Structural Filters"]
        C4["PromptProfile Composer (Source-Aware & Priority-Merged)"]
        C5["Model Cascade (Local Decision -> LLM Implemented)"]
        C6["Quiet Hours, Alert Cooldown & Priority Router"]
        C1 --> C2 --> C2B --> C3 --> C4 --> C5 --> C6
        C3 -->|Rule matched| C6
    end

    subgraph Ports["Cross-Cutting Ports"]
        P1["StateStore (KV/File/Memory/Upstash/SQL Impl)"]
        P2["SecretVault (Env / Encrypted AES-256-GCM Impl; Keychain / KMS Separate Repos)"]
        P3["TenantContext (Implemented: default | orgId/userId)"]
        P4["AuthProvider (Capability Token & RBAC Hook Impl)"]
        P5["ConversationBuffer (Core/Persistent/DO Impl)"]
        P6["Lifecycle Hooks (Implemented: beforeRules / beforeModel / afterTriage / beforeNotify / onError)"]
    end

    subgraph Channels["Outbound NotificationChannel Ports"]
        N1["External Push (ntfy, Pushover, Telegram, Bark, Gotify, Pushbullet, Discord, Slack, Webhook)"]
        N2["Native Mobile Local Notifications (iOS UNUserNotificationCenter / Android)"]
        N3["Mobile Push Gateways (APNs / FCM) & Web Push"]
    end

    Sources --> C1
    Core <--> Ports
    C6 --> Channels
```

---

## Core Engine & Multi-Source Composition

### Canonical `MessageEnvelope`
All inbound `MessageSource` adapters normalize incoming emails, chat messages, webhook events, and OS notifications into a runtime-agnostic `MessageEnvelope` while preserving full v1 compatibility for `source.kind: "email"`:

- **Identity & thread:** `id`, `messageId`, `source: { kind: "email" | "chat" | "event" | "notification", provider }`, `accountId`, `conversation: { id, type: "email" | "dm" | "group" | "channel" | "broadcast", name }`, `threadId`, `inReplyTo`
- **Participants & signals:** `sender: { id, handle, displayName, address }`, optional email fields (`to`, `cc`, `replyTo`, `subject`, `headers`), `date`, `labels`, `signals: { isDirectMessage, mentionsMe, isReplyToMe, isSystemEvent, attachmentTypes }`
- **Content & reply context:** `bodyText`, `bodyHtml` (sanitized/stripped on demand), `quotedMessage` (parent/replied-to snippet for chat replies whose meaning depends on context), `attachmentsMeta` (names, MIME types, and durations only—omit raw binaries from prompts by default)

### Burst Coalescing, Sliding Context & Alert Cooldown (`ConversationBuffer`)
Chat inputs arrive in rapid bursts where urgency spans consecutive lines (*"hey"* → *"u awake?"* → *"prod db is down"* → *"actually nvm fixed"*). An optional `ConversationBuffer` port adds stateful windowing for chats while keeping email stateless:

1. **Stateless email bypass:** `source.kind === "email"` and one-shot event webhooks use `batchMode: "immediate"` and bypass `ConversationBuffer`, keeping KV-only email deployments unchanged.
2. **Per-conversation debounce:** Chat envelopes append to a buffer keyed by `(tenantId, accountId, conversation.id)` and start/reset a short idle timer (`debounceMs`, e.g., `8–15s`), capped by `maxWaitMs` (e.g., `30–60s`) and `maxBatchSize` so active group chats flush predictably.
3. **Urgent fast-path bypass:** Priority pre-rules (`alwaysUrgentSenders` / `urgentKeywords`) also evaluate at `ConversationBuffer` ingress; matches flush immediately through triage and notification without waiting for the idle timer.
4. **Structural noise pre-filters:** Drop reactions, typing indicators, join/leave `signals.isSystemEvent` chatter, and (when configured) unmentioned group/channel traffic before it resets the debounce timer or calls a model—unless `signals.mentionsMe`, `signals.isReplyToMe`, a VIP sender speaks, or a burst threshold is crossed.
5. **Sliding short-term context:** Keep a TTL-bounded ring buffer per conversation (e.g., last `10–20` messages or `15–30` minutes) and separate `RECENT CONTEXT (already triaged)` from `NEW MESSAGES TO EVALUATE` in the prompt so follow-ups like *"false alarm"* are understood without re-alerting on older urgent lines.
6. **Alert cooldown & thread grouping:** Track `lastAlertedAt` and `lastAlertPriority` per conversation; suppress duplicate alerts within a cooldown window (e.g., `5–15` minutes) unless `priority` escalates (e.g., `2` → `3`), and pass `conversation.id` / `groupKey` to channels that support notification grouping or updates.

### Categorized & Priority-Driven Prompt Composition (`PromptProfile`)
Rather than a single monolithic `urgencyPrompt`, `PromptProfile` models structured categories and priority tiers compiled internally into one prompt (or label set for decision models):

| Field | Purpose |
|-------|---------|
| `id` | Stable slug (`critical_security`, `work_blocker`, `personal_reply`, `newsletter_noise`) |
| `label` | User-facing category name |
| `priority` | Numeric tier (`0` Ignore, `1` Low/Digest, `2` Normal/Work, `3` Critical/Immediate) |
| `notify` | Policy (`always`, `if_urgent`, `never`) |
| `promptGuidance` | User-editable criteria and examples |
| `quietHoursOverride` | Whether matches bypass quiet hours |
| `targetFilter` | Optional channel/target IDs or sound/priority overrides |

**Compilation (`composePrompt(profile, batchOrEnvelope, settings)`):**
1. Merges enabled categories highest `priority` first (`priority: 0` compiled as explicit exclusions) into one deterministic instruction block.
2. Renders structured `FROM`/`TO`/`SUBJECT`/`BODY` fields for `source.kind === "email"` and compact chronological transcripts (`SOURCE`, conversation type/name, mention/DM signals, `RECENT CONTEXT`, `NEW MESSAGES TO EVALUATE`, `quotedMessage`) for chat batches.
3. Generalizes `matchesSenderPattern()` across typed sender identifiers (`sender.address`, `sender.handle`, `sender.id`, `sender.displayName`) plus optional conversation/channel allow and ignore lists.
4. Enforces a unified output contract (`is_urgent`, `priority`, `category_id`, `account_type`, `confidence`, `reason`, `summary`) for category/priority-aware routing.
5. Falls back to legacy template interpolation (`{{sender}}`, `{{subject}}`, `{{body}}`, `{{to}}`, `{{date}}`) when a raw `urgencyPrompt` override is set.
6. Projects `PromptProfile` to discrete labels, keyword priors, and per-category confidence thresholds for non-generative local decision models.

### Lifecycle Hooks & Middleware
Host applications register lightweight hooks around `runTriage()` without forking core code:
- `beforeRules(ctx, envelopeOrBatch)` — enrichment, sender directory lookup, or PII redaction
- `beforeModel(ctx, envelopeOrBatch, prompt)` — quota enforcement, caching, or token-budget checks
- `afterTriage(ctx, envelopeOrBatch, result)` — metrics, structured audit logs, or SaaS metering
- `beforeNotify(ctx, envelopeOrBatch, result, targets, payload)` — per-user/org suppression, digest batching, or channel overrides
- `onError(ctx, envelopeOrBatch, err)` — custom telemetry and failure alerts

---

## Pluggable Port Contracts

### `MessageSource` (Inbound Email, Chat & Event Connectors)

#### Email Connectors
| Source Type | Mechanism | Best Fit | Key Constraints |
|-------------|-----------|----------|-----------------|
| **Cloudflare Email Routing** *(Implemented)* | Native `email()` Worker handler | Personal web on Cloudflare with custom domain | Requires domain DNS on Cloudflare |
| **HTTP Webhooks** *(Implemented)* | `POST /inbound/email` (CloudMailin, Resend, Mailgun, raw MIME) | Zero-domain serverless deploys | Requires forwarding rule or inbound address |
| **Microsoft Graph API** *(Implemented)* | OAuth 2.0 (`Mail.Read`, `offline_access`) + Change Notifications / `/delta` sync | Outlook.com, Hotmail, Microsoft 365 | Azure App Registration; webhook subscriptions expire and require scheduled renewal |
| **Gmail API** *(Implemented)* | OAuth 2.0 (`gmail.readonly`) + Cloud Pub/Sub `users.watch` or `history.list` | Gmail & Google Workspace | Restricted scope triggers **Google OAuth Verification + annual CASA Tier 2 audit** when mail traverses a remote server (exempt only for Google Cloud Testing mode `<= 100` users, pure on-device processing, or Workspace Internal org-only apps) |
| **JMAP** *(Implemented)* | Stateless HTTPS JSON + EventSource/Push (RFC 8620/8621) | Fastmail, Stalwart, modern self-hosted mail | Serverless-friendly; limited to JMAP-capable providers |
| **IMAP / IMAP IDLE + XOAUTH2** *(Implemented)* | Persistent TCP/TLS socket or periodic `UID` sync | iCloud, Yahoo, Proton Bridge, generic IMAP, mobile background | Unsuitable for short-lived serverless handlers; requires Node/Docker worker or mobile background task |
| **Unified Mail Aggregators** *(Planned)* | Optional adapter (Aurinko, Nylas, Unipile) | Org SaaS needing fast multi-provider launch | Per-mailbox third-party cost; vendor manages sync edge cases |

#### Chat & Multi-Source Connectors
| Source Type | Mechanism | Best Fit | Key Constraints |
|-------------|-----------|----------|-----------------|
| **Generic Message Webhook (`POST /inbound/message`)** *(Implemented)* | Authenticated JSON endpoint (`INGEST_TOKEN`) accepting normalized `MessageEnvelope` payloads | Cloudflare Workers, Vercel, Android Tasker/MacroDroid, Apple Shortcuts, n8n, Zapier, external chat relays | Requires client or automation to format/forward messages |
| **Telegram Personal Account (MTProto User API)** *(Implemented)* | Official Telegram Client API (`api_id`/`api_hash` from `my.telegram.org`, read-only MTProto session via TDLib / GramJS / `@mtcute/node`) listening for `UpdateNewMessage` / `UpdateNewChannelMessage` on `src/server.js`/Docker or relay to `POST /inbound/message` | Personal DMs, groups, supergroups, channels, and replies directly on the user's account ($0 official API, no bot-admin requirement, no Meta verification or dedicated phone number) | Persistent MTProto session requires a long-running process or external relay; store session string + `api_hash` encrypted in `SecretVault`, keep read-only by default, and respect Telegram rate limits |
| **WhatsApp** *(Implemented)* | (1) *Personal (Server):* self-hosted Matrix bridge (`mautrix-whatsapp`) or Linked-Device bridge (`whatsmeow` / `Baileys`) → `POST /inbound/message`; (2) *Personal (Mobile):* Android `NotificationListenerService`; (3) *Org/Business:* official WhatsApp Business Cloud API webhook | Choosing between personal convenience and official API stability | Personal accounts lack an official webhook API; reverse-engineered Web libraries carry breakage and ToS/ban risk so bridging stays external to core; iOS blocks cross-app notification reading; Business Cloud API needs Meta Business Portfolio and a dedicated number |
| **Discord** *(Implemented)* | **Team/Server:** Official Discord Bot Token + persistent Gateway v10 WebSocket (`MESSAGE_CREATE` with `GuildMessages`, `MessageContent`, `DirectMessages` intents) on `src/server.js`/Docker or relay. **Personal:** Android `NotificationListenerService`, Tasker/MacroDroid → `POST /inbound/message`, or opt-in external/self-deployed user-token bridge (`mautrix-discord` / headless client) | Invited servers/channels (Bot) or personal alerts | User-token self-bots carry Discord ToS/ban risk for the user who enables them (keep opt-in and documented; zero developer cost when self-deployed); Gateway requires persistent WebSocket; Discord HTTP Interactions cover slash commands/components only |
| **Slack, Microsoft Teams & Telegram Bot API** *(Implemented)* | Slack Events API (`message.*`, `app_mention`, signed webhooks) or user OAuth; Teams via MS Graph Change Notifications; Telegram Bot API (`setWebhook`) | Workplace chat and optional Telegram bot feeds | Slack Events API & Telegram Bot webhooks fit serverless HTTP; Teams reuses the MS Graph OAuth/renewal stack; Telegram bots only see chats they join |
| **Matrix & Event/Ops Streams** *(Implemented)* | Matrix `/sync` or Appservice push (bridge hub for WhatsApp/Signal/iMessage/Instagram); adapters for GitHub/GitLab, Linear/Jira, Sentry/Uptime/Grafana, Home Assistant, SMS, RSS | Bridged networks and high-signal ops/event streams | Matrix Appservice push fits serverless while `/sync` fits long-running workers; ops streams typically use `batchMode: "immediate"` |

**Sync, Idempotency & Buffering Ports:**
- `SyncCursorStore` tracks provider watermarks (`historyId`, `deltaLink`, `uidValidity`/`lastUid`, JMAP `state`, Matrix `next_batch`).
- `DedupeStore` records `(tenantId, accountId, messageId)` with TTL to suppress duplicate alerts across webhook retries, poll overlaps, and forwarding loops.
- `ConversationBuffer` runtime adapters: `SETTINGS_KV` is **unsuitable** for chat burst debouncing because Cloudflare KV is eventually consistent, capped at ~1 write/sec per key, and lacks wakeup timers. Use in-memory debounce timers + SQLite/file ring buffer in Node/Docker/Mobile, optional **Cloudflare Durable Objects** (SQLite + `alarm()`) per `conversation.id` on Workers (keeping KV-only email deployments unchanged), and Redis lists/streams + delayed job queues in Org SaaS.

### `ModelProvider` & Local Inference Cascade
Extend `PROVIDER_CATALOG` (`src/providers/index.js`) with `kind: "llm" | "decision"`:
- **Generative LLMs:** Cloud APIs (`cloudflare`, `openai`, `anthropic`, `gemini`) and local runtimes (`ollama`, `llama.cpp`, `mlc-llm`, Apple Foundation Models / Android AICore bridges).
- **Decision Models:** Fast zero-token classifiers returning `{ label, score, scoresByCategory }` (`@cf/cloudflare/clef`, `onnxruntime` / `transformers.js`, Apple `CoreML`, Android `LiteRT` / `MediaPipe`).
- **Two-Stage Cascade:** Run a local decision model first; escalate to a local or cloud LLM only when confidence falls inside `[lowThreshold, highThreshold]` or matches an escalated category.

### `NotificationChannel` Extensions
Keep the 9 external push channels in `NOTIFIER_REGISTRY` and add:
- `local-mobile`: On-device iOS `UNUserNotificationCenter` / Android `NotificationManager` bridge.
- `apns` / `fcm`: Direct mobile push gateways for backend-hosted triage.
- `web-push`: Optional VAPID Web Push for browser/PWA notifications ($0 developer cost on self-deployed instances; no app-store fees).
- `email`: Optional email-sending notifiers (e.g., Cloudflare `send_email` binding, SMTP, or BYO-key API on user's own account; $0 developer cost when self-deployed).
- **Conversation grouping:** Pass `groupKey` / `conversationId` and update semantics so channels supporting collapsing or edits (`ntfy` `X-Sequence-ID`, `Bark` group, `Telegram` message edits, mobile notification groups) update existing alerts in place.

### `StateStore`, `SecretVault` & `TenantContext`
- **`TenantContext`:** `{ orgId, userId, accountId }`, defaulting to `"default"` in single-user mode for zero complexity overhead.
- **`StateStore` adapters:** Implemented (`SETTINGS_KV`, `createFileStore`, `createMemoryStore`, `createUpstashStore`, `createSqlStore` for D1/SQLite/Postgres, `createNodeSqliteStore`, `createDenoKvStore`).
- **`SecretVault`:** Dedicated encrypted/isolated store for OAuth refresh tokens, Telegram MTProto sessions (`api_hash` + session string), bot tokens, provider keys, and channel secrets (`env`/KV for personal web, iOS Keychain / Android Keystore on mobile, KMS envelope encryption in Org SaaS), excluded from `/settings` JSON and logs.

### `RuntimeHost` & Quick-Deploy Matrix
| Hoster / Runtime | Quick-Deploy Mechanism | State & Scheduler | Inbound & AI Fit | Key Trade-offs |
|------------------|------------------------|-------------------|------------------|----------------|
| **Cloudflare Workers** *(Implemented)* | Deploy to Cloudflare Button (`wrangler.jsonc`) / `npm run quick-deploy` | `SETTINGS_KV` & optional `CONVERSATION_BUFFER_DO` (`wrangler.do.jsonc`) / D1 (`SETTINGS_DB`) | Native `email()` routing + Webhooks + Workers AI | Strong $0 all-in-one tier; Free plan limits (`10 ms` CPU, `50` subrequests); persistent MTProto/Gateway/IMAP sockets require an external relay or Node/Docker |
| **Vercel** *(Implemented)* | `vercel.json` + `api/index.js` (`src/runtimes/vercel.js`) | Upstash Redis (`createUpstashStore`) | HTTP Webhooks, OAuth push (`Gmail Pub/Sub`, `MS Graph`), Slack Events, JMAP | No native SMTP routing; Hobby Cron capped at `1x/day` (sub-daily polling requires Pro, QStash, or external cron); no free built-in LLM |
| **Deno Deploy / Netlify** *(Implemented: Deno)* | `deno.js` + `deno.json` (`src/runtimes/deno.js`) | Deno KV (`createDenoKvStore`) | HTTP Webhooks + OAuth push webhooks | Zero-boilerplate Web `Request`/`Response` reuse; no native SMTP |
| **Railway / Render / Fly.io / Docker** *(Implemented: Docker/Node)* | `Dockerfile` + `docker-compose.yml` + `scripts/start-server.js` | SQLite (`createNodeSqliteStore`) or JSON file volume | Webhooks, OAuth polling, **persistent Telegram MTProto & IMAP IDLE** (plus Discord Bot Gateway & Matrix sync), local Ollama sidecar | Best non-serverless host for persistent sockets and local models; free tiers are limited or sleep when idle |

---

## Target Product Topologies

- **Personal Website:** Single-tenant (`TenantContext = "default"`), capability-token or passkey auth. Ingests via Cloudflare Email Routing, CloudMailin/Resend webhooks, `POST /inbound/message` (Tasker, Shortcuts, n8n), JMAP, BYO-OAuth credentials (personal Testing mode), Telegram MTProto (Node/Docker or relay), and optional Matrix bridges. Runs on Workers AI, BYO cloud key, or local Ollama → external push.
- **Mobile App (iOS / Android):** Embeds the **portable core** (React Native / Capacitor / JS bridge) with local SQLite (`StateStore` + `ConversationBuffer`) and OS Keychain/Keystore (`SecretVault`). Supports three ingest modes: (1) fully on-device background OAuth/IMAP/JMAP sync (`BGAppRefreshTask` / `WorkManager`, keeping Gmail mail/tokens off remote servers); (2) Android `NotificationListenerService` for local triage of Discord, WhatsApp, SMS, and any app with zero platform APIs (iOS forbids cross-app notification reading, relying on Shortcuts, Telegram MTProto, or Matrix); (3) stateless silent-push APNs/FCM wakeup relay for near-real-time Gmail/MS Graph metadata pings. Runs local decision (`CoreML` / `LiteRT` / `ONNX`) → local quantized LLM (`llama.cpp` / `MLC-LLM`) or self-hosted Ollama → `local-mobile` notifications.
- **Organization / Multi-Tenant Service:** Horizontally scaled backend with PostgreSQL (`StateStore`), Redis (`DedupeStore` + `ConversationBuffer` + rate limits), and KMS (`SecretVault`). Adds OIDC/SAML SSO (`AuthProvider`), RBAC (`org_admin`, `member`), hierarchical `PromptProfile` merging (`orgLockedPolicies` + `orgDefaults` + `userOverrides`), enterprise M365/Google Workspace/Slack/Teams/Discord Bot/WhatsApp Business Cloud connectors, `afterTriage` audit logs, metering, and org channel or APNs/FCM delivery.

---

## Repository & Packaging Strategy

| Artifact | Recommended Repo | Rationale |
|----------|------------------|-----------|
| **Framework Core + Personal Web/Server** | **This repository** (evolving `src/core/`, `src/providers/`, `src/notifiers/` into an exportable boundary such as `@email-triage/core` alongside `src/worker.js`, `src/server.js`, and quick-deploy templates) | Keeps core triage logic, envelopes, buffering, prompt composition, schemas, providers, notifiers, and tests in one versioned source of truth. |
| **Mobile App (iOS / Android)** | **Separate GitHub repository** (consumes the core package) | Native Xcode/Gradle builds, signing certificates, native ONNX/CoreML/LiteRT bindings, Android `NotificationListenerService`, and app-store release cadences would bloat this repo's CI. |
| **Organization SaaS Platform** | **Separate (typically private) GitHub repository** (consumes the core package) | Multi-tenant DB migrations, billing, SAML/OIDC SSO, KMS secrets, CASA/enterprise compliance boundaries, and org dashboards have distinct security and deployment lifecycles. |
