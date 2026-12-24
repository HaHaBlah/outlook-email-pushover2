#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const USAGE = `Usage: outlook-email-pushover [options]

Deploy to Cloudflare Workers directly without GitHub.

Options:
  --name <worker-name>     Override Worker name from wrangler.jsonc
  --account-id <id>        Cloudflare Account ID (CLOUDFLARE_ACCOUNT_ID)
  --admin-token <token>    Explicit ADMIN_TOKEN secret value
  --ingest-token <token>   Explicit INGEST_TOKEN secret value
  --rotate-tokens          Regenerate ADMIN_TOKEN and INGEST_TOKEN
  --skip-secrets           Skip reading and uploading Worker secrets
  --dry-run                Validate bundle via wrangler deploy --dry-run
  -h, --help               Show this help message`;

const WORKER_NAME_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*[A-Za-z]`, "g");

function readFlagValue(argv, index, flag, inlineValue) {
  if (inlineValue !== undefined) {
    if (!inlineValue) throw new Error(`Missing value for ${flag}`);
    return { value: inlineValue, nextIndex: index };
  }
  const value = argv[index + 1];
  if (value === undefined || value === "" || value.startsWith("-")) throw new Error(`Missing value for ${flag}`);
  return { value, nextIndex: index + 1 };
}

export function parseArgs(argv = []) {
  const options = { name: null, accountId: null, adminToken: null, ingestToken: null, rotateTokens: false, skipSecrets: false, dryRun: false, help: false };
  const boolFlags = { "-h": "help", "--help": "help", "--rotate-tokens": "rotateTokens", "--skip-secrets": "skipSecrets", "--dry-run": "dryRun" };
  for (let i = 0; i < argv.length; i++) {
    const raw = String(argv[i]);
    const eqIndex = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const flag = eqIndex !== -1 ? raw.slice(0, eqIndex) : raw;
    const inlineValue = eqIndex !== -1 ? raw.slice(eqIndex + 1) : undefined;
    if (boolFlags[flag]) {
      options[boolFlags[flag]] = true;
    } else if (flag === "--name" || flag === "--account-id" || flag === "--admin-token" || flag === "--ingest-token") {
      const { value, nextIndex } = readFlagValue(argv, i, flag, inlineValue);
      i = nextIndex;
      if (flag === "--name") {
        if (!WORKER_NAME_RE.test(value)) throw new Error(`Invalid --name "${value}". Use 1-63 lowercase letters, digits, or hyphens.`);
        options.name = value;
      } else if (flag === "--account-id") {
        const trimmed = value.trim();
        if (!trimmed || /\s/.test(trimmed)) throw new Error("Invalid --account-id: must be a non-empty string without whitespace.");
        options.accountId = trimmed;
      } else {
        if (!value.trim()) throw new Error(`Invalid ${flag}: must not be empty.`);
        options[flag === "--admin-token" ? "adminToken" : "ingestToken"] = value;
      }
    } else {
      throw new Error(flag.startsWith("-") ? `Unknown option: ${flag}` : `Unexpected argument: ${raw}`);
    }
  }
  if (options.skipSecrets && (options.rotateTokens || options.adminToken || options.ingestToken)) {
    throw new Error("Cannot combine --skip-secrets with --rotate-tokens, --admin-token, or --ingest-token.");
  }
  return options;
}

export function resolveWranglerCommand(projectRoot, env = process.env, platform = process.platform, exists = existsSync) {
  const localBin = path.join(projectRoot, "node_modules", "wrangler", "bin", "wrangler.js");
  if (exists(localBin)) return { command: process.execPath, prefixArgs: [localBin], shell: false };
  if (env?.npm_execpath && /^npm-cli\.c?js$/i.test(path.basename(env.npm_execpath))) {
    return { command: process.execPath, prefixArgs: [env.npm_execpath, "exec", "--yes", "--", "wrangler@4"], shell: false };
  }
  if (platform === "win32") {
    return { command: env?.ComSpec || "cmd.exe", prefixArgs: ["/d", "/s", "/c", "npx.cmd", "--yes", "wrangler@4"], shell: false };
  }
  return { command: "npx", prefixArgs: ["--yes", "wrangler@4"], shell: false };
}

export function isAuthenticated(whoamiOutput, exitCode) {
  return exitCode === 0 && !/not authenticated|not logged in/i.test(String(whoamiOutput || ""));
}

export function extractWorkerUrl(output) {
  const clean = String(output || "").replace(ANSI_ESCAPE_RE, "");
  const match = clean.match(/https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev(?:\/[^\s)]*)?/i);
  return match ? match[0].replace(/\/+$/, "") : null;
}

export function extractUrlFromOutputFile(filePath, exists = existsSync, read = readFileSync) {
  if (!filePath || !exists(filePath)) return null;
  const lines = read(filePath, "utf8").split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const entry = JSON.parse(lines[i]);
      if (entry?.type === "deploy" && Array.isArray(entry.targets)) {
        const url = extractWorkerUrl(entry.targets.join("\n"));
        if (url) return url;
      }
    } catch {
      continue;
    }
  }
  return null;
}

export function parseSecretNames(output) {
  const text = String(output || "");
  let foundEmpty = false;
  for (let end = text.lastIndexOf("]"); end !== -1; end = end > 0 ? text.lastIndexOf("]", end - 1) : -1) {
    for (let pos = text.indexOf("["); pos !== -1 && pos < end; pos = text.indexOf("[", pos + 1)) {
      try {
        const parsed = JSON.parse(text.slice(pos, end + 1));
        if (!Array.isArray(parsed)) continue;
        if (parsed.length === 0) foundEmpty = true;
        else if (parsed.every((item) => item && typeof item === "object" && typeof item.name === "string")) {
          return new Set(parsed.map((item) => item.name).filter(Boolean));
        }
      } catch {
        continue;
      }
    }
  }
  if (foundEmpty) return new Set();
  throw new Error("Failed to parse wrangler secret list JSON output.");
}

export function buildSecretPlan({
  existingSecrets = new Set(), adminToken = null, ingestToken = null,
  rotateTokens = false, generateToken = () => randomBytes(24).toString("hex")
} = {}) {
  const toUpload = {};
  const tokens = {};
  for (const [key, explicitValue] of [["ADMIN_TOKEN", adminToken], ["INGEST_TOKEN", ingestToken]]) {
    if (explicitValue) {
      toUpload[key] = explicitValue;
      tokens[key] = { value: explicitValue, status: "provided" };
    } else if (rotateTokens || !existingSecrets.has(key)) {
      const value = generateToken();
      toUpload[key] = value;
      tokens[key] = { value, status: "generated" };
    } else {
      tokens[key] = { value: null, status: "preserved" };
    }
  }
  return { toUpload, tokens };
}

export function spawnWrangler(wranglerCmd, args, { cwd, env = {}, stdin, inherit = false, streamOutput = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(wranglerCmd.command, [...wranglerCmd.prefixArgs, ...args], {
      cwd,
      shell: Boolean(wranglerCmd.shell),
      env: { ...process.env, WRANGLER_HIDE_BANNER: "true", ...env },
      stdio: inherit ? "inherit" : [stdin !== undefined ? "pipe" : "inherit", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    if (!inherit) {
      child.stdout?.on("data", (chunk) => { const t = chunk.toString("utf8"); stdout += t; if (streamOutput) process.stdout.write(t); });
      child.stderr?.on("data", (chunk) => { const t = chunk.toString("utf8"); stderr += t; if (streamOutput) process.stderr.write(t); });
      if (stdin !== undefined && child.stdin) {
        child.stdin.on("error", () => {});
        child.stdin.write(stdin);
        child.stdin.end();
      }
    }
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stdout, stderr }));
  });
}

export function formatNextSteps({ workerUrl, workerName, tokens = {}, dryRun = false, skipSecrets = false } = {}) {
  if (dryRun) return "Dry run succeeded. No Worker changes or secrets were uploaded.";
  const baseUrl = workerUrl || `https://${workerName || "<worker>"}.<your-subdomain>.workers.dev`;
  const adminToken = tokens.ADMIN_TOKEN?.value ? encodeURIComponent(tokens.ADMIN_TOKEN.value) : "<YOUR_EXISTING_ADMIN_TOKEN>";
  const ingestToken = tokens.INGEST_TOKEN?.value ? encodeURIComponent(tokens.INGEST_TOKEN.value) : "<YOUR_EXISTING_INGEST_TOKEN>";
  const preserved = tokens.ADMIN_TOKEN?.status === "preserved" || tokens.INGEST_TOKEN?.status === "preserved";
  const note = skipSecrets
    ? "\nSecrets skipped (--skip-secrets). Ensure ADMIN_TOKEN and INGEST_TOKEN are configured."
    : (preserved ? "\nExisting secrets preserved; re-run with --rotate-tokens to regenerate." : "");
  return `\nDeploy complete!\nWorker URL: ${baseUrl}\nSettings UI: ${baseUrl}/settings?token=${adminToken}\nWebhook Ingest URL: ${baseUrl}/inbound/email?token=${ingestToken} (also visible inside /settings; prefer X-Ingest-Token header where supported)\nNote: printed URLs contain plaintext tokens — keep terminal/CI logs private.${note}\n\nNext steps:\n1. Open and bookmark the Settings UI URL.\n2. Pick a push channel (ntfy, Pushover, Telegram, Discord, Slack, etc.), click Test, and save your settings.\n3. Run a quick email test, then connect CloudMailin/Resend Inbound or Cloudflare Email Routing.`;
}

async function ensureCloudflareAuth(run, wranglerCmd, cwd, env, log) {
  const whoami = await run(wranglerCmd, ["whoami"], { cwd, env });
  if (isAuthenticated(`${whoami.stdout}\n${whoami.stderr}`, whoami.code)) return;
  log("Not logged into Cloudflare. Opening browser for direct Cloudflare login (no GitHub required)...");
  const loginRes = await run(wranglerCmd, ["login"], { cwd, env, inherit: true });
  if (loginRes.code !== 0) throw new Error("Cloudflare login failed.");
  const verified = await run(wranglerCmd, ["whoami"], { cwd, env });
  if (!isAuthenticated(`${verified.stdout}\n${verified.stderr}`, verified.code)) {
    throw new Error("Cloudflare authentication could not be verified after login.");
  }
}

export async function runQuickDeploy(argv = process.argv.slice(2), deps = {}) {
  const opts = parseArgs(argv);
  const log = deps.log || console.log;
  if (opts.help) { log(USAGE); return { ok: true, help: true }; }
  const projectRoot = deps.projectRoot || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const childEnv = { ...(deps.env || process.env), ...(opts.accountId ? { CLOUDFLARE_ACCOUNT_ID: opts.accountId } : {}) };
  const wranglerCmd = (deps.resolveWrangler || resolveWranglerCommand)(projectRoot, childEnv);
  const run = deps.run || spawnWrangler;
  const nameArgs = opts.name ? ["--name", opts.name] : [];

  if (!opts.dryRun) await ensureCloudflareAuth(run, wranglerCmd, projectRoot, childEnv, log);

  const outputFile = opts.dryRun ? null : (deps.outputFile || path.join(tmpdir(), `wrangler-deploy-${randomBytes(6).toString("hex")}.jsonl`));
  const deployEnv = outputFile ? { ...childEnv, WRANGLER_OUTPUT_FILE_PATH: outputFile } : childEnv;
  let deployRes;
  let fileWorkerUrl;
  try {
    deployRes = await run(wranglerCmd, ["deploy", ...nameArgs, ...(opts.dryRun ? ["--dry-run"] : [])], {
      cwd: projectRoot, env: deployEnv, inherit: !opts.dryRun, streamOutput: opts.dryRun
    });
    fileWorkerUrl = outputFile ? extractUrlFromOutputFile(outputFile, deps.exists, deps.readFile) : null;
  } finally {
    if (outputFile && !deps.outputFile && existsSync(outputFile)) rmSync(outputFile, { force: true });
  }
  if (deployRes.code !== 0) throw new Error("Wrangler deploy failed.");

  const workerUrl = fileWorkerUrl || extractWorkerUrl(`${deployRes.stdout}\n${deployRes.stderr}`);
  let tokens = {};
  if (!opts.dryRun && !opts.skipSecrets) {
    let existingSecrets = new Set();
    if (!opts.rotateTokens) {
      const listRes = await run(wranglerCmd, ["secret", "list", "--format", "json", ...nameArgs], { cwd: projectRoot, env: childEnv });
      if (listRes.code !== 0) throw new Error("Could not inspect existing Worker secrets. Re-run with --skip-secrets to skip secret management or --rotate-tokens to overwrite.");
      existingSecrets = parseSecretNames(listRes.stdout?.trim() ? listRes.stdout : listRes.stderr);
    }
    const plan = buildSecretPlan({ existingSecrets, adminToken: opts.adminToken, ingestToken: opts.ingestToken, rotateTokens: opts.rotateTokens, generateToken: deps.generateToken });
    tokens = plan.tokens;
    if (Object.keys(plan.toUpload).length > 0) {
      const bulkRes = await run(wranglerCmd, ["secret", "bulk", ...nameArgs], { cwd: projectRoot, env: childEnv, stdin: JSON.stringify(plan.toUpload) });
      if (bulkRes.code !== 0) throw new Error("Failed to upload Worker secrets via wrangler secret bulk.");
    }
  }
  log(formatNextSteps({ workerUrl, workerName: opts.name, tokens, dryRun: opts.dryRun, skipSecrets: opts.skipSecrets }));
  return { ok: true, workerUrl, dryRun: opts.dryRun, skipSecrets: opts.skipSecrets, tokens };
}

function isDirectExecution() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
  }
}

if (isDirectExecution()) {
  runQuickDeploy().catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
  });
}
