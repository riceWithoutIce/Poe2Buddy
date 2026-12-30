#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const ENGINE_VERSION = "0.26.0";
const ENGINE_REVISION = "3d6df1a6600976d50131baa5698e606f31e51db5";
const adapterVersion = "poc-01.2";
const root = process.env.POE2_POB2_ROOT;
const hostScript = fileURLToPath(new URL("./host.ps1", import.meta.url));

const sha256 = (value) =>
  "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");

function engineStatus() {
  const required = ["HeadlessWrapper.lua", "lua51.dll", "Launch.lua"];
  const present = root
    ? required.filter((file) => existsSync(root + "/" + file))
    : [];
  return {
    available: Boolean(root && present.length === required.length),
    root: root ?? null,
    required,
    present,
    adapter_version: adapterVersion,
    expected_engine: {
      name: "PathOfBuilding-PoE2",
      version: ENGINE_VERSION,
      revision: ENGINE_REVISION,
    },
  };
}

function response(request, status, result = {}, warnings = [], errors = []) {
  return {
    request_id: request.request_id ?? null,
    status,
    result,
    warnings,
    errors,
    calculation_context: {
      adapter_version: adapterVersion,
      engine_name: "PathOfBuilding-PoE2",
      engine_version: ENGINE_VERSION,
      engine_revision: ENGINE_REVISION,
      scenario: request.scenario ?? null,
      generated_at: new Date().toISOString(),
    },
    evidence: [],
  };
}

let base = null;
let worker = null;

function resolveShell() {
  if (process.env.POE2_PWSH) return process.env.POE2_PWSH;
  const check = spawnSync("pwsh", ["-NoProfile", "-Command", "exit 0"], { windowsHide: true });
  return check.status === 0 ? "pwsh" : "powershell.exe";
}

function startWorker() {
  if (worker) return worker;
  const shell = resolveShell();
  const env = { ...process.env };
  // Ensure Add-Type (csc.exe under Windows PowerShell 5.1) has a writable TEMP directory.
  if (!env.TEMP || /^C:\\Windows\\Temp$/i.test(env.TEMP)) {
    const localTmp = resolve(root, "../tmp");
    try {
      mkdirSync(localTmp, { recursive: true });
      env.TEMP = localTmp;
      env.TMP = localTmp;
    } catch {}
  }
  const child = spawn(shell, ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", hostScript], {
    cwd: root,
    windowsHide: true,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  let pending;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let parsed;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!pending || parsed.request_id !== pending.id) continue;
      clearTimeout(pending.timer);
      pending.resolve(parsed);
      pending = null;
    }
  });
  const fail = (error) => {
    if (pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      pending = null;
    }
    if (worker?.child === child) {
      worker = null;
      base = null;
    }
    if (child.exitCode === null && !child.killed) child.kill();
  };
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.on("close", (code, signal) => fail(new Error(`PoB2 worker exited (${code ?? signal})`)));
  worker = {
    child,
    call(payload) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(new Error("PoB2 request timed out")), 30000);
        pending = { resolve, reject, timer, id: payload.request_id };
        child.stdin.write(JSON.stringify(payload) + "\n");
      });
    },
  };
  return worker;
}

async function callWorker(request) {
  const result = await startWorker().call(request);
  return {
    ...result,
    calculation_context: {
      adapter_version: adapterVersion,
      engine_name: result.engine?.name ?? "PathOfBuilding-PoE2",
      engine_version: result.engine?.version ?? ENGINE_VERSION,
      engine_revision: result.engine?.revision ?? ENGINE_REVISION,
      scenario: request.scenario ?? null,
      generated_at: new Date().toISOString(),
    },
    evidence: [],
  };
}

async function handle(request) {
  if (!request || typeof request !== "object") {
    return response({}, "failed", {}, [], ["request must be a JSON object"]);
  }
  if (!request.request_id || !request.operation) {
    return response(request, "needs_input", {}, [], ["request_id and operation are required"]);
  }

  if (request.operation === "status") {
    const status = engineStatus();
    return response(request, status.available ? "ok" : "engine_unavailable", { engine: status },
      status.available ? [] : ["PoB2 engine is not configured"]);
  }


  const loading = request.operation === "load_build";
  if (loading) base = null;
  if (!loading && !["calculate", "compare_item", "compare_tree", "evaluate_skills", "stat_weights", "restore"].includes(request.operation)) {
    return response(request, "unsupported", {}, [], ["unsupported operation: " + request.operation]);
  }
  request.scenario ??= "mapping";
  if (!["mapping", "pinnacle"].includes(request.scenario)) {
    return response(request, "unsupported", {}, [], ["unknown scenario"]);
  }
  if (loading && (typeof request.build_xml !== "string" || !request.build_xml.includes("<PathOfBuilding2"))) {
    return response(request, "needs_input", {}, [], ["build_xml must contain a PathOfBuilding2 root"]);
  }
  if (!engineStatus().available) return response(request, "engine_unavailable");
  if (!loading && !base) {
    return response(request, "needs_input", {}, [], ["load_build must succeed before this operation"]);
  }
  const result = await callWorker(request);
  if (loading && result.status === "ok") base = sha256(request.build_xml);
  return { ...result, result: { ...result.result, build_hash: base } };
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  if (!line.trim()) continue;
  let request;
  try {
    request = JSON.parse(line);
    process.stdout.write(JSON.stringify(await handle(request)) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify(response(request ?? {}, "failed", {}, [], [String(error)])) + "\n");
  }
}
if (worker) {
  const { child } = worker;
  child.stdin.end();
  const timer = setTimeout(() => child.kill(), 5000);
  child.once("close", () => clearTimeout(timer));
}
