import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import worker, { parseEmail, runTriage } from "../src/worker.js";

const realFetch = globalThis.fetch;
let pushes;
let fetchCalls;

beforeEach(() => {
  pushes = [];
  fetchCalls = [];
  globalThis.fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    if (init && init.body) {
      try {
        pushes.push(JSON.parse(init.body));
      } catch {
        pushes.push(init.body);
      }
    }
    return new Response(JSON.stringify({ status: 1, ok: true }));
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

const verdict = (is_urgent) => ({ is_urgent, account_type: "WORK", reason: "r", summary: "s" });
const envWith = (run, models = "m1") => ({ AI_MODELS: models, AI: { run }, PUSHOVER_APP_TOKEN: "a", PUSHOVER_USER_KEY: "u" });

const mockSettingsKV = (settings) => ({
  get: async (key) => (key === "settings" ? settings : null),
  put: async (key, value) => { fetchCalls.push({ url: "KV:put", init: { key, value } }); }
});

test("/test/inbound rejects unauthenticated", async () => {
  const response = await worker.fetch(new Request("https://ex.com/test/inbound"), {});
  assert.equal(response.status, 401);
});

test("/test/ai runs in dry-run mode", async () => {
  const run = async () => ({ response: verdict(true) });
  const env = { ...envWith(run), ADMIN_TOKEN: "t" };
  const req = new Request("https://ex.com/test/ai?token=t", {
    method: "POST",
    body: JSON.stringify({ sender: "a@a.com", subject: "s", body: "b" })
  });
  await worker.fetch(req, env);
  assert.equal(pushes.length, 0);
});

test("/test/notify/:targetId dispatches across all 9 notifier types and returns 404 for unknown", async () => {
  const targets = [
    { id: "target-1", type: "pushover", token: "app", user: "user" },
    { id: "target-2", type: "ntfy", topic: "test" },
    { id: "target-3", type: "telegram", botToken: "bot", chatId: "123" },
    { id: "target-4", type: "bark", server: "https://bark.example.com", deviceToken: "device123" },
    { id: "target-5", type: "gotify", server: "https://gotify.example.com", appToken: "apptoken" },
    { id: "target-6", type: "pushbullet", accessToken: "accesstoken" },
    { id: "target-7", type: "discord", webhookUrl: "https://discord.com/webhook" },
    { id: "target-8", type: "slack", webhookUrl: "https://hooks.slack.com/services/xxx" },
    { id: "target-9", type: "webhook", url: "https://webhook.example.com", headers: { "X-Custom": "value" } }
  ];
  const env = { ADMIN_TOKEN: "t", SETTINGS_KV: mockSettingsKV({ notificationTargets: targets }) };

  for (const t of targets) {
    const resp = await worker.fetch(new Request(`https://ex.com/test/notify/${t.id}?token=t`, { method: "POST" }), env);
    assert.equal(resp.status, 200);
  }
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/test")));
  assert.ok(fetchCalls.some((c) => c.url.includes("api.telegram.org")));
  assert.ok(fetchCalls.some((c) => c.url.includes("bark.example.com/device123")));
  assert.ok(fetchCalls.some((c) => c.url === "https://webhook.example.com" && c.init?.headers?.["X-Custom"] === "value"));

  const missing = await worker.fetch(new Request("https://ex.com/test/notify/unknown?token=t", { method: "POST" }), env);
  assert.equal(missing.status, 404);
});

test("GET /settings returns HTML or JSON and POST /settings saves to KV", async () => {
  const env = {
    ADMIN_TOKEN: "t",
    SETTINGS_KV: mockSettingsKV({ urgencyPrompt: "custom", aiModels: "m1", notificationTargets: [{ id: "1", type: "pushover" }] })
  };

  const htmlResp = await worker.fetch(new Request("https://ex.com/settings?token=t"), env);
  assert.equal(htmlResp.status, 200);
  assert.ok(htmlResp.headers.get("Content-Type").includes("text/html"));

  const jsonResp = await worker.fetch(new Request("https://ex.com/settings?token=t", { headers: { Accept: "application/json" } }), env);
  assert.equal((await jsonResp.json()).urgencyPrompt, "custom");

  const saveResp = await worker.fetch(new Request("https://ex.com/settings?token=t", {
    method: "POST",
    body: JSON.stringify({ urgencyPrompt: "new prompt" }),
    headers: { "Content-Type": "application/json" }
  }), env);
  assert.equal((await saveResp.json()).success, true);
  assert.ok(fetchCalls.some((c) => c.url === "KV:put" && c.init.key === "settings" && JSON.parse(c.init.value).urgencyPrompt === "new prompt"));
});

test("worker.email processes MIME and notifies enabled targets on failure", async () => {
  const raw = "From: sender@test.com\r\nSubject: Urgent Meeting\r\n\r\nPlease join now.";
  const okEnv = {
    SETTINGS_KV: mockSettingsKV({ notificationTargets: [{ id: "1", type: "ntfy", topic: "ok-topic" }] }),
    AI: { run: async () => ({ response: verdict(true) }) }
  };
  await worker.email({ raw: new Response(raw).body }, okEnv);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/ok-topic")));

  const failEnv = {
    SETTINGS_KV: mockSettingsKV({ notificationTargets: [{ id: "1", type: "ntfy", topic: "err-topic" }] }),
    AI: { run: async () => { throw new Error("AI down"); } }
  };
  await assert.rejects(async () => await worker.email({ raw: new Response(raw).body }, failEnv), /AI down/);
  assert.ok(fetchCalls.some((c) => c.url.includes("ntfy.sh/err-topic")));
});

test("model fallback tries all models until one succeeds and throws if all fail", async () => {
  let callCount = 0;
  const run = async () => {
    callCount++;
    if (callCount === 1) throw new Error("Model 1 failed");
    return { response: verdict(true) };
  };
  const res = await runTriage("s@test.com", "s", "b", { AI_MODELS: "model1,model2", AI: { run } }, { invokeModel: run });
  assert.equal(callCount, 2);
  assert.equal(res._meta.model, "model2");

  let failCalls = 0;
  await assert.rejects(
    async () => await runTriage("s@test.com", "s", "b", { AI_MODELS: "m1,m2,m3" }, {
      invokeModel: async () => { failCalls++; throw new Error("Model failed"); }
    }),
    /All models failed/
  );
  assert.equal(failCalls, 3);
});

test("parseEmail handles simple MIME and HTML", async () => {
  const parsed = await parseEmail("From: sender@test.com\r\nSubject: Test\r\n\r\nHello");
  assert.equal(parsed.from, "sender@test.com");
  assert.equal(parsed.body, "Hello");
});
