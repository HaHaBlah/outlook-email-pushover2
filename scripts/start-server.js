import { startNodeServer, createFileStore } from "../src/server.js";
import { createMemoryStore, resolveStore } from "../src/core/store.js";
import { createPersistentConversationBuffer } from "../src/core/stores/persistent-buffer.js";
import { createNodeSqliteStore } from "../src/runtimes/sqlite-store.js";
import { dispatchNotifications, getSettings } from "../src/core/settings.js";
import { triageEnvelope } from "../src/core/triage.js";
import { createStoreBackedDedupeStore } from "../src/core/sync-stores.js";

const env = { ...process.env };
const port = Number(env.PORT || 8787);
const dataFile = env.DATA_FILE || "";
const sqliteFile = env.SQLITE_FILE || "";

let store = null;
if (sqliteFile) {
  store = await createNodeSqliteStore(sqliteFile);
} else if (dataFile) {
  store = createFileStore(dataFile);
} else {
  store = resolveStore(env) || createMemoryStore();
}

const runtimeEnv = { ...env, SETTINGS_STORE: store };
const dedupeStore = createStoreBackedDedupeStore(store);
runtimeEnv.DEDUPE_STORE = dedupeStore;

if (env.ENABLE_CONVERSATION_BUFFER === "true" || env.ENABLE_CONVERSATION_BUFFER === "1") {
  runtimeEnv.CONVERSATION_BUFFER = createPersistentConversationBuffer(store, {
    debounceMs: Number(env.BUFFER_DEBOUNCE_MS || 10000),
    maxWaitMs: Number(env.BUFFER_MAX_WAIT_MS || 45000),
    alertCooldownMs: Number(env.BUFFER_ALERT_COOLDOWN_MS || 0),
    onFlush: async (batch) => {
      const settings = await getSettings(runtimeEnv, batch.tenant);
      return triageEnvelope(batch, runtimeEnv, {
        settings,
        tenant: batch.tenant,
        dedupeStore,
        cooldownTracker: runtimeEnv.CONVERSATION_BUFFER,
        dispatchNotifications
      });
    },
    onBypass: async (envelope, { tenant }) => {
      const settings = await getSettings(runtimeEnv, tenant);
      return triageEnvelope(envelope, runtimeEnv, {
        settings,
        tenant,
        dedupeStore,
        dispatchNotifications
      });
    }
  });
}

const server = await startNodeServer({ port, env: runtimeEnv });
console.log(`Email triage server listening on http://localhost:${port}`);

const shutdown = async () => {
  try {
    if (runtimeEnv.CONVERSATION_BUFFER) {
      await runtimeEnv.CONVERSATION_BUFFER.flushAll("shutdown");
      runtimeEnv.CONVERSATION_BUFFER.dispose();
    }
    if (typeof store.close === "function") store.close();
  } finally {
    server.close(() => process.exit(0));
  }
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
