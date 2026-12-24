import PostalMime from "postal-mime";

function decodeQuotedPrintableBytes(encoded) {
  const spaced = encoded.replace(/_/g, " ");
  const bytes = [];
  for (let i = 0; i < spaced.length; i++) {
    if (spaced[i] === "=" && /^[0-9a-fA-F]{2}$/.test(spaced.slice(i + 1, i + 3))) {
      bytes.push(parseInt(spaced.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(spaced.charCodeAt(i));
    }
  }
  return new Uint8Array(bytes);
}

function decodeBase64Bytes(encoded) {
  const bin = atob(encoded.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export function decodeMimeHeader(header) {
  if (!header || typeof header !== "string") return header || "";
  const unfolded = header.replace(/\r?\n[ \t]+/g, " ");
  return unfolded.replace(/=\?([^?]+)\?([qbQB])\?([^?]*)\?=/g, (match, charset, encoding, data) => {
    try {
      const bytes = encoding.toUpperCase() === "B" ? decodeBase64Bytes(data) : decodeQuotedPrintableBytes(data);
      const decoder = new TextDecoder(charset.trim() || "utf-8");
      return decoder.decode(bytes);
    } catch {
      return match;
    }
  });
}

export function stripHtml(html) {
  if (!html || typeof html !== "string") return "";
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6])\b[^>]*>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/\s+/g, " ")
    .trim();
}

function formatAddress(addr) {
  if (!addr) return "";
  if (typeof addr === "string") return addr;
  if (Array.isArray(addr)) {
    return addr.map(formatAddress).filter(Boolean).join(", ");
  }
  if (addr.name && addr.address) return `${addr.name} <${addr.address}>`;
  return addr.address || addr.name || "";
}

function extractFromJsonPayload(json, maxBodyLength) {
  const root = json.data && typeof json.data === "object" ? json.data : json;
  if (root.email && typeof root.email === "object") {
    const email = root.email;
    const rawBody = email.body || email.text || email.plain || (email.html ? stripHtml(email.html) : "");
    return {
      from: formatAddress(email.from || root.envelope?.from) || "",
      to: formatAddress(email.to || root.envelope?.to) || "",
      replyTo: formatAddress(email.reply_to || email.replyTo) || "",
      subject: decodeMimeHeader(email.subject) || "(No Subject)",
      body: String(rawBody).trim().slice(0, maxBodyLength),
      date: email.date || "",
      messageId: email.message_id || email.messageId || ""
    };
  }
  const hasStructuredFields = root.sender !== undefined || root.from !== undefined || root.subject !== undefined || root.plain !== undefined || root.text !== undefined || root.body !== undefined || root.html !== undefined;
  if (!hasStructuredFields) return null;

  const from = formatAddress(root.from || root.sender || root.envelope?.from || root.headers?.From || root.headers?.from) || "";
  const to = formatAddress(root.to || root.recipient || root.envelope?.to || root.headers?.To || root.headers?.to) || "";
  const replyTo = formatAddress(root.reply_to || root.replyTo) || "";
  const subject = decodeMimeHeader(root.subject || root.headers?.Subject || root.headers?.subject) || "(No Subject)";
  const rawBody = root.body || root.text || root.plain || root["body-plain"] || (root.html || root["body-html"] ? stripHtml(root.html || root["body-html"]) : "");
  return {
    from,
    to,
    replyTo,
    subject,
    body: String(rawBody).trim().slice(0, maxBodyLength),
    date: root.date || root.created_at || "",
    messageId: root.message_id || root.email_id || ""
  };
}

export async function parseEmail(rawEmail, { maxBodyLength = 2000 } = {}) {
  if (rawEmail && typeof rawEmail === "object") {
    const extracted = extractFromJsonPayload(rawEmail, maxBodyLength);
    if (extracted) return extracted;
  }

  const rawText = typeof rawEmail === "string" ? rawEmail : "";
  try {
    const trimmed = rawText.trim();
    if (trimmed.startsWith("{")) {
      const json = JSON.parse(trimmed);
      const extracted = extractFromJsonPayload(json, maxBodyLength);
      if (extracted) return extracted;
    }

    const parsed = await PostalMime.parse(rawText);
    const from = formatAddress(parsed.from);
    const to = formatAddress(parsed.to);
    const replyTo = formatAddress(parsed.replyTo);
    const subject = decodeMimeHeader(parsed.subject) || "";
    let body = parsed.text || "";

    if (!body && parsed.html) {
      body = stripHtml(parsed.html);
    }

    return {
      from,
      to,
      replyTo,
      subject,
      body: body.trim().slice(0, maxBodyLength),
      date: parsed.date || "",
      messageId: parsed.messageId || ""
    };
  } catch {
    return parseEmailSimple(rawText, maxBodyLength);
  }
}

export function parseEmailSimple(rawEmail, maxBodyLength = 2000) {
  const headerEndIndex = rawEmail.indexOf("\r\n\r\n");
  let body = headerEndIndex !== -1 ? rawEmail.slice(headerEndIndex + 4) : "";

  body = stripHtml(
    body
      .replace(/Content-Type:[^\n]+/gi, "")
      .replace(/Content-Transfer-Encoding:[^\n]+/gi, "")
  ).slice(0, maxBodyLength);

  const subjectMatch = rawEmail.match(/Subject:([^\r\n]*)/i);
  const subject = subjectMatch ? decodeMimeHeader(subjectMatch[1].trim()) : "(No Subject)";
  const fromMatch = rawEmail.match(/From:([^\r\n]*)/i);
  const from = fromMatch ? fromMatch[1].replace(/<([^>]*)>/, "$1").trim() : "Unknown Sender";
  const toMatch = rawEmail.match(/^To:([^\r\n]*)/im);
  const to = toMatch ? decodeMimeHeader(toMatch[1].trim()) : "";

  return { from, to, replyTo: "", subject, body, date: "", messageId: "" };
}
