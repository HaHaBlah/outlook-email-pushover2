import { getOrInitToken } from "../core/config.js";

export function extractRequestToken(request, headerName) {
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token");
  if (queryToken) return queryToken;

  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }

  if (headerName) {
    const custom = request.headers.get(headerName);
    if (custom) return custom.trim();
  }
  return null;
}

export async function verifyToken(request, env, key, headerName) {
  const expected = await getOrInitToken(env, key);
  const provided = extractRequestToken(request, headerName);
  if (!expected || !provided || provided !== expected) {
    return null;
  }
  return expected;
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}
