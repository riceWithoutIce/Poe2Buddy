import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const dir = resolve(root, "experiments/poc-01-pob2-headless");
const engine = process.env.POE2_POB2_ROOT ?? resolve(root, ".local/poc-01/pob2");
function run(script, env, input = "") {
  return spawnSync(process.execPath, [resolve(dir, script)], {
    input, encoding: "utf8", windowsHide: true,
    env: { ...process.env, POE2_POB2_ROOT: engine, ...env },
  });
}
test("missing engine cannot generate a report", () => {
  const output = mkdtempSync(resolve(tmpdir(), "poe2-missing-"));
  const result = run("generate-report.mjs", { POE2_POB2_ROOT: output, POE2_REPORT_DIR: output });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /engine_unavailable/);
  assert.throws(() => readFileSync(resolve(output, "report.html")), { code: "ENOENT" });
});
test("invalid item fails and the next calculation retains the build", () => {
  const build_xml = readFileSync(resolve(root, "tests/fixtures/minimal-build.xml"), "utf8");
  const input = [
    { request_id:"load", operation:"load_build", build_xml },
    { request_id:"bad", operation:"compare_item", item_text:"unknown item" },
    { request_id:"again", operation:"calculate" },
  ].map(r => JSON.stringify(r)).join("\n");
  const result = run("adapter.mjs", {}, input);
  assert.equal(result.status, 0, result.stderr);
  const [base, bad, again] = result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(base.status, "ok");
  assert.equal(bad.request_id, "bad");
  assert.equal(bad.status, "failed");
  assert.equal(again.status, "ok");
  assert.deepEqual(again.result.metrics, base.result.metrics);
});
test("standalone report contains both scenarios, tradeoffs and the attribute conflict", () => {
  const output = mkdtempSync(resolve(tmpdir(), "poe2-demo-"));
  const result = run("generate-report.mjs", { POE2_REPORT_DIR: output });
  assert.equal(result.status, 0, result.stderr);
  const html = readFileSync(resolve(output, "report.html"), "utf8");
  assert.match(html, /This product isn't affiliated with or endorsed by Grinding Gear Games in any way\./);
  const data = JSON.parse(html.match(/id="data">(.+?)<\/script>/)[1]);
  for (const name of ["snapshot","calculations","evidence","build-model"]) {
    assert.deepEqual(data[name], JSON.parse(readFileSync(resolve(output, name + ".json"), "utf8")));
  }
  const {mapping, pinnacle} = data.calculations;
  assert.notEqual(mapping.base.damage, pinnacle.base.damage);
  for (const {base, variants} of [mapping, pinnacle]) {
    const [ward, strike, vitality] = variants;
    assert.equal(base.main_skill, "Eviscerate");
    assert.ok(ward.metrics.life > base.life && ward.metrics.total_ehp > base.total_ehp);
    assert.ok(strike.metrics.damage > base.damage && strike.metrics.life < base.life);
    const conflict = vitality.checks.find(x => x.attribute === "dexterity");
    assert.equal(conflict.required - conflict.current, 8);
  }
});
