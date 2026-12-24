import { projectProfileForDecisionModel } from "../core/prompt-profile.js";

const DEFAULT_URGENT_TERMS = ["urgent", "critical", "outage", "down", "security", "breach", "locked", "deadline", "approval", "asap", "emergency", "p0", "sev1"];
const DEFAULT_NOISE_TERMS = ["unsubscribe", "newsletter", "sale", "discount", "promo", "receipt", "shipping", "digest", "linkedin", "reddit"];

function clampUnit(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : 0;
}

function buildResultFromScores(label, score, scoresByCategory, profile, threshold) {
  const projected = projectProfileForDecisionModel(profile);
  const clamped = clampUnit(score);
  const normalizedLabel = String(label || "").trim();
  const isExclusion = projected.exclusions.includes(normalizedLabel);
  const isUrgentLabel = !isExclusion && (
    projected.priorities[normalizedLabel] >= 2
    || (normalizedLabel.toUpperCase().includes("URGENT") && !normalizedLabel.toUpperCase().includes("NOT") && !normalizedLabel.toUpperCase().includes("NON"))
    || ["LABEL_1", "POSITIVE", "TRUE"].includes(normalizedLabel.toUpperCase())
  );
  const isUrgent = isExclusion ? false : (isUrgentLabel && clamped >= threshold);
  const priority = isUrgent ? (projected.priorities[normalizedLabel] ?? (clamped >= 0.8 ? 3 : 2)) : 0;
  const categoryId = projected.labels.includes(normalizedLabel) ? normalizedLabel : null;
  return {
    is_urgent: Boolean(isUrgent),
    account_type: "OTHER",
    priority,
    category_id: categoryId,
    confidence: clamped,
    label: normalizedLabel || (isUrgent ? "URGENT" : "NOT_URGENT"),
    score: clamped,
    scoresByCategory: scoresByCategory || (categoryId ? { [categoryId]: clamped } : {}),
    reason: `Decision model classified as ${normalizedLabel || (isUrgent ? "URGENT" : "NOT_URGENT")} (score: ${clamped.toFixed(2)})`,
    summary: ""
  };
}

export function normalizeDecisionOutput(rawOutput, profile = null, options = {}) {
  const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 0.5;
  if (!rawOutput) return null;

  if (Array.isArray(rawOutput)) {
    if (rawOutput.length === 0) return null;
    let top = rawOutput[0];
    const scores = {};
    for (const item of rawOutput) {
      if (item?.label) scores[item.label] = clampUnit(item.score);
      if (Number(item?.score ?? 0) > Number(top?.score ?? 0)) top = item;
    }
    return buildResultFromScores(top?.label, top?.score, scores, profile, threshold);
  }

  if (typeof rawOutput !== "object") return null;

  if (rawOutput.scoresByCategory && typeof rawOutput.scoresByCategory === "object") {
    let bestLabel = rawOutput.label || "";
    let bestScore = -1;
    for (const [cat, val] of Object.entries(rawOutput.scoresByCategory)) {
      const s = clampUnit(val);
      if (s > bestScore) { bestScore = s; bestLabel = cat; }
    }
    const effectiveScore = rawOutput.score !== undefined ? rawOutput.score : Math.max(0, bestScore);
    return buildResultFromScores(bestLabel, effectiveScore, rawOutput.scoresByCategory, profile, threshold);
  }

  if (rawOutput.label !== undefined && rawOutput.score !== undefined) {
    return buildResultFromScores(rawOutput.label, rawOutput.score, null, profile, threshold);
  }

  if (typeof rawOutput.is_urgent === "boolean") {
    const score = clampUnit(rawOutput.confidence ?? rawOutput.score ?? (rawOutput.is_urgent ? 0.9 : 0.1));
    return {
      ...rawOutput,
      label: rawOutput.category_id || (rawOutput.is_urgent ? "URGENT" : "NOT_URGENT"),
      score,
      confidence: score,
      summary: typeof rawOutput.summary === "string" ? rawOutput.summary : ""
    };
  }
  return null;
}

function heuristicClassify(text) {
  const lower = String(text || "").toLowerCase();
  let urgentHits = 0;
  let noiseHits = 0;
  for (const term of DEFAULT_URGENT_TERMS) if (lower.includes(term)) urgentHits++;
  for (const term of DEFAULT_NOISE_TERMS) if (lower.includes(term)) noiseHits++;
  if (lower.includes("mentions_me") || lower.includes("reply_to_me")) urgentHits++;
  if (urgentHits === 0 && noiseHits === 0) return { label: "AMBIGUOUS", score: 0.5, scoresByCategory: {} };
  if (noiseHits > 0 && urgentHits === 0) {
    const score = Math.max(0.05, 0.28 - Math.min(noiseHits - 1, 3) * 0.06);
    return { label: "newsletter_noise", score, scoresByCategory: { newsletter_noise: 1 - score } };
  }
  const score = Math.min(0.96, 0.72 + Math.min(urgentHits, 4) * 0.07 - Math.min(noiseHits, 2) * 0.15);
  const label = lower.includes("outage") || lower.includes("security") || lower.includes("breach") || lower.includes("down")
    ? "critical_security"
    : "work_blocker";
  return { label, score, scoresByCategory: { [label]: score } };
}

export function createLocalDecisionProvider(options = {}) {
  const classify = typeof options.classify === "function" ? options.classify : (input) => heuristicClassify(input);
  const threshold = Number.isFinite(Number(options.threshold)) ? Number(options.threshold) : 0.5;
  const defaultProfile = options.profile || null;

  return {
    id: "local-decision",
    kind: "decision",
    async invoke(_env, _model, prompt, callOptions = {}) {
      const profile = callOptions.profile || defaultProfile;
      const projected = projectProfileForDecisionModel(profile);
      const raw = await classify(prompt, projected, callOptions);
      const normalized = normalizeDecisionOutput(raw, profile, { threshold: callOptions.threshold ?? threshold });
      if (!normalized) throw new Error("Local decision classifier returned invalid output");
      return normalized;
    }
  };
}

export function createModelCascade(options = {}) {
  const {
    decisionInvoker,
    llmInvoker,
    lowThreshold = 0.3,
    highThreshold = 0.75,
    escalateCategories = [],
    profile = null
  } = options;
  if (typeof decisionInvoker !== "function") throw new Error("createModelCascade: decisionInvoker is required");
  if (typeof llmInvoker !== "function") throw new Error("createModelCascade: llmInvoker is required");
  const escalatedSet = new Set(Array.isArray(escalateCategories) ? escalateCategories : []);

  return async (env, model, prompt, callOptions = {}) => {
    let decision = null;
    let escalationReason;
    try {
      const decisionInput = callOptions.rawText !== undefined ? callOptions.rawText : prompt;
      const rawDecision = await decisionInvoker(env, callOptions.decisionModel || "heuristic-v1", decisionInput, { profile, ...callOptions });
      decision = normalizeDecisionOutput(rawDecision, profile, { threshold: highThreshold });
      if (!decision) escalationReason = "invalid_decision_output";
      else if (decision.category_id && escalatedSet.has(decision.category_id)) escalationReason = `escalated_category:${decision.category_id}`;
      else if (decision.score <= lowThreshold) {
        return {
          ...decision,
          is_urgent: false,
          priority: 0,
          _cascade: { stage: "decision", escalated: false, decisionScore: decision.score, decisionLabel: decision.label }
        };
      } else if (decision.score >= highThreshold) {
        return {
          ...decision,
          is_urgent: Boolean(decision.is_urgent),
          _cascade: { stage: "decision", escalated: false, decisionScore: decision.score, decisionLabel: decision.label }
        };
      } else {
        escalationReason = "uncertain_confidence";
      }
    } catch (err) {
      escalationReason = `decision_error:${err?.message || err}`;
    }

    const llmResult = await llmInvoker(env, model, prompt, callOptions);
    return {
      ...llmResult,
      _cascade: {
        stage: "llm",
        escalated: true,
        decisionScore: decision?.score ?? null,
        decisionLabel: decision?.label ?? null,
        escalationReason
      }
    };
  };
}
