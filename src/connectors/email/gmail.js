import { emailToEnvelope } from "../../core/envelope.js";
import { stripHtml } from "../../core/parse-email.js";
import { decodeBase64UrlUtf8 } from "../crypto-utils.js";

const GMAIL_BASE = "https://gmail.googleapis.com/gmail/v1";

function findHeader(headers, name) {
  const target = name.toLowerCase();
  const match = (headers || []).find((h) => String(h.name || "").toLowerCase() === target);
  return match ? String(match.value || "") : "";
}

function extractGmailBody(payload) {
  if (!payload) return { text: "", html: "" };
  if (payload.body?.data && (!payload.parts || payload.parts.length === 0)) {
    const decoded = decodeBase64UrlUtf8(payload.body.data);
    return String(payload.mimeType || "").includes("html") ? { text: "", html: decoded } : { text: decoded, html: "" };
  }
  let text = "";
  let html = "";
  for (const part of payload.parts || []) {
    const sub = extractGmailBody(part);
    if (!text && sub.text) text = sub.text;
    if (!html && sub.html) html = sub.html;
  }
  return { text, html };
}

export function normalizeGmailMessage(msg, options = {}) {
  if (!msg || typeof msg !== "object") return null;
  const headers = msg.payload?.headers || [];
  const { text, html } = extractGmailBody(msg.payload);
  const body = text || (html ? stripHtml(html) : (msg.snippet || ""));
  return emailToEnvelope({
    messageId: findHeader(headers, "Message-ID") || msg.id || "",
    threadId: msg.threadId || "",
    from: findHeader(headers, "From"),
    to: findHeader(headers, "To"),
    subject: findHeader(headers, "Subject") || "(No Subject)",
    body,
    bodyHtml: html,
    date: findHeader(headers, "Date") || (msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : "")
  }, { provider: "gmail", accountId: options.accountId || "default", maxBodyLength: options.maxBodyLength });
}

export function createGmailConnector(options = {}) {
  const {
    tokenManager,
    cursorStore = null,
    tenant,
    accountId = "default",
    fetch: fetchImpl = globalThis.fetch,
    baseUrl = GMAIL_BASE
  } = options;
  if (!tokenManager) throw new Error("createGmailConnector: tokenManager is required");

  const scope = { tenant, provider: "gmail", accountId };
  const authHeaders = async () => ({
    Authorization: `Bearer ${await tokenManager.getAccessToken()}`,
    "Content-Type": "application/json"
  });

  return {
    id: "gmail",
    kind: "email",
    async bootstrapCursor() {
      const res = await fetchImpl(`${baseUrl}/users/me/profile`, { headers: await authHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(`Gmail profile failed (${res.status}): ${data?.error?.message || "error"}`);
      const cursor = { historyId: String(data.historyId || "") };
      if (cursorStore && cursor.historyId) await cursorStore.setCursor(scope, cursor);
      return cursor;
    },
    async syncHistory(startHistoryId) {
      const saved = cursorStore ? await cursorStore.getCursor(scope) : null;
      const since = startHistoryId || saved?.historyId;
      if (!since) {
        const cursor = await this.bootstrapCursor();
        return { envelopes: [], historyId: cursor.historyId };
      }
      const res = await fetchImpl(`${baseUrl}/users/me/history?startHistoryId=${encodeURIComponent(since)}&historyTypes=messageAdded`, {
        headers: await authHeaders()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`Gmail history failed (${res.status}): ${data?.error?.message || "error"}`);
      const ids = new Set();
      for (const h of data.history || []) {
        for (const added of h.messagesAdded || []) {
          if (added.message?.id) ids.add(added.message.id);
        }
      }
      const envelopes = [];
      for (const id of ids) {
        const msgRes = await fetchImpl(`${baseUrl}/users/me/messages/${encodeURIComponent(id)}?format=full`, { headers: await authHeaders() });
        const msgData = await msgRes.json();
        if (msgRes.ok) {
          const env = normalizeGmailMessage(msgData, { accountId });
          if (env) envelopes.push(env);
        }
      }
      const nextHistoryId = String(data.historyId || since);
      if (cursorStore) await cursorStore.setCursor(scope, { historyId: nextHistoryId });
      return { envelopes, historyId: nextHistoryId };
    },
    async watch(topicName, labelIds = ["INBOX"]) {
      const res = await fetchImpl(`${baseUrl}/users/me/watch`, {
        method: "POST",
        headers: await authHeaders(),
        body: JSON.stringify({ topicName, labelIds })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`Gmail watch failed (${res.status}): ${data?.error?.message || "error"}`);
      return data;
    },
    async handleWebhook(request) {
      const body = await request.json().catch(() => null);
      const rawData = body?.message?.data;
      if (!rawData) return { historyId: null, emailAddress: null, valid: false };
      const decoded = JSON.parse(decodeBase64UrlUtf8(rawData));
      return {
        valid: true,
        emailAddress: decoded.emailAddress || null,
        historyId: decoded.historyId ? String(decoded.historyId) : null
      };
    }
  };
}
