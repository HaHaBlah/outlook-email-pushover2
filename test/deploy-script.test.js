import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import process from "node:process";
import {
  USAGE,
  parseArgs,
  resolveWranglerCommand,
  isAuthenticated,
  extractWorkerUrl,
  extractUrlFromOutputFile,
  parseSecretNames,
  buildSecretPlan,
  spawnWrangler,
  formatNextSteps,
  runQuickDeploy
} from "../scripts/deploy-cloudflare.js";

test("parseArgs parses defaults, all flags, and rejects invalid arguments", () => {
  assert.deepEqual(parseArgs([]), {
    name: null, accountId: null, adminToken: null, ingestToken: null,
    rotateTokens: false, skipSecrets: false, dryRun: false, help: false
  });
  assert.deepEqual(parseArgs([
    "--name", "my-worker-1", "--account-id=acc_123", "--admin-token", "adm",
    "--ingest-token=ing", "--rotate-tokens", "--dry-run", "-h"
  ]), {
    name: "my-worker-1", accountId: "acc_123", adminToken: "adm", ingestToken: "ing",
    rotateTokens: true, skipSecrets: false, dryRun: true, help: true
  });
  assert.equal(parseArgs(["--skip-secrets"]).skipSecrets, true);
  assert.throws(() => parseArgs(["--name", "UpperCase"]), /Invalid --name/);
  assert.throws(() => parseArgs(["--name", "bad;name"]), /Invalid --name/);
  assert.throws(() => parseArgs(["--account-id", "bad id"]), /Invalid --account-id/);
  assert.throws(() => parseArgs(["--skip-secrets", "--rotate-tokens"]), /Cannot combine --skip-secrets/);
  assert.throws(() => parseArgs(["--skip-secrets", "--admin-token", "a"]), /Cannot combine --skip-secrets/);
  assert.throws(() => parseArgs(["--unknown"]), /Unknown option/);
  assert.throws(() => parseArgs(["positional"]), /Unexpected argument/);
  assert.throws(() => parseArgs(["--name"]), /Missing value/);
  assert.throws(() => parseArgs(["--admin-token", "--dry-run"]), /Missing value/);
});

test("resolveWranglerCommand selects local binary, npm-cli execpath, or platform npx fallback", () => {
  const root = path.resolve("/repo");
  const local = resolveWranglerCommand(root, {}, "linux", (p) => p.endsWith("wrangler.js"));
  assert.equal(local.command, process.execPath);
  assert.equal(local.shell, false);
  assert.ok(local.prefixArgs[0].endsWith(path.join("node_modules", "wrangler", "bin", "wrangler.js")));

  const npmExec = resolveWranglerCommand(root, { npm_execpath: "/usr/lib/npm-cli.js" }, "win32", () => false);
  assert.equal(npmExec.command, process.execPath);
  assert.deepEqual(npmExec.prefixArgs, ["/usr/lib/npm-cli.js", "exec", "--yes", "--", "wrangler@4"]);
  assert.equal(npmExec.shell, false);

  const pnpmFallback = resolveWranglerCommand(root, { npm_execpath: "/usr/lib/pnpm.cjs" }, "linux", () => false);
  assert.deepEqual(pnpmFallback, { command: "npx", prefixArgs: ["--yes", "wrangler@4"], shell: false });

  const winNpx = resolveWranglerCommand(root, { ComSpec: "C:\\Windows\\System32\\cmd.exe" }, "win32", () => false);
  assert.deepEqual(winNpx, { command: "C:\\Windows\\System32\\cmd.exe", prefixArgs: ["/d", "/s", "/c", "npx.cmd", "--yes", "wrangler@4"], shell: false });
});

test("output parsers handle ANSI colors, WRANGLER_OUTPUT_FILE_PATH, and trailing brackets", () => {
  assert.equal(isAuthenticated("You are logged in", 0), true);
  assert.equal(isAuthenticated("You are not authenticated.", 0), false);
  assert.equal(isAuthenticated("ok", 1), false);

  const esc = String.fromCharCode(27);
  assert.equal(
    extractWorkerUrl(`Deployed\n  https://outlook-email-pushover.demo.workers.dev/${esc}[39m\nDone`),
    "https://outlook-email-pushover.demo.workers.dev"
  );
  assert.equal(extractWorkerUrl("No url printed"), null);

  const jsonl = `${JSON.stringify({ type: "wrangler-session" })}\n${JSON.stringify({ type: "deploy", targets: ["https://from-file.sub.workers.dev"] })}\n`;
  assert.equal(extractUrlFromOutputFile("/tmp/out.jsonl", () => true, () => jsonl), "https://from-file.sub.workers.dev");
  assert.equal(extractUrlFromOutputFile("/tmp/missing.jsonl", () => false, () => ""), null);

  const withBannerAndTrailing = "▲ [WARNING] USE `cf`\n[\n  { \"name\": \"ADMIN_TOKEN\" },\n  { \"name\": \"INGEST_TOKEN\" }\n]\nTrailing note: []\n";
  assert.deepEqual([...parseSecretNames(withBannerAndTrailing)], ["ADMIN_TOKEN", "INGEST_TOKEN"]);
  assert.deepEqual([...parseSecretNames("▲ [WARNING]\n[]\n")], []);
  assert.throws(() => parseSecretNames("no json here"), /Failed to parse/);
  assert.throws(() => parseSecretNames("[1, 2, 3]"), /Failed to parse/);
});

test("buildSecretPlan generates missing tokens, preserves existing, and honors overrides", () => {
  let seq = 0;
  const gen = () => `gen_${++seq}`;

  const fresh = buildSecretPlan({ existingSecrets: new Set(), generateToken: gen });
  assert.deepEqual(fresh.toUpload, { ADMIN_TOKEN: "gen_1", INGEST_TOKEN: "gen_2" });
  assert.equal(fresh.tokens.ADMIN_TOKEN.status, "generated");

  const preserved = buildSecretPlan({ existingSecrets: new Set(["ADMIN_TOKEN", "INGEST_TOKEN"]), generateToken: gen });
  assert.deepEqual(preserved.toUpload, {});
  assert.deepEqual(preserved.tokens, {
    ADMIN_TOKEN: { value: null, status: "preserved" },
    INGEST_TOKEN: { value: null, status: "preserved" }
  });

  const rotated = buildSecretPlan({
    existingSecrets: new Set(["ADMIN_TOKEN", "INGEST_TOKEN"]), rotateTokens: true, adminToken: "custom-adm", generateToken: gen
  });
  assert.deepEqual(rotated.toUpload, { ADMIN_TOKEN: "custom-adm", INGEST_TOKEN: "gen_3" });
  assert.equal(rotated.tokens.ADMIN_TOKEN.status, "provided");
  assert.equal(rotated.tokens.INGEST_TOKEN.status, "generated");
});

test("runQuickDeploy runs interactive login/deploy with WRANGLER_OUTPUT_FILE_PATH and stdin secret bulk", async () => {
  const calls = [];
  const logs = [];
  let whoamiCount = 0;
  let seq = 0;
  const run = async (_cmd, args, opts) => {
    calls.push({ args, opts });
    if (args[0] === "whoami") {
      whoamiCount++;
      return whoamiCount === 1
        ? { code: 1, stdout: "", stderr: "Not logged in" }
        : { code: 0, stdout: "Logged in as user@example.com", stderr: "" };
    }
    if (args[0] === "login") return { code: 0, stdout: "", stderr: "" };
    if (args[0] === "deploy") return { code: 0, stdout: "", stderr: "" };
    if (args[0] === "secret" && args[1] === "list") return { code: 0, stdout: "[]", stderr: "warnings: []" };
    if (args[0] === "secret" && args[1] === "bulk") return { code: 0, stdout: "Success", stderr: "" };
    throw new Error(`Unexpected args: ${args.join(" ")}`);
  };

  const result = await runQuickDeploy([], {
    projectRoot: "/repo",
    env: {},
    outputFile: "/tmp/deploy-out.jsonl",
    exists: (p) => p === "/tmp/deploy-out.jsonl",
    readFile: () => JSON.stringify({ type: "deploy", targets: ["https://my-app.sub.workers.dev"] }),
    resolveWrangler: () => ({ command: "node", prefixArgs: ["wrangler.js"], shell: false }),
    run,
    generateToken: () => `tok_${++seq}`,
    log: (msg) => logs.push(msg)
  });

  assert.equal(result.ok, true);
  assert.equal(result.workerUrl, "https://my-app.sub.workers.dev");
  assert.deepEqual(calls.map((c) => c.args[0]), ["whoami", "login", "whoami", "deploy", "secret", "secret"]);
  assert.equal(calls[1].opts.inherit, true);
  assert.equal(calls[3].opts.inherit, true);
  assert.equal(calls[3].opts.env.WRANGLER_OUTPUT_FILE_PATH, "/tmp/deploy-out.jsonl");
  const bulkCall = calls[5];
  assert.deepEqual(bulkCall.args, ["secret", "bulk"]);
  assert.deepEqual(JSON.parse(bulkCall.opts.stdin), { ADMIN_TOKEN: "tok_1", INGEST_TOKEN: "tok_2" });
  const output = logs.join("\n");
  assert.ok(output.includes("https://my-app.sub.workers.dev/settings?token=tok_1"));
  assert.ok(output.includes("https://my-app.sub.workers.dev/inbound/email?token=tok_2"));
});

test("runQuickDeploy preserves existing secrets even if stderr has [] and forwards --name and --account-id", async () => {
  const calls = [];
  const logs = [];
  const run = async (_cmd, args, opts) => {
    calls.push({ args, opts });
    if (args[0] === "whoami") return { code: 0, stdout: "Logged in", stderr: "" };
    if (args[0] === "deploy") return { code: 0, stdout: "https://custom-mail.sub.workers.dev", stderr: "" };
    if (args[0] === "secret" && args[1] === "list") {
      return { code: 0, stdout: JSON.stringify([{ name: "ADMIN_TOKEN" }, { name: "INGEST_TOKEN" }]), stderr: "[]" };
    }
    throw new Error(`Unexpected call: ${args.join(" ")}`);
  };

  const result = await runQuickDeploy(["--name", "custom-mail", "--account-id", "acc_999"], {
    projectRoot: "/repo",
    env: {},
    resolveWrangler: () => ({ command: "node", prefixArgs: ["wrangler.js"], shell: false }),
    run,
    log: (msg) => logs.push(msg)
  });

  assert.equal(result.ok, true);
  assert.deepEqual(calls.map((c) => c.args), [["whoami"], ["deploy", "--name", "custom-mail"], ["secret", "list", "--format", "json", "--name", "custom-mail"]]);
  assert.equal(calls[1].opts.env.CLOUDFLARE_ACCOUNT_ID, "acc_999");
  assert.ok(logs.join("\n").includes("Existing secrets preserved"));
});

test("runQuickDeploy supports --help, --dry-run, and --skip-secrets without unintended side effects", async () => {
  const helpLogs = [];
  assert.deepEqual(await runQuickDeploy(["--help"], { log: (m) => helpLogs.push(m) }), { ok: true, help: true });
  assert.equal(helpLogs[0], USAGE);

  const dryCalls = [];
  const dryLogs = [];
  await runQuickDeploy(["--dry-run"], {
    projectRoot: "/repo",
    env: {},
    resolveWrangler: () => ({ command: "node", prefixArgs: ["wrangler.js"], shell: false }),
    run: async (_c, args, opts) => {
      dryCalls.push({ args, inherit: opts.inherit });
      return { code: 0, stdout: "", stderr: "" };
    },
    log: (m) => dryLogs.push(m)
  });
  assert.deepEqual(dryCalls, [{ args: ["deploy", "--dry-run"], inherit: false }]);
  assert.equal(dryLogs[0], formatNextSteps({ dryRun: true }));
  const encodedNext = formatNextSteps({
    workerUrl: "https://w.sub.workers.dev",
    tokens: {
      ADMIN_TOKEN: { value: "adm&1#2+3", status: "provided" },
      INGEST_TOKEN: { value: "ing&4#5+6", status: "provided" }
    }
  });
  assert.ok(encodedNext.includes("?token=adm%261%232%2B3"));
  assert.ok(encodedNext.includes("?token=ing%264%235%2B6"));

  const skipCalls = [];
  await runQuickDeploy(["--skip-secrets"], {
    projectRoot: "/repo",
    env: {},
    resolveWrangler: () => ({ command: "node", prefixArgs: ["wrangler.js"], shell: false }),
    run: async (_c, args) => {
      skipCalls.push(args);
      if (args[0] === "whoami") return { code: 0, stdout: "ok", stderr: "" };
      return { code: 0, stdout: "https://w.sub.workers.dev", stderr: "" };
    },
    log: () => {}
  });
  assert.deepEqual(skipCalls, [["whoami"], ["deploy"]]);
});

test("runQuickDeploy aborts safely on secret list errors and never leaks tokens, and spawnWrangler pipes stdin", async () => {
  const listFailCalls = [];
  await assert.rejects(
    () => runQuickDeploy([], {
      projectRoot: "/repo",
      env: {},
      resolveWrangler: () => ({ command: "node", prefixArgs: ["wrangler.js"], shell: false }),
      run: async (_c, args) => {
        listFailCalls.push(args);
        if (args[0] === "whoami") return { code: 0, stdout: "ok", stderr: "" };
        if (args[0] === "deploy") return { code: 0, stdout: "https://w.sub.workers.dev", stderr: "" };
        return { code: 1, stdout: "", stderr: "API error" };
      },
      log: () => {}
    }),
    /Could not inspect existing Worker secrets/
  );
  assert.ok(!listFailCalls.some((a) => a[1] === "bulk"));

  const secretAdmin = "super-secret-admin-value-999";
  const secretIngest = "super-secret-ingest-value-888";
  await assert.rejects(
    () => runQuickDeploy(["--rotate-tokens", "--admin-token", secretAdmin, "--ingest-token", secretIngest], {
      projectRoot: "/repo",
      env: {},
      resolveWrangler: () => ({ command: "node", prefixArgs: ["wrangler.js"], shell: false }),
      run: async (_c, args) => {
        if (args[0] === "whoami") return { code: 0, stdout: "ok", stderr: "" };
        if (args[0] === "deploy") return { code: 0, stdout: "https://w.sub.workers.dev", stderr: "" };
        if (args[0] === "secret" && args[1] === "bulk") return { code: 1, stdout: "", stderr: "Upload failed" };
        throw new Error(`Unexpected: ${args.join(" ")}`);
      },
      log: () => {}
    }),
    (err) => {
      assert.match(err.message, /Failed to upload Worker secrets/);
      assert.ok(!err.message.includes(secretAdmin));
      assert.ok(!err.message.includes(secretIngest));
      return true;
    }
  );

  const spawnRes = await spawnWrangler(
    { command: process.execPath, prefixArgs: ["-e", "const fs=require('fs'); console.log('in:' + fs.readFileSync(0,'utf8')); process.exit(0);"], shell: false },
    [],
    { stdin: "hello-stdin" }
  );
  assert.equal(spawnRes.code, 0);
  assert.equal(spawnRes.stdout.trim(), "in:hello-stdin");
});
