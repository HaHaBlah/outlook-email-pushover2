export async function sendBark(target, { title, message, sound, priority }) {
  const rawServer = (target.server || "https://api.bark.cc").replace(/\/$/, "");
  const server = /^https?:\/\//i.test(rawServer) ? rawServer : `https://${rawServer}`;
  const deviceToken = target.deviceToken;
  if (!deviceToken) throw new Error("bark: deviceToken is required");

  const params = new URLSearchParams({
    title: title || "Email Alert",
    body: message || ""
  });
  const effectivePriority = target.priority ?? priority;
  if (effectivePriority !== undefined && effectivePriority !== "") {
    params.set("priority", String(effectivePriority));
  }
  if (target.sound || sound) params.set("sound", target.sound || sound);
  if (target.level) params.set("level", target.level);
  if (target.group) params.set("group", target.group);
  if (target.icon) params.set("icon", target.icon);
  if (target.url) params.set("url", target.url);

  const res = await fetch(`${server}/${encodeURIComponent(deviceToken)}?${params}`, { method: "POST" });
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`Bark error (${res.status}): ${await res.text()}`);
  }
}
