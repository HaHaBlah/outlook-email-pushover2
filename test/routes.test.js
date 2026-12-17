import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/app.js";
import { createMemoryStore } from "../src/core/store.js";
import { createNodeHandler } from "../src/server.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ status: 1, ok: true, result: [{ message: { chat: { id: 777, type: "private", title: "My Chat" } } }] }));
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("settings routes handle HTML, JSON with ingestToken, partial POST, export, reset, and token rotation", async () => {
  const store = createMemoryStore();
  const env = { ADMIN_TOKEN: "adm", INGEST_TOKEN: "ing", SETTINGS_STORE: store };

  const htmlRes = await handleRequest(new Request("https://ex.com/settings?token=adm"), env);
  assert.equal(htmlRes.status, 200);
  assert.ok(htmlRes.headers.get("Content-Type").includes("text/html"));

  const postRes = await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: { Authorization: "Bearer adm", "Content-Type": "application/json" },
    body: JSON.stringify({ aiProvider: "openai", notificationTargets: [{ id: "t1", type: "ntfy", topic: "abc" }] })
  }), env);
  assert.equal(postRes.status, 200);

  const jsonRes = await handleRequest(new Request("https://ex.com/settings?token=adm", { headers: { Accept: "application/json" } }), env);
  const data = await jsonRes.json();
  assert.equal(data.aiProvider, "openai");
  assert.equal(data._meta.ingestToken, "ing");

  const rotateRes = await handleRequest(new Request("https://ex.com/settings/rotate-token?token=adm", {
    method: "POST",
    body: JSON.stringify({ key: "INGEST_TOKEN" })
  }), env);
  const rotated = await rotateRes.json();
  assert.equal(rotated.success, true);
  assert.ok(rotated.token);

  const exportRes = await handleRequest(new Request("https://ex.com/settings/export?token=adm"), env);
  assert.equal(exportRes.status, 200);
});

test("catalog and test routes support unsaved targets and telegram chat detection", async () => {
  const env = { ADMIN_TOKEN: "adm", SETTINGS_STORE: createMemoryStore() };

  const provRes = await handleRequest(new Request("https://ex.com/providers"), env);
  assert.ok((await provRes.json()).providers.length >= 4);

  const notRes = await handleRequest(new Request("https://ex.com/notifiers"), env);
  assert.ok((await notRes.json()).notifiers.length >= 9);

  const inlineNotify = await handleRequest(new Request("https://ex.com/test/notify?token=adm", {
    method: "POST",
    body: JSON.stringify({ type: "ntfy", topic: "preview-topic" })
  }), env);
  assert.equal(inlineNotify.status, 200);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/preview-topic")));

  const tgRes = await handleRequest(new Request("https://ex.com/test/telegram/chats?token=adm", {
    method: "POST",
    body: JSON.stringify({ botToken: "bot123" })
  }), env);
  const tgJson = await tgRes.json();
  assert.equal(tgJson.chats[0].chatId, "777");
});

test("/inbound/email accepts JSON and raw MIME with token via query or header", async () => {
  const store = createMemoryStore({
    settings: { notificationTargets: [{ id: "1", type: "ntfy", topic: "alerts" }] }
  });
  const env = {
    INGEST_TOKEN: "secret-ingest",
    SETTINGS_STORE: store,
    AI: { run: async () => ({ response: { is_urgent: true, account_type: "WORK", reason: "Urgent", summary: "Reply needed" } }) }
  };

  const unauth = await handleRequest(new Request("https://ex.com/inbound/email", { method: "POST", body: "{}" }), env);
  assert.equal(unauth.status, 401);

  const jsonInbound = await handleRequest(new Request("https://ex.com/inbound/email?token=secret-ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: { from: "boss@ex.com", subject: "Urgent", body: "Please respond" } })
  }), env);
  assert.equal(jsonInbound.status, 200);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/alerts")));

  const mimeInbound = await handleRequest(new Request("https://ex.com/inbound/email", {
    method: "POST",
    headers: { "X-Ingest-Token": "secret-ingest" },
    body: "From: a@b.com\r\nSubject: MIME Test\r\n\r\nBody"
  }), env);
  assert.equal(mimeInbound.status, 200);
});

test("createNodeHandler adapts Node req/res without Cloudflare bindings", async () => {
  const handler = createNodeHandler({ ADMIN_TOKEN: "node-adm" });
  const req = {
    method: "GET",
    url: "/providers",
    headers: { host: "localhost:8787" },
    [Symbol.asyncIterator]: async function* () {}
  };
  let status = 0;
  let body = "";
  const res = {
    setHeader: () => {},
    end: (buf) => { body = Buffer.from(buf).toString("utf8"); },
    set statusCode(val) { status = val; }
  };
  await handler(req, res);
  assert.equal(status, 200);
  assert.ok(JSON.parse(body).providers.length > 0);
});
