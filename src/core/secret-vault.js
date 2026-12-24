import { tenantScopeKey } from "./context.js";

const FORBIDDEN_EXPORT_KEYS = new Set(["secrets", "secretVault", "oauthTokens", "mtprotoSession", "vaultEntries"]);

function buildVaultKey(scope, keyPrefix = "secret") {
  if (typeof scope === "string") return `${keyPrefix}:${scope}`;
  const provider = scope?.provider || "default";
  const accountId = scope?.accountId || "default";
  const name = scope?.name || "credential";
  return tenantScopeKey(scope?.tenant, keyPrefix, provider, accountId, name);
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(encoded) {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveAesKey(masterKey) {
  const raw = String(masterKey || "");
  if (!raw) throw new Error("SecretVault masterKey is required");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptPayload(value, masterKey) {
  const key = await deriveAesKey(masterKey);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded));
  return { v: 1, alg: "AES-256-GCM", iv: bytesToBase64(iv), data: bytesToBase64(ciphertext) };
}

async function decryptPayload(record, masterKey) {
  if (!record || typeof record !== "object" || !record.iv || !record.data) {
    throw new Error("Invalid encrypted secret record");
  }
  const key = await deriveAesKey(masterKey);
  const iv = base64ToBytes(record.iv);
  const data = base64ToBytes(record.data);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return JSON.parse(new TextDecoder().decode(plain));
}

export function createMemorySecretVault(initial = {}) {
  const entries = new Map(Object.entries(initial).map(([k, v]) => [k, structuredClone(v)]));
  return {
    async setSecret(scope, value) { entries.set(buildVaultKey(scope), structuredClone(value)); },
    async getSecret(scope) {
      const val = entries.get(buildVaultKey(scope));
      return val === undefined ? null : structuredClone(val);
    },
    async deleteSecret(scope) { entries.delete(buildVaultKey(scope)); },
    async hasSecret(scope) { return entries.has(buildVaultKey(scope)); },
    async rotateMasterKey(_scope, _newMasterKey) { return true; }
  };
}

export function createEncryptedSecretVault(stateStore, options = {}) {
  if (!stateStore) throw new Error("StateStore is required for createEncryptedSecretVault");
  const keyPrefix = String(options.keyPrefix || "secret");
  let activeKey = String(options.masterKey || "");
  if (!activeKey) throw new Error("masterKey is required for createEncryptedSecretVault");

  const resolveKey = (scope) => buildVaultKey(scope, keyPrefix);

  return {
    async setSecret(scope, value) {
      const envelope = await encryptPayload(value, activeKey);
      await stateStore.putJson(resolveKey(scope), envelope);
    },
    async getSecret(scope) {
      const envelope = await stateStore.getJson(resolveKey(scope));
      if (!envelope) return null;
      return decryptPayload(envelope, activeKey);
    },
    async deleteSecret(scope) {
      if (typeof stateStore.delete === "function") {
        await stateStore.delete(resolveKey(scope));
      }
    },
    async hasSecret(scope) {
      return Boolean(await stateStore.getJson(resolveKey(scope)));
    },
    async rotateMasterKey(scopes, newMasterKey) {
      if (!newMasterKey) throw new Error("newMasterKey is required");
      const list = Array.isArray(scopes) ? scopes : [scopes];
      const staged = [];
      for (const scope of list) {
        const key = resolveKey(scope);
        const existing = await stateStore.getJson(key);
        if (!existing) continue;
        const plain = await decryptPayload(existing, activeKey);
        staged.push({ key, plain });
      }
      if (staged.length === 0) return false;
      for (const item of staged) {
        const reencrypted = await encryptPayload(item.plain, newMasterKey);
        await stateStore.putJson(item.key, reencrypted);
      }
      activeKey = String(newMasterKey);
      return true;
    }
  };
}

export function resolveSecretVault(env, stateStore = null) {
  if (env?.SECRET_VAULT) return env.SECRET_VAULT;
  if (stateStore && env?.SECRET_VAULT_KEY) {
    return createEncryptedSecretVault(stateStore, { masterKey: env.SECRET_VAULT_KEY });
  }
  return null;
}

function stripForbiddenRecursive(value, seen) {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => stripForbiddenRecursive(item, seen));
  const copy = {};
  for (const [key, val] of Object.entries(value)) {
    if (FORBIDDEN_EXPORT_KEYS.has(key)) continue;
    copy[key] = stripForbiddenRecursive(val, seen);
  }
  return copy;
}

export function sanitizeSettingsForExport(settings) {
  if (!settings || typeof settings !== "object") return settings;
  return stripForbiddenRecursive(settings, new WeakSet());
}
