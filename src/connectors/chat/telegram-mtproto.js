import { normalizeEnvelope } from "../../core/envelope.js";
import { createConnectorHealth } from "../base.js";

const ALLOWED_READ_METHODS = new Set([
  "connect", "disconnect", "addEventHandler", "removeEventHandler",
  "getMe", "getDialogs", "getMessages", "getEntity", "getInputEntity", "iterMessages", "session"
]);

const ALLOWED_RPC_CLASSES = new Set([
  "GetDialogs", "GetHistory", "GetMessages", "GetFullUser", "GetFullChat", "GetFullChannel",
  "GetParticipants", "GetUsers", "GetChats", "GetDifference", "GetChannelDifference", "GetState",
  "users.GetFullUser", "messages.GetDialogs", "messages.GetHistory", "messages.GetMessages",
  "channels.GetMessages", "channels.GetFullChannel", "channels.GetParticipants",
  "updates.GetState", "updates.GetDifference", "updates.GetChannelDifference"
]);

export function parseFloodWaitMs(err) {
  const msg = String(err?.message || err || "");
  const match = msg.match(/FLOOD_WAIT_(\d+)/i);
  if (match) return Number(match[1]) * 1000;
  const seconds = Number(err?.seconds);
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : null;
}

export function enforceReadOnlyClient(client) {
  return new Proxy(client, {
    get(target, prop) {
      if (prop === "invoke" && typeof target.invoke === "function") {
        return (req, ...rest) => {
          const name = String(req?.className || "");
          if (!name || !ALLOWED_RPC_CLASSES.has(name)) {
            throw new Error(`Telegram MTProto connector is read-only: invoke(${name || "unknown"}) is blocked`);
          }
          return target.invoke(req, ...rest);
        };
      }
      if (prop === "then") return undefined;
      if (typeof prop === "string" && !ALLOWED_READ_METHODS.has(prop)) {
        return () => { throw new Error(`Telegram MTProto connector is read-only: ${prop} is blocked`); };
      }
      const val = target[prop];
      return typeof val === "function" ? val.bind(target) : val;
    }
  });
}

function resolvePeerInfo(msg, peerMap = {}) {
  const peer = msg.peerId || {};
  const rawId = peer.channelId ?? peer.chatId ?? peer.userId ?? msg.chatId ?? msg.userId ?? "default";
  const id = String(rawId);
  const info = peerMap[id] || {};
  let type = info.type || "";
  if (!type) {
    if (peer.channelId !== undefined) type = info.isBroadcast ? "channel" : "group";
    else if (peer.chatId !== undefined || msg.chatId !== undefined) type = "group";
    else type = "dm";
  }
  return { id, type, name: info.name || info.title || msg.chatTitle || id };
}

function extractAttachments(media) {
  if (!media || typeof media !== "object") return { attachmentsMeta: [], attachmentTypes: [] };
  const className = String(media.className || media.type || "media");
  const doc = media.document || null;
  const mimeType = String(doc?.mimeType || media.mimeType || (className.toLowerCase().includes("photo") ? "image/jpeg" : "application/octet-stream"));
  const name = String(doc?.fileName || media.fileName || className);
  const meta = { name, mimeType };
  const duration = Number(doc?.duration ?? media.duration);
  if (Number.isFinite(duration) && duration > 0) meta.durationSec = duration;
  const size = Number(doc?.size ?? media.size);
  if (Number.isFinite(size) && size >= 0) meta.sizeBytes = size;
  return { attachmentsMeta: [meta], attachmentTypes: [mimeType] };
}

export function normalizeTelegramUpdate(update, options = {}) {
  if (!update || typeof update !== "object") return null;
  const type = String(update.className || update.type || "");
  const isShortDm = type === "UpdateShortMessage";
  const isShortChat = type === "UpdateShortChatMessage";
  if (!isShortDm && !isShortChat && type !== "UpdateNewMessage" && type !== "UpdateNewChannelMessage") {
    return null;
  }

  const msg = isShortDm || isShortChat ? update : update.message;
  if (!msg || typeof msg !== "object") return null;
  if (msg.out === true && options.ignoreSelf !== false) return null;

  const myUserId = options.myUserId ? String(options.myUserId) : "";
  const myUsername = options.myUsername ? String(options.myUsername).replace(/^@/, "").toLowerCase() : "";
  const isSystemEvent = Boolean(msg.className === "MessageService" || msg.action);
  const conv = resolvePeerInfo(msg, options.peerMap);
  const fromId = String(msg.fromId?.userId ?? msg.fromId ?? (isShortDm ? msg.userId : "") ?? "").trim();
  const senderInfo = (fromId && options.userMap?.[fromId]) || {};
  const text = String(msg.message ?? msg.text ?? "");
  const mentionedByFlag = Boolean(msg.mentioned);
  const mentionedByText = Boolean(myUsername && text.toLowerCase().includes(`@${myUsername}`));
  const replyToMsgId = msg.replyTo?.replyToMsgId ?? msg.replyToMsgId ?? null;
  const quoted = replyToMsgId && options.messageLookup ? options.messageLookup(conv.id, replyToMsgId) : (msg.quotedMessage || null);
  const isReplyToMe = Boolean(
    msg.isReplyToMe
    || (myUserId && quoted?.senderId && String(quoted.senderId) === myUserId)
  );
  const { attachmentsMeta, attachmentTypes } = extractAttachments(msg.media);
  const dateIso = msg.date
    ? new Date(Number(msg.date) > 1e12 ? Number(msg.date) : Number(msg.date) * 1000).toISOString()
    : "";

  return normalizeEnvelope({
    messageId: msg.id !== undefined ? `tg:${conv.id}:${msg.id}` : "",
    source: { kind: "chat", provider: "telegram_mtproto" },
    accountId: options.accountId || "default",
    conversation: conv,
    inReplyTo: replyToMsgId !== null ? `tg:${conv.id}:${replyToMsgId}` : "",
    sender: {
      id: fromId,
      handle: senderInfo.username ? `@${String(senderInfo.username).replace(/^@/, "")}` : "",
      displayName: senderInfo.displayName || senderInfo.firstName || msg.senderName || ""
    },
    bodyText: text,
    date: dateIso,
    quotedMessage: quoted ? { sender: quoted.sender || "", text: quoted.text || "", messageId: quoted.messageId || "" } : null,
    attachmentsMeta,
    signals: {
      isDirectMessage: conv.type === "dm",
      mentionsMe: mentionedByFlag || mentionedByText,
      isReplyToMe,
      isSystemEvent,
      attachmentTypes
    }
  }, { maxBodyLength: options.maxBodyLength });
}

export async function authorizeTelegramSession(options = {}) {
  const { apiId, apiHash, phoneNumber, phoneCode, password, createClient, vault, scope } = options;
  if (!apiId || !apiHash) throw new Error("Telegram apiId and apiHash are required");
  if (typeof createClient !== "function") throw new Error("createClient is required for authorizeTelegramSession");
  if (!vault || !scope) throw new Error("SecretVault and scope are required to store MTProto session");
  const client = createClient({ apiId: Number(apiId), apiHash: String(apiHash), sessionString: "" });
  await client.start({
    phoneNumber: async () => phoneNumber,
    phoneCode: async () => (typeof phoneCode === "function" ? phoneCode() : phoneCode),
    password: async () => (typeof password === "function" ? password() : (password || "")),
    onError: (err) => { throw err; }
  });
  const sessionString = client.session.save();
  await vault.setSecret(scope, { apiId: Number(apiId), apiHash: String(apiHash), sessionString });
  return { saved: true, readOnly: true };
}

export async function createGramJsTransport(config) {
  const telegram = await import("telegram");
  const session = new telegram.sessions.StringSession(config.sessionString || "");
  return new telegram.TelegramClient(session, Number(config.apiId), String(config.apiHash), {
    connectionRetries: config.connectionRetries ?? 5
  });
}

export function createTelegramMtprotoConnector(options = {}) {
  const {
    vault,
    scope = { provider: "telegram_mtproto", accountId: options.accountId || "default", name: "session" },
    cursorStore = null,
    tenant,
    accountId = "default",
    createClient = createGramJsTransport,
    mutedChatIds = [],
    ignoreUnmentionedGroupMessages = false,
    onEnvelope = null,
    relay = null,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    maxReconnectAttempts = 3
  } = options;
  if (!vault) throw new Error("createTelegramMtprotoConnector: SecretVault is required");

  const health = createConnectorHealth();
  let rawClient = null;
  let client = null;
  let stopped = false;

  const mutedSet = new Set(mutedChatIds.map(String));
  const shouldDrop = (env) => {
    if (mutedSet.has(String(env.conversation.id)) && !env.signals.mentionsMe && !env.signals.isReplyToMe) return true;
    if (ignoreUnmentionedGroupMessages && (env.conversation.type === "group" || env.conversation.type === "channel") && !env.signals.mentionsMe && !env.signals.isReplyToMe) {
      return true;
    }
    return false;
  };

  const deliver = async (update, handler) => {
    const envelope = normalizeTelegramUpdate(update, { ...options, accountId });
    if (!envelope || shouldDrop(envelope)) return null;
    const msgNum = Number(update.message?.id ?? update.id ?? 0);
    const cursor = { pts: update.pts ?? null, lastMessageId: msgNum || null };
    if (relay) await relay.send(envelope, { tenant });
    if (typeof handler === "function") await handler(envelope, { cursor, update });
    if (typeof onEnvelope === "function") await onEnvelope(envelope, { cursor, update });
    if (cursorStore) await cursorStore.setCursor({ tenant, provider: "telegram_mtproto", accountId }, cursor);
    health.recordEvent();
    return envelope;
  };

  const connectWithRetry = async () => {
    const creds = await vault.getSecret(scope);
    if (!creds?.apiId || !creds?.apiHash || !creds?.sessionString) {
      throw new Error("Telegram MTProto session not found in SecretVault");
    }
    for (let attempt = 0; attempt <= maxReconnectAttempts; attempt++) {
      try {
        rawClient = await createClient(creds);
        client = enforceReadOnlyClient(rawClient);
        await client.connect();
        health.setConnected(true);
        return client;
      } catch (err) {
        health.recordError(err);
        if (attempt >= maxReconnectAttempts) throw err;
        const waitMs = parseFloodWaitMs(err) ?? Math.min(30000, 1000 * (2 ** attempt));
        await sleep(waitMs);
      }
    }
    return null;
  };

  return {
    id: "telegram_mtproto",
    kind: "chat",
    readOnly: true,
    health,
    getClient() { return client; },
    async start(handler) {
      stopped = false;
      const active = await connectWithRetry();
      if (typeof active.addEventHandler === "function") {
        active.addEventHandler(async (update) => {
          if (stopped) return;
          try {
            await deliver(update, handler);
          } catch (err) {
            health.recordError(err);
            const floodMs = parseFloodWaitMs(err);
            if (floodMs) await sleep(floodMs);
          }
        });
      }
    },
    async processUpdate(update, handler) {
      return deliver(update, handler);
    },
    async stop() {
      stopped = true;
      if (rawClient && typeof rawClient.disconnect === "function") {
        await rawClient.disconnect();
      }
      health.setConnected(false);
    }
  };
}
