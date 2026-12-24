import { normalizeEnvelope } from "../../core/envelope.js";
import { stripHtml } from "../../core/parse-email.js";
import { timingSafeEqualStr } from "../crypto-utils.js";

export function normalizeTeamsMessage(msg, options = {}) {
  if (!msg || typeof msg !== "object") return null;
  const rawContent = msg.body?.content || "";
  const bodyText = String(msg.body?.contentType || "").toLowerCase() === "html" ? stripHtml(rawContent) : rawContent;
  const myUserId = options.myUserId ? String(options.myUserId) : "";
  const mentionsMe = Boolean(
    myUserId && Array.isArray(msg.mentions) && msg.mentions.some((m) => String(m.mentioned?.user?.id || "") === myUserId)
  );
  const channelId = msg.channelIdentity?.channelId || msg.chatId || "default";
  const isDm = Boolean(msg.chatId && !msg.channelIdentity?.channelId);
  return normalizeEnvelope({
    messageId: msg.id ? `teams:${channelId}:${msg.id}` : "",
    source: { kind: "chat", provider: "teams" },
    accountId: options.accountId || "default",
    conversation: { id: String(channelId), type: isDm ? "dm" : "channel", name: options.channelNames?.[channelId] || String(channelId) },
    sender: { id: String(msg.from?.user?.id || ""), displayName: String(msg.from?.user?.displayName || "") },
    bodyText,
    date: msg.createdDateTime || "",
    signals: { isDirectMessage: isDm, mentionsMe, isReplyToMe: Boolean(msg.replyToId && mentionsMe) }
  }, { maxBodyLength: options.maxBodyLength });
}

export function createTeamsConnector(options = {}) {
  const { clientState = "", allowUnsigned = false } = options;
  return {
    id: "teams",
    kind: "chat",
    async handleWebhook(request) {
      const url = new URL(request.url);
      const validationToken = url.searchParams.get("validationToken");
      if (validationToken) {
        return { response: new Response(validationToken, { status: 200, headers: { "Content-Type": "text/plain" } }), notifications: [] };
      }
      if (!clientState && !allowUnsigned) {
        return { response: new Response("Unauthorized", { status: 401 }), notifications: [] };
      }
      const body = await request.json().catch(() => null);
      if (!Array.isArray(body?.value) || body.value.length === 0) {
        return { response: new Response("Bad Request", { status: 400 }), notifications: [] };
      }
      const items = body.value;
      if (clientState && !items.every((i) => timingSafeEqualStr(i?.clientState, clientState))) {
        return { response: new Response("Unauthorized", { status: 401 }), notifications: [] };
      }
      return { response: new Response(JSON.stringify({ accepted: items.length }), { status: 202, headers: { "Content-Type": "application/json" } }), notifications: items };
    }
  };
}
