#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildModelFromPob2Load, validateBuildModel } from "../../src/build-model/build-model.mjs";

const dir = fileURLToPath(new URL(".", import.meta.url));
const root = resolve(dir, "../..");
const fixtures = resolve(root, "tests/fixtures");
const engineRoot = process.env.POE2_POB2_ROOT ?? resolve(root, ".local/poc-01/pob2");
const output = process.env.POE2_REPORT_DIR ?? resolve(root, ".local/poc-01/reports");
const fixture = JSON.parse(await readFile(resolve(fixtures, "poc-01-demo.json"), "utf8"));
const xml = await readFile(resolve(fixtures, fixture.build_file), "utf8");
const hash = "sha256:" + createHash("sha256").update(xml).digest("hex");
const enemies = { mapping: "None", pinnacle: "Pinnacle" };
const requests = [];
for (const scenario of Object.keys(enemies)) {
  const request = (id, operation, params) => requests.push({
    request_id: scenario + "-" + id, scenario, operation, ...params,
  });
  request("base", "load_build", { build_xml: xml });
  for (const { id, slot, item_text } of fixture.candidates) {
    request(id, "compare_item", { slot, item_text });
  }
  request("restore", "restore");
}

const result = spawnSync(process.execPath, [resolve(dir, "adapter.mjs")], {
  windowsHide: true, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"],
  env: { ...process.env, POE2_POB2_ROOT: engineRoot },
  input: requests.map(r => JSON.stringify(r) + "\n").join(""),
});
if (result.error) throw result.error;
assert.equal(result.status, 0, "adapter failed");
const responses = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
assert.equal(responses.length, requests.length, "incomplete adapter output");
const calculations = {};
function validateMetrics(m, scenario) {
  for (const [key, expected] of Object.entries(fixture.character)) {
    assert.equal(m[key], expected, "fixture identity mismatch: " + key);
  }
  assert.equal(m.enemy, enemies[scenario]);
  assert.equal(m.frenzy, 3);
  for (const key of ["damage", "life", "total_ehp", "dexterity", "required_dexterity", "spirit_unreserved"]) {
    assert.ok(Number.isFinite(m[key]), "missing " + key);
  }
}
function sameBase(actual, base) {
  for (const [key, value] of Object.entries(base)) {
    if (typeof value === "number") {
      assert.ok(Math.abs(actual[key] - value) <= 1e-6, "base drift: " + key);
    } else if (value && typeof value === "object") {
      assert.deepEqual(actual[key], value);
    } else assert.equal(actual[key], value);
  }
}
for (const [index, response] of responses.entries()) {
  const { request_id, scenario, operation, slot } = requests[index];
  const { result: r, status, errors, engine } = response;
  assert.equal(response.request_id, request_id);
  assert.equal(status, "ok", request_id + " " + status + " " + errors.join(", "));
  assert.equal(engine.version, "0.26.0");
  assert.equal(r.build_hash, hash);
  validateMetrics(r.metrics ?? r.variant_metrics, scenario);
  if (operation === "load_build") {
    calculations[scenario] = { base: r.metrics, variants: [] };
    continue;
  }
  const group = calculations[scenario];
  assert.equal(r.restored, true);
  sameBase(r.base_metrics ?? r.metrics, group.base);
  if (operation === "compare_item") {
    assert.equal(r.slot, slot);
    assert.ok(Array.isArray(r.constraint_checks));
    group.variants.push({ metrics: r.variant_metrics, checks: r.constraint_checks });
  }
}

const imported = responses[0].result.snapshot;
assert.ok(imported.items.Amulet && imported.items["Weapon 1"]);
assert.ok(imported.nodes.some(n => n.id === 59779 && n.allocated));
const snapshot = { ...fixture, ...imported, build_hash: hash, synthetic: true };
const buildModel = buildModelFromPob2Load({ buildXml: xml, loadResponse: responses[0] });
const modelDiagnostics = validateBuildModel(buildModel);
if (modelDiagnostics.some((entry) => entry.severity === "error")) {
  throw new Error("BuildModel validation failed: " + JSON.stringify(modelDiagnostics));
}
const evidence = {
  generated_at: new Date().toISOString(), engine: responses[0].engine, build_hash: hash,
  source: fixture.build_file, synthetic: true, player_samples: 0, sustained_dps: "NEEDS_REVIEW",
  contexts: responses.map(({ request_id, calculation_context }) => ({ request_id, ...calculation_context })),
};
const template = await readFile(resolve(dir, "report.template.html"), "utf8");
const json = JSON.stringify({ snapshot, calculations, evidence, "build-model": buildModel }).replace(/</g, "\\u003c");
// The Knight illustration is part of the local PoB tree atlas. Keep the report portable.
const atlas = resolve(engineRoot, "TreeData", imported.tree_version, "background-duelist.webp");
const art = await readFile(atlas, "base64").catch(error => {
  if (error.code !== "ENOENT") throw error;
  return null;
});
const report = template
  .replace("/*ART*/", art ? "url(data:image/webp;base64," + art + ")" : "none")
  .replace("<!--DATA-->", () => json);
await mkdir(output, { recursive: true });
for (const [name, data] of Object.entries({ snapshot, calculations, evidence, "build-model": buildModel })) {
  await writeFile(resolve(output, name + ".json"), JSON.stringify(data, null, 2) + "\n");
}
await writeFile(resolve(output, "report.html"), report);
console.log(resolve(output, "report.html"));
