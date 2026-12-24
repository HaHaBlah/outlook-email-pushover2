import http from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { handleRequest } from "./app.js";
import { createMemoryStore } from "./core/store.js";

function concatBytes(chunks) {
  const arrays = chunks.map((c) => (c instanceof Uint8Array ? c : new TextEncoder().encode(String(c))));
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

export function createFileStore(filePath) {
  let state = {};
  if (existsSync(filePath)) {
    try {
      state = JSON.parse(readFileSync(filePath, "utf8")) || {};
    } catch {
      state = {};
    }
  }

  const persist = () => {
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, JSON.stringify(state, null, 2), "utf8");
  };

  return {
    async getJson(key) {
      return state[key] === undefined ? null : structuredClone(state[key]);
    },
    async putJson(key, value) {
      state[key] = structuredClone(value);
      persist();
    },
    async getText(key) {
      return state[key] === undefined ? null : String(state[key]);
    },
    async putText(key, value) {
      state[key] = String(value);
      persist();
    },
    async delete(key) {
      if (Object.prototype.hasOwnProperty.call(state, key)) {
        delete state[key];
        persist();
      }
    }
  };
}

export function createNodeHandler(env = {}) {
  const runtimeEnv = {
    SETTINGS_STORE: env.SETTINGS_STORE || createMemoryStore(),
    ...env
  };

  return async (req, res) => {
    const host = req.headers.host || "localhost";
    const url = new URL(req.url || "/", `http://${host}`);
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length > 0 ? concatBytes(chunks) : undefined;

    const request = new Request(url.toString(), {
      method: req.method,
      headers: req.headers,
      body: req.method !== "GET" && req.method !== "HEAD" ? body : undefined
    });

    const response = await handleRequest(request, runtimeEnv);
    res.statusCode = response.status;
    response.headers.forEach((value, key) => res.setHeader(key, value));
    res.end(new Uint8Array(await response.arrayBuffer()));
  };
}

export function startNodeServer(options = {}) {
  const { port = 8787, env = {}, dataFile = "" } = options;
  const baseEnv = Object.assign({}, env);
  const store = dataFile ? createFileStore(dataFile) : (baseEnv["SETTINGS_STORE"] || createMemoryStore());
  const handler = createNodeHandler({ ...baseEnv, SETTINGS_STORE: store });
  const server = http.createServer(handler);
  return new Promise((resolve) => {
    server.listen(port, () => resolve(server));
  });
}
