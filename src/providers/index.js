import { invokeModel as invokeCloudflare } from "./cloudflare.js";
import { invokeOpenAI } from "./openai.js";
import { invokeAnthropic } from "./anthropic.js";
import { invokeGemini } from "./gemini.js";

export const PROVIDER_CATALOG = {
  cloudflare: {
    id: "cloudflare",
    label: "Cloudflare Workers AI",
    defaultModels: [
      "cloudflare/auto",
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/google/gemma-4-26b-a4b-it",
      "@cf/meta/llama-3.1-8b-instruct"
    ],
    requiresApiKey: false,
    supportsBaseUrl: false,
    supportsGateway: true,
    invoke: invokeCloudflare
  },
  openai: {
    id: "openai",
    label: "OpenAI-Compatible (OpenAI / OpenRouter / Groq / Ollama)",
    defaultModels: ["gpt-4o-mini"],
    defaultBaseUrl: "https://api.openai.com/v1",
    requiresApiKey: true,
    supportsBaseUrl: true,
    supportsGateway: false,
    invoke: invokeOpenAI
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude)",
    defaultModels: ["claude-3-5-haiku-latest"],
    defaultBaseUrl: "https://api.anthropic.com/v1",
    requiresApiKey: true,
    supportsBaseUrl: true,
    supportsGateway: false,
    invoke: invokeAnthropic
  },
  gemini: {
    id: "gemini",
    label: "Google Gemini",
    defaultModels: ["gemini-2.5-flash"],
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requiresApiKey: true,
    supportsBaseUrl: true,
    supportsGateway: false,
    invoke: invokeGemini
  }
};

export function getProvider(name = "cloudflare") {
  const key = String(name || "cloudflare").toLowerCase();
  const provider = PROVIDER_CATALOG[key];
  if (!provider) {
    throw new Error(`Unknown AI provider: ${name}`);
  }
  return provider;
}

export function listProviders() {
  return Object.values(PROVIDER_CATALOG).map(({ invoke: _invoke, ...meta }) => meta);
}

export function createModelInvoker(settings = {}, env = {}) {
  const providerName = settings.aiProvider || env?.AI_PROVIDER || "cloudflare";
  const provider = getProvider(providerName);
  const options = {
    aiGatewayId: settings.aiGatewayId ?? env?.AI_GATEWAY_ID,
    apiKey: settings.aiApiKey,
    baseUrl: settings.aiBaseUrl,
    temperature: settings.aiTemperature,
    maxTokens: settings.aiMaxTokens
  };

  return (runtimeEnv, model, prompt) => provider.invoke(runtimeEnv || env, model, prompt, options);
}

export { invokeCloudflare, invokeOpenAI, invokeAnthropic, invokeGemini };
