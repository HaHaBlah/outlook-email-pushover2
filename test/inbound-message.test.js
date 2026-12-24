import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/app.js";
import { createMemoryStore } from "../src/core/store.js";
import { normalizeInboundMessagePayload } from "../src/core/inbound-message.js";
import { createDurableObjectBufferClass } from "../src/runtimes/cloudflare-do-buffer.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ ok: true, status: 1 }));
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("normalizeInboundMessagePayload handles canonical and shorthand payloads", () => {
  const shortcut = normalizeInboundMessagePayload({
    app: "WhatsApp",
    sender: "Mom",
    text: "Call me now",
    messageId: "wa-1"
  });
  assert.equal(shortcut.source.kind, "notification");
  assert.equal(shortcut.source.provider, "WhatsApp");
  assert.equal(shortcut.bodyText, "Call me now");

  const chat = normalizeInboundMessagePayload({
    channel: "ops-alerts",
    sender: "@oncall",
    message: "Deploy failed"
  });
  assert.equal(chat.source.kind, "chat");
  assert.equal(chat.conversation.type, "channel");

  assert.throws(() => normalizeInboundMessagePayload({}), /non-empty/);
  assert.throws(() => normalizeInboundMessagePayload("bad"), /JSON object/);
});

test("POST /inbound/message enforces auth, size limit, validation, and DedupeStore", async () => {
  const store = createMemoryStore({
    settings: { notificationTargets: [{ id: "t1", type: "ntfy", topic: "msgs" }] }
  });
  let aiCalls = 0;
  const env = {
    INGEST_TOKEN: "ing-tok",
    MAX_INBOUND_BYTES: "256",
    SETTINGS_STORE: store,
    AI: {
      run: async () => {
        aiCalls++;
        return { response: '{"is_urgent":true,"account_type":"WORK","priority":2,"category_id":"work_blocker","confidence":0.9,"reason":"Urgent","summary":"Check now"}' };
      }
    }
  };

  const unauth = await handleRequest(new Request("https://ex.com/inbound/message", { method: "POST", body: "{}" }), env);
  assert.equal(unauth.status, 401);

  const methodErr = await handleRequest(new Request("https://ex.com/inbound/message", { method: "GET", headers: { "X-Ingest-Token": "ing-tok" } }), env);
  assert.equal(methodErr.status, 405);

  const tooBig = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing-tok", "Content-Type": "application/json" },
    body: JSON.stringify({ text: "x".repeat(400) })
  }), env);
  assert.equal(tooBig.status, 413);

  const badJson = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing-tok" },
    body: "{not-json"
  }), env);
  assert.equal(badJson.status, 400);

  const payload = { source: { kind: "event", provider: "n8n" }, messageId: "evt-1", subject: "Alert", bodyText: "Disk 98%" };
  const first = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing-tok", "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }), env);
  assert.equal(first.status, 200);
  const firstJson = await first.json();
  assert.equal(firstJson.triage.is_urgent, true);
  assert.equal(aiCalls, 1);

  const replay = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing-tok", "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  }), env);
  const replayJson = await replay.json();
  assert.equal(replayJson.triage._meta.deduplicated, true);
  assert.equal(aiCalls, 1);
});

test("POST /inbound/email deduplicates when Message-ID is present", async () => {
  const store = createMemoryStore({
    settings: { notificationTargets: [{ id: "t1", type: "ntfy", topic: "emails" }] }
  });
  let aiCalls = 0;
  const env = {
    INGEST_TOKEN: "ing-tok",
    SETTINGS_STORE: store,
    AI: {
      run: async () => {
        aiCalls++;
        return { response: { is_urgent: true, account_type: "WORK", reason: "Urgent", summary: "Do it" } };
      }
    }
  };
  const raw = "From: a@ex.com\r\nSubject: Ping\r\nMessage-ID: <dup-1@ex.com>\r\n\r\nHello";
  await handleRequest(new Request("https://ex.com/inbound/email", { method: "POST", headers: { "X-Ingest-Token": "ing-tok" }, body: raw }), env);
  const second = await handleRequest(new Request("https://ex.com/inbound/email", { method: "POST", headers: { "X-Ingest-Token": "ing-tok" }, body: raw }), env);
  const secondJson = await second.json();
  assert.equal(secondJson.triage._meta.deduplicated, true);
  assert.equal(aiCalls, 1);
});

test("POST /test/message runs dryRun and full mode under ADMIN_TOKEN", async () => {
  const store = createMemoryStore({
    settings: { notificationTargets: [{ id: "t1", type: "ntfy", topic: "diag" }] }
  });
  const env = {
    ADMIN_TOKEN: "adm-tok",
    SETTINGS_STORE: store,
    AI: { run: async () => ({ response: '{"is_urgent":true,"account_type":"WORK","priority":2,"category_id":"work_blocker","confidence":0.85,"reason":"Outage","summary":"DB down"}' }) }
  };

  const unauth = await handleRequest(new Request("https://ex.com/test/message", { method: "POST", body: "{}" }), env);
  assert.equal(unauth.status, 401);

  const dryRes = await handleRequest(new Request("https://ex.com/test/message?token=adm-tok", {
    method: "POST",
    body: JSON.stringify({ dryRun: true, source: { kind: "chat", provider: "telegram" }, sender: "@alice", bodyText: "db down" })
  }), env);
  assert.equal(dryRes.status, 200);
  assert.equal(fetchCalls.length, 0);

  const fullRes = await handleRequest(new Request("https://ex.com/test/message?token=adm-tok", {
    method: "POST",
    body: JSON.stringify({ dryRun: false, source: { kind: "chat", provider: "telegram" }, sender: "@alice", bodyText: "db down" })
  }), env);
  assert.equal(fullRes.status, 200);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/diag")));
});

test("ConversationBufferDO coalesces bursts via alarm() and routes through POST /inbound/message", async () => {
  let alarmAt = null;
  let clock = 1000;
  const doMemory = new Map();
  const triagedBatches = [];
  const DOClass = createDurableObjectBufferClass({
    bufferConfig: { debounceMs: 5000, maxWaitMs: 20000 },
    now: () => clock,
    triageFn: async (batch) => {
      triagedBatches.push(batch);
      return { is_urgent: true, account_type: "WORK", priority: 2, category_id: "work_blocker", confidence: 0.9, reason: "Outage", summary: "DB down", _meta: { dispatched: false } };
    }
  });
  const state = {
    storage: {
      get: async (k) => doMemory.get(k),
      put: async (k, v) => doMemory.set(k, structuredClone(v)),
      delete: async (k) => doMemory.delete(k),
      setAlarm: async (ts) => { alarmAt = ts; },
      deleteAlarm: async () => { alarmAt = null; }
    }
  };
  const instance = new DOClass(state, { SETTINGS_STORE: createMemoryStore() });
  const env = {
    INGEST_TOKEN: "ing",
    SETTINGS_STORE: createMemoryStore(),
    CONVERSATION_BUFFER_DO: {
      idFromName: (name) => name,
      get: () => instance
    }
  };

  const r1 = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing", "Content-Type": "application/json" },
    body: JSON.stringify({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "g1", type: "dm" }, sender: "@bob", text: "hey" })
  }), env);
  assert.equal((await r1.json()).action, "buffered");
  assert.equal(alarmAt, 6000);

  clock += 2000;
  await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing", "Content-Type": "application/json" },
    body: JSON.stringify({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "g1", type: "dm" }, sender: "@bob", text: "prod db down" })
  }), env);
  assert.equal(alarmAt, 8000);

  clock = alarmAt;
  await instance.alarm();
  assert.equal(triagedBatches.length, 1);
  assert.equal(triagedBatches[0].messages.length, 2);
});

test("ConversationBufferDO preserves concurrent ingests and avoids double failure alerts", async () => {
  let clock = 1000;
  let releaseTriage;
  const gate = new Promise((resolve) => { releaseTriage = resolve; });
  const doMemory = new Map();
  let alertCount = 0;

  const okDOClass = createDurableObjectBufferClass({
    bufferConfig: { debounceMs: 5000, maxWaitMs: 20000 },
    now: () => clock,
    triageFn: async () => {
      await gate;
      return { is_urgent: true, account_type: "WORK", priority: 2, category_id: null, confidence: 1, reason: "ok", summary: "ok", _meta: { dispatched: false } };
    }
  });
  const okState = { storage: { get: async (k) => doMemory.get(k), put: async (k, v) => doMemory.set(k, structuredClone(v)), delete: async (k) => doMemory.delete(k), setAlarm: async () => {}, deleteAlarm: async () => {} } };
  const okInstance = new okDOClass(okState, { SETTINGS_STORE: createMemoryStore() });
  const envOk = { INGEST_TOKEN: "ing", SETTINGS_STORE: createMemoryStore(), CONVERSATION_BUFFER_DO: { idFromName: (n) => n, get: () => okInstance } };

  await handleRequest(new Request("https://ex.com/inbound/message", { method: "POST", headers: { "X-Ingest-Token": "ing" }, body: JSON.stringify({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "g2", type: "dm" }, sender: "@bob", text: "m1" }) }), envOk);
  const flushing = okInstance.alarm();
  await Promise.resolve();
  await handleRequest(new Request("https://ex.com/inbound/message", { method: "POST", headers: { "X-Ingest-Token": "ing" }, body: JSON.stringify({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "g2", type: "dm" }, sender: "@bob", text: "m2" }) }), envOk);
  releaseTriage();
  await flushing;
  const after = doMemory.get("conv");
  assert.equal(after.pending.length, 1);
  assert.equal(after.pending[0].bodyText, "m2");

  const failMemory = new Map();
  const failDOClass = createDurableObjectBufferClass({
    bufferConfig: { debounceMs: 5000, maxWaitMs: 20000 },
    now: () => clock,
    dispatchNotifications: async () => { alertCount++; return { total: 1, sent: 1, failed: 0, skipped: 0, results: [] }; },
    triageFn: async () => { throw new Error("boom-root"); }
  });
  const failState = { storage: { get: async (k) => failMemory.get(k), put: async (k, v) => failMemory.set(k, structuredClone(v)), delete: async (k) => failMemory.delete(k), setAlarm: async () => {}, deleteAlarm: async () => {} } };
  const failInstance = new failDOClass(failState, { SETTINGS_STORE: createMemoryStore({ settings: { rules: { alwaysUrgentSenders: ["@vip"] }, notificationTargets: [{ id: "t1", type: "ntfy", topic: "err" }] } }) });
  const envFail = { INGEST_TOKEN: "ing", SETTINGS_STORE: createMemoryStore({ settings: { rules: { alwaysUrgentSenders: ["@vip"] }, notificationTargets: [{ id: "t1", type: "ntfy", topic: "err" }] } }), CONVERSATION_BUFFER_DO: { idFromName: (n) => n, get: () => failInstance } };

  const failRes = await handleRequest(new Request("https://ex.com/inbound/message", { method: "POST", headers: { "X-Ingest-Token": "ing" }, body: JSON.stringify({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "g3", type: "dm" }, sender: { handle: "@vip" }, text: "urgent" }) }), envFail);
  assert.equal(failRes.status, 500);
  const failJson = await failRes.json();
  assert.equal(failJson.details, "boom-root");
  assert.equal(alertCount, 1);
});

test("POST /inbound/message uses tenant-scoped settings from payload.envelope.tenant", async () => {
  const store = createMemoryStore({
    "orgA:user1:settings": {
      rules: { neverUrgentSenders: ["@muted"] },
      notificationTargets: [{ id: "t-orgA", type: "ntfy", topic: "orgA-topic" }]
    },
    settings: {
      notificationTargets: [{ id: "t-def", type: "ntfy", topic: "default-topic" }]
    }
  });
  let aiCalls = 0;
  const env = { INGEST_TOKEN: "ing", SETTINGS_STORE: store, AI: { run: async () => { aiCalls++; return { response: '{"is_urgent":true,"account_type":"WORK","reason":"r","summary":"s"}' }; } } };
  const res = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { "X-Ingest-Token": "ing", "Content-Type": "application/json" },
    body: JSON.stringify({ envelope: { tenant: { orgId: "orgA", userId: "user1" }, source: { kind: "event", provider: "ops" }, sender: { handle: "@muted" }, bodyText: "hi" } })
  }), env);
  assert.equal(res.status, 200);
  const json = await res.json();
  assert.equal(json.triage.is_urgent, false);
  assert.equal(json.triage._meta.matchedRule.rule, "neverUrgentSenders");
  assert.equal(aiCalls, 0);
});
