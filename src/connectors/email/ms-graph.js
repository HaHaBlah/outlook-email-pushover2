import { emailToEnvelope } from "../../core/envelope.js";
import { stripHtml } from "../../core/parse-email.js";
import { timingSafeEqualStr } from "../crypto-utils.js";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

export function normalizeGraphMessage(msg, options = {}) {
  if (!msg || typeof msg !== "object") return null;
  const fromAddr = msg.from?.emailAddress || msg.sender?.emailAddress || {};
  const from = fromAddr.name && fromAddr.address ? `${fromAddr.name} <${fromAddr.address}>` : (fromAddr.address || fromAddr.name || "");
  const toList = Array.isArray(msg.toRecipients)
    ? msg.toRecipients.map((r) => r?.emailAddress?.address).filter(Boolean).join(", ")
    : "";
  const rawBody = msg.body?.content || msg.bodyPreview || "";
  const isHtml = String(msg.body?.contentType || "").toLowerCase() === "html";
  return emailToEnvelope({
    messageId: msg.internetMessageId || msg.id || "",
    threadId: msg.conversationId || "",
    from,
    to: toList,
    subject: msg.subject || "(No Subject)",
    body: isHtml ? stripHtml(rawBody) : rawBody,
    bodyHtml: isHtml ? rawBody : "",
    date: msg.receivedDateTime || msg.sentDateTime || ""
  }, { provider: "ms_graph", accountId: options.accountId || "default", maxBodyLength: options.maxBodyLength });
}

export function createMsGraphConnector(options = {}) {
  const {
    tokenManager,
    cursorStore = null,
    tenant,
    accountId = "default",
    clientState = "",
    allowUnsigned = false,
    fetch: fetchImpl = globalThis.fetch,
    baseUrl = GRAPH_BASE
  } = options;
  if (!tokenManager) throw new Error("createMsGraphConnector: tokenManager is required");

  const scope = { tenant, provider: "ms_graph", accountId };
  const authHeaders = async () => ({
    Authorization: `Bearer ${await tokenManager.getAccessToken()}`,
    "Content-Type": "application/json"
  });

  return {
    id: "ms_graph",
    kind: "email",
    async syncDelta() {
      const saved = cursorStore ? await cursorStore.getCursor(scope) : null;
      let nextUrl = saved?.deltaLink || `${baseUrl}/me/mailFolders/inbox/messages/delta?$select=id,internetMessageId,conversationId,from,toRecipients,subject,body,bodyPreview,receivedDateTime`;
      const envelopes = [];
      let deltaLink = saved?.deltaLink || null;
      while (nextUrl) {
        const res = await fetchImpl(nextUrl, { headers: await authHeaders() });
        const data = await res.json();
        if (!res.ok) throw new Error(`MS Graph delta failed (${res.status}): ${data?.error?.message || "error"}`);
        for (const msg of data.value || []) {
          const env = normalizeGraphMessage(msg, { accountId });
          if (env) envelopes.push(env);
        }
        if (data["@odata.deltaLink"]) {
          deltaLink = data["@odata.deltaLink"];
          nextUrl = null;
        } else {
          nextUrl = data["@odata.nextLink"] || null;
        }
      }
      if (cursorStore && deltaLink) await cursorStore.setCursor(scope, { deltaLink });
      return { envelopes, deltaLink };
    },
    async ensureSubscription({ notificationUrl, expirationMinutes = 4200 }) {
      const expirationDateTime = new Date(Date.now() + expirationMinutes * 60 * 1000).toISOString();
      const res = await fetchImpl(`${baseUrl}/subscriptions`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({
          changeType: "created",
          notificationUrl,
          resource: "me/mailFolders('Inbox')/messages",
          expirationDateTime,
          clientState
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`MS Graph subscription failed (${res.status}): ${data?.error?.message || "error"}`);
      return data;
    },
    async renewSubscription(subscriptionId, expirationMinutes = 4200) {
      const expirationDateTime = new Date(Date.now() + expirationMinutes * 60 * 1000).toISOString();
      const res = await fetchImpl(`${baseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`, {
        method: "PATCH",
        headers: await authHeaders(),
        body: JSON.stringify({ expirationDateTime })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`MS Graph renew failed (${res.status}): ${data?.error?.message || "error"}`);
      return data;
    },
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
      if (clientState) {
        const valid = items.every((item) => timingSafeEqualStr(item?.clientState, clientState));
        if (!valid) return { response: new Response("Unauthorized", { status: 401 }), notifications: [] };
      }
      return { response: new Response(JSON.stringify({ accepted: items.length }), { status: 202, headers: { "Content-Type": "application/json" } }), notifications: items };
    }
  };
}
