import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryStore } from "../src/core/store.js";
import { createEncryptedSecretVault, createMemorySecretVault, resolveSecretVault, sanitizeSettingsForExport } from "../src/core/secret-vault.js";
import { createOAuthTokenManager } from "../src/connectors/oauth.js";
import { handleRequest } from "../src/app.js";

test("createEncryptedSecretVault encrypts at rest, isolates tenants, and rotates masterKey", async () => {
  const store = createMemoryStore();
  const vault = createEncryptedSecretVault(store, { masterKey: "master-v1" });
  const scopeA = { tenant: { orgId: "orgA", userId: "u1" }, provider: "telegram_mtproto", accountId: "acc1", name: "session" };
  const scopeB = { tenant: { orgId: "orgB", userId: "u2" }, provider: "telegram_mtproto", accountId: "acc1", name: "session" };

  await vault.setSecret(scopeA, { apiId: 123, apiHash: "hashA", sessionString: "sess-secret-A" });
  const rawStored = await store.getJson("orgA:u1:secret:telegram_mtproto:acc1:session");
  assert.equal(rawStored.alg, "AES-256-GCM");
  assert.equal(JSON.stringify(rawStored).includes("sess-secret-A"), false);

  assert.deepEqual(await vault.getSecret(scopeA), { apiId: 123, apiHash: "hashA", sessionString: "sess-secret-A" });
  assert.equal(await vault.getSecret(scopeB), null);
  assert.equal(await vault.hasSecret(scopeA), true);

  assert.equal(await vault.rotateMasterKey(scopeA, "master-v2"), true);
  assert.deepEqual(await vault.getSecret(scopeA), { apiId: 123, apiHash: "hashA", sessionString: "sess-secret-A" });

  const wrongKeyVault = createEncryptedSecretVault(store, { masterKey: "master-v1" });
  await assert.rejects(() => wrongKeyVault.getSecret(scopeA));

  await vault.deleteSecret(scopeA);
  assert.equal(await vault.hasSecret(scopeA), false);
});

test("rotateMasterKey re-encrypts multiple scopes atomically before updating active key", async () => {
  const store = createMemoryStore();
  const vault = createEncryptedSecretVault(store, { masterKey: "old-k" });
  const s1 = { provider: "gmail", accountId: "a1", name: "oauth" };
  const s2 = { provider: "imap", accountId: "a2", name: "login" };
  await vault.setSecret(s1, { refreshToken: "r1" });
  await vault.setSecret(s2, { password: "p2" });
  assert.equal(await vault.rotateMasterKey([s1, s2], "new-k"), true);
  assert.deepEqual(await vault.getSecret(s1), { refreshToken: "r1" });
  assert.deepEqual(await vault.getSecret(s2), { password: "p2" });
});

test("createOAuthTokenManager refreshes expired tokens and persists rotated secrets in SecretVault", async () => {
  let clock = 1000;
  let fetchCount = 0;
  const vault = createMemorySecretVault();
  const scope = { provider: "gmail", accountId: "a1", name: "oauth" };
  const mgr = createOAuthTokenManager({
    vault,
    scope,
    tokenUrl: "https://oauth.example.com/token",
    clientId: "cid",
    clientSecret: "csec",
    now: () => clock,
    fetch: async () => {
      fetchCount++;
      return new Response(JSON.stringify({ access_token: "fresh-tok", refresh_token: "rot-ref", expires_in: 3600 }));
    }
  });

  await mgr.setTokens({ accessToken: "old-tok", refreshToken: "ref-1", expiresAt: clock + 120000 });
  assert.equal(await mgr.getAccessToken(), "old-tok");
  assert.equal(fetchCount, 0);

  clock += 120000;
  assert.equal(await mgr.getAccessToken(), "fresh-tok");
  assert.equal(fetchCount, 1);
  assert.equal((await vault.getSecret(scope)).refreshToken, "rot-ref");
});

test("resolveSecretVault and sanitizeSettingsForExport exclude vault entries from /settings and /settings/export", async () => {
  const store = createMemoryStore({
    settings: {
      aiProvider: "openai",
      mtprotoSession: "should-never-leak",
      secretVault: { foo: "bar" }
    }
  });
  assert.ok(resolveSecretVault({ SECRET_VAULT_KEY: "k1" }, store));
  assert.equal(resolveSecretVault({}, store), null);
  assert.equal("mtprotoSession" in sanitizeSettingsForExport({ a: 1, mtprotoSession: "x" }), false);

  const env = { ADMIN_TOKEN: "adm", INGEST_TOKEN: "ing", SETTINGS_STORE: store };
  const jsonRes = await (await handleRequest(new Request("https://ex.com/settings", { headers: { "X-Admin-Token": "adm", Accept: "application/json" } }), env)).json();
  assert.equal("mtprotoSession" in jsonRes, false);
  assert.equal("secretVault" in jsonRes, false);

  const expRes = await (await handleRequest(new Request("https://ex.com/settings/export", { headers: { "X-Admin-Token": "adm" } }), env)).json();
  assert.equal("mtprotoSession" in expRes, false);
  assert.equal("secretVault" in expRes, false);

  const nested = sanitizeSettingsForExport({ a: 1, nested: { mtprotoSession: "x", arr: [{ oauthTokens: "y", ok: true }] } });
  assert.deepEqual(nested, { a: 1, nested: { arr: [{ ok: true }] } });

  const postRes = await (await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: { "X-Admin-Token": "adm", "Content-Type": "application/json" },
    body: JSON.stringify({ aiProvider: "gemini", nested: { mtprotoSession: "leak", keep: 1 } })
  }), env)).json();
  assert.equal(postRes.settings.nested.mtprotoSession, undefined);
  assert.equal((await store.getJson("settings")).nested.mtprotoSession, undefined);
});
