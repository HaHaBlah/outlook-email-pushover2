import { listProviders } from "./providers/index.js";
import { listNotifierSchemas } from "./notifiers/index.js";
import { handleSettingsRoute } from "./routes/settings.js";
import { handleTestRoute } from "./routes/diagnostics.js";
import { handleInboundRoute } from "./routes/inbound.js";
import { jsonResponse } from "./routes/auth.js";

export async function handleRequest(request, env) {
  const url = new URL(request.url);

  if (url.pathname === "/settings" || url.pathname.startsWith("/settings/")) {
    return handleSettingsRoute(request, env);
  }

  if (url.pathname.startsWith("/test/")) {
    return handleTestRoute(request, env);
  }

  if (url.pathname === "/inbound/email") {
    return handleInboundRoute(request, env);
  }

  if (url.pathname === "/providers" && request.method === "GET") {
    return jsonResponse({ providers: listProviders() });
  }

  if (url.pathname === "/notifiers" && request.method === "GET") {
    return jsonResponse({ notifiers: listNotifierSchemas() });
  }

  return new Response("Email triage worker is active.", {
    headers: { "Content-Type": "text/plain" }
  });
}
