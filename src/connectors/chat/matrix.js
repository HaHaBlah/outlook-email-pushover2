import { normalizeEnvelope } from "../../core/envelope.js";
import { timingSafeEqualStr } from "../crypto-utils.js";

function inferBridgedProvider(roomId, sender) {
  const lower = `${roomId} ${sender}`.toLowerCase();
  if (lower.includes("whatsapp")) return "matrix_whatsapp";
  if (lower.includes("discord")) return "matrix_discord";
  if (lower.includes("signal")) return "matrix_signal";
  if (lower.includes("telegram")) return "matrix_telegram";
  return "matrix";
}

export function normalizeMatrixEvent(evt, roomId, options = {}) {
  if (!evt || evt.type !== "m.room.message") return null;
  if (options.myUserId && evt.sender === options.myUserId && options.ignoreSelf !== false) return null;
  const content = evt.content || {};
  const bodyText = String(content.body || "");
  const mentions = content["m.mentions"]?.user_ids || [];
  const mentionsMe = Boolean(options.myUserId && (mentions.includes(options.myUserId) || bodyText.includes(options.myUserId)));
  const isDm = Boolean(options.dmRooms?.includes?.(roomId));
  return normalizeEnvelope({
    messageId: evt.event_id || "",
    source: { kind: "chat", provider: inferBridgedProvider(roomId, evt.sender || "") },
    accountId: options.accountId || "default",
    conversation: { id: String(roomId || "default"), type: isDm ? "dm" : "group", name: options.roomNames?.[roomId] || String(roomId || "") },
    sender: { id: String(evt.sender || ""), handle: String(evt.sender || ""), displayName: "" },
    bodyText,
    date: evt.origin_server_ts ? new Date(Number(evt.origin_server_ts)).toISOString() : "",
    signals: { isDirectMessage: isDm, mentionsMe, isReplyToMe: Boolean(content["m.relates_to"]?.["m.in_reply_to"]) }
  }, { maxBodyLength: options.maxBodyLength });
}

export function createMatrixConnector(options = {}) {
  const {
    homeserverUrl,
    accessToken = "",
    hsToken = "",
    allowUnsigned = false,
    cursorStore = null,
    tenant,
    accountId = "default",
    myUserId = "",
    fetch: fetchImpl = globalThis.fetch
  } = options;
  const scope = { tenant, provider: "matrix", accountId };

  return {
    id: "matrix",
    kind: "chat",
    async syncOnce() {
      if (!homeserverUrl) throw new Error("createMatrixConnector: homeserverUrl is required");
      const saved = cursorStore ? await cursorStore.getCursor(scope) : null;
      const sinceParam = saved?.nextBatch ? `&since=${encodeURIComponent(saved.nextBatch)}` : "";
      const res = await fetchImpl(`${homeserverUrl.replace(/\/+$/, "")}/_matrix/client/v3/sync?timeout=0${sinceParam}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`Matrix sync failed (${res.status}): ${data?.error || "error"}`);
      const envelopes = [];
      for (const [roomId, room] of Object.entries(data.rooms?.join || {})) {
        for (const evt of room.timeline?.events || []) {
          const env = normalizeMatrixEvent(evt, roomId, { accountId, myUserId });
          if (env) envelopes.push(env);
        }
      }
      if (cursorStore && data.next_batch) await cursorStore.setCursor(scope, { nextBatch: data.next_batch });
      return { envelopes, nextBatch: data.next_batch || null };
    },
    async handleAppserviceTransaction(request) {
      if (!hsToken && !allowUnsigned) {
        return { response: new Response("Unauthorized", { status: 401 }), envelopes: [] };
      }
      const url = new URL(request.url);
      const provided = url.searchParams.get("access_token") || (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      if (hsToken && !timingSafeEqualStr(provided, hsToken)) {
        return { response: new Response("Unauthorized", { status: 401 }), envelopes: [] };
      }
      const body = await request.json().catch(() => ({}));
      const envelopes = (body.events || []).map((evt) => normalizeMatrixEvent(evt, evt.room_id, { accountId, myUserId })).filter(Boolean);
      return { response: new Response(JSON.stringify({}), { status: 200, headers: { "Content-Type": "application/json" } }), envelopes };
    }
  };
}
