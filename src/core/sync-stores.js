import { tenantScopeKey } from "./context.js";

const DEFAULT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;

export function buildDedupeKey(scope) {
  if (typeof scope === "string") return scope;
  const accountId = scope?.accountId || "default";
  const messageId = scope?.messageId || "";
  return tenantScopeKey(scope?.tenant, "dedupe", accountId, messageId);
}

export function buildCursorKey(scope) {
  if (typeof scope === "string") return scope;
  const provider = scope?.provider || "default";
  const accountId = scope?.accountId || "default";
  return tenantScopeKey(scope?.tenant, "cursor", provider, accountId);
}

function resolveTtlMs(ttlMs, defaultTtlMs) {
  const candidate = Number(ttlMs);
  if (Number.isFinite(candidate) && candidate > 0) return candidate;
  return defaultTtlMs;
}

export function createMemoryDedupeStore({ defaultTtlMs = DEFAULT_DEDUPE_TTL_MS, now = () => Date.now() } = {}) {
  const entries = new Map();

  const prune = () => {
    const current = now();
    for (const [key, expiresAt] of entries.entries()) {
      if (current >= expiresAt) {
        entries.delete(key);
      }
    }
  };

  return {
    async has(scope) {
      const key = buildDedupeKey(scope);
      const expiresAt = entries.get(key);
      if (expiresAt === undefined) return false;
      if (now() >= expiresAt) {
        entries.delete(key);
        return false;
      }
      return true;
    },
    async mark(scope, ttlMs) {
      const key = buildDedupeKey(scope);
      entries.set(key, now() + resolveTtlMs(ttlMs, defaultTtlMs));
    },
    async checkAndMark(scope, ttlMs) {
      const key = buildDedupeKey(scope);
      const current = now();
      const expiresAt = entries.get(key);
      if (expiresAt !== undefined && current < expiresAt) {
        return true;
      }
      entries.set(key, current + resolveTtlMs(ttlMs, defaultTtlMs));
      return false;
    },
    async delete(scope) {
      entries.delete(buildDedupeKey(scope));
    },
    prune
  };
}

export function createStoreBackedDedupeStore(stateStore, { defaultTtlMs = DEFAULT_DEDUPE_TTL_MS, now = () => Date.now() } = {}) {
  if (!stateStore) throw new Error("StateStore is required for createStoreBackedDedupeStore");

  const readValid = async (key) => {
    const rec = await stateStore.getJson(key);
    if (!rec || !Number.isFinite(Number(rec.expiresAt))) return null;
    if (now() >= Number(rec.expiresAt)) {
      if (typeof stateStore.delete === "function") {
        await stateStore.delete(key);
      }
      return null;
    }
    return rec;
  };

  const writeRecord = async (key, ttlMs) => {
    const effectiveTtlMs = resolveTtlMs(ttlMs, defaultTtlMs);
    const seenAt = now();
    const record = { seenAt, expiresAt: seenAt + effectiveTtlMs };
    const expirationTtl = Math.max(60, Math.ceil(effectiveTtlMs / 1000));
    await stateStore.putJson(key, record, { expirationTtl });
  };

  return {
    async has(scope) {
      return Boolean(await readValid(buildDedupeKey(scope)));
    },
    async mark(scope, ttlMs) {
      await writeRecord(buildDedupeKey(scope), ttlMs);
    },
    async checkAndMark(scope, ttlMs) {
      const key = buildDedupeKey(scope);
      const existing = await readValid(key);
      if (existing) return true;
      await writeRecord(key, ttlMs);
      return false;
    },
    async delete(scope) {
      if (typeof stateStore.delete === "function") {
        await stateStore.delete(buildDedupeKey(scope));
      }
    }
  };
}

export function createMemorySyncCursorStore({ now = () => Date.now() } = {}) {
  const cursors = new Map();

  return {
    async getCursor(scope) {
      const value = cursors.get(buildCursorKey(scope));
      return value === undefined ? null : structuredClone(value);
    },
    async setCursor(scope, cursor) {
      const next = {
        ...(cursor && typeof cursor === "object" ? cursor : { value: cursor }),
        updatedAt: new Date(now()).toISOString()
      };
      cursors.set(buildCursorKey(scope), structuredClone(next));
      return next;
    },
    async deleteCursor(scope) {
      cursors.delete(buildCursorKey(scope));
    }
  };
}

export function createStoreBackedSyncCursorStore(stateStore, { now = () => Date.now() } = {}) {
  if (!stateStore) throw new Error("StateStore is required for createStoreBackedSyncCursorStore");

  return {
    async getCursor(scope) {
      return stateStore.getJson(buildCursorKey(scope));
    },
    async setCursor(scope, cursor) {
      const next = {
        ...(cursor && typeof cursor === "object" ? cursor : { value: cursor }),
        updatedAt: new Date(now()).toISOString()
      };
      await stateStore.putJson(buildCursorKey(scope), next);
      return next;
    },
    async deleteCursor(scope) {
      if (typeof stateStore.delete === "function") {
        await stateStore.delete(buildCursorKey(scope));
      }
    }
  };
}
