import { resolveStore } from "./store.js";
import { normalizeRuleList } from "./rules.js";

export const DEFAULT_RULES = {
  alwaysUrgentSenders: [],
  neverUrgentSenders: [],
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
  aiModels: "cloudflare/auto,@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/google/gemma-4-26b-a4b-it,@cf/meta/llama-3.1-8b-instruct",
  aiGatewayId: "email-triage",
  aiBaseUrl: "",
  aiApiKey: "",
  aiTemperature: 0.1,
  sensitivity: "balanced",
  maxBodyLength: 2000,
  notifyOnError: true,
  includeReason: true,
  includeAccountType: true,
  defaultPriority: 1,
  defaultSound: "siren",
  rules: DEFAULT_RULES,
  notificationTargets: []
};

function mergeRules(storedRules = {}) {
  const quiet = storedRules?.quietHours || {};
  return {
    alwaysUrgentSenders: normalizeRuleList(storedRules?.alwaysUrgentSenders),
    neverUrgentSenders: normalizeRuleList(storedRules?.neverUrgentSenders),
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

export async function getSettings(env) {
  const store = resolveStore(env);
  const envModels = typeof env?.AI_MODELS === "string" && env.AI_MODELS.trim() ? env.AI_MODELS.trim() : null;
  const envGateway = typeof env?.AI_GATEWAY_ID === "string" && env.AI_GATEWAY_ID.trim() ? env.AI_GATEWAY_ID.trim() : null;

  if (!store) {
    return {
      ...DEFAULT_SETTINGS,
      aiModels: envModels || DEFAULT_SETTINGS.aiModels,
      aiGatewayId: envGateway || DEFAULT_SETTINGS.aiGatewayId,
      rules: mergeRules()
    };
  }

  const stored = await store.getJson("settings");
  if (!stored) {
    return {
      ...DEFAULT_SETTINGS,
      aiModels: envModels || DEFAULT_SETTINGS.aiModels,
      aiGatewayId: envGateway || DEFAULT_SETTINGS.aiGatewayId,
      rules: mergeRules()
    };
  }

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
    includeReason: stored.includeReason !== false,
    includeAccountType: stored.includeAccountType !== false,
    rules: mergeRules(stored.rules),
    notificationTargets: Array.isArray(stored.notificationTargets) ? stored.notificationTargets : []
  };
}

export async function saveSettings(env, incoming) {
  const store = resolveStore(env);
  if (!store) throw new Error("SETTINGS_KV binding not configured");

  const existing = await getSettings(env);
  const merged = {
    ...existing,
    ...incoming,
    rules: incoming.rules !== undefined ? mergeRules({ ...existing.rules, ...incoming.rules }) : existing.rules,
    notificationTargets: incoming.notificationTargets !== undefined
      ? (Array.isArray(incoming.notificationTargets) ? incoming.notificationTargets : existing.notificationTargets)
      : existing.notificationTargets
  };

  await store.putJson("settings", merged);
  return merged;
}

export async function resetSettings(env, { keepTargets = false } = {}) {
  const store = resolveStore(env);
  if (!store) throw new Error("SETTINGS_KV binding not configured");
  const existing = await getSettings(env);
  const next = {
    ...DEFAULT_SETTINGS,
    rules: mergeRules(),
    notificationTargets: keepTargets ? existing.notificationTargets : []
  };
  await store.putJson("settings", next);
  return next;
}

export async function getNotificationTargets(env) {
  const settings = await getSettings(env);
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
    return target.accountTypes.includes(payload.accountType);
  }
  return true;
}

export async function dispatchNotifications(env, payload) {
  const targets = await getNotificationTargets(env);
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
