export const DEFAULT_TENANT_CONTEXT = Object.freeze({
  orgId: "default",
  userId: "default",
  accountId: "default"
});

function cleanPart(value) {
  if (typeof value !== "string") return "default";
  const trimmed = value.trim();
  return trimmed || "default";
}

export function resolveTenantContext(input) {
  if (typeof input === "string") {
    return {
      orgId: cleanPart(input),
      userId: "default",
      accountId: "default"
    };
  }
  if (input && typeof input === "object") {
    return {
      orgId: cleanPart(input.orgId),
      userId: cleanPart(input.userId),
      accountId: cleanPart(input.accountId)
    };
  }
  return { ...DEFAULT_TENANT_CONTEXT };
}

export function isDefaultTenant(tenant) {
  const resolved = resolveTenantContext(tenant);
  return resolved.orgId === "default" && resolved.userId === "default";
}

export function tenantScopeKey(tenant, ...parts) {
  const resolved = resolveTenantContext(tenant);
  return [resolved.orgId, resolved.userId, ...parts.map((part) => String(part ?? ""))].join(":");
}

export function normalizeHooks(hooks) {
  if (!hooks) return [];
  const list = Array.isArray(hooks) ? hooks : [hooks];
  return list.filter((item) => item && typeof item === "object");
}

export async function runLifecycleHook(hooks, name, args = []) {
  const normalized = normalizeHooks(hooks);
  const callArgs = Array.isArray(args) ? [...args] : [args];
  let result;

  for (const hook of normalized) {
    const fn = hook[name];
    if (typeof fn !== "function") continue;
    if (name === "onError") {
      try {
        await fn(...callArgs);
      } catch (hookErr) {
        console.error("Lifecycle onError hook failed:", hookErr);
      }
      continue;
    }
    const next = await fn(...callArgs);
    if (next === undefined) continue;
    if (name === "beforeRules" && next && typeof next === "object") {
      callArgs[1] = next;
      result = next;
    } else if (name === "beforeModel") {
      if (typeof next === "string") {
        callArgs[2] = next;
        result = next;
      } else if (next && typeof next === "object") {
        if (typeof next.prompt === "string") callArgs[2] = next.prompt;
        result = next;
        if (next.verdict) return { ...next, prompt: callArgs[2] };
      }
    } else if (name === "afterTriage" && next && typeof next === "object") {
      callArgs[2] = next;
      result = next;
    } else {
      result = next;
    }
  }

  return result;
}
