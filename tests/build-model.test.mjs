import test from "node:test";
import assert from "node:assert/strict";
import { buildModelFromPob2Load, validateBuildModel } from "../src/build-model/build-model.mjs";
import { normalizeOfficialTree } from "../src/passive-tree/tree-normalizer.mjs";

const xml = "<PathOfBuilding2><Build /></PathOfBuilding2>";
const response = {
  status: "ok",
  engine: { version: "0.26.0", revision: "test" },
  calculation_context: { generated_at: "2026-12-17T00:00:00Z" },
  result: {
    build_hash: "sha256:test",
    metrics: {
      class_name: "Duelist", ascendancy: "Knight", level: 70,
      main_skill: "Eviscerate", frenzy: 3, strength: 55, dexterity: 48, intelligence: 7,
    },
    snapshot: {
      weapon_set: 1,
      tree_version: "1_0",
      items: { Amulet: "Rarity: Rare\nAsh Heart\nJade Amulet\n+15 to Dexterity" },
      nodes: [{ id: 59779, name: "Armour and Evasion", links: [50986], allocated: true, allocation_mode: 0, stats: ["+10 to Armour"] }],
    },
  },
};

test("normalizes a PoB2 load into a BuildModel", () => {
  const model = buildModelFromPob2Load({ buildXml: xml, loadResponse: response });
  assert.equal(model.schema_version, "0.1");
  assert.equal(model.character.ascendancy, "Knight");
  assert.equal(model.skill_sets[0].active_skill.name, "Eviscerate");
  assert.deepEqual(model.passive_tree.allocations.shared, ["59779"]);
  assert.equal(model.equipment_sets[0].slots.Amulet.base_type, "Jade Amulet");
  assert.deepEqual(validateBuildModel(model), []);
});

test("keeps missing mappings as review diagnostics", () => {
  const model = buildModelFromPob2Load({
    buildXml: xml,
    loadResponse: { ...response, result: { ...response.result, snapshot: { ...response.result.snapshot, nodes: [{ id: 8, allocated: true }] } } },
  });
  assert.ok(model.issues.some((entry) => entry.code === "official_node_mapping_pending"));
});

test("marks nodes matched only when an official tree snapshot is supplied", () => {
  const officialTree = normalizeOfficialTree({ tree: "1_0", nodes: {
    "59779": { id: "armour_and_evasion2", skill: 59779, name: "Armour and Evasion", out: [] },
  } });
  const model = buildModelFromPob2Load({ buildXml: xml, loadResponse: response, officialTree });
  assert.equal(model.passive_tree.nodes[0].source_status, "matched");
  assert.deepEqual(model.issues, []);
});
