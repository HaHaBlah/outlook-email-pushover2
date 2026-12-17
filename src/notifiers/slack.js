export async function sendSlack(target, { title, message }) {
  const url = target.webhookUrl;
  if (!url) throw new Error("slack: webhookUrl is required");

  const payload = {
    text: `*${title || "Email Alert"}*\n${message || ""}`
  };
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
