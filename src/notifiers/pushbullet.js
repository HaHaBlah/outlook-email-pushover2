export async function sendPushbullet(target, { title, message, priority }) {
  if (!target.accessToken) throw new Error("pushbullet: accessToken is required");

  const payload = {
    type: "note",
    title: title || "Email Alert",
    body: message || ""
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
