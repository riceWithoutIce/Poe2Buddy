import { decodePob2Input } from "../pob2/decode-input.mjs";
import { runPob2Requests } from "../pob2/import-build.mjs";
import { parsePobItem } from "./parse-item.mjs";
import { JEWEL_RADIUS_OUTER, isDefensiveUtilitySkill } from "./compare-explain.mjs";

export const DEFENCE_WEIGHT_PROBES = [
  { key: "fire_res_10", kind: "defence", mod: "+10% to Fire Resistance" },
  { key: "cold_res_10", kind: "defence", mod: "+10% to Cold Resistance" },
  { key: "lightning_res_10", kind: "defence", mod: "+10% to Lightning Resistance" },
  { key: "chaos_res_10", kind: "defence", mod: "+10% to Chaos Resistance" },
  { key: "life_100", kind: "defence", mod: "+100 to maximum Life" },
  { key: "es_100", kind: "defence", mod: "+100 to maximum Energy Shield" },
  { key: "armour_1000", kind: "defence", mod: "+1000 to Armour" },
  { key: "evasion_1000", kind: "defence", mod: "+1000 to Evasion Rating" },
  { key: "block_5", kind: "defence", mod: "+5% Chance to Block" },
];

export const OFFENSE_WEIGHT_PROBES = [
  { key: "inc_dmg_20", kind: "offense", mod: "20% increased Damage" },
  { key: "attack_speed_10", kind: "offense", mod: "10% increased Attack Speed" },
  { key: "crit_chance_30", kind: "offense", mod: "30% increased Critical Hit Chance" },
  { key: "crit_bonus_20", kind: "offense", mod: "+20% to Critical Damage Bonus" },
  { key: "flat_phys_10", kind: "offense", mod: "Adds 10 to 10 Physical Damage to Attacks" },
  { key: "flat_light_10", kind: "offense", mod: "Adds 10 to 10 Lightning Damage to Attacks" },
];

function cleanNodeStat(raw) {
  return String(raw ?? "")
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .trim();
}

function round1(n) {
  return Math.round(Number(n) * 10) / 10;
}

function resolveRangeText(line) {
  const rangeMatch = String(line ?? "").match(/\{range:([0-9.]+)\}/);
  const ratio = rangeMatch ? Number(rangeMatch[1]) : null;
  let text = String(line ?? "").replace(/\{[^}]+\}/g, "").trim();
  if (ratio !== null && Number.isFinite(ratio)) {
    text = text.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, lo, hi) => {
      const a = Number(lo);
      const b = Number(hi);
      const val = a + (b - a) * ratio;
      return Number.isInteger(a) && Number.isInteger(b) ? String(Math.round(val)) : String(round1(val));
    });
  }
  return text;
}

function parseJewelModsAndRadius(rawJewel) {
  const lines = String(rawJewel?.raw ?? rawJewel?.raw_text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  let radius = rawJewel?.radius ?? null;
  let implicitsStart = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].startsWith("Radius:")) radius = lines[i].slice(7).trim();
    else if (lines[i].startsWith("Implicits:")) implicitsStart = i + 1;
  }
  const mods = [];
  const start = implicitsStart >= 0 ? implicitsStart : 0;
  for (let i = start; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^(Rarity|Unique ID|Crafted|Prefix|Suffix|Catalyst|CatalystQuality|Item Level|LevelReq|Radius|Limited to|Implicits):/i.test(line)) {
      continue;
    }
    if (/^(Corrupted|Twice Corrupted|Mirrored)$/i.test(line)) continue;
    const text = resolveRangeText(line);
    if (text) mods.push(text);
  }
  let effRadius = radius ? String(radius).trim().toLowerCase() : null;
  for (const m of mods) {
    const up = m.match(/Upgrades Radius to\s+(Very Large|Large|Medium|Small)/i);
    if (up) {
      effRadius = up[1].trim().toLowerCase();
      break;
    }
  }
  const radiusOuter = effRadius && JEWEL_RADIUS_OUTER[effRadius] ? JEWEL_RADIUS_OUTER[effRadius] : null;
  return { radius: radius ?? effRadius, radiusOuter, mods };
}

/**
 * Extracts build-wide structural flags used by scaling audit and passive-tree hover relevance.
 */
export function extractBuildFlags({ buildModel, passiveNodes = [] } = {}) {
  const slots = buildModel?.equipment_sets?.[0]?.slots ?? {};
  const nodes = passiveNodes.length ? passiveNodes : (buildModel?.passive_tree?.nodes ?? []);
  const hasIronReflexes = nodes.some((n) => n.allocated && /Iron Reflexes/i.test(String(n.name ?? "")));
  const hasFallenFormation = Object.values(slots).some((s) => /The Fallen Formation/i.test(String(s?.display_name ?? s?.name ?? s?.raw_text ?? "")));
  const kalandraSlot = Object.entries(slots).find(([, s]) => /Kalandra'?s Touch/i.test(String(s?.display_name ?? s?.name ?? s?.raw_text ?? "")))?.[0] ?? null;
  const mirroredRingSlot = kalandraSlot === "Ring 1" ? "Ring 2" : (kalandraSlot === "Ring 2" ? "Ring 1" : null);
  return {
    has_iron_reflexes: hasIronReflexes,
    has_fallen_formation: hasFallenFormation,
    kalandra_slot: kalandraSlot,
    mirrored_ring_slot: mirroredRingSlot,
  };
}

/**
 * Auto-detects selectable core skill / archetype profiles and chooses the best default profile.
 */
export function detectCoreProfiles({ buildModel, skillCalculations = null } = {}) {
  const skills = Array.isArray(buildModel?.skill_sets) ? buildModel.skill_sets : [];
  const skillCalcs = Array.isArray(skillCalculations)
    ? skillCalculations
    : (Array.isArray(buildModel?.skill_calculations) ? buildModel.skill_calculations : []);

  const dpsByGroup = new Map();
  for (const sc of skillCalcs) {
    if (String(sc.scenario).toLowerCase() !== "mapping") continue;
    dpsByGroup.set(Number(sc.group_index), {
      damage: Number(sc.damage ?? 0),
      weapon_set: Number(sc.weapon_set ?? 1),
      skill_name: sc.skill_name,
    });
  }

  const profiles = [];
  const seenSkillNames = new Set();

  // 1) Detect Companion / Minion core skills (e.g. Summon Squire)
  for (const g of skills) {
    if (g.enabled === false) continue;
    const act = g.active_skill;
    if (!act?.name) continue;
    const name = String(act.name);
    if (/Summon Squire|Companion|Skeletal|Raise Zombie|Raging Spirits|Spectre/i.test(name) && !seenSkillNames.has(name.toLowerCase())) {
      seenSkillNames.add(name.toLowerCase());
      const calcInfo = dpsByGroup.get(Number(g.index));
      const dps = calcInfo?.damage ?? 0;
      profiles.push({
        id: `skill:${g.index}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        group_index: Number(g.index),
        skill_name: name,
        archetype: "minion_companion",
        tags: /Squire/i.test(name) ? ["Minion", "Companion", "Allies in Presence"] : ["Minion"],
        weapon_set: calcInfo?.weapon_set ?? (g.weapon_sets?.[0] ?? 1),
        pob_dps_modeled: dps > 0,
        mapping_dps: dps,
        supports: (g.supports ?? []).map((s) => s.name),
      });
    }
  }

  // 2) Add PoB2-modeled non-zero DPS skills sorted by mapping DPS descending
  const modeledCandidates = [];
  for (const g of skills) {
    if (g.enabled === false) continue;
    const act = g.active_skill;
    if (!act?.name) continue;
    const name = String(act.name);
    if (seenSkillNames.has(name.toLowerCase())) continue;
    const calcInfo = dpsByGroup.get(Number(g.index));
    const dps = calcInfo?.damage ?? 0;
    if (dps <= 0 && !g.is_main) continue;
    seenSkillNames.add(name.toLowerCase());
    const isDef = isDefensiveUtilitySkill(name);
    const archetype = isDef
      ? "defensive_utility"
      : (/Frost|Fireball|Spark|Entangle|Arc|Comet|Nova/i.test(name) ? "spell_elem" : "attack_melee");
    modeledCandidates.push({
      id: `skill:${g.index}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      group_index: Number(g.index),
      skill_name: name,
      archetype,
      tags: isDef ? ["Defensive", "Shield"] : (archetype === "spell_elem" ? ["Spell", "Elemental"] : ["Attack", "Melee"]),
      weapon_set: calcInfo?.weapon_set ?? (g.weapon_sets?.[0] ?? 1),
      pob_dps_modeled: dps > 0,
      mapping_dps: dps,
      supports: (g.supports ?? []).map((s) => s.name),
    });
  }
  modeledCandidates.sort((a, b) => (b.mapping_dps ?? 0) - (a.mapping_dps ?? 0));
  profiles.push(...modeledCandidates);

  // Pick smartest default:
  // If a Companion/Minion core skill exists and PoB2's default main skill is defensive/utility (like Raise Shield),
  // auto-select the Companion/Minion skill! Otherwise pick highest-DPS non-defensive skill, then first profile.
  const baseMainSkill = buildModel?.calculations?.[0]?.metrics?.main_skill ?? null;
  let defaultProfile = null;
  const minionProf = profiles.find((p) => p.archetype === "minion_companion");
  if (minionProf && (!baseMainSkill || isDefensiveUtilitySkill(baseMainSkill))) {
    defaultProfile = minionProf;
  } else {
    defaultProfile = profiles.find((p) => p.archetype !== "defensive_utility" && p.pob_dps_modeled)
      ?? minionProf
      ?? profiles[0]
      ?? null;
  }

  return {
    default_profile_id: defaultProfile?.id ?? null,
    profiles,
  };
}

/**
 * Audits all Minion / Companion / Allies-in-Presence scaling buckets across equipped items,
 * Kalandra's Touch mirroring, allocated passives, anoints, and Time-Lost jewel radii.
 */
export function auditArchetypePools({ buildModel, passiveNodes = [], jewels = [], buildFlags = null } = {}) {
  const flags = buildFlags ?? extractBuildFlags({ buildModel, passiveNodes });
  const slots = buildModel?.equipment_sets?.[0]?.slots ?? {};
  const nodes = passiveNodes.length ? passiveNodes : (buildModel?.passive_tree?.nodes ?? []);
  const jewelList = jewels.length ? jewels : (buildModel?.passive_tree?.jewels ?? []);
  const skills = Array.isArray(buildModel?.skill_sets) ? buildModel.skill_sets : [];

  const buckets = {
    minion_companion_inc_dmg: { key: "minion_companion_inc_dmg", unit: "pct", total: 0, sources: [] },
    minion_crit_chance: { key: "minion_crit_chance", unit: "pct", total: 0, sources: [] },
    minion_crit_bonus: { key: "minion_crit_bonus", unit: "pct", total: 0, sources: [] },
    allies_flat_dmg: { key: "allies_flat_dmg", unit: "list", total: 0, sources: [] },
    minion_speed_more: { key: "minion_speed_more", unit: "pct", total: 0, sources: [] },
    presence_banner_aura: { key: "presence_banner_aura", unit: "pct", total: 0, sources: [] },
  };

  const addSource = (bucketKey, entry) => {
    const b = buckets[bucketKey];
    if (!b) return;
    const mul = Number(entry.multiplier ?? 1);
    const val = entry.value != null ? Number(entry.value) * mul : null;
    if (val != null && Number.isFinite(val)) {
      b.total = round1(b.total + val);
    } else if (b.unit === "list") {
      b.total += 1;
    }
    b.sources.push({
      ...entry,
      multiplier: mul,
      effective_value: val != null ? round1(val) : null,
    });
  };

  const classifyAndRecord = (text, meta) => {
    const clean = cleanNodeStat(text);
    if (!clean) return;

    // 1) Minion / Companion / Allies in Presence % increased Damage
    let m = clean.match(/(?:Minions|Companions|Allies in your Presence)\s+deal\s+(\d+(?:\.\d+)?)%\s+increased\s+(?:Attack\s+)?Damage/i);
    if (m) {
      addSource("minion_companion_inc_dmg", { ...meta, text: clean, value: Number(m[1]) });
      return;
    }
    // 2) Minion / Allies Critical Hit Chance
    m = clean.match(/(?:Minions|Companions|Allies in your Presence)\s+have\s+(\d+(?:\.\d+)?)%\s+increased\s+Critical Hit Chance/i);
    if (m) {
      addSource("minion_crit_chance", { ...meta, text: clean, value: Number(m[1]) });
      return;
    }
    // 3) Minion / Allies Critical Damage Bonus
    m = clean.match(/(?:Minions|Companions|Allies in your Presence)\s+have\s+\+?(\d+(?:\.\d+)?)%\s+(?:to\s+|increased\s+)?Critical Damage Bonus/i);
    if (m) {
      addSource("minion_crit_bonus", { ...meta, text: clean, value: Number(m[1]) });
      return;
    }
    // 4) Allies in Presence flat added Attack damage OR Companion Damage as Extra
    if (/Allies in your Presence\s+deal\s+\d+\s+to\s+\d+\s+added/i.test(clean) || /Companions?\s+gain\s+\d+%\s+Damage\s+as\s+Extra/i.test(clean)) {
      addSource("allies_flat_dmg", { ...meta, text: clean, value: null });
      return;
    }
    // 5) Minion / Companion Attack/Cast/Movement Speed
    m = clean.match(/(?:Minions|Companions|Allies in your Presence)\s+have\s+(\d+(?:\.\d+)?)%\s+increased\s+(?:Attack(?:\s+and\s+Cast)?|Movement)\s+Speed/i);
    if (m) {
      addSource("minion_speed_more", { ...meta, text: clean, value: Number(m[1]) });
      return;
    }
    // 6) Presence Area of Effect / Banner Aura Magnitudes / Shared Armour & Evasion
    m = clean.match(/(\d+(?:\.\d+)?)%\s+increased\s+Presence Area of Effect/i);
    if (m) {
      addSource("presence_banner_aura", { ...meta, text: clean, value: Number(m[1]) });
      return;
    }
    m = clean.match(/Banner Skills have\s+(\d+(?:\.\d+)?)%\s+increased\s+Aura Magnitudes?/i);
    if (m) {
      addSource("presence_banner_aura", { ...meta, text: clean, value: Number(m[1]) });
      return;
    }
    if (/Allies in your Presence\s+gain\s+\d+%\s+of\s+the\s+total\s+(?:Armour|Evasion)/i.test(clean)) {
      addSource("presence_banner_aura", { ...meta, text: clean, value: null });
    }
  };

  const nodeByLowerName = new Map();
  const nodeById = new Map();
  const allocatedNodes = [];
  for (const n of nodes) {
    const id = String(n.pob_id ?? n.node_id ?? n.id ?? "");
    if (id) nodeById.set(id, n);
    if (n.name && !n.ascendancy_id) {
      const k = String(n.name).trim().toLowerCase();
      if (!nodeByLowerName.has(k) || n.type === "notable" || n.is_notable || n.type === "keystone" || n.is_keystone) {
        nodeByLowerName.set(k, n);
      }
    }
    if (n.allocated) allocatedNodes.push(n);
  }

  // A) Scan equipped items (skip Swap slots for WS I audit; double mirrored ring if Kalandra's Touch is equipped!)
  const anointedNotableIds = new Set();
  for (const [slot, rawItem] of Object.entries(slots)) {
    if (slot.includes("Swap")) continue;
    const parsed = parsePobItem(rawItem?.raw_text ?? rawItem?.raw ?? "", {
      slot,
      rarity: rawItem?.rarity,
      display_name: rawItem?.display_name ?? rawItem?.title,
      base_type: rawItem?.base_type ?? rawItem?.base_name,
    });
    const mul = flags.mirrored_ring_slot && slot === flags.mirrored_ring_slot ? 2 : 1;
    const allLines = [
      ...(parsed.enchants ?? []).map((x) => x.text),
      ...(parsed.rune_mods ?? []).map((x) => x.text),
      ...(parsed.implicits ?? []).map((x) => x.text),
      ...(parsed.explicits ?? []).map((x) => x.text),
    ];
    for (const line of allLines) {
      classifyAndRecord(line, {
        source_type: "equipment",
        source_id: slot,
        slot,
        source_name: parsed.name,
        multiplier: mul,
        note: mul === 2 ? "Kalandra's Touch 2×" : null,
      });
    }
    // Also include anointed Notable stats (if not already allocated on tree)
    for (const ench of parsed.enchants ?? []) {
      if (!ench.anoint) continue;
      const target = nodeByLowerName.get(String(ench.anoint).toLowerCase());
      if (target && !target.allocated) {
        const tid = String(target.pob_id ?? target.node_id ?? target.id);
        anointedNotableIds.add(tid);
        for (const st of target.stats ?? []) {
          classifyAndRecord(st, {
            source_type: "passive",
            source_id: tid,
            slot,
            source_name: `${target.name} (Anoint)`,
            multiplier: 1,
          });
        }
      }
    }
  }

  // B) Scan allocated passive tree nodes
  for (const n of allocatedNodes) {
    const nid = String(n.pob_id ?? n.node_id ?? n.id ?? "");
    for (const st of n.stats ?? []) {
      classifyAndRecord(st, {
        source_type: "passive",
        source_id: nid,
        slot: null,
        source_name: n.name || `#${nid}`,
        multiplier: 1,
      });
    }
  }

  // C) Scan socketed Jewels — including Time-Lost radius scaling across ALL allocated Notables/Small passives!
  for (const rawJewel of jewelList) {
    const socketId = String(rawJewel.node_id ?? "");
    const title = rawJewel.title || rawJewel.display_name || rawJewel.base_name || `Jewel #${socketId}`;
    const { radiusOuter, mods } = parseJewelModsAndRadius(rawJewel);
    const socketNode = nodeById.get(socketId);

    let allocNotablesInRadius = 0;
    let allocSmallInRadius = 0;
    if (radiusOuter > 0 && socketNode && Number.isFinite(socketNode.x) && Number.isFinite(socketNode.y)) {
      for (const n of allocatedNodes) {
        if (n.ascendancy_id) continue;
        const nid = String(n.pob_id ?? n.node_id ?? n.id ?? "");
        if (nid === socketId) continue;
        if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) continue;
        if (Math.hypot(n.x - socketNode.x, n.y - socketNode.y) <= radiusOuter) {
          if (n.type === "notable" || n.is_notable) allocNotablesInRadius += 1;
          else if (n.type !== "keystone" && !n.is_keystone && n.type !== "jewel_socket") allocSmallInRadius += 1;
        }
      }
    }

    for (const modText of mods) {
      const notableGrant = modText.match(/Notable Passive Skills in Radius also grant\s+(.+)$/i);
      if (notableGrant) {
        if (allocNotablesInRadius > 0) {
          classifyAndRecord(notableGrant[1].trim(), {
            source_type: "jewel",
            source_id: socketId,
            slot: null,
            source_name: title,
            multiplier: allocNotablesInRadius,
            note: `${allocNotablesInRadius} Notables in radius`,
          });
        }
        continue;
      }
      const smallGrant = modText.match(/Small Passive Skills in Radius also grant\s+(.+)$/i);
      if (smallGrant) {
        if (allocSmallInRadius > 0) {
          classifyAndRecord(smallGrant[1].trim(), {
            source_type: "jewel",
            source_id: socketId,
            slot: null,
            source_name: title,
            multiplier: allocSmallInRadius,
            note: `${allocSmallInRadius} Small in radius`,
          });
        }
        continue;
      }
      classifyAndRecord(modText, {
        source_type: "jewel",
        source_id: socketId,
        slot: null,
        source_name: title,
        multiplier: 1,
      });
    }
  }

  // D) Scan Summon Squire support gems for speed/more notes
  const squireGroup = skills.find((g) => g.enabled !== false && /Summon Squire/i.test(String(g.active_skill?.name ?? "")));
  if (squireGroup) {
    for (const sup of squireGroup.supports ?? []) {
      if (/Feeding Frenzy|Ancestral Call|Medved|Vorana/i.test(String(sup.name ?? ""))) {
        addSource("minion_speed_more", {
          source_type: "skill",
          source_id: squireGroup.id,
          slot: null,
          source_name: `${squireGroup.active_skill.name} · ${sup.name}`,
          text: `Support: ${sup.name}`,
          value: null,
          multiplier: 1,
        });
      }
    }
  }

  // Determine scarcity / priority tag for each bucket
  const ordered = Object.values(buckets).map((b) => {
    let status = "growing";
    if (b.key === "minion_companion_inc_dmg") {
      status = b.total >= 200 ? "stacked" : (b.total < 80 ? "scarce_high" : "growing");
    } else if (b.key === "minion_speed_more") {
      status = b.total < 25 ? "scarce_high" : "growing";
    } else if (b.key === "minion_crit_chance" || b.key === "minion_crit_bonus") {
      status = b.total >= 120 ? "stacked" : (b.total < 40 ? "scarce_high" : "growing");
    } else if (b.key === "allies_flat_dmg") {
      status = b.sources.length <= 2 ? "scarce_high" : "growing";
    } else if (b.key === "presence_banner_aura") {
      status = b.total >= 60 ? "stacked" : "growing";
    }
    return { ...b, status };
  });

  return ordered;
}

/**
 * Evaluates a single passive node's relevance against the selected Core Profile & build flags.
 * Used both in Node unit tests and mirrored in the browser tooltip for instant passive-tree hover.
 */
export function evaluateNodeRelevance(node, profile, buildFlags = {}) {
  const stats = (node?.stats ?? []).map(cleanNodeStat).filter(Boolean);
  const full = stats.join(" ; ");
  const archetype = profile?.archetype ?? "minion_companion";
  if (!full) return { tier: "neutral", code: "rel_neutral" };

  const hasMinionComp = /(Minions?|Companions?|Allies in your Presence|Banner|Presence Area)/i.test(full);
  const hasDefence = /(maximum Life|Energy Shield|Armour|Block|Resistance|Stun Threshold|Life Regeneration|Damage taken|Spirit|Attributes|Strength|Dexterity|Intelligence)/i.test(full);
  const hasEvasion = /\bEvasion\b/i.test(full);
  const hasPlayerAttack = /(Attack Damage|Melee Damage|Physical Damage|Attack Speed|Accuracy|Sword|Axe|Mace|Quarterstaff|Bow|Crossbow|Weapon Damage)/i.test(full) && !hasMinionComp;
  const hasPlayerSpell = /(Spell Damage|Cast Speed|Elemental Damage|Fire Damage|Cold Damage|Lightning Damage|Chaos Damage)/i.test(full) && !hasMinionComp;
  const hasPlayerCrit = /(Critical Hit Chance|Critical Damage Bonus)/i.test(full) && !hasMinionComp;

  if (archetype === "minion_companion") {
    if (hasMinionComp) return { tier: "core", code: "rel_core_minion" };
    if (hasEvasion && buildFlags.has_iron_reflexes && !hasPlayerAttack && !hasPlayerSpell) {
      return { tier: "indirect", code: "rel_iron_reflexes" };
    }
    if (hasDefence && !hasPlayerAttack && !hasPlayerSpell && !hasPlayerCrit) {
      return { tier: "defence", code: "rel_defence" };
    }
    if (hasDefence && (hasPlayerAttack || hasPlayerSpell || hasPlayerCrit)) {
      return { tier: "indirect", code: "rel_mixed_defence" };
    }
    if (hasPlayerAttack || hasPlayerSpell || hasPlayerCrit) {
      return { tier: "ineffective", code: "rel_ineffective_minion" };
    }
    return { tier: "neutral", code: "rel_neutral" };
  }

  if (archetype === "spell_elem") {
    if (hasPlayerSpell || hasPlayerCrit) return { tier: "core", code: "rel_core_spell" };
    if (hasEvasion && buildFlags.has_iron_reflexes) return { tier: "indirect", code: "rel_iron_reflexes" };
    if (hasDefence) return { tier: "defence", code: "rel_defence" };
    if (hasPlayerAttack || hasMinionComp) return { tier: "ineffective", code: "rel_ineffective_spell" };
    return { tier: "neutral", code: "rel_neutral" };
  }

  // attack_melee / defensive_utility
  if (hasPlayerAttack || hasPlayerCrit) return { tier: "core", code: "rel_core_attack" };
  if (hasEvasion && buildFlags.has_iron_reflexes) return { tier: "indirect", code: "rel_iron_reflexes" };
  if (hasDefence) return { tier: "defence", code: "rel_defence" };
  if (hasPlayerSpell || hasMinionComp) return { tier: "ineffective", code: "rel_ineffective_attack" };
  return { tier: "neutral", code: "rel_neutral" };
}

/**
 * Runs empirical PoB2 marginal sensitivity probes (`stat_weights`) across scenarios & weapon sets,
 * plus archetype pool auditing, in one isolated headless session.
 */
export function computeScalingAnalysis({
  input,
  buildModel,
  officialTree = null,
  scenarios = ["mapping", "pinnacle"],
  weaponSets = [1, 2],
  preserveConfig = true,
  engineRoot,
} = {}) {
  const decoded = decodePob2Input(input);
  const { default_profile_id, profiles } = detectCoreProfiles({ buildModel });
  const passiveNodes = Array.isArray(officialTree?.nodes) && officialTree.nodes.length
    ? officialTree.nodes.map((n) => {
        const bmNode = (buildModel?.passive_tree?.nodes ?? []).find((x) => String(x.pob_id ?? x.node_id) === String(n.pob_id));
        return bmNode ? { ...n, allocated: bmNode.allocated } : n;
      })
    : (buildModel?.passive_tree?.nodes ?? []);

  const buildFlags = extractBuildFlags({ buildModel, passiveNodes });
  const archetypePools = auditArchetypePools({
    buildModel,
    passiveNodes,
    jewels: buildModel?.passive_tree?.jewels ?? [],
    buildFlags,
  });

  const requests = [
    {
      request_id: "sw-load",
      operation: "load_build",
      scenario: scenarios[0] ?? "mapping",
      preserve_config: preserveConfig,
      weapon_set: 1,
      build_xml: decoded.build_xml,
    },
  ];

  // 1) Defence marginal weights across every (scenario × weapon_set)
  const defPlan = [];
  for (const sc of scenarios) {
    for (const ws of weaponSets) {
      requests.push({
        request_id: `sw-def-${sc}-ws${ws}`,
        operation: "stat_weights",
        scenario: sc,
        weapon_set: ws,
        preserve_config: preserveConfig,
        probes: DEFENCE_WEIGHT_PROBES,
      });
      defPlan.push({ scenario: sc, weapon_set: ws, reqIndex: requests.length - 1 });
    }
  }

  // 2) Offense marginal weights for top PoB2-modeled non-zero DPS skills (up to 3 skills)
  const modeledProfiles = profiles.filter((p) => p.pob_dps_modeled && p.mapping_dps > 0).slice(0, 3);
  const offPlan = [];
  for (const prof of modeledProfiles) {
    for (const sc of scenarios) {
      requests.push({
        request_id: `sw-off-g${prof.group_index}-${sc}`,
        operation: "stat_weights",
        scenario: sc,
        weapon_set: prof.weapon_set,
        main_socket_group: prof.group_index,
        preserve_config: preserveConfig,
        probes: OFFENSE_WEIGHT_PROBES,
      });
      offPlan.push({ profile_id: prof.id, scenario: sc, reqIndex: requests.length - 1 });
    }
  }

  const responses = runPob2Requests(requests, { engineRoot });
  if (responses[0]?.status !== "ok") {
    throw new Error(`PoB2 load_build failed in scaling analysis: ${(responses[0]?.errors ?? []).join("; ")}`);
  }

  const defenceWeights = {};
  for (const step of defPlan) {
    const resp = responses[step.reqIndex];
    if (resp?.status !== "ok") continue;
    const key = `${step.scenario}:ws${step.weapon_set}`;
    const sorted = [...(resp.result?.weights ?? [])]
      .map((w) => ({
        key: w.key,
        mod: w.mod,
        delta_ehp: round1(w.delta_ehp ?? 0),
        pct_ehp: round1(w.pct_ehp ?? 0),
        delta_phys_hit: round1(w.delta_phys_hit ?? 0),
        delta_fire_hit: round1(w.delta_fire_hit ?? 0),
        delta_light_hit: round1(w.delta_light_hit ?? 0),
        delta_chaos_hit: round1(w.delta_chaos_hit ?? 0),
      }))
      .sort((a, b) => b.delta_ehp - a.delta_ehp);
    defenceWeights[key] = {
      scenario: step.scenario,
      weapon_set: step.weapon_set,
      base_ehp: round1(resp.result?.base_ehp ?? 0),
      weights: sorted,
    };
  }

  const offenseWeights = {};
  for (const step of offPlan) {
    const resp = responses[step.reqIndex];
    if (resp?.status !== "ok") continue;
    const key = `${step.profile_id}:${step.scenario}`;
    const sorted = [...(resp.result?.weights ?? [])]
      .map((w) => ({
        key: w.key,
        mod: w.mod,
        delta_damage: round1(w.delta_damage ?? 0),
        pct_damage: round1(w.pct_damage ?? 0),
      }))
      .sort((a, b) => b.pct_damage - a.pct_damage);
    offenseWeights[key] = {
      profile_id: step.profile_id,
      scenario: step.scenario,
      base_damage: round1(resp.result?.base_damage ?? 0),
      weights: sorted,
    };
  }

  return {
    schema_version: "0.1",
    default_profile_id,
    profiles,
    build_flags: buildFlags,
    defence_weights: defenceWeights,
    offense_weights: offenseWeights,
    archetype_pools: archetypePools,
  };
}
