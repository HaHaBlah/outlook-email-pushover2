import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemorySyncCursorStore } from "../src/core/sync-stores.js";
import { createMsGraphConnector } from "../src/connectors/email/ms-graph.js";
import { createGmailConnector } from "../src/connectors/email/gmail.js";
import { createJmapConnector } from "../src/connectors/email/jmap.js";
import { createImapConnector, extractImapLiteral } from "../src/connectors/email/imap.js";
import { createMemorySecretVault } from "../src/core/secret-vault.js";
import { createMemoryDedupeStore } from "../src/core/sync-stores.js";
import { createConnectorRunner } from "../src/connectors/base.js";
import { createNodeImapTransport } from "../src/runtimes/node-imap-transport.js";

const mockTokenManager = { getAccessToken: async () => "access-tok" };

test("MS Graph connector syncs delta cursor, renews subscription, and validates webhook", async () => {
  const cursorStore = createMemorySyncCursorStore();
  const graph = createMsGraphConnector({
    tokenManager: mockTokenManager,
    cursorStore,
    clientState: "cs-123",
    fetch: async (url) => {
      if (url.includes("/delta")) {
        return new Response(JSON.stringify({
          value: [{ id: "m1", internetMessageId: "<g1@ex.com>", from: { emailAddress: { name: "Bob", address: "bob@ex.com" } }, subject: "Hi", body: { contentType: "html", content: "<p>Hello</p>" } }],
          "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?tok=d2"
        }));
      }
      return new Response(JSON.stringify({ id: "sub1" }));
    }
  });

  const res = await graph.syncDelta();
  assert.equal(res.envelopes.length, 1);
  assert.equal(res.envelopes[0].bodyText, "Hello");
  assert.equal(res.deltaLink, "https://graph.microsoft.com/v1.0/delta?tok=d2");
  assert.ok((await graph.renewSubscription("sub1")).id === "sub1");

  const handshake = await graph.handleWebhook(new Request("https://ex.com/hook?validationToken=vt-99"));
  assert.equal(await handshake.response.text(), "vt-99");
  const badState = await graph.handleWebhook(new Request("https://ex.com/hook", { method: "POST", body: JSON.stringify({ value: [{ clientState: "wrong" }] }) }));
  assert.equal(badState.response.status, 401);
});

test("Gmail connector bootstraps history cursor, syncs added messages, and parses Pub/Sub push", async () => {
  const cursorStore = createMemorySyncCursorStore();
  const bodyB64 = btoa("Urgent Gmail").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const gmail = createGmailConnector({
    tokenManager: mockTokenManager,
    cursorStore,
    fetch: async (url) => {
      if (url.includes("/profile")) return new Response(JSON.stringify({ historyId: "100" }));
      if (url.includes("/history")) return new Response(JSON.stringify({ historyId: "105", history: [{ messagesAdded: [{ message: { id: "gm1" } }] }] }));
      if (url.includes("/messages/gm1")) {
        return new Response(JSON.stringify({
          id: "gm1",
          payload: {
            mimeType: "text/plain",
            headers: [{ name: "From", value: "alice@ex.com" }, { name: "Subject", value: "Action" }, { name: "Message-ID", value: "<gm1@ex.com>" }],
            body: { data: bodyB64 }
          }
        }));
      }
      return new Response(JSON.stringify({ historyId: "106" }));
    }
  });

  const boot = await gmail.syncHistory();
  assert.equal(boot.historyId, "100");
  const synced = await gmail.syncHistory();
  assert.equal(synced.envelopes.length, 1);
  assert.equal(synced.envelopes[0].bodyText, "Urgent Gmail");
  assert.equal(synced.historyId, "105");

  const pubsubData = btoa(JSON.stringify({ emailAddress: "me@ex.com", historyId: 108 }));
  const pushed = await gmail.handleWebhook(new Request("https://ex.com/pubsub", { method: "POST", body: JSON.stringify({ message: { data: pubsubData } }) }));
  assert.equal(pushed.historyId, "108");
});

test("JMAP connector discovers session, syncs state cursor, and parses StateChange push", async () => {
  const cursorStore = createMemorySyncCursorStore();
  const jmap = createJmapConnector({
    origin: "https://jmap.example.com",
    token: "jt",
    cursorStore,
    fetch: async (url) => {
      if (url.includes(".well-known/jmap")) {
        return new Response(JSON.stringify({ apiUrl: "https://jmap.example.com/api", primaryAccounts: { "urn:ietf:params:jmap:mail": "acc1" } }));
      }
      return new Response(JSON.stringify({
        methodResponses: [
          ["Email/changes", { newState: "s2" }, "c1"],
          ["Email/get", { state: "s2", list: [{ id: "e1", messageId: ["<j1@ex.com>"], from: [{ email: "boss@ex.com" }], subject: "JMAP Ping", textBody: [{ partId: "1" }], bodyValues: { 1: { value: "Review PR" } } }] }, "g1"]
        ]
      }));
    }
  });
  const res = await jmap.syncChanges();
  assert.equal(res.envelopes.length, 1);
  assert.equal(res.envelopes[0].bodyText, "Review PR");
  assert.equal(res.state, "s2");
  const push = await jmap.handlePush(new Request("https://ex.com/push", { method: "POST", body: JSON.stringify({ "@type": "StateChange", changed: { acc1: { Email: "s3" } } }) }));
  assert.equal(push.state, "s3");
});

test("IMAP connector uses read-only EXAMINE, UID cursor, and XOAUTH2", async () => {
  const cursorStore = createMemorySyncCursorStore();
  const sent = [];
  const imap = createImapConnector({
    host: "imap.example.com",
    user: "me@example.com",
    accessToken: "oauth-tok",
    cursorStore,
    transportFactory: async () => ({
      async sendCommand(_tag, cmd) {
        sent.push(cmd);
        if (cmd.startsWith("EXAMINE")) return "* OK [UIDVALIDITY 77]\r\nA OK";
        if (cmd.startsWith("UID SEARCH")) return "* SEARCH 10 11\r\nA OK";
        if (cmd.startsWith("UID FETCH")) return "From: bob@ex.com\r\nSubject: IMAP Test\r\n\r\nHello IMAP";
        return "A OK";
      },
      async idle() { return true; },
      close() {}
    })
  });
  const out = await imap.syncNew();
  assert.equal(out.envelopes.length, 2);
  assert.equal(out.cursor.lastUid, 11);
  assert.ok(sent.some((c) => c.startsWith("AUTHENTICATE XOAUTH2")));
  assert.ok(sent.some((c) => c.startsWith("EXAMINE")));
  assert.equal(await imap.idleOnce(10), true);
  await imap.disconnect();
});

test("IMAP extracts BODY[] literals, sanitizes CRLF, reads SecretVault, and runner rolls back dedupe on failure", async () => {
  const mime = "From: sec@ex.com\r\nSubject: Café 🚨\r\n\r\nBody text 日本語";
  const mimeBytes = new TextEncoder().encode(mime).byteLength;
  const framed = `* 1 FETCH (BODY[] {${mimeBytes}}\r\n${mime})\r\nA OK`;
  assert.equal(extractImapLiteral(framed), mime);

  const listeners = {};
  const written = [];
  const fakeSocket = {
    on(evt, fn) { listeners[evt] = fn; },
    write(chunk) {
      written.push(chunk);
      if (chunk.includes("FETCH")) {
        const body = "From: a@ex.com\r\n\r\nFake A1 OK inside body 🚨";
        const len = new TextEncoder().encode(body).byteLength;
        const full = new TextEncoder().encode(`* 1 FETCH (BODY[] {${len}}\r\n${body})\r\nA1 OK FETCH completed\r\n`);
        listeners.data(full.subarray(0, 35));
        listeners.data(full.subarray(35));
      } else if (chunk.includes("IDLE\r\n")) {
        listeners.data(new TextEncoder().encode("+ idling\r\n"));
        setTimeout(() => listeners.data(new TextEncoder().encode("* 2 EXISTS\r\n")), 5);
      } else if (chunk.includes("DONE\r\n")) {
        listeners.data(new TextEncoder().encode("IDLE1 OK Terminated\r\n"));
      }
    },
    end() {},
    destroy() {}
  };
  const nodeTransport = await createNodeImapTransport({ socket: fakeSocket });
  const fetchOut = await nodeTransport.sendCommand("A1", "UID FETCH 1 (BODY.PEEK[])");
  assert.ok(fetchOut.includes("Fake A1 OK inside body 🚨"));
  assert.ok(fetchOut.includes("A1 OK FETCH completed"));
  assert.equal(await nodeTransport.idle(500), true);
  assert.ok(written.some((w) => w === "DONE\r\n"));

  const vault = createMemorySecretVault();
  const vaultScope = { provider: "imap", accountId: "v1", name: "login" };
  await vault.setSecret(vaultScope, { password: "pw\"line\r\nINJECT" });
  const cmds = [];
  const imap = createImapConnector({
    host: "imap.example.com",
    user: "me@ex.com\r\nX",
    mailbox: "INBOX\r\nNOOP",
    vault,
    vaultScope,
    transportFactory: async () => ({
      async sendCommand(_t, cmd) {
        cmds.push(cmd);
        if (cmd.startsWith("EXAMINE")) return "* OK [UIDVALIDITY 1]\r\nA OK";
        if (cmd.startsWith("UID SEARCH")) return "* SEARCH 5\r\nA OK";
        if (cmd.startsWith("UID FETCH")) return framed;
        return "A OK";
      },
      close() {}
    })
  });
  const res = await imap.syncNew();
  assert.equal(res.envelopes[0].bodyText, "Body text 日本語");
  assert.ok(cmds.every((c) => !c.includes("\r") && !c.includes("\n")));
  await imap.disconnect();

  const dedupeStore = createMemoryDedupeStore();
  let calls = 0;
  const runner = createConnectorRunner({
    source: { id: "s" },
    dedupeStore,
    triageFn: async () => {
      calls++;
      if (calls === 1) throw new Error("transient");
      return { ok: true };
    }
  });
  await assert.rejects(() => runner.processEnvelope({ source: { kind: "email", provider: "imap" }, messageId: "m-retry", bodyText: "hi" }), /transient/);
  const retry = await runner.processEnvelope({ source: { kind: "email", provider: "imap" }, messageId: "m-retry", bodyText: "hi" });
  assert.deepEqual(retry, { ok: true });
});
