import { resolveTenantContext } from "../core/context.js";
import { normalizeEnvelope } from "../core/envelope.js";
import { triageEnvelope } from "../core/triage.js";

export function createConnectorHealth() {
  const state = { status: "idle", connected: false, lastEventAt: null, lastError: null, processedCount: 0, errorCount: 0 };
  return {
    setConnected(connected) {
      state.connected = Boolean(connected);
      state.status = connected ? "connected" : "stopped";
    },
    recordEvent(atMs = Date.now()) {
      state.processedCount++;
      state.lastEventAt = new Date(atMs).toISOString();
    },
    recordError(err) {
      state.errorCount++;
      state.lastError = String(err?.message || err);
    },
    snapshot() { return { ...state }; }
  };
}

export function createWebhookRelay(options = {}) {
  const ingestUrl = String(options.ingestUrl || "").trim();
  const ingestToken = String(options.ingestToken || "").trim();
  const fetchImpl = options.fetch || globalThis.fetch;
  if (!ingestUrl) throw new Error("createWebhookRelay: ingestUrl is required");
  if (!ingestToken) throw new Error("createWebhookRelay: ingestToken is required");

  return {
    async send(envelope, extra = {}) {
      const res = await fetchImpl(ingestUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Ingest-Token": ingestToken
        },
        body: JSON.stringify(extra.tenant ? { envelope, tenant: extra.tenant } : envelope)
      });
      if (!res.ok) {
        throw new Error(`Relay failed (${res.status}): ${await res.text()}`);
      }
      return res.json();
    }
  };
}

export function createConnectorRunner(options = {}) {
  const {
    source,
    buffer = null,
    dedupeStore = null,
    cursorStore = null,
    triageFn = triageEnvelope,
    dispatchNotifications,
    env = {},
    settings = null,
    onError = null
  } = options;
  if (!source) throw new Error("createConnectorRunner: source is required");
  const tenant = resolveTenantContext(options.tenant);
  const health = createConnectorHealth();

  const processEnvelope = async (rawEnvelope, cursor = null) => {
    const envelope = normalizeEnvelope(rawEnvelope, { maxBodyLength: settings?.maxBodyLength });
    let dedupeScope = null;
    if (dedupeStore && envelope.messageId) {
      const candidateScope = { tenant, accountId: envelope.accountId, messageId: envelope.messageId };
      const isDup = await dedupeStore.checkAndMark(candidateScope);
      if (isDup) return { action: "deduplicated", messageId: envelope.messageId };
      dedupeScope = candidateScope;
    }
    let outcome;
    try {
      if (buffer && envelope.source.kind !== "email" && envelope.batchMode !== "immediate") {
        outcome = await buffer.ingest(envelope, { tenant, settings });
      } else {
        outcome = await triageFn(envelope, env, { tenant, settings, dispatchNotifications });
      }
    } catch (err) {
      if (dedupeScope && typeof dedupeStore?.delete === "function") {
        try { await dedupeStore.delete(dedupeScope); } catch { void 0; }
      }
      throw err;
    }
    if (cursorStore && cursor) {
      await cursorStore.setCursor({ tenant, provider: envelope.source.provider, accountId: envelope.accountId }, cursor);
    }
    health.recordEvent();
    return outcome;
  };

  return {
    health,
    processEnvelope,
    async handleError(err, context) {
      health.recordError(err);
      if (typeof onError === "function") await onError(err, context);
    },
    async start() {
      health.setConnected(true);
      if (typeof source.start === "function") {
        await source.start((envelope, meta) => processEnvelope(envelope, meta?.cursor).catch((err) => this.handleError(err, meta)));
      }
    },
    async stop() {
      if (typeof source.stop === "function") await source.stop();
      health.setConnected(false);
    }
  };
}
