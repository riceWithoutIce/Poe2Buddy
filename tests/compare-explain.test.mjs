import test from "node:test";
import assert from "node:assert/strict";
import { parsePobItem } from "../src/build-model/parse-item.mjs";
import {
  diffItemMods,
  analyzeTreeDiffLinkages,
  detectComparisonCaveats,
  isDefensiveUtilitySkill,
} from "../src/build-model/compare-explain.mjs";

test("diffItemMods classifies lost, gained, changed, and kept modifiers accurately", () => {
  const baseBoots = parsePobItem([
    "Rarity: RARE",
    "Plague League",
    "Apostle Leggings",
    "Implicits: 1",
    "{enchant}{rune}+24 to Strength",
    "35% increased Movement Speed",
    "+123 to maximum Life",
    "+21% to Chaos Resistance",
    "+40% of Armour also applies to Elemental Damage",
  ].join("\n"), { slot: "Boots" });

  const candBoots = parsePobItem([
    "Rarity: RARE",
    "Vortex Striders",
    "Apostle Leggings",
    "Implicits: 1",
    "{enchant}{rune}+24 to Strength",
    "35% increased Movement Speed",
    "+130 to maximum Life",
    "+38% to Fire Resistance",
    "+36% to Lightning Resistance",
  ].join("\n"), { slot: "Boots" });

  const diff = diffItemMods(baseBoots, candBoots);
  assert.equal(diff.kept.length, 2);
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].delta, 7);
  assert.equal(diff.lost.length, 2);
  assert.ok(diff.lost.some((m) => /Chaos Resistance/i.test(m.text)));
  assert.ok(diff.lost.some((m) => /Armour also applies to Elemental/i.test(m.text)));
  assert.equal(diff.gained.length, 2);
  assert.ok(diff.gained.some((m) => /Fire Resistance/i.test(m.text)));
  assert.ok(diff.gained.some((m) => /Lightning Resistance/i.test(m.text)));
});

test("detectComparisonCaveats flags defensive main skill, Kalandra mirror, scenario divergence, and unmodeled mods", () => {
  assert.equal(isDefensiveUtilitySkill("Raise Shield"), true);
  assert.equal(isDefensiveUtilitySkill("Falling Thunder"), false);

  const caveats = detectComparisonCaveats({
    slot: "Ring 2",
    equipmentSlots: {
      "Ring 1": { title: "Kalandra's Touch", raw: "Rarity: UNIQUE\nKalandra's Touch\nRing" },
      "Weapon 1": { title: "Torment Ram", raw: "Allies in your Presence deal 98% increased Damage" },
    },
    mainSkill: "Raise Shield",
    scenarios: {
      mapping: { deltas: { total_ehp: -2587 } },
      pinnacle: { deltas: { total_ehp: 2893 } },
    },
    modDiff: {
      lost: [{ text: "+40% of Armour also applies to Elemental Damage" }],
      gained: [],
    },
  });

  const codes = caveats.map((c) => c.code);
  assert.ok(codes.includes("caveat_main_skill_defensive"));
  assert.ok(codes.includes("caveat_kalandra_mirror"));
  assert.ok(codes.includes("caveat_scenario_divergence"));
  assert.ok(codes.includes("caveat_unmodeled_mod"));
  assert.ok(codes.includes("caveat_companion_aura_dps"));
});

test("analyzeTreeDiffLinkages computes Time-Lost jewel radius scaled losses, socketed jewel removal, and anoint conflicts", () => {
  const passiveNodes = [
    { pob_id: "20785", name: "Jewel Socket", type: "jewel_socket", x: 0, y: 0, stats: [] },
    { pob_id: "1861", name: "Knight of Tarcus", type: "notable", x: 300, y: 0, stats: ["+20% of Armour also applies to Elemental Damage"] },
    { pob_id: "9863", name: "Knight of Izaro", type: "notable", x: 400, y: 200, stats: ["Banner Skills have 15% increased Aura Magnitudes"] },
    { pob_id: "24736", name: "Knight of Chitus", type: "notable", x: 500, y: -150, stats: ["15% increased Block chance"] },
    { pob_id: "658", name: "Small Armour", type: "normal", x: 250, y: 100, stats: ["+6% of Armour also applies to Elemental Damage"] },
    { pob_id: "55180", name: "Relentless Fallen", type: "notable", x: 4000, y: 0, stats: ["Minions have 20% increased Movement Speed"] },
  ];
  const jewels = [
    {
      node_id: "20785",
      title: "Bramble Splinter",
      base_name: "Time-Lost Sapphire",
      raw: [
        "Rarity: RARE",
        "Bramble Splinter",
        "Time-Lost Sapphire",
        "Radius: Large",
        "Implicits: 0",
        "{fractured}Notable Passive Skills in Radius also grant Minions have 11% increased Critical Damage Bonus",
        "Notable Passive Skills in Radius also grant 10% increased Presence Area of Effect",
        "{desecrated}Notable Passive Skills in Radius also grant Minions have 9% increased Critical Hit Chance",
        "{crafted}25% reduced Effect of Small Passive Skills in Radius",
      ].join("\n"),
    },
  ];
  const equipmentSlots = {
    Amulet: { raw: "Rarity: UNIQUE\nAstramentis\nImplicits: 1\n{enchant}Allocates Relentless Fallen" },
  };

  const linkages = analyzeTreeDiffLinkages({
    addedNodes: ["55180"],
    removedNodes: ["1861", "9863", "24736", "658"],
    passiveNodes,
    jewels,
    equipmentSlots,
  });

  assert.equal(linkages.jewel_impacts.length, 1);
  const ji = linkages.jewel_impacts[0];
  assert.equal(ji.jewel_title, "Bramble Splinter");
  assert.equal(ji.removed_notables.length, 3);
  assert.equal(ji.removed_small_count, 1);
  assert.equal(ji.net_notables, -3);
  assert.ok(ji.scaled_bonuses.some((b) => b.total_effect.includes("-33%") && /Critical Damage Bonus/i.test(b.total_effect)));
  assert.ok(ji.scaled_bonuses.some((b) => b.total_effect.includes("-27%") && /Critical Hit Chance/i.test(b.total_effect)));
  assert.ok(ji.scaled_bonuses.some((b) => b.total_effect.includes("-30%") && /Presence Area/i.test(b.total_effect)));
  assert.equal(linkages.redundant_anoints.length, 1);
  assert.equal(linkages.redundant_anoints[0].notable, "Relentless Fallen");

  const caveats = detectComparisonCaveats({ treeLinkages: linkages, mainSkill: "Raise Shield" });
  assert.ok(caveats.some((c) => c.code === "caveat_jewel_radius_impact"));
  assert.ok(caveats.some((c) => c.code === "caveat_anoint_redundant"));
  assert.ok(caveats.some((c) => c.code === "caveat_lost_unmodeled_offense"));

  // Socketed jewel removal check
  const lostSocket = analyzeTreeDiffLinkages({
    addedNodes: [],
    removedNodes: ["20785"],
    passiveNodes,
    jewels,
    equipmentSlots,
  });
  assert.equal(lostSocket.removed_socketed_jewels.length, 1);
  const lostCaveats = detectComparisonCaveats({ treeLinkages: lostSocket });
  assert.ok(lostCaveats.some((c) => c.code === "caveat_jewel_socket_lost" && c.severity === "error"));
});
