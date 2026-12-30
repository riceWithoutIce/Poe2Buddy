import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePob2Input, sha256 } from "../src/pob2/decode-input.mjs";
import { importPob2Build } from "../src/pob2/import-build.mjs";
import { buildModelFromPob2Load, validateBuildModel } from "../src/build-model/build-model.mjs";
import { normalizeOfficialTree } from "../src/passive-tree/tree-normalizer.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const minimalXml = readFileSync(resolve(root, "tests/fixtures/minimal-build.xml"), "utf8");
const engineRoot = process.env.POE2_POB2_ROOT ?? resolve(root, ".local/poc-01/pob2");

function encodeShareCode(xml) {
  return deflateSync(Buffer.from(xml, "utf8"))
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

test("decodes raw PoB2 XML and preserves raw input hash", () => {
  const decoded = decodePob2Input(minimalXml);
  assert.equal(decoded.input_format, "pob2_xml");
  assert.equal(decoded.raw_input, minimalXml);
  assert.equal(decoded.build_xml, minimalXml);
  assert.equal(decoded.raw_input_hash, sha256(minimalXml));
  assert.equal(decoded.xml_hash, decoded.raw_input_hash);
});

test("decodes URL-safe PoB2 inline share codes with whitespace", () => {
  const shareCode = encodeShareCode(minimalXml);
  const formatted = shareCode.slice(0, 40) + "\n  " + shareCode.slice(40) + "\r\n";
  const decoded = decodePob2Input(formatted);
  assert.equal(decoded.input_format, "pob2_share_code");
  assert.equal(decoded.raw_input, formatted);
  assert.equal(decoded.raw_input_hash, sha256(formatted));
  assert.equal(decoded.build_xml, minimalXml);
  assert.equal(decoded.xml_hash, sha256(minimalXml));
});

test("rejects invalid or empty PoB2 inputs with clear errors", () => {
  assert.throws(() => decodePob2Input(""), /empty/i);
  assert.throws(() => decodePob2Input("<OtherRoot/>"), /PathOfBuilding2/);
  assert.throws(() => decodePob2Input("not!valid!share!code"), /neither valid PoB2 XML/i);
  assert.throws(() => decodePob2Input("AAAA"), /Failed to decode PoB2 share code/i);
});

test("normalizes full equipment, jewels, skill groups, allocations, and requirement diagnostics", () => {
  const officialTree = normalizeOfficialTree({
    tree: "1_0", min_x: -10, min_y: -10, max_x: 10, max_y: 10,
    classes: [{ name: "Duelist", ascendancies: [{ id: "Duelist2", name: "Knight" }] }],
    nodes: {
      "10": { id: "duelist_start", name: "DUELIST", skill: 10, x: 0, y: 0, out: ["11"] },
      "11": { id: "armour_evasion", name: "Armour and Evasion", skill: 11, x: 5, y: 0, out: ["10"] },
    },
  });

  const model = buildModelFromPob2Load({
    buildXml: minimalXml,
    rawInput: "SHARE_CODE_RAW",
    inputFormat: "pob2_share_code",
    rawInputHash: sha256("SHARE_CODE_RAW"),
    officialTree,
    loadResponse: {
      status: "ok",
      engine: { version: "0.26.0", revision: "test" },
      calculation_context: { scenario: "mapping", generated_at: "2026-12-29T00:00:00Z" },
      result: {
        metrics: {
          class_name: "Duelist", ascendancy: "Knight", level: 90, main_skill: "Eviscerate",
          strength: 120, dexterity: 90, intelligence: 80,
          required_strength: 100, required_dexterity: 110, required_intelligence: 50,
          life: 3000, energy_shield: 200, ward: 50, spirit: 200, spirit_reserved: 220, spirit_unreserved: -20,
          fire_resistance: 60, cold_resistance: 75, lightning_resistance: 75, chaos_resistance: 10,
        },
        snapshot: {
          tree_version: "1_0",
          weapon_set: 1,
          active_item_set: { id: 1, title: "Default", weapon_set: 1 },
          items: { "Weapon 1": "Rarity: RARE\nEdge\nSword" },
          item_details: {
            "Weapon 1": { id: 1, slot: "Weapon 1", title: "Edge", base_name: "Sword", rarity: "RARE", type: "Sword", active: true, raw: "Rarity: RARE\nEdge\nSword" },
            "Charm 4": { id: 2, slot: "Charm 4", title: "Dousing Charm", base_name: "Dousing Charm", rarity: "UNIQUE", type: "Charm", active: true, raw: "Rarity: UNIQUE\nDousing Charm\nDousing Charm" },
          },
          jewels: [{ node_id: "6230", item_id: 9, title: "Test Jewel", base_name: "Diamond", rarity: "UNIQUE", type: "Jewel", raw: "Rarity: UNIQUE\nTest Jewel\nDiamond" }],
          skill_groups: [{
            index: 1, enabled: true, is_main: true, set1: true, set2: false, main_active_skill: 1,
            gems: [
              { name: "Eviscerate", level: 20, quality: 20, enabled: true, is_support: false, spirit_reservation: 0 },
              { name: "Feeding Frenzy II", level: 1, quality: 0, enabled: true, is_support: true, spirit_reservation: null },
            ],
          }],
          nodes: [
            { id: 10, official_id: "duelist_start", allocated: true, allocation_mode: 0 },
            { id: 11, official_id: "armour_evasion", allocated: true, allocation_mode: 1 },
          ],
        },
      },
    },
  });

  assert.deepEqual(validateBuildModel(model), []);
  assert.equal(model.identity.input_format, "pob2_share_code");
  assert.equal(model.source.raw_input_preserved, true);
  assert.equal(model.character.resources.ward, 50);
  assert.equal(model.character.resources.spirit, 200);
  assert.equal(model.equipment_sets[0].slots["Charm 4"].display_name, "Dousing Charm");
  assert.equal(model.passive_tree.jewels[0].node_id, "6230");
  assert.deepEqual(model.passive_tree.allocations.shared, ["10"]);
  assert.deepEqual(model.passive_tree.allocations.weapon_set_1, ["11"]);
  assert.equal(model.skill_sets[0].active_skill.name, "Eviscerate");
  assert.equal(model.skill_sets[0].supports[0].name, "Feeding Frenzy II");
  assert.deepEqual(model.skill_sets[0].weapon_sets, [1]);
  assert.ok(model.issues.some((x) => x.code === "attribute_insufficient" && x.details.attribute === "dexterity"));
  assert.ok(model.issues.some((x) => x.code === "spirit_insufficient"));
  assert.ok(model.issues.some((x) => x.code === "fire_resistance_uncapped"));
});

test("end-to-end share-code import through PoB2 headless", { skip: !existsSync(resolve(engineRoot, "lua51.dll")) }, () => {
  const shareCode = encodeShareCode(minimalXml);
  const { decoded, buildModel, diagnostics } = importPob2Build({
    input: shareCode,
    engineRoot,
    scenario: "mapping",
    preserveConfig: false,
    evaluateSkills: true,
    scenarios: ["mapping"],
  });
  assert.equal(decoded.input_format, "pob2_share_code");
  assert.deepEqual(diagnostics, []);
  assert.equal(buildModel.character.class_name, "Duelist");
  assert.equal(buildModel.character.ascendancy, "Knight");
  assert.equal(buildModel.character.level, 70);
  assert.ok(buildModel.skill_sets.length >= 1);
  assert.ok(Object.keys(buildModel.equipment_sets[0].slots).includes("Amulet"));
  const calc = buildModel.skill_calculations.find((s) => s.scenario === "mapping" && Number(s.damage) > 0);
  assert.ok(calc, "Expected evaluated skill with positive DPS");
  assert.ok(Number(calc.average_damage) > 0, "Expected average_damage in skill calculation");
  assert.ok(Number(calc.speed) > 0, "Expected speed in skill calculation");
  assert.ok(Number(calc.hit_chance) > 0, "Expected hit_chance in skill calculation");
  assert.ok(Number(calc.pre_mitigation_dps) > 0, "Expected pre_mitigation_dps reference");
  assert.ok(calc.damage_types && Object.keys(calc.damage_types).length > 0, "Expected damage_types breakdown");
});
