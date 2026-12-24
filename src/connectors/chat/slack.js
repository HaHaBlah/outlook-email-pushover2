import { normalizeEnvelope } from "../../core/envelope.js";
import { computeHmacHex, timingSafeEqualStr } from "../crypto-utils.js";

export async function verifySlackSignature({ signingSecret, timestamp, body, signature, nowMs = Date.now(), toleranceSec = 300 }) {
  if (!signingSecret || !timestamp || !signature) return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowMs / 1000 - ts) > toleranceSec) return false;
  const expected = `v0=${await computeHmacHex(signingSecret, `v0:${timestamp}:${body}`)}`;
  return timingSafeEqualStr(expected, signature);
}

export function normalizeSlackEvent(payload, options = {}) {
  const evt = payload?.event || payload;
  if (!evt || (evt.type !== "message" && evt.type !== "app_mention")) return null;
  if (evt.subtype && evt.subtype !== "thread_broadcast" && evt.subtype !== "file_share") return null;
  if (evt.bot_id && options.ignoreBots !== false) return null;
  const myUserId = options.myUserId ? String(options.myUserId) : "";
  const channelId = String(evt.channel || "default");
  const isDm = evt.channel_type === "im" || channelId.startsWith("D");
  const text = String(evt.text || "");
  const mentionsMe = Boolean(evt.type === "app_mention" || (myUserId && text.includes(`<@${myUserId}>`)));
  return normalizeEnvelope({
    messageId: evt.ts ? `slack:${channelId}:${evt.ts}` : "",
    source: { kind: "chat", provider: "slack" },
    accountId: options.accountId || payload?.team_id || "default",
    conversation: { id: channelId, type: isDm ? "dm" : "channel", name: options.channelNames?.[channelId] || channelId },
    threadId: evt.thread_ts || "",
    sender: { id: String(evt.user || ""), handle: evt.user ? `@${evt.user}` : "", displayName: evt.username || "" },
    bodyText: text,
    date: evt.ts ? new Date(Number(evt.ts) * 1000).toISOString() : "",
    signals: { isDirectMessage: isDm, mentionsMe, isReplyToMe: Boolean(evt.thread_ts && mentionsMe), isSystemEvent: false }
  }, { maxBodyLength: options.maxBodyLength });
}

export function createSlackEventsConnector(options = {}) {
  const { signingSecret = "", allowUnsigned = false, now = () => Date.now(), accountId = "default", myUserId = "" } = options;
  return {
    id: "slack",
    kind: "chat",
    async handleWebhook(request) {
      const rawBody = await request.text();
      if (!signingSecret && !allowUnsigned) {
        return { response: new Response("Unauthorized", { status: 401 }), envelope: null };
      }
      if (signingSecret) {
        const ok = await verifySlackSignature({
          signingSecret,
          timestamp: request.headers.get("X-Slack-Request-Timestamp"),
          body: rawBody,
          signature: request.headers.get("X-Slack-Signature"),
          nowMs: now()
        });
        if (!ok) return { response: new Response("Unauthorized", { status: 401 }), envelope: null };
      }
      let payload;
      try { payload = JSON.parse(rawBody || "{}"); } catch { return { response: new Response("Bad Request", { status: 400 }), envelope: null }; }
      if (payload.type === "url_verification") {
        return { response: new Response(JSON.stringify({ challenge: payload.challenge }), { status: 200, headers: { "Content-Type": "application/json" } }), envelope: null };
      }
      const envelope = normalizeSlackEvent(payload, { accountId, myUserId });
      return { response: new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } }), envelope };
    }
  };
}
