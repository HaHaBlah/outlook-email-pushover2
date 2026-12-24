import { parseEmail } from "../../core/parse-email.js";
import { emailToEnvelope } from "../../core/envelope.js";
import { createConnectorHealth } from "../base.js";

function escapeImapQuoted(value) {
  return String(value || "")
    .replace(/[\r\n]+/g, "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, "\\\"");
}

function encodeXoauth2(user, accessToken) {
  const safeUser = String(user || "").replace(/[\r\n]+/g, "");
  const safeToken = String(accessToken || "").replace(/[\r\n]+/g, "");
  return btoa(`user=${safeUser}\x01auth=Bearer ${safeToken}\x01\x01`);
}

export function extractImapLiteral(rawFetchResponse) {
  const bytes = rawFetchResponse instanceof Uint8Array
    ? rawFetchResponse
    : new TextEncoder().encode(String(rawFetchResponse || ""));
  const headerText = new TextDecoder("utf-8").decode(bytes);
  const match = headerText.match(/\{(\d+)\}\r?\n/);
  if (!match) return headerText;
  const prefixBytes = new TextEncoder().encode(headerText.slice(0, match.index + match[0].length)).byteLength;
  const size = Number(match[1]);
  if (!Number.isFinite(size) || size <= 0) return new TextDecoder("utf-8").decode(bytes.subarray(prefixBytes));
  return new TextDecoder("utf-8").decode(bytes.subarray(prefixBytes, prefixBytes + size));
}

function parseUidList(responseText) {
  const match = String(responseText || "").match(/\* SEARCH([ \d]*)/i);
  if (!match || !match[1].trim()) return [];
  return match[1].trim().split(/\s+/).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);
}

function parseUidValidity(responseText) {
  const match = String(responseText || "").match(/UIDVALIDITY\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}

export function createImapConnector(options = {}) {
  const {
    host,
    port = 993,
    tls = true,
    user,
    password = "",
    accessToken = "",
    vault = null,
    vaultScope = null,
    tokenManager = null,
    mailbox = "INBOX",
    transportFactory,
    cursorStore = null,
    tenant,
    accountId = "default",
    maxBodyLength = 2000
  } = options;
  if (!host) throw new Error("createImapConnector: host is required");
  if (!user) throw new Error("createImapConnector: user is required");
  if (typeof transportFactory !== "function") throw new Error("createImapConnector: transportFactory is required");

  const scope = { tenant, provider: "imap", accountId };
  const health = createConnectorHealth();
  let transport = null;
  let tagSeq = 0;

  const sendCmd = async (command) => {
    const tag = `A${++tagSeq}`;
    return transport.sendCommand(tag, command);
  };

  return {
    id: "imap",
    kind: "email",
    readOnly: true,
    health,
    async connect() {
      transport = await transportFactory({ host, port, tls });
      let effectiveAccessToken = accessToken;
      let effectivePassword = password;
      if (tokenManager) {
        effectiveAccessToken = await tokenManager.getAccessToken();
      } else if (vault && vaultScope && !effectiveAccessToken && !effectivePassword) {
        const stored = await vault.getSecret(vaultScope);
        effectiveAccessToken = stored?.accessToken || "";
        effectivePassword = stored?.password || "";
      }
      if (effectiveAccessToken) {
        await sendCmd(`AUTHENTICATE XOAUTH2 ${encodeXoauth2(user, effectiveAccessToken)}`);
      } else {
        await sendCmd(`LOGIN "${escapeImapQuoted(user)}" "${escapeImapQuoted(effectivePassword)}"`);
      }
      const examineRes = await sendCmd(`EXAMINE "${escapeImapQuoted(mailbox)}"`);
      health.setConnected(true);
      return { uidValidity: parseUidValidity(examineRes) };
    },
    async syncNew() {
      if (!transport) await this.connect();
      const examineRes = await sendCmd(`EXAMINE "${escapeImapQuoted(mailbox)}"`);
      const uidValidity = parseUidValidity(examineRes);
      const saved = cursorStore ? await cursorStore.getCursor(scope) : null;
      const lastUid = saved && (!uidValidity || saved.uidValidity === uidValidity) ? Number(saved.lastUid || 0) : 0;
      const searchRes = await sendCmd(`UID SEARCH UID ${lastUid + 1}:*`);
      const uids = parseUidList(searchRes).filter((u) => u > lastUid);
      const envelopes = [];
      let newestUid = lastUid;
      for (const uid of uids) {
        const rawResponse = await sendCmd(`UID FETCH ${uid} (BODY.PEEK[])`);
        const rawMime = extractImapLiteral(rawResponse);
        const parsed = await parseEmail(rawMime, { maxBodyLength });
        envelopes.push(emailToEnvelope({ ...parsed, messageId: parsed.messageId || `imap:${uidValidity || 0}:${uid}` }, { provider: "imap", accountId, maxBodyLength }));
        if (uid > newestUid) newestUid = uid;
      }
      if (cursorStore && (uids.length > 0 || !saved)) {
        await cursorStore.setCursor(scope, { uidValidity, lastUid: newestUid });
      }
      health.recordEvent();
      return { envelopes, cursor: { uidValidity, lastUid: newestUid } };
    },
    async idleOnce(timeoutMs = 29 * 60 * 1000) {
      if (!transport) await this.connect();
      return transport.idle ? transport.idle(timeoutMs) : false;
    },
    async disconnect() {
      if (transport) {
        try { await sendCmd("LOGOUT"); } catch { void 0; }
        if (typeof transport.close === "function") await transport.close();
        transport = null;
      }
      health.setConnected(false);
    }
  };
}
