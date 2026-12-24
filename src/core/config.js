import { resolveStore } from "./store.js";

export const DEFAULT_MODELS = [
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/meta/llama-3.1-8b-instruct",
  "cloudflare/auto"
];

export const VALID_ACCOUNT_TYPES = new Set(["PERSONAL", "WORK", "AUTOMATED", "OTHER"]);

export const TRIAGE_SCHEMA = {
  type: "object",
  properties: {
    is_urgent: {
      type: "boolean",
      description: "Whether the email requires an immediate mobile push notification."
    },
    account_type: {
      type: "string",
      enum: ["PERSONAL", "WORK", "AUTOMATED", "OTHER"],
      description: "Category of the incoming email."
    },
    reason: {
      type: "string",
      description: "1-sentence specific reason why this was flagged as urgent or non-urgent."
    },
    summary: {
      type: "string",
      description: "1-2 sentence concise summary detailing what the sender wants or what happened."
    }
  },
  required: ["is_urgent", "account_type", "reason", "summary"],
  additionalProperties: false
};

export const TRIAGE_SCHEMA_NO_SUMMARY = {
  type: "object",
  properties: {
    is_urgent: TRIAGE_SCHEMA.properties.is_urgent,
    account_type: TRIAGE_SCHEMA.properties.account_type,
    reason: TRIAGE_SCHEMA.properties.reason
  },
  required: ["is_urgent", "account_type", "reason"],
  additionalProperties: false
};

const CATEGORIZED_PROPERTIES = {
  priority: {
    type: "integer",
    minimum: 0,
    maximum: 3,
    description: "Numeric urgency tier (0 ignore, 1 low, 2 normal/work, 3 critical)."
  },
  category_id: {
    type: "string",
    description: "Matched category id from the triage profile."
  },
  confidence: {
    type: "number",
    minimum: 0,
    maximum: 1,
    description: "Model confidence score between 0 and 1."
  }
};

export const TRIAGE_SCHEMA_CATEGORIZED = {
  type: "object",
  properties: {
    ...TRIAGE_SCHEMA.properties,
    ...CATEGORIZED_PROPERTIES
  },
  required: ["is_urgent", "account_type", "reason", "summary"],
  additionalProperties: false
};

export const TRIAGE_SCHEMA_CATEGORIZED_NO_SUMMARY = {
  type: "object",
  properties: {
    ...TRIAGE_SCHEMA_NO_SUMMARY.properties,
    ...CATEGORIZED_PROPERTIES
  },
  required: ["is_urgent", "account_type", "reason"],
  additionalProperties: false
};

export function getTriageSchema(summarize = true, options = {}) {
  if (options?.categorized === true) {
    return summarize === false ? TRIAGE_SCHEMA_CATEGORIZED_NO_SUMMARY : TRIAGE_SCHEMA_CATEGORIZED;
  }
  return summarize === false ? TRIAGE_SCHEMA_NO_SUMMARY : TRIAGE_SCHEMA;
}

function generateToken() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  throw new Error("Cryptographically secure random generator is unavailable");
}

const initLocks = new WeakMap();

async function withInitLock(lockKey, fn) {
  if (!lockKey || (typeof lockKey !== "object" && typeof lockKey !== "function")) {
    return fn();
  }
  const previous = initLocks.get(lockKey) || Promise.resolve();
  let release = () => {};
  const current = new Promise((resolve) => { release = () => resolve(undefined); });
  const chain = previous.then(() => current, () => current);
  initLocks.set(lockKey, chain);
  await previous.catch(() => {});
  try {
    return await fn();
  } finally {
    release();
    if (initLocks.get(lockKey) === chain) {
      initLocks.delete(lockKey);
    }
  }
}

export async function getExistingToken(env, key) {
  if (env?.[key]) return env[key];
  const store = resolveStore(env);
  if (!store) return null;
  return store.getText(key);
}

export async function isSetupPending(env) {
  if (env?.ADMIN_TOKEN || env?.AUTH_PROVIDER) return false;
  const store = resolveStore(env);
  if (!store) return false;
  const existingToken = await store.getText("ADMIN_TOKEN");
  if (existingToken) return false;
  const existingSettings = await store.getJson("settings");
  return !existingSettings;
}

export async function setInitialToken(env, key, value) {
  if (env?.[key]) throw new Error(`${key} is already set via environment`);
  const store = resolveStore(env);
  if (!store) throw new Error("Settings store not configured");
  const lockKey = env?.SETTINGS_STORE || env?.SETTINGS_KV || env?.SETTINGS_DB || env;
  return withInitLock(lockKey, async () => {
    const existing = await store.getText(key);
    if (existing) throw new Error(`${key} is already initialized`);
    const nextToken = value ? String(value) : generateToken();
    await store.putText(key, nextToken);
    return nextToken;
  });
}

export async function getOrInitToken(env, key) {
  if (env?.[key]) return env[key];
  const store = resolveStore(env);
  if (!store) return null;
  const existing = await store.getText(key);
  if (existing) return existing;
  const newToken = generateToken();
  await store.putText(key, newToken);
  return newToken;
}

export async function rotateToken(env, key) {
  const store = resolveStore(env);
  if (!store) throw new Error("Settings store not configured");
  const newToken = generateToken();
  await store.putText(key, newToken);
  return newToken;
}

export function parseModelList(value) {
  if (Array.isArray(value)) {
    return value.map((m) => String(m).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(",").map((m) => m.trim()).filter(Boolean);
  }
  return [];
}

export function getConfiguredModels(env, settings = null) {
  const fromSettings = parseModelList(settings?.aiModels);
  if (fromSettings.length > 0) return fromSettings;
  const fromEnv = parseModelList(env?.AI_MODELS);
  if (fromEnv.length > 0) return fromEnv;
  return DEFAULT_MODELS;
}
