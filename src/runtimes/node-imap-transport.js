function concatBytes(chunks) {
  const total = chunks.reduce((sum, c) => sum + c.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function findTaggedCompletionEnd(bytes, tag) {
  const text = new TextDecoder("utf-8").decode(bytes);
  const lines = text.split("\r\n");
  let skipBytes = 0;
  let cursor = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineByteLen = new TextEncoder().encode(line).byteLength + (i < lines.length - 1 ? 2 : 0);
    if (skipBytes > 0) {
      skipBytes -= lineByteLen;
      cursor += lineByteLen;
      continue;
    }
    const literalMatch = line.match(/\{(\d+)\}$/);
    if (literalMatch) {
      skipBytes = Number(literalMatch[1]);
      cursor += lineByteLen;
      continue;
    }
    const taggedRe = new RegExp(`^${tag}\\s+(OK|NO|BAD)(\\s|$)`, "i");
    if (i < lines.length - 1 && taggedRe.test(line)) {
      return { endByte: cursor + lineByteLen, status: line.match(taggedRe)[1].toUpperCase() };
    }
    cursor += lineByteLen;
  }
  return null;
}

export async function createNodeImapTransport(options = {}) {
  const { host, port = 993, tls = true } = options;
  const socket = options.socket || await (async () => {
    const mod = tls ? await import("node:tls") : await import("node:net");
    return new Promise((resolve, reject) => {
      const conn = mod.connect({ host, port, ...(tls ? { servername: host } : {}) }, () => resolve(conn));
      conn.once("error", reject);
    });
  })();

  let rawBuffer = new Uint8Array(0);
  let waiter = null;
  let closedError = null;
  let queue = Promise.resolve();
  let idleSeq = 0;

  const failWaiter = (err) => {
    closedError = err;
    if (waiter) {
      const reject = waiter.reject;
      waiter = null;
      reject(err);
    }
  };

  const evaluateWaiter = () => {
    if (!waiter) return;
    const matched = waiter.check(rawBuffer);
    if (!matched) return;
    const slice = rawBuffer.subarray(0, matched.endByte);
    rawBuffer = rawBuffer.subarray(matched.endByte);
    const done = waiter.resolve;
    waiter = null;
    done({ slice, meta: matched });
  };

  socket.on("data", (chunk) => {
    const bytes = chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk));
    rawBuffer = concatBytes([rawBuffer, bytes]);
    evaluateWaiter();
  });
  socket.on("error", (err) => failWaiter(err instanceof Error ? err : new Error(String(err))));
  socket.on("close", () => failWaiter(new Error("IMAP socket closed")));

  const enqueue = (fn) => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => undefined);
    return next;
  };

  const waitFor = (check) => {
    if (closedError) return Promise.reject(closedError);
    return new Promise((resolve, reject) => {
      waiter = { check, resolve, reject };
      evaluateWaiter();
    });
  };

  const sendCommand = (tag, command) => enqueue(async () => {
    socket.write(`${tag} ${command}\r\n`);
    const { slice, meta } = await waitFor((buf) => findTaggedCompletionEnd(buf, tag));
    const text = new TextDecoder("utf-8").decode(slice);
    if (meta.status === "NO" || meta.status === "BAD") {
      throw new Error(`IMAP command failed: ${text.trim()}`);
    }
    return text;
  });

  return {
    sendCommand,
    idle(timeoutMs = 60000) {
      return enqueue(async () => {
        const tag = `IDLE${++idleSeq}`;
        socket.write(`${tag} IDLE\r\n`);
        await waitFor((buf) => {
          const text = new TextDecoder("utf-8").decode(buf);
          const idx = text.indexOf("\r\n");
          if (idx === -1) return null;
          const firstLine = text.slice(0, idx);
          if (!firstLine.startsWith("+")) return null;
          return { endByte: new TextEncoder().encode(firstLine + "\r\n").byteLength };
        });

        const woke = await new Promise((resolve, reject) => {
          const timer = setTimeout(() => resolve(false), timeoutMs);
          waitFor((buf) => {
            const text = new TextDecoder("utf-8").decode(buf);
            const match = text.match(/^\* \d+ EXISTS\r\n/im);
            if (!match) return null;
            return { endByte: new TextEncoder().encode(text.slice(0, match.index + match[0].length)).byteLength };
          }).then(() => { clearTimeout(timer); resolve(true); }, (err) => { clearTimeout(timer); reject(err); });
        });

        waiter = null;
        socket.write("DONE\r\n");
        await waitFor((buf) => findTaggedCompletionEnd(buf, tag));
        return woke;
      });
    },
    close() {
      socket.end?.();
      socket.destroy?.();
    }
  };
}
