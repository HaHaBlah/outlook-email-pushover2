import { getTriageSchema } from "../core/config.js";
import { normalizeClefOutput, parseModelJson } from "./utils.js";

function extractGatewayOptions(env, options) {
  const gatewayId = options?.aiGatewayId !== undefined ? options.aiGatewayId : env?.AI_GATEWAY_ID;
  if (!gatewayId || typeof gatewayId !== "string" || !gatewayId.trim()) {
    return undefined;
  }
  return { gateway: { id: gatewayId.trim() } };
}

export async function invokeModel(env, model, prompt, options = {}) {
  if (!env?.AI || typeof env.AI.run !== "function") {
    throw new Error("Cloudflare Workers AI binding (AI) is not configured");
  }

  const gatewayOptions = extractGatewayOptions(env, options);

  if (model.includes("clef")) {
    const clefData = gatewayOptions
      ? await env.AI.run(model, { text: prompt }, gatewayOptions)
      : await env.AI.run(model, { text: prompt });
    const mapped = normalizeClefOutput(clefData, options.clefThreshold);
    if (mapped) return mapped;
  }

  let aiData;
  const runArgs = (payload) => (gatewayOptions ? [model, payload, gatewayOptions] : [model, payload]);

  if (model === "cloudflare/auto") {
    aiData = await env.AI.run(...runArgs({
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" }
    }));
  } else {
    try {
      aiData = await env.AI.run(...runArgs({
        messages: [{ role: "user", content: prompt }],
        response_format: {
          type: "json_schema",
          json_schema: getTriageSchema(options.summarize !== false, { categorized: Boolean(options.categorized) })
        }
      }));
    } catch (schemaErr) {
      if (schemaErr.message?.includes("JSON Mode") || schemaErr.message?.includes("response_format")) {
        aiData = await env.AI.run(...runArgs({
          messages: [{ role: "user", content: prompt }],
          response_format: { type: "json_object" }
        }));
      } else {
        throw schemaErr;
      }
    }
  }

  const rawResponse = aiData?.response ?? aiData?.choices?.[0]?.message?.content;
  if (rawResponse === undefined || rawResponse === null || rawResponse === "") {
    throw new Error("Empty response");
  }

  return parseModelJson(rawResponse);
}
