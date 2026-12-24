import { buildFooterLines, buildMetadataLines, composeBoundedMessage, truncateText } from "../core/notification-format.js";

export async function sendBark(target, payload) {
  const rawServer = (target.server || "https://api.bark.cc").replace(/\/$/, "");
  const server = /^https?:\/\//i.test(rawServer) ? rawServer : `https://${rawServer}`;
  const deviceToken = target.deviceToken;
  if (!deviceToken) throw new Error("bark: deviceToken is required");

  const isFull = payload?.summarized === false;
  const effectiveTitle = isFull
    ? truncateText(payload.subject || payload.title || "Email Alert", 120)
    : (payload?.title || "Email Alert");

  let subtitle = "";
  let effectiveBody = payload?.message || "";
  if (isFull) {
    const metaLines = buildMetadataLines(payload);
    const rawSubtitle = metaLines.join(" | ");
    if (rawSubtitle) {
      subtitle = truncateText(rawSubtitle, 180);
    }
    const overflowHeader = rawSubtitle.length > 180 ? metaLines.join("\n") : "";
    effectiveBody = composeBoundedMessage({
      header: overflowHeader,
      body: payload.body ?? payload.message,
      footer: buildFooterLines(payload).join("\n"),
      maxLength: 3500
    });
  }

  const params = new URLSearchParams({
    title: effectiveTitle,
    body: effectiveBody
  });
  if (subtitle) params.set("subtitle", subtitle);
  const effectivePriority = target.priority ?? payload?.priority;
  if (effectivePriority !== undefined && effectivePriority !== "") {
    params.set("priority", String(effectivePriority));
  }
  if (target.sound || payload?.sound) params.set("sound", target.sound || payload.sound);
  if (target.level) params.set("level", target.level);
  const group = target.group || payload?.groupKey || payload?.conversationId;
  if (group) params.set("group", String(group));
  if (target.icon) params.set("icon", target.icon);
  if (target.url) params.set("url", target.url);

  const query = params.toString();
  const endpoint = `${server}/${encodeURIComponent(deviceToken)}`;
  const res = query.length > 1000
    ? await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: query
    })
    : await fetch(`${endpoint}?${query}`, { method: "POST" });

  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`Bark error (${res.status}): ${await res.text()}`);
  }
}
