import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compareBuildCandidates, summarizeScenarioComparison } from "../src/pob2/compare-build.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixtureXml = readFileSync(resolve(root, "tests/fixtures/minimal-build.xml"), "utf8");

test("summarizeScenarioComparison classifies upgrade, tradeoff, blocked, and preserves unknown metrics", () => {
  const upgrade = summarizeScenarioComparison({
    base_metrics: { total_ehp: 10000, life: 2000 },
    variant_metrics: { total_ehp: 12500, life: 2200 },
    deltas: { total_ehp: 2500, life: 200 },
    constraint_checks: [],
    restored: true,
  });
  assert.equal(upgrade.verdict, "upgrade");
  assert.equal(upgrade.deltas.total_ehp, 2500);
  assert.equal(upgrade.deltas.damage, null);

  const tradeoff = summarizeScenarioComparison({
    base_metrics: { total_ehp: 10000, fire_resistance: 50, chaos_resistance: 20 },
    variant_metrics: { total_ehp: 14000, fire_resistance: 75, chaos_resistance: 0 },
    deltas: { total_ehp: 4000, fire_resistance: 25, chaos_resistance: -20 },
    constraint_checks: [],
    restored: true,
  });
  assert.equal(tradeoff.verdict, "tradeoff");
  assert.ok(tradeoff.gains.some((g) => g.metric === "fire_resistance" && g.delta === 25));
  assert.ok(tradeoff.losses.some((l) => l.metric === "chaos_resistance" && l.delta === -20));

  const blocked = summarizeScenarioComparison({
    base_metrics: { total_ehp: 10000 },
    variant_metrics: { total_ehp: 11000 },
    deltas: { total_ehp: 1000 },
    constraint_checks: [{ code: "attribute_insufficient", severity: "error", attribute: "dexterity", current: 40, required: 55 }],
    restored: true,
  });
  assert.equal(blocked.verdict, "blocked");
});

test("compareBuildCandidates evaluates single-item and passive-tree variants across both scenarios and restores base build", () => {
  const res = compareBuildCandidates({
    input: fixtureXml,
    scenarios: ["mapping", "pinnacle"],
    weaponSet: 1,
    preserveConfig: false,
    itemCandidates: [
      {
        id: "cand:amulet-upgrade",
        label: "Aegis Heart (Upgrade)",
        slot: "Amulet",
        item_text: [
          "Rarity: Rare",
          "Aegis Heart",
          "Jade Amulet",
          "Item Level: 75",
          "Implicits: 1",
          "+15 to Dexterity",
          "+95 to maximum Life",
          "+38% to Fire Resistance",
          "+35% to Lightning Resistance",
        ].join("\n"),
      },
      {
        id: "cand:amulet-dex-conflict",
        label: "Amber Conflict",
        slot: "Amulet",
        item_text: [
          "Rarity: Rare",
          "Amber Conflict",
          "Amber Amulet",
          "Item Level: 75",
          "Implicits: 1",
          "+15 to Strength",
          "+80 to maximum Life",
        ].join("\n"),
      },
    ],
    treeVariants: [
      {
        id: "tree:add-armour-and-as",
        label: "Add Armour & Attack Speed",
        add_nodes: ["97", "11311"],
        remove_nodes: [],
      },
    ],
  });

  assert.equal(res.restored_verified, true);
  assert.equal(res.items.length, 2);
  assert.equal(res.trees.length, 1);

  const [upgradeItem, conflictItem] = res.items;
  assert.equal(upgradeItem.slot, "Amulet");
  assert.equal(upgradeItem.verdict, "upgrade");
  assert.ok(upgradeItem.scenarios.mapping.deltas.life > 0);
  assert.ok(upgradeItem.scenarios.pinnacle.deltas.total_ehp > 0);
  assert.equal(upgradeItem.scenarios.mapping.restored, true);

  assert.equal(conflictItem.verdict, "blocked");
  assert.ok(conflictItem.scenarios.mapping.constraint_checks.some((c) => c.code === "attribute_insufficient" && c.attribute === "dexterity"));

  const [treeVar] = res.trees;
  assert.deepEqual(treeVar.added_nodes, ["97", "11311"]);
  assert.deepEqual(treeVar.removed_nodes, []);
  assert.equal(treeVar.net_points, 2);
  assert.ok(treeVar.scenarios.mapping.deltas.damage > 0);
  assert.ok(treeVar.scenarios.mapping.deltas.armour > 0);
  assert.equal(treeVar.scenarios.pinnacle.restored, true);
});
