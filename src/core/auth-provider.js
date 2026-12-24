import { DEFAULT_TENANT_CONTEXT, resolveTenantContext } from "./context.js";
import { getOrInitToken } from "./config.js";

function extractToken(request, headerName) {
  const url = new URL(request.url);
  const queryToken = url.searchParams.get("token");
  if (queryToken) return queryToken;
  const authHeader = request.headers.get("Authorization");
  if (authHeader && authHeader.toLowerCase().startsWith("bearer ")) {
    return authHeader.slice(7).trim();
  }
  return headerName ? (request.headers.get(headerName)?.trim() || null) : null;
}

export function createCapabilityTokenAuthProvider() {
  return {
    id: "capability-token",
    async authenticate(request, env, options = {}) {
      const expected = await getOrInitToken(env, options.key);
      const provided = extractToken(request, options.headerName);
      if (!expected || !provided || provided !== expected) {
        return { authenticated: false, status: 401, error: "Unauthorized" };
      }
      return {
        authenticated: true,
        status: 200,
        tenant: { ...DEFAULT_TENANT_CONTEXT },
        principal: { id: "capability-token", roles: ["org_admin", "member"] },
        token: expected,
        isCapabilityToken: true
      };
    }
  };
}

export function createRbacAuthProvider(options = {}) {
  const { verify, rolePolicy = null } = options;
  if (typeof verify !== "function") throw new Error("createRbacAuthProvider: verify function is required");

  return {
    id: "rbac",
    async authenticate(request, env, reqOptions = {}) {
      const identity = await verify(request, env, reqOptions);
      if (!identity || identity.authenticated === false) {
        return { authenticated: false, status: 401, error: identity?.error || "Unauthorized" };
      }
      const roles = Array.isArray(identity.principal?.roles)
        ? identity.principal.roles
        : (Array.isArray(identity.roles) ? identity.roles : []);
      const requiredRoles = Array.isArray(reqOptions.requiredRoles)
        ? reqOptions.requiredRoles
        : (typeof rolePolicy === "function" ? rolePolicy(reqOptions) : null);
      if (Array.isArray(requiredRoles) && requiredRoles.length > 0) {
        const allowed = requiredRoles.some((role) => roles.includes(role));
        if (!allowed) {
          return { authenticated: false, status: 403, error: "Forbidden" };
        }
      }
      return {
        authenticated: true,
        status: 200,
        tenant: resolveTenantContext(identity.tenant),
        principal: identity.principal || { id: identity.userId || "unknown", roles },
        isCapabilityToken: false
      };
    }
  };
}
