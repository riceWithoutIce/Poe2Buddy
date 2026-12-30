import test from "node:test";
import assert from "node:assert/strict";
import { buildCompanionsModel, normalizeCompanionSlotName } from "../src/build-model/companion-model.mjs";
import { parsePobItem } from "../src/build-model/parse-item.mjs";

const SYNTH_WEAPON = `Rarity: RARE
Iron Test Staff
Sinister Quarterstaff
Quality: +20%
Physical Damage: 200-400
Cold Damage: 50-100
Critical Hit Chance: 15.0%
Attacks per Second: 1.50
Item Level: 80
Requires: Level 67, 100 Dex, 40 Int
Sockets: S S
Rune: Perfect Iron Rune
Implicits: 0
{rune}20% increased Physical Damage
+25 to Strength
`;

const SYNTH_GLOVES = `Rarity: UNIQUE
Test Tether
Tethering Bands
Armour: 400
Energy Shield: 100
Item Level: 80
Requires: Level 65, 55 Str, 55 Int
Grants Skill: Level 18 Untether
Implicits: 0
+100 to maximum Life
+20 to Intelligence
Corrupted
`;

const SYNTH_SHIELD = `Rarity: RARE
Test Buckler
Tower Shield
Block Chance: 32%
Armour: 300
Requires: Level 60, 260 Str
Implicits: 0
+20% to Fire Resistance
`;

function makeSquireBuildModel({ level = 99, str = 500, dex = 120, sturdyAlly = false } = {}) {
  return {
    character: {
      class_name: "Duelist",
      ascendancy: "Knight",
      level,
      attributes: { strength: str, dexterity: dex, intelligence: 100 },
    },
    equipment_sets: [{ id: "equipment-set:1", title: "Default", active: true, slots: {} }],
    skill_sets: [
      {
        id: "skill-set:1",
        index: 1,
        enabled: true,
        is_main: false,
        active_skills: [
          {
            id: "SquireCompanionPlayer",
            name: "Summon Squire",
            level: 20,
            quality: 0,
            enabled: true,
            is_support: false,
            is_minion: true,
            is_companion: true,
          },
          {
            id: "WhirlingAssaultPlayer",
            name: "Whirling Assault",
            level: 20,
            quality: 0,
            enabled: true,
            is_support: false,
            req_str_weight: 0,
            req_dex_weight: 50,
            req_int_weight: 50,
          },
        ],
        supports: [
          {
            id: "SupportAncestralCall",
            name: "Ancestral Call II",
            level: 1,
            quality: 0,
            enabled: true,
            is_support: true,
            req_str_weight: 100,
            req_dex_weight: 0,
            req_int_weight: 0,
          },
        ],
      },
    ],
    passive_tree: {
      nodes: sturdyAlly
        ? [{ node_id: "1", name: "Sturdy Ally", allocated: true }]
        : [],
    },
    calculations: [],
    skill_calculations: [],
  };
}

test("parsePobItem extracts Requires line and elemental damage properties", () => {
  const parsed = parsePobItem(SYNTH_WEAPON, { slot: "Weapon 1" });
  assert.equal(parsed.requirements.level, 67);
  assert.equal(parsed.requirements.dex, 100);
  assert.equal(parsed.requirements.int, 40);
  assert.equal(parsed.requirements.str, null);
  assert.ok(parsed.properties.some((p) => p.label === "Cold Damage" && p.value === "50-100"));
});

test("buildCompanionsModel derives Summon Squire attributes, gem bonuses, inheritance, and missing gear diagnostics", () => {
  const model = makeSquireBuildModel({ level: 99, str: 400, sturdyAlly: true });
  const { companions, diagnostics } = buildCompanionsModel({ buildModel: model });

  assert.equal(companions.length, 1);
  const squire = companions[0];
  assert.equal(squire.kind, "squire");
  assert.equal(squire.level, 98);
  assert.equal(squire.equipment_source, "missing");
  assert.equal(squire.offence.engine_dps, null);
  // Base 20*6=120; Ancestral Call II (pure Str) => +50 Str; Whirling Assault (Dex+Int) => +25 Dex, +25 Int; Sturdy Ally => +400 Str
  assert.equal(squire.attributes.strength, 120 + 50 + 400);
  assert.equal(squire.attributes.dexterity, 120 + 25);
  assert.equal(squire.attributes.intelligence, 120 + 25);
  assert.ok(diagnostics.some((d) => d.code === "squire_equipment_missing"));
  assert.ok(diagnostics.some((d) => d.code === "squire_pob2_unmodeled"));
});

test("buildCompanionsModel evaluates Squire equipment supplement, 2H lock, weapon DPS, granted-skill ignore, shield risk, and req deficits", () => {
  const model = makeSquireBuildModel({ level: 90, sturdyAlly: false });
  const { companions, diagnostics } = buildCompanionsModel({
    buildModel: model,
    companionItems: {
      Weapon: SYNTH_WEAPON,
      Gloves: SYNTH_GLOVES,
      "Ring 1": "Rarity: RARE\nBad Ring\nRuby Ring\nImplicits: 0\n+20 to Strength",
    },
  });

  const squire = companions[0];
  assert.equal(squire.equipment_source, "supplement");
  assert.equal(squire.equipped_count, 2);
  assert.equal(squire.offhand_disabled_by_2h, true);
  // Weapon DPS: phys avg 300 * 1.5 = 450, ele avg 75 * 1.5 = 112.5 => 562.5
  assert.equal(squire.offence.weapon.phys_dps, 450);
  assert.equal(squire.offence.weapon.ele_dps, 112.5);
  assert.equal(squire.offence.weapon.total_weapon_dps, 562.5);
  assert.deepEqual(squire.offence.weapon.damage_ranges.physical, [200, 400]);
  assert.deepEqual(squire.offence.weapon.damage_ranges.cold, [50, 100]);
  assert.equal(squire.defences.armour_gear, 400);
  assert.equal(squire.defences.energy_shield_gear, 100);
  assert.equal(squire.defences.flat_life_gear, 100);
  assert.ok(diagnostics.some((d) => d.code === "companion_slot_disallowed" && d.details.slot === "Ring 1"));
  assert.ok(diagnostics.some((d) => d.code === "squire_item_granted_skill_ignored" && /Untether/.test(d.details.skill)));

  // Now equip off-hand shield with high Str requirement (260 > 120+50=170)
  const shieldRes = buildCompanionsModel({
    buildModel: model,
    companionItems: { "Weapon 2": SYNTH_SHIELD },
  });
  assert.ok(shieldRes.diagnostics.some((d) => d.code === "squire_offhand_shield_ai_risk"));
  assert.ok(
    shieldRes.diagnostics.some(
      (d) => d.code === "squire_attribute_insufficient" && d.details.attribute === "strength" && d.details.required === 260
    )
  );
});

test("buildCompanionsModel reads Squire gear from named PoB2 multi-ItemSet and handles standard PoB2 modeled minions", () => {
  const model = makeSquireBuildModel({ level: 95 });
  model.skill_sets.push({
    id: "skill-set:2",
    index: 2,
    enabled: true,
    is_main: true,
    active_skills: [
      {
        id: "SkeletalArsonistPlayer",
        name: "Skeletal Arsonist",
        level: 20,
        quality: 20,
        enabled: true,
        is_support: false,
        is_minion: true,
        is_companion: false,
      },
    ],
    supports: [],
  });
  model.skill_calculations = [
    {
      group_index: 2,
      skill_name: "Skeletal Arsonist",
      scenario: "mapping",
      minion_metrics: {
        type: "RaisedSkeletonArsonist",
        name: "Skeletal Arsonist",
        level: 90,
        life: 14200,
        armour: 1200,
        energy_shield: 0,
        fire_resistance: 75,
        cold_resistance: 40,
        lightning_resistance: 40,
        chaos_resistance: 0,
        damage: 48500,
        speed: 1.45,
        crit_chance: 12.5,
        limit: 6,
      },
    },
  ];

  const snapshot = {
    item_sets: [
      { id: 1, title: "Default", active: true, item_details: {} },
      {
        id: 2,
        title: "Squire Gear",
        active: false,
        item_details: {
          "Weapon 1": { raw: SYNTH_WEAPON, rarity: "RARE", title: "Iron Test Staff" },
        },
      },
    ],
  };

  const { companions } = buildCompanionsModel({ buildModel: model, snapshot });
  assert.equal(companions.length, 2);
  assert.equal(companions[0].kind, "squire");
  assert.equal(companions[0].equipment_source, "pob2_item_set");
  assert.equal(companions[0].equipped_count, 1);

  assert.equal(companions[1].kind, "minion");
  assert.equal(companions[1].engine_status, "pob2_calculated");
  assert.equal(companions[1].metrics.damage, 48500);
  assert.equal(companions[1].limit, 6);
  assert.equal(normalizeCompanionSlotName("BodyArmour"), "Body Armour");
});
