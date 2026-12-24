import { getExistingToken } from "../core/config.js";
import { DEFAULT_TENANT_CONTEXT, resolveTenantContext } from "../core/context.js";

export const ADMIN_SESSION_COOKIE = "et_admin_token";
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export function constantTimeEqual(a, b) {
  const left = new TextEncoder().encode(String(a || ""));
  const right = new TextEncoder().encode(String(b || ""));
  const maxLen = Math.max(left.length, right.length);
  let diff = left.length ^ right.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (left[i] || 0) ^ (right[i] || 0);
  }
  return diff === 0;
}

export function wantsHtml(request) {
  const accept = (request.headers.get("Accept") || "").toLowerCase();
  return accept.includes("text/html") && !accept.includes("application/json");
}

export function parseCookie(request, name) {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader || !name) return null;
  const pairs = cookieHeader.split(";");
  for (const part of pairs) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key !== name) continue;
    const rawVal = part.slice(idx + 1).trim();
    if (!rawVal) return null;
    try {
      return decodeURIComponent(rawVal);
    } catch {
      return rawVal;
    }
  }
  return null;
}

export function buildAdminSessionCookie(token, requestUrl, options = {}) {
  const secure = new URL(requestUrl).protocol === "https:" ? "; Secure" : "";
  if (options.clear) {
    return `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
  }
  return `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(String(token || ""))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${COOKIE_MAX_AGE_SECONDS}${secure}`;
}

export function isSameOriginRequest(request, options = {}) {
  const expectedOrigin = new URL(request.url).origin;
  const origin = request.headers.get("Origin");
  const fetchSite = (request.headers.get("Sec-Fetch-Site") || "").toLowerCase();
  if (origin && origin !== expectedOrigin) return false;
  if (fetchSite && fetchSite !== "same-origin") return false;
  if (options.requireHeader && !origin && !fetchSite) return false;
  return true;
}

export function extractRequestTokenWithSource(request, headerName, cookieName) {
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token");
  if (queryToken) return { token: queryToken, source: "query" };

  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, source: "bearer" };
  }

  if (headerName) {
    const custom = request.headers.get(headerName);
    if (custom) {
      const trimmed = custom.trim();
      if (trimmed) return { token: trimmed, source: "header" };
    }
  }

  if (cookieName) {
    const cookieVal = parseCookie(request, cookieName);
    if (cookieVal) return { token: cookieVal, source: "cookie" };
  }

  return { token: null, source: null };
}

export function extractRequestToken(request, headerName, cookieName) {
  return extractRequestTokenWithSource(request, headerName, cookieName).token;
}

export async function verifyToken(request, env, key, headerName, cookieName) {
  const expected = await getExistingToken(env, key);
  const { token: provided } = extractRequestTokenWithSource(request, headerName, cookieName);
  if (!expected || !provided || !constantTimeEqual(provided, expected)) {
    return null;
  }
  return expected;
}

export async function authorizeRequest(request, env, options = {}) {
  const { key, headerName, scope = "admin", requiredRoles = null, route = "" } = options;
  const cookieName = options.cookieName !== undefined
    ? options.cookieName
    : (scope !== "ingest" && key === "ADMIN_TOKEN" ? ADMIN_SESSION_COOKIE : null);

  if (env?.AUTH_PROVIDER && typeof env.AUTH_PROVIDER.authenticate === "function") {
    const res = await env.AUTH_PROVIDER.authenticate(request, env, { key, headerName, cookieName, scope, requiredRoles, route });
    if (!res?.authenticated) {
      return {
        ok: false,
        status: res?.status === 403 ? 403 : 401,
        error: res?.error || (res?.status === 403 ? "Forbidden" : "Unauthorized")
      };
    }
    return {
      ok: true,
      tenant: resolveTenantContext(res.tenant),
      principal: res.principal || null,
      token: res.token || null,
      tokenSource: res.tokenSource || null,
      isCapabilityToken: Boolean(res.isCapabilityToken)
    };
  }

  const expected = await getExistingToken(env, key);
  const { token: provided, source } = extractRequestTokenWithSource(request, headerName, cookieName);
  if (!expected || !provided || !constantTimeEqual(provided, expected)) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  const method = (request.method || "GET").toUpperCase();
  if (source === "cookie" && method !== "GET" && method !== "HEAD" && !isSameOriginRequest(request, { requireHeader: true })) {
    return { ok: false, status: 403, error: "Forbidden" };
  }

  return {
    ok: true,
    tenant: { ...DEFAULT_TENANT_CONTEXT },
    principal: null,
    token: expected,
    tokenSource: source,
    isCapabilityToken: true
  };
}

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders }
  });
}
