import { buildEmailTitle, buildFooterLines, buildMetadataLines, composeBoundedMessage } from "../core/notification-format.js";

function parseHeaders(headers) {
  if (!headers) return {};
  if (typeof headers === "string") {
    try {
      const parsed = JSON.parse(headers);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof headers === "object" ? headers : {};
}

export async function sendWebhook(target, payloadInput) {
  const url = target.url || target.webhookUrl;
  if (!url) throw new Error("webhook: url is required");

  const { title, message, priority, accountType, reason, summary, sender, to, subject, body, date, summarized } = payloadInput;
  const isFull = summarized === false;
  const resolvedTitle = title || (isFull ? buildEmailTitle(payloadInput, 150) : "Email Alert");
  const resolvedMessage = message || (isFull
    ? composeBoundedMessage({
      header: buildMetadataLines(payloadInput).join("\n"),
      body: body ?? message,
      footer: buildFooterLines(payloadInput).join("\n")
    })
    : "");
  const headers = parseHeaders(target.headers);
  const payload = {
    title: resolvedTitle,
    message: resolvedMessage,
    priority: target.priority ?? (priority !== undefined ? priority : 0),
    account_type: accountType || undefined,
    reason: reason || undefined,
    summary: summary || undefined,
    sender: sender || undefined,
    to: to || undefined,
    subject: subject || undefined,
    body: body || undefined,
    date: date || undefined,
    summarized: summarized !== undefined ? Boolean(summarized) : undefined,
    timestamp: new Date().toISOString()
  };

  const res = await fetch(url, {
    method: String(target.method || "POST").toUpperCase(),
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Webhook error (${res.status}): ${await res.text()}`);
}
