import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  detectCoreProfiles,
  auditArchetypePools,
  evaluateNodeRelevance,
  computeScalingAnalysis,
} from "../src/build-model/scaling-audit.mjs";
import { importPob2Build } from "../src/pob2/import-build.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const fixtureXml = readFileSync(resolve(root, "tests/fixtures/minimal-build.xml"), "utf8");

test("detectCoreProfiles promotes Summon Squire when PoB2 main skill is defensive", () => {
  const model = {
    calculations: [{ scenario: "mapping", weapon_set: 1, metrics: { main_skill: "Raise Shield", damage: 3558 } }],
    skill_calculations: [
      { group_index: 1, skill_name: "Summon Squire", scenario: "mapping", weapon_set: 1, damage: 0 },
      { group_index: 4, skill_name: "Raise Shield", scenario: "mapping", weapon_set: 1, damage: 3558 },
      { group_index: 8, skill_name: "Falling Thunder", scenario: "mapping", weapon_set: 2, damage: 1139 },
    ],
    skill_sets: [
      { id: "s1", index: 1, enabled: true, weapon_sets: [1], active_skill: { name: "Summon Squire" }, supports: [{ name: "Feeding Frenzy II" }] },
      { id: "s4", index: 4, enabled: true, is_main: true, weapon_sets: [1], active_skill: { name: "Raise Shield" }, supports: [] },
      { id: "s8", index: 8, enabled: true, weapon_sets: [2], active_skill: { name: "Falling Thunder" }, supports: [] },
    ],
  };
  const res = detectCoreProfiles({ buildModel: model });
  assert.equal(res.profiles.length, 3);
  assert.equal(res.profiles[0].skill_name, "Summon Squire");
  assert.equal(res.default_profile_id, res.profiles[0].id);
});

test("auditArchetypePools doubles Kalandra mirrored ring and scales Time-Lost jewel bonuses by allocated notables", () => {
  const model = {
    equipment_sets: [{
      slots: {
        "Ring 1": { display_name: "Kalandra's Touch", raw_text: "Rarity: UNIQUE\nKalandra's Touch\nRing" },
        "Ring 2": { display_name: "Cataclysm Spiral", raw_text: "Rarity: RARE\nCataclysm Spiral\nBreach Ring\nImplicits: 0\nMinions deal 27% increased Damage\nMinions have 34% increased Critical Hit Chance" },
        "Weapon 1": { display_name: "Torment Ram", raw_text: "Rarity: RARE\nTorment Ram\nChronal Sceptre\nImplicits: 0\nAllies in your Presence deal 98% increased Damage\nAllies in your Presence deal 1 to 40 added Attack Lightning Damage" },
      },
    }],
    skill_sets: [],
    passive_tree: {
      nodes: [
        { pob_id: "20785", name: "Jewel Socket", type: "jewel_socket", allocated: true, x: 0, y: 0, stats: [] },
        { pob_id: "1", name: "Notable A", type: "notable", allocated: true, x: 200, y: 0, stats: ["Companions deal 15% increased Damage"] },
        { pob_id: "2", name: "Notable B", type: "notable", allocated: true, x: 400, y: 0, stats: [] },
        { pob_id: "3", name: "Unallocated C", type: "notable", allocated: false, x: 300, y: 0, stats: [] },
      ],
      jewels: [
        {
          node_id: "20785",
          title: "Bramble Splinter",
          raw: "Rarity: RARE\nBramble Splinter\nTime-Lost Sapphire\nRadius: Large\nImplicits: 0\nNotable Passive Skills in Radius also grant Minions have 11% increased Critical Damage Bonus",
        },
      ],
    },
  };

  const pools = auditArchetypePools({ buildModel: model });
  const incDmg = pools.find((p) => p.key === "minion_companion_inc_dmg");
  const critChance = pools.find((p) => p.key === "minion_crit_chance");
  const critBonus = pools.find((p) => p.key === "minion_crit_bonus");
  const flat = pools.find((p) => p.key === "allies_flat_dmg");

  // 27 * 2 (Kalandra's Touch) + 98 (Torment Ram) + 15 (Notable A) = 167%
  assert.equal(incDmg.total, 167);
  // 34 * 2 (Kalandra's Touch) = 68%
  assert.equal(critChance.total, 68);
  // 11 * 2 (2 allocated notables in Large radius; ignores unallocated Notable C!) = 22%
  assert.equal(critBonus.total, 22);
  assert.equal(flat.sources.length, 1);
});

test("evaluateNodeRelevance distinguishes minion/companion core, Iron Reflexes indirect, defence, and ineffective player attack", () => {
  const squireProfile = { archetype: "minion_companion" };
  const attackProfile = { archetype: "attack_melee" };
  const flags = { has_iron_reflexes: true };

  assert.equal(evaluateNodeRelevance({ stats: ["Minions deal 15% increased Damage"] }, squireProfile, flags).tier, "core");
  assert.equal(evaluateNodeRelevance({ stats: ["15% increased Evasion Rating"] }, squireProfile, flags).tier, "indirect");
  assert.equal(evaluateNodeRelevance({ stats: ["+12% to Fire Resistance"] }, squireProfile, flags).tier, "defence");
  assert.equal(evaluateNodeRelevance({ stats: ["20% increased Melee Damage"] }, squireProfile, flags).tier, "ineffective");
  assert.equal(evaluateNodeRelevance({ stats: ["20% increased Melee Damage"] }, attackProfile, flags).tier, "core");
});

test("computeScalingAnalysis executes real PoB2 stat_weights probes cleanly on minimal fixture", () => {
  const imp = importPob2Build({ input: fixtureXml, scenario: "mapping", preserveConfig: false, evaluateSkills: true });
  const analysis = computeScalingAnalysis({
    input: fixtureXml,
    buildModel: imp.buildModel,
    scenarios: ["mapping", "pinnacle"],
    weaponSets: [1],
    preserveConfig: false,
  });

  const mapDef = analysis.defence_weights["mapping:ws1"];
  assert.ok(mapDef && mapDef.weights.length >= 5);
  assert.ok(mapDef.weights.some((w) => w.key === "life_100" && w.delta_ehp > 0));
  assert.ok(mapDef.weights.some((w) => w.key === "fire_res_10" && w.delta_ehp > 0));

  const firstOffKey = Object.keys(analysis.offense_weights)[0];
  assert.ok(firstOffKey, "expected PoB2 offense sensitivity weights for Eviscerate");
  assert.ok(analysis.offense_weights[firstOffKey].weights.some((w) => w.key === "inc_dmg_20" && w.delta_damage > 0));
});
