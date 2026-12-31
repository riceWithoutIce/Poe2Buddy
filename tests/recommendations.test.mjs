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
        items: [{ id: "medveds-cleave", name: "Medved's Cleave" }],
        lines: [{ id: "medveds-cleave", primaryValue: 2.5, volumePrimaryValue: 420, sparkline: { totalChange: 12.4 } }],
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
    const medved = lookupNinjaPrice(first, "Medved's Cleave");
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
      "medved's cleave": { name: "Medved's Cleave", divine_value: 3.2, exalted_value: 1024, change_7d_pct: 4.5 },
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
  const medved = recs.skill.supports.find((s) => s.name === "Medved's Cleave");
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
