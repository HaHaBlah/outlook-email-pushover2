import { emailToEnvelope } from "../../core/envelope.js";
import { stripHtml } from "../../core/parse-email.js";

function formatAddressList(list) {
  if (!Array.isArray(list)) return "";
  return list.map((entry) => entry?.name && entry?.email ? `${entry.name} <${entry.email}>` : (entry?.email || entry?.name || "")).filter(Boolean).join(", ");
}

export function normalizeJmapEmail(email, options = {}) {
  if (!email || typeof email !== "object") return null;
  const textId = email.textBody?.[0]?.partId;
  const htmlId = email.htmlBody?.[0]?.partId;
  const textVal = (textId && email.bodyValues?.[textId]?.value) || "";
  const htmlVal = (htmlId && email.bodyValues?.[htmlId]?.value) || "";
  const body = textVal || (htmlVal ? stripHtml(htmlVal) : (email.preview || ""));
  return emailToEnvelope({
    messageId: (Array.isArray(email.messageId) ? email.messageId[0] : email.messageId) || email.id || "",
    threadId: email.threadId || "",
    from: formatAddressList(email.from),
    to: formatAddressList(email.to),
    subject: email.subject || "(No Subject)",
    body,
    bodyHtml: htmlVal,
    date: email.receivedAt || email.sentAt || ""
  }, { provider: "jmap", accountId: options.accountId || "default", maxBodyLength: options.maxBodyLength });
}

export function createJmapConnector(options = {}) {
  const {
    origin,
    token,
    cursorStore = null,
    tenant,
    accountId = "default",
    fetch: fetchImpl = globalThis.fetch
  } = options;
  if (!origin) throw new Error("createJmapConnector: origin is required");
  if (!token) throw new Error("createJmapConnector: token is required");

  const scope = { tenant, provider: "jmap", accountId };
  let sessionCache = null;

  const getSession = async () => {
    if (sessionCache) return sessionCache;
    const res = await fetchImpl(`${origin.replace(/\/+$/, "")}/.well-known/jmap`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const data = await res.json();
    if (!res.ok || !data?.apiUrl) throw new Error(`JMAP session discovery failed (${res.status})`);
    sessionCache = data;
    return data;
  };

  return {
    id: "jmap",
    kind: "email",
    async discover() { return getSession(); },
    async syncChanges() {
      const session = await getSession();
      const mailAccountId = session.primaryAccounts?.["urn:ietf:params:jmap:mail"] || Object.keys(session.accounts || {})[0];
      const saved = cursorStore ? await cursorStore.getCursor(scope) : null;
      const sinceState = saved?.state || null;
      const methodCalls = sinceState
        ? [
          ["Email/changes", { accountId: mailAccountId, sinceState }, "c1"],
          ["Email/get", { accountId: mailAccountId, "#ids": { resultOf: "c1", name: "Email/changes", path: "/created" }, fetchTextBodyValues: true, fetchHTMLBodyValues: true }, "g1"]
        ]
        : [
          ["Email/query", { accountId: mailAccountId, sort: [{ property: "receivedAt", isAscending: false }], limit: 20 }, "q1"],
          ["Email/get", { accountId: mailAccountId, "#ids": { resultOf: "q1", name: "Email/query", path: "/ids" }, fetchTextBodyValues: true, fetchHTMLBodyValues: true }, "g1"]
        ];
      const res = await fetchImpl(session.apiUrl, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ using: ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"], methodCalls })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(`JMAP request failed (${res.status})`);
      const responses = data.methodResponses || [];
      const changesResp = responses.find((r) => r[0] === "Email/changes")?.[1];
      const getResp = responses.find((r) => r[0] === "Email/get")?.[1];
      const nextState = changesResp?.newState || getResp?.state || sinceState;
      const envelopes = (getResp?.list || []).map((email) => normalizeJmapEmail(email, { accountId })).filter(Boolean);
      if (cursorStore && nextState) await cursorStore.setCursor(scope, { state: nextState });
      return { envelopes, state: nextState };
    },
    async handlePush(request) {
      const body = await request.json().catch(() => null);
      if (body?.["@type"] !== "StateChange") return { changed: false, state: null };
      const mailState = Object.values(body.changed || {})[0]?.["Email"] || null;
      return { changed: Boolean(mailState), state: mailState };
    }
  };
}
