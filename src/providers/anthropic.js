import { parseModelJson } from "./utils.js";

export async function invokeAnthropic(env, model, prompt, options = {}) {
  const apiKey = options.apiKey || env?.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error("Anthropic API key is required");
  }

  const baseUrl = (options.baseUrl || "https://api.anthropic.com/v1").replace(/\/$/, "");
  const endpoint = `${baseUrl}/messages`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model,
      max_tokens: Number(options.maxTokens) || 512,
      temperature: Number.isFinite(Number(options.temperature)) ? Number(options.temperature) : 0.1,
      messages: [{ role: "user", content: prompt }]
    })
  });

  if (!res.ok) {
    throw new Error(`Anthropic error (${res.status}): ${await res.text()}`);
  }

  const data = await res.json();
  const textBlock = data?.content?.find((b) => b.type === "text")?.text;
  if (!textBlock) {
    throw new Error("Empty response from Anthropic provider");
  }
  return parseModelJson(textBlock);
}
