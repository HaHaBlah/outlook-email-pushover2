import { resolveStore } from "./store.js";

export const DEFAULT_MODELS = [
  "cloudflare/auto",
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  "@cf/google/gemma-4-26b-a4b-it",
  "@cf/meta/llama-3.1-8b-instruct"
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

function generateToken() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "token_" + Math.random().toString(36).substring(2, 15);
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
