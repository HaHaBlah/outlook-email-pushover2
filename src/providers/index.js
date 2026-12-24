import { invokeModel as invokeCloudflare } from "./cloudflare.js";
import { invokeOpenAI } from "./openai.js";
import { invokeAnthropic } from "./anthropic.js";
import { invokeGemini } from "./gemini.js";
import { createLocalDecisionProvider, normalizeDecisionOutput, createModelCascade } from "./decision.js";

const defaultDecisionProvider = createLocalDecisionProvider();

export const PROVIDER_CATALOG = {
  cloudflare: {
    id: "cloudflare",
    kind: "llm",
    label: "Cloudflare Workers AI",
    defaultModels: [
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      "@cf/google/gemma-4-26b-a4b-it",
      "@cf/meta/llama-3.1-8b-instruct",
      "cloudflare/auto"
    ],
    requiresApiKey: false,
    supportsBaseUrl: false,
    supportsGateway: true,
    invoke: invokeCloudflare
  },
  openai: {
    id: "openai",
    kind: "llm",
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
    kind: "llm",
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
    kind: "llm",
    label: "Google Gemini",
    defaultModels: ["gemini-2.5-flash"],
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta",
    requiresApiKey: true,
    supportsBaseUrl: true,
    supportsGateway: false,
    invoke: invokeGemini
  },
  "local-decision": {
    id: "local-decision",
    kind: "decision",
    label: "Local Decision Classifier",
    defaultModels: ["heuristic-v1"],
    requiresApiKey: false,
    supportsBaseUrl: false,
    supportsGateway: false,
    invoke: defaultDecisionProvider.invoke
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
  if (provider.kind === "decision") {
    throw new Error(`Provider '${providerName}' is a decision classifier; configure it via cascade.decisionProvider instead of aiProvider`);
  }
  const options = {
    aiGatewayId: settings.aiGatewayId ?? env?.AI_GATEWAY_ID,
    apiKey: settings.aiApiKey,
    baseUrl: settings.aiBaseUrl,
    temperature: settings.aiTemperature,
    maxTokens: settings.aiMaxTokens,
    summarize: settings.summarize !== false,
    categorized: Boolean(settings.categorized)
  };

  return (runtimeEnv, model, prompt) => provider.invoke(runtimeEnv || env, model, prompt, options);
}

export { invokeCloudflare, invokeOpenAI, invokeAnthropic, invokeGemini, createLocalDecisionProvider, normalizeDecisionOutput, createModelCascade };
