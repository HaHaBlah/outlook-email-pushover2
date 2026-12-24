import { normalizeEnvelope } from "../../core/envelope.js";
import { timingSafeEqualStr } from "../crypto-utils.js";

export function normalizeTelegramBotUpdate(update, options = {}) {
  const msg = update?.message || update?.edited_message || update?.channel_post;
  if (!msg || !msg.chat) return null;
  const chatType = msg.chat.type === "private" ? "dm" : (msg.chat.type === "channel" ? "channel" : "group");
  const botUsername = options.botUsername ? String(options.botUsername).replace(/^@/, "").toLowerCase() : "";
  const text = String(msg.text || msg.caption || "");
  const mentionsMe = Boolean(botUsername && text.toLowerCase().includes(`@${botUsername}`));
  const sender = msg.from || {};
  return normalizeEnvelope({
    messageId: msg.message_id !== undefined ? `tgbot:${msg.chat.id}:${msg.message_id}` : "",
    source: { kind: "chat", provider: "telegram_bot" },
    accountId: options.accountId || "default",
    conversation: { id: String(msg.chat.id), type: chatType, name: msg.chat.title || msg.chat.username || String(msg.chat.id) },
    sender: {
      id: sender.id !== undefined ? String(sender.id) : "",
      handle: sender.username ? `@${sender.username}` : "",
      displayName: [sender.first_name, sender.last_name].filter(Boolean).join(" ")
    },
    bodyText: text,
    date: msg.date ? new Date(Number(msg.date) * 1000).toISOString() : "",
    quotedMessage: msg.reply_to_message ? { sender: msg.reply_to_message.from?.username || "", text: msg.reply_to_message.text || "" } : null,
    signals: { isDirectMessage: chatType === "dm", mentionsMe, isReplyToMe: Boolean(msg.reply_to_message?.from?.is_bot) }
  }, { maxBodyLength: options.maxBodyLength });
}

export function createTelegramBotConnector(options = {}) {
  const { secretToken = "", allowUnsigned = false, accountId = "default", botUsername = "" } = options;
  return {
    id: "telegram_bot",
    kind: "chat",
    async handleWebhook(request) {
      if (!secretToken && !allowUnsigned) {
        return { response: new Response("Unauthorized", { status: 401 }), envelope: null };
      }
      if (secretToken) {
        const provided = request.headers.get("X-Telegram-Bot-Api-Secret-Token") || "";
        if (!timingSafeEqualStr(provided, secretToken)) {
          return { response: new Response("Unauthorized", { status: 401 }), envelope: null };
        }
      }
      const update = await request.json().catch(() => null);
      const envelope = normalizeTelegramBotUpdate(update, { accountId, botUsername });
      return { response: new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }), envelope };
    }
  };
}
