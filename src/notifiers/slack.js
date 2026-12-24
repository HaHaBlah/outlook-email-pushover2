import { buildFooterLines, buildMetadataLines, composeBoundedMessage, escapeMarkup, escapeMarkupBounded } from "../core/notification-format.js";

function formatFullSlackText(payload) {
  const subject = payload.subject || payload.title || "Email Alert";
  const sender = String(payload.sender || "").trim();
  const to = String(payload.to || "").trim();
  const headerLines = [`*${escapeMarkup(subject)}*`];
  if (sender) headerLines.push(`*From:* ${escapeMarkup(sender)}`);
  if (to) headerLines.push(`*To:* ${escapeMarkup(to)}`);
  const header = headerLines.join("\n");

  const footerLines = buildFooterLines(payload);
  const footer = footerLines.map(escapeMarkup).join("\n");

  const rawBody = String(payload.body ?? payload.message ?? "").trim() || "(No message body)";
  const overhead = header.length + (footer ? footer.length + 4 : 2);
  const remaining = 12000 - overhead;

  if (remaining >= 1) {
    const escapedBody = escapeMarkupBounded(rawBody, remaining);
    return [header, escapedBody, footer].filter(Boolean).join("\n\n");
  }

  const plainFallback = composeBoundedMessage({
    header: [subject, ...buildMetadataLines(payload)].join("\n"),
    body: rawBody,
    footer: footerLines.join("\n"),
    maxLength: 12000
  });
  return escapeMarkupBounded(plainFallback, 12000);
}

export async function sendSlack(target, payloadInput) {
  const url = target.webhookUrl;
  if (!url) throw new Error("slack: webhookUrl is required");

  const { title, message, summarized } = payloadInput;
  const text = summarized === false
    ? formatFullSlackText(payloadInput)
    : `*${title || "Email Alert"}*\n${message || ""}`;

  const payload = { text };
  if (target.channel) payload.channel = target.channel;
  if (target.username) payload.username = target.username;
  if (target.iconEmoji) payload.icon_emoji = target.iconEmoji;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Slack error (${res.status}): ${await res.text()}`);
}
