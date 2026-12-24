import { resolveTenantContext, tenantScopeKey } from "../core/context.js";
import { normalizeEnvelope } from "../core/envelope.js";
import { evaluatePreRules, matchesConversationPattern, matchesSenderPattern } from "../core/rules.js";
import { DEFAULT_BUFFER_CONFIG, evaluateStructuralFilter, resolveBatchMode } from "../core/conversation-buffer.js";
import { getSettings, dispatchNotifications as defaultDispatchNotifications } from "../core/settings.js";
import { resolveStore } from "../core/store.js";
import { createStoreBackedDedupeStore } from "../core/sync-stores.js";
import { triageEnvelope } from "../core/triage.js";

async function reportDoFailure(env, dispatchFn, sender, subject, err) {
  const settings = await getSettings(env);
  if (settings.notifyOnError === false) return;
  await dispatchFn(env, {
    title: "Email Triage Failed",
    message: `Failed to triage message from ${sender} ("${String(subject || "").slice(0, 40)}").\nError: ${String(err?.message || err).slice(0, 150)}`,
    sound: "falling",
    priority: 0
  });
}

function emptyDoState(tenant, envelope) {
  return {
    tenant, accountId: envelope.accountId, source: { ...envelope.source },
    conversation: { ...envelope.conversation }, pending: [], context: [],
    recentArrivalTimes: [], firstPendingAt: null, nextFlushAt: null,
    lastAlertedAt: null, lastAlertPriority: null
  };
}

function jsonReply(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function isEmptyBody(envelope) {
  return !String(envelope?.bodyText || "").trim()
    && !(Array.isArray(envelope?.attachmentsMeta) && envelope.attachmentsMeta.length > 0)
    && !(Array.isArray(envelope?.signals?.attachmentTypes) && envelope.signals.attachmentTypes.length > 0);
}

function resolveDedupe(env) {
  if (env?.DEDUPE_STORE) return env.DEDUPE_STORE;
  const store = resolveStore(env);
  return store ? createStoreBackedDedupeStore(store) : undefined;
}

function mergeAlertMeta(target, recorded) {
  if (!recorded || recorded.lastAlertedAt === null || recorded.lastAlertedAt === undefined) return;
  if (target.lastAlertedAt === null || recorded.lastAlertedAt >= target.lastAlertedAt) {
    target.lastAlertedAt = recorded.lastAlertedAt;
    target.lastAlertPriority = recorded.lastAlertPriority;
  }
}

export function createDurableObjectBufferClass(deps = {}) {
  const triageFn = deps.triageFn || triageEnvelope;
  const dispatchFn = deps.dispatchNotifications || defaultDispatchNotifications;
  const config = { ...DEFAULT_BUFFER_CONFIG, ...(deps.bufferConfig || {}) };
  const now = typeof deps.now === "function" ? deps.now : () => Date.now();

  return class ConversationBufferDO {
    constructor(state, env) { this.state = state; this.env = env; }
    async loadConv() { return (await this.state.storage.get("conv")) || null; }
    async saveConv(conv) { await this.state.storage.put("conv", conv); }

    buildCooldownTracker(conv, recordedAlert) {
      const cooldownMs = Number(config.alertCooldownMs) || 0;
      return {
        shouldSuppressAlert(_key, priority = 0, atMs = now()) {
          const meta = { lastAlertedAt: conv.lastAlertedAt ?? null, lastAlertPriority: conv.lastAlertPriority ?? null };
          if (cooldownMs <= 0 || conv.lastAlertedAt === null || atMs - conv.lastAlertedAt >= cooldownMs) {
            return { suppressed: false, escalated: false, ...meta };
          }
          const escalated = Number(priority) > Number(conv.lastAlertPriority ?? -1);
          return { suppressed: !escalated, escalated, ...meta };
        },
        recordAlert(_key, priority = 0, atMs = now()) {
          recordedAlert.lastAlertedAt = atMs;
          recordedAlert.lastAlertPriority = Number(priority) || 0;
          conv.lastAlertedAt = atMs;
          conv.lastAlertPriority = recordedAlert.lastAlertPriority;
        }
      };
    }

    async flushPending(reason = "alarm", settingsOverride = null) {
      const conv = await this.loadConv();
      if (!conv || !Array.isArray(conv.pending) || conv.pending.length === 0) return null;
      if (typeof this.state.storage.deleteAlarm === "function") await this.state.storage.deleteAlarm();
      const currentMs = now();
      const ttlMs = Number(config.contextTtlMs);
      if (Number.isFinite(ttlMs) && ttlMs > 0) {
        conv.context = (conv.context || []).filter((item) => currentMs - item.bufferedAt <= ttlMs);
      }
      const prevFirstPendingAt = conv.firstPendingAt;
      const messages = conv.pending.splice(0, conv.pending.length);
      const contextMessages = (conv.context || []).map(({ bufferedAt: _bufferedAt, ...msg }) => msg);
      conv.firstPendingAt = null;
      conv.nextFlushAt = null;
      await this.saveConv(conv);

      const batch = {
        kind: "batch", key: tenantScopeKey(conv.tenant, "conv", conv.accountId, conv.conversation?.id || "default"),
        tenant: conv.tenant, accountId: conv.accountId, source: conv.source, conversation: conv.conversation,
        messages, contextMessages, reason, flushedAt: new Date(currentMs).toISOString()
      };
      const settings = settingsOverride || await getSettings(this.env, conv.tenant);
      const recordedAlert = { lastAlertedAt: null, lastAlertPriority: null };
      let result;
      try {
        result = await triageFn(batch, this.env, {
          settings, tenant: conv.tenant, dedupeStore: resolveDedupe(this.env),
          cooldownTracker: this.buildCooldownTracker(conv, recordedAlert), dispatchNotifications: dispatchFn, now: new Date(currentMs)
        });
      } catch (err) {
        const latest = (await this.loadConv()) || conv;
        latest.pending = [...messages, ...(latest.pending || [])];
        if (latest.firstPendingAt === null) latest.firstPendingAt = prevFirstPendingAt ?? currentMs;
        latest.nextFlushAt = currentMs + Math.max(1000, Number(config.debounceMs) || 1000);
        mergeAlertMeta(latest, recordedAlert);
        await this.saveConv(latest);
        if (typeof this.state.storage.setAlarm === "function") await this.state.storage.setAlarm(latest.nextFlushAt);
        let alerted = false;
        try {
          await reportDoFailure(this.env, dispatchFn, latest.conversation?.name || "chat", reason, err);
          alerted = true;
        } catch (alertErr) {
          console.error("DO failure alert failed:", alertErr);
        }
        throw Object.assign(err instanceof Error ? err : new Error(String(err)), { alerted });
      }
      const latest = (await this.loadConv()) || conv;
      mergeAlertMeta(latest, recordedAlert);
      latest.context = [...(latest.context || []), ...messages.map((msg) => ({ ...msg, bufferedAt: currentMs }))];
      const maxCtx = Math.max(0, Number(config.maxContextMessages) || 0);
      if (latest.context.length > maxCtx) latest.context = maxCtx === 0 ? [] : latest.context.slice(-maxCtx);
      await this.saveConv(latest);
      return { batch, result };
    }

    async handleIngest(request) {
      const body = await request.json();
      const tenant = resolveTenantContext(body?.tenant || body?.envelope?.tenant);
      const settings = body?.settings || await getSettings(this.env, tenant);
      const envelope = normalizeEnvelope(body?.envelope || body, { maxBodyLength: settings?.maxBodyLength });
      const key = tenantScopeKey(tenant, "conv", envelope.accountId, envelope.conversation.id);
      if (resolveBatchMode(envelope, config) === "immediate") {
        const result = await triageFn(envelope, this.env, { settings, tenant, dedupeStore: resolveDedupe(this.env), dispatchNotifications: dispatchFn });
        return jsonReply({ action: "bypass", key, result });
      }
      const currentMs = now();
      const existing = await this.loadConv();
      const isCountable = config.burstThreshold > 0
        && (envelope.conversation.type === "group" || envelope.conversation.type === "channel")
        && !(config.dropSystemEvents !== false && envelope.signals?.isSystemEvent)
        && !(config.dropEmptyMessages !== false && isEmptyBody(envelope));
      const preWindowMs = Number(config.burstWindowMs) > 0 ? Number(config.burstWindowMs) : DEFAULT_BUFFER_CONFIG.burstWindowMs;
      const previewState = isCountable
        ? { recentArrivalTimes: [...(existing?.recentArrivalTimes || []).filter((ts) => currentMs - ts <= preWindowMs), currentMs] }
        : existing;
      const filter = evaluateStructuralFilter(envelope, config, settings, previewState, currentMs);
      if (filter.drop) {
        if (filter.reason === "unmentioned_group" && isCountable) {
          const tracked = existing || emptyDoState(tenant, envelope);
          tracked.recentArrivalTimes = previewState.recentArrivalTimes;
          await this.saveConv(tracked);
        }
        return jsonReply({ action: "dropped", key, reason: filter.reason });
      }
      const isVip = Boolean(matchesSenderPattern(envelope.sender, settings?.rules?.alwaysUrgentSenders));
      const isDirect = Boolean(filter.directTrigger || isVip || matchesConversationPattern(envelope.conversation, settings?.rules?.alwaysUrgentConversations));
      const ruleSettings = config.allowMentionsInMuted && isDirect
        ? { ...settings, rules: { ...(settings.rules || {}), ignoreConversations: [] } }
        : settings;
      const ruleVerdict = evaluatePreRules(envelope, ruleSettings);
      if (ruleVerdict && ruleVerdict.is_urgent === false) {
        return jsonReply({ action: "ignored", key, reason: ruleVerdict._ruleMatch?.rule || "rule", ruleVerdict });
      }
      const conv = existing || emptyDoState(tenant, envelope);
      conv.conversation = { ...conv.conversation, ...envelope.conversation };
      if (isCountable) conv.recentArrivalTimes = previewState.recentArrivalTimes;
      conv.pending.push(envelope);
      if (conv.firstPendingAt === null) conv.firstPendingAt = currentMs;
      await this.saveConv(conv);
      if (ruleVerdict?.is_urgent === true) {
        return jsonReply({ action: "flushed", key, reason: "urgent_fast_path", ...(await this.flushPending("urgent_fast_path", settings)) });
      }
      if (conv.pending.length >= Math.max(1, Number(config.maxBatchSize) || 1)) {
        return jsonReply({ action: "flushed", key, reason: "max_batch_size", ...(await this.flushPending("max_batch_size", settings)) });
      }
      const maxWaitDeadline = conv.firstPendingAt + Math.max(0, Number(config.maxWaitMs) || 0);
      const debounceDeadline = currentMs + Math.max(0, Number(config.debounceMs) || 0);
      conv.nextFlushAt = Math.min(debounceDeadline, maxWaitDeadline);
      await this.saveConv(conv);
      if (typeof this.state.storage.setAlarm === "function") await this.state.storage.setAlarm(conv.nextFlushAt);
      return jsonReply({ action: "buffered", key, pendingCount: conv.pending.length, nextFlushAt: conv.nextFlushAt });
    }

    async alarm() { await this.flushPending("alarm"); }

    async fetch(request) {
      const url = new URL(request.url);
      try {
        if (url.pathname === "/ingest" && request.method === "POST") return await this.handleIngest(request);
        if (url.pathname === "/flush" && request.method === "POST") {
          const body = await request.json().catch(() => ({}));
          return jsonReply((await this.flushPending(body?.reason || "manual")) || { flushed: false });
        }
        if (url.pathname === "/state" && request.method === "GET") return jsonReply(await this.loadConv());
        if (url.pathname === "/state" && request.method === "DELETE") {
          await this.state.storage.delete("conv");
          if (typeof this.state.storage.deleteAlarm === "function") await this.state.storage.deleteAlarm();
          return jsonReply({ cleared: true });
        }
        return new Response("Not found", { status: 404 });
      } catch (err) {
        return jsonReply({ error: err?.message || String(err), alerted: Boolean(err?.alerted) }, 500);
      }
    }
  };
}

export const ConversationBufferDO = createDurableObjectBufferClass();

async function parseDoResponse(res) {
  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = { error: text }; }
  }
  if (!res.ok) {
    throw Object.assign(new Error(data?.error || `Durable Object error (${res.status})`), {
      status: res.status,
      alerted: Boolean(data?.alerted)
    });
  }
  return data;
}

export function createDurableObjectBufferClient(namespace, options = {}) {
  if (!namespace || typeof namespace.idFromName !== "function" || typeof namespace.get !== "function") {
    throw new Error("createDurableObjectBufferClient: Durable Object namespace is required");
  }
  const stubFor = (key) => namespace.get(namespace.idFromName(key));
  const keyFor = (envelope, tenant) => tenantScopeKey(resolveTenantContext(tenant || envelope?.tenant), "conv", envelope?.accountId || "default", envelope?.conversation?.id || "default");

  return {
    async ingest(envelope, ingestOptions = {}) {
      const key = keyFor(envelope, ingestOptions.tenant);
      return parseDoResponse(await stubFor(key).fetch(new Request("https://do.internal/ingest", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ envelope, tenant: ingestOptions.tenant || options.tenant, settings: ingestOptions.settings })
      })));
    },
    async flush(key, flushOptions = {}) {
      return parseDoResponse(await stubFor(key).fetch(new Request("https://do.internal/flush", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: flushOptions.reason || "manual" })
      })));
    },
    async getState(key) { return parseDoResponse(await stubFor(key).fetch(new Request("https://do.internal/state"))); },
    async clear(key) { await parseDoResponse(await stubFor(key).fetch(new Request("https://do.internal/state", { method: "DELETE" }))); }
  };
}
