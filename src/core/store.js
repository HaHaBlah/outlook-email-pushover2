export function createKvStore(kv) {
  return {
    async getJson(key) {
      return kv.get(key, "json");
    },
    async putJson(key, value) {
      await kv.put(key, JSON.stringify(value));
    },
    async getText(key) {
      return kv.get(key);
    },
    async putText(key, value) {
      await kv.put(key, value);
    }
  };
}

export function createMemoryStore(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    async getJson(key) {
      const val = data.get(key);
      if (val === undefined) return null;
      return typeof val === "string" ? JSON.parse(val) : structuredClone(val);
    },
    async putJson(key, value) {
      data.set(key, structuredClone(value));
    },
    async getText(key) {
      const val = data.get(key);
      return val === undefined ? null : String(val);
    },
    async putText(key, value) {
      data.set(key, String(value));
    }
  };
}

export function resolveStore(env) {
  if (!env) return null;
  if (env.SETTINGS_STORE) return env.SETTINGS_STORE;
  if (env.SETTINGS_KV) return createKvStore(env.SETTINGS_KV);
  return null;
}
