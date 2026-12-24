import { formatEnvelopeSender, isEnvelopeBatch, parseSenderIdentity } from "./envelope.js";

export function normalizeRuleList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  if (typeof value === "string") {
    return value.split(/[\n,]+/).map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function extractEmailAddress(sender) {
  if (!sender || typeof sender !== "string") return "";
  const angleMatch = sender.match(/<([^>]+)>/);
  return (angleMatch ? angleMatch[1] : sender).trim().toLowerCase();
}

function matchesWildcard(value, pattern) {
  if (!value) return false;
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

function matchEmailValue(address, domain, full, pattern, strictEmail = false) {
  const p = pattern.toLowerCase();
  if (!p) return false;
  if (strictEmail && !address) return false;
  if (p.includes("*")) {
    return strictEmail ? matchesWildcard(address, p) : (matchesWildcard(address, p) || matchesWildcard(full, p));
  }
  if (p.startsWith("@")) {
    return Boolean(domain === p.slice(1) || address.endsWith(p));
  }
  if (p.includes("@")) {
    return strictEmail ? address === p : Boolean(address === p || (full && full.includes(p)));
  }
  if (strictEmail) {
    return Boolean(domain === p || domain.endsWith(`.${p}`));
  }
  return Boolean(domain === p || domain.endsWith(`.${p}`) || (full && full.includes(p)));
}

function matchHandleValue(handle, pattern) {
  if (!handle) return false;
  const normalizedHandle = handle.toLowerCase().replace(/^@/, "");
  const normalizedPattern = pattern.toLowerCase().replace(/^@/, "");
  if (!normalizedPattern) return false;
  if (normalizedPattern.includes("*")) {
    return matchesWildcard(normalizedHandle, normalizedPattern) || matchesWildcard(handle.toLowerCase(), pattern.toLowerCase());
  }
  return normalizedHandle === normalizedPattern;
}

function matchTextValue(value, pattern, exactOnly = false) {
  if (!value || !pattern) return false;
  const lowerVal = value.toLowerCase();
  const lowerPat = pattern.toLowerCase();
  if (lowerPat.includes("*")) {
    return matchesWildcard(lowerVal, lowerPat);
  }
  return exactOnly ? lowerVal === lowerPat : lowerVal.includes(lowerPat);
}

function toSenderFields(sender) {
  if (sender && typeof sender === "object") {
    const parsed = parseSenderIdentity(sender);
    const full = formatEnvelopeSender(parsed).toLowerCase();
    const address = parsed.address.toLowerCase();
    const domain = address.includes("@") ? address.split("@")[1] : "";
    return {
      id: parsed.id.toLowerCase(),
      handle: parsed.handle.toLowerCase(),
      displayName: parsed.displayName.toLowerCase(),
      address,
      domain,
      full: full === "unknown sender" ? "" : full
    };
  }
  const raw = String(sender || "");
  const parsed = parseSenderIdentity(raw);
  const address = extractEmailAddress(raw) || parsed.address.toLowerCase();
  const domain = address.includes("@") ? address.split("@")[1] : "";
  return {
    id: "",
    handle: parsed.handle.toLowerCase(),
    displayName: parsed.displayName.toLowerCase(),
    address,
    domain,
    full: raw.toLowerCase()
  };
}

export function matchesSenderPattern(sender, rawPatterns) {
  const patterns = normalizeRuleList(rawPatterns);
  if (patterns.length === 0) return null;
  const fields = toSenderFields(sender);

  for (const pattern of patterns) {
    const lower = pattern.toLowerCase();
    const colonIdx = lower.indexOf(":");
    if (colonIdx > 0) {
      const prefix = lower.slice(0, colonIdx);
      const value = pattern.slice(colonIdx + 1).trim();
      if (prefix === "id" && matchTextValue(fields.id, value, true)) return pattern;
      if (prefix === "handle" && matchHandleValue(fields.handle, value)) return pattern;
      if (prefix === "name" && matchTextValue(fields.displayName, value, false)) return pattern;
      if (prefix === "email" && matchEmailValue(fields.address, fields.domain, fields.full, value, true)) return pattern;
      if (prefix === "id" || prefix === "handle" || prefix === "name" || prefix === "email") continue;
    }

    if (fields.id && matchTextValue(fields.id, pattern, true)) return pattern;
    if (fields.handle && matchHandleValue(fields.handle, pattern)) return pattern;
    if (matchEmailValue(fields.address, fields.domain, fields.full, pattern)) return pattern;
    if (fields.displayName && matchTextValue(fields.displayName, pattern, false)) return pattern;
  }
  return null;
}

export function matchesConversationPattern(conversation, rawPatterns) {
  const patterns = normalizeRuleList(rawPatterns);
  if (patterns.length === 0 || !conversation) return null;

  const isObj = typeof conversation === "object";
  const id = String(isObj ? (conversation.id || "") : conversation).trim().toLowerCase();
  const type = String(isObj ? (conversation.type || "") : "").trim().toLowerCase();
  const name = String(isObj ? (conversation.name || "") : "").trim().toLowerCase();

  for (const pattern of patterns) {
    const lower = pattern.toLowerCase();
    const colonIdx = lower.indexOf(":");
    if (colonIdx > 0) {
      const prefix = lower.slice(0, colonIdx);
      const value = pattern.slice(colonIdx + 1).trim();
      if (prefix === "id" && matchTextValue(id, value, true)) return pattern;
      if (prefix === "type" && matchTextValue(type, value, true)) return pattern;
      if (prefix === "name" && matchTextValue(name, value, false)) return pattern;
      if (prefix === "id" || prefix === "type" || prefix === "name") continue;
    }
    if (id && matchTextValue(id, pattern, true)) return pattern;
    if (name && matchTextValue(name, pattern, false)) return pattern;
  }
  return null;
}

function matchesRegex(body, flags, target) {
  try {
    return new RegExp(body, flags).test(target);
  } catch {
    return false;
  }
}

export function matchesKeyword(text, rawKeywords) {
  const keywords = normalizeRuleList(rawKeywords);
  if (keywords.length === 0) return null;
  const target = String(text || "");

  for (const kw of keywords) {
    if (kw.startsWith("/") && kw.lastIndexOf("/") > 0) {
      const lastSlash = kw.lastIndexOf("/");
      const body = kw.slice(1, lastSlash);
      const flags = kw.slice(lastSlash + 1) || "i";
      if (matchesRegex(body, flags, target)) return kw;
    }
    if (target.toLowerCase().includes(kw.toLowerCase())) {
      return kw;
    }
  }
  return null;
}

function parseMinutes(hhmm) {
  if (typeof hhmm !== "string") return null;
  const match = hhmm.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function isWithinQuietHours(quietHours, now = new Date()) {
  if (!quietHours || !quietHours.enabled) return false;
  const start = parseMinutes(quietHours.start);
  const end = parseMinutes(quietHours.end);
  if (start === null || end === null || start === end) return false;

  const offsetMinutes = Number.isFinite(Number(quietHours.timezoneOffsetMinutes))
    ? Number(quietHours.timezoneOffsetMinutes)
    : 0;
  const local = new Date(now.getTime() + offsetMinutes * 60 * 1000);
  const current = local.getUTCHours() * 60 + local.getUTCMinutes();
  return start < end ? (current >= start && current < end) : (current >= start || current < end);
}

function extractRuleInput(input) {
  if (isEnvelopeBatch(input)) {
    const messages = Array.isArray(input.messages) ? input.messages : [];
    const last = messages[messages.length - 1] || {};
    const subject = input.conversation?.name || last.subject || "(No Subject)";
    const combinedText = messages.map((m) => `${m.subject || ""}\n${m.bodyText ?? m.body ?? ""}`).join("\n");
    return { isBatch: true, messages, senders: messages.map((m) => m.sender), conversation: input.conversation, subject, senderLabel: formatEnvelopeSender(last.sender), combinedText };
  }
  const sender = input?.sender ?? input?.from ?? "";
  const subject = input?.subject || input?.conversation?.name || "";
  const body = input?.bodyText ?? input?.body ?? "";
  return { isBatch: false, messages: [input], senders: [sender], conversation: input?.conversation, subject: subject || "(No Subject)", senderLabel: formatEnvelopeSender(sender), combinedText: `${subject}\n${body}` };
}

function buildRuleResult(isUrgent, accountType, priority, reason, summary, rule, pattern) {
  return {
    is_urgent: isUrgent,
    account_type: accountType,
    priority,
    reason,
    summary,
    _ruleMatch: { rule, pattern }
  };
}

export function evaluatePreRules(input, settings) {
  const rules = settings?.rules;
  if (!rules) return null;
  const ctx = extractRuleInput(input);

  if (ctx.senders.length > 0) {
    const matchedNever = ctx.senders.map((s) => matchesSenderPattern(s, rules.neverUrgentSenders));
    if (matchedNever.every(Boolean)) {
      return buildRuleResult(false, "AUTOMATED", 0, `Matched ignore sender rule: ${matchedNever[0]}`, `${ctx.subject} (ignored by sender rule)`, "neverUrgentSenders", matchedNever[0]);
    }
  }

  const ignoreConv = matchesConversationPattern(ctx.conversation, rules.ignoreConversations);
  if (ignoreConv) {
    return buildRuleResult(false, "AUTOMATED", 0, `Matched ignore conversation rule: ${ignoreConv}`, `${ctx.subject} (ignored by conversation rule)`, "ignoreConversations", ignoreConv);
  }

  const ignoreKeyword = matchesKeyword(ctx.combinedText, rules.ignoreKeywords);
  if (ignoreKeyword) {
    return buildRuleResult(false, "AUTOMATED", 0, `Matched ignore keyword rule: ${ignoreKeyword}`, `${ctx.subject} (ignored by keyword rule)`, "ignoreKeywords", ignoreKeyword);
  }

  for (const s of ctx.senders) {
    const alwaysSender = matchesSenderPattern(s, rules.alwaysUrgentSenders);
    if (alwaysSender) {
      return buildRuleResult(true, "PERSONAL", 3, `Matched priority sender rule: ${alwaysSender}`, `Priority email from ${formatEnvelopeSender(s)}: ${ctx.subject}`, "alwaysUrgentSenders", alwaysSender);
    }
  }

  const alwaysConv = matchesConversationPattern(ctx.conversation, rules.alwaysUrgentConversations);
  if (alwaysConv) {
    return buildRuleResult(true, "WORK", 3, `Matched priority conversation rule: ${alwaysConv}`, `Priority conversation (${ctx.conversation?.name || ctx.conversation?.id}): ${ctx.subject}`, "alwaysUrgentConversations", alwaysConv);
  }

  const urgentKeyword = matchesKeyword(ctx.combinedText, rules.urgentKeywords);
  if (urgentKeyword) {
    return buildRuleResult(true, "WORK", 2, `Matched urgent keyword rule: ${urgentKeyword}`, `Urgent keyword ("${urgentKeyword}") in email from ${ctx.senderLabel}: ${ctx.subject}`, "urgentKeywords", urgentKeyword);
  }

  return null;
}

export function shouldSuppressForQuietHours(triageResult, settings, now = new Date()) {
  if (!triageResult?.is_urgent) return false;
  const quietHours = settings?.rules?.quietHours;
  if (!isWithinQuietHours(quietHours, now)) return false;

  const allowRuleOverride = quietHours.allowPriorityRules !== false;
  if (allowRuleOverride && triageResult._meta?.source === "rule") {
    return false;
  }
  if (triageResult._meta?.quietHoursOverride === true) {
    return false;
  }
  return true;
}
