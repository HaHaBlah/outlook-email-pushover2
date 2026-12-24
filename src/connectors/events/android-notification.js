import { normalizeEnvelope } from "../../core/envelope.js";

const APP_PROVIDERS = {
  "com.discord": "discord_android",
  "com.whatsapp": "whatsapp_android",
  "com.whatsapp.w4b": "whatsapp_business_android",
  "com.google.android.apps.messaging": "sms_android",
  "com.samsung.android.messaging": "sms_android",
  "org.thoughtcrime.securesms": "signal_android",
  "com.slack": "slack_android",
  "com.microsoft.teams": "teams_android",
  "org.telegram.messenger": "telegram_android"
};

export function normalizeAndroidNotification(event, options = {}) {
  if (!event || typeof event !== "object") return null;
  if (event.isOngoing === true || event.isGroupSummary === true) return null;
  const packageName = String(event.packageName || "").trim();
  const provider = APP_PROVIDERS[packageName] || packageName || "android_notification";
  const messages = Array.isArray(event.messages) ? event.messages : [];
  const lastMsg = messages.length > 0 ? messages[messages.length - 1] : null;
  const text = String(lastMsg?.text ?? event.bigText ?? event.text ?? "").trim();
  const title = String(event.conversationTitle || event.title || "").trim();
  if (!text && !title) return null;

  const sender = String(lastMsg?.sender || event.title || provider).trim();
  const isGroup = Boolean(event.isGroupConversation || event.conversationTitle);
  const convId = String(event.conversationId || event.key || `${packageName}:${title || sender}`);
  const mentionsMe = Boolean(event.mentionsMe || (options.myName && text.toLowerCase().includes(options.myName.toLowerCase())));

  return normalizeEnvelope({
    messageId: event.notificationKey || event.id || (event.postTime ? `android:${packageName}:${event.postTime}:${convId}` : ""),
    source: { kind: "notification", provider },
    accountId: options.accountId || "default",
    conversation: { id: convId, type: isGroup ? "group" : "dm", name: title || sender },
    sender: { displayName: sender, id: String(lastMsg?.senderKey || "") },
    subject: title,
    bodyText: messages.length > 1
      ? messages.map((m) => `${m.sender || sender}: ${m.text || ""}`).join("\n")
      : text,
    date: event.postTime ? new Date(Number(event.postTime)).toISOString() : "",
    labels: [packageName, event.category].filter(Boolean),
    signals: {
      isDirectMessage: !isGroup,
      mentionsMe,
      isReplyToMe: Boolean(event.isReplyToMe),
      isSystemEvent: event.category === "sys" || event.category === "service"
    }
  }, { maxBodyLength: options.maxBodyLength });
}
