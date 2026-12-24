import { test } from "node:test";
import assert from "node:assert/strict";
import { createUpstashStore } from "../src/core/stores/upstash.js";
import { createSqlStore } from "../src/core/stores/sql.js";
import { createPersistentConversationBuffer } from "../src/core/stores/persistent-buffer.js";
import { createMemoryStore, resolveStore } from "../src/core/store.js";
import { createNodeSqliteStore } from "../src/runtimes/sqlite-store.js";

test("createUpstashStore executes REST Redis commands with prefix and TTL", async () => {
  const backing = new Map();
  const commands = [];
  const mockFetch = async (url, init) => {
    assert.equal(url, "https://redis.example.com");
    assert.equal(init.headers.Authorization, "Bearer secret-tok");
    const cmd = JSON.parse(init.body);
    commands.push(cmd);
    const [op, key, val] = cmd;
    if (op === "GET") return new Response(JSON.stringify({ result: backing.get(key) ?? null }));
    if (op === "SET") { backing.set(key, val); return new Response(JSON.stringify({ result: "OK" })); }
    if (op === "DEL") { backing.delete(key); return new Response(JSON.stringify({ result: 1 })); }
    return new Response(JSON.stringify({ error: "unsupported" }), { status: 400 });
  };

  const store = createUpstashStore({ url: "https://redis.example.com/", token: "secret-tok", prefix: "app:", fetch: mockFetch });
  await store.putJson("settings", { sensitivity: "high" }, { expirationTtl: 120 });
  assert.deepEqual(commands[0].slice(0, 2), ["SET", "app:settings"]);
  assert.deepEqual(commands[0].slice(3), ["EX", "120"]);
  assert.deepEqual(await store.getJson("settings"), { sensitivity: "high" });
  await store.putText("tok", "abc");
  assert.equal(await store.getText("tok"), "abc");
  await store.delete("tok");
  assert.equal(await store.getText("tok"), null);
});

test("createSqlStore supports D1-like and Postgres query interfaces with TTL expiry", async () => {
  let clock = 1000;
  const rows = new Map();
  const d1 = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            async run() {
              if (sql.startsWith("INSERT")) rows.set(params[0], { value: params[1], expires_at: params[2] });
              else if (sql.startsWith("DELETE")) rows.delete(params[0]);
              return { success: true };
            },
            async first() {
              return rows.get(params[0]) || null;
            }
          };
        }
      };
    }
  };
  const d1Store = createSqlStore(d1, { tableName: "state_kv", now: () => clock });
  await d1Store.putJson("k1", { ok: true }, { expirationTtl: 10 });
  assert.deepEqual(await d1Store.getJson("k1"), { ok: true });
  clock += 11000;
  assert.equal(await d1Store.getJson("k1"), null);

  const pgCalls = [];
  const pgDb = {
    async query(sql, params) {
      pgCalls.push({ sql, params });
      if (sql.startsWith("SELECT")) return { rows: [{ value: "\"hello\"", expires_at: null }] };
      return { rows: [] };
    }
  };
  const pgStore = createSqlStore(pgDb, { dialect: "postgres", tableName: "pg_kv" });
  await pgStore.putJson("k2", "hello", { expirationTtl: 60 });
  const createCall = pgCalls.find((c) => c.sql.startsWith("CREATE TABLE"));
  assert.ok(createCall.sql.includes("expires_at BIGINT"));
  assert.equal(await pgStore.getJson("k2"), "hello");
  assert.ok(pgCalls.some((c) => c.sql.includes("$1")));
});

test("createSqlStore rejects unsafe table names", () => {
  assert.throws(() => createSqlStore({}, { tableName: "bad; DROP TABLE x;" }), /invalid tableName/);
});

test("createNodeSqliteStore persists settings across handle recreation", async () => {
  const store = await createNodeSqliteStore(":memory:");
  await store.putJson("settings", { aiProvider: "openai" });
  assert.deepEqual(await store.getJson("settings"), { aiProvider: "openai" });
  await store.putText("ADMIN_TOKEN", "tok-1");
  assert.equal(await store.getText("ADMIN_TOKEN"), "tok-1");
  await store.delete("ADMIN_TOKEN");
  assert.equal(await store.getText("ADMIN_TOKEN"), null);
  store.close();
});

test("resolveStore falls back from SETTINGS_STORE -> KV -> D1 -> Upstash", () => {
  const mem = createMemoryStore();
  assert.equal(resolveStore({ SETTINGS_STORE: mem }), mem);
  assert.ok(resolveStore({ SETTINGS_KV: { get: async () => null, put: async () => {} } }));
  assert.ok(resolveStore({ SETTINGS_DB: { prepare: () => ({ bind: () => ({ first: async () => null, run: async () => {} }) }) } }));
  assert.ok(resolveStore({ UPSTASH_REDIS_REST_URL: "https://r.example.com", UPSTASH_REDIS_REST_TOKEN: "t" }));
  assert.equal(resolveStore({}), null);
});

test("createPersistentConversationBuffer survives restart preserving pending burst and context", async () => {
  const sharedStore = createMemoryStore();
  let clock = 1000;
  const flushed = [];
  const makeBuffer = () => createPersistentConversationBuffer(sharedStore, {
    debounceMs: 5000,
    maxWaitMs: 20000,
    autoSchedule: false,
    alertCooldownMs: 60000,
    now: () => clock,
    onFlush: async (batch) => {
      flushed.push(batch);
      return { ok: true };
    }
  });

  const buf1 = makeBuffer();
  const r1 = await buf1.ingest({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "c1", type: "dm", name: "Alice" }, sender: "@alice", bodyText: "hey" });
  assert.equal(r1.action, "buffered");
  buf1.dispose();

  clock += 2000;
  const buf2 = makeBuffer();
  await buf2.ingest({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "c1", type: "dm", name: "Alice" }, sender: "@alice", bodyText: "prod db down" });
  clock += 6000;
  const due = await buf2.flushDue(clock);
  assert.equal(due.length, 1);
  assert.equal(flushed[0].messages.length, 2);
  buf2.recordAlert(r1.key, 2, clock);
  assert.equal(buf2.shouldSuppressAlert(r1.key, 2, clock + 1000).suppressed, true);
  assert.equal(buf2.shouldSuppressAlert(r1.key, 3, clock + 1000).suppressed, false);

  const state = await buf2.getState(r1.key);
  assert.equal(state.context.length, 2);
  buf2.dispose();
});

test("createPersistentConversationBuffer preserves concurrent ingests and alert cooldowns during async flush", async () => {
  const sharedStore = createMemoryStore();
  let clock = 1000;
  let releaseFlush;
  const flushGate = new Promise((resolve) => { releaseFlush = resolve; });
  let bufferRef;
  const buf = createPersistentConversationBuffer(sharedStore, {
    debounceMs: 5000,
    maxWaitMs: 20000,
    autoSchedule: false,
    alertCooldownMs: 60000,
    now: () => clock,
    onFlush: async (batch) => {
      await flushGate;
      bufferRef.recordAlert(batch.key, 2, clock);
      return { ok: true };
    }
  });
  bufferRef = buf;

  const first = await buf.ingest({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "race", type: "dm" }, sender: "@alice", bodyText: "m1" });
  const flushPromise = buf.flush(first.key, { reason: "manual" });
  await Promise.resolve();
  await buf.ingest({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "race", type: "dm" }, sender: "@alice", bodyText: "m2" });
  releaseFlush();
  await flushPromise;

  const after = await buf.getState(first.key);
  assert.equal(after.context.length, 1);
  assert.equal(after.pending.length, 1);
  assert.equal(after.pending[0].bodyText, "m2");
  assert.equal(after.lastAlertedAt, clock);
  assert.equal(after.lastAlertPriority, 2);
  buf.dispose();
});
