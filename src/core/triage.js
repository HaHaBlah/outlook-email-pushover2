import { getConfiguredModels, VALID_ACCOUNT_TYPES } from "./config.js";
import { getSettings } from "./settings.js";
import { evaluatePreRules, shouldSuppressForQuietHours } from "./rules.js";

const isValidTriage = (obj) => (
  obj !== null &&
  obj !== undefined &&
  typeof obj.is_urgent === "boolean" &&
  typeof obj.account_type === "string" &&
  typeof obj.reason === "string" &&
  typeof obj.summary === "string"
);

function buildPrompt(template, email, settings) {
  const base = template || "";
  const replacements = {
    "{{sender}}": email.sender || "Unknown Sender",
    "{{subject}}": email.subject || "(No Subject)",
    "{{body}}": email.body || "",
    "{{to}}": email.to || "",
    "{{date}}": email.date || ""
  };

  let prompt = base;
  let hasEmailTokens = false;
  for (const [token, value] of Object.entries(replacements)) {
    if (prompt.includes(token)) {
      hasEmailTokens = true;
      prompt = prompt.split(token).join(value);
    }
  }

  if (!hasEmailTokens) {
    prompt += `\n\nINCOMING EMAIL:\n- SENDER: ${replacements["{{sender}}"]}\n- SUBJECT: ${replacements["{{subject}}"]}\n- BODY: ${replacements["{{body}}"]}`;
  }

  if (settings?.sensitivity === "high") {
    prompt += "\n\nSENSITIVITY: High. Err on the side of marking borderline emails as urgent.";
  } else if (settings?.sensitivity === "low") {
    prompt += "\n\nSENSITIVITY: Low. Only mark truly critical or time-sensitive emails as urgent.";
  }

  return prompt;
}

function extractTriagePayload(rawResult) {
  if (isValidTriage(rawResult)) return rawResult;
  const candidate = rawResult?.response ?? rawResult?.choices?.[0]?.message?.content;
  if (!candidate) return null;
  const parsed = typeof candidate === "string" ? JSON.parse(candidate) : candidate;
  return isValidTriage(parsed) ? parsed : null;
}

function formatNotificationPayload(triage, email, settings) {
  const parts = [triage.summary];
  if (settings?.includeReason !== false && triage.reason) {
    parts.push(`Reason: ${triage.reason}`);
  }
  if (settings?.includeAccountType !== false && triage.account_type) {
    parts.push(`Type: ${triage.account_type}`);
  }

  return {
    title: (email.subject || "Email Alert").slice(0, 80),
    message: parts.join("\n\n"),
    sound: settings?.defaultSound || "siren",
    priority: Number.isFinite(Number(settings?.defaultPriority)) ? Number(settings.defaultPriority) : 1,
    accountType: triage.account_type,
    reason: triage.reason,
    summary: triage.summary,
    sender: email.sender,
    subject: email.subject
  };
}

export async function runTriage(sender, subject, body, env, options = {}) {
  const startedAt = Date.now();
  const dryRun = Boolean(options.dryRun);
  const settings = options.settings || await getSettings(env);
  const email = {
    sender: sender || "Unknown Sender",
    subject: subject || "(No Subject)",
    body: String(body || "").slice(0, settings.maxBodyLength || 2000),
    to: options.to || "",
    date: options.date || ""
  };

  let triage = null;
  let usedModel = null;
  let source = "ai";
  let matchedRule = null;
  const errors = [];

  const ruleVerdict = evaluatePreRules(email, settings);
  if (ruleVerdict) {
    matchedRule = ruleVerdict._ruleMatch;
    source = "rule";
    usedModel = `rule:${matchedRule.rule}`;
    triage = {
      is_urgent: ruleVerdict.is_urgent,
      account_type: ruleVerdict.account_type,
      reason: ruleVerdict.reason,
      summary: ruleVerdict.summary
    };
  } else {
    let invokeModel = options.invokeModel;
    if (!invokeModel) {
      const { createModelInvoker } = await import("../providers/index.js");
      invokeModel = createModelInvoker(settings, env);
    }

    const prompt = buildPrompt(settings.urgencyPrompt, email, settings);
    const models = getConfiguredModels(env, settings);

    for (const model of models) {
      try {
        const parsed = await invokeModel(env, model, prompt);
        const payload = extractTriagePayload(parsed);
        if (!payload) {
          throw new Error(`Output violated schema: ${JSON.stringify(parsed)}`);
        }
        if (!VALID_ACCOUNT_TYPES.has(payload.account_type)) {
          throw new Error(`Invalid account_type: ${payload.account_type}`);
        }
        triage = {
          is_urgent: payload.is_urgent,
          account_type: payload.account_type,
          reason: payload.reason,
          summary: payload.summary
        };
        usedModel = model;
        break;
      } catch (err) {
        errors.push(`${model}: ${err.message}`);
      }
    }

    if (!triage) {
      throw new Error(`All models failed. Details: ${errors.join(" | ")}`);
    }
  }

  const result = {
    ...triage,
    _meta: {
      model: usedModel,
      provider: source === "rule" ? "rule" : (settings.aiProvider || "cloudflare"),
      source,
      matchedRule,
      suppressedByQuietHours: false,
      dispatched: false,
      fallbackAttempts: errors.length,
      durationMs: Date.now() - startedAt
    }
  };

  const suppressed = shouldSuppressForQuietHours(result, settings, options.now);
  result._meta.suppressedByQuietHours = suppressed;

  if (result.is_urgent && !dryRun && !suppressed && options.dispatchNotifications) {
    const payload = formatNotificationPayload(result, email, settings);
    result._meta.dispatch = await options.dispatchNotifications(env, payload);
    result._meta.dispatched = true;
  }

  return result;
}
