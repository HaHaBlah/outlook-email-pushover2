# Mobile SDK & Android Notification Bridge Guide

Integrates **outlook-email-pushover** into native iOS and Android companion apps (housed in a separate mobile repository per [`docs/TARGET_ARCHITECTURE.md#repository--packaging-strategy`](./TARGET_ARCHITECTURE.md#repository--packaging-strategy)) using the portable core (`outlook-email-pushover/core`, `/providers`, `/notifiers`, `/connectors`).

---

## 1. Android `NotificationListenerService` Ingest Bridge

Zero-API on-device triage for **Discord, WhatsApp, SMS, Signal, Slack, Teams, Telegram**, and any Android app without requiring chat platform bot tokens or reverse-engineered Web sessions:

1. Extend `NotificationListenerService` in Kotlin and listen to `onNotificationPosted(sbn: StatusBarNotification)`.
2. Extract `packageName`, `key`, `postTime`, `extras.getString("android.title")`, `extras.getCharSequence("android.text")`, `extras.getCharSequence("android.bigText")`, `conversationTitle`, `isGroupConversation`, `isOngoing`, `category`, and optional `MessagingStyle` `messages[]`.
3. Pass the JSON event into `normalizeAndroidNotification(event, { myName })` (`src/connectors/events/android-notification.js`) — it drops ongoing/group-summary/empty alerts and produces a canonical `MessageEnvelope` (`source.kind: "notification"`).
4. **On-device triage (recommended for privacy):** Call `triageEnvelope(envelope, env, { settings, conversationBuffer, decisionInvoker })` locally inside your JS runtime (React Native / Hermes / Capacitor).
5. **Relay mode (optional):** Forward the envelope via `createWebhookRelay({ ingestUrl, ingestToken })` to your self-deployed `POST /inbound/message`.

> **Doze & battery notes:** Android throttles background timers under Doze. Persist pending bursts with `createPersistentConversationBuffer` backed by SQLite, and schedule deferred flushes via `WorkManager` (`setExpedited` / `OneTimeWorkRequest`).

---

## 2. Mobile Runtime SDK Bridge

Map the framework ports to native OS primitives:

| Port | iOS | Android |
|------|-----|---------|
| `StateStore` + `ConversationBuffer` | SQLite (`createSqlStore` + `createPersistentConversationBuffer`) | SQLite (`createSqlStore` + `createPersistentConversationBuffer`) |
| `SecretVault` | Keychain Services (via native bridge) | Android Keystore / EncryptedSharedPreferences |
| Stage 1 `ModelProvider` (`kind: "decision"`) | `CoreML` classifier via `createLocalDecisionProvider({ classify })` | `LiteRT` / `ONNX Runtime` via `createLocalDecisionProvider({ classify })` |
| Stage 2 `ModelProvider` (`kind: "llm"`) | Local `llama.cpp` / `MLC-LLM`, Ollama, or cloud provider | Local `llama.cpp` / `MLC-LLM`, Ollama, or cloud provider |
| `NotificationChannel` | `local-mobile` → `UNUserNotificationCenter` (`threadIdentifier`, `interruptionLevel`) | `local-mobile` → `NotificationManager` (`channelId`, `groupKey`, replace tag) |
| Background wakeup | Silent APNs (`sendApns` with `silent: true`) + `BGAppRefreshTask` | Silent FCM (`sendFcm` with `silent: true`) + `WorkManager` |

---

## 3. Grouping & In-Place Alert Collapsing

Pass `groupKey` / `conversationId` in triage payloads so repeated alerts for one chat thread collapse or update cleanly:

- **`local-mobile`:** Sets `id`, `groupKey`, `threadId`, `collapseId`, and `replaceExisting: true`; hooks `target.bridge.notify(notification)`, `globalThis.__TRIAGE_MOBILE_BRIDGE__`, or optional `target.callbackUrl`.
- **`apns`:** Sets `apns-collapse-id` header and `aps["thread-id"]` (`content-available: 1` when silent).
- **`fcm`:** Sets `android.collapse_key`, `android.notification.tag`, and APNs headers (`content-available: 1` when silent).
- **External push:** `ntfy` emits `X-Sequence-ID`, `bark` defaults `group`, and `telegram` calls `editMessageText` when `replaceMessageId` is supplied.

> **iOS platform note:** iOS forbids cross-app notification reading (`NotificationListenerService` equivalent). On iOS, use Apple Shortcuts → `POST /inbound/message`, Telegram MTProto, Matrix bridges, or direct email connectors (`JMAP` / `MS Graph` / `Gmail`).
