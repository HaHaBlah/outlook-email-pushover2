export function createOAuthTokenManager(options = {}) {
  const {
    vault,
    scope,
    tokenUrl,
    clientId = "",
    clientSecret = "",
    fetch: fetchImpl = globalThis.fetch,
    skewMs = 60000,
    now = () => Date.now()
  } = options;

  if (!vault) throw new Error("createOAuthTokenManager: SecretVault is required");
  if (!tokenUrl) throw new Error("createOAuthTokenManager: tokenUrl is required");

  const refresh = async (existing) => {
    if (!existing?.refreshToken) {
      throw new Error("OAuth refresh token missing in SecretVault");
    }
    const form = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: existing.refreshToken
    });
    if (clientId) form.set("client_id", clientId);
    if (clientSecret) form.set("client_secret", clientSecret);

    const res = await fetchImpl(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString()
    });
    const data = await res.json();
    if (!res.ok || !data?.access_token) {
      throw new Error(`OAuth token refresh failed (${res.status}): ${data?.error_description || data?.error || "unknown"}`);
    }
    const expiresInSec = Number(data.expires_in) || 3600;
    const updated = {
      ...existing,
      accessToken: data.access_token,
      refreshToken: data.refresh_token || existing.refreshToken,
      expiresAt: now() + expiresInSec * 1000
    };
    await vault.setSecret(scope, updated);
    return updated;
  };

  return {
    async getAccessToken(forceRefresh = false) {
      const existing = await vault.getSecret(scope);
      if (!existing) {
        throw new Error("OAuth credentials not found in SecretVault");
      }
      const isFresh = Boolean(
        !forceRefresh
        && existing.accessToken
        && Number(existing.expiresAt || 0) - skewMs > now()
      );
      if (isFresh) return existing.accessToken;
      const refreshed = await refresh(existing);
      return refreshed.accessToken;
    },
    async setTokens(tokens) {
      const next = {
        accessToken: tokens.accessToken || "",
        refreshToken: tokens.refreshToken || "",
        expiresAt: Number(tokens.expiresAt) || (tokens.expiresIn ? now() + Number(tokens.expiresIn) * 1000 : 0)
      };
      await vault.setSecret(scope, next);
      return next;
    }
  };
}
