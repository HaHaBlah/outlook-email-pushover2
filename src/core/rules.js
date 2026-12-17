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
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(value);
}

export function matchesSenderPattern(sender, rawPatterns) {
  const patterns = normalizeRuleList(rawPatterns);
  if (patterns.length === 0) return null;

  const full = String(sender || "").toLowerCase();
  const address = extractEmailAddress(sender);
  const domain = address.includes("@") ? address.split("@")[1] : "";

  for (const pattern of patterns) {
    const p = pattern.toLowerCase();
    if (p.includes("*")) {
      if (matchesWildcard(address, p) || matchesWildcard(full, p)) return pattern;
      continue;
    }
    if (p.startsWith("@")) {
      if (domain === p.slice(1) || address.endsWith(p)) return pattern;
      continue;
    }
    if (p.includes("@")) {
      if (address === p || full.includes(p)) return pattern;
      continue;
    }
    if (domain === p || domain.endsWith(`.${p}`) || full.includes(p)) {
      return pattern;
    }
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
  const shiftedMs = now.getTime() + offsetMinutes * 60 * 1000;
  const local = new Date(shiftedMs);
  const current = local.getUTCHours() * 60 + local.getUTCMinutes();

  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

export function evaluatePreRules(email, settings) {
  const rules = settings?.rules;
  if (!rules) return null;

  const sender = email?.sender || "";
  const combinedText = `${email?.subject || ""}\n${email?.body || ""}`;

  const neverSender = matchesSenderPattern(sender, rules.neverUrgentSenders);
  if (neverSender) {
    return {
      is_urgent: false,
      account_type: "AUTOMATED",
      reason: `Matched ignore sender rule: ${neverSender}`,
      summary: `${email?.subject || "(No Subject)"} (ignored by sender rule)`,
      _ruleMatch: { rule: "neverUrgentSenders", pattern: neverSender }
    };
  }

  const ignoreKeyword = matchesKeyword(combinedText, rules.ignoreKeywords);
  if (ignoreKeyword) {
    return {
      is_urgent: false,
      account_type: "AUTOMATED",
      reason: `Matched ignore keyword rule: ${ignoreKeyword}`,
      summary: `${email?.subject || "(No Subject)"} (ignored by keyword rule)`,
      _ruleMatch: { rule: "ignoreKeywords", pattern: ignoreKeyword }
    };
  }

  const alwaysSender = matchesSenderPattern(sender, rules.alwaysUrgentSenders);
  if (alwaysSender) {
    return {
      is_urgent: true,
      account_type: "PERSONAL",
      reason: `Matched priority sender rule: ${alwaysSender}`,
      summary: `Priority email from ${sender}: ${email?.subject || "(No Subject)"}`,
      _ruleMatch: { rule: "alwaysUrgentSenders", pattern: alwaysSender }
    };
  }

  const urgentKeyword = matchesKeyword(combinedText, rules.urgentKeywords);
  if (urgentKeyword) {
    return {
      is_urgent: true,
      account_type: "WORK",
      reason: `Matched urgent keyword rule: ${urgentKeyword}`,
      summary: `Urgent keyword ("${urgentKeyword}") in email from ${sender}: ${email?.subject || "(No Subject)"}`,
      _ruleMatch: { rule: "urgentKeywords", pattern: urgentKeyword }
    };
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
  return true;
}
