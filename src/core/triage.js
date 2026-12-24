import { getConfiguredModels, VALID_ACCOUNT_TYPES } from "./config.js";
import { DEFAULT_SETTINGS, getNotificationTargets, getSettings } from "./settings.js";
import { evaluatePreRules, shouldSuppressForQuietHours } from "./rules.js";
import { emailToEnvelope, formatEnvelopeSender, isEnvelopeBatch, normalizeEnvelope, parseFiniteNumber } from "./envelope.js";
import { composePrompt, normalizePromptProfile, renderLegacyPrompt } from "./prompt-profile.js";
import { normalizeHooks, resolveTenantContext, runLifecycleHook, tenantScopeKey } from "./context.js";
import { buildEmailTitle, buildFooterLines, buildMetadataLines, composeBoundedMessage, truncateText } from "./notification-format.js";
import { normalizeDecisionOutput } from "../providers/decision.js";

const isValidTriage = (obj, requireSummary = true) => (
  obj !== null && obj !== undefined && typeof obj.is_urgent === "boolean" && typeof obj.account_type === "string"
  && typeof obj.reason === "string" && (requireSummary ? typeof obj.summary === "string" : (obj.summary === undefined || obj.summary === null || typeof obj.summary === "string"))
);

function extractTriagePayload(rawResult, requireSummary = true) {
  if (isValidTriage(rawResult, requireSummary)) return rawResult;
  const candidate = rawResult?.response ?? rawResult?.choices?.[0]?.message?.content;
  if (!candidate) return null;
  const parsed = typeof candidate === "string" ? JSON.parse(candidate) : candidate;
  return isValidTriage(parsed, requireSummary) ? parsed : null;
}

function normalizeInput(envelopeOrBatch, maxBodyLength) {
  if (!isEnvelopeBatch(envelopeOrBatch)) return normalizeEnvelope(envelopeOrBatch, { maxBodyLength });
  const messages = (envelopeOrBatch.messages || []).map((m) => normalizeEnvelope(m, { maxBodyLength }));
  const contextMessages = (envelopeOrBatch.contextMessages || []).map((m) => normalizeEnvelope(m, { maxBodyLength }));
  const first = messages[0] || {};
  return {
    ...envelopeOrBatch, kind: "batch", accountId: envelopeOrBatch.accountId || first.accountId || "default",
    source: envelopeOrBatch.source || first.source || { kind: "chat", provider: "chat" },
    conversation: envelopeOrBatch.conversation || first.conversation || { id: "default", type: "dm", name: "" },
    messages, contextMessages
  };
}

function shouldUsePromptProfile(input, settings) {
  const isDefaultPrompt = !settings?.urgencyPrompt || settings.urgencyPrompt === DEFAULT_SETTINGS.urgencyPrompt;
  if (settings?.promptProfile && (settings.preferPromptProfile === true || isDefaultPrompt)) return true;
  return Boolean((isEnvelopeBatch(input) || input?.source?.kind === "chat") && isDefaultPrompt);
}

function applyCategoryPolicy(payload, profile, settings) {
  const settingsPriority = parseFiniteNumber(settings?.defaultPriority);
  const defaultPriority = payload.is_urgent ? (settingsPriority !== null ? settingsPriority : 1) : 0;
  const categoryId = typeof payload.category_id === "string" ? payload.category_id.trim() : "";
  const rawConfidence = parseFiniteNumber(payload.confidence);
  const confidence = rawConfidence !== null ? Math.max(0, Math.min(1, rawConfidence)) : null;
  const matchedCategory = profile && categoryId ? profile.categories.find((c) => c.enabled && c.id === categoryId) || null : null;
  const rawPriority = parseFiniteNumber(payload.priority);
  let isUrgent = payload.is_urgent;
  let priority = rawPriority !== null ? Math.max(0, Math.min(3, Math.round(rawPriority))) : (matchedCategory ? matchedCategory.priority : defaultPriority);
  if (matchedCategory?.notify === "never" || matchedCategory?.priority === 0) { isUrgent = false; priority = 0; }
  else if (matchedCategory?.notify === "always") { isUrgent = true; if (priority === 0) priority = matchedCategory.priority; }
  return {
    matchedCategory,
    triage: { is_urgent: isUrgent, account_type: payload.account_type, reason: payload.reason, summary: typeof payload.summary === "string" ? payload.summary : "", priority, category_id: categoryId || null, confidence }
  };
}

function formatNotificationPayload(triage, input, settings, shouldSummarize, matchedCategory) {
  const includeReason = settings?.includeReason !== false;
  const includeAccountType = settings?.includeAccountType !== false;
  const footerLines = buildFooterLines({ reason: triage.reason, accountType: triage.account_type, includeReason, includeAccountType });
  const isBatch = isEnvelopeBatch(input);
  const sourceKind = input?.source?.kind || "email";
  const convId = input?.conversation?.id || "";
  const filter = matchedCategory?.targetFilter || null;
  const sound = filter?.sound || settings?.defaultSound || "siren";
  const filterPriority = parseFiniteNumber(filter?.priority);
  const settingsPriority = parseFiniteNumber(settings?.defaultPriority);
  const priority = filterPriority !== null ? filterPriority : (settingsPriority !== null ? settingsPriority : 1);
  const common = {
    sound, priority, accountType: triage.account_type, reason: triage.reason, summary: triage.summary,
    summarized: shouldSummarize, includeReason, includeAccountType, categoryId: triage.category_id,
    triagePriority: triage.priority, groupKey: convId || undefined, conversationId: convId || undefined, sourceKind
  };

  if (!isBatch && sourceKind === "email") {
    const sender = formatEnvelopeSender(input.sender);
    const title = shouldSummarize ? (input.subject || "Email Alert").slice(0, 80) : buildEmailTitle({ sender, subject: input.subject }, 120);
    const message = shouldSummarize ? [triage.summary, ...footerLines].join("\n\n") : composeBoundedMessage({ header: buildMetadataLines({ sender, to: input.to }).join("\n"), body: input.bodyText, footer: footerLines.join("\n") });
    return { title, message, ...common, sender, to: input.to, subject: input.subject, body: input.bodyText, date: input.date };
  }

  const messages = isBatch ? input.messages : [input];
  const lastMsg = messages[messages.length - 1] || {};
  const convLabel = input.conversation?.name || input.subject || convId || "Message Alert";
  const body = isBatch || sourceKind === "chat"
    ? messages.map((m) => `${formatEnvelopeSender(m.sender)}:${m.quotedMessage?.text ? ` [replying to "${m.quotedMessage.text.slice(0, 80)}"]` : ""} ${m.bodyText || ""}`.trim()).join("\n")
    : (input.bodyText || "");
  const header = isBatch ? `${input.conversation?.type || "chat"}: ${convLabel}` : buildMetadataLines({ sender: formatEnvelopeSender(lastMsg.sender), to: input.to }).join("\n");
  return {
    title: truncateText(convLabel, shouldSummarize ? 80 : 120),
    message: shouldSummarize ? [triage.summary, ...footerLines].join("\n\n") : composeBoundedMessage({ header, body, footer: footerLines.join("\n") }),
    ...common, sender: formatEnvelopeSender(lastMsg.sender), to: lastMsg.to || "", subject: convLabel, body, date: lastMsg.date || ""
  };
}

async function applyDedupe(input, tenant, dedupeStore, dryRun) {
  if (!dedupeStore) return { skippedAll: false, input, markedScopes: [] };
  const markedScopes = [];
  const check = async (msg) => {
    if (!msg?.messageId) return false;
    const scope = { tenant, accountId: msg.accountId || input.accountId || "default", messageId: msg.messageId };
    const isDuplicate = dryRun ? await dedupeStore.has(scope) : await dedupeStore.checkAndMark(scope);
    if (!dryRun && !isDuplicate) markedScopes.push(scope);
    return isDuplicate;
  };
  if (!isEnvelopeBatch(input)) return { skippedAll: await check(input), input, markedScopes };
  const remaining = [];
  for (const msg of input.messages) { if (!(await check(msg))) remaining.push(msg); }
  return remaining.length === 0 ? { skippedAll: true, input, markedScopes } : { skippedAll: false, input: { ...input, messages: remaining }, markedScopes };
}

function buildResult(fields) {
  const { triage, usedModel, provider, source, matchedRule, matchedCategory, suppressed, suppressedByCooldown, deduplicated, shouldSummarize, errors, startedAt, tenant, cascade } = fields;
  const meta = {
    model: usedModel, provider, source, matchedRule,
    suppressedByQuietHours: suppressed, suppressedByCooldown, deduplicated,
    quietHoursOverride: Boolean(matchedCategory?.quietHoursOverride),
    categoryId: triage.category_id, priority: triage.priority,
    dispatched: false, summarized: shouldSummarize,
    fallbackAttempts: errors.length, durationMs: Date.now() - startedAt, tenant
  };
  if (cascade) meta.cascade = cascade;
  return { ...triage, _meta: meta };
}

function extractDecisionText(input) {
  if (isEnvelopeBatch(input)) {
    const msgs = (input.messages || []).map((m) => `${m.subject || ""} ${m.bodyText || ""}`.trim()).filter(Boolean).join("\n");
    const sigs = (input.messages || []).flatMap((m) => [m.signals?.mentionsMe ? "mentions_me" : "", m.signals?.isReplyToMe ? "reply_to_me" : ""]).filter(Boolean).join(" ");
    return `${input.conversation?.name || ""}\n${msgs}\n${sigs}`.trim();
  }
  const sigs = [input?.signals?.mentionsMe ? "mentions_me" : "", input?.signals?.isReplyToMe ? "reply_to_me" : ""].filter(Boolean).join(" ");
  return `${input?.subject || ""}\n${input?.bodyText || ""}\n${sigs}`.trim();
}

async function runDecisionStage(env, settings, decisionText, activeProfile, options) {
  const cascadeCfg = settings?.cascade || {};
  const enabled = Boolean(options.decisionInvoker || cascadeCfg.enabled);
  if (!enabled) return { resolved: null, cascadeMeta: null };
  const decisionProvider = cascadeCfg.decisionProvider || "local-decision";
  const decisionModel = cascadeCfg.decisionModel || "heuristic-v1";
  const lowThreshold = Number.isFinite(Number(cascadeCfg.lowThreshold)) ? Number(cascadeCfg.lowThreshold) : 0.3;
  const highThreshold = Number.isFinite(Number(cascadeCfg.highThreshold)) ? Number(cascadeCfg.highThreshold) : 0.75;
  const escalatedSet = new Set(Array.isArray(cascadeCfg.escalateCategories) ? cascadeCfg.escalateCategories : []);
  let decisionInvoker = options.decisionInvoker;
  if (!decisionInvoker) {
    const { getProvider } = await import("../providers/index.js");
    const prov = getProvider(decisionProvider);
    decisionInvoker = (runtimeEnv, model, text, opts) => prov.invoke(runtimeEnv, model, text, opts);
  }
  try {
    const raw = await decisionInvoker(env, decisionModel, decisionText, { profile: activeProfile, threshold: highThreshold });
    const normalized = normalizeDecisionOutput(raw, activeProfile, { threshold: highThreshold });
    const score = parseFiniteNumber(normalized?.score ?? normalized?.confidence);
    const label = normalized?.label ?? normalized?.category_id ?? null;
    const catId = typeof normalized?.category_id === "string" ? normalized.category_id : null;
    if (!normalized || score === null) {
      return { resolved: null, cascadeMeta: { stage: "llm", escalated: true, decisionScore: null, decisionLabel: label, escalationReason: "invalid_decision_output" } };
    }
    if (catId && escalatedSet.has(catId)) {
      return { resolved: null, cascadeMeta: { stage: "llm", escalated: true, decisionScore: score, decisionLabel: label, escalationReason: `escalated_category:${catId}` } };
    }
    if (score <= lowThreshold || score >= highThreshold) {
      const candidate = {
        is_urgent: score <= lowThreshold ? false : Boolean(normalized.is_urgent),
        account_type: VALID_ACCOUNT_TYPES.has(normalized.account_type) ? normalized.account_type : "OTHER",
        reason: typeof normalized.reason === "string" ? normalized.reason : `Decision model (${label || "unknown"}, score: ${score.toFixed(2)})`,
        summary: typeof normalized.summary === "string" ? normalized.summary : "",
        priority: score <= lowThreshold ? 0 : (parseFiniteNumber(normalized.priority) ?? undefined),
        category_id: catId,
        confidence: score
      };
      return {
        resolved: { ...applyCategoryPolicy(candidate, activeProfile, settings), usedModel: decisionModel, provider: decisionProvider },
        cascadeMeta: { stage: "decision", escalated: false, decisionScore: score, decisionLabel: label }
      };
    }
    return { resolved: null, cascadeMeta: { stage: "llm", escalated: true, decisionScore: score, decisionLabel: label, escalationReason: "uncertain_confidence" } };
  } catch (err) {
    return { resolved: null, cascadeMeta: { stage: "llm", escalated: true, decisionScore: null, decisionLabel: null, escalationReason: `decision_error:${err?.message || err}` } };
  }
}

async function runModelFallback(env, settings, prompt, useProfile, summarizeEnabled, activeProfile, customInvoker, errors) {
  let invokeModel = customInvoker;
  if (!invokeModel) {
    const { createModelInvoker } = await import("../providers/index.js");
    invokeModel = createModelInvoker({ ...settings, categorized: useProfile }, env);
  }
  for (const model of getConfiguredModels(env, settings)) {
    try {
      const parsed = await invokeModel(env, model, prompt);
      const payload = extractTriagePayload(parsed, summarizeEnabled);
      if (!payload) throw new Error(`Output violated schema: ${JSON.stringify(parsed)}`);
      if (!VALID_ACCOUNT_TYPES.has(payload.account_type)) throw new Error(`Invalid account_type: ${payload.account_type}`);
      return { ...applyCategoryPolicy(payload, activeProfile, settings), usedModel: model };
    } catch (err) {
      errors.push(`${model}: ${err.message}`);
    }
  }
  throw new Error(`All models failed. Details: ${errors.join(" | ")}`);
}

async function dispatchWithHooks(env, options, ctx, input, result, settings, shouldSummarize, matchedCategory, hooks, conversationKey, nowMs) {
  let payload = formatNotificationPayload(result, input, settings, shouldSummarize, matchedCategory);
  const targetIds = Array.isArray(matchedCategory?.targetFilter?.targetIds) && matchedCategory.targetFilter.targetIds.length > 0 ? matchedCategory.targetFilter.targetIds : null;
  const hasBeforeNotify = hooks.some((h) => typeof h.beforeNotify === "function");
  let targets = targetIds || hasBeforeNotify ? await getNotificationTargets(env, ctx.tenant) : undefined;
  if (targetIds && targets) targets = targets.filter((t) => targetIds.includes(t.id) || targetIds.includes(t.type));
  let suppressNotify = false;
  for (const hook of hooks) {
    if (typeof hook.beforeNotify !== "function") continue;
    const decision = await hook.beforeNotify(ctx, input, result, targets, payload);
    if (decision === false) suppressNotify = true;
    else if (Array.isArray(decision)) targets = decision;
    else if (decision && typeof decision === "object") {
      if (decision.suppress === true) suppressNotify = true;
      if (Array.isArray(decision.targets)) targets = decision.targets;
      if (decision.payload && typeof decision.payload === "object") payload = decision.payload;
    }
  }
  if (suppressNotify) return;
  result._meta.dispatch = await options.dispatchNotifications(env, payload, { tenant: ctx.tenant, ...(Array.isArray(targets) ? { targets } : {}) });
  result._meta.dispatched = true;
  const tracker = options.cooldownTracker || options.conversationBuffer;
  if (typeof tracker?.recordAlert === "function" && result._meta.dispatch?.sent !== 0) tracker.recordAlert(conversationKey, result.priority, nowMs);
}

export async function triageEnvelope(envelopeOrBatch, env, options = {}) {
  const startedAt = Date.now();
  const dryRun = Boolean(options.dryRun);
  const hooks = normalizeHooks(options.hooks);
  const tenant = resolveTenantContext(options.tenant || envelopeOrBatch?.tenant);
  const settings = options.settings || await getSettings(env, tenant);
  let input = normalizeInput(envelopeOrBatch, settings.maxBodyLength || 2000);
  const conversationKey = tenantScopeKey(tenant, "conv", input.accountId, input.conversation?.id || "default");
  const ctx = { tenant, settings, dryRun, env, conversationKey, sourceKind: input.source?.kind || "email", startedAt };
  const summarizeEnabled = settings.summarize !== false;
  const nowDate = options.now instanceof Date ? options.now : new Date();
  const nowMs = nowDate.getTime();
  const errors = [];
  let markedScopes = [];

  try {
    const deduped = await applyDedupe(input, tenant, options.dedupeStore, dryRun);
    input = deduped.input;
    markedScopes = deduped.markedScopes;
    if (deduped.skippedAll) {
      const result = buildResult({
        triage: { is_urgent: false, account_type: "OTHER", reason: "Duplicate message skipped", summary: "", priority: 0, category_id: null, confidence: 1 },
        usedModel: "dedupe", provider: "dedupe", source: "dedupe", matchedRule: null, matchedCategory: null,
        suppressed: false, suppressedByCooldown: false, deduplicated: true, shouldSummarize: false, errors, startedAt, tenant
      });
      const hookAfter = await runLifecycleHook(hooks, "afterTriage", [ctx, input, result]);
      return hookAfter && typeof hookAfter === "object" ? hookAfter : result;
    }

    const hookInput = await runLifecycleHook(hooks, "beforeRules", [ctx, input]);
    if (hookInput && typeof hookInput === "object") input = hookInput;

    let triage = null;
    let usedModel = null;
    let providerOverride = null;
    let cascadeMeta = null;
    let source = "ai";
    let matchedRule = null;
    let matchedCategory = null;
    const ruleVerdict = evaluatePreRules(input, settings);
    if (ruleVerdict) {
      matchedRule = ruleVerdict._ruleMatch;
      source = "rule";
      usedModel = `rule:${matchedRule.rule}`;
      triage = { is_urgent: ruleVerdict.is_urgent, account_type: ruleVerdict.account_type, reason: ruleVerdict.reason, summary: ruleVerdict.summary, priority: ruleVerdict.priority, category_id: null, confidence: 1 };
    } else {
      const useProfile = shouldUsePromptProfile(input, settings);
      const activeProfile = useProfile ? normalizePromptProfile(settings.promptProfile) : null;
      let prompt = useProfile ? composePrompt(activeProfile, input, settings) : renderLegacyPrompt(settings.urgencyPrompt, input, settings);
      const hookModel = await runLifecycleHook(hooks, "beforeModel", [ctx, input, prompt]);
      if (typeof hookModel === "string") prompt = hookModel;
      if (hookModel && typeof hookModel === "object" && typeof hookModel.prompt === "string") prompt = hookModel.prompt;
      if (hookModel && typeof hookModel === "object" && hookModel.verdict) {
        ({ triage, matchedCategory } = applyCategoryPolicy(hookModel.verdict, activeProfile, settings));
        source = "hook";
        usedModel = hookModel.model || "hook:beforeModel";
      } else {
        const decisionStage = await runDecisionStage(env, settings, extractDecisionText(input), activeProfile, options);
        cascadeMeta = decisionStage.cascadeMeta;
        if (decisionStage.resolved) {
          ({ triage, matchedCategory, usedModel } = decisionStage.resolved);
          providerOverride = decisionStage.resolved.provider;
          source = "decision";
        } else {
          ({ triage, matchedCategory, usedModel } = await runModelFallback(env, settings, prompt, useProfile, summarizeEnabled, activeProfile, options.invokeModel, errors));
        }
      }
    }

    const shouldSummarize = summarizeEnabled && Boolean(triage.summary && triage.summary.trim());
    const result = buildResult({
      triage, usedModel, provider: providerOverride || (source === "ai" ? (settings.aiProvider || "cloudflare") : source),
      source, matchedRule, matchedCategory, suppressed: false, suppressedByCooldown: false,
      deduplicated: false, shouldSummarize, errors, startedAt, tenant, cascade: cascadeMeta
    });
    result._meta.suppressedByQuietHours = shouldSuppressForQuietHours(result, settings, nowDate);
    const tracker = options.cooldownTracker || options.conversationBuffer;
    if (result.is_urgent && !result._meta.suppressedByQuietHours && typeof tracker?.shouldSuppressAlert === "function") {
      result._meta.suppressedByCooldown = Boolean(tracker.shouldSuppressAlert(conversationKey, result.priority, nowMs)?.suppressed);
    }
    if (result.is_urgent && !dryRun && !result._meta.suppressedByQuietHours && !result._meta.suppressedByCooldown && options.dispatchNotifications) {
      await dispatchWithHooks(env, options, ctx, input, result, settings, shouldSummarize, matchedCategory, hooks, conversationKey, nowMs);
    }
    const hookAfter = await runLifecycleHook(hooks, "afterTriage", [ctx, input, result]);
    return hookAfter && typeof hookAfter === "object" ? hookAfter : result;
  } catch (err) {
    if (typeof options.dedupeStore?.delete === "function") {
      for (const scope of markedScopes) { try { await options.dedupeStore.delete(scope); } catch { continue; } }
    }
    await runLifecycleHook(hooks, "onError", [ctx, input, err]);
    throw err;
  }
}

export async function runTriage(sender, subject, body, env, options = {}) {
  return triageEnvelope(emailToEnvelope({
    from: sender || "Unknown Sender", subject: subject || "(No Subject)",
    body: String(body || ""), to: options.to || "", date: options.date || "", messageId: options.messageId || ""
  }), env, options);
}
