import { parseEmail } from "../core/parse-email.js";
import { runTriage } from "../core/triage.js";
import { dispatchNotifications, getNotificationTargets, getSettings } from "../core/settings.js";
import { sendTestToTarget, fetchTelegramChats } from "../notifiers/index.js";
import { verifyToken, jsonResponse } from "./auth.js";

async function extractTestEmail(request, maxBodyLength) {
  if (request.method === "GET") {
    return {
      from: "Test Sender <test@example.com>",
      subject: "Test Urgent Subject",
      body: "This is a test email body for simulating urgent notifications. Please reply today."
    };
  }
  const contentType = request.headers.get("content-type") || "";
  const bodyText = await request.text();
  if (!bodyText) {
    return { from: "Unknown Sender", subject: "(No Subject)", body: "" };
  }
  if (contentType.includes("application/json") || bodyText.trim().startsWith("{")) {
    return parseEmail(bodyText, { maxBodyLength });
  }
  return parseEmail(bodyText, { maxBodyLength });
}

export async function handleTestRoute(request, env) {
  const url = new URL(request.url);
  const adminToken = await verifyToken(request, env, "ADMIN_TOKEN", "X-Admin-Token");
  if (!adminToken) {
    return new Response("Unauthorized", { status: 401 });
  }

  if (url.pathname === "/test/inbound") {
    const settings = await getSettings(env);
    const parsed = await extractTestEmail(request, settings.maxBodyLength);
    try {
      const result = await runTriage(parsed.from || "Unknown Sender", parsed.subject || "(No Subject)", parsed.body || "", env, {
        settings,
        dispatchNotifications
      });
      return jsonResponse(result);
    } catch (err) {
      return jsonResponse({ status: "error", error: err.message }, 502);
    }
  }

  if (url.pathname === "/test/ai") {
    const settings = await getSettings(env);
    const body = await request.json().catch(() => ({}));
    try {
      const result = await runTriage(body.sender || "test@example.com", body.subject || "Test", body.body || "", env, {
        dryRun: true,
        settings
      });
      return jsonResponse(result);
    } catch (err) {
      return jsonResponse({ status: "error", error: err.message }, 502);
    }
  }

  if (url.pathname === "/test/telegram/chats" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    try {
      const chats = await fetchTelegramChats(body.botToken);
      return jsonResponse({ status: "ok", chats });
    } catch (err) {
      return jsonResponse({ status: "error", message: err.message }, 400);
    }
  }

  if (url.pathname === "/test/notify" && request.method === "POST") {
    const target = await request.json().catch(() => null);
    if (!target || !target.type) {
      return jsonResponse({ status: "error", message: "Target payload with type is required" }, 400);
    }
    try {
      const result = await sendTestToTarget(target);
      return jsonResponse({ status: "sent", message: "Test notification sent successfully", result });
    } catch (err) {
      return jsonResponse({ status: "error", message: err.message }, 502);
    }
  }

  if (url.pathname.startsWith("/test/notify/")) {
    const targetId = url.pathname.split("/").pop();
    const targets = await getNotificationTargets(env);
    const target = targets.find((t) => t.id === targetId || t.type === targetId);
    if (!target) {
      return jsonResponse({ targetId, status: "error", message: `Target not found: ${targetId}` }, 404);
    }
    try {
      const result = await sendTestToTarget(target);
      return jsonResponse({ targetId: target.id || targetId, status: "sent", message: "Test notification sent successfully", result });
    } catch (err) {
      return jsonResponse({ targetId: target.id || targetId, status: "error", message: err.message }, 502);
    }
  }

  return new Response("Not found", { status: 404 });
}
