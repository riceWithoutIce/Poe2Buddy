import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadPob2GemCatalog } from "../src/pob2/gem-catalog.mjs";

const pob2Dir = resolve(".local/poc-01/pob2");

test("returns empty lookup when PoB2 directory is absent", async () => {
  const catalog = await loadPob2GemCatalog(resolve(".local/non-existent-pob2-dir"));
  assert.equal(catalog.lookup("Raise Shield"), null);
});

test("extracts official active skill and support gem descriptions from local PoB2 Data", { skip: !existsSync(pob2Dir) }, async () => {
  const catalog = await loadPob2GemCatalog(pob2Dir);
  const raiseShield = catalog.lookup("Raise Shield", 20);
  assert.ok(raiseShield);
  assert.equal(raiseShield.is_support, false);
  assert.ok(raiseShield.tags.includes("Melee"));
  assert.equal(raiseShield.weapon_req, "Armoured Shield");
  assert.ok(raiseShield.description && raiseShield.description.length > 10);

  const vanguard = catalog.lookup("Vanguard I", 1);
  assert.ok(vanguard);
  assert.equal(vanguard.is_support, true);
  assert.equal(vanguard.cost_multiplier, 110);
  assert.equal(vanguard.gem_family, "Vanguard");
  assert.match(vanguard.description, /Guard/i);
});
