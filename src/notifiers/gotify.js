export async function sendGotify(target, { title, message, priority }) {
  const url = (target.server || "").replace(/\/$/, "");
  if (!url) throw new Error("gotify: server is required");
  const appToken = target.appToken;
  if (!appToken) throw new Error("gotify: appToken is required");

  const effectivePriority = target.priority !== undefined && target.priority !== ""
    ? Number(target.priority)
    : (priority !== undefined ? Number(priority) : 5);

  const body = {
    title: title || "Email Alert",
    message: message || "",
    priority: Number.isFinite(effectivePriority) ? effectivePriority : 5
  };
  if (target.clickUrl) {
    body.extras = { "client::notification": { click: { url: target.clickUrl } } };
  }

  const res = await fetch(`${url}/message`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${appToken}` },
    body: JSON.stringify(body)
  });
  if (res.status !== 200 && res.status !== 201) {
    throw new Error(`Gotify error (${res.status}): ${await res.text()}`);
  }
}
