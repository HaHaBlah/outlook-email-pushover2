import { normalizeEnvelope } from "../../core/envelope.js";
import { computeHmacHex, timingSafeEqualStr } from "../crypto-utils.js";

export async function verifyWhatsAppSignature({ appSecret, body, signatureHeader }) {
  if (!appSecret || !signatureHeader) return false;
  const expected = `sha256=${await computeHmacHex(appSecret, body)}`;
  return timingSafeEqualStr(expected, signatureHeader);
}

export function normalizeWhatsAppBridgePayload(payload, options = {}) {
  return normalizeEnvelope({
    messageId: payload?.messageId || payload?.id || "",
    source: { kind: "chat", provider: payload?.bridge || "whatsapp_bridge" },
    accountId: options.accountId || payload?.accountId || "default",
    conversation: {
      id: String(payload?.chatId || payload?.conversationId || payload?.from || "default"),
      type: payload?.isGroup ? "group" : "dm",
      name: String(payload?.chatName || payload?.conversationName || payload?.fromName || "")
    },
    sender: { id: String(payload?.senderId || payload?.from || ""), displayName: String(payload?.senderName || payload?.fromName || "") },
    bodyText: String(payload?.text || payload?.body || ""),
    quotedMessage: payload?.quotedText ? { sender: payload?.quotedSender || "", text: payload.quotedText } : null,
    signals: { isDirectMessage: !payload?.isGroup, mentionsMe: Boolean(payload?.mentionsMe), isReplyToMe: Boolean(payload?.isReplyToMe) }
  }, { maxBodyLength: options.maxBodyLength });
}

export function createWhatsAppCloudConnector(options = {}) {
  const { appSecret = "", verifyToken = "", allowUnsigned = false, accountId = "default" } = options;
  return {
    id: "whatsapp_cloud",
    kind: "chat",
    async handleWebhook(request) {
      const url = new URL(request.url);
      if (request.method === "GET") {
        const mode = url.searchParams.get("hub.mode");
        const token = url.searchParams.get("hub.verify_token");
        const challenge = url.searchParams.get("hub.challenge") || "";
        if (mode === "subscribe" && verifyToken && timingSafeEqualStr(token, verifyToken)) {
          return { response: new Response(challenge, { status: 200 }), envelopes: [] };
        }
        return { response: new Response("Forbidden", { status: 403 }), envelopes: [] };
      }
      const rawBody = await request.text();
      if (!appSecret && !allowUnsigned) {
        return { response: new Response("Unauthorized", { status: 401 }), envelopes: [] };
      }
      if (appSecret) {
        const ok = await verifyWhatsAppSignature({ appSecret, body: rawBody, signatureHeader: request.headers.get("X-Hub-Signature-256") });
        if (!ok) return { response: new Response("Unauthorized", { status: 401 }), envelopes: [] };
      }
      let data;
      try { data = JSON.parse(rawBody || "{}"); } catch { return { response: new Response("Bad Request", { status: 400 }), envelopes: [] }; }
      const envelopes = [];
      for (const entry of data.entry || []) {
        for (const change of entry.changes || []) {
          const val = change.value || {};
          const contactMap = Object.fromEntries((val.contacts || []).map((c) => [c.wa_id, c.profile?.name || c.wa_id]));
          for (const msg of val.messages || []) {
            const text = msg.text?.body || msg.caption || msg.button?.text || "";
            const attachmentsMeta = msg.type && msg.type !== "text" ? [{ name: msg.type, mimeType: msg[msg.type]?.mime_type || "application/octet-stream" }] : [];
            envelopes.push(normalizeEnvelope({
              messageId: msg.id ? `wa:${msg.id}` : "",
              source: { kind: "chat", provider: "whatsapp_cloud" },
              accountId,
              conversation: { id: String(msg.from || "default"), type: "dm", name: contactMap[msg.from] || String(msg.from || "") },
              sender: { id: String(msg.from || ""), displayName: contactMap[msg.from] || "" },
              bodyText: text,
              date: msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : "",
              quotedMessage: msg.context?.id ? { messageId: msg.context.id, text: "" } : null,
              attachmentsMeta,
              signals: { isDirectMessage: true, isReplyToMe: Boolean(msg.context?.id) }
            }));
          }
        }
      }
      return { response: new Response(JSON.stringify({ ok: true, count: envelopes.length }), { status: 200, headers: { "Content-Type": "application/json" } }), envelopes };
    }
  };
}
