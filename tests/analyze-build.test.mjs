import test from "node:test";
import assert from "node:assert/strict";
import { analyzeBuild } from "../src/build-model/analyze-build.mjs";

test("analyzeBuild extracts anoints, item-granted skills, jewel radii, keystone transforms, and WS II drop diagnostics", () => {
  const model = {
    equipment_sets: [{
      slots: {
        Amulet: {
          rarity: "UNIQUE",
          display_name: "Astramentis",
          base_type: "Stellar Amulet",
          raw_text: [
            "Rarity: UNIQUE",
            "Astramentis",
            "Stellar Amulet",
            "Implicits: 2",
            "{enchant}Allocates Relentless Fallen",
            "+5 to all Attributes",
            "+92 to all Attributes",
          ].join("\n"),
        },
        "Weapon 2": {
          rarity: "UNIQUE",
          display_name: "Svalinn",
          base_type: "Crucible Tower Shield",
          raw_text: [
            "Rarity: UNIQUE",
            "Svalinn",
            "Crucible Tower Shield",
            "Grants Skill: Raise Shield",
            "Grants Skill: Level 18 Cast on Block",
            "Implicits: 0",
            "+82 to maximum Runic Ward",
          ].join("\n"),
        },
      },
    }],
    skill_sets: [{
      id: "skill-set:1",
      enabled: true,
      weapon_set: 1,
      weapon_sets: [1],
      active_skills: [{ name: "Summon Squire", spirit_reservation: 60 }],
      supports: [],
    }],
    passive_tree: {
      nodes: [
        { node_id: "5889", name: "Relentless Fallen", allocated: false },
        { node_id: "1001", name: "Iron Reflexes", allocated: true },
        { node_id: "2002", name: "Resolute Technique", allocated: false },
      ],
      jewels: [{
        node_id: "5555",
        display_name: "From Nothing",
        base_type: "Diamond",
        rarity: "UNIQUE",
        raw_text: "Rarity: UNIQUE\nFrom Nothing\nDiamond\nRadius: Small\nPassives in Radius of Resolute Technique can be Allocated without being connected to your tree",
      }],
    },
    calculations: [
      {
        id: "calc:mapping:ws1",
        scenario: "mapping",
        weapon_set: 1,
        metrics: { total_ehp: 55863, block: 50, fire_resistance: 37, spirit: 329, spirit_unreserved: 100 },
      },
      {
        id: "calc:mapping:ws2",
        scenario: "mapping",
        weapon_set: 2,
        metrics: { total_ehp: 20908, block: 0, fire_resistance: 37, spirit: 180, spirit_unreserved: 9 },
      },
    ],
  };

  const { dependencies, diagnostics } = analyzeBuild(model);

  const anoint = dependencies.find((d) => d.kind === "anoint");
  assert.ok(anoint);
  assert.equal(anoint.source_slot, "Amulet");
  assert.equal(anoint.target_name, "Relentless Fallen");
  assert.equal(anoint.target_node_id, "5889");
  assert.equal(anoint.already_allocated, false);

  const granted = dependencies.filter((d) => d.kind === "granted_skill");
  assert.equal(granted.length, 2);
  assert.ok(granted.some((g) => g.target_name === "Raise Shield"));
  assert.ok(granted.some((g) => g.target_name === "Cast on Block"));

  const jewel = dependencies.find((d) => d.kind === "jewel_socket");
  assert.ok(jewel);
  assert.equal(jewel.target_name, "Resolute Technique");
  assert.equal(jewel.target_node_id, "2002");

  const keystone = dependencies.find((d) => d.kind === "keystone_transform");
  assert.ok(keystone);
  assert.equal(keystone.source_name, "Iron Reflexes");

  const spiritDep = dependencies.find((d) => d.kind === "spirit_reservation");
  assert.ok(spiritDep);
  assert.equal(spiritDep.spirit_cost, 60);

  assert.ok(diagnostics.some((d) => d.code === "weapon_set_ehp_drop" && d.details.drop_pct === 63));
  assert.ok(diagnostics.some((d) => d.code === "ws2_spirit_tight" && d.details.free === 9));
  assert.ok(diagnostics.some((d) => d.code === "resistance_upgrade_slots"));
});
