import { getOrInitToken, isSetupPending, rotateToken } from "../core/config.js";
import { getSettings, saveSettings, resetSettings } from "../core/settings.js";
import { sanitizeSettingsForExport } from "../core/secret-vault.js";
import { settingsHtml } from "../ui/settingsHtml.js";
import { renderSetupHtml } from "../ui/setupHtml.js";
import { authorizeRequest, buildAdminSessionCookie, jsonResponse, wantsHtml } from "./auth.js";

export async function handleSettingsRoute(request, env) {
  const url = new URL(request.url);
  const requiredRoles = url.pathname === "/settings/rotate-token" ? ["org_admin"] : ["org_admin", "member"];
  const auth = await authorizeRequest(request, env, {
    scope: "admin",
    key: "ADMIN_TOKEN",
    headerName: "X-Admin-Token",
    requiredRoles,
    route: url.pathname
  });
  if (!auth.ok) {
    if (auth.status === 401 && wantsHtml(request)) {
      const pending = await isSetupPending(env);
      return new Response(renderSetupHtml({ mode: pending ? "setup" : "login", fromSettings: true }), {
        status: 401,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
          "X-Frame-Options": "DENY",
          "X-Content-Type-Options": "nosniff"
        }
      });
    }
    return new Response(auth.error, { status: auth.status });
  }
  const tenant = auth.tenant;

  if (url.pathname === "/settings") {
    const acceptsJson = (request.headers.get("Accept") || "").toLowerCase().includes("application/json");
    if (request.method === "GET" && !acceptsJson) {
      const headers = {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "X-Frame-Options": "DENY",
        "X-Content-Type-Options": "nosniff"
      };
      if (auth.tokenSource === "query" && auth.token) {
        headers["Set-Cookie"] = buildAdminSessionCookie(auth.token, request.url);
      }
      return new Response(settingsHtml, { headers });
    }

    if (request.method === "GET") {
      const settings = sanitizeSettingsForExport(await getSettings(env, tenant));
      const canReadIngestToken = Boolean(auth.isCapabilityToken || auth.principal?.roles?.includes("org_admin"));
      const ingestToken = canReadIngestToken ? await getOrInitToken(env, "INGEST_TOKEN") : null;
      return jsonResponse({
        ...settings,
        _meta: {
          ingestToken,
          tenant,
          envPinnedAdmin: Boolean(env?.ADMIN_TOKEN),
          envPinnedIngest: Boolean(env?.INGEST_TOKEN),
          hasEnvPushover: Boolean(env?.PUSHOVER_APP_TOKEN && env?.PUSHOVER_USER_KEY)
        }
      }, 200, { "Cache-Control": "no-store" });
    }

    if (request.method === "POST") {
      const body = sanitizeSettingsForExport(await request.json());
      const saved = await saveSettings(env, body, tenant);
      return jsonResponse({ success: true, settings: sanitizeSettingsForExport(saved) });
    }

    return new Response("Method not allowed", { status: 405 });
  }

  if (url.pathname === "/settings/reset" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const settings = await resetSettings(env, { keepTargets: Boolean(body.keepTargets), tenant });
    return jsonResponse({ success: true, settings: sanitizeSettingsForExport(settings) });
  }

  if (url.pathname === "/settings/export" && request.method === "GET") {
    const settings = sanitizeSettingsForExport(await getSettings(env, tenant));
    return new Response(JSON.stringify(settings, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": "attachment; filename=\"email-triage-settings.json\"",
        "Cache-Control": "no-store"
      }
    });
  }

  if (url.pathname === "/settings/import" && request.method === "POST") {
    const body = sanitizeSettingsForExport(await request.json());
    const saved = await saveSettings(env, body, tenant);
    return jsonResponse({ success: true, settings: sanitizeSettingsForExport(saved) });
  }

  if (url.pathname === "/settings/rotate-token" && request.method === "POST") {
    const body = await request.json().catch(() => ({}));
    const key = body.key === "ADMIN_TOKEN" ? "ADMIN_TOKEN" : "INGEST_TOKEN";
    const envPinned = Boolean(env?.[key]);
    const nextToken = await rotateToken(env, key);
    const extraHeaders = { "Cache-Control": "no-store" };
    if (key === "ADMIN_TOKEN" && !envPinned && auth.tokenSource === "cookie") {
      extraHeaders["Set-Cookie"] = buildAdminSessionCookie(nextToken, request.url);
    }
    return jsonResponse({ success: true, key, token: nextToken, envPinned }, 200, extraHeaders);
  }

  return new Response("Not found", { status: 404 });
}
