import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handleRequest } from "../src/app.js";
import { createMemoryStore } from "../src/core/store.js";
import { createNodeHandler } from "../src/server.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return new Response(JSON.stringify({ status: 1, ok: true, result: [{ message: { chat: { id: 777, type: "private", title: "My Chat" } } }] }));
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("settings routes handle HTML, JSON with ingestToken, partial POST, export, reset, and token rotation", async () => {
  const store = createMemoryStore();
  const env = { ADMIN_TOKEN: "adm", INGEST_TOKEN: "ing", SETTINGS_STORE: store };

  const htmlRes = await handleRequest(new Request("https://ex.com/settings?token=adm"), env);
  assert.equal(htmlRes.status, 200);
  assert.ok(htmlRes.headers.get("Content-Type").includes("text/html"));

  const postRes = await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: { Authorization: "Bearer adm", "Content-Type": "application/json" },
    body: JSON.stringify({ aiProvider: "openai", notificationTargets: [{ id: "t1", type: "ntfy", topic: "abc" }] })
  }), env);
  assert.equal(postRes.status, 200);

  const jsonRes = await handleRequest(new Request("https://ex.com/settings?token=adm", { headers: { Accept: "application/json" } }), env);
  const data = await jsonRes.json();
  assert.equal(data.aiProvider, "openai");
  assert.equal(data._meta.ingestToken, "ing");

  const rotateRes = await handleRequest(new Request("https://ex.com/settings/rotate-token?token=adm", {
    method: "POST",
    body: JSON.stringify({ key: "INGEST_TOKEN" })
  }), env);
  const rotated = await rotateRes.json();
  assert.equal(rotated.success, true);
  assert.ok(rotated.token);

  const exportRes = await handleRequest(new Request("https://ex.com/settings/export?token=adm"), env);
  assert.equal(exportRes.status, 200);
});

test("catalog and test routes support unsaved targets and telegram chat detection", async () => {
  const env = { ADMIN_TOKEN: "adm", SETTINGS_STORE: createMemoryStore() };

  const provRes = await handleRequest(new Request("https://ex.com/providers"), env);
  assert.ok((await provRes.json()).providers.length >= 4);

  const notRes = await handleRequest(new Request("https://ex.com/notifiers"), env);
  assert.ok((await notRes.json()).notifiers.length >= 9);

  const inlineNotify = await handleRequest(new Request("https://ex.com/test/notify?token=adm", {
    method: "POST",
    body: JSON.stringify({ type: "ntfy", topic: "preview-topic" })
  }), env);
  assert.equal(inlineNotify.status, 200);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/preview-topic")));

  const tgRes = await handleRequest(new Request("https://ex.com/test/telegram/chats?token=adm", {
    method: "POST",
    body: JSON.stringify({ botToken: "bot123" })
  }), env);
  const tgJson = await tgRes.json();
  assert.equal(tgJson.chats[0].chatId, "777");
});

test("/inbound/email accepts JSON and raw MIME with token via query or header", async () => {
  const store = createMemoryStore({
    settings: { notificationTargets: [{ id: "1", type: "ntfy", topic: "alerts" }] }
  });
  const env = {
    INGEST_TOKEN: "secret-ingest",
    SETTINGS_STORE: store,
    AI: { run: async () => ({ response: { is_urgent: true, account_type: "WORK", reason: "Urgent", summary: "Reply needed" } }) }
  };

  const unauth = await handleRequest(new Request("https://ex.com/inbound/email", { method: "POST", body: "{}" }), env);
  assert.equal(unauth.status, 401);

  const jsonInbound = await handleRequest(new Request("https://ex.com/inbound/email?token=secret-ingest", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: { from: "boss@ex.com", subject: "Urgent", body: "Please respond" } })
  }), env);
  assert.equal(jsonInbound.status, 200);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/alerts")));

  const mimeInbound = await handleRequest(new Request("https://ex.com/inbound/email", {
    method: "POST",
    headers: { "X-Ingest-Token": "secret-ingest" },
    body: "From: a@b.com\r\nSubject: MIME Test\r\n\r\nBody"
  }), env);
  assert.equal(mimeInbound.status, 200);
});

test("createNodeHandler adapts Node req/res without Cloudflare bindings", async () => {
  const handler = createNodeHandler({ ADMIN_TOKEN: "node-adm" });
  const req = {
    method: "GET",
    url: "/providers",
    headers: { host: "localhost:8787" },
    [Symbol.asyncIterator]: async function* () {}
  };
  let status = 0;
  let body = "";
  const res = {
    setHeader: () => {},
    end: (buf) => { body = Buffer.from(buf).toString("utf8"); },
    set statusCode(val) { status = val; }
  };
  await handler(req, res);
  assert.equal(status, 200);
  assert.ok(JSON.parse(body).providers.length > 0);
});

test("settings persists summarize false and /test/inbound forwards to into full notification", async () => {
  const store = createMemoryStore();
  const env = {
    ADMIN_TOKEN: "adm",
    SETTINGS_STORE: store,
    AI: { run: async () => ({ response: { is_urgent: true, account_type: "WORK", reason: "Urgent" } }) }
  };

  const saveRes = await handleRequest(new Request("https://ex.com/settings?token=adm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ summarize: false, notificationTargets: [{ id: "1", type: "ntfy", topic: "full-alerts" }] })
  }), env);
  assert.equal(saveRes.status, 200);
  assert.equal((await saveRes.json()).settings.summarize, false);

  const testRes = await handleRequest(new Request("https://ex.com/test/inbound?token=adm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ from: "Alice <alice@ex.com>", to: "team@ex.com", subject: "Deploy", body: "Full message body text." })
  }), env);
  assert.equal(testRes.status, 200);
  const result = await testRes.json();
  assert.equal(result._meta.summarized, false);
  const ntfyCall = fetchCalls.find((c) => c.url.includes("ntfy.sh/full-alerts"));
  assert.ok(ntfyCall);
  assert.ok(ntfyCall.init.body.includes("From: Alice <alice@ex.com>"));
  assert.ok(ntfyCall.init.body.includes("To: team@ex.com"));
  assert.ok(ntfyCall.init.body.includes("Full message body text."));
});

test("GET / serves plain text for non-HTML clients and setup/login/redirect for browsers", async () => {
  const store = createMemoryStore();
  const env = { SETTINGS_STORE: store };

  const apiHealth = await handleRequest(new Request("https://ex.com/"), env);
  assert.equal(apiHealth.status, 200);
  assert.equal(await apiHealth.text(), "Email triage worker is active.");

  const setupPage = await handleRequest(new Request("https://ex.com/", {
    headers: { Accept: "text/html" }
  }), env);
  assert.equal(setupPage.status, 200);
  const setupHtml = await setupPage.text();
  assert.ok(setupHtml.includes("Create Workspace"));
  assert.equal(await store.getText("ADMIN_TOKEN"), null);

  const settingsUnauthApi = await handleRequest(new Request("https://ex.com/settings"), env);
  assert.equal(settingsUnauthApi.status, 401);
  assert.equal(await settingsUnauthApi.text(), "Unauthorized");
  assert.equal(await store.getText("ADMIN_TOKEN"), null);

  const settingsUnauthHtml = await handleRequest(new Request("https://ex.com/settings", {
    headers: { Accept: "text/html" }
  }), env);
  assert.equal(settingsUnauthHtml.status, 401);
  assert.ok((await settingsUnauthHtml.text()).includes("Create Workspace"));
  assert.equal(await store.getText("ADMIN_TOKEN"), null);
});

test("first-run setup, cookie login/logout, CSRF checks, and webhook cookie rejection work end-to-end", async () => {
  const store = createMemoryStore();
  const env = { SETTINGS_STORE: store };

  const crossOriginInit = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), env);
  assert.equal(crossOriginInit.status, 403);

  const shortTokenInit = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({ adminToken: "short" })
  }), env);
  assert.equal(shortTokenInit.status, 400);

  const initRes = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), env);
  assert.equal(initRes.status, 200);
  const initData = await initRes.json();
  assert.equal(initData.success, true);
  assert.ok(initData.adminToken);
  const setCookie = initRes.headers.get("Set-Cookie") || "";
  assert.ok(setCookie.includes("et_admin_token="));
  assert.ok(setCookie.includes("HttpOnly"));
  assert.ok(setCookie.includes("SameSite=Strict"));
  assert.ok(setCookie.includes("Secure"));
  const cookieHeader = setCookie.split(";")[0];

  const repeatInit = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), env);
  assert.equal(repeatInit.status, 403);

  const envPinnedInit = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), { SETTINGS_STORE: createMemoryStore(), ADMIN_TOKEN: "pinned-admin" });
  assert.equal(envPinnedInit.status, 403);

  const settingsExistsInit = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), { SETTINGS_STORE: createMemoryStore({ settings: { sensitivity: "low" } }) });
  assert.equal(settingsExistsInit.status, 403);

  const rootAfterInit = await handleRequest(new Request("https://ex.com/", {
    headers: { Accept: "text/html" }
  }), env);
  assert.equal(rootAfterInit.status, 200);
  assert.ok((await rootAfterInit.text()).includes("Sign In"));

  const rootWithCookie = await handleRequest(new Request("https://ex.com/", {
    headers: { Accept: "text/html", Cookie: cookieHeader }
  }), env);
  assert.equal(rootWithCookie.status, 302);
  assert.ok(rootWithCookie.headers.get("Location").endsWith("/settings"));

  const cookieGet = await handleRequest(new Request("https://ex.com/settings", {
    headers: { Accept: "application/json", Cookie: cookieHeader }
  }), env);
  assert.equal(cookieGet.status, 200);
  const meta = (await cookieGet.json())._meta;
  assert.equal(meta.envPinnedAdmin, false);
  assert.equal(meta.envPinnedIngest, false);
  assert.equal(meta.hasEnvPushover, false);

  const csrfCrossOrigin = await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: { Origin: "https://evil.example", Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ sensitivity: "high" })
  }), env);
  assert.equal(csrfCrossOrigin.status, 403);

  const csrfMissingOrigin = await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ sensitivity: "high" })
  }), env);
  assert.equal(csrfMissingOrigin.status, 403);

  const csrfSameOrigin = await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Sec-Fetch-Site": "same-origin", Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ sensitivity: "high" })
  }), env);
  assert.equal(csrfSameOrigin.status, 200);

  const inboundWithAdminCookie = await handleRequest(new Request("https://ex.com/inbound/email", {
    method: "POST",
    headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ from: "a@b.com", subject: "s", text: "b" })
  }), env);
  assert.equal(inboundWithAdminCookie.status, 401);

  const inboundMsgWithAdminCookie = await handleRequest(new Request("https://ex.com/inbound/message", {
    method: "POST",
    headers: { Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ text: "hello" })
  }), env);
  assert.equal(inboundMsgWithAdminCookie.status, 401);

  const badLogin = await handleRequest(new Request("https://ex.com/setup/login", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({ token: "wrong-token" })
  }), env);
  assert.equal(badLogin.status, 401);

  const okLogin = await handleRequest(new Request("https://ex.com/setup/login", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({ token: initData.adminToken })
  }), env);
  assert.equal(okLogin.status, 200);
  assert.ok((okLogin.headers.get("Set-Cookie") || "").includes("HttpOnly"));

  const rotateAdmin = await handleRequest(new Request("https://ex.com/settings/rotate-token", {
    method: "POST",
    headers: { Origin: "https://ex.com", Cookie: cookieHeader, "Content-Type": "application/json" },
    body: JSON.stringify({ key: "ADMIN_TOKEN" })
  }), env);
  assert.equal(rotateAdmin.status, 200);
  const rotatedJson = await rotateAdmin.json();
  assert.equal(rotatedJson.envPinned, false);
  assert.ok((rotateAdmin.headers.get("Set-Cookie") || "").includes(encodeURIComponent(rotatedJson.token)));

  const logoutRes = await handleRequest(new Request("https://ex.com/setup/logout", {
    method: "POST",
    headers: { Origin: "https://ex.com" }
  }), env);
  assert.equal(logoutRes.status, 200);
  assert.ok((logoutRes.headers.get("Set-Cookie") || "").includes("Max-Age=0"));

  const queryCookieRes = await handleRequest(new Request(`https://ex.com/settings?token=${encodeURIComponent(rotatedJson.token)}`, {
    headers: { Accept: "text/html" }
  }), env);
  assert.equal(queryCookieRes.status, 200);
  assert.ok((queryCookieRes.headers.get("Set-Cookie") || "").includes("HttpOnly"));
  assert.equal(queryCookieRes.headers.get("Referrer-Policy"), "no-referrer");
  assert.equal(queryCookieRes.headers.get("X-Frame-Options"), "DENY");
  assert.equal(queryCookieRes.headers.get("Cache-Control"), "no-store");

  const authProviderInit = await handleRequest(new Request("https://ex.com/setup/init", {
    method: "POST",
    headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
    body: JSON.stringify({})
  }), { SETTINGS_STORE: createMemoryStore(), AUTH_PROVIDER: { id: "rbac", authenticate: async () => ({ authenticated: false, status: 401 }) } });
  assert.equal(authProviderInit.status, 403);

  const crossOriginLogin = await handleRequest(new Request("https://ex.com/setup/login", {
    method: "POST",
    headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
    body: JSON.stringify({ token: rotatedJson.token })
  }), env);
  assert.equal(crossOriginLogin.status, 403);

  const crossOriginLogout = await handleRequest(new Request("https://ex.com/setup/logout", {
    method: "POST",
    headers: { "Sec-Fetch-Site": "cross-site" }
  }), env);
  assert.equal(crossOriginLogout.status, 403);

  const crossSiteCookiePost = await handleRequest(new Request("https://ex.com/settings", {
    method: "POST",
    headers: {
      Origin: "https://ex.com",
      "Sec-Fetch-Site": "cross-site",
      Cookie: `et_admin_token=${encodeURIComponent(rotatedJson.token)}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ sensitivity: "low" })
  }), env);
  assert.equal(crossSiteCookiePost.status, 403);

  const raceStore = createMemoryStore();
  const raceEnv = { SETTINGS_STORE: raceStore };
  const [rA, rB] = await Promise.all([
    handleRequest(new Request("https://ex.com/setup/init", {
      method: "POST",
      headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
      body: JSON.stringify({ adminToken: "first&token+1#abc" })
    }), raceEnv),
    handleRequest(new Request("https://ex.com/setup/init", {
      method: "POST",
      headers: { Origin: "https://ex.com", "Content-Type": "application/json" },
      body: JSON.stringify({ adminToken: "second&token+2#def" })
    }), raceEnv)
  ]);
  assert.deepEqual([rA.status, rB.status].sort(), [200, 403]);
  const winnerData = await (rA.status === 200 ? rA : rB).json();
  assert.equal(await raceStore.getText("ADMIN_TOKEN"), winnerData.adminToken);
});
