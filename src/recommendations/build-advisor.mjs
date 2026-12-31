import { buildPoe2dbUrl, buildPoeNinjaLadderUrl, buildTrade2ItemSearchUrl } from "./poe2db-links.mjs";
import { formatEconomyPrice, lookupNinjaPrice } from "./poe-ninja-economy.mjs";
import { generateWeaponBlueprints } from "./weapon-advisor.mjs";

function cleanStat(raw) {
  return String(raw ?? "")
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .trim();
}

function getNodeStats(node) {
  const arr = Array.isArray(node?.pob_stats) && node.pob_stats.length ? node.pob_stats : (node?.stats ?? []);
  return arr.map(cleanStat).filter(Boolean);
}

/**
 * Multi-source BFS on the official PoE2 passive skill tree graph to find shortest hop distance
 * from the player's currently allocated main-tree nodes to every unallocated node.
 */
export function computePassiveDistances(nodes = []) {
  const byId = new Map();
  for (const n of nodes) {
    if (n?.pob_id == null) continue;
    byId.set(String(n.pob_id), n);
  }

  const dist = new Map();
  const queue = [];
  for (const n of nodes) {
    if (!n?.allocated || n.ascendancy_id) continue;
    const id = String(n.pob_id);
    dist.set(id, 0);
    queue.push(id);
  }

  let head = 0;
  while (head < queue.length) {
    const curId = queue[head++];
    const curDist = dist.get(curId);
    if (curDist >= 18) continue;
    const node = byId.get(curId);
    for (const rawLink of node?.links ?? []) {
      const nextId = String(rawLink);
      if (dist.has(nextId)) continue;
      const nextNode = byId.get(nextId);
      if (!nextNode || nextNode.ascendancy_id || nextNode.type === "class_start") continue;
      dist.set(nextId, curDist + 1);
      queue.push(nextId);
    }
  }
  return dist;
}

function scoreNodeForArchetype(node, archetype, { needsRes = false, hasIronReflexes = false } = {}) {
  const stats = getNodeStats(node);
  if (!stats.length) return { score: 0, matched: [] };
  const full = stats.join(" ; ");
  let score = 0;
  const matched = [];

  const rules = [];
  if (archetype === "mechArchStrStackSquire" || archetype === "mechArchSquire" || archetype === "mechArchMinion") {
    rules.push(
      { re: /Companions?.*(?:increased Damage|more Damage|Attack Speed|Critical)/i, pts: 38, tag: "companion_off" },
      { re: /(?:Allies in your Presence|Minions?).*(?:increased Damage|Attack Speed|Critical)/i, pts: 32, tag: "ally_off" },
      { re: /Aura Skills have \d+% increased Magnitudes?/i, pts: 34, tag: "aura_mag" },
      { re: /increased Presence Area of Effect/i, pts: 18, tag: "presence_aoe" },
      { re: /\+(\d+) to Strength|\+(\d+) to all Attributes|increased Strength/i, pts: archetype === "mechArchStrStackSquire" ? 34 : 18, tag: "strength" },
      { re: /Companions? have \+\d+% to .*Resistance|Minions? have \+\d+% to .*Resistance/i, pts: 18, tag: "comp_res" },
      { re: /Banner.*(?:Effect|Magnitude|Resistance|Aura|Glory)/i, pts: 22, tag: "banner" },
      { re: /Chance to Block|Block chance/i, pts: 24, tag: "block" },
      { re: /maximum Life|increased Armour/i, pts: 16, tag: "defence" },
    );
  } else if (archetype === "mechArchSpell") {
    rules.push(
      { re: /Spell Damage|Elemental Damage|Cast Speed|Spell Critical/i, pts: 34, tag: "spell_off" },
      { re: /Critical Hit Chance|Critical Damage Bonus/i, pts: 26, tag: "crit" },
      { re: /maximum Energy Shield|Energy Shield Recharge|maximum Mana/i, pts: 20, tag: "es_mana" },
      { re: /maximum Life/i, pts: 16, tag: "life" },
    );
  } else {
    rules.push(
      { re: /Attack Damage|Melee Damage|Physical Damage|Attack Speed/i, pts: 34, tag: "atk_off" },
      { re: /Critical Hit Chance|Critical Damage Bonus/i, pts: 26, tag: "crit" },
      { re: /maximum Life|increased Armour|Chance to Block/i, pts: 20, tag: "defence" },
    );
  }

  if (hasIronReflexes) {
    rules.push({ re: /increased Evasion|Evasion Rating/i, pts: 14, tag: "iron_reflexes" });
  }
  if (needsRes) {
    rules.push({ re: /to all Elemental Resistances|to (?:Fire|Cold|Lightning|Chaos) Resistance/i, pts: 18, tag: "res" });
  }

  for (const r of rules) {
    if (r.re.test(full)) {
      score += r.pts;
      matched.push(r.tag);
    }
  }
  return { score, matched, stats };
}

/**
 * Archetype-curated unique/jewel progression candidates (checked against equipped items,
 * locked-slot rules, poe.ninja economy, poe2db chronicle, and Trade2).
 */
const ARCHETYPE_GEAR_CATALOG = {
  mechArchStrStackSquire: [
    {
      name: "Astramentis",
      slot: "Amulet",
      owner: "player",
      tier: "endgame",
      reason_key: "advGearAstramentisReason",
      tradeoff_key: "advGearAstramentisTradeoff",
    },
    {
      name: "Svalinn",
      slot: "Weapon 2",
      owner: "player",
      tier: "endgame",
      reason_key: "advGearSvalinnReason",
      tradeoff_key: "advGearSvalinnTradeoff",
    },
    {
      name: "Kalandra's Touch",
      slot: "Ring 2",
      owner: "player",
      tier: "endgame",
      reason_key: "advGearKalandraReason",
      tradeoff_key: "advGearKalandraTradeoff",
    },
    {
      name: "From Nothing",
      slot: "Jewel",
      owner: "player",
      tier: "mid",
      reason_key: "advGearFromNothingReason",
      tradeoff_key: "advGearFromNothingTradeoff",
    },
    {
      name: "Ingenuity",
      slot: "Belt",
      owner: "player",
      tier: "mid",
      reason_key: "advGearIngenuityReason",
      tradeoff_key: "advGearIngenuityTradeoff",
    },
  ],
  mechArchSquire: [
    {
      name: "Irongrasp",
      slot: "Body Armour",
      owner: "companion",
      tier: "budget",
      reason_key: "advGearIrongraspReason",
      tradeoff_key: "advGearIrongraspTradeoff",
    },
    {
      name: "Crown of Eyes",
      slot: "Helmet",
      owner: "companion",
      tier: "budget",
      reason_key: "advGearCrownEyesReason",
      tradeoff_key: "advGearCrownEyesTradeoff",
    },
    {
      name: "The Fallen Formation",
      slot: "Body Armour",
      owner: "player",
      tier: "mid",
      reason_key: "advGearFallenFormReason",
      tradeoff_key: "advGearFallenFormTradeoff",
    },
  ],
};

const ARCHETYPE_SUPPORT_CANDIDATES = {
  mechArchStrStackSquire: [
    { name: "Medved's Felling", target: "Summon Squire", kind: "lineage", reason_key: "advSupMedvedReason" },
    { name: "Vorana's Siege", target: "Summon Squire", kind: "lineage", reason_key: "advSupVoranaReason" },
    { name: "Brutus' Brain", target: "Summon Squire", kind: "lineage", reason_key: "advSupBrutusReason" },
    { name: "Close Combat II", target: "Summon Squire", kind: "support", reason_key: "advSupCloseCombatReason" },
    { name: "Ancestral Call II", target: "Summon Squire", kind: "support", reason_key: "advSupAncestralCallReason" },
    { name: "Feeding Frenzy II", target: "Summon Squire", kind: "support", reason_key: "advSupFeedingFrenzyReason" },
  ],
};

/**
 * Generates holistic 3-pillar Build Recommendations (Passive Tree / Gear & Runes / Skills & Spirit)
 * grounded in official PoE2 passive tree graph, PoB2 build model, Build Mechanics locked-slot rules,
 * official poe.ninja PoE2 Exchange Economy, poe2db.tw/cn/ chronicle links, and official Trade2 links.
 */
export function generateBuildRecommendations({
  buildOverview,
  nodes = [],
  economy = null,
  tradePrices = {},
  league = "Conquerors of Wraeclast",
  lang = "cn",
} = {}) {
  const mech = buildOverview?.mechanics ?? null;
  const archetype = mech?.identity?.archetype_code ?? "mechArchGeneral";
  const character = buildOverview?.character ?? {};
  const equipment = buildOverview?.equipment ?? {};
  const jewels = Array.isArray(buildOverview?.jewels) ? buildOverview.jewels : [];
  const companions = Array.isArray(buildOverview?.companions) ? buildOverview.companions : [];
  const skills = Array.isArray(buildOverview?.skills) ? buildOverview.skills : [];
  const scaling = buildOverview?.scaling ?? null;

  const equippedNamesLower = new Set();
  for (const item of Object.values(equipment)) {
    if (item?.name) equippedNamesLower.add(String(item.name).toLowerCase());
  }
  for (const j of jewels) {
    if (j?.name) equippedNamesLower.add(String(j.name).toLowerCase());
  }
  for (const comp of companions) {
    for (const item of Object.values(comp.slots ?? {})) {
      if (item?.name) equippedNamesLower.add(String(item.name).toLowerCase());
    }
  }

  const currentAnoints = new Set();
  for (const item of Object.values(equipment)) {
    for (const an of item?.anoint_notables ?? []) currentAnoints.add(String(an).toLowerCase());
  }

  const hasIronReflexes = Boolean(scaling?.build_flags?.has_iron_reflexes)
    || nodes.some((n) => n.allocated && /^Iron Reflexes$/i.test(String(n.name ?? "")));
  const needsRes = Boolean(mech?.breakpoints?.some((b) => b.id === "bp:player-res-gap"));

  // =========================================================================
  // 1) PASSIVE TREE & ANOINT RECOMMENDATIONS (Real Graph BFS + Archetype Fit)
  // =========================================================================
  const distMap = computePassiveDistances(nodes);
  const nearbyNotables = [];
  const anointCandidates = [];

  for (const n of nodes) {
    if (n.allocated || n.ascendancy_id || !n.is_notable) continue;
    if (currentAnoints.has(String(n.name ?? "").toLowerCase())) continue;
    const hops = distMap.get(String(n.pob_id));
    if (hops == null || hops <= 0) continue;

    const scored = scoreNodeForArchetype(n, archetype, { needsRes, hasIronReflexes });
    if (scored.score < 24) continue;

    const entry = {
      pob_id: String(n.pob_id),
      name: n.name,
      hops,
      score: scored.score,
      efficiency: Math.round((scored.score / hops) * 10) / 10,
      stats: scored.stats.slice(0, 3),
      recipe: Array.isArray(n.recipe) && n.recipe.length ? n.recipe : null,
      poe2db_url: buildPoe2dbUrl(n.name, lang),
    };

    if (hops <= 5) {
      nearbyNotables.push(entry);
    } else if (entry.recipe && hops >= 7 && scored.score >= 32) {
      anointCandidates.push(entry);
    }
  }

  nearbyNotables.sort((a, b) => b.efficiency - a.efficiency || a.hops - b.hops || b.score - a.score);
  anointCandidates.sort((a, b) => b.score - a.score || b.hops - a.hops);

  const passiveRecs = {
    nearby: nearbyNotables.slice(0, 5),
    anoints: anointCandidates.slice(0, 4),
    current_anoints: [...currentAnoints],
  };

  // =========================================================================
  // 2) GEAR, AUGMENT & RUNE RECOMMENDATIONS (Player + Squire, Respecting Locks)
  // =========================================================================
  const gearUniqueRecs = [];
  const catalog = ARCHETYPE_GEAR_CATALOG[archetype] ?? ARCHETYPE_GEAR_CATALOG.mechArchSquire ?? [];
  const lockedPlayerSlots = new Set(
    (mech?.slot_roles?.locked ?? []).filter((s) => s.owner === "player").map((s) => s.slot),
  );
  const lockedCompSlots = new Set(
    (mech?.slot_roles?.locked ?? []).filter((s) => s.owner === "companion").map((s) => s.slot),
  );

  for (const cand of catalog) {
    if (equippedNamesLower.has(cand.name.toLowerCase())) continue;
    if (cand.owner === "player" && lockedPlayerSlots.has(cand.slot)) continue;
    if (cand.owner === "companion" && lockedCompSlots.has(cand.slot)) continue;

    const tradeInfo = tradePrices[cand.name.toLowerCase()] ?? null;
    const ninjaInfo = lookupNinjaPrice(economy, cand.name);
    const fmtNinja = formatEconomyPrice(ninjaInfo);
    gearUniqueRecs.push({
      kind: "unique_progression",
      name: cand.name,
      slot: cand.slot,
      owner: cand.owner,
      tier: tradeInfo?.tier || (fmtNinja.tier !== "unknown" ? fmtNinja.tier : cand.tier),
      price_label: tradeInfo?.price_label ?? fmtNinja.label ?? null,
      price_source: tradeInfo?.price_label ? "trade2_live" : (fmtNinja.label ? "poe_ninja" : null),
      reason_key: cand.reason_key,
      tradeoff_key: cand.tradeoff_key,
      poe2db_url: buildPoe2dbUrl(cand.name, lang),
      trade_url: tradeInfo?.trade_url ?? buildTrade2ItemSearchUrl(league),
    });
  }

  // Augment / Rune / Idol upgrades with live poe.ninja Exchange pricing
  const runeRecs = [];
  const recommendedRunes = archetype === "mechArchStrStackSquire"
    ? [
        { name: "Perfect Robust Rune", slot: "Body Armour / Boots", owner: "both", reason_key: "advRuneRobustReason" },
        { name: "Saqawal's Rune of the Sky", slot: "Weapon 1", owner: "companion", reason_key: "advRuneSkyReason" },
        { name: "Snake Idol", slot: "Weapon 1", owner: "player", reason_key: "advRuneSnakeIdolReason" },
        { name: "Ox Idol", slot: "Weapon 2", owner: "player", reason_key: "advRuneOxIdolReason" },
      ]
    : [
        { name: "Greater Iron Rune", slot: "Weapon 1", owner: "player", reason_key: "advRuneIronReason" },
        { name: "Greater Robust Rune", slot: "Armour", owner: "player", reason_key: "advRuneRobustReason" },
      ];

  for (const r of recommendedRunes) {
    const ninja = lookupNinjaPrice(economy, r.name);
    const fmt = formatEconomyPrice(ninja);
    runeRecs.push({
      kind: "augment",
      name: r.name,
      slot: r.slot,
      owner: r.owner,
      tier: fmt.tier === "unknown" ? "budget" : fmt.tier,
      price_label: fmt.label,
      change_7d_pct: fmt.change_7d_pct ?? null,
      price_source: fmt.label ? "poe_ninja" : null,
      reason_key: r.reason_key,
      poe2db_url: buildPoe2dbUrl(r.name, lang),
      trade_url: buildTrade2ItemSearchUrl(league),
    });
  }

  // Flexible rare-slot upgrade blueprints (respecting locked slots)
  const rareSlotRecs = (mech?.slot_roles?.flexible ?? [])
    .filter((s) => s.owner === "player" && !/Swap/i.test(s.slot))
    .slice(0, 4)
    .map((s) => ({
      kind: "rare_blueprint",
      slot: s.slot,
      current_item: s.name,
      owner: s.owner,
      reason_key: s.reason_key,
      reason_params: s.reason_params ?? {},
      poe2db_url: buildPoe2dbUrl(s.base_type || s.slot, lang),
      trade_url: buildTrade2ItemSearchUrl(league),
    }));

  const weaponBlueprints = generateWeaponBlueprints({
    buildOverview,
    economy,
    league,
    lang,
  });

  const gearRecs = {
    weapons: weaponBlueprints,
    uniques: gearUniqueRecs,
    augments: runeRecs,
    rare_slots: rareSlotRecs,
  };

  // =========================================================================
  // 3) SKILL, SUPPORT GEM & SPIRIT RECOMMENDATIONS
  // =========================================================================
  const equippedGemNames = new Set();
  const levelUpgradeCandidates = [];
  const spiritGroupsBothWs = [];

  for (const g of skills) {
    if (g.enabled === false) continue;
    const actives = g.active_skills?.length ? g.active_skills : (g.active_skill ? [g.active_skill] : []);
    const supports = g.supports ?? [];
    for (const a of actives) {
      if (a?.name) equippedGemNames.add(String(a.name).toLowerCase());
      const lv = Number(a?.level ?? 0);
      const q = Number(a?.quality ?? 0);
      if (lv > 0 && lv < 20 && !g.slot && !/Summon Squire|Standard/i.test(String(a.name ?? ""))) {
        levelUpgradeCandidates.push({
          name: a.name,
          level: lv,
          quality: q,
          group_index: g.index,
          poe2db_url: buildPoe2dbUrl(a.name, lang),
        });
      }
      if (Number(a?.spirit_reservation ?? 0) > 0 && (g.weapon_sets ?? []).includes(1) && (g.weapon_sets ?? []).includes(2)) {
        spiritGroupsBothWs.push({ name: a.name, cost: Number(a.spirit_reservation), group_index: g.index });
      }
    }
    for (const s of supports) {
      if (s?.name) equippedGemNames.add(String(s.name).toLowerCase());
    }
  }

  const supportRecs = [];
  for (const cand of ARCHETYPE_SUPPORT_CANDIDATES[archetype] ?? []) {
    const installed = equippedGemNames.has(cand.name.toLowerCase());
    const ninja = lookupNinjaPrice(economy, cand.name);
    const fmt = formatEconomyPrice(ninja);
    supportRecs.push({
      name: cand.name,
      target: cand.target,
      kind: cand.kind,
      installed,
      tier: fmt.tier === "unknown" ? (cand.kind === "lineage" ? "mid" : "budget") : fmt.tier,
      price_label: fmt.label,
      change_7d_pct: fmt.change_7d_pct ?? null,
      price_source: fmt.label ? "poe_ninja" : null,
      reason_key: cand.reason_key,
      poe2db_url: buildPoe2dbUrl(cand.name, lang),
      trade_url: buildTrade2ItemSearchUrl(league),
    });
  }
  // Show unequipped suggestions first, then already-installed core confirmations
  supportRecs.sort((a, b) => Number(a.installed) - Number(b.installed));

  const spiritActions = [];
  const ws2Spirit = mech?.identity?.weapon_sets?.ws2?.spirit_unreserved;
  if (ws2Spirit != null && ws2Spirit < 0) {
    spiritActions.push({
      code: "advSkillWs2SpiritFix",
      severity: "error",
      params: {
        deficit: ws2Spirit,
        skills: spiritGroupsBothWs.map((x) => `${x.name} (${x.cost})`).slice(0, 4).join(" · ") || "Banners / Blasphemy",
      },
    });
  }

  const uncut20 = lookupNinjaPrice(economy, "Uncut Skill Gem (Level 20)");
  const uncut20Fmt = formatEconomyPrice(uncut20);

  const skillRecs = {
    supports: supportRecs,
    spirit_actions: spiritActions,
    level_upgrades: levelUpgradeCandidates.slice(0, 4),
    uncut20_price: uncut20Fmt.label,
  };

  // Build cohort direct links (respecting poe.ninja policy: user-opened ladder link)
  const carrierSkills = mech?.identity?.primary_carrier?.kind === "companion"
    ? [mech.identity.primary_carrier.name, ...(mech.identity.primary_carrier.skills ?? []).map((s) => s.name)]
    : [mech?.identity?.primary_carrier?.name].filter(Boolean);
  const lockedUniqueNames = (mech?.slot_roles?.locked ?? [])
    .filter((s) => s.owner === "player" && s.rarity === "UNIQUE")
    .map((s) => s.name);

  return {
    schema_version: "0.1",
    generated_at: new Date().toISOString(),
    league,
    archetype,
    sources: {
      poe_ninja_economy: economy
        ? {
            available: true,
            sampled_at: economy.sampled_at,
            from_cache: Boolean(economy.from_cache),
            item_count: economy.item_count ?? 0,
            rates: economy.rates ?? null,
          }
        : { available: false },
      poe2db_chronicle: { base_url: lang === "us" ? "https://poe2db.tw/us/" : "https://poe2db.tw/cn/" },
      trade2: { search_url: buildTrade2ItemSearchUrl(league) },
      poe_ninja_ladder_url: buildPoeNinjaLadderUrl({
        league,
        ascendancy: character.ascendancy,
        className: character.class_name,
        skills: carrierSkills,
        items: lockedUniqueNames,
      }),
    },
    passive: passiveRecs,
    gear: gearRecs,
    skill: skillRecs,
  };
}
