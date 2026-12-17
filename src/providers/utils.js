export function parseModelJson(raw) {
  if (raw === null || raw === undefined) {
    throw new Error("Empty response");
  }
  if (typeof raw === "object") {
    return raw;
  }
  if (typeof raw !== "string") {
    throw new Error("Unsupported response type");
  }
  const cleaned = raw
    .replace(/```json\s*/gi, "")
    .replace(/```/g, "")
    .trim();
  if (!cleaned) {
    throw new Error("Empty response");
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error(`Invalid JSON output: ${cleaned.slice(0, 120)}`);
  }
}

export function normalizeClefOutput(aiData, threshold = 0.5) {
  const candidates = Array.isArray(aiData)
    ? aiData
    : Array.isArray(aiData?.result)
      ? aiData.result
      : aiData?.label
        ? [aiData]
        : null;

  if (!candidates || candidates.length === 0) {
    return null;
  }

  let urgentScore = null;
  let top = candidates[0];
  for (const item of candidates) {
    if ((item.score ?? 0) > (top.score ?? 0)) {
      top = item;
    }
    const label = String(item.label || "").toUpperCase();
    if (label.includes("URGENT") && !label.includes("NOT") && !label.includes("NON")) {
      urgentScore = Number(item.score ?? 0);
    } else if (label === "LABEL_1" || label === "POSITIVE" || label === "TRUE") {
      urgentScore = Number(item.score ?? 0);
    }
  }

  const topLabel = String(top?.label || "").toUpperCase();
  const topScore = Number(top?.score ?? 0);
  const isUrgent = urgentScore !== null
    ? urgentScore >= threshold
    : (topLabel.includes("URGENT") && !topLabel.includes("NOT") && !topLabel.includes("NON"));

  return {
    is_urgent: Boolean(isUrgent),
    account_type: "OTHER",
    reason: `Decision model classified as ${top?.label || "unknown"} (score: ${topScore.toFixed(2)})`,
    summary: isUrgent ? "Flagged as urgent by classification model." : "Classified as non-urgent by classification model."
  };
}
