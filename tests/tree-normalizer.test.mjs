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
