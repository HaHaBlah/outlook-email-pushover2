export async function sendDiscord(target, { title, message, priority, accountType }) {
  const url = target.webhookUrl;
  if (!url) throw new Error("discord: webhookUrl is required");

  const embed = {
    title: title || "Email Alert",
    description: message || "",
    color: Number(priority) >= 1 ? 0xff3b30 : 0x2ecc71
  };
  if (accountType) {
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
