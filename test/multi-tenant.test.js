import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryStore } from "../src/core/store.js";
import { resolveEffectiveSettings, saveOrgPolicy } from "../src/core/org-policy.js";
import { getSettings, saveSettings } from "../src/core/settings.js";
import { createRbacAuthProvider } from "../src/core/auth-provider.js";
import { handleRequest } from "../src/app.js";

test("orgLockedPolicies cannot be weakened by userOverrides across rules, quietHours, and PromptProfile", () => {
  const effective = resolveEffectiveSettings({
    baseSettings: { maxBodyLength: 2000, rules: { alwaysUrgentSenders: [], neverUrgentSenders: [] } },
    orgDefaults: { sensitivity: "balanced", rules: { urgentKeywords: ["outage"] } },
    userOverrides: {
      sensitivity: "low",
      maxBodyLength: 500,
      rules: { alwaysUrgentSenders: ["boss@ex.com"], neverUrgentSenders: [], quietHours: { enabled: true, allowPriorityRules: false } },
      promptProfile: {
        id: "u",
        name: "User",
        categories: [{ id: "security", label: "Security", priority: 1, notify: "never", enabled: false, quietHoursOverride: false, promptGuidance: "x" }]
      }
    },
    orgLockedPolicies: {
      maxBodyLength: 4000,
      rules: { alwaysUrgentSenders: ["soc@org.com"], neverUrgentSenders: ["spam@org.com"], quietHours: { allowPriorityRules: true } },
      promptProfile: {
        id: "org",
        name: "Org",
        categories: [{ id: "security", label: "Security", priority: 3, notify: "always", enabled: true, quietHoursOverride: true, promptGuidance: "Mandatory security alerts" }]
      }
    }
  });

  assert.equal(effective.maxBodyLength, 4000);
  assert.deepEqual(effective.rules.alwaysUrgentSenders, ["boss@ex.com", "soc@org.com"]);
  assert.deepEqual(effective.rules.neverUrgentSenders, ["spam@org.com"]);
  assert.equal(effective.rules.quietHours.allowPriorityRules, true);
  const sec = effective.promptProfile.categories.find((c) => c.id === "security");
  assert.equal(sec.enabled, true);
  assert.equal(sec.priority, 3);
  assert.equal(sec.notify, "always");
  assert.equal(sec.quietHoursOverride, true);
  assert.equal(effective.preferPromptProfile, true);

  const disabledLock = resolveEffectiveSettings({
    userOverrides: { promptProfile: { categories: [{ id: "promo", label: "Promo", priority: 3, notify: "always", enabled: true, promptGuidance: "x" }] } },
    orgLockedPolicies: { promptProfile: { categories: [{ id: "promo", label: "Promo", priority: 0, notify: "never", enabled: false, promptGuidance: "locked off" }] } }
  });
  const promo = disabledLock.promptProfile.categories.find((c) => c.id === "promo");
  assert.equal(promo.enabled, false);
  assert.equal(promo.priority, 0);
  assert.equal(promo.notify, "never");
});

test("RBAC AuthProvider enforces 401/403, isolates orgA/user1 vs orgB/user2, and blocks tenant spoofing", async () => {
  const store = createMemoryStore();
  const authProvider = createRbacAuthProvider({
    verify: async (req) => {
      const auth = req.headers.get("Authorization") || "";
      if (auth === "Bearer admin-a") return { authenticated: true, tenant: { orgId: "orgA", userId: "u1" }, principal: { id: "u1", roles: ["org_admin"] } };
      if (auth === "Bearer member-a") return { authenticated: true, tenant: { orgId: "orgA", userId: "u2" }, principal: { id: "u2", roles: ["member"] } };
      if (auth === "Bearer member-b") return { authenticated: true, tenant: { orgId: "orgB", userId: "u9" }, principal: { id: "u9", roles: ["member"] } };
      return { authenticated: false };
    }
  });
  const env = {
    SETTINGS_STORE: store,
    AUTH_PROVIDER: authProvider,
    AI: { run: async () => ({ response: '{"is_urgent":false,"account_type":"WORK","reason":"ok","summary":"ok"}' }) }
  };

  await saveOrgPolicy(env, "orgA", { orgLockedPolicies: { rules: { alwaysUrgentSenders: ["soc@orga.com"] } } });
  await saveSettings(env, { aiProvider: "openai" }, { orgId: "orgA", userId: "u1" });
  await saveSettings(env, { aiProvider: "cloudflare", sensitivity: "low" }, { orgId: "orgB", userId: "u9" });
  assert.equal((await getSettings(env, { orgId: "orgA", userId: "u1" })).rules.alwaysUrgentSenders[0], "soc@orga.com");
  assert.equal((await getSettings(env, { orgId: "orgB", userId: "u9" })).rules.alwaysUrgentSenders.length, 0);

  const unauth = await handleRequest(new Request("https://ex.com/settings", { headers: { Accept: "application/json" } }), env);
  assert.equal(unauth.status, 401);

  const forbidden = await handleRequest(new Request("https://ex.com/settings/rotate-token", { method: "POST", headers: { Authorization: "Bearer member-a" } }), env);
  assert.equal(forbidden.status, 403);

  const okA = await (await handleRequest(new Request("https://ex.com/settings", { headers: { Authorization: "Bearer admin-a", Accept: "application/json" } }), env)).json();
  const okB = await (await handleRequest(new Request("https://ex.com/settings", { headers: { Authorization: "Bearer member-b", Accept: "application/json" } }), env)).json();
  assert.equal(okA.aiProvider, "openai");
  assert.equal(okB.sensitivity, "low");
  assert.equal(okB._meta.ingestToken, null);

  const rawSavedA = await store.getJson("orgA:u1:settings");
  assert.deepEqual(rawSavedA.rules.alwaysUrgentSenders, []);
  assert.equal((await saveSettings(env, { sensitivity: "high" }, { orgId: "orgA", userId: "u1" })).rules.alwaysUrgentSenders[0], "soc@orga.com");

  const spoofRes = await (await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { Authorization: "Bearer member-b", "Content-Type": "application/json" },
    body: JSON.stringify({ tenant: { orgId: "orgA", userId: "u1" }, source: { kind: "event", provider: "ops" }, sender: "soc@orga.com", bodyText: "spoof test" })
  }), env)).json();
  assert.equal(spoofRes.triage._meta.tenant.orgId, "orgB");
  assert.equal(spoofRes.triage._meta.tenant.userId, "u9");
  assert.equal(spoofRes.triage.is_urgent, false);
});
