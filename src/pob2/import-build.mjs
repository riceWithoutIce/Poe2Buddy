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
  multiContext = false,
  evaluateSkills = false,
  scenarios = ["mapping", "pinnacle"],
  weaponSets = [1, 2],
  officialTree = null,
  companionItems = null,
  importedAt = new Date().toISOString(),
} = {}) {
  const decoded = decodePob2Input(input);
  const baseWs = weaponSet === 1 || weaponSet === 2 ? weaponSet : 1;
  const loadReq = {
    request_id: "import-load",
    operation: "load_build",
    scenario,
    preserve_config: preserveConfig,
    build_xml: decoded.build_xml,
  };
  if (conditions && typeof conditions === "object") loadReq.conditions = conditions;
  if (weaponSet === 1 || weaponSet === 2 || multiContext) loadReq.weapon_set = baseWs;

  const requests = [loadReq];
  const extraSpecs = [];
  if (multiContext) {
    for (const sc of scenarios) {
      for (const ws of weaponSets) {
        if (sc === scenario && ws === baseWs) continue;
        const reqId = `calc-${sc}-ws${ws}`;
        const calcReq = {
          request_id: reqId,
          operation: "calculate",
          scenario: sc,
          preserve_config: preserveConfig,
          weapon_set: ws,
        };
        if (conditions && typeof conditions === "object") calcReq.conditions = conditions;
        requests.push(calcReq);
        extraSpecs.push({ scenario: sc, weapon_set: ws });
      }
    }
  }

  let evalSkillsIdx = -1;
  if (evaluateSkills) {
    evalSkillsIdx = requests.length;
    requests.push({
      request_id: "import-eval-skills",
      operation: "evaluate_skills",
      scenario,
      scenarios,
      preserve_config: preserveConfig,
    });
  }

  const responses = runPob2Requests(requests, { engineRoot });
  const loadResponse = responses[0];
  if (loadResponse.status !== "ok") {
    const details = (loadResponse.errors ?? []).join("; ") || loadResponse.status;
    throw new Error(`PoB2 load_build failed (${loadResponse.status}): ${details}`);
  }

  const extraCalculations = [];
  for (let i = 0; i < extraSpecs.length; i++) {
    const resp = responses[i + 1];
    if (resp?.status === "ok" && resp.result?.metrics) {
      extraCalculations.push({
        scenario: extraSpecs[i].scenario,
        weapon_set: extraSpecs[i].weapon_set,
        metrics: resp.result.metrics,
      });
    }
  }

  const skillCalculations = evalSkillsIdx >= 0 && responses[evalSkillsIdx]?.status === "ok"
    ? (responses[evalSkillsIdx].result?.skill_calculations ?? [])
    : [];

  const buildModel = buildModelFromPob2Load({
    buildXml: decoded.build_xml,
    rawInput: decoded.raw_input,
    inputFormat: decoded.input_format,
    rawInputHash: decoded.raw_input_hash,
    loadResponse,
    extraCalculations,
    skillCalculations,
    officialTree,
    companionItems,
    importedAt,
  });
  const diagnostics = validateBuildModel(buildModel);

  return {
    decoded,
    loadResponse,
    responses,
    buildModel,
    diagnostics,
  };
}
