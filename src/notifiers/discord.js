import { composeBoundedMessage, truncateText } from "../core/notification-format.js";

export async function sendDiscord(target, payloadInput) {
  const url = target.webhookUrl;
  if (!url) throw new Error("discord: webhookUrl is required");

  const { title, message, priority, accountType, sender, to, subject, body, reason, summarized, includeReason, includeAccountType } = payloadInput;
  const isFull = summarized === false;

  const embed = isFull
    ? {
      title: truncateText(subject || title || "Email Alert", 256),
      description: composeBoundedMessage({
        body: body ?? message,
        footer: includeReason !== false && reason ? `Reason: ${reason}` : "",
        maxLength: 3800
      }),
      color: Number(priority) >= 1 ? 0xff3b30 : 0x2ecc71
    }
    : {
      title: title || "Email Alert",
      description: message || "",
      color: Number(priority) >= 1 ? 0xff3b30 : 0x2ecc71
    };

  if (isFull) {
    const cleanSender = String(sender || "").trim();
    const cleanTo = String(to || "").trim();
    if (cleanSender) {
      embed.author = { name: truncateText(`From: ${cleanSender}`, 256) };
    }
    const fields = [];
    if (cleanSender) fields.push({ name: "From", value: truncateText(cleanSender, 256), inline: true });
    if (cleanTo) fields.push({ name: "To", value: truncateText(cleanTo, 256), inline: true });
    if (fields.length > 0) embed.fields = fields;
  }

  if (accountType && (!isFull || includeAccountType !== false)) {
    embed.footer = { text: `Category: ${accountType}` };
  }

  const payload = { embeds: [embed] };
  if (target.username) payload.username = target.username;
  if (target.avatarUrl) payload.avatar_url = target.avatarUrl;
  if (target.mentionPrefix) payload.content = target.mentionPrefix;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Discord error (${res.status}): ${await res.text()}`);
}
