import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildDedupeKey,
  buildCursorKey,
  createMemoryDedupeStore,
  createStoreBackedDedupeStore,
  createMemorySyncCursorStore,
  createStoreBackedSyncCursorStore
} from "../src/core/sync-stores.js";
import { createKvStore, createMemoryStore } from "../src/core/store.js";
import * as pkgRoot from "outlook-email-pushover";
import * as pkgCore from "outlook-email-pushover/core";
import * as pkgProviders from "outlook-email-pushover/providers";
import * as pkgNotifiers from "outlook-email-pushover/notifiers";
import { handleRequest } from "outlook-email-pushover/app";

test("createMemoryDedupeStore enforces TTL expiry and tenant/account isolation", async () => {
  let nowMs = 1000;
  const dedupe = createMemoryDedupeStore({ defaultTtlMs: 5000, now: () => nowMs });
  const s1 = { tenant: { orgId: "org1", userId: "u1" }, accountId: "a1", messageId: "m1" };
  const s2 = { tenant: { orgId: "org2", userId: "u1" }, accountId: "a1", messageId: "m1" };

  assert.equal(buildDedupeKey(s1), "org1:u1:dedupe:a1:m1");
  assert.equal(await dedupe.checkAndMark(s1), false);
  assert.equal(await dedupe.checkAndMark(s1), true);
  assert.equal(await dedupe.has(s2), false);

  nowMs = 7000;
  assert.equal(await dedupe.has(s1), false);
  await dedupe.mark(s1, 1000);
  await dedupe.delete(s1);
  assert.equal(await dedupe.has(s1), false);
});

test("createStoreBackedDedupeStore persists expirationTtl via KvStore and MemoryStore", async () => {
  let nowMs = 1000;
  const kvCalls = [];
  const kvMap = new Map();
  const mockKv = {
    get: async (key, type) => {
      const val = kvMap.get(key);
      if (val === undefined) return null;
      return type === "json" ? JSON.parse(val) : val;
    },
    put: async (key, val, opts) => {
      kvCalls.push({ key, opts });
      kvMap.set(key, val);
    },
    delete: async (key) => { kvMap.delete(key); }
  };

  const kvDedupe = createStoreBackedDedupeStore(createKvStore(mockKv), { defaultTtlMs: 10000, now: () => nowMs });
  const scope = { tenant: "acme", accountId: "tg1", messageId: "msg-99" };

  assert.equal(await kvDedupe.checkAndMark(scope), false);
  assert.equal(kvCalls[0].opts.expirationTtl, 60);
  assert.equal(await kvDedupe.checkAndMark(scope), true);

  nowMs = 12000;
  assert.equal(await kvDedupe.has(scope), false);

  const memStore = createMemoryStore();
  await memStore.putText("temp", "val", { expirationTtl: 1 });
  await memStore.delete("temp");
  assert.equal(await memStore.getText("temp"), null);
});

test("SyncCursorStore tracks watermarks per tenant, provider, and account", async () => {
  let nowMs = Date.UTC(2026, 0, 1, 12, 0, 0);
  const memCursors = createMemorySyncCursorStore({ now: () => nowMs });
  const scope = { tenant: { orgId: "o1", userId: "u1" }, provider: "gmail", accountId: "acc1" };

  assert.equal(buildCursorKey(scope), "o1:u1:cursor:gmail:acc1");
  assert.equal(await memCursors.getCursor(scope), null);
  const saved = await memCursors.setCursor(scope, { historyId: "42" });
  assert.equal(saved.historyId, "42");
  assert.equal(saved.updatedAt, "2026-01-01T12:00:00.000Z");
  await memCursors.deleteCursor(scope);
  assert.equal(await memCursors.getCursor(scope), null);

  const storeCursors = createStoreBackedSyncCursorStore(createMemoryStore(), { now: () => nowMs });
  await storeCursors.setCursor(scope, { deltaLink: "https://example.com/delta" });
  assert.equal((await storeCursors.getCursor(scope)).deltaLink, "https://example.com/delta");
  await storeCursors.deleteCursor(scope);
  assert.equal(await storeCursors.getCursor(scope), null);
});

test("package exports expose core, providers, notifiers, and app boundaries", () => {
  assert.equal(typeof pkgRoot.handleRequest, "function");
  assert.equal(typeof pkgCore.triageEnvelope, "function");
  assert.equal(typeof pkgCore.createConversationBuffer, "function");
  assert.equal(typeof pkgCore.composePrompt, "function");
  assert.equal(typeof pkgProviders.createModelInvoker, "function");
  assert.equal(typeof pkgNotifiers.sendToTarget, "function");
  assert.equal(typeof handleRequest, "function");
});
