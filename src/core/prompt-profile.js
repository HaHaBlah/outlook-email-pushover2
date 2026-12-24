import { formatEnvelopeSender, isEnvelopeBatch, parseFiniteNumber } from "./envelope.js";

const VALID_NOTIFY_POLICIES = new Set(["always", "if_urgent", "never"]);

export const DEFAULT_PROMPT_PROFILE = {
  id: "default",
  name: "Default Triage Profile",
  categories: [
    {
      id: "critical_security", label: "Critical Security & Outages", priority: 3, notify: "always",
      enabled: true, quietHoursOverride: true, targetFilter: null,
      promptGuidance: "Security alerts, account lockouts, production outages, or severe failures needing immediate action."
    },
    {
      id: "work_blocker", label: "Work Blockers & Decisions", priority: 2, notify: "if_urgent",
      enabled: true, quietHoursOverride: false, targetFilter: null,
      promptGuidance: "Someone explicitly blocked on your approval, review, contract, offer, or timely response."
    },
    {
      id: "personal_reply", label: "Direct Personal Replies", priority: 2, notify: "if_urgent",
      enabled: true, quietHoursOverride: false, targetFilter: null,
      promptGuidance: "Direct human messages, replies to threads you started, or time-sensitive personal requests."
    },
    {
      id: "newsletter_noise", label: "Newsletters, Promos & Routine Noise", priority: 0, notify: "never",
      enabled: true, quietHoursOverride: false, targetFilter: null,
      promptGuidance: "Promotions, newsletters, receipts, shipping alerts, social media pings, and routine automated digests."
    }
  ]
};

function clampPriority(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.max(0, Math.min(3, Math.round(num))) : 1;
}

function normalizeCategory(cat, index) {
  if (!cat || typeof cat !== "object") return null;
  const id = String(cat.id || `category_${index + 1}`).trim();
  const priority = clampPriority(cat.priority);
  const rawNotify = String(cat.notify || "").toLowerCase();
  const notify = VALID_NOTIFY_POLICIES.has(rawNotify) ? rawNotify : (priority === 0 ? "never" : "if_urgent");
  return {
    id, label: String(cat.label || id).trim(), priority, notify,
    enabled: cat.enabled !== false, quietHoursOverride: Boolean(cat.quietHoursOverride),
    promptGuidance: String(cat.promptGuidance || "").trim(),
    targetFilter: cat.targetFilter && typeof cat.targetFilter === "object" ? { ...cat.targetFilter } : null
  };
}

export function normalizePromptProfile(profile) {
  const defaults = () => DEFAULT_PROMPT_PROFILE.categories.map((c) => ({ ...c }));
  if (Array.isArray(profile)) {
    const categories = profile.map(normalizeCategory).filter(Boolean);
    return { id: "custom", name: "Custom Triage Profile", categories: categories.length > 0 ? categories : defaults() };
  }
  if (!profile || typeof profile !== "object") {
    return { id: DEFAULT_PROMPT_PROFILE.id, name: DEFAULT_PROMPT_PROFILE.name, categories: defaults() };
  }
  const categories = Array.isArray(profile.categories) ? profile.categories.map(normalizeCategory).filter(Boolean) : defaults();
  return { id: String(profile.id || "custom").trim(), name: String(profile.name || "Custom Triage Profile").trim(), categories };
}

export function projectProfileForDecisionModel(profile) {
  const enabled = normalizePromptProfile(profile).categories.filter((c) => c.enabled);
  const priorities = {};
  const exclusions = [];
  for (const cat of enabled) {
    priorities[cat.id] = cat.priority;
    if (cat.priority === 0 || cat.notify === "never") exclusions.push(cat.id);
  }
  return { labels: enabled.map((c) => c.id), priorities, exclusions, categories: enabled };
}

function formatAttachmentsLine(attachmentsMeta) {
  if (!Array.isArray(attachmentsMeta) || attachmentsMeta.length === 0) return "";
  return attachmentsMeta.map((att) => {
    const label = att.name || att.mimeType || "attachment";
    const duration = parseFiniteNumber(att.durationSec);
    const details = [att.mimeType && att.name ? att.mimeType : "", duration !== null ? `${duration}s` : ""].filter(Boolean);
    return details.length > 0 ? `${label} (${details.join(", ")})` : label;
  }).join(", ");
}

function formatChatLine(msg) {
  const stamp = msg.date ? `[${msg.date}] ` : "";
  const quote = msg.quotedMessage?.text
    ? ` [replying to ${msg.quotedMessage.sender ? `${msg.quotedMessage.sender}: ` : ""}"${msg.quotedMessage.text.slice(0, 120)}"]`
    : "";
  const attachments = formatAttachmentsLine(msg.attachmentsMeta);
  return `${stamp}${formatEnvelopeSender(msg.sender)}:${quote} ${msg.bodyText ?? msg.body ?? ""}${attachments ? ` [attachments: ${attachments}]` : ""}`.trim();
}

function formatModifiers(settings) {
  let suffix = "";
  if (settings?.sensitivity === "high") suffix += "\n\nSENSITIVITY: High. Err on the side of marking borderline messages as urgent.";
  else if (settings?.sensitivity === "low") suffix += "\n\nSENSITIVITY: Low. Only mark truly critical or time-sensitive messages as urgent.";
  if (settings?.summarize === false) suffix += "\n\nSUMMARIZATION: Disabled. Do not generate a summary; set \"summary\" to \"\" or omit it.";
  return suffix;
}

function flattenForLegacy(input) {
  if (isEnvelopeBatch(input)) {
    const messages = Array.isArray(input.messages) ? input.messages : [];
    const last = messages[messages.length - 1] || {};
    return {
      sender: formatEnvelopeSender(last.sender),
      subject: input.conversation?.name || last.subject || "(No Subject)",
      body: messages.map(formatChatLine).join("\n"),
      to: last.to || "", date: last.date || ""
    };
  }
  return {
    sender: formatEnvelopeSender(input?.sender ?? input?.from),
    subject: input?.subject || "(No Subject)",
    body: input?.bodyText ?? input?.body ?? "",
    to: input?.to || "", date: input?.date || ""
  };
}

export function renderLegacyPrompt(template, input, settings = {}) {
  const email = flattenForLegacy(input);
  const replacements = {
    "{{sender}}": email.sender || "Unknown Sender",
    "{{subject}}": email.subject || "(No Subject)",
    "{{body}}": email.body || "",
    "{{to}}": email.to || "",
    "{{date}}": email.date || ""
  };
  let prompt = template || "";
  let hasTokens = false;
  for (const [token, value] of Object.entries(replacements)) {
    if (prompt.includes(token)) {
      hasTokens = true;
      prompt = prompt.split(token).join(value);
    }
  }
  if (!hasTokens) {
    prompt += `\n\nINCOMING EMAIL:\n- SENDER: ${replacements["{{sender}}"]}\n- SUBJECT: ${replacements["{{subject}}"]}\n- BODY: ${replacements["{{body}}"]}`;
  }
  return prompt + formatModifiers(settings);
}

function renderInputSection(input) {
  if (isEnvelopeBatch(input) || input?.source?.kind === "chat") {
    const messages = isEnvelopeBatch(input) ? (input.messages || []) : [input];
    const contextMessages = isEnvelopeBatch(input) ? (input.contextMessages || []) : [];
    const conv = input.conversation || {};
    const flags = [
      messages.some((m) => m.signals?.isDirectMessage) ? "DM" : "",
      messages.some((m) => m.signals?.mentionsMe) ? "mentions_me" : "",
      messages.some((m) => m.signals?.isReplyToMe) ? "reply_to_me" : "",
      messages.some((m) => m.signals?.isSystemEvent) ? "system_event" : ""
    ].filter(Boolean);
    const lines = [
      "INCOMING CHAT:",
      `- SOURCE: ${input.source?.kind || "chat"}/${input.source?.provider || "chat"}`,
      `- CONVERSATION: ${conv.type || "dm"} "${conv.name || conv.id || "unknown"}" (id: ${conv.id || "unknown"})`,
      `- SIGNALS: ${flags.length > 0 ? flags.join(", ") : "none"}`
    ];
    if (contextMessages.length > 0) lines.push("", "RECENT CONTEXT (already triaged):", ...contextMessages.map(formatChatLine));
    lines.push("", "NEW MESSAGES TO EVALUATE:", ...messages.map(formatChatLine));
    return lines.join("\n");
  }

  const kind = input?.source?.kind || "email";
  const attachments = formatAttachmentsLine(input?.attachmentsMeta);
  const lines = kind === "email"
    ? [
      "INCOMING EMAIL:", `- SOURCE: email/${input?.source?.provider || "email"}`,
      `- FROM: ${formatEnvelopeSender(input?.sender ?? input?.from)}`, `- TO: ${input?.to || ""}`,
      `- DATE: ${input?.date || ""}`, `- SUBJECT: ${input?.subject || "(No Subject)"}`,
      `- BODY: ${input?.bodyText ?? input?.body ?? ""}`
    ]
    : [
      kind === "notification" ? "INCOMING NOTIFICATION:" : "INCOMING EVENT:",
      `- SOURCE: ${kind}/${input?.source?.provider || kind}`,
      `- SENDER: ${formatEnvelopeSender(input?.sender ?? input?.from)}`,
      `- CONVERSATION: ${input?.conversation?.type || "broadcast"} "${input?.conversation?.name || input?.conversation?.id || ""}"`,
      `- SUBJECT: ${input?.subject || ""}`, `- DATE: ${input?.date || ""}`,
      `- LABELS: ${Array.isArray(input?.labels) ? input.labels.join(", ") : ""}`,
      `- BODY: ${input?.bodyText ?? input?.body ?? ""}`
    ];
  if (attachments) lines.push(`- ATTACHMENTS: ${attachments}`);
  return lines.join("\n");
}

export function composePrompt(profile, batchOrEnvelope, settings = {}) {
  const enabled = normalizePromptProfile(profile).categories.filter((c) => c.enabled).sort((a, b) => b.priority - a.priority);
  const inclusions = enabled.filter((c) => c.priority > 0 && c.notify !== "never");
  const exclusions = enabled.filter((c) => c.priority === 0 || c.notify === "never");
  const sections = ["You are an executive priority triage assistant. Classify the incoming message input using the prioritized categories below."];
  if (inclusions.length > 0) {
    sections.push("CLASSIFICATION CATEGORIES (highest priority first):\n" + inclusions.map((c) => `- [priority ${c.priority}] ${c.id} (${c.label}, notify: ${c.notify}): ${c.promptGuidance}`).join("\n"));
  }
  if (exclusions.length > 0) {
    sections.push("EXCLUSIONS (always \"is_urgent\": false, \"priority\": 0):\n" + exclusions.map((c) => `- ${c.id} (${c.label}): ${c.promptGuidance}`).join("\n"));
  }
  sections.push(renderInputSection(batchOrEnvelope));
  const outputShape = {
    is_urgent: true, priority: 2, category_id: inclusions[0]?.id || "work_blocker",
    account_type: "WORK", confidence: 0.9, reason: "1-sentence specific reason."
  };
  if (settings?.summarize !== false) outputShape.summary = "1-2 sentence concise summary.";
  return sections.join("\n\n") + formatModifiers(settings)
    + "\n\nOUTPUT SPECIFICATION:\nReturn ONLY a valid, parseable JSON object (no markdown backticks):\n"
    + JSON.stringify(outputShape, null, 2);
}
