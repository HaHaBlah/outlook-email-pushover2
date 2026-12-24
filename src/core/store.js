import { createUpstashStore } from "./stores/upstash.js";
import { createSqlStore } from "./stores/sql.js";

function resolveKvPutOptions(options) {
  const ttl = Number(options?.expirationTtl);
  if (Number.isFinite(ttl) && ttl > 0) {
    return { expirationTtl: Math.max(60, Math.ceil(ttl)) };
  }
  return undefined;
}

export function createKvStore(kv) {
  return {
    async getJson(key) {
      return kv.get(key, "json");
    },
    async putJson(key, value, options) {
      const kvOptions = resolveKvPutOptions(options);
      const serialized = JSON.stringify(value);
      if (kvOptions) {
        await kv.put(key, serialized, kvOptions);
      } else {
        await kv.put(key, serialized);
      }
    },
    async getText(key) {
      return kv.get(key);
    },
    async putText(key, value, options) {
      const kvOptions = resolveKvPutOptions(options);
      if (kvOptions) {
        await kv.put(key, value, kvOptions);
      } else {
        await kv.put(key, value);
      }
    },
    async delete(key) {
      if (typeof kv.delete === "function") {
        await kv.delete(key);
      }
    }
  };
}

export function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  const expirations = new Map();

  const isExpired = (key) => {
    const expiresAt = expirations.get(key);
    if (expiresAt === undefined) return false;
    if (Date.now() >= expiresAt) {
      data.delete(key);
      expirations.delete(key);
      return true;
    }
    return false;
  };

  const setExpiry = (key, options) => {
    const ttl = Number(options?.expirationTtl);
    if (Number.isFinite(ttl) && ttl > 0) {
      expirations.set(key, Date.now() + ttl * 1000);
    } else {
      expirations.delete(key);
    }
  };

  return {
    async getJson(key) {
      if (isExpired(key)) return null;
      const val = data.get(key);
      if (val === undefined) return null;
      return typeof val === "string" ? JSON.parse(val) : structuredClone(val);
    },
    async putJson(key, value, options) {
      data.set(key, structuredClone(value));
      setExpiry(key, options);
    },
    async getText(key) {
      if (isExpired(key)) return null;
      const val = data.get(key);
      return val === undefined ? null : String(val);
    },
    async putText(key, value, options) {
      data.set(key, String(value));
      setExpiry(key, options);
    },
    async delete(key) {
      data.delete(key);
      expirations.delete(key);
    }
  };
}

export { createUpstashStore, createSqlStore };

export function resolveStore(env) {
  if (!env) return null;
  if (env.SETTINGS_STORE) return env.SETTINGS_STORE;
  if (env.SETTINGS_KV) return createKvStore(env.SETTINGS_KV);
  if (env.SETTINGS_DB) return createSqlStore(env.SETTINGS_DB);
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return createUpstashStore({
      url: env.UPSTASH_REDIS_REST_URL,
      token: env.UPSTASH_REDIS_REST_TOKEN,
      prefix: env.UPSTASH_REDIS_PREFIX || ""
    });
  }
  return null;
}
