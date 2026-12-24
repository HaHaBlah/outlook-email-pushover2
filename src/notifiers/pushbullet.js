import { buildEmailTitle, buildFooterLines, buildMetadataLines, composeBoundedMessage } from "../core/notification-format.js";

export async function sendPushbullet(target, payloadInput) {
  if (!target.accessToken) throw new Error("pushbullet: accessToken is required");

  const { title, message, priority, summarized } = payloadInput;
  const isFull = summarized === false;

  const payload = {
    type: "note",
    title: isFull ? buildEmailTitle(payloadInput, 150) : (title || "Email Alert"),
    body: isFull
      ? composeBoundedMessage({
        header: buildMetadataLines(payloadInput).join("\n"),
        body: payloadInput.body ?? message,
        footer: buildFooterLines(payloadInput).join("\n")
      })
      : (message || "")
  };
  const effectivePriority = target.priority ?? priority;
  if (effectivePriority !== undefined && effectivePriority !== "") {
    payload.priority = effectivePriority;
  }
  if (target.deviceIden) payload.device_iden = target.deviceIden;
  if (target.channelTag) payload.channel_tag = target.channelTag;

  const res = await fetch("https://api.pushbullet.com/v2/pushes", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Access-Token": target.accessToken },
    body: JSON.stringify(payload)
  });
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`Pushbullet error (${res.status}): ${await res.text()}`);
  }
}
