import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { invokeModel } from "../src/providers/cloudflare.js";
import { invokeOpenAI, invokeAnthropic, invokeGemini, createModelInvoker, listProviders } from "../src/providers/index.js";

const realFetch = globalThis.fetch;
let fetchCalls;

beforeEach(() => {
  fetchCalls = [];
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("invokeModel with cloudflare/auto uses json_object response_format", async () => {
  let usedFormat = "";
  const mockAi = {
    run: async (_model, payload) => {
      usedFormat = payload.response_format.type;
      return { response: '{"is_urgent":true,"account_type":"PERSONAL","reason":"test","summary":"test"}' };
    }
  };
  const result = await invokeModel({ AI: mockAi }, "cloudflare/auto", "prompt");
  assert.equal(usedFormat, "json_object");
  assert.equal(result.is_urgent, true);
});

test("invokeModel with JSON schema fallback on error", async () => {
  let callCount = 0;
  const mockAi = {
    run: async () => {
      callCount++;
      if (callCount === 1) throw new Error("response_format json_schema not supported");
      return { response: '{"is_urgent":true,"account_type":"WORK","reason":"r","summary":"s"}' };
    }
  };
  const result = await invokeModel({ AI: mockAi }, "custom/model", "prompt");
  assert.equal(callCount, 2);
  assert.equal(result.is_urgent, true);
});

test("invokeModel reads from aiData.response and aiData.choices[0].message.content", async () => {
  const r1 = await invokeModel({ AI: { run: async () => ({ response: '{"is_urgent":false,"account_type":"AUTOMATED","reason":"n","summary":"s"}' }) } }, "m", "p");
  assert.equal(r1.is_urgent, false);

  const r2 = await invokeModel({ AI: { run: async () => ({ choices: [{ message: { content: '{"is_urgent":true,"account_type":"PERSONAL","reason":"r","summary":"s"}' } }] }) } }, "m", "p");
  assert.equal(r2.is_urgent, true);
});

test("invokeModel supports @cf/cloudflare/clef decision model", async () => {
  const mockAi = {
    run: async () => ([
      { label: "NOT_URGENT", score: 0.12 },
      { label: "URGENT", score: 0.88 }
    ])
  };
  const result = await invokeModel({ AI: mockAi }, "@cf/cloudflare/clef", "Please approve contract today");
  assert.equal(result.is_urgent, true);
  assert.equal(result.summary, "");
  assert.ok(result.reason.includes("URGENT"));
});

test("invokeModel omits summary from json_schema when options.summarize is false", async () => {
  let capturedSchema = null;
  const mockAi = {
    run: async (_model, payload) => {
      capturedSchema = payload.response_format.json_schema;
      return { response: '{"is_urgent":true,"account_type":"WORK","reason":"urgent"}' };
    }
  };
  const result = await invokeModel({ AI: mockAi }, "@cf/meta/llama-3.3-70b-instruct-fp8-fast", "prompt", { summarize: false });
  assert.equal(result.is_urgent, true);
  assert.equal(capturedSchema.required.includes("summary"), false);
  assert.equal(capturedSchema.properties.summary, undefined);
});

test("invokeModel throws on empty response", async () => {
  await assert.rejects(
    async () => await invokeModel({ AI: { run: async () => ({}) } }, "model", "prompt"),
    /Empty response/
  );
});

test("invokeOpenAI calls OpenAI-compatible endpoint and falls back when response_format fails", async () => {
  let attempt = 0;
  globalThis.fetch = async (url, init) => {
    attempt++;
    fetchCalls.push({ url, init });
    if (attempt === 1) {
      return new Response("response_format not supported", { status: 400 });
    }
    return new Response(JSON.stringify({
      choices: [{ message: { content: "```json\n{\"is_urgent\":true,\"account_type\":\"WORK\",\"reason\":\"reply\",\"summary\":\"Boss replied\"}\n```" } }]
    }));
  };

  const result = await invokeOpenAI({}, "llama3", "prompt", { baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-test" });
  assert.equal(attempt, 2);
  assert.equal(fetchCalls[0].url, "https://openrouter.ai/api/v1/chat/completions");
  assert.equal(result.is_urgent, true);
});

test("invokeAnthropic and invokeGemini parse JSON responses", async () => {
  globalThis.fetch = async (url) => {
    if (url.includes("anthropic")) {
      return new Response(JSON.stringify({
        content: [{ type: "text", text: '{"is_urgent":false,"account_type":"OTHER","reason":"ok","summary":"info"}' }]
      }));
    }
    return new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: '{"is_urgent":true,"account_type":"PERSONAL","reason":"urgent","summary":"act now"}' }] } }]
    }));
  };

  const anthropicRes = await invokeAnthropic({}, "claude-3-5-haiku-latest", "p", { apiKey: "ant-key" });
  assert.equal(anthropicRes.is_urgent, false);

  const geminiRes = await invokeGemini({}, "gemini-2.5-flash", "p", { apiKey: "gem-key" });
  assert.equal(geminiRes.is_urgent, true);
});

test("createModelInvoker routes to configured provider and listProviders exposes catalog", async () => {
  const providers = listProviders();
  assert.ok(providers.some((p) => p.id === "cloudflare"));
  assert.ok(providers.some((p) => p.id === "openai"));
  assert.ok(providers.some((p) => p.id === "anthropic"));
  assert.ok(providers.some((p) => p.id === "gemini"));

  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: '{"is_urgent":true,"account_type":"WORK","reason":"r","summary":"s"}' } }]
  }));

  const invoker = createModelInvoker({ aiProvider: "openai", aiApiKey: "k", aiBaseUrl: "https://api.groq.com/openai/v1" }, {});
  const res = await invoker({}, "llama-3.3-70b-versatile", "prompt");
  assert.equal(res.is_urgent, true);
});
