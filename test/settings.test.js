import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { getSettings, saveSettings, resetSettings, dispatchNotifications, getNotificationTargets } from "../src/core/settings.js";
import { createMemoryStore } from "../src/core/store.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ status: 1, ok: true }));
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("getSettings returns default settings when KV is not configured", async () => {
  const settings = await getSettings({});
  assert.ok(settings.urgencyPrompt);
  assert.equal(settings.aiProvider, "cloudflare");
  assert.equal(settings.aiModels, "@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/google/gemma-4-26b-a4b-it,@cf/meta/llama-3.1-8b-instruct,cloudflare/auto");
  assert.equal(settings.aiGatewayId, "");
  assert.ok(Array.isArray(settings.notificationTargets));
  assert.ok(settings.rules);
});

test("getSettings honors optional env AI_GATEWAY_ID override and explicit empty stored value", async () => {
  const fromEnv = await getSettings({ AI_GATEWAY_ID: "my-gw" });
  assert.equal(fromEnv.aiGatewayId, "my-gw");

  const emptyStored = createMemoryStore({ settings: { aiGatewayId: "" } });
  const loadedEmpty = await getSettings({ AI_GATEWAY_ID: "my-gw", SETTINGS_STORE: emptyStored });
  assert.equal(loadedEmpty.aiGatewayId, "");
});

test("getSettings loads from KV when available", async () => {
  const env = {
    SETTINGS_KV: {
      get: async (key) => (key === "settings" ? {
        urgencyPrompt: "Custom prompt",
        aiProvider: "openai",
        aiModels: "gpt-4o-mini",
        aiGatewayId: "custom-gateway",
        notificationTargets: []
      } : null)
    }
  };
  const settings = await getSettings(env);
  assert.equal(settings.urgencyPrompt, "Custom prompt");
  assert.equal(settings.aiProvider, "openai");
  assert.equal(settings.aiModels, "gpt-4o-mini");
  assert.equal(settings.aiGatewayId, "custom-gateway");
});

test("saveSettings merges partial updates without wiping existing fields", async () => {
  const store = createMemoryStore();
  const env = { SETTINGS_STORE: store };

  await saveSettings(env, {
    urgencyPrompt: "Keep me",
    aiProvider: "openai",
    notificationTargets: [{ id: "t1", type: "ntfy", topic: "abc" }]
  });
  await saveSettings(env, { urgencyPrompt: "Updated prompt" });

  const loaded = await getSettings(env);
  assert.equal(loaded.urgencyPrompt, "Updated prompt");
  assert.equal(loaded.aiProvider, "openai");
  assert.equal(loaded.notificationTargets.length, 1);

  await resetSettings(env, { keepTargets: true });
  const afterReset = await getSettings(env);
  assert.equal(afterReset.aiProvider, "cloudflare");
  assert.equal(afterReset.notificationTargets.length, 1);
});

test("saveSettings throws when store is not configured", async () => {
  await assert.rejects(
    async () => await saveSettings({}, { urgencyPrompt: "test" }),
    /SETTINGS_KV binding not configured/
  );
});

test("dispatchNotifications sends to enabled matching targets and skips disabled/filtered", async () => {
  const store = createMemoryStore({
    settings: {
      notificationTargets: [
        { id: "1", type: "ntfy", topic: "all-work", accountTypes: ["WORK"], enabled: true },
        { id: "2", type: "ntfy", topic: "disabled-target", enabled: false },
        { id: "3", type: "ntfy", topic: "personal-only", accountTypes: ["PERSONAL"], enabled: true },
        { id: "4", type: "pushover", token: "app", user: "user", enabled: true }
      ]
    }
  });

  const summary = await dispatchNotifications({ SETTINGS_STORE: store }, { title: "Work", message: "Msg", accountType: "WORK" });
  assert.equal(summary.sent, 2);
  assert.equal(summary.skipped, 2);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/all-work")));
  assert.ok(fetchCalls.some((c) => c.url.includes("pushover.net")));
});

test("dispatchNotifications skips when no targets configured and handles failures gracefully", async () => {
  const emptyStore = createMemoryStore({ settings: { notificationTargets: [] } });
  await dispatchNotifications({ SETTINGS_STORE: emptyStore }, { title: "Test", message: "Msg" });
  assert.equal(fetchCalls.length, 0);

  let callCount = 0;
  globalThis.fetch = async () => {
    callCount++;
    if (callCount === 1) return new Response(JSON.stringify({ ok: true }));
    throw new Error("Network error");
  };
  const failStore = createMemoryStore({
    settings: {
      notificationTargets: [
        { type: "ntfy", topic: "test1" },
        { type: "pushover", token: "app", user: "user" }
      ]
    }
  });
  const res = await dispatchNotifications({ SETTINGS_STORE: failStore }, { title: "Test", message: "Msg" });
  assert.equal(res.sent, 1);
  assert.equal(res.failed, 1);
});

test("getNotificationTargets falls back to env Pushover secrets if no targets saved", async () => {
  const targets = await getNotificationTargets({ PUSHOVER_APP_TOKEN: "a", PUSHOVER_USER_KEY: "u" });
  assert.equal(targets.length, 1);
  assert.equal(targets[0].type, "pushover");
});

test("getSettings defaults summarize to true and preserves summarize false", async () => {
  const defaults = await getSettings({});
  assert.equal(defaults.summarize, true);

  const missingInStore = createMemoryStore({ settings: { aiProvider: "openai" } });
  const loadedMissing = await getSettings({ SETTINGS_STORE: missingInStore });
  assert.equal(loadedMissing.summarize, true);

  const disabledStore = createMemoryStore({ settings: { summarize: false } });
  const loadedDisabled = await getSettings({ SETTINGS_STORE: disabledStore });
  assert.equal(loadedDisabled.summarize, false);
});
