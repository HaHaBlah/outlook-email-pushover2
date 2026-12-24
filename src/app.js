import { listProviders } from "./providers/index.js";
import { listNotifierSchemas } from "./notifiers/index.js";
import { handleSettingsRoute } from "./routes/settings.js";
import { handleTestRoute } from "./routes/diagnostics.js";
import { handleInboundRoute, handleInboundMessageRoute } from "./routes/inbound.js";
import { handleLandingPage, handleSetupRoute } from "./routes/setup.js";
import { jsonResponse, wantsHtml } from "./routes/auth.js";

export async function handleRequest(request, env) {
  const url = new URL(request.url);

  if (url.pathname === "/setup/init" || url.pathname === "/setup/login" || url.pathname === "/setup/logout") {
    return handleSetupRoute(request, env);
  }

  if (url.pathname === "/settings" || url.pathname.startsWith("/settings/")) {
    return handleSettingsRoute(request, env);
  }

  if (url.pathname.startsWith("/test/")) {
    return handleTestRoute(request, env);
  }

  if (url.pathname === "/inbound/email") {
    return handleInboundRoute(request, env);
  }

  if (url.pathname === "/inbound/message") {
    return handleInboundMessageRoute(request, env);
  }

  if (url.pathname === "/providers" && request.method === "GET") {
    return jsonResponse({ providers: listProviders() });
  }

  if (url.pathname === "/notifiers" && request.method === "GET") {
    return jsonResponse({ notifiers: listNotifierSchemas() });
  }

  if (url.pathname === "/" && request.method === "GET" && wantsHtml(request)) {
    return handleLandingPage(request, env);
  }

  return new Response("Email triage worker is active.", {
    headers: { "Content-Type": "text/plain" }
  });
}
