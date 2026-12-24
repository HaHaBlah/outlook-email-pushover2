import { resolveTenantContext, tenantScopeKey } from "../context.js";
import { normalizeEnvelope } from "../envelope.js";
import { evaluatePreRules, matchesConversationPattern, matchesSenderPattern } from "../rules.js";
import { DEFAULT_BUFFER_CONFIG, evaluateStructuralFilter, resolveBatchMode } from "../conversation-buffer.js";

function emptyState(tenant, envelope) {
  return {
    tenant, accountId: envelope.accountId, source: { ...envelope.source },
    conversation: { ...envelope.conversation }, pending: [], context: [],
    recentArrivalTimes: [], firstPendingAt: null, nextFlushAt: null, lastAlertedAt: null, lastAlertPriority: null
  };
}
function isEmptyContent(envelope) {
  return !String(envelope?.bodyText || "").trim() && !(envelope?.attachmentsMeta?.length > 0) && !(envelope?.signals?.attachmentTypes?.length > 0);
}
function mergeAlertMeta(target, candidate) {
  if (!candidate || candidate.lastAlertedAt === null || candidate.lastAlertedAt === undefined) return;
  if (target.lastAlertedAt === null || candidate.lastAlertedAt >= target.lastAlertedAt) {
    target.lastAlertedAt = candidate.lastAlertedAt;
    target.lastAlertPriority = candidate.lastAlertPriority;
  }
}

export function createPersistentConversationBuffer(stateStore, options = {}) {
  if (!stateStore) throw new Error("StateStore is required for createPersistentConversationBuffer");
  const config = { ...DEFAULT_BUFFER_CONFIG, ...options };
  const keyPrefix = String(options.keyPrefix || "buffer");
  const indexKey = `${keyPrefix}:index`;
  const stateKey = (key) => `${keyPrefix}:state:${key}`;
  const onFlush = typeof options.onFlush === "function" ? options.onFlush : null;
  const onFlushError = typeof options.onFlushError === "function" ? options.onFlushError : null;
  const onBypass = typeof options.onBypass === "function" ? options.onBypass : null;
  const defaultSettings = options.settings || null;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const schedule = typeof options.schedule === "function" ? options.schedule : (fn, ms) => setTimeout(fn, ms);
  const cancel = typeof options.cancel === "function" ? options.cancel : (id) => clearTimeout(id);
  const timers = new Map(), cache = new Map(), knownIndexKeys = new Set();
  const activeFlushes = new Map(), pendingAlerts = new Map(), locks = new Map();

  const clearTimer = (key) => { const id = timers.get(key); if (id !== undefined) { cancel(id); timers.delete(key); } };
  const withLock = (key, fn) => {
    const prev = locks.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    locks.set(key, next.finally(() => { if (locks.get(key) === next) locks.delete(key); }));
    return next;
  };
  const readIndex = async () => { const list = await stateStore.getJson(indexKey); return Array.isArray(list) ? list : []; };
  const addToIndex = async (key) => {
    if (knownIndexKeys.has(key)) return;
    await withLock("__index__", async () => {
      const list = await readIndex();
      if (!list.includes(key)) { list.push(key); await stateStore.putJson(indexKey, list); }
      knownIndexKeys.add(key);
    });
  };
  const removeFromIndex = async (key) => {
    knownIndexKeys.delete(key);
    await withLock("__index__", async () => {
      const list = await readIndex();
      const next = list.filter((item) => item !== key);
      if (next.length !== list.length) await stateStore.putJson(indexKey, next);
    });
  };
  const loadState = async (key) => {
    const stored = await stateStore.getJson(stateKey(key));
    if (stored && typeof stored === "object") { cache.set(key, stored); return stored; }
    return cache.get(key) || null;
  };
  const saveState = async (key, state) => {
    mergeAlertMeta(state, pendingAlerts.get(key));
    cache.set(key, state);
    await stateStore.putJson(stateKey(key), state);
    await addToIndex(key);
  };

  const flush = async (key, { reason = "manual" } = {}) => {
    const prepared = await withLock(key, async () => {
      const state = await loadState(key);
      if (!state || !Array.isArray(state.pending) || state.pending.length === 0) return null;
      clearTimer(key);
      const currentMs = now();
      const ttlMs = Number(config.contextTtlMs);
      if (Number.isFinite(ttlMs) && ttlMs > 0) state.context = (state.context || []).filter((item) => currentMs - item.bufferedAt <= ttlMs);
      const prevFirstPendingAt = state.firstPendingAt;
      const messages = state.pending.splice(0, state.pending.length);
      const contextMessages = (state.context || []).map(({ bufferedAt: _bufferedAt, ...msg }) => msg);
      state.firstPendingAt = null;
      state.nextFlushAt = null;
      await saveState(key, state);
      return {
        currentMs, prevFirstPendingAt, messages, state,
        batch: {
          kind: "batch", key, tenant: { ...state.tenant }, accountId: state.accountId,
          source: { ...state.source }, conversation: { ...state.conversation },
          messages, contextMessages, reason, flushedAt: new Date(currentMs).toISOString()
        }
      };
    });
    if (!prepared) return null;
    const { currentMs, prevFirstPendingAt, messages, state, batch } = prepared;
    activeFlushes.set(key, (activeFlushes.get(key) || 0) + 1);
    let result;
    try {
      result = onFlush ? await onFlush(batch) : undefined;
    } catch (err) {
      await withLock(key, async () => {
        const latest = (await loadState(key)) || state;
        latest.pending = [...messages, ...(latest.pending || [])];
        if (latest.firstPendingAt === null) latest.firstPendingAt = prevFirstPendingAt ?? currentMs;
        mergeAlertMeta(latest, pendingAlerts.get(key));
        await saveState(key, latest);
      });
      throw err;
    } finally {
      const nextCount = (activeFlushes.get(key) || 1) - 1;
      if (nextCount <= 0) activeFlushes.delete(key);
      else activeFlushes.set(key, nextCount);
    }
    await withLock(key, async () => {
      const latest = (await loadState(key)) || state;
      mergeAlertMeta(latest, pendingAlerts.get(key));
      pendingAlerts.delete(key);
      latest.context = [...(latest.context || []), ...messages.map((msg) => ({ ...msg, bufferedAt: currentMs }))];
      const maxCtx = Math.max(0, Number(config.maxContextMessages) || 0);
      if (latest.context.length > maxCtx) latest.context = maxCtx === 0 ? [] : latest.context.slice(-maxCtx);
      await saveState(key, latest);
    });
    return { batch, result };
  };

  const ingest = async (rawEnvelope, ingestOptions = {}) => {
    const effectiveSettings = ingestOptions.settings || defaultSettings;
    const tenant = resolveTenantContext(ingestOptions.tenant || rawEnvelope?.tenant);
    const envelope = normalizeEnvelope(rawEnvelope, { maxBodyLength: effectiveSettings?.maxBodyLength });
    const key = tenantScopeKey(tenant, "conv", envelope.accountId, envelope.conversation.id);
    if (resolveBatchMode(envelope, config) === "immediate") {
      return { action: "bypass", key, envelope, result: onBypass ? await onBypass(envelope, { key, tenant }) : undefined };
    }
    const outcome = await withLock(key, async () => {
      const currentMs = now();
      const existingState = await loadState(key);
      const isCountable = config.burstThreshold > 0 && (envelope.conversation.type === "group" || envelope.conversation.type === "channel")
        && !(config.dropSystemEvents !== false && envelope.signals?.isSystemEvent) && !(config.dropEmptyMessages !== false && isEmptyContent(envelope));
      const preWindowMs = Number(config.burstWindowMs) > 0 ? Number(config.burstWindowMs) : DEFAULT_BUFFER_CONFIG.burstWindowMs;
      const previewState = isCountable
        ? { recentArrivalTimes: [...(existingState?.recentArrivalTimes || []).filter((ts) => currentMs - ts <= preWindowMs), currentMs] }
        : existingState;
      const filter = evaluateStructuralFilter(envelope, config, effectiveSettings, previewState, currentMs);
      if (filter.drop) {
        if (filter.reason === "unmentioned_group" && isCountable) {
          const tracked = existingState || emptyState(tenant, envelope);
          tracked.recentArrivalTimes = previewState.recentArrivalTimes;
          await saveState(key, tracked);
        }
        return { action: "dropped", key, reason: filter.reason, envelope };
      }
      const isVip = Boolean(matchesSenderPattern(envelope.sender, effectiveSettings?.rules?.alwaysUrgentSenders));
      const isDirect = Boolean(filter.directTrigger || isVip || matchesConversationPattern(envelope.conversation, effectiveSettings?.rules?.alwaysUrgentConversations));
      const ruleSettings = effectiveSettings && config.allowMentionsInMuted && isDirect
        ? { ...effectiveSettings, rules: { ...(effectiveSettings.rules || {}), ignoreConversations: [] } } : effectiveSettings;
      const ruleVerdict = evaluatePreRules(envelope, ruleSettings);
      if (ruleVerdict && ruleVerdict.is_urgent === false) return { action: "ignored", key, reason: ruleVerdict._ruleMatch?.rule || "rule", ruleVerdict, envelope };
      const state = existingState || emptyState(tenant, envelope);
      state.conversation = { ...state.conversation, ...envelope.conversation };
      if (isCountable) state.recentArrivalTimes = previewState.recentArrivalTimes;
      state.pending.push(envelope);
      if (state.firstPendingAt === null) state.firstPendingAt = currentMs;
      if (ruleVerdict?.is_urgent === true) { await saveState(key, state); return { flushReason: "urgent_fast_path", ruleVerdict }; }
      if (state.pending.length >= Math.max(1, Number(config.maxBatchSize) || 1)) { await saveState(key, state); return { flushReason: "max_batch_size" }; }
      const maxWaitDeadline = state.firstPendingAt + Math.max(0, Number(config.maxWaitMs) || 0);
      state.nextFlushAt = Math.min(currentMs + Math.max(0, Number(config.debounceMs) || 0), maxWaitDeadline);
      const flushReason = state.nextFlushAt === maxWaitDeadline ? "max_wait" : "debounce";
      await saveState(key, state);
      if (config.autoSchedule !== false) {
        clearTimer(key);
        timers.set(key, schedule(() => {
          Promise.resolve(flush(key, { reason: flushReason })).catch((err) => {
            if (onFlushError) onFlushError(err, { key, reason: flushReason });
            else console.error("PersistentConversationBuffer auto-flush failed:", err);
          });
        }, Math.max(0, state.nextFlushAt - currentMs)));
      }
      return { action: "buffered", key, pendingCount: state.pending.length, nextFlushAt: state.nextFlushAt };
    });
    if (outcome.flushReason) {
      return { action: "flushed", key, reason: outcome.flushReason, ...(outcome.ruleVerdict ? { ruleVerdict: outcome.ruleVerdict } : {}), ...(await flush(key, { reason: outcome.flushReason })) };
    }
    return outcome;
  };

  return {
    ingest, flush,
    async flushDue(atMs = now()) {
      const out = [];
      for (const key of await readIndex()) {
        const state = await loadState(key);
        if (state && state.pending?.length > 0 && state.nextFlushAt !== null && state.nextFlushAt <= atMs) { const item = await flush(key, { reason: "due" }); if (item) out.push(item); }
      }
      return out;
    },
    async flushAll(reason = "manual") {
      const out = [];
      for (const key of await readIndex()) {
        const state = await loadState(key);
        if (state && state.pending?.length > 0) { const item = await flush(key, { reason }); if (item) out.push(item); }
      }
      return out;
    },
    shouldSuppressAlert(key, priority = 0, atMs = now()) {
      const state = cache.get(key), pending = pendingAlerts.get(key);
      const lastAlertedAt = pending?.lastAlertedAt ?? state?.lastAlertedAt ?? null;
      const lastAlertPriority = pending?.lastAlertPriority ?? state?.lastAlertPriority ?? null;
      const cooldownMs = Number(config.alertCooldownMs) || 0;
      if (cooldownMs <= 0 || lastAlertedAt === null || atMs - lastAlertedAt >= cooldownMs) return { suppressed: false, escalated: false, lastAlertedAt, lastAlertPriority };
      const escalated = Number(priority) > Number(lastAlertPriority ?? -1);
      return { suppressed: !escalated, escalated, lastAlertedAt, lastAlertPriority };
    },
    recordAlert(key, priority = 0, atMs = now()) {
      const meta = { lastAlertedAt: atMs, lastAlertPriority: Number(priority) || 0 };
      pendingAlerts.set(key, meta);
      const state = cache.get(key);
      if (state) mergeAlertMeta(state, meta);
      if (!activeFlushes.has(key)) {
        void withLock(key, async () => {
          const latest = await loadState(key);
          if (!latest) return;
          mergeAlertMeta(latest, pendingAlerts.get(key));
          pendingAlerts.delete(key);
          await saveState(key, latest);
        }).catch((err) => console.error("Failed to persist alert cooldown:", err));
      }
    },
    async getState(key) { const state = await loadState(key); return state ? structuredClone(state) : null; },
    async clear(key) {
      await withLock(key, async () => { clearTimer(key); cache.delete(key); pendingAlerts.delete(key); if (typeof stateStore.delete === "function") await stateStore.delete(stateKey(key)); });
      await removeFromIndex(key);
    },
    dispose() { for (const key of timers.keys()) clearTimer(key); timers.clear(); }
  };
}
