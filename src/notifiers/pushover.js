export async function sendPushover(target, { title, message, sound, priority }) {
  const token = target.token || target.appToken;
  const user = target.user || target.userKey;
  if (!token) throw new Error("pushover: app token is required");
  if (!user) throw new Error("pushover: user key is required");

  const effectivePriority = target.priority !== undefined && target.priority !== ""
    ? Number(target.priority)
    : priority;

  const body = {
    token,
    user,
    title: title || "Email Alert",
    message: message || "",
    sound: target.sound || sound || "pushover",
    priority: Number.isFinite(effectivePriority) ? effectivePriority : 0
  };

  if (target.device) body.device = target.device;
  if (target.url) body.url = target.url;
  if (target.urlTitle) body.url_title = target.urlTitle;
  if (body.priority === 2) {
    body.retry = Number(target.retry) || 60;
    body.expire = Number(target.expire) || 3600;
  }

  const response = await fetch("https://api.pushover.net/1/messages.json", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await response.json();
  if (!response.ok || data.status !== 1) {
    throw new Error(`Pushover error: ${JSON.stringify(data)}`);
  }
}
