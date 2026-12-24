import { test } from "node:test";
import assert from "node:assert/strict";
import { createLocalDecisionProvider, createModelCascade, createModelInvoker, normalizeDecisionOutput, listProviders } from "../src/providers/index.js";
import { triageEnvelope } from "../src/core/triage.js";
import { DEFAULT_PROMPT_PROFILE } from "../src/core/prompt-profile.js";
import { createMemoryStore } from "../src/core/store.js";

test("PROVIDER_CATALOG marks kind llm/decision and exposes local-decision", () => {
  const providers = listProviders();
  assert.equal(providers.find((p) => p.id === "cloudflare").kind, "llm");
  assert.equal(providers.find((p) => p.id === "local-decision").kind, "decision");
});

test("normalizeDecisionOutput supports array, label/score, and scoresByCategory", () => {
  const arr = normalizeDecisionOutput([{ label: "newsletter_noise", score: 0.9 }], DEFAULT_PROMPT_PROFILE);
  assert.equal(arr.is_urgent, false);
  assert.equal(arr.priority, 0);

  const mapOut = normalizeDecisionOutput({ scoresByCategory: { critical_security: 0.92, work_blocker: 0.1 } }, DEFAULT_PROMPT_PROFILE, { threshold: 0.7 });
  assert.equal(mapOut.is_urgent, true);
  assert.equal(mapOut.category_id, "critical_security");
  assert.equal(mapOut.priority, 3);

  assert.equal(normalizeDecisionOutput({ label: "NOT_URGENT", score: 0.95 }, DEFAULT_PROMPT_PROFILE).is_urgent, false);
  assert.equal(normalizeDecisionOutput({ label: "LABEL_0", score: 0.9 }, DEFAULT_PROMPT_PROFILE).is_urgent, false);
  assert.equal(normalizeDecisionOutput({ label: "AMBIGUOUS", score: 0.5 }, DEFAULT_PROMPT_PROFILE).is_urgent, false);
  assert.throws(() => createModelInvoker({ aiProvider: "local-decision" }, {}), /cascade\.decisionProvider/);
});

test("createModelCascade resolves clear cases locally and escalates uncertain or errored cases", async () => {
  let llmCalls = 0;
  const decision = createLocalDecisionProvider({
    profile: DEFAULT_PROMPT_PROFILE,
    classify: async (prompt) => {
      if (prompt.includes("BROKEN")) throw new Error("onnx crash");
      if (prompt.includes("SALE")) return { label: "newsletter_noise", score: 0.1 };
      if (prompt.includes("OUTAGE")) return { label: "critical_security", score: 0.95 };
      return { label: "work_blocker", score: 0.55 };
    }
  });
  const cascade = createModelCascade({
    decisionInvoker: decision.invoke,
    llmInvoker: async () => {
      llmCalls++;
      return { is_urgent: true, account_type: "WORK", reason: "LLM review", summary: "Escalated", priority: 2, category_id: "work_blocker" };
    },
    lowThreshold: 0.3,
    highThreshold: 0.75,
    escalateCategories: [],
    profile: DEFAULT_PROMPT_PROFILE
  });

  const noise = await cascade({}, "m", "SALE 50% off");
  assert.equal(noise.is_urgent, false);
  assert.equal(noise._cascade.stage, "decision");
  assert.equal(llmCalls, 0);

  const urgent = await cascade({}, "m", "OUTAGE prod down");
  assert.equal(urgent.is_urgent, true);
  assert.equal(urgent._cascade.stage, "decision");
  assert.equal(llmCalls, 0);

  const ambig = await cascade({}, "m", "can we chat tomorrow?");
  assert.equal(ambig._cascade.stage, "llm");
  assert.equal(ambig._cascade.escalationReason, "uncertain_confidence");
  assert.equal(llmCalls, 1);

  const errCase = await cascade({}, "m", "BROKEN input");
  assert.equal(errCase._cascade.stage, "llm");
  assert.ok(errCase._cascade.escalationReason.startsWith("decision_error:"));
  assert.equal(llmCalls, 2);
});

test("triageEnvelope runs two-stage cascade with zero LLM tokens on clear noise and escalates uncertain items", async () => {
  let llmCalls = 0;
  const env = { SETTINGS_STORE: createMemoryStore({ settings: { cascade: { enabled: true, lowThreshold: 0.3, highThreshold: 0.75 } } }) };
  const noiseRes = await triageEnvelope(
    { source: { kind: "email", provider: "email" }, from: "deals@shop.com", subject: "Weekly newsletter sale", bodyText: "Unsubscribe promo discount receipt" },
    env,
    { invokeModel: async () => { llmCalls++; return { is_urgent: false, account_type: "AUTOMATED", reason: "r", summary: "s" }; } }
  );
  assert.equal(noiseRes._meta.source, "decision");
  assert.equal(noiseRes._meta.cascade.escalated, false);
  assert.equal(noiseRes.is_urgent, false);
  assert.equal(llmCalls, 0);

  const ambigRes = await triageEnvelope(
    { source: { kind: "email", provider: "email" }, from: "alex@example.com", subject: "Checking in", bodyText: "Thoughts on next week?" },
    env,
    { invokeModel: async () => { llmCalls++; return { is_urgent: true, account_type: "PERSONAL", reason: "Direct", summary: "Reply" }; } }
  );
  assert.equal(ambigRes._meta.source, "ai");
  assert.equal(ambigRes._meta.cascade.escalated, true);
  assert.equal(llmCalls, 1);

  const rawDecisionRes = await triageEnvelope(
    { source: { kind: "email", provider: "email" }, from: "sec@ex.com", subject: "Alert", bodyText: "Account breach" },
    env,
    {
      decisionInvoker: async () => ({ label: "critical_security", score: 0.95 }),
      invokeModel: async () => { llmCalls++; return { is_urgent: false, account_type: "OTHER", reason: "r", summary: "s" }; }
    }
  );
  assert.equal(rawDecisionRes._meta.source, "decision");
  assert.equal(rawDecisionRes.is_urgent, true);
  assert.equal(rawDecisionRes.category_id, "critical_security");
  assert.equal(rawDecisionRes.priority, 3);
  assert.equal(llmCalls, 1);
});
