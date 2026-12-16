#!/usr/bin/env node

import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import readline from "node:readline";

const ENGINE_VERSION = "0.26.0";
const ENGINE_REVISION = "3d6df1a6600976d50131baa5698e606f31e51db5";
const adapterVersion = "poc-01.1";
const root = process.env.POE2_POB2_ROOT;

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

function handle(request) {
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
    return response(request, "ok", { build_hash: base.build_hash, loaded: true });
  }

  if (!base) {
    return response(request, "needs_input", {}, [], ["load_build must succeed before this operation"]);
  }

  if (request.operation === "restore") {
    return response(request, engineStatus().available ? "unsupported" : "engine_unavailable",
      { build_hash: base.build_hash, restored: true },
      ["The PoB2 worker is not connected; no recalculation was performed"]);
  }

  if (request.operation === "calculate" || request.operation === "compare_item") {
    const status = engineStatus();
    if (!status.available) {
      return response(request, "engine_unavailable", { build_hash: base.build_hash, metrics: {} },
        ["No metrics are returned until POE2_POB2_ROOT points to a compatible engine"]);
    }
    return response(request, "unsupported", {},
      ["Protocol boundary is ready, but the PoB2 worker implementation is not installed"]);
  }

  return response(request, "unsupported", {}, [], ["unsupported operation: " + request.operation]);
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on("line", (line) => {
  if (!line.trim()) return;
  try {
    process.stdout.write(JSON.stringify(handle(JSON.parse(line))) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify(response({}, "failed", {}, [], [String(error)])) + "\n");
  }
});
