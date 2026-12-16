#!/usr/bin/env node

import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const ENGINE_VERSION = "0.26.0";
const ENGINE_REVISION = "3d6df1a6600976d50131baa5698e606f31e51db5";
const adapterVersion = "poc-01.1";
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

function startWorker() {
  if (worker) return worker;
  const child = spawn(process.env.POE2_PWSH || "pwsh", ["-NoProfile", "-File", hostScript], {
    cwd: root,
    windowsHide: true,
    env: { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let buffer = "";
  const pending = [];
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
      pending.shift()?.resolve(parsed);
    }
  });
  const fail = (error) => {
    for (const request of pending.splice(0)) request.reject(error);
    worker = null;
  };
  child.on("error", fail);
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => process.stderr.write(chunk));
  child.on("exit", (code, signal) => {
    if (code !== 0 || signal) fail(new Error(`PoB2 worker exited (${code ?? signal})`));
    worker = null;
  });
  worker = {
    child,
    call(payload) {
      return new Promise((resolve, reject) => {
        pending.push({ resolve, reject });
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


  if (request.operation === "load_build") {
    if (typeof request.build_xml !== "string" || !request.build_xml.includes("<PathOfBuilding2")) {
      return response(request, "needs_input", {}, [], ["build_xml must contain a PathOfBuilding2 root"]);
    }
    base = { build_hash: sha256(request.build_xml), build_xml: request.build_xml };
    if (!engineStatus().available) {
      return response(request, "ok", { build_hash: base.build_hash, loaded: true });
    }
    const result = await callWorker(request);
    return { ...result, result: { ...result.result, build_hash: base.build_hash } };
  }

  if (!base) {
    return response(request, "needs_input", {}, [], ["load_build must succeed before this operation"]);
  }

  if (request.operation === "restore") {
    if (!engineStatus().available) {
      return response(request, "engine_unavailable", { build_hash: base.build_hash, restored: true },
        ["The PoB2 worker is not connected; no recalculation was performed"]);
    }
    const result = await callWorker(request);
    return { ...result, result: { ...result.result, build_hash: base.build_hash } };
  }

  if (request.operation === "calculate" || request.operation === "compare_item") {
    const status = engineStatus();
    if (!status.available) {
      return response(request, "engine_unavailable", { build_hash: base.build_hash, metrics: {} },
        ["No metrics are returned until POE2_POB2_ROOT points to a compatible engine"]);
    }
    const result = await callWorker(request);
    return { ...result, result: { ...result.result, build_hash: base.build_hash } };
  }

  return response(request, "unsupported", {}, [], ["unsupported operation: " + request.operation]);
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", async (line) => {
  if (!line.trim()) return;
  try {
    process.stdout.write(JSON.stringify(await handle(JSON.parse(line))) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify(response({}, "failed", {}, [], [String(error)])) + "\n");
  }
});

input.on("close", () => {
  setTimeout(() => {
    if (worker?.child && !worker.child.killed) worker.child.kill();
  }, 10000).unref();
});
