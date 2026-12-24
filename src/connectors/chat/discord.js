import { normalizeEnvelope } from "../../core/envelope.js";
import { createConnectorHealth } from "../base.js";

const DEFAULT_GATEWAY_INTENTS = 37376;

export function normalizeDiscordMessage(msg, options = {}) {
  if (!msg || typeof msg !== "object") return null;
  if (msg.author?.bot && options.ignoreBots !== false) return null;
  const myUserId = options.myUserId ? String(options.myUserId) : "";
  const isDm = !msg.guild_id;
  const mentionsMe = Boolean(
    myUserId && Array.isArray(msg.mentions) && msg.mentions.some((u) => String(u.id) === myUserId)
  );
  const refMsg = msg.referenced_message || null;
  const isReplyToMe = Boolean(myUserId && refMsg?.author?.id && String(refMsg.author.id) === myUserId);
  const attachmentsMeta = Array.isArray(msg.attachments)
    ? msg.attachments.map((att) => ({ name: att.filename || "file", mimeType: att.content_type || "application/octet-stream", sizeBytes: att.size }))
    : [];
  return normalizeEnvelope({
    messageId: msg.id ? `discord:${msg.channel_id || "dm"}:${msg.id}` : "",
    source: { kind: "chat", provider: "discord" },
    accountId: options.accountId || "default",
    conversation: { id: String(msg.channel_id || "default"), type: isDm ? "dm" : "channel", name: options.channelNames?.[msg.channel_id] || String(msg.channel_id || "") },
    sender: {
      id: String(msg.author?.id || ""),
      handle: msg.author?.username ? `@${msg.author.username}` : "",
      displayName: msg.author?.global_name || msg.author?.username || ""
    },
    bodyText: String(msg.content || ""),
    date: msg.timestamp || "",
    quotedMessage: refMsg ? { sender: refMsg.author?.username || "", text: refMsg.content || "", messageId: refMsg.id || "" } : null,
    attachmentsMeta,
    signals: { isDirectMessage: isDm, mentionsMe, isReplyToMe, isSystemEvent: Boolean(msg.type && msg.type !== 0 && msg.type !== 19) }
  }, { maxBodyLength: options.maxBodyLength });
}

export function normalizeDiscordRelayPayload(payload, options = {}) {
  return normalizeEnvelope({
    messageId: payload?.messageId || "",
    source: { kind: payload?.sourceKind === "notification" ? "notification" : "chat", provider: payload?.bridge === "android" ? "discord_android" : "discord_relay" },
    accountId: options.accountId || payload?.accountId || "default",
    conversation: {
      id: String(payload?.channelId || payload?.conversationId || "default"),
      type: payload?.isDm ? "dm" : "channel",
      name: String(payload?.channelName || payload?.guildName || payload?.title || "")
    },
    sender: payload?.sender || payload?.author || "",
    bodyText: String(payload?.text || payload?.content || payload?.body || ""),
    signals: { isDirectMessage: Boolean(payload?.isDm), mentionsMe: Boolean(payload?.mentionsMe), isReplyToMe: Boolean(payload?.isReplyToMe) }
  }, { maxBodyLength: options.maxBodyLength });
}

export function createDiscordBotConnector(options = {}) {
  const {
    botToken,
    gatewayUrl = "wss://gateway.discord.gg/?v=10&encoding=json",
    intents = DEFAULT_GATEWAY_INTENTS,
    createWebSocket = (url) => new globalThis.WebSocket(url),
    accountId = "default",
    myUserId = "",
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval
  } = options;
  if (!botToken) throw new Error("createDiscordBotConnector: botToken is required");
  const health = createConnectorHealth();
  let ws = null;
  let heartbeatTimer = null;
  let lastSeq = null;
  let sessionId = null;

  return {
    id: "discord",
    kind: "chat",
    health,
    getSessionState() { return { sessionId, lastSeq }; },
    async start(handler) {
      ws = createWebSocket(gatewayUrl);
      const send = (payload) => ws.send(JSON.stringify(payload));
      const handleMessage = async (event) => {
        const packet = JSON.parse(typeof event === "string" ? event : event.data);
        if (packet.s !== null && packet.s !== undefined) lastSeq = packet.s;
        if (packet.op === 10 && packet.d?.heartbeat_interval) {
          if (heartbeatTimer) clearIntervalFn(heartbeatTimer);
          heartbeatTimer = setIntervalFn(() => send({ op: 1, d: lastSeq }), packet.d.heartbeat_interval);
          if (sessionId) send({ op: 6, d: { token: botToken, session_id: sessionId, seq: lastSeq } });
          else send({ op: 2, d: { token: botToken, intents, properties: { os: "linux", browser: "email-triage", device: "email-triage" } } });
          health.setConnected(true);
        } else if (packet.t === "READY") {
          sessionId = packet.d?.session_id || null;
        } else if (packet.t === "MESSAGE_CREATE") {
          const envelope = normalizeDiscordMessage(packet.d, { accountId, myUserId: myUserId || packet.d?.author?.id_self });
          if (envelope && typeof handler === "function") {
            await handler(envelope, { cursor: { lastSeq, messageId: packet.d?.id } });
            health.recordEvent();
          }
        }
      };
      if (typeof ws.addEventListener === "function") ws.addEventListener("message", handleMessage);
      else ws.onmessage = handleMessage;
    },
    async stop() {
      if (heartbeatTimer) { clearIntervalFn(heartbeatTimer); heartbeatTimer = null; }
      if (ws && typeof ws.close === "function") ws.close();
      ws = null;
      health.setConnected(false);
    }
  };
}
