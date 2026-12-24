import { resolveTenantContext, tenantScopeKey } from "./context.js";
import { normalizeEnvelope } from "./envelope.js";
import { evaluatePreRules, matchesConversationPattern, matchesSenderPattern } from "./rules.js";

export const DEFAULT_BUFFER_CONFIG = {
  debounceMs: 10000, maxWaitMs: 45000, maxBatchSize: 20, maxContextMessages: 15,
  contextTtlMs: 20 * 60 * 1000, alertCooldownMs: 0, bufferedKinds: ["chat"],
  dropSystemEvents: true, dropEmptyMessages: true, ignoreUnmentionedGroupMessages: false,
  allowMentionsInMuted: false, burstThreshold: 0, burstWindowMs: 60000,
  mutedConversationIds: [], autoSchedule: true
};

export function resolveBatchMode(envelope, config = DEFAULT_BUFFER_CONFIG) {
  if (envelope?.batchMode === "immediate" || envelope?.batchMode === "buffered") return envelope.batchMode;
  const kind = envelope?.source?.kind || "email";
  if (kind === "email") return "immediate";
  const bufferedKinds = Array.isArray(config?.bufferedKinds) ? config.bufferedKinds : DEFAULT_BUFFER_CONFIG.bufferedKinds;
  return bufferedKinds.includes(kind) ? "buffered" : "immediate";
}

function isEmptyContent(envelope) {
  return !String(envelope?.bodyText || "").trim()
    && !(Array.isArray(envelope?.attachmentsMeta) && envelope.attachmentsMeta.length > 0)
    && !(Array.isArray(envelope?.signals?.attachmentTypes) && envelope.signals.attachmentTypes.length > 0);
}

export function evaluateStructuralFilter(envelope, configInput = {}, settings = null, state = null, nowMs = Date.now()) {
  const config = { ...DEFAULT_BUFFER_CONFIG, ...configInput };
  if (config.dropSystemEvents !== false && envelope?.signals?.isSystemEvent) {
    return { drop: true, reason: "system_event", directTrigger: false };
  }
  if (config.dropEmptyMessages !== false && isEmptyContent(envelope)) {
    return { drop: true, reason: "empty_message", directTrigger: false };
  }

  const isVip = Boolean(matchesSenderPattern(envelope?.sender, settings?.rules?.alwaysUrgentSenders));
  const isDirectTrigger = Boolean(envelope?.signals?.mentionsMe || envelope?.signals?.isReplyToMe || isVip);
  const mutedPatterns = [
    ...(Array.isArray(config.mutedConversationIds) ? config.mutedConversationIds : []),
    ...(Array.isArray(settings?.rules?.ignoreConversations) ? settings.rules.ignoreConversations : [])
  ];
  if (matchesConversationPattern(envelope?.conversation, mutedPatterns) && !(config.allowMentionsInMuted && isDirectTrigger)) {
    return { drop: true, reason: "muted_conversation", directTrigger: isDirectTrigger };
  }

  const isGroupLike = envelope?.conversation?.type === "group" || envelope?.conversation?.type === "channel";
  const isAlwaysUrgentConv = Boolean(matchesConversationPattern(envelope?.conversation, settings?.rules?.alwaysUrgentConversations));
  if (config.ignoreUnmentionedGroupMessages && isGroupLike && !isDirectTrigger && !isAlwaysUrgentConv) {
    const threshold = Number(config.burstThreshold) || 0;
    const windowMs = Number(config.burstWindowMs) > 0 ? Number(config.burstWindowMs) : DEFAULT_BUFFER_CONFIG.burstWindowMs;
    const recentCount = threshold > 0 && Array.isArray(state?.recentArrivalTimes)
      ? state.recentArrivalTimes.filter((ts) => nowMs - ts <= windowMs).length
      : 0;
    if (threshold <= 0 || recentCount < threshold) {
      return { drop: true, reason: "unmentioned_group", directTrigger: false };
    }
  }
  return { drop: false, reason: null, directTrigger: isDirectTrigger };
}

function createEmptyState(tenant, envelope) {
  return {
    tenant, accountId: envelope.accountId, source: { ...envelope.source },
    conversation: { ...envelope.conversation }, pending: [], context: [],
    recentArrivalTimes: [], firstPendingAt: null, nextFlushAt: null,
    timer: null, lastAlertedAt: null, lastAlertPriority: null
  };
}

export function createConversationBuffer(options = {}) {
  const config = { ...DEFAULT_BUFFER_CONFIG, ...options };
  const onFlush = typeof options.onFlush === "function" ? options.onFlush : null;
  const onFlushError = typeof options.onFlushError === "function" ? options.onFlushError : null;
  const onBypass = typeof options.onBypass === "function" ? options.onBypass : null;
  const defaultSettings = options.settings || null;
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  const schedule = typeof options.schedule === "function" ? options.schedule : (fn, ms) => setTimeout(fn, ms);
  const cancel = typeof options.cancel === "function" ? options.cancel : (id) => clearTimeout(id);
  const states = new Map();

  const clearTimer = (state) => {
    if (state?.timer !== null && state?.timer !== undefined) {
      cancel(state.timer);
      state.timer = null;
    }
  };

  const getOrCreateState = (key, tenant, envelope) => {
    let state = states.get(key);
    if (!state) {
      state = createEmptyState(tenant, envelope);
      states.set(key, state);
    } else {
      state.conversation = { ...state.conversation, ...envelope.conversation };
    }
    return state;
  };

  const flush = async (key, { reason = "manual" } = {}) => {
    const state = states.get(key);
    if (!state || state.pending.length === 0) return null;
    clearTimer(state);
    const currentMs = now();
    const ttlMs = Number(config.contextTtlMs);
    if (Number.isFinite(ttlMs) && ttlMs > 0) {
      state.context = state.context.filter((item) => currentMs - item.bufferedAt <= ttlMs);
    }
    const prevFirstPendingAt = state.firstPendingAt;
    const messages = state.pending.splice(0, state.pending.length);
    const contextMessages = state.context.map(({ bufferedAt: _bufferedAt, ...msg }) => msg);
    state.firstPendingAt = null;
    state.nextFlushAt = null;

    const batch = {
      kind: "batch", key, tenant: { ...state.tenant }, accountId: state.accountId,
      source: { ...state.source }, conversation: { ...state.conversation },
      messages, contextMessages, reason, flushedAt: new Date(currentMs).toISOString()
    };
    let result;
    try {
      result = onFlush ? await onFlush(batch) : undefined;
    } catch (err) {
      state.pending.unshift(...messages);
      if (state.firstPendingAt === null) state.firstPendingAt = prevFirstPendingAt ?? currentMs;
      throw err;
    }
    for (const msg of messages) state.context.push({ ...msg, bufferedAt: currentMs });
    const maxCtx = Math.max(0, Number(config.maxContextMessages) || 0);
    if (state.context.length > maxCtx) state.context = maxCtx === 0 ? [] : state.context.slice(-maxCtx);
    return { batch, result };
  };

  const ingest = async (rawEnvelope, ingestOptions = {}) => {
    const effectiveSettings = ingestOptions.settings || defaultSettings;
    const tenant = resolveTenantContext(ingestOptions.tenant || rawEnvelope?.tenant);
    const envelope = normalizeEnvelope(rawEnvelope, { maxBodyLength: effectiveSettings?.maxBodyLength });
    const key = tenantScopeKey(tenant, "conv", envelope.accountId, envelope.conversation.id);

    if (resolveBatchMode(envelope, config) === "immediate") {
      const result = onBypass ? await onBypass(envelope, { key, tenant }) : undefined;
      return { action: "bypass", key, envelope, result };
    }

    const currentMs = now();
    const existingState = states.get(key) || null;
    const isCountableGroupMessage = config.burstThreshold > 0
      && (envelope.conversation.type === "group" || envelope.conversation.type === "channel")
      && !(config.dropSystemEvents !== false && envelope.signals?.isSystemEvent)
      && !(config.dropEmptyMessages !== false && isEmptyContent(envelope));
    const preWindowMs = Number(config.burstWindowMs) > 0 ? Number(config.burstWindowMs) : DEFAULT_BUFFER_CONFIG.burstWindowMs;
    const previewState = isCountableGroupMessage
      ? { recentArrivalTimes: [...(existingState?.recentArrivalTimes || []).filter((ts) => currentMs - ts <= preWindowMs), currentMs] }
      : existingState;

    const filter = evaluateStructuralFilter(envelope, config, effectiveSettings, previewState, currentMs);
    if (filter.drop) {
      if (filter.reason === "unmentioned_group" && isCountableGroupMessage) {
        const tracked = getOrCreateState(key, tenant, envelope);
        tracked.recentArrivalTimes = previewState.recentArrivalTimes;
      }
      return { action: "dropped", key, reason: filter.reason, envelope };
    }

    const ruleSettings = effectiveSettings && config.allowMentionsInMuted && filter.directTrigger
      ? { ...effectiveSettings, rules: { ...(effectiveSettings.rules || {}), ignoreConversations: [] } }
      : effectiveSettings;
    const ruleVerdict = evaluatePreRules(envelope, ruleSettings);
    if (ruleVerdict && ruleVerdict.is_urgent === false) {
      return { action: "ignored", key, reason: ruleVerdict._ruleMatch?.rule || "rule", ruleVerdict, envelope };
    }

    const state = getOrCreateState(key, tenant, envelope);
    if (isCountableGroupMessage) state.recentArrivalTimes = previewState.recentArrivalTimes;
    state.pending.push(envelope);
    if (state.firstPendingAt === null) state.firstPendingAt = currentMs;
    if (ruleVerdict?.is_urgent === true) {
      return { action: "flushed", key, reason: "urgent_fast_path", ruleVerdict, ...(await flush(key, { reason: "urgent_fast_path" })) };
    }
    if (state.pending.length >= Math.max(1, Number(config.maxBatchSize) || 1)) {
      return { action: "flushed", key, reason: "max_batch_size", ...(await flush(key, { reason: "max_batch_size" })) };
    }

    const maxWaitDeadline = state.firstPendingAt + Math.max(0, Number(config.maxWaitMs) || 0);
    const debounceDeadline = currentMs + Math.max(0, Number(config.debounceMs) || 0);
    state.nextFlushAt = Math.min(debounceDeadline, maxWaitDeadline);
    const flushReason = state.nextFlushAt === maxWaitDeadline ? "max_wait" : "debounce";
    if (config.autoSchedule !== false) {
      clearTimer(state);
      state.timer = schedule(() => {
        Promise.resolve(flush(key, { reason: flushReason })).catch((err) => {
          if (onFlushError) onFlushError(err, { key, reason: flushReason });
          else console.error("ConversationBuffer auto-flush failed:", err);
        });
      }, Math.max(0, state.nextFlushAt - currentMs));
    }
    return { action: "buffered", key, pendingCount: state.pending.length, nextFlushAt: state.nextFlushAt };
  };

  return {
    ingest,
    flush,
    async flushDue(atMs = now()) {
      const out = [];
      for (const [key, state] of states.entries()) {
        if (state.pending.length > 0 && state.nextFlushAt !== null && state.nextFlushAt <= atMs) {
          const item = await flush(key, { reason: "due" });
          if (item) out.push(item);
        }
      }
      return out;
    },
    async flushAll(reason = "manual") {
      const out = [];
      for (const [key, state] of states.entries()) {
        if (state.pending.length > 0) {
          const item = await flush(key, { reason });
          if (item) out.push(item);
        }
      }
      return out;
    },
    shouldSuppressAlert(key, priority = 0, atMs = now()) {
      const state = states.get(key);
      const cooldownMs = Number(config.alertCooldownMs) || 0;
      const meta = { lastAlertedAt: state?.lastAlertedAt ?? null, lastAlertPriority: state?.lastAlertPriority ?? null };
      if (!state || cooldownMs <= 0 || state.lastAlertedAt === null || atMs - state.lastAlertedAt >= cooldownMs) {
        return { suppressed: false, escalated: false, ...meta };
      }
      const escalated = Number(priority) > Number(state.lastAlertPriority ?? -1);
      return { suppressed: !escalated, escalated, ...meta };
    },
    recordAlert(key, priority = 0, atMs = now()) {
      const state = states.get(key);
      if (!state) return;
      state.lastAlertedAt = atMs;
      state.lastAlertPriority = Number(priority) || 0;
    },
    getState(key) {
      const state = states.get(key);
      if (!state) return null;
      const { timer: _timer, ...snapshot } = state;
      return structuredClone(snapshot);
    },
    clear(key) {
      const state = states.get(key);
      if (!state) return;
      clearTimer(state);
      states.delete(key);
    },
    dispose() {
      for (const state of states.values()) clearTimer(state);
      states.clear();
    }
  };
}
