import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPoe2dbUrl, buildPoeNinjaLadderUrl } from "../src/recommendations/poe2db-links.mjs";
import { fetchPoeNinjaEconomy, lookupNinjaPrice, formatEconomyPrice } from "../src/recommendations/poe-ninja-economy.mjs";
import { computePassiveDistances, generateBuildRecommendations } from "../src/recommendations/build-advisor.mjs";
import { loadMessageTable } from "../src/i18n/i18n.mjs";

test("poe2db-links builds canonical Chinese/English chronicle URLs and pre-filtered poe.ninja ladder URLs", () => {
  assert.equal(buildPoe2dbUrl("Crown of Eyes", "cn"), "https://poe2db.tw/cn/Crown_of_Eyes");
  assert.equal(buildPoe2dbUrl("Kalandra's Touch", "us"), "https://poe2db.tw/us/Kalandras_Touch");
  const ladder = buildPoeNinjaLadderUrl({
    league: "Conquerors of Wraeclast",
    ascendancy: "Knight",
    skills: ["Summon Squire", "Whirling Assault"],
    items: ["The Fallen Formation"],
  });
  assert.ok(ladder.startsWith("https://poe.ninja/poe2/builds/conquerorsofwraeclast?"));
  assert.ok(ladder.includes("class=Knight"));
  assert.ok(ladder.includes("Summon+Squire"));
});

test("fetchPoeNinjaEconomy fetches official Exchange API, computes exalted values, and honors disk cache + cooldown", async () => {
  const cacheDir = mkdtempSync(join(tmpdir(), "poe2buddy-ninja-test-"));
  let calls = 0;
  const mockFetch = async (url) => {
    calls += 1;
    if (url.includes("type=Currency")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          core: { primary: "divine", rates: { exalted: 300, chaos: 15 } },
          items: [{ id: "exalted", name: "Exalted Orb" }],
          lines: [{ id: "exalted", primaryValue: 0.00333, volumePrimaryValue: 10000, sparkline: { totalChange: -5 } }],
        }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        items: [{ id: "medveds-felling", name: "Medved's Felling" }],
        lines: [{ id: "medveds-felling", primaryValue: 2.5, volumePrimaryValue: 420, sparkline: { totalChange: 12.4 } }],
      }),
    };
  };

  try {
    const first = await fetchPoeNinjaEconomy({
      league: "Conquerors of Wraeclast",
      types: ["Currency", "LineageSupportGems"],
      cacheDir,
      fetchImpl: mockFetch,
    });
    assert.equal(first.from_cache, false);
    assert.equal(calls, 2);
    const medved = lookupNinjaPrice(first, "Medved's Felling");
    assert.equal(medved.divine_value, 2.5);
    assert.equal(medved.exalted_value, 750);
    const fmt = formatEconomyPrice(medved);
    assert.equal(fmt.label, "2.5 div");
    assert.equal(fmt.tier, "mid");

    // Second call uses cache (zero extra HTTP calls)
    const second = await fetchPoeNinjaEconomy({
      league: "Conquerors of Wraeclast",
      types: ["Currency", "LineageSupportGems"],
      cacheDir,
      fetchImpl: mockFetch,
    });
    assert.equal(second.from_cache, true);
    assert.equal(calls, 2);

    // Force refresh within 60s cooldown still respects polite cooldown
    const forced = await fetchPoeNinjaEconomy({
      league: "Conquerors of Wraeclast",
      types: ["Currency", "LineageSupportGems"],
      forceRefresh: true,
      cacheDir,
      fetchImpl: mockFetch,
    });
    assert.equal(forced.cooldown_applied, true);
    assert.equal(calls, 2);
  } finally {
    rmSync(cacheDir, { recursive: true, force: true });
  }
});

test("generateBuildRecommendations computes passive BFS distances, respects locked gear, attaches economy prices, and uses valid i18n keys", () => {
  // Build a chain of 10 nodes: n0 (allocated) -> n1 -> ... -> n9
  const nodes = [];
  for (let i = 0; i <= 9; i += 1) {
    const links = [];
    if (i > 0) links.push(String(i - 1));
    if (i < 9) links.push(String(i + 1));
    nodes.push({
      pob_id: String(i),
      name: i === 2 ? "Nearby Ally Notable" : (i === 8 ? "Remote Aura Notable" : `Travel ${i}`),
      allocated: i === 0,
      is_notable: i === 2 || i === 8,
      stats: i === 2
        ? ["Companions deal 25% increased Damage", "+20 to Strength"]
        : i === 8
          ? ["Aura Skills have 15% increased Magnitudes", "Companions deal 30% increased Damage"]
          : ["+5 to Strength"],
      recipe: i === 8 ? ["Distilled Fear", "Distilled Suffering", "Distilled Isolation"] : undefined,
      links,
    });
  }

  const dist = computePassiveDistances(nodes);
  assert.equal(dist.get("0"), 0);
  assert.equal(dist.get("2"), 2);
  assert.equal(dist.get("8"), 8);

  const economy = {
    sampled_at: "2026-12-31T00:00:00Z",
    from_cache: false,
    item_count: 2,
    rates: { divine: 1, exalted: 320, chaos: 15 },
    items: {
      "medved's felling": { name: "Medved's Felling", divine_value: 3.2, exalted_value: 1024, change_7d_pct: 4.5 },
      "perfect robust rune": { name: "Perfect Robust Rune", divine_value: 0.25, exalted_value: 80, change_7d_pct: -2.1 },
    },
  };

  const buildOverview = {
    character: { class_name: "Duelist", ascendancy: "Knight", level: 96 },
    equipment: {
      "Body Armour": { name: "The Fallen Formation", rarity: "UNIQUE" },
      Boots: { name: "Cataclysm March", rarity: "RARE", base_type: "Warlock Leggings" },
    },
    jewels: [],
    companions: [{ id: "companion:squire", slots: { "Body Armour": { name: "Irongrasp" }, Helmet: { name: "Crown of Eyes" } } }],
    skills: [
      {
        index: 2,
        enabled: true,
        weapon_sets: [1, 2],
        active_skills: [{ name: "Summon Squire", level: 20, quality: 0, spirit_reservation: 100 }],
        supports: [{ name: "Feeding Frenzy II", level: 1, quality: 0 }],
      },
    ],
    mechanics: {
      identity: {
        archetype_code: "mechArchStrStackSquire",
        primary_carrier: { kind: "companion", name: "Summon Squire", skills: [{ name: "Whirling Assault" }] },
        weapon_sets: { ws1: { spirit_unreserved: 67 }, ws2: { spirit_unreserved: -33 } },
      },
      breakpoints: [],
      slot_roles: {
        locked: [{ owner: "player", slot: "Body Armour", name: "The Fallen Formation", rarity: "UNIQUE" }],
        semi_locked: [],
        flexible: [{ owner: "player", slot: "Boots", name: "Cataclysm March", base_type: "Warlock Leggings", reason_key: "mechFlexPlayerStat", reason_params: {} }],
      },
    },
  };

  const recs = generateBuildRecommendations({ buildOverview, nodes, economy, league: "Conquerors of Wraeclast", lang: "cn" });
  assert.equal(recs.passive.nearby.length, 1);
  assert.equal(recs.passive.nearby[0].name, "Nearby Ally Notable");
  assert.equal(recs.passive.nearby[0].hops, 2);
  assert.equal(recs.passive.anoints.length, 1);
  assert.equal(recs.passive.anoints[0].name, "Remote Aura Notable");
  assert.equal(recs.passive.anoints[0].hops, 8);

  assert.ok(recs.gear.uniques.some((u) => u.name === "Astramentis"));
  assert.ok(!recs.gear.uniques.some((u) => u.slot === "Body Armour"), "Locked Body Armour must not be recommended for replacement");
  const robust = recs.gear.augments.find((a) => a.name === "Perfect Robust Rune");
  assert.equal(robust.price_label, "80 ex");

  assert.equal(recs.skill.spirit_actions.length, 1);
  const medved = recs.skill.supports.find((s) => s.name === "Medved's Felling");
  assert.equal(medved.installed, false);
  assert.equal(medved.price_label, "3.2 div");
  const ff = recs.skill.supports.find((s) => s.name === "Feeding Frenzy II");
  assert.equal(ff.installed, true);

  // Verify every emitted i18n key exists in messages.json
  const msgs = loadMessageTable().messages;
  for (const u of recs.gear.uniques) {
    assert.ok(msgs[u.reason_key], `Missing i18n key: ${u.reason_key}`);
    assert.ok(msgs[u.tradeoff_key], `Missing i18n key: ${u.tradeoff_key}`);
  }
  for (const a of recs.gear.augments) assert.ok(msgs[a.reason_key], `Missing i18n key: ${a.reason_key}`);
  for (const s of recs.skill.supports) assert.ok(msgs[s.reason_key], `Missing i18n key: ${s.reason_key}`);
  for (const sa of recs.skill.spirit_actions) assert.ok(msgs[sa.code], `Missing i18n key: ${sa.code}`);
});

test("generateWeaponBlueprints audits Squire/Player weapons, flags dead mods, and builds PoE2 rare crafting guides with valid i18n keys", async () => {
  const { generateWeaponBlueprints } = await import("../src/recommendations/weapon-advisor.mjs");
  const economy = {
    items: {
      "essence of battle": { name: "Essence of Battle", divine_value: 0.05, exalted_value: 16 },
      "exalted orb": { name: "Exalted Orb", divine_value: 0.003, exalted_value: 1 },
      "saqawal's rune of the sky": { name: "Saqawal's Rune of the Sky", divine_value: 0.06, exalted_value: 19 },
    },
  };
  const buildOverview = {
    equipment: {
      "Weapon 1": {
        name: "Storm Weaver",
        base_type: "Chronal Sceptre",
        rarity: "RARE",
        rune_mods: [{ text: "Allies in your Presence have 10% increased Attack Speed" }],
        explicits: [
          { text: "Allies in your Presence deal 20 to 34 added Attack Fire Damage" },
          { text: "Allies in your Presence have 14% increased Attack Speed" },
          { text: "Minions have 39% increased maximum Life" },
          { text: "70% increased Presence Area of Effect" },
        ],
      },
      "Weapon 2": {
        name: "Bramble Sanctuary",
        base_type: "Tawhoan Tower Shield",
        rarity: "RARE",
        explicits: [
          { text: "+198 to maximum Life" },
          { text: "106% increased Armour" },
          { text: "+33 to Strength" },
          { text: "+35% to Fire Resistance" },
        ],
      },
    },
    companions: [
      {
        id: "companion:squire",
        kind: "squire",
        offence: { weapon: { total_weapon_dps: 533.8, aps: 1.65 } },
        slots: {
          "Weapon 1": {
            name: "Sol Goad",
            base_type: "Bolting Quarterstaff",
            rarity: "RARE",
            explicits: [
              { text: "Adds 39 to 84 Physical Damage" },
              { text: "Adds 106 to 154 Cold Damage" },
              { text: "Hits with this Weapon Penetrate 21% Cold Resistance" },
              { text: "Gain 45 Mana per enemy killed" },
              { text: "22% increased Attack Speed" },
              { text: "+4 to Level of all Melee Skills" },
            ],
          },
        },
      },
    ],
  };

  const blueprints = generateWeaponBlueprints({ buildOverview, economy, league: "Conquerors of Wraeclast", lang: "cn" });
  assert.equal(blueprints.length, 3);

  const sqWep = blueprints.find((b) => b.id === "wep:squire:weapon1");
  assert.ok(sqWep);
  assert.equal(sqWep.prefixes.find((p) => p.label_key === "wepAffLocalPhysPct").status, "missing");
  assert.equal(sqWep.prefixes.find((p) => p.label_key === "wepAffFlatPhysOrEle").status, "hit");
  assert.equal(sqWep.suffixes.find((s) => s.label_key === "wepAffMeleeLevels").status, "hit");
  assert.equal(sqWep.dead_mods.length, 1);
  assert.match(sqWep.dead_mods[0].line, /Gain 45 Mana/i);
  assert.ok(sqWep.crafting && sqWep.crafting.steps.length === 5);
  const essenceMat = sqWep.crafting.steps[1].materials.find((m) => m.name === "Essence of Battle");
  assert.equal(essenceMat.price_label, "16 ex");

  const sceptre = blueprints.find((b) => b.id === "wep:player:weapon1");
  assert.equal(sceptre.prefixes.find((p) => p.label_key === "wepAffSpiritPct").status, "missing");
  assert.equal(sceptre.suffixes.find((s) => s.label_key === "wepAffStrength").status, "missing");
  assert.ok(sceptre.crafting && sceptre.crafting.steps.length === 5);

  const msgs = loadMessageTable().messages;
  const check = (k) => assert.ok(msgs[k], `Missing weapon/craft i18n key: ${k}`);
  for (const bp of blueprints) {
    check(bp.title_key);
    check(bp.subtitle_key);
    if (bp.avoid_key) check(bp.avoid_key);
    for (const b of bp.recommended_bases) check(b.note_key);
    for (const p of bp.prefixes) check(p.label_key);
    for (const s of bp.suffixes) check(s.label_key);
    for (const d of bp.dead_mods) check(d.note_key);
    for (const a of bp.augments) check(a.note_key);
    if (bp.crafting) {
      check(bp.crafting.title_key);
      check(bp.crafting.stop_rule_key);
      for (const st of bp.crafting.steps) {
        check(st.title_key);
        check(st.detail_key);
      }
    }
  }
});
