import { handleRequest } from "../app.js";
import { createMemoryStore, resolveStore } from "../core/store.js";

export function createDenoKvStore(kv, options = {}) {
  const prefix = Array.isArray(options.prefix) ? options.prefix : [String(options.prefix || "triage")];
  const keyOf = (key) => [...prefix, String(key)];
  const toExpireIn = (putOptions) => {
    const ttl = Number(putOptions?.expirationTtl);
    return Number.isFinite(ttl) && ttl > 0 ? Math.max(1000, Math.ceil(ttl) * 1000) : undefined;
  };

  return {
    async getJson(key) {
      const entry = await kv.get(keyOf(key));
      if (entry?.value === null || entry?.value === undefined) return null;
      return typeof entry.value === "string" ? JSON.parse(entry.value) : structuredClone(entry.value);
    },
    async putJson(key, value, putOptions) {
      const expireIn = toExpireIn(putOptions);
      await kv.set(keyOf(key), structuredClone(value), expireIn ? { expireIn } : undefined);
    },
    async getText(key) {
      const entry = await kv.get(keyOf(key));
      if (entry?.value === null || entry?.value === undefined) return null;
      return String(entry.value);
    },
    async putText(key, value, putOptions) {
      const expireIn = toExpireIn(putOptions);
      await kv.set(keyOf(key), String(value), expireIn ? { expireIn } : undefined);
    },
    async delete(key) {
      await kv.delete(keyOf(key));
    }
  };
}

function buildDenoEnv(baseEnv, kv) {
  const denoEnv = typeof globalThis.Deno?.env?.toObject === "function" ? globalThis.Deno.env.toObject() : {};
  const merged = { ...denoEnv, ...(baseEnv || {}) };
  if (!merged.SETTINGS_STORE) {
    if (kv) {
      merged.SETTINGS_STORE = createDenoKvStore(kv);
    } else {
      merged.SETTINGS_STORE = resolveStore(merged) || createMemoryStore();
    }
  }
  return merged;
}

export function createDenoHandler(options = {}) {
  const env = buildDenoEnv(options.env, options.kv);
  return (request) => handleRequest(request, env);
}

export async function startDenoServer(options = {}) {
  const deno = globalThis.Deno;
  if (!deno || typeof deno.serve !== "function") {
    throw new Error("startDenoServer requires the Deno runtime");
  }
  const kv = options.kv || (typeof deno.openKv === "function" ? await deno.openKv(options.kvPath) : null);
  const handler = createDenoHandler({ env: options.env, kv });
  const port = Number(options.port ?? deno.env?.get?.("PORT") ?? 8787);
  return deno.serve({ port }, handler);
}
