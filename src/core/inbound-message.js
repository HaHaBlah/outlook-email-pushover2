import { VALID_CONVERSATION_TYPES, VALID_SOURCE_KINDS, normalizeEnvelope } from "./envelope.js";

function createValidationError(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function inferSourceKind(raw) {
  const explicit = String(raw.source?.kind || raw.kind || "").toLowerCase();
  if (VALID_SOURCE_KINDS.has(explicit)) return explicit;
  if (raw.app || raw.packageName || raw.appName) return "notification";
  if (
    raw.conversation
    || raw.conversationId
    || raw.conversationName
    || raw.conversationType
    || raw.channel
    || raw.chat
    || raw.chatId
    || raw.quotedMessage
  ) {
    return "chat";
  }
  return "event";
}

function inferProvider(raw, kind) {
  const explicit = raw.source?.provider || raw.provider || raw.app || raw.appName || raw.packageName || raw.platform;
  return String(explicit || kind).trim() || kind;
}

function inferConversation(raw, kind, subject) {
  if (raw.conversation && typeof raw.conversation === "object") {
    const rawType = String(raw.conversation.type || "").toLowerCase();
    return {
      id: String(raw.conversation.id || raw.threadId || raw.messageId || subject || "default").trim() || "default",
      type: VALID_CONVERSATION_TYPES.has(rawType) ? rawType : (kind === "chat" ? "dm" : "broadcast"),
      name: String(raw.conversation.name || subject || "").trim()
    };
  }

  const chatObj = raw.chat && typeof raw.chat === "object" ? raw.chat : null;
  const rawId = raw.conversationId || raw.channelId || raw.chatId || chatObj?.id || raw.threadId || raw.conversation || raw.channel || raw.app || raw.eventType || subject || "default";
  const rawName = raw.conversationName || raw.channelName || chatObj?.title || chatObj?.name || raw.channel || raw.app || raw.eventType || subject || "";
  const rawType = String(raw.conversationType || chatObj?.type || "").toLowerCase();
  const fallbackType = kind === "chat" ? (raw.channel ? "channel" : "dm") : (kind === "email" ? "email" : "broadcast");
  return {
    id: String(rawId).trim() || "default",
    type: VALID_CONVERSATION_TYPES.has(rawType) ? rawType : fallbackType,
    name: String(rawName).trim()
  };
}

function hasAnyContent(envelope) {
  if (String(envelope.bodyText || "").trim()) return true;
  if (String(envelope.subject || "").trim() && envelope.subject !== "(No Subject)") return true;
  if (Array.isArray(envelope.attachmentsMeta) && envelope.attachmentsMeta.length > 0) return true;
  if (Array.isArray(envelope.signals?.attachmentTypes) && envelope.signals.attachmentTypes.length > 0) return true;
  return false;
}

export function normalizeInboundMessagePayload(input, options = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw createValidationError("Inbound message payload must be a JSON object");
  }

  const raw = input.envelope && typeof input.envelope === "object"
    ? { ...input.envelope, tenant: input.envelope.tenant || input.tenant }
    : input;

  const kind = inferSourceKind(raw);
  const provider = inferProvider(raw, kind);
  const subject = String(raw.subject ?? raw.title ?? raw.eventType ?? "").trim();
  const body = raw.bodyText ?? raw.body ?? raw.text ?? raw.message ?? raw.content ?? "";
  const conversation = inferConversation(raw, kind, subject);
  const sender = raw.sender ?? raw.from ?? raw.author ?? raw.user ?? raw.sourceName ?? raw.app ?? "";
  const labels = Array.isArray(raw.labels)
    ? raw.labels
    : (raw.eventType ? [String(raw.eventType)] : []);

  const envelope = normalizeEnvelope(
    {
      ...raw,
      source: { kind, provider },
      conversation,
      sender,
      subject,
      bodyText: typeof body === "string" ? body : JSON.stringify(body),
      labels,
      date: raw.date || raw.timestamp || ""
    },
    {
      maxBodyLength: options.maxBodyLength,
      kind,
      provider,
      accountId: options.accountId || raw.accountId
    }
  );

  if (!hasAnyContent(envelope)) {
    throw createValidationError("Inbound message must include non-empty text, body, subject, or attachmentsMeta");
  }

  return envelope;
}
