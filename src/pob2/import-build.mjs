import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePob2Input } from "./decode-input.mjs";
import { buildModelFromPob2Load, validateBuildModel } from "../build-model/build-model.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");
const defaultAdapter = resolve(repoRoot, "experiments/poc-01-pob2-headless/adapter.mjs");

/**
 * Run a sequence of JSONL requests against the isolated PoB2 headless adapter.
 */
export function runPob2Requests(requests, { engineRoot, adapterPath = defaultAdapter, env = {} } = {}) {
  const resolvedRoot = engineRoot ?? process.env.POE2_POB2_ROOT ?? resolve(repoRoot, ".local/poc-01/pob2");
  const input = requests.map((req) => JSON.stringify(req)).join("\n") + "\n";
  const result = spawnSync(process.execPath, [adapterPath], {
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, POE2_POB2_ROOT: resolvedRoot, ...env },
    input,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`PoB2 adapter exited with code ${result.status}: ${result.stderr?.slice(0, 400)}`);
  }
  const lines = result.stdout.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length !== requests.length) {
    throw new Error(`Expected ${requests.length} adapter responses, received ${lines.length}`);
  }
  return lines.map((line) => JSON.parse(line));
}

/**
 * Import a PoB2 XML or inline share code through PoB2 headless into a unified BuildModel.
 * Preserves the original raw input and hash without mutating the source build.
 */
export function importPob2Build({
  input,
  engineRoot,
  scenario = "mapping",
  preserveConfig = true,
  conditions = null,
  weaponSet = null,
  officialTree = null,
  importedAt = new Date().toISOString(),
} = {}) {
  const decoded = decodePob2Input(input);
  const request = {
    request_id: "import-load",
    operation: "load_build",
    scenario,
    preserve_config: preserveConfig,
    build_xml: decoded.build_xml,
  };
  if (conditions && typeof conditions === "object") request.conditions = conditions;
  if (weaponSet === 1 || weaponSet === 2) request.weapon_set = weaponSet;

  const [loadResponse] = runPob2Requests([request], { engineRoot });
  if (loadResponse.status !== "ok") {
    const details = (loadResponse.errors ?? []).join("; ") || loadResponse.status;
    throw new Error(`PoB2 load_build failed (${loadResponse.status}): ${details}`);
  }

  const buildModel = buildModelFromPob2Load({
    buildXml: decoded.build_xml,
    rawInput: decoded.raw_input,
    inputFormat: decoded.input_format,
    rawInputHash: decoded.raw_input_hash,
    loadResponse,
    officialTree,
    importedAt,
  });
  const diagnostics = validateBuildModel(buildModel);

  return {
    decoded,
    loadResponse,
    buildModel,
    diagnostics,
  };
}
