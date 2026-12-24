import { normalizeRuleList } from "./rules.js";
import { normalizePromptProfile } from "./prompt-profile.js";
import { isDefaultTenant, resolveTenantContext } from "./context.js";
import { resolveStore } from "./store.js";

const RULE_LIST_KEYS = [
  "alwaysUrgentSenders",
  "neverUrgentSenders",
  "alwaysUrgentConversations",
  "ignoreConversations",
  "urgentKeywords",
  "ignoreKeywords"
];

const LOCKED_SCALAR_KEYS = ["aiProvider", "aiModels", "notifyOnError", "maxBodyLength", "defaultPriority", "defaultSound", "sensitivity"];

const NOTIFY_STRENGTH = { never: 0, if_urgent: 1, always: 2 };

function orgPolicyKey(orgId) {
  return `org:${String(orgId || "default").trim() || "default"}:policy`;
}

function unionLists(baseList, lockedList) {
  const seen = new Set();
  const out = [];
  for (const item of [...normalizeRuleList(baseList), ...normalizeRuleList(lockedList)]) {
    const k = item.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(item);
    }
  }
  return out;
}

function mergeLockedProfile(currentProfile, lockedProfile) {
  if (!lockedProfile || typeof lockedProfile !== "object") return currentProfile;
  const base = currentProfile ? normalizePromptProfile(currentProfile) : { id: "org", name: "Org Profile", categories: [] };
  const locked = normalizePromptProfile(lockedProfile);
  const byId = new Map(base.categories.map((cat) => [cat.id, { ...cat }]));

  for (const lockedCat of locked.categories) {
    const existing = byId.get(lockedCat.id);
    if (!existing) {
      byId.set(lockedCat.id, { ...lockedCat });
      continue;
    }
    const mergedNotify = (NOTIFY_STRENGTH[lockedCat.notify] ?? 1) >= (NOTIFY_STRENGTH[existing.notify] ?? 1)
      ? lockedCat.notify
      : existing.notify;
    byId.set(lockedCat.id, {
      ...existing,
      enabled: lockedCat.enabled === false ? false : true,
      priority: lockedCat.notify === "never" ? 0 : Math.max(Number(existing.priority) || 0, Number(lockedCat.priority) || 0),
      notify: lockedCat.notify === "never" ? "never" : mergedNotify,
      quietHoursOverride: Boolean(existing.quietHoursOverride || lockedCat.quietHoursOverride),
      promptGuidance: lockedCat.promptGuidance || existing.promptGuidance,
      targetFilter: lockedCat.targetFilter || existing.targetFilter
    });
  }
  return { ...base, categories: Array.from(byId.values()) };
}

function mergeRulesLayer(baseRules, layerRules, lockMode = false) {
  const base = baseRules && typeof baseRules === "object" ? baseRules : {};
  const layer = layerRules && typeof layerRules === "object" ? layerRules : {};
  const next = Object.assign({}, base);
  for (const key of RULE_LIST_KEYS) {
    if (layer[key] === undefined) continue;
    next[key] = lockMode
      ? unionLists(next[key], layer[key])
      : normalizeRuleList(layer[key]);
  }
  if (layer.quietHours && typeof layer.quietHours === "object") {
    next.quietHours = { ...(next.quietHours || {}), ...layer.quietHours };
  }
  return next;
}

export function resolveEffectiveSettings(input = {}) {
  const baseSettings = input.baseSettings && typeof input.baseSettings === "object" ? input.baseSettings : {};
  const orgDefaults = input.orgDefaults && typeof input.orgDefaults === "object" ? input.orgDefaults : {};
  const userOverrides = input.userOverrides && typeof input.userOverrides === "object" ? input.userOverrides : {};
  const orgLockedPolicies = input.orgLockedPolicies && typeof input.orgLockedPolicies === "object" ? input.orgLockedPolicies : {};
  let effective = Object.assign({}, baseSettings, {
    rules: mergeRulesLayer({}, baseSettings.rules, false)
  });

  effective = Object.assign({}, effective, orgDefaults, {
    rules: mergeRulesLayer(effective.rules, orgDefaults.rules, false),
    promptProfile: orgDefaults.promptProfile !== undefined ? orgDefaults.promptProfile : effective.promptProfile
  });

  effective = Object.assign({}, effective, userOverrides, {
    rules: mergeRulesLayer(effective.rules, userOverrides.rules, false),
    promptProfile: userOverrides.promptProfile !== undefined ? userOverrides.promptProfile : effective.promptProfile
  });

  for (const key of LOCKED_SCALAR_KEYS) {
    if (orgLockedPolicies[key] !== undefined) {
      effective[key] = orgLockedPolicies[key];
    }
  }
  if (orgLockedPolicies.rules) {
    effective.rules = mergeRulesLayer(effective.rules, orgLockedPolicies.rules, true);
  }
  if (orgLockedPolicies.promptProfile) {
    effective.promptProfile = mergeLockedProfile(effective.promptProfile, orgLockedPolicies.promptProfile);
    if (orgLockedPolicies.preferPromptProfile !== false) {
      effective.preferPromptProfile = true;
    }
  }
  if (orgLockedPolicies.preferPromptProfile === true) {
    effective.preferPromptProfile = true;
  }
  if (orgLockedPolicies.cascade && typeof orgLockedPolicies.cascade === "object") {
    effective.cascade = { ...(effective.cascade || {}), ...orgLockedPolicies.cascade };
  }

  return effective;
}

export async function getOrgPolicy(env, orgId) {
  const store = resolveStore(env);
  if (!store || !orgId || orgId === "default") return null;
  const policy = await store.getJson(orgPolicyKey(orgId));
  return policy && typeof policy === "object" ? policy : null;
}

export async function saveOrgPolicy(env, orgId, policy = {}) {
  const store = resolveStore(env);
  if (!store) throw new Error("Settings store not configured");
  const cleanOrgId = String(orgId || "").trim();
  if (!cleanOrgId || cleanOrgId === "default") throw new Error("Non-default orgId is required for org policy");
  const next = {
    orgDefaults: policy.orgDefaults && typeof policy.orgDefaults === "object" ? policy.orgDefaults : {},
    orgLockedPolicies: policy.orgLockedPolicies && typeof policy.orgLockedPolicies === "object" ? policy.orgLockedPolicies : {}
  };
  await store.putJson(orgPolicyKey(cleanOrgId), next);
  return next;
}

export async function applyOrgPolicyIfPresent(env, tenant, baseSettings, userSettings) {
  const resolved = resolveTenantContext(tenant);
  if (isDefaultTenant(resolved) || resolved.orgId === "default") {
    return userSettings;
  }
  const policy = await getOrgPolicy(env, resolved.orgId);
  if (!policy) return userSettings;
  return resolveEffectiveSettings({
    baseSettings,
    orgDefaults: policy.orgDefaults || {},
    userOverrides: userSettings || {},
    orgLockedPolicies: policy.orgLockedPolicies || {}
  });
}
