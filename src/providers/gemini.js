import { parseModelJson } from "./utils.js";

export async function invokeGemini(env, model, prompt, options = {}) {
  const apiKey = options.apiKey || env?.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error("Gemini API key is required");
  }

  const baseUrl = (options.baseUrl || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");
  const cleanModel = model.replace(/^models\//, "");
  const endpoint = `${baseUrl}/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: Number.isFinite(Number(options.temperature)) ? Number(options.temperature) : 0.1,
        responseMimeType: "application/json"
      }
    })
  });

  if (!res.ok) {
    throw new Error(`Gemini error (${res.status}): ${await res.text()}`);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new Error("Empty response from Gemini provider");
  }
  return parseModelJson(text);
}
