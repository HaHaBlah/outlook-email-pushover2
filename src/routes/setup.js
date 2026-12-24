import { getExistingToken, getOrInitToken, isSetupPending, setInitialToken } from "../core/config.js";
import { renderSetupHtml } from "../ui/setupHtml.js";
import {
  authorizeRequest,
  buildAdminSessionCookie,
  constantTimeEqual,
  isSameOriginRequest,
  jsonResponse
} from "./auth.js";

const MIN_CUSTOM_TOKEN_LENGTH = 8;

function htmlResponse(html, status = 200, extraHeaders = {}) {
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      ...extraHeaders
    }
  });
}

export async function handleLandingPage(request, env) {
  const auth = await authorizeRequest(request, env, {
    scope: "admin",
    key: "ADMIN_TOKEN",
    headerName: "X-Admin-Token",
    route: "/"
  });
  if (auth.ok) {
    const headers = { Location: new URL("/settings", request.url).toString() };
    if (auth.tokenSource === "query" && auth.token) {
      headers["Set-Cookie"] = buildAdminSessionCookie(auth.token, request.url);
    }
    return new Response(null, { status: 302, headers });
  }
  const pending = await isSetupPending(env);
  return htmlResponse(renderSetupHtml({ mode: pending ? "setup" : "login" }), 200);
}

export async function handleSetupRoute(request, env) {
  const url = new URL(request.url);

  if (url.pathname === "/setup/init") {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!isSameOriginRequest(request, { requireHeader: false })) {
      return jsonResponse({ error: "Cross-origin setup requests are forbidden." }, 403);
    }
    if (!(await isSetupPending(env))) {
      return jsonResponse({ error: "Workspace is already initialized. Please sign in." }, 403);
    }
    const body = await request.json().catch(() => ({}));
    const rawCustom = typeof body?.adminToken === "string" ? body.adminToken.trim() : "";
    if (rawCustom && rawCustom.length < MIN_CUSTOM_TOKEN_LENGTH) {
      return jsonResponse({ error: `Custom admin token must be at least ${MIN_CUSTOM_TOKEN_LENGTH} characters.` }, 400);
    }
    let adminToken;
    try {
      adminToken = await setInitialToken(env, "ADMIN_TOKEN", rawCustom || undefined);
    } catch {
      return jsonResponse({ error: "Workspace is already initialized. Please sign in." }, 403);
    }
    try {
      await getOrInitToken(env, "INGEST_TOKEN");
    } catch {
      void 0;
    }
    return jsonResponse(
      { success: true, adminToken, redirectUrl: "/settings?welcome=1" },
      200,
      {
        "Set-Cookie": buildAdminSessionCookie(adminToken, request.url),
        "Cache-Control": "no-store"
      }
    );
  }

  if (url.pathname === "/setup/login") {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!isSameOriginRequest(request, { requireHeader: false })) {
      return jsonResponse({ error: "Cross-origin login requests are forbidden." }, 403);
    }
    const body = await request.json().catch(() => ({}));
    const provided = typeof body?.token === "string" ? body.token.trim() : "";
    const expected = await getExistingToken(env, "ADMIN_TOKEN");
    if (!expected || !provided || !constantTimeEqual(provided, expected)) {
      return jsonResponse({ error: "Invalid admin token. Please check and try again." }, 401);
    }
    return jsonResponse(
      { success: true, redirectUrl: "/settings" },
      200,
      {
        "Set-Cookie": buildAdminSessionCookie(expected, request.url),
        "Cache-Control": "no-store"
      }
    );
  }

  if (url.pathname === "/setup/logout") {
    if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
    if (!isSameOriginRequest(request, { requireHeader: false })) {
      return jsonResponse({ error: "Cross-origin logout requests are forbidden." }, 403);
    }
    return jsonResponse(
      { success: true },
      200,
      {
        "Set-Cookie": buildAdminSessionCookie("", request.url, { clear: true }),
        "Cache-Control": "no-store"
      }
    );
  }

  return new Response("Not found", { status: 404 });
}
