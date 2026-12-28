import test from "node:test";
import assert from "node:assert/strict";
import { mergeAllocations, normalizeOfficialTree } from "../src/passive-tree/tree-normalizer.mjs";

const official = {
  tree: "1_0", min_x: -10, min_y: -10, max_x: 10, max_y: 10,
  classes: [{ name: "Duelist", ascendancies: [{ id: "Duelist2", name: "Knight" }] }],
  nodes: {
    "10": { id: "duelist_start", name: "DUELIST", skill: 10, x: 0, y: 0, out: ["11"] },
    "11": { id: "armour_and_evasion2", name: "Armour and Evasion", skill: 11, x: 5, y: 0, out: ["10"], stats: ["+10 to Armour"] },
    "12": { id: "AscendancyDuelist2Start", name: "Knight", skill: 12, x: 9, y: 0, out: [], ascendancyId: "Duelist2" },
  },
};

test("normalizes official node identity and metadata", () => {
  const tree = normalizeOfficialTree(official, { revision: "test-revision" });
  assert.match(tree.hash, /^sha256:/);
  assert.equal(tree.by_official_id.armour_and_evasion2, "11");
  assert.equal(tree.nodes.find((node) => node.pob_id === "12").type, "ascendancy");
  assert.equal(tree.nodes.find((node) => node.pob_id === "11").icon, null);
});

test("merges shared, weapon-set and unmatched PoB allocations", () => {
  const tree = normalizeOfficialTree(official);
  const merged = mergeAllocations(tree, {
    tree_version: "1_0",
    nodes: [
      { id: 11, official_id: "armour_and_evasion2", allocated: true, allocation_mode: 0 },
      { id: 12, official_id: "AscendancyDuelist2Start", allocated: true, allocation_mode: 1 },
      { id: 999, allocated: true, allocation_mode: 2 },
    ],
  });
  assert.equal(merged.nodes.find((node) => node.pob_id === "11").allocation_mode, "shared");
  assert.equal(merged.nodes.find((node) => node.pob_id === "12").allocation_mode, "weapon_set_1");
  assert.equal(merged.nodes.find((node) => node.pob_id === "10").source_status, "official_only");
  assert.equal(merged.diagnostics[0].code, "pob_node_not_in_official_tree");
});

test("skips root node and resolves classStartIndex, mastery, and hideConnection metadata", () => {
  const tree = normalizeOfficialTree({
    tree: "1_0", min_x: -100, min_y: -100, max_x: 100, max_y: 100,
    classes: [
      { name: "Marauder", ascendancies: [] },
      { name: "Duelist", ascendancies: [{ id: "Duelist2", name: "Knight" }] },
    ],
    groups: { "1": { x: 0, y: 0, orbits: [1], nodes: ["10"] } },
    nodes: {
      root: { group: 0, orbit: 0, orbitIndex: 0, out: ["10"] },
      "10": { name: "DUELIST", skill: 10, x: 0, y: 50, classStartIndex: [1], out: ["11", "root"] },
      "11": { id: "m1", name: "Life Mastery", skill: 11, x: 10, y: 10, isMastery: true, hideConnection: true, out: [] },
      "12": { id: "AscStart", name: "Knight", skill: 12, x: 20, y: 90, ascendancyId: "Duelist2", isAscendancyStart: true, out: [] },
      "13": {
        id: "AscNot", name: "Oath", skill: 13, x: 30, y: 90, ascendancyId: "Duelist2", isNotable: true,
        isBlighted: true, isMultipleChoiceOption: true, recipe: ["LiquidParanoia"],
        flavourText: ["Hold the line."],
        grantedSkill: { baseType: "Banner", secDescrText: "Plant a banner." },
        unlockConstraint: { ascendancy: "Druid1" },
        out: [],
      },
    },
  });
  assert.equal(tree.nodes.some((node) => node.pob_id === "root"), false);
  const start = tree.nodes.find((node) => node.pob_id === "10");
  assert.equal(start.type, "class_start");
  assert.deepEqual(start.classes_start, ["Duelist"]);
  assert.deepEqual(start.links, ["11"]);
  const mastery = tree.nodes.find((node) => node.pob_id === "11");
  assert.equal(mastery.type, "mastery");
  assert.equal(mastery.hide_connection, true);
  assert.equal(tree.nodes.find((node) => node.pob_id === "12").type, "ascendancy_start");
  const ascNotable = tree.nodes.find((node) => node.pob_id === "13");
  assert.equal(ascNotable.type, "ascendancy");
  assert.equal(ascNotable.is_notable, true);
  assert.equal(ascNotable.is_blighted, true);
  assert.equal(ascNotable.is_multiple_choice_option, true);
  assert.deepEqual(ascNotable.recipe, ["LiquidParanoia"]);
  assert.deepEqual(ascNotable.flavour_text, ["Hold the line."]);
  assert.deepEqual(ascNotable.granted_skill, { name: "Banner", description: "Plant a banner." });
  assert.deepEqual(ascNotable.unlock_constraint, { ascendancy: "Druid1" });
  assert.deepEqual(Object.keys(tree.groups), ["1"]);
});
