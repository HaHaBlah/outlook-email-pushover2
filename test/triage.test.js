import { test } from "node:test";
import assert from "node:assert/strict";
import { runTriage } from "../src/core/triage.js";
import { createMemoryStore } from "../src/core/store.js";

const verdict = (is_urgent, account_type = "PERSONAL") => ({ is_urgent, account_type, reason: "Test reason", summary: "Test summary" });
const envWith = (run, models = "m1") => ({ AI_MODELS: models, AI: { run } });

test("runTriage returns parsed result and dispatches when urgent", async () => {
  let dispatchedPayload = null;
  const run = async () => verdict(true);
  const dispatchNotifications = (_env, payload) => {
    dispatchedPayload = payload;
    return Promise.resolve({ sent: 1 });
  };
  const result = await runTriage("sender@test.com", "Urgent Subject", "Body", envWith(run), { invokeModel: run, dispatchNotifications });
  assert.equal(result.is_urgent, true);
  assert.equal(result._meta.model, "m1");
  assert.equal(result._meta.dispatched, true);
  assert.equal(dispatchedPayload.title, "Urgent Subject");
});

test("runTriage does not dispatch when dryRun or non-urgent", async () => {
  let dispatched = false;
  const dispatchNotifications = () => { dispatched = true; return Promise.resolve(); };

  await runTriage("s@test.com", "sub", "b", envWith(async () => verdict(true)), { dryRun: true, invokeModel: async () => verdict(true), dispatchNotifications });
  assert.equal(dispatched, false);

  await runTriage("s@test.com", "sub", "b", envWith(async () => verdict(false)), { invokeModel: async () => verdict(false), dispatchNotifications });
  assert.equal(dispatched, false);
});

test("runTriage interpolates custom urgencyPrompt and sensitivity from store", async () => {
  let capturedPrompt = "";
  const store = createMemoryStore({
    settings: {
      urgencyPrompt: "Custom prompt for {{sender}} | {{subject}} | {{body}}",
      aiModels: "stored-model",
      sensitivity: "high"
    }
  });
  const invokeModel = async (_env, model, prompt) => {
    capturedPrompt = `${model}::${prompt}`;
    return verdict(true);
  };

  await runTriage("alice@ex.com", "Hello", "World", { SETTINGS_STORE: store }, { invokeModel });
  assert.ok(capturedPrompt.startsWith("stored-model::Custom prompt for alice@ex.com | Hello | World"));
  assert.ok(capturedPrompt.includes("SENSITIVITY: High"));
});

test("runTriage short-circuits deterministic rules without invoking AI", async () => {
  let aiCalled = false;
  const store = createMemoryStore({
    settings: {
      rules: {
        alwaysUrgentSenders: ["@vip.com"],
        neverUrgentSenders: ["spam@*"]
      }
    }
  });
  const invokeModel = async () => {
    aiCalled = true;
    return verdict(false);
  };

  const res = await runTriage("ceo@vip.com", "Check in", "Hi", { SETTINGS_STORE: store }, { invokeModel });
  assert.equal(aiCalled, false);
  assert.equal(res.is_urgent, true);
  assert.equal(res._meta.source, "rule");
});

test("runTriage suppresses notification during quiet hours", async () => {
  let dispatched = false;
  const store = createMemoryStore({
    settings: {
      rules: { quietHours: { enabled: true, start: "22:00", end: "07:00", timezoneOffsetMinutes: 0 } }
    }
  });
  const res = await runTriage("s@test.com", "sub", "b", { SETTINGS_STORE: store }, {
    invokeModel: async () => verdict(true),
    dispatchNotifications: async () => { dispatched = true; },
    now: new Date("2026-01-01T23:15:00Z")
  });
  assert.equal(res.is_urgent, true);
  assert.equal(res._meta.suppressedByQuietHours, true);
  assert.equal(dispatched, false);
});

test("runTriage validates schema output and account_type", async () => {
  await assert.rejects(
    async () => await runTriage("s@test.com", "sub", "b", envWith(async () => ({ is_urgent: "yes", account_type: "PERSONAL", reason: "r", summary: "s" })), {
      invokeModel: async () => ({ is_urgent: "yes", account_type: "PERSONAL", reason: "r", summary: "s" })
    }),
    /Output violated schema/
  );
  await assert.rejects(
    async () => await runTriage("s@test.com", "sub", "b", envWith(async () => ({ is_urgent: true, account_type: "INVALID", reason: "r", summary: "s" })), {
      invokeModel: async () => ({ is_urgent: true, account_type: "INVALID", reason: "r", summary: "s" })
    }),
    /Invalid account_type/
  );
});
