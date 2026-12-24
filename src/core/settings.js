import { resolveStore } from "./store.js";
import { normalizeRuleList } from "./rules.js";
import { isDefaultTenant, tenantScopeKey } from "./context.js";
import { applyOrgPolicyIfPresent } from "./org-policy.js";

export const DEFAULT_RULES = {
  alwaysUrgentSenders: [],
  neverUrgentSenders: [],
  alwaysUrgentConversations: [],
  ignoreConversations: [],
  urgentKeywords: [],
  ignoreKeywords: [],
  quietHours: {
    enabled: false,
    start: "22:00",
    end: "07:00",
    timezoneOffsetMinutes: 0,
    allowPriorityRules: true
  }
};

export const DEFAULT_SETTINGS = {
  urgencyPrompt: `You are an executive priority triage assistant. Evaluate this incoming email to determine if the user needs an immediate mobile push notification.

INCOMING EMAIL:
- SENDER: {{sender}}
- SUBJECT: {{subject}}
- BODY: {{body}}

CRITICAL CLASSIFICATION RULES:
1. STRICT NEGATIVES (Always "is_urgent": false):
   - Promotional emails, automated newsletters, discounts, receipts, and order shipping notifications.
   - Standard calendar invitations, acceptances, and automatic reminders (UNLESS it explicitly mentions a last-minute same-day cancellation or reschedule).
   - Routine automated system notifications, summaries, or digests (e.g., Jira updates, social media pings, LinkedIn).
   - Social media pings include replies from sites like Reddit.

2. POSITIVE URGENCY TRIGGERS (Mark "is_urgent": true):
   - REPLIES: Any incoming email that is a direct response to a thread initiated by the user (look for "Re:", quoted previous threads, or direct conversational context).
   - HIGH-IMPACT / NON-ROUTINE: Out-of-the-ordinary events requiring attention (e.g., job/school offer or acceptance letters, formal contracts, regulatory notices, high-priority approvals, or direct personal/business requests requiring timely action).
   - BLOCKERS: Any person explicitly waiting on the user's action or response.

OUTPUT SPECIFICATION:
Return ONLY a valid, parseable JSON object (no markdown backticks) with these exact keys:
{
  "is_urgent": true,
  "account_type": "PERSONAL",
  "reason": "1-sentence specific reason why this was flagged as urgent or non-urgent.",
  "summary": "1-2 sentence concise summary detailing what the sender wants or what happened."
}`,
  aiProvider: "cloudflare",
  aiModels: "@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/google/gemma-4-26b-a4b-it,@cf/meta/llama-3.1-8b-instruct,cloudflare/auto",
  aiGatewayId: "",
  aiBaseUrl: "",
  aiApiKey: "",
  aiTemperature: 0.1,
  sensitivity: "balanced",
  maxBodyLength: 2000,
  notifyOnError: true,
  summarize: true,
  includeReason: true,
  includeAccountType: true,
  defaultPriority: 1,
  defaultSound: "siren",
  promptProfile: null,
  cascade: {
    enabled: false,
    lowThreshold: 0.3,
    highThreshold: 0.75,
    escalateCategories: [],
    decisionProvider: "local-decision",
    decisionModel: "heuristic-v1"
  },
  rules: DEFAULT_RULES,
  notificationTargets: []
};

function settingsStorageKey(tenant) {
  return !tenant || isDefaultTenant(tenant) ? "settings" : tenantScopeKey(tenant, "settings");
}

function mergeRules(storedRules = {}) {
  const quiet = storedRules?.quietHours || {};
  return {
    alwaysUrgentSenders: normalizeRuleList(storedRules?.alwaysUrgentSenders),
    neverUrgentSenders: normalizeRuleList(storedRules?.neverUrgentSenders),
    alwaysUrgentConversations: normalizeRuleList(storedRules?.alwaysUrgentConversations),
    ignoreConversations: normalizeRuleList(storedRules?.ignoreConversations),
    urgentKeywords: normalizeRuleList(storedRules?.urgentKeywords),
    ignoreKeywords: normalizeRuleList(storedRules?.ignoreKeywords),
    quietHours: {
      ...DEFAULT_RULES.quietHours,
      ...quiet,
      enabled: Boolean(quiet.enabled),
      timezoneOffsetMinutes: Number.isFinite(Number(quiet.timezoneOffsetMinutes)) ? Number(quiet.timezoneOffsetMinutes) : 0,
      allowPriorityRules: quiet.allowPriorityRules !== false
    }
  };
}

function normalizeCascade(raw) {
  const def = DEFAULT_SETTINGS.cascade;
  if (!raw || typeof raw !== "object") return { ...def, escalateCategories: [] };
  const low = Number(raw.lowThreshold);
  const high = Number(raw.highThreshold);
  return {
    enabled: Boolean(raw.enabled),
    lowThreshold: Number.isFinite(low) ? Math.max(0, Math.min(1, low)) : def.lowThreshold,
    highThreshold: Number.isFinite(high) ? Math.max(0, Math.min(1, high)) : def.highThreshold,
    escalateCategories: normalizeRuleList(raw.escalateCategories),
    decisionProvider: String(raw.decisionProvider || def.decisionProvider).trim() || def.decisionProvider,
    decisionModel: String(raw.decisionModel || def.decisionModel).trim() || def.decisionModel
  };
}

function buildBaseDefaults(env) {
  const envModels = typeof env?.AI_MODELS === "string" && env.AI_MODELS.trim() ? env.AI_MODELS.trim() : null;
  const envGateway = typeof env?.AI_GATEWAY_ID === "string" && env.AI_GATEWAY_ID.trim() ? env.AI_GATEWAY_ID.trim() : null;
  return {
    ...DEFAULT_SETTINGS,
    aiModels: envModels || DEFAULT_SETTINGS.aiModels,
    aiGatewayId: envGateway || DEFAULT_SETTINGS.aiGatewayId,
    cascade: normalizeCascade(),
    rules: mergeRules()
  };
}

function normalizeStoredSettings(env, stored, baseDefaults) {
  const envModels = typeof env?.AI_MODELS === "string" && env.AI_MODELS.trim() ? env.AI_MODELS.trim() : null;
  const envGateway = typeof env?.AI_GATEWAY_ID === "string" && env.AI_GATEWAY_ID.trim() ? env.AI_GATEWAY_ID.trim() : null;
  if (!stored) return baseDefaults;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    aiProvider: stored.aiProvider || env?.AI_PROVIDER || DEFAULT_SETTINGS.aiProvider,
    aiModels: stored.aiModels || envModels || DEFAULT_SETTINGS.aiModels,
    aiGatewayId: stored.aiGatewayId !== undefined ? stored.aiGatewayId : (envGateway || DEFAULT_SETTINGS.aiGatewayId),
    maxBodyLength: Number(stored.maxBodyLength) > 0 ? Number(stored.maxBodyLength) : DEFAULT_SETTINGS.maxBodyLength,
    aiTemperature: Number.isFinite(Number(stored.aiTemperature)) ? Number(stored.aiTemperature) : DEFAULT_SETTINGS.aiTemperature,
    defaultPriority: Number.isFinite(Number(stored.defaultPriority)) ? Number(stored.defaultPriority) : DEFAULT_SETTINGS.defaultPriority,
    notifyOnError: stored.notifyOnError !== false,
    summarize: stored.summarize !== false,
    includeReason: stored.includeReason !== false,
    includeAccountType: stored.includeAccountType !== false,
    promptProfile: stored.promptProfile && typeof stored.promptProfile === "object" ? stored.promptProfile : null,
    cascade: normalizeCascade(stored.cascade),
    rules: mergeRules(stored.rules),
    notificationTargets: Array.isArray(stored.notificationTargets) ? stored.notificationTargets : []
  };
}

export async function getSettings(env, tenant) {
  const store = resolveStore(env);
  const baseDefaults = buildBaseDefaults(env);
  if (!store) return baseDefaults;
  const stored = await store.getJson(settingsStorageKey(tenant));
  const normalized = normalizeStoredSettings(env, stored, baseDefaults);
  return applyOrgPolicyIfPresent(env, tenant, baseDefaults, normalized);
}

export async function saveSettings(env, incoming, tenant) {
  const store = resolveStore(env);
  if (!store) throw new Error("SETTINGS_KV binding not configured");

  const baseDefaults = buildBaseDefaults(env);
  const rawExisting = await store.getJson(settingsStorageKey(tenant));
  const existing = normalizeStoredSettings(env, rawExisting, baseDefaults);
  const merged = {
    ...existing,
    ...incoming,
    cascade: incoming.cascade !== undefined ? normalizeCascade({ ...existing.cascade, ...incoming.cascade }) : existing.cascade,
    rules: incoming.rules !== undefined ? mergeRules({ ...existing.rules, ...incoming.rules }) : existing.rules,
    notificationTargets: incoming.notificationTargets !== undefined
      ? (Array.isArray(incoming.notificationTargets) ? incoming.notificationTargets : existing.notificationTargets)
      : existing.notificationTargets
  };

  await store.putJson(settingsStorageKey(tenant), merged);
  return applyOrgPolicyIfPresent(env, tenant, baseDefaults, merged);
}

export async function resetSettings(env, options = {}) {
  const { keepTargets = false, tenant } = options;
  const store = resolveStore(env);
  if (!store) throw new Error("SETTINGS_KV binding not configured");
  const baseDefaults = buildBaseDefaults(env);
  const rawExisting = await store.getJson(settingsStorageKey(tenant));
  const existing = normalizeStoredSettings(env, rawExisting, baseDefaults);
  const next = {
    ...DEFAULT_SETTINGS,
    promptProfile: null,
    cascade: normalizeCascade(),
    rules: mergeRules(),
    notificationTargets: keepTargets ? existing.notificationTargets : []
  };
  await store.putJson(settingsStorageKey(tenant), next);
  return applyOrgPolicyIfPresent(env, tenant, baseDefaults, next);
}

export async function getNotificationTargets(env, tenant) {
  const settings = await getSettings(env, tenant);
  if (settings.notificationTargets.length > 0) {
    return settings.notificationTargets;
  }
  if (env?.PUSHOVER_APP_TOKEN && env?.PUSHOVER_USER_KEY) {
    return [{ id: "env-pushover", type: "pushover", token: env.PUSHOVER_APP_TOKEN, user: env.PUSHOVER_USER_KEY, enabled: true }];
  }
  return [];
}

function shouldSendToTarget(target, payload) {
  if (target.enabled === false) return false;
  if (Array.isArray(target.accountTypes) && target.accountTypes.length > 0 && payload?.accountType) {
    if (!target.accountTypes.includes(payload.accountType)) return false;
  }
  if (Array.isArray(target.categories) && target.categories.length > 0 && payload?.categoryId) {
    if (!target.categories.includes(payload.categoryId)) return false;
  }
  return true;
}

export async function dispatchNotifications(env, payload, options = {}) {
  const targets = Array.isArray(options.targets)
    ? options.targets
    : await getNotificationTargets(env, options.tenant);
  if (!targets || targets.length === 0) {
    console.log("No notification targets configured");
    return { total: 0, sent: 0, failed: 0, skipped: 0, results: [] };
  }

  const { sendToTarget } = await import("../notifiers/index.js");
  let skipped = 0;
  const activeTargets = targets.filter((target) => {
    const ok = shouldSendToTarget(target, payload);
    if (!ok) skipped++;
    return ok;
  });

  const settled = await Promise.allSettled(
    activeTargets.map((target) => sendToTarget(target, payload))
  );

  let sent = 0;
  let failed = 0;
  const results = settled.map((result, i) => {
    const target = activeTargets[i];
    if (result.status === "fulfilled") {
      sent++;
      return { id: target.id || String(i), type: target.type, status: "sent" };
    }
    failed++;
    console.error(`Notification target ${i} failed:`, result.reason);
    return { id: target.id || String(i), type: target.type, status: "failed", error: result.reason?.message || String(result.reason) };
  });

  return { total: targets.length, sent, failed, skipped, results };
}
