import { test } from "node:test";
import assert from "node:assert/strict";
import { triageEnvelope } from "../src/core/triage.js";
import { createConversationBuffer } from "../src/core/conversation-buffer.js";
import { createMemoryDedupeStore } from "../src/core/sync-stores.js";
import { createMemoryStore } from "../src/core/store.js";
import { getSettings, saveSettings } from "../src/core/settings.js";

test("triageEnvelope applies PromptProfile category policy, quietHoursOverride, and targetFilter routing", async () => {
  let dispatchedPayload = null;
  let dispatchedOptions = null;
  let capturedPrompt = "";
  const store = createMemoryStore({
    settings: {
      promptProfile: {
        id: "work",
        categories: [
          {
            id: "critical_sec",
            label: "Critical Security",
            priority: 3,
            notify: "always",
            quietHoursOverride: true,
            promptGuidance: "Security alerts",
            targetFilter: { targetIds: ["t-sec"], sound: "alarm", priority: 2 }
          },
          {
            id: "newsletter",
            label: "Newsletters",
            priority: 0,
            notify: "never",
            promptGuidance: "Promos"
          }
        ]
      },
      rules: { quietHours: { enabled: true, start: "22:00", end: "07:00", timezoneOffsetMinutes: 0 } },
      notificationTargets: [
        { id: "t-sec", type: "ntfy", topic: "sec" },
        { id: "t-other", type: "ntfy", topic: "other" }
      ]
    }
  });

  const batch = {
    kind: "batch",
    source: { kind: "chat", provider: "telegram" },
    conversation: { id: "grp-sec", type: "group", name: "Security" },
    messages: [{ sender: { id: "u1", displayName: "Ops" }, bodyText: "token leaked" }]
  };

  const res = await triageEnvelope(batch, { SETTINGS_STORE: store }, {
    now: new Date("2026-01-01T23:30:00Z"),
    invokeModel: async (_env, _model, prompt) => {
      capturedPrompt = prompt;
      return { is_urgent: false, account_type: "WORK", reason: "Security leak", summary: "Leak", priority: 3, category_id: "critical_sec", confidence: 0.96 };
    },
    dispatchNotifications: async (_env, payload, opts) => {
      dispatchedPayload = payload;
      dispatchedOptions = opts;
      return { sent: 1 };
    }
  });

  assert.ok(capturedPrompt.includes("CLASSIFICATION CATEGORIES"));
  assert.equal(res.is_urgent, true);
  assert.equal(res._meta.quietHoursOverride, true);
  assert.equal(res._meta.suppressedByQuietHours, false);
  assert.equal(dispatchedPayload.sound, "alarm");
  assert.equal(dispatchedPayload.priority, 2);
  assert.equal(dispatchedPayload.groupKey, "grp-sec");
  assert.equal(dispatchedOptions.targets.length, 1);
  assert.equal(dispatchedOptions.targets[0].id, "t-sec");

  const suppressed = await triageEnvelope(batch, { SETTINGS_STORE: store }, {
    invokeModel: async () => ({ is_urgent: true, account_type: "AUTOMATED", reason: "Promo", summary: "Sale", priority: 0, category_id: "newsletter" })
  });
  assert.equal(suppressed.is_urgent, false);
  assert.equal(suppressed.priority, 0);
});

test("triageEnvelope executes lifecycle hooks and preserves root error when onError throws", async () => {
  const events = [];
  const store = createMemoryStore({
    settings: { notificationTargets: [{ id: "t1", type: "ntfy", topic: "a" }] }
  });

  const cached = await triageEnvelope(
    { source: { kind: "email", provider: "cf" }, from: "alice@ex.com", subject: "Hello", bodyText: "secret" },
    { SETTINGS_STORE: store },
    {
      hooks: {
        beforeRules: (_ctx, input) => { events.push("beforeRules"); return { ...input, bodyText: "redacted" }; },
        beforeModel: (_ctx, input, prompt) => {
          events.push("beforeModel");
          assert.ok(prompt.includes("redacted") || input.bodyText === "redacted");
          return { verdict: { is_urgent: true, account_type: "WORK", reason: "Cache hit", summary: "Cached" }, model: "cache" };
        },
        beforeNotify: (_ctx, _input, _res, targets) => {
          events.push("beforeNotify");
          return { targets, suppress: true };
        },
        afterTriage: (_ctx, _input, res) => {
          events.push("afterTriage");
          return { ...res, _audited: true };
        }
      },
      dispatchNotifications: async () => { events.push("dispatch"); return { sent: 1 }; }
    }
  );

  assert.equal(cached._meta.source, "hook");
  assert.equal(cached._meta.dispatched, false);
  assert.equal(cached._audited, true);
  assert.deepEqual(events, ["beforeRules", "beforeModel", "beforeNotify", "afterTriage"]);

  await assert.rejects(
    async () => await triageEnvelope(
      { source: { kind: "email", provider: "cf" }, from: "a@b.com", subject: "S", bodyText: "B" },
      { SETTINGS_STORE: store, AI_MODELS: "m1" },
      {
        invokeModel: async () => { throw new Error("root failure"); },
        hooks: { onError: () => { throw new Error("hook error"); } }
      }
    ),
    /root failure/
  );
});

test("triageEnvelope enforces DedupeStore without poisoning cache on dryRun", async () => {
  const dedupe = createMemoryDedupeStore();
  const store = createMemoryStore();
  const env = { SETTINGS_STORE: store, AI_MODELS: "m1" };
  const envelope = { source: { kind: "email", provider: "cf" }, messageId: "msg-1", from: "a@b.com", subject: "Hi", bodyText: "Body" };

  const dry = await triageEnvelope(envelope, env, {
    dryRun: true,
    dedupeStore: dedupe,
    invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S" })
  });
  assert.equal(dry._meta.deduplicated, false);
  assert.equal(await dedupe.has({ tenant: "default", accountId: "default", messageId: "msg-1" }), false);

  const first = await triageEnvelope(envelope, env, {
    dedupeStore: dedupe,
    invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S" })
  });
  const second = await triageEnvelope(envelope, env, {
    dedupeStore: dedupe,
    invokeModel: async () => { throw new Error("should not call model"); }
  });
  assert.equal(first._meta.deduplicated, false);
  assert.equal(second._meta.deduplicated, true);
  assert.equal(second.is_urgent, false);
});

test("triageEnvelope integrates with ConversationBuffer cooldown and priority escalation", async () => {
  const store = createMemoryStore();
  let dispatched = 0;
  const buffer = createConversationBuffer({ autoSchedule: false, alertCooldownMs: 60000 });
  const env = { SETTINGS_STORE: store, AI_MODELS: "m1" };
  const makeBatch = (text) => ({
    kind: "batch",
    source: { kind: "chat", provider: "telegram" },
    conversation: { id: "c-cool", type: "dm", name: "Ops" },
    messages: [{ sender: "Ops", bodyText: text }]
  });

  await buffer.ingest({ source: { kind: "chat", provider: "telegram" }, conversation: { id: "c-cool", type: "dm", name: "Ops" }, sender: "Ops", bodyText: "init" });
  await triageEnvelope(makeBatch("first"), env, {
    now: new Date("2026-01-01T12:00:00Z"),
    conversationBuffer: buffer,
    invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S", priority: 2 }),
    dispatchNotifications: async () => { dispatched++; return { sent: 1 }; }
  });
  const dup = await triageEnvelope(makeBatch("second"), env, {
    now: new Date("2026-01-01T12:00:10Z"),
    conversationBuffer: buffer,
    invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S", priority: 2 }),
    dispatchNotifications: async () => { dispatched++; return { sent: 1 }; }
  });
  const esc = await triageEnvelope(makeBatch("third"), env, {
    now: new Date("2026-01-01T12:00:20Z"),
    conversationBuffer: buffer,
    invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S", priority: 3 }),
    dispatchNotifications: async () => { dispatched++; return { sent: 1 }; }
  });

  assert.equal(dispatched, 2);
  assert.equal(dup._meta.suppressedByCooldown, true);
  assert.equal(esc._meta.suppressedByCooldown, false);
  buffer.dispose();
});

test("settings remain isolated per tenant while default tenant uses legacy settings key", async () => {
  const store = createMemoryStore();
  const env = { SETTINGS_STORE: store };

  await saveSettings(env, { aiProvider: "openai" });
  await saveSettings(env, { aiProvider: "anthropic" }, { orgId: "acme", userId: "u1" });

  assert.equal((await store.getJson("settings")).aiProvider, "openai");
  assert.equal((await getSettings(env)).aiProvider, "openai");
  assert.equal((await getSettings(env, { orgId: "acme", userId: "u1" })).aiProvider, "anthropic");
});

test("triageEnvelope handles null numeric fields, notify always priority floor, sticky beforeNotify suppression, and dedupe rollback", async () => {
  const store = createMemoryStore({
    settings: {
      defaultPriority: 1,
      promptProfile: {
        id: "ops",
        categories: [
          { id: "sec", label: "Security", priority: 3, notify: "always", promptGuidance: "Security", targetFilter: { priority: null } }
        ]
      }
    }
  });
  let dispatchedPayload = null;
  const env = { SETTINGS_STORE: store, AI_MODELS: "m1" };
  const res = await triageEnvelope(
    { source: { kind: "chat", provider: "tg" }, conversation: { id: "c1", type: "dm" }, bodyText: "leak" },
    env,
    {
      invokeModel: async () => ({ is_urgent: false, account_type: "WORK", reason: "Sec", summary: "Leak", priority: 0, category_id: "sec", confidence: null }),
      dispatchNotifications: async (_env, payload) => { dispatchedPayload = payload; return { sent: 1 }; }
    }
  );
  assert.equal(res.is_urgent, true);
  assert.equal(res.priority, 3);
  assert.equal(res.confidence, null);
  assert.equal(dispatchedPayload.priority, 1);

  let notifyCalled = false;
  await triageEnvelope(
    { source: { kind: "email", provider: "cf" }, from: "a@b.com", subject: "S", bodyText: "B" },
    env,
    {
      invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S" }),
      hooks: [
        { beforeNotify: () => ({ suppress: true }) },
        { beforeNotify: (_ctx, _input, _res, targets) => ({ targets }) }
      ],
      dispatchNotifications: async () => { notifyCalled = true; return { sent: 1 }; }
    }
  );
  assert.equal(notifyCalled, false);

  const buffer = createConversationBuffer({ autoSchedule: false, alertCooldownMs: 60000 });
  await buffer.ingest({ source: { kind: "chat", provider: "tg" }, conversation: { id: "c-fail", type: "dm" }, bodyText: "x" });
  await triageEnvelope(
    { source: { kind: "chat", provider: "tg" }, conversation: { id: "c-fail", type: "dm" }, bodyText: "x" },
    env,
    {
      conversationBuffer: buffer,
      invokeModel: async () => ({ is_urgent: true, account_type: "WORK", reason: "R", summary: "S", priority: 2 }),
      dispatchNotifications: async () => ({ sent: 0, failed: 1 })
    }
  );
  assert.equal(buffer.shouldSuppressAlert("default:default:conv:default:c-fail", 2).suppressed, false);
  buffer.dispose();

  const dedupe = createMemoryDedupeStore();
  await assert.rejects(
    async () => await triageEnvelope(
      { source: { kind: "email", provider: "cf" }, messageId: "retry-1", from: "a@b.com", subject: "S", bodyText: "B" },
      env,
      { dedupeStore: dedupe, invokeModel: async () => { throw new Error("ai flake"); } }
    ),
    /ai flake/
  );
  assert.equal(await dedupe.has({ tenant: "default", accountId: "default", messageId: "retry-1" }), false);
});
