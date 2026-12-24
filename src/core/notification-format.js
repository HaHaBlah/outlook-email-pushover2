const textEncoder = new TextEncoder();

export function utf8ByteLength(text) {
  return textEncoder.encode(String(text ?? "")).length;
}

export function truncateText(text, maxLength) {
  const str = String(text ?? "");
  if (!Number.isFinite(maxLength)) return str;
  if (maxLength <= 0) return "";
  if (str.length <= maxLength) return str;
  if (maxLength === 1) return "…";
  let out = "";
  const budget = maxLength - 1;
  for (const ch of str) {
    if (out.length + ch.length > budget) break;
    out += ch;
  }
  return out + "…";
}

export function truncateUtf8Bytes(text, maxBytes) {
  const str = String(text ?? "");
  if (!Number.isFinite(maxBytes)) return str;
  if (maxBytes <= 0) return "";
  if (utf8ByteLength(str) <= maxBytes) return str;
  const ellipsisBytes = utf8ByteLength("…");
  if (maxBytes < ellipsisBytes) return "";
  if (maxBytes === ellipsisBytes) return "…";
  let out = "";
  let used = 0;
  const budget = maxBytes - ellipsisBytes;
  for (const ch of str) {
    const chBytes = utf8ByteLength(ch);
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return out + "…";
}

export function escapeMarkup(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function escapeMarkupBounded(text, maxLength) {
  const str = String(text ?? "");
  const full = escapeMarkup(str);
  if (!Number.isFinite(maxLength)) return full;
  if (maxLength <= 0) return "";
  if (full.length <= maxLength) return full;
  if (maxLength === 1) return "…";
  let out = "";
  const budget = maxLength - 1;
  for (const ch of str) {
    const escaped = ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch;
    if (out.length + escaped.length > budget) break;
    out += escaped;
  }
  return out + "…";
}

export function formatShortSender(sender) {
  const raw = String(sender || "").trim();
  if (!raw || raw.toLowerCase() === "unknown sender") return "";
  const angleMatch = raw.match(/^(.*?)<([^>]*)>/);
  if (angleMatch) {
    const displayName = angleMatch[1].trim().replace(/^["']+|["']+$/g, "").trim();
    const address = angleMatch[2].trim();
    const candidate = displayName || address;
    return candidate.toLowerCase() === "unknown sender" ? "" : candidate;
  }
  return raw;
}

export function buildEmailTitle(payload, maxLength = 120) {
  const shortSender = formatShortSender(payload?.sender);
  const subject = String(payload?.subject || payload?.title || "Email Alert").trim() || "Email Alert";
  const combined = shortSender ? `${shortSender} — ${subject}` : subject;
  return truncateText(combined, maxLength);
}

export function buildMetadataLines(payload) {
  const lines = [];
  const sender = String(payload?.sender || "").trim();
  const to = String(payload?.to || "").trim();
  if (sender) lines.push(`From: ${sender}`);
  if (to) lines.push(`To: ${to}`);
  return lines;
}

export function buildFooterLines(payload) {
  const lines = [];
  const reason = String(payload?.reason || "").trim();
  const accountType = String(payload?.accountType || "").trim();
  if (payload?.includeReason !== false && reason) {
    lines.push(`Reason: ${reason}`);
  }
  if (payload?.includeAccountType !== false && accountType) {
    lines.push(`Type: ${accountType}`);
  }
  return lines;
}

export function composeBoundedMessage({ header = "", body = "", footer = "", maxLength = Infinity, maxBytes = Infinity } = {}) {
  const cleanHeader = String(header || "").trim();
  const cleanBody = String(body || "").trim() || "(No message body)";
  const cleanFooter = String(footer || "").trim();
  const combined = [cleanHeader, cleanBody, cleanFooter].filter(Boolean).join("\n\n");

  const fitsLength = !Number.isFinite(maxLength) || combined.length <= maxLength;
  const fitsBytes = !Number.isFinite(maxBytes) || utf8ByteLength(combined) <= maxBytes;
  if (fitsLength && fitsBytes) {
    return combined;
  }

  const prefix = cleanHeader ? `${cleanHeader}\n\n` : "";
  const suffix = cleanFooter ? `\n\n${cleanFooter}` : "";
  const charBudget = Number.isFinite(maxLength) ? maxLength - prefix.length - suffix.length : Infinity;
  const byteBudget = Number.isFinite(maxBytes) ? maxBytes - utf8ByteLength(prefix) - utf8ByteLength(suffix) : Infinity;

  if (charBudget < 1 || byteBudget < utf8ByteLength("…")) {
    let fallback = truncateText(combined, maxLength);
    fallback = truncateUtf8Bytes(fallback, maxBytes);
    return fallback;
  }

  let boundedBody = truncateText(cleanBody, charBudget);
  boundedBody = truncateUtf8Bytes(boundedBody, byteBudget);
  return `${prefix}${boundedBody}${suffix}`;
}
