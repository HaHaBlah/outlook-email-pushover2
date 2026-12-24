function resolveTtlSeconds(options) {
  const ttl = Number(options?.expirationTtl);
  if (Number.isFinite(ttl) && ttl > 0) {
    return Math.max(1, Math.ceil(ttl));
  }
  return null;
}

export function createUpstashStore(options = {}) {
  const baseUrl = String(options.url || "").trim().replace(/\/+$/, "");
  const token = String(options.token || "").trim();
  const prefix = String(options.prefix || "");
  const fetchImpl = options.fetch || globalThis.fetch;

  if (!baseUrl) throw new Error("createUpstashStore: url is required");
  if (!token) throw new Error("createUpstashStore: token is required");
  if (typeof fetchImpl !== "function") throw new Error("createUpstashStore: fetch implementation is required");

  const fullKey = (key) => `${prefix}${key}`;

  const exec = async (command) => {
    const res = await fetchImpl(baseUrl, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(command)
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`Upstash invalid JSON response (${res.status}): ${text.slice(0, 120)}`);
    }
    if (!res.ok || data?.error) {
      throw new Error(`Upstash error (${res.status}): ${data?.error || text.slice(0, 120)}`);
    }
    return data.result;
  };

  return {
    async getJson(key) {
      const raw = await exec(["GET", fullKey(key)]);
      if (raw === null || raw === undefined) return null;
      return typeof raw === "string" ? JSON.parse(raw) : structuredClone(raw);
    },
    async putJson(key, value, putOptions) {
      const serialized = JSON.stringify(value);
      const ttl = resolveTtlSeconds(putOptions);
      if (ttl !== null) {
        await exec(["SET", fullKey(key), serialized, "EX", String(ttl)]);
      } else {
        await exec(["SET", fullKey(key), serialized]);
      }
    },
    async getText(key) {
      const raw = await exec(["GET", fullKey(key)]);
      if (raw === null || raw === undefined) return null;
      return String(raw);
    },
    async putText(key, value, putOptions) {
      const ttl = resolveTtlSeconds(putOptions);
      if (ttl !== null) {
        await exec(["SET", fullKey(key), String(value), "EX", String(ttl)]);
      } else {
        await exec(["SET", fullKey(key), String(value)]);
      }
    },
    async delete(key) {
      await exec(["DEL", fullKey(key)]);
    }
  };
}
