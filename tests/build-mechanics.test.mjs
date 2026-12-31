import test from "node:test";
import assert from "node:assert/strict";
import { analyzeBuildMechanics } from "../src/build-model/build-mechanics.mjs";
import { loadMessageTable } from "../src/i18n/i18n.mjs";

function makeSyntheticStrSquireBuild({ includeCrownOfEyes = true } = {}) {
  const squireSlots = {
    "Weapon 1": {
      rarity: "RARE",
      display_name: "Demo Staff",
      base_type: "Bolting Quarterstaff",
      raw_text: [
        "Rarity: RARE",
        "Demo Staff",
        "Bolting Quarterstaff",
        "Physical Damage: 74-212",
        "Elemental Damage: 106-154, 1-100",
        "Attacks per Second: 1.65",
        "Rune: Idol of the Sycophant",
        "Implicits: 0",
        "{rune}-20% to all Elemental Resistances",
        "+4 to Level of all Melee Skills",
      ].join("\n"),
    },
    "Body Armour": {
      rarity: "UNIQUE",
      display_name: "Irongrasp",
      base_type: "Knight Armour",
      raw_text: [
        "Rarity: UNIQUE",
        "Irongrasp",
        "Knight Armour",
        "Implicits: 0",
        "+100 to Strength",
        "Iron Grip",
        "Iron Will",
      ].join("\n"),
    },
    Gloves: {
      rarity: "RARE",
      display_name: "Demo Cuffs",
      base_type: "Ancient Cuffs",
      raw_text: [
        "Rarity: RARE",
        "Demo Cuffs",
        "Ancient Cuffs",
        "Implicits: 0",
        "{rune}Gain 1 Rage on Melee Hit",
        "+2 to Level of all Melee Skills",
      ].join("\n"),
    },
    Boots: {
      rarity: "UNIQUE",
      display_name: "Kaom's Roots",
      base_type: "Monument Greaves",
      raw_text: [
        "Rarity: UNIQUE",
        "Kaom's Roots",
        "Monument Greaves",
        "Grants Skill: Level 16 Mountain's Wake",
        "Implicits: 0",
        "+290 to maximum Life",
        "Cannot be Knocked Back",
        "Cannot be Light Stunned",
        "Your speed is unaffected by Slows",
      ].join("\n"),
    },
  };
  if (includeCrownOfEyes) {
    squireSlots.Helmet = {
      rarity: "UNIQUE",
      display_name: "Crown of Eyes",
      base_type: "Vermeil Circlet",
      raw_text: [
        "Rarity: UNIQUE",
        "Crown of Eyes",
        "Vermeil Circlet",
        "Implicits: 0",
        "-10% to Fire Resistance",
        "Increases and Reductions to Spell damage also apply to Attacks",
      ].join("\n"),
    };
  }

  return {
    character: {
      class_name: "Duelist",
      ascendancy: "Knight",
      level: 96,
      attributes: { strength: 920, dexterity: 130, intelligence: 170 },
    },
    equipment_sets: [
      {
        active: true,
        slots: {
          "Weapon 1": {
            rarity: "RARE",
            display_name: "Aura Sceptre",
            base_type: "Chronal Sceptre",
            raw_text: [
              "Rarity: RARE",
              "Aura Sceptre",
              "Chronal Sceptre",
              "Implicits: 0",
              "Allies in your Presence deal 20 to 34 added Attack Fire Damage",
              "Allies in your Presence have 24% increased Attack Speed",
              "70% increased Presence Area of Effect",
            ].join("\n"),
          },
          "Weapon 2": {
            rarity: "RARE",
            display_name: "Tower Wall",
            base_type: "Tawhoan Tower Shield",
            raw_text: [
              "Rarity: RARE",
              "Tower Wall",
              "Tawhoan Tower Shield",
              "Implicits: 0",
              "{rune}Bonded: 15% chance for Damage of Enemies Hitting you to be Unlucky",
              "+35% to Fire Resistance",
            ].join("\n"),
          },
          "Weapon 1 Swap": {
            rarity: "RARE",
            display_name: "Swap Blade",
            base_type: "Dread Longsword",
            raw_text: "Rarity: RARE\nSwap Blade\nDread Longsword\nImplicits: 0\n120% increased Physical Damage",
          },
          Helmet: {
            rarity: "UNIQUE",
            display_name: "The Hallowed Monarch",
            base_type: "Lavish Crown",
            raw_text: "Rarity: UNIQUE\nThe Hallowed Monarch\nLavish Crown\nImplicits: 0\nWhen you Kill a Rare Monster, a random Linked Minion gains its Modifiers for 60 seconds",
          },
          "Body Armour": {
            rarity: "UNIQUE",
            display_name: "The Fallen Formation",
            base_type: "Lamellar Mail",
            raw_text: "Rarity: UNIQUE\nThe Fallen Formation\nLamellar Mail\nImplicits: 0\nAllies in your Presence gain 25% of the total Armour on your equipped Armour Items\nAllies in your Presence gain 25% of the total Evasion on your equipped Armour Items",
          },
          Boots: {
            rarity: "RARE",
            display_name: "Plain Boots",
            base_type: "Warlock Leggings",
            raw_text: "Rarity: RARE\nPlain Boots\nWarlock Leggings\nImplicits: 0\n35% increased Movement Speed",
          },
        },
      },
    ],
    skill_sets: [
      {
        index: 1,
        enabled: true,
        active_skills: [{ name: "Ezomyte Standard", level: 20, quality: 0 }],
        supports: [],
      },
      {
        index: 2,
        enabled: true,
        active_skills: [
          { name: "Summon Squire", level: 20, quality: 0, is_companion: true, is_minion: true },
          { name: "Whirling Assault", level: 21, quality: 20, is_companion: false, is_minion: false },
          { name: "Tempest Bell", level: 21, quality: 20, is_companion: false, is_minion: false },
        ],
        supports: [{ name: "Feeding Frenzy II", level: 1, quality: 0 }],
      },
    ],
    calculations: [
      {
        scenario: "mapping",
        weapon_set: 1,
        metrics: {
          strength: 920,
          armour: 7900,
          block_chance: 41,
          fire_resistance: 60,
          cold_resistance: 57,
          lightning_resistance: 25,
          chaos_resistance: 18,
          spirit_unreserved: 67,
          total_ehp: 33400,
        },
      },
      {
        scenario: "mapping",
        weapon_set: 2,
        metrics: {
          strength: 890,
          armour: 5700,
          block_chance: 0,
          fire_resistance: 25,
          cold_resistance: 57,
          lightning_resistance: 25,
          chaos_resistance: 18,
          spirit_unreserved: -33,
          total_ehp: 14000,
        },
      },
    ],
    skill_calculations: [],
    companions: [
      {
        id: "companion:squire",
        kind: "squire",
        name: "Summon Squire",
        skill_group_index: 2,
        level: 95,
        slots: squireSlots,
        attributes: {
          strength: 1300,
          dexterity: 180,
          intelligence: 230,
          breakdown: {
            base_all: 120,
            gem_bonus: { str: 50, dex: 50, int: 100 },
            inherited: { str: 920, dex: 0, int: 0 },
            gear: { str: 210, dex: 10, int: 10 },
          },
        },
        offence: {
          weapon: { name: "Demo Staff", aps: 1.65, total_weapon_dps: 533.8 },
          synergies: {
            attack_skill_level_bonus: 6,
            iron_will_crown_of_eyes: includeCrownOfEyes,
            iron_will_attack_inc_pct: includeCrownOfEyes ? 650 : 0,
            rage_on_melee_hit: 1,
          },
        },
        defences: {
          flat_life_gear: 290,
          fire_resistance: includeCrownOfEyes ? 0 : 10,
          cold_resistance: 10,
          lightning_resistance: 10,
          less_damage_taken_pct: 80,
        },
        rules: {
          ignored_granted_skills: [
            { slot: "Boots", item: "Kaom's Roots", skill: "Level 16 Mountain's Wake" },
          ],
        },
      },
    ],
  };
}

const SAMPLE_NODES = [
  { pob_id: "1001", name: "Sturdy Ally", allocated: true },
  { pob_id: "1002", name: "Iron Reflexes", allocated: true },
  { pob_id: "1003", name: "Emergency Aid", allocated: true },
];

test("analyzeBuildMechanics extracts full Strength-Stacking Squire engine, breakpoints, and locked slots", () => {
  const bm = makeSyntheticStrSquireBuild({ includeCrownOfEyes: true });
  const mech = analyzeBuildMechanics(bm, { passiveNodes: SAMPLE_NODES });

  assert.equal(mech.identity.archetype_code, "mechArchStrStackSquire");
  assert.equal(mech.identity.primary_carrier.kind, "companion");
  assert.equal(mech.identity.primary_carrier.skills.length, 2);
  assert.equal(mech.identity.primary_carrier.skills[0].effective_level, 27);
  assert.equal(mech.identity.weapon_sets.ws1.role_code, "ws_role_sceptre_shield");
  assert.equal(mech.identity.weapon_sets.ws2.role_code, "ws_role_twohand");

  const squireChain = mech.offense_chains.find((c) => c.id === "chain:squire-engine");
  assert.ok(squireChain);
  assert.equal(squireChain.status, "active");
  assert.equal(squireChain.steps.length, 6);
  assert.equal(squireChain.steps[2].badge, "+650% Spell");
  assert.equal(squireChain.steps[3].badge, "+650% Attack");
  assert.equal(squireChain.steps[5].badge, "Lv.27");

  const presenceChain = mech.offense_chains.find((c) => c.id === "chain:presence-aura");
  assert.ok(presenceChain);
  assert.ok(presenceChain.steps.length >= 3);

  assert.ok(mech.breakpoints.some((b) => b.id === "bp:squire-low-res" && b.severity === "error"));
  assert.ok(mech.breakpoints.some((b) => b.id === "bp:ws2-cliff" && b.severity === "error"));
  assert.ok(mech.breakpoints.some((b) => b.id === "bp:player-res-gap" && b.severity === "error"));
  assert.ok(mech.breakpoints.some((b) => b.id === "bp:squire-ignored:Boots"));

  const lockedNames = mech.slot_roles.locked.map((s) => s.name);
  assert.ok(lockedNames.includes("Irongrasp"));
  assert.ok(lockedNames.includes("Crown of Eyes"));
  assert.ok(lockedNames.includes("The Hallowed Monarch"));
  assert.ok(lockedNames.includes("The Fallen Formation"));
  assert.ok(mech.slot_roles.flexible.some((s) => s.slot === "Boots" && s.owner === "player"));
  assert.ok(mech.playstyle_loop.length >= 4);

  // Verify every emitted i18n key exists in messages.json
  const msgTable = loadMessageTable().messages;
  const checkKey = (k) => assert.ok(msgTable[k], `Missing i18n key in messages.json: ${k}`);
  checkKey(mech.identity.archetype_code);
  for (const p of mech.identity.core_pillars) checkKey(p.code);
  for (const ch of mech.offense_chains) {
    checkKey(ch.title_key);
    checkKey(ch.summary_key);
    for (const st of ch.steps) {
      checkKey(st.title_key);
      checkKey(st.detail_key);
    }
  }
  for (const df of mech.defence_loops) {
    checkKey(df.title_key);
    checkKey(df.detail_key);
  }
  for (const bp of mech.breakpoints) {
    checkKey(bp.title_key);
    checkKey(bp.detail_key);
  }
  for (const list of Object.values(mech.slot_roles)) {
    for (const s of list) checkKey(s.reason_key);
  }
  for (const r of mech.playstyle_loop) {
    checkKey(r.title_key);
    checkKey(r.detail_key);
  }
});

test("analyzeBuildMechanics flags partial Iron Will combo when Crown of Eyes is missing", () => {
  const bm = makeSyntheticStrSquireBuild({ includeCrownOfEyes: false });
  const mech = analyzeBuildMechanics(bm, { passiveNodes: SAMPLE_NODES });

  const squireChain = mech.offense_chains.find((c) => c.id === "chain:squire-engine");
  assert.equal(squireChain.status, "partial");
  assert.ok(mech.breakpoints.some((b) => b.id === "bp:iron-will-no-coe" && b.severity === "error"));
});

test("analyzeBuildMechanics handles non-companion direct attack build without fabricating companion mechanics", () => {
  const directBuild = {
    character: { class_name: "Warrior", ascendancy: "Titan", level: 90, attributes: { strength: 400 } },
    equipment_sets: [{
      active: true,
      slots: {
        "Weapon 1": { rarity: "RARE", display_name: "Titan Maul", base_type: "Greatclub", raw_text: "Rarity: RARE\nTitan Maul\nGreatclub\nImplicits: 0\n200% increased Physical Damage" },
        Boots: { rarity: "RARE", display_name: "Iron Boots", base_type: "Plate Greaves", raw_text: "Rarity: RARE\nIron Boots\nPlate Greaves\nImplicits: 0\n30% increased Movement Speed" },
      },
    }],
    skill_sets: [{ index: 1, enabled: true, active_skills: [{ name: "Earthshatter", level: 20, quality: 20 }], supports: [] }],
    calculations: [{ scenario: "mapping", weapon_set: 1, metrics: { fire_resistance: 75, cold_resistance: 75, lightning_resistance: 75, total_ehp: 28000 } }],
    skill_calculations: [{ scenario: "mapping", group_index: 1, weapon_set: 1, skill_name: "Earthshatter", combined_dps: 45000, pre_mitigation_dps: 48000 }],
    companions: [],
  };
  const nodes = [
    { pob_id: "2001", name: "Giant's Blood", allocated: true },
    { pob_id: "2002", name: "Chaos Inoculation", allocated: true },
  ];
  const mech = analyzeBuildMechanics(directBuild, { passiveNodes: nodes });
  assert.equal(mech.identity.archetype_code, "mechArchAttack");
  assert.equal(mech.identity.primary_carrier.kind, "player_skill");
  assert.equal(mech.identity.primary_carrier.name, "Earthshatter");
  assert.ok(mech.offense_chains.some((c) => c.id === "chain:player-offense"));
  assert.ok(mech.defence_loops.some((d) => d.id === "def:mechDefCI"));
  assert.equal(mech.breakpoints.length, 0);
});

test("analyzeBuildMechanics and parsePobItem account for item-granted Purity level, Enduring Legacy Banners, and companion tree resistances", async () => {
  const { parsePobItem } = await import("../src/build-model/parse-item.mjs");
  const { buildCompanionsModel } = await import("../src/build-model/companion-model.mjs");

  const beltRaw = [
    "Rarity: RARE",
    "Grim Shackle",
    "Utility Belt",
    "Implicits: 3",
    "{tags:charm}Has 2 Charm Slots",
    "20% of Flask Recovery applied Instantly",
    "Grants Skill: Level 18 Purity of Lightning",
    "{tags:conquerors_vampire_mod}{suffix}{fractured}{custom}Grants Skill: Purity of Lightning",
  ].join("\n");
  const parsedBelt = parsePobItem(beltRaw, { slot: "Belt" });
  assert.deepEqual(parsedBelt.granted_skills, ["Grants Skill: Level 18 Purity of Lightning"]);

  const bm = makeSyntheticStrSquireBuild({ includeCrownOfEyes: true });
  bm.equipment_sets[0].slots.Belt = {
    rarity: "RARE",
    display_name: "Grim Shackle",
    base_type: "Utility Belt",
    raw_text: beltRaw,
  };
  bm.skill_sets.push(
    {
      index: 5,
      enabled: true,
      slot: "Body Armour",
      active_skills: [
        { name: "Enduring Legacy", level: 18, quality: 0 },
        { name: "Defiance Banner", level: 19, quality: 20 },
        { name: "Dread Banner", level: 19, quality: 20 },
      ],
      supports: [],
    },
    {
      index: 7,
      enabled: true,
      slot: "Belt",
      active_skills: [{ name: "Purity of Lightning", level: 1, quality: 0 }],
      supports: [],
    },
  );
  const auraNodes = [
    ...SAMPLE_NODES,
    { pob_id: "3001", name: "Inspiring Leader", allocated: true, stats: ["Banners also grant +25% to all Elemental Resistances for affected targets"] },
    { pob_id: "3002", name: "The Howling Primate", allocated: true, stats: ["Aura Skills have 20% increased Magnitudes"] },
    { pob_id: "3003", name: "Unspoken Bond", allocated: true, stats: ["Companions have +30% to Chaos Resistance", "Companions have +30% to all Elemental Resistances"] },
    { pob_id: "3004", name: "Companion Res", allocated: true, stats: ["Companions have +12% to all Elemental Resistances"] },
  ];

  const compRes = buildCompanionsModel({
    buildModel: bm,
    companionItems: { squire: { slots: bm.companions[0].slots } },
    passiveNodes: auraNodes,
  });
  const sq = compRes.companions[0];
  // Base 30 - Gear 30(Fire)/20(Cold/Light) + Tree 42(Ele)/30(Chaos) + Aura 30(Banner) + 46(Purity Lv18) => 72 / 75(82) / 75(128) / 30
  assert.equal(sq.defences.fire_resistance, 72);
  assert.equal(sq.defences.cold_resistance, 75);
  assert.equal(sq.defences.lightning_resistance, 75);
  assert.equal(sq.defences.chaos_resistance, 30);

  bm.companions = compRes.companions;
  const mech = analyzeBuildMechanics(bm, { passiveNodes: auraNodes });
  assert.ok(!mech.breakpoints.some((b) => b.id === "bp:player-res-gap"), "Should not falsely report player uncapped res");
  assert.ok(!mech.breakpoints.some((b) => b.id === "bp:squire-low-res"), "Should not falsely report Squire 0/10/10% low res");
  assert.ok(mech.breakpoints.some((b) => b.id === "bp:player-res-aura-reliant" && b.severity === "info"));
  assert.ok(mech.defence_loops.some((d) => d.id === "def:aura-banner-res"));
});
