import { handleRequest } from "../app.js";
import { resolveStore } from "../core/store.js";

function buildRuntimeEnv(baseEnv) {
  const processEnv = globalThis.process?.env || {};
  const merged = { ...processEnv, ...(baseEnv || {}) };
  if (!merged.SETTINGS_STORE) {
    const resolved = resolveStore(merged);
    if (resolved) merged.SETTINGS_STORE = resolved;
  }
  return merged;
}

export function createVercelHandler(baseEnv = {}) {
  const env = buildRuntimeEnv(baseEnv);
  return {
    async fetch(request) {
      return handleRequest(request, env);
    }
  };
}

export async function handleVercelRequest(request, baseEnv = {}) {
  const env = buildRuntimeEnv(baseEnv);
  return handleRequest(request, env);
}
