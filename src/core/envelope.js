import { stripHtml } from "./parse-email.js";

export const VALID_SOURCE_KINDS = new Set(["email", "chat", "event", "notification"]);
export const VALID_CONVERSATION_TYPES = new Set(["email", "dm", "group", "channel", "broadcast"]);

function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "msg_" + Math.random().toString(36).slice(2, 12);
}

function asString(value) {
  if (value === null || value === undefined) return "";
  return String(value);
}

export function parseFiniteNumber(value) {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function parseSenderIdentity(rawSender) {
  if (rawSender && typeof rawSender === "object") {
    return {
      id: asString(rawSender.id).trim(),
      handle: asString(rawSender.handle).trim(),
      displayName: asString(rawSender.displayName ?? rawSender.name).trim(),
      address: asString(rawSender.address ?? rawSender.email).trim()
    };
  }

  const trimmed = asString(rawSender).trim();
  if (!trimmed) {
    return { id: "", handle: "", displayName: "", address: "" };
  }

  const angleMatch = trimmed.match(/^(.*?)<([^>]*)>$/);
  if (angleMatch) {
    return {
      id: "",
      handle: "",
      displayName: angleMatch[1].trim(),
      address: angleMatch[2].trim()
    };
  }

  if (trimmed.includes("@")) {
    if (trimmed.startsWith("@") && !trimmed.slice(1).includes(".")) {
      return { id: "", handle: trimmed, displayName: "", address: "" };
    }
    return { id: "", handle: "", displayName: "", address: trimmed };
  }

  return { id: "", handle: "", displayName: trimmed, address: "" };
}

export function formatEnvelopeSender(sender) {
  if (typeof sender === "string") {
    return sender.trim() || "Unknown Sender";
  }
  if (!sender || typeof sender !== "object") {
    return "Unknown Sender";
  }
  const displayName = asString(sender.displayName).trim();
  const address = asString(sender.address).trim();
  const handle = asString(sender.handle).trim();
  const id = asString(sender.id).trim();

  if (displayName && address) return `${displayName} <${address}>`;
  if (address) return address;
  if (displayName && handle) return `${displayName} (${handle})`;
  return displayName || handle || id || "Unknown Sender";
}

export function isEnvelopeBatch(value) {
  return Boolean(value && typeof value === "object" && (value.kind === "batch" || Array.isArray(value.messages)));
}

export function isMessageEnvelope(value) {
  if (!value || typeof value !== "object" || isEnvelopeBatch(value)) return false;
  return Boolean(value.source?.kind || value.bodyText !== undefined || value.conversation !== undefined);
}

function sanitizeAttachmentMeta(item) {
  if (!item || typeof item !== "object") return null;
  const meta = {
    name: asString(item.name || item.filename).trim(),
    mimeType: asString(item.mimeType || item.contentType || item.type).trim()
  };
  const durationSec = parseFiniteNumber(item.durationSec ?? item.duration);
  if (durationSec !== null) {
    meta.durationSec = durationSec;
  }
  const sizeBytes = parseFiniteNumber(item.sizeBytes ?? item.size);
  if (sizeBytes !== null) {
    meta.sizeBytes = sizeBytes;
  }
  return meta;
}

function normalizeQuotedMessage(raw) {
  if (!raw) return null;
  if (typeof raw === "string") {
    const text = raw.trim();
    return text ? { sender: "", text, messageId: "" } : null;
  }
  if (typeof raw !== "object") return null;
  const text = asString(raw.text ?? raw.bodyText ?? raw.body).trim();
  const sender = formatEnvelopeSender(raw.sender ?? raw.from ?? "");
  const messageId = asString(raw.messageId ?? raw.id).trim();
  if (!text && !messageId) return null;
  return { sender: raw.sender || raw.from ? sender : "", text, messageId };
}

function defaultConversationType(kind) {
  if (kind === "email") return "email";
  if (kind === "chat") return "dm";
  return "broadcast";
}

function sanitizeHeaders(headers) {
  if (!headers || typeof headers !== "object" || Array.isArray(headers)) return {};
  return { ...headers };
}

function normalizeBody(input, bodyHtml, maxBodyLength) {
  const candidate = input.bodyText ?? input.body ?? input.text ?? (bodyHtml ? stripHtml(bodyHtml) : "");
  const text = asString(candidate);
  if (Number.isFinite(Number(maxBodyLength)) && Number(maxBodyLength) > 0) {
    return text.slice(0, Number(maxBodyLength));
  }
  return text;
}

export function normalizeEnvelope(input, options = {}) {
  const raw = input && typeof input === "object" ? input : {};
  const rawKind = asString(raw.source?.kind || options.kind).toLowerCase();
  const kind = VALID_SOURCE_KINDS.has(rawKind) ? rawKind : "email";
  const provider = asString(raw.source?.provider || options.provider || kind).trim() || kind;
  const accountId = asString(raw.accountId || options.accountId || "default").trim() || "default";
  const rawSubject = asString(raw.subject).trim();
  const subject = kind === "email" ? (rawSubject || "(No Subject)") : rawSubject;
  const bodyHtml = asString(raw.bodyHtml ?? raw.html);
  const maxBodyLength = options.maxBodyLength;
  const bodyText = normalizeBody(raw, bodyHtml, maxBodyLength);
  const messageId = asString(raw.messageId || raw.message_id).trim();
  const id = asString(raw.id || messageId).trim() || generateId();
  const rawConvType = asString(raw.conversation?.type).toLowerCase();
  const convType = VALID_CONVERSATION_TYPES.has(rawConvType) ? rawConvType : defaultConversationType(kind);
  const convId = asString(raw.conversation?.id || raw.threadId || messageId || subject || "default").trim() || "default";
  const convName = asString(raw.conversation?.name || subject).trim();
  const rawSignals = raw.signals && typeof raw.signals === "object" ? raw.signals : {};
  const attachmentsMeta = Array.isArray(raw.attachmentsMeta)
    ? raw.attachmentsMeta.map(sanitizeAttachmentMeta).filter(Boolean)
    : [];
  const labels = Array.isArray(raw.labels)
    ? raw.labels.map((label) => asString(label).trim()).filter(Boolean)
    : [];

  const envelope = {
    id,
    messageId,
    source: { kind, provider },
    accountId,
    conversation: { id: convId, type: convType, name: convName },
    threadId: asString(raw.threadId).trim(),
    inReplyTo: asString(raw.inReplyTo).trim(),
    sender: parseSenderIdentity(raw.sender ?? raw.from ?? ""),
    to: asString(raw.to).trim(),
    cc: asString(raw.cc).trim(),
    replyTo: asString(raw.replyTo).trim(),
    subject,
    headers: sanitizeHeaders(raw.headers),
    date: asString(raw.date).trim(),
    labels,
    bodyText,
    bodyHtml,
    quotedMessage: normalizeQuotedMessage(raw.quotedMessage),
    attachmentsMeta,
    signals: {
      isDirectMessage: Boolean(rawSignals.isDirectMessage ?? convType === "dm"),
      mentionsMe: Boolean(rawSignals.mentionsMe),
      isReplyToMe: Boolean(rawSignals.isReplyToMe),
      isSystemEvent: Boolean(rawSignals.isSystemEvent),
      attachmentTypes: Array.isArray(rawSignals.attachmentTypes)
        ? rawSignals.attachmentTypes.map((t) => asString(t).trim()).filter(Boolean)
        : []
    }
  };

  if (raw.batchMode === "immediate" || raw.batchMode === "buffered") {
    envelope.batchMode = raw.batchMode;
  }

  return envelope;
}

export function emailToEnvelope(parsedEmail, options = {}) {
  const raw = parsedEmail && typeof parsedEmail === "object" ? parsedEmail : {};
  return normalizeEnvelope(
    {
      ...raw,
      source: {
        kind: "email",
        provider: options.provider || raw.source?.provider || "email"
      }
    },
    {
      ...options,
      kind: "email",
      provider: options.provider || raw.source?.provider || "email"
    }
  );
}
