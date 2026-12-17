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

  const { title, message, priority, accountType, reason, summary, sender, subject } = payloadInput;
  const headers = parseHeaders(target.headers);
  const payload = {
    title: title || "Email Alert",
    message: message || "",
    priority: target.priority ?? (priority !== undefined ? priority : 0),
    account_type: accountType || undefined,
    reason: reason || undefined,
    summary: summary || undefined,
    sender: sender || undefined,
    subject: subject || undefined,
    timestamp: new Date().toISOString()
  };

  const res = await fetch(url, {
    method: String(target.method || "POST").toUpperCase(),
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`Webhook error (${res.status}): ${await res.text()}`);
}
