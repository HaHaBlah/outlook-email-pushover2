import { getOrInitToken, rotateToken } from "../core/config.js";
import { getSettings, saveSettings, resetSettings } from "../core/settings.js";
import { settingsHtml } from "../ui/settingsHtml.js";
import { verifyToken, jsonResponse } from "./auth.js";

export async function handleSettingsRoute(request, env) {
  const url = new URL(request.url);
  const adminToken = await verifyToken(request, env, "ADMIN_TOKEN", "X-Admin-Token");
  if (!adminToken) {
    return new Response("Unauthorized", { status: 401 });
  }

  if (url.pathname === "/settings") {
    if (request.method === "GET" && !request.headers.get("Accept")?.includes("application/json")) {
      return new Response(settingsHtml, { headers: { "Content-Type": "text/html; charset=utf-8" } });
    }

    if (request.method === "GET") {
      const settings = await getSettings(env);
      const ingestToken = await getOrInitToken(env, "INGEST_TOKEN");
      return jsonResponse({ ...settings, _meta: { ingestToken } });
    }

    if (request.method === "POST") {
      const body = await request.json();
      const saved = await saveSettings(env, body);
      return jsonResponse({ success: true, settings: saved });
    }

    return new Response("Method not allowed", { status: 405 });
  }

  if (url.pathname === "/settings/reset" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const settings = await resetSettings(env, { keepTargets: Boolean(body.keepTargets) });
    return jsonResponse({ success: true, settings });
  }

  if (url.pathname === "/settings/export" && request.method === "GET") {
    const settings = await getSettings(env);
    return new Response(JSON.stringify(settings, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": "attachment; filename=\"email-triage-settings.json\""
      }
    });
  }

  if (url.pathname === "/settings/import" && request.method === "POST") {
    const body = await request.json();
    const saved = await saveSettings(env, body);
    return jsonResponse({ success: true, settings: saved });
  }

  if (url.pathname === "/settings/rotate-token" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const key = body.key === "ADMIN_TOKEN" ? "ADMIN_TOKEN" : "INGEST_TOKEN";
    const nextToken = await rotateToken(env, key);
    return jsonResponse({ success: true, key, token: nextToken });
  }

  return new Response("Not found", { status: 404 });
}
