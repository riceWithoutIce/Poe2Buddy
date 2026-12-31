import { parsePobItem } from "./parse-item.mjs";

export const SQUIRE_ALLOWED_SLOTS = [
  "Weapon 1",
  "Weapon 2",
  "Helmet",
  "Body Armour",
  "Gloves",
  "Boots",
];

export const MANIFEST_WEAPON_ALLOWED_SLOTS = ["Weapon 1"];

const SLOT_ALIAS_MAP = new Map([
  ["weapon", "Weapon 1"],
  ["weapon 1", "Weapon 1"],
  ["main hand", "Weapon 1"],
  ["mainhand", "Weapon 1"],
  ["offhand", "Weapon 2"],
  ["off-hand", "Weapon 2"],
  ["off hand", "Weapon 2"],
  ["weapon 2", "Weapon 2"],
  ["helm", "Helmet"],
  ["helmet", "Helmet"],
  ["bodyarmour", "Body Armour"],
  ["body armour", "Body Armour"],
  ["body", "Body Armour"],
  ["chest", "Body Armour"],
  ["gloves", "Gloves"],
  ["boots", "Boots"],
]);

const TWO_HANDED_BASE_RE =
  /\b(Quarterstaff|Warstaff|Two Hand|Greathammer|Greatclub|Greataxe|Greatsword|Maul|Halberd|Glaive|Pike|Polearm|Staff|Bow|Crossbow)\b/i;

const SHIELD_BASE_RE = /\b(Shield|Buckler|Focus|Targe|Aegis|Crest|Pavise|Tower)\b/i;

const SQUIRE_SKILL_NAME_RE = /^Summon Squire$/i;
const MANIFEST_WEAPON_RE = /^Manifest Weapon$/i;

const MINION_NAME_HINT_RE =
  /\b(Summon Squire|Raise Zombie|Skeletal|Skeleton|Raging Spirit|Manifest Weapon|Rhoa|Companion|Hellhound|Unearth|Djinn|Spectre|Wolf|Hyena|Beetle|Raven|Swarm|Wardbound|Ancestral Spirit|Living Lightning|Tame Beast)\b/i;

const round1 = (v) => Math.round(Number(v) * 10) / 10;
const round0 = (v) => Math.round(Number(v));

export function normalizeCompanionSlotName(slot) {
  const key = String(slot ?? "").trim().toLowerCase();
  return SLOT_ALIAS_MAP.get(key) ?? String(slot ?? "").trim();
}

function parseRangeAverage(valueStr) {
  const m = String(valueStr ?? "").match(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lo = Number(m[1]);
  const hi = Number(m[2]);
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return { min: lo, max: hi, avg: (lo + hi) / 2 };
}

function parseFirstNumber(valueStr) {
  const m = String(valueStr ?? "").match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

function isTwoHandedWeapon(parsed) {
  if (!parsed) return false;
  const hay = `${parsed.base_type ?? ""} ${parsed.name ?? ""}`;
  return TWO_HANDED_BASE_RE.test(hay);
}

function isShieldItem(parsed) {
  if (!parsed) return false;
  if ((parsed.properties ?? []).some((p) => p.label === "Block Chance")) return true;
  const hay = `${parsed.base_type ?? ""} ${parsed.name ?? ""}`;
  return SHIELD_BASE_RE.test(hay);
}

function extractWeaponOffence(parsed) {
  if (!parsed) return null;
  const props = parsed.properties ?? [];
  let phys = null;
  let eleMin = 0;
  let eleMax = 0;
  let hasEle = false;
  let chaos = null;
  let aps = null;
  let crit = null;
  const damageRanges = {};

  for (const p of props) {
    if (p.label === "Physical Damage") {
      phys = parseRangeAverage(p.value);
      if (phys) damageRanges.physical = [phys.min, phys.max];
    } else if (
      p.label === "Elemental Damage" ||
      p.label === "Fire Damage" ||
      p.label === "Cold Damage" ||
      p.label === "Lightning Damage"
    ) {
      let typeMin = 0;
      let typeMax = 0;
      for (const m of String(p.value ?? "").matchAll(/(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/g)) {
        const lo = Number(m[1]);
        const hi = Number(m[2]);
        eleMin += lo;
        eleMax += hi;
        typeMin += lo;
        typeMax += hi;
        hasEle = true;
      }
      if (typeMax > 0) {
        const key = p.label === "Fire Damage"
          ? "fire"
          : p.label === "Cold Damage"
            ? "cold"
            : p.label === "Lightning Damage"
              ? "lightning"
              : "elemental";
        damageRanges[key] = [typeMin, typeMax];
      }
    } else if (p.label === "Chaos Damage") {
      chaos = parseRangeAverage(p.value);
      if (chaos) damageRanges.chaos = [chaos.min, chaos.max];
    } else if (p.label === "Attacks per Second") {
      aps = parseFirstNumber(p.value);
    } else if (p.label === "Critical Hit Chance") {
      crit = parseFirstNumber(p.value);
    }
  }

  if (!phys && !hasEle && !chaos && aps == null) return null;
  const rate = aps && aps > 0 ? aps : null;
  const physDps = phys && rate ? round1(phys.avg * rate) : null;
  const eleDps = hasEle && rate ? round1(((eleMin + eleMax) / 2) * rate) : null;
  const chaosDps = chaos && rate ? round1(chaos.avg * rate) : null;
  const totalDps = rate
    ? round1((physDps ?? 0) + (eleDps ?? 0) + (chaosDps ?? 0))
    : null;

  return {
    name: parsed.name ?? null,
    base_type: parsed.base_type ?? null,
    two_handed: isTwoHandedWeapon(parsed),
    aps: rate,
    crit_chance: crit,
    phys_dps: physDps,
    ele_dps: eleDps,
    chaos_dps: chaosDps,
    total_weapon_dps: totalDps,
    damage_ranges: damageRanges,
  };
}

function extractSquireGearSynergies(parsedSlots, totalStr) {
  let attackSkillLevelBonus = 0;
  let hasIronWill = false;
  let hasCrownOfEyes = false;
  let gearAttackSpeedInc = 0;
  let rageOnMeleeHit = 0;
  let maxRageBonus = 0;

  for (const [slot, item] of Object.entries(parsedSlots)) {
    if (!item) continue;
    const modLines = [
      ...(item.enchants ?? []),
      ...(item.rune_mods ?? []),
      ...(item.implicits ?? []),
      ...(item.explicits ?? []),
    ].map((m) => String(m?.text ?? m ?? "").trim());

    for (const line of modLines) {
      let m;
      if ((m = line.match(/^\+(\d+)\s+to Level of all (?:Attack|Melee)\s+Skills$/i))) {
        attackSkillLevelBonus += Number(m[1]);
      } else if (/^Iron Will$/i.test(line)) {
        hasIronWill = true;
      } else if (/Increases and Reductions to Spell damage also apply to Attacks/i.test(line)) {
        hasCrownOfEyes = true;
      } else if (slot !== "Weapon 1" && slot !== "Weapon 2" && (m = line.match(/^(\d+)%\s+increased Attack Speed$/i))) {
        gearAttackSpeedInc += Number(m[1]);
      } else if ((m = line.match(/^Gain\s+(\d+)\s+Rage on Melee Hit$/i))) {
        rageOnMeleeHit += Number(m[1]);
      } else if ((m = line.match(/^\+(\d+)\s+to Maximum Rage$/i))) {
        maxRageBonus += Number(m[1]);
      }
    }
  }

  return {
    attack_skill_level_bonus: attackSkillLevelBonus,
    iron_will_crown_of_eyes: hasIronWill && hasCrownOfEyes,
    iron_will_attack_inc_pct: hasIronWill && hasCrownOfEyes && Number.isFinite(totalStr)
      ? Math.floor(totalStr / 2)
      : null,
    gear_attack_speed_inc_pct: gearAttackSpeedInc,
    rage_on_melee_hit: rageOnMeleeHit,
    max_rage_bonus: maxRageBonus,
  };
}

function cleanTreeStat(raw) {
  return String(raw ?? "")
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .trim();
}

/**
 * Extracts companion/minion resistances granted by the player's allocated passive tree
 * plus persistent Presence Auras (Purity of Fire/Ice/Lightning, Enduring Legacy + Inspiring Leader Banners).
 */
export function extractCompanionExternalResistances(buildModel, passiveNodes = null) {
  const nodes = Array.isArray(passiveNodes) && passiveNodes.length
    ? passiveNodes
    : (Array.isArray(buildModel?.passive_tree?.nodes) ? buildModel.passive_tree.nodes : []);
  const tree = { fire: 0, cold: 0, lightning: 0, chaos: 0, sources: [] };
  let auraMagPct = 0;
  let bannerEleResBase = 0;
  let bannerEleResSource = null;

  for (const n of nodes) {
    if (!n?.allocated) continue;
    const rawStats = Array.isArray(n.pob_stats) && n.pob_stats.length ? n.pob_stats : (n.stats ?? []);
    for (const rawStat of rawStats) {
      const stat = cleanTreeStat(rawStat);
      let m;
      if ((m = stat.match(/^(?:Companions|Minions)\s+have\s+\+(\d+)%\s+to all Elemental Resistances$/i))) {
        const v = Number(m[1]);
        tree.fire += v;
        tree.cold += v;
        tree.lightning += v;
        tree.sources.push(`${n.name} (+${v}% Ele)`);
      } else if ((m = stat.match(/^(?:Companions|Minions)\s+have\s+\+(\d+)%\s+to (Fire|Cold|Lightning|Chaos) Resistance$/i))) {
        const v = Number(m[1]);
        const el = m[2].toLowerCase();
        tree[el] += v;
        tree.sources.push(`${n.name} (+${v}% ${m[2]})`);
      } else if ((m = stat.match(/^Aura Skills have (\d+)% increased Magnitudes?$/i))) {
        auraMagPct += Number(m[1]);
      } else if ((m = stat.match(/^Banners also grant \+(\d+)% to all Elemental Resistances/i))) {
        bannerEleResBase += Number(m[1]);
        bannerEleResSource = n.name || "Inspiring Leader";
      }
    }
  }

  // Collect highest explicit item-granted skill levels (e.g. Grim Shackle "Level 18 Purity of Lightning")
  const itemGrantedLevels = new Map();
  const playerSlots = buildModel?.equipment_sets?.[0]?.slots ?? {};
  for (const [slot, rawItem] of Object.entries(playerSlots)) {
    const parsed = parsePobItem(rawItem?.raw_text ?? "", { slot });
    for (const gs of parsed.granted_skills ?? []) {
      const m = String(gs).match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i);
      if (!m) continue;
      const key = m[2].trim().toLowerCase();
      const lv = Number(m[1]);
      if (lv > (itemGrantedLevels.get(key) ?? 0)) itemGrantedLevels.set(key, lv);
    }
  }

  const aura = { fire: 0, cold: 0, lightning: 0, chaos: 0, sources: [] };
  const skillSets = Array.isArray(buildModel?.skill_sets) ? buildModel.skill_sets : [];
  const magMult = 1 + auraMagPct / 100;

  let hasEnduringLegacy = false;
  let hasBannerInEnduring = false;
  const purityApplied = new Set();

  for (const g of skillSets) {
    if (g.enabled === false) continue;
    const actives = g.active_skills?.length ? g.active_skills : (g.active_skill ? [g.active_skill] : []);
    const groupHasEnduring = actives.some((a) => /^Enduring Legacy$/i.test(String(a?.name ?? "")));
    const groupHasBanner = actives.some((a) => /(Defiance|War|Dread) Banner/i.test(String(a?.name ?? "")));
    if (groupHasEnduring) hasEnduringLegacy = true;
    if (groupHasEnduring && groupHasBanner) hasBannerInEnduring = true;

    for (const a of actives) {
      if (a?.enabled === false) continue;
      const name = String(a?.name ?? "").trim();
      const pm = name.match(/^Purity of (Fire|Ice|Lightning)$/i);
      if (pm && !purityApplied.has(name.toLowerCase())) {
        purityApplied.add(name.toLowerCase());
        const el = pm[1].toLowerCase() === "ice" ? "cold" : pm[1].toLowerCase();
        const gemLv = Number(a.level) || 1;
        const trueLv = Math.max(gemLv, itemGrantedLevels.get(name.toLowerCase()) ?? 0);
        // Official PoE2 Purity aura base resistance = 21 + level (act_int.lua: Lv.1=22%, Lv.18=39%, Lv.20=41%)
        const baseVal = 21 + trueLv;
        const effVal = Math.floor(baseVal * magMult);
        aura[el] += effVal;
        aura.sources.push(`${name} Lv.${trueLv} (+${effVal}%)`);
      }
    }
  }

  if (hasEnduringLegacy && hasBannerInEnduring && bannerEleResBase > 0) {
    const effBannerRes = Math.floor(bannerEleResBase * magMult);
    aura.fire += effBannerRes;
    aura.cold += effBannerRes;
    aura.lightning += effBannerRes;
    aura.sources.push(`Enduring Legacy + ${bannerEleResSource} (+${effBannerRes}% Ele)`);
  }

  return {
    tree,
    aura,
    aura_magnitude_pct: auraMagPct,
  };
}

function extractGearAttributeAndDefenceContrib(parsedSlots) {
  const gearAttrs = { str: 0, dex: 0, int: 0 };
  const gearReqs = { level: 0, str: 0, dex: 0, int: 0 };
  const defence = {
    armour: 0,
    evasion: 0,
    energy_shield: 0,
    block: null,
    flat_life: 0,
    fire_res_gear: 0,
    cold_res_gear: 0,
    lightning_res_gear: 0,
    chaos_res_gear: 0,
  };

  for (const [slot, item] of Object.entries(parsedSlots)) {
    if (!item) continue;
    const req = item.requirements ?? {};
    if (Number.isFinite(req.level) && req.level > gearReqs.level) gearReqs.level = req.level;
    if (Number.isFinite(req.str) && req.str > gearReqs.str) gearReqs.str = req.str;
    if (Number.isFinite(req.dex) && req.dex > gearReqs.dex) gearReqs.dex = req.dex;
    if (Number.isFinite(req.int) && req.int > gearReqs.int) gearReqs.int = req.int;

    for (const p of item.properties ?? []) {
      const val = parseFirstNumber(p.value);
      if (val == null) continue;
      if (p.label === "Armour") defence.armour += val;
      else if (p.label === "Evasion") defence.evasion += val;
      else if (p.label === "Energy Shield") defence.energy_shield += val;
      else if (p.label === "Block Chance" && slot === "Weapon 2") defence.block = val;
    }

    const modLines = [
      ...(item.enchants ?? []),
      ...(item.rune_mods ?? []),
      ...(item.implicits ?? []),
      ...(item.explicits ?? []),
    ].map((m) => String(m?.text ?? m ?? ""));

    for (const line of modLines) {
      let m;
      if ((m = line.match(/^([+-]?\d+)\s+to all Attributes$/i))) {
        const v = Number(m[1]);
        gearAttrs.str += v;
        gearAttrs.dex += v;
        gearAttrs.int += v;
      } else if ((m = line.match(/^([+-]?\d+)\s+to Strength and Dexterity$/i))) {
        const v = Number(m[1]);
        gearAttrs.str += v;
        gearAttrs.dex += v;
      } else if ((m = line.match(/^([+-]?\d+)\s+to Strength and Intelligence$/i))) {
        const v = Number(m[1]);
        gearAttrs.str += v;
        gearAttrs.int += v;
      } else if ((m = line.match(/^([+-]?\d+)\s+to Dexterity and Intelligence$/i))) {
        const v = Number(m[1]);
        gearAttrs.dex += v;
        gearAttrs.int += v;
      } else if ((m = line.match(/^([+-]?\d+)\s+to Strength$/i))) {
        gearAttrs.str += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)\s+to Dexterity$/i))) {
        gearAttrs.dex += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)\s+to Intelligence$/i))) {
        gearAttrs.int += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)\s+to maximum Life$/i))) {
        defence.flat_life += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)%\s+to all Elemental Resistances$/i))) {
        const v = Number(m[1]);
        defence.fire_res_gear += v;
        defence.cold_res_gear += v;
        defence.lightning_res_gear += v;
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Fire and Cold Resistances$/i))) {
        const v = Number(m[1]);
        defence.fire_res_gear += v;
        defence.cold_res_gear += v;
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Fire and Lightning Resistances$/i))) {
        const v = Number(m[1]);
        defence.fire_res_gear += v;
        defence.lightning_res_gear += v;
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Cold and Lightning Resistances$/i))) {
        const v = Number(m[1]);
        defence.cold_res_gear += v;
        defence.lightning_res_gear += v;
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Fire Resistance$/i))) {
        defence.fire_res_gear += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Cold Resistance$/i))) {
        defence.cold_res_gear += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Lightning Resistance$/i))) {
        defence.lightning_res_gear += Number(m[1]);
      } else if ((m = line.match(/^([+-]?\d+)%\s+to Chaos Resistance$/i))) {
        defence.chaos_res_gear += Number(m[1]);
      }
    }
  }

  return {
    gear_attributes: gearAttrs,
    requirements: {
      level: gearReqs.level || null,
      str: gearReqs.str || null,
      dex: gearReqs.dex || null,
      int: gearReqs.int || null,
    },
    defence: {
      armour: round0(defence.armour),
      evasion: round0(defence.evasion),
      energy_shield: round0(defence.energy_shield),
      block: defence.block,
      flat_life: round0(defence.flat_life),
      fire_res_gear: defence.fire_res_gear,
      cold_res_gear: defence.cold_res_gear,
      lightning_res_gear: defence.lightning_res_gear,
      chaos_res_gear: defence.chaos_res_gear,
    },
  };
}

function computeSquireGemAttributeBonus(skillGroup) {
  const bonus = { str: 0, dex: 0, int: 0, counted_gems: 0 };
  if (!skillGroup) return bonus;
  const allGems = [...(skillGroup.active_skills ?? []), ...(skillGroup.supports ?? [])];
  for (const gem of allGems) {
    if (gem.enabled === false) continue;
    if (SQUIRE_SKILL_NAME_RE.test(String(gem.name ?? ""))) continue;
    const hasStr = Number(gem.req_str_weight) > 0;
    const hasDex = Number(gem.req_dex_weight) > 0;
    const hasInt = Number(gem.req_int_weight) > 0;
    const count = Number(hasStr) + Number(hasDex) + Number(hasInt);
    if (count === 0) continue;
    bonus.counted_gems += 1;
    const perAttr = count === 1 ? 50 : 25;
    if (hasStr) bonus.str += perAttr;
    if (hasDex) bonus.dex += perAttr;
    if (hasInt) bonus.int += perAttr;
  }
  return bonus;
}

function resolveRawSlotMap(rawContainer) {
  if (!rawContainer || typeof rawContainer !== "object") return null;
  if (rawContainer.slots && typeof rawContainer.slots === "object") return rawContainer.slots;
  if (rawContainer.squire?.slots && typeof rawContainer.squire.slots === "object") {
    return rawContainer.squire.slots;
  }
  if (rawContainer.squire && typeof rawContainer.squire === "object") {
    return rawContainer.squire;
  }
  return rawContainer;
}

function normalizeSlotInput(rawSlots, allowedSlots, diagnostics, companionId) {
  const normalized = {};
  const parsed = {};
  if (!rawSlots || typeof rawSlots !== "object") return { slots: normalized, parsed };

  for (const [rawSlotKey, entry] of Object.entries(rawSlots)) {
    if (!entry) continue;
    const slot = normalizeCompanionSlotName(rawSlotKey);
    const rawText = typeof entry === "string"
      ? entry
      : String(entry.raw_text ?? entry.raw ?? "");
    if (!rawText.trim()) continue;
    if (!allowedSlots.includes(slot)) {
      diagnostics.push({
        severity: "warning",
        code: "companion_slot_disallowed",
        message: `Slot ${slot} is not allowed for ${companionId}`,
        path: `companions.${companionId}.slots.${slot}`,
        details: { companion_id: companionId, slot },
      });
      continue;
    }
    const meta = typeof entry === "object" ? entry : {};
    const parsedItem = parsePobItem(rawText, {
      slot,
      rarity: meta.rarity,
      display_name: meta.display_name ?? meta.name ?? meta.title,
      base_type: meta.base_type ?? meta.base_name,
    });
    normalized[slot] = {
      item_id: meta.item_id ?? `companion:${companionId}:${slot.toLowerCase().replaceAll(" ", "-")}`,
      slot,
      raw_text: rawText,
      rarity: parsedItem.rarity,
      display_name: parsedItem.name,
      base_type: parsedItem.base_type,
      item_type: meta.item_type ?? meta.type ?? null,
      active: meta.active !== false,
      source_status: "parsed",
    };
    parsed[slot] = parsedItem;
  }
  return { slots: normalized, parsed };
}

function findSquireItemSet(itemSets, squireGem) {
  if (!Array.isArray(itemSets) || itemSets.length <= 1) return null;
  const linkedId = squireGem?.skill_minion_item_set;
  if (linkedId != null) {
    const byId = itemSets.find((s) => String(s.id) === String(linkedId) && !s.active);
    if (byId) return byId;
  }
  return itemSets.find((s) => !s.active && /squire|侍从|侍從/i.test(String(s.title ?? ""))) ?? null;
}

function findMinionSkillCalculations(skillCalculations, groupIndex) {
  const list = Array.isArray(skillCalculations) ? skillCalculations : [];
  const matches = list.filter(
    (sc) => Number(sc.group_index) === Number(groupIndex) && sc.minion_metrics
  );
  if (!matches.length) return { primary: null, by_scenario: {} };
  const byScenario = {};
  for (const sc of matches) {
    const key = String(sc.scenario ?? "mapping").toLowerCase();
    byScenario[key] = sc.minion_metrics;
  }
  const primary = byScenario.mapping ?? matches[0].minion_metrics;
  return { primary, by_scenario: byScenario };
}

function isMinionOrCompanionGroup(group, skillCalcs) {
  if (!group || group.enabled === false) return null;
  const actives = group.active_skills?.length
    ? group.active_skills
    : (group.active_skill?.name ? [group.active_skill] : []);
  if (!actives.length) return null;

  const squireGem = actives.find(
    (a) => a.id === "SquireCompanionPlayer" || SQUIRE_SKILL_NAME_RE.test(String(a.name ?? ""))
  );
  if (squireGem) {
    return { kind: "squire", gem: squireGem };
  }

  const calcMatch = findMinionSkillCalculations(skillCalcs, group.index);
  const flaggedGem = actives.find(
    (a) => a.is_companion === true || a.is_minion === true || MINION_NAME_HINT_RE.test(String(a.name ?? ""))
  );
  if (flaggedGem || calcMatch.primary) {
    const gem = flaggedGem ?? actives[0];
    const kind = gem.is_companion === true
      ? "companion"
      : (MANIFEST_WEAPON_RE.test(String(gem.name ?? "")) ? "manifest_weapon" : "minion");
    return { kind, gem };
  }
  return null;
}

/**
 * Extracts and normalizes all Companions (such as Knight's Summon Squire) and Minions
 * from a BuildModel, optional multi-ItemSet PoB2 snapshot, and optional external companion item supplement.
 */
export function buildCompanionsModel({
  buildModel,
  snapshot = {},
  companionItems = null,
  passiveNodes = null,
} = {}) {
  const companions = [];
  const diagnostics = [];

  const skills = Array.isArray(buildModel?.skill_sets) ? buildModel.skill_sets : [];
  const skillCalcs = Array.isArray(buildModel?.skill_calculations) ? buildModel.skill_calculations : [];
  const nodes = Array.isArray(passiveNodes) && passiveNodes.length
    ? passiveNodes
    : (Array.isArray(buildModel?.passive_tree?.nodes) ? buildModel.passive_tree.nodes : []);
  const itemSets = Array.isArray(snapshot?.item_sets) ? snapshot.item_sets : [];
  const playerChar = buildModel?.character ?? {};
  const playerLevel = Number.isFinite(playerChar.level) ? playerChar.level : null;
  const playerStr = Number.isFinite(playerChar.attributes?.strength) ? playerChar.attributes.strength : null;
  const playerDex = Number.isFinite(playerChar.attributes?.dexterity) ? playerChar.attributes.dexterity : null;

  const allocatedNodeNames = new Set(
    nodes.filter((n) => n?.allocated && n?.name).map((n) => String(n.name).toLowerCase())
  );
  const hasSturdyAlly = allocatedNodeNames.has("sturdy ally");
  const hasTandemAssault = allocatedNodeNames.has("tandem assault");

  const mainCalcMinion = buildModel?.calculations?.[0]?.metrics?.minion_metrics ?? null;
  const mainGroupIdx = skills.find((g) => g.is_main)?.index ?? null;

  for (const group of skills) {
    const detected = isMinionOrCompanionGroup(group, skillCalcs);
    if (!detected) continue;

    const { kind, gem } = detected;
    const companionId = kind === "squire" ? "companion:squire" : `minion:group:${group.index}`;
    const skillNames = (group.active_skills ?? []).map((a) => a.name).filter(Boolean);
    const supportNames = (group.supports ?? []).map((s) => s.name).filter(Boolean);

    if (kind === "squire") {
      const gemLevel = Number.isFinite(gem.level) ? gem.level : 20;
      const gemQuality = Number.isFinite(gem.quality) ? gem.quality : 0;
      const squireLevel = playerLevel != null ? Math.max(1, playerLevel - 1) : null;

      // Resolve Squire 6-slot equipment: explicit supplement > PoB2 named/linked ItemSet > missing.
      let rawSlotMap = null;
      let equipmentSource = "missing";
      const supplementMap = resolveRawSlotMap(companionItems);
      if (supplementMap && Object.keys(supplementMap).length > 0) {
        rawSlotMap = supplementMap;
        equipmentSource = "supplement";
      } else {
        const matchedSet = findSquireItemSet(itemSets, gem);
        if (matchedSet && matchedSet.item_details && Object.keys(matchedSet.item_details).length > 0) {
          rawSlotMap = matchedSet.item_details;
          equipmentSource = "pob2_item_set";
        }
      }

      const { slots, parsed } = normalizeSlotInput(rawSlotMap, SQUIRE_ALLOWED_SLOTS, diagnostics, companionId);
      const equippedCount = Object.keys(slots).length;
      if (equippedCount === 0) equipmentSource = "missing";

      const baseAllAttr = gemLevel * 6 + gemQuality;
      const gemAttrBonus = computeSquireGemAttributeBonus(group);
      const inheritedStr = hasSturdyAlly && playerStr != null ? playerStr : 0;
      const inheritedDex = hasTandemAssault && playerDex != null ? playerDex : 0;
      const gearExtract = extractGearAttributeAndDefenceContrib(parsed);
      const extRes = extractCompanionExternalResistances(buildModel, passiveNodes);

      const rawFireRes = 30 + gearExtract.defence.fire_res_gear + extRes.tree.fire + extRes.aura.fire;
      const rawColdRes = 30 + gearExtract.defence.cold_res_gear + extRes.tree.cold + extRes.aura.cold;
      const rawLightRes = 30 + gearExtract.defence.lightning_res_gear + extRes.tree.lightning + extRes.aura.lightning;
      const rawChaosRes = gearExtract.defence.chaos_res_gear + extRes.tree.chaos + extRes.aura.chaos;

      const totalStr = baseAllAttr + gemAttrBonus.str + inheritedStr + gearExtract.gear_attributes.str;
      const totalDex = baseAllAttr + gemAttrBonus.dex + inheritedDex + gearExtract.gear_attributes.dex;
      const totalInt = baseAllAttr + gemAttrBonus.int + gearExtract.gear_attributes.int;

      const weaponOffence = extractWeaponOffence(parsed["Weapon 1"]);
      const offhandDisabledBy2h = Boolean(weaponOffence?.two_handed && !slots["Weapon 2"]);
      const gearSynergies = extractSquireGearSynergies(parsed, totalStr);

      // Squire-specific actionable diagnostics
      if (equipmentSource === "missing") {
        diagnostics.push({
          severity: "info",
          code: "squire_equipment_missing",
          message: "Squire equipment is not included in PoB2 v0.26.0 XML export",
          path: "companions.squire.slots",
          details: { companion_id: companionId, allowed_slots: SQUIRE_ALLOWED_SLOTS },
        });
      }

      diagnostics.push({
        severity: "needs_review",
        code: "squire_pob2_unmodeled",
        message: "PoB2 v0.26.0 does not yet calculate Summon Squire actual DPS or EHP",
        path: "companions.squire.metrics",
        details: { companion_id: companionId, engine: "PathOfBuilding-PoE2 v0.26.0" },
      });

      const reqs = gearExtract.requirements;
      if (squireLevel != null && reqs.level != null && squireLevel < reqs.level) {
        diagnostics.push({
          severity: "error",
          code: "squire_level_insufficient",
          message: `Squire level (${squireLevel}) is below equipped item requirement (${reqs.level})`,
          path: "companions.squire.level",
          details: { current: squireLevel, required: reqs.level },
        });
      }
      for (const [attr, cur, req] of [
        ["strength", totalStr, reqs.str],
        ["dexterity", totalDex, reqs.dex],
        ["intelligence", totalInt, reqs.int],
      ]) {
        if (req != null && cur < req) {
          diagnostics.push({
            severity: "error",
            code: "squire_attribute_insufficient",
            message: `Squire ${attr} (${cur}) is below equipped item requirement (${req})`,
            path: `companions.squire.attributes.${attr}`,
            details: { attribute: attr, current: cur, required: req },
          });
        }
      }

      if (parsed["Weapon 2"] && isShieldItem(parsed["Weapon 2"])) {
        diagnostics.push({
          severity: "warning",
          code: "squire_offhand_shield_ai_risk",
          message: "Equipping a Shield in Squire Off-Hand may cause AI to pause attacks to block",
          path: "companions.squire.slots.Weapon 2",
          details: { item: parsed["Weapon 2"].name },
        });
      }

      const ignoredGrantedSkills = [];
      for (const [slot, item] of Object.entries(parsed)) {
        for (const gs of item.granted_skills ?? []) {
          const skillTitle = String(gs).replace(/^Grants Skill:\s*/i, "").trim();
          if (/block|parry/i.test(skillTitle)) continue;
          ignoredGrantedSkills.push({ slot, item: item.name, skill: skillTitle });
          diagnostics.push({
            severity: "info",
            code: "squire_item_granted_skill_ignored",
            message: `Squire cannot use item-granted skill ${skillTitle} from ${item.name} (${slot})`,
            path: `companions.squire.slots.${slot}`,
            details: { slot, item: item.name, skill: skillTitle },
          });
        }
      }

      companions.push({
        id: companionId,
        kind: "squire",
        name: "Summon Squire",
        skill_group_index: group.index,
        skill_group_id: group.id,
        gem_level: gemLevel,
        gem_quality: gemQuality,
        level: squireLevel,
        limit: 1,
        engine_status: "unmodeled_in_pob2",
        can_equip: true,
        allowed_slots: SQUIRE_ALLOWED_SLOTS,
        equipment_source: equipmentSource,
        equipped_count: equippedCount,
        offhand_disabled_by_2h: offhandDisabledBy2h,
        slots,
        skills: {
          active_skills: skillNames,
          supports: supportNames,
        },
        attributes: {
          strength: totalStr,
          dexterity: totalDex,
          intelligence: totalInt,
          requirements: reqs,
          breakdown: {
            base_all: baseAllAttr,
            gem_bonus: gemAttrBonus,
            inherited: {
              str: inheritedStr,
              dex: inheritedDex,
              int: 0,
              sources: [
                ...(hasSturdyAlly ? ["Sturdy Ally"] : []),
                ...(hasTandemAssault ? ["Tandem Assault"] : []),
              ],
            },
            gear: gearExtract.gear_attributes,
          },
        },
        offence: {
          weapon: weaponOffence,
          synergies: gearSynergies,
          engine_dps: null,
          status: "needs_review",
        },
        defences: {
          armour_gear: gearExtract.defence.armour,
          evasion_gear: gearExtract.defence.evasion,
          energy_shield_gear: gearExtract.defence.energy_shield,
          block: gearExtract.defence.block,
          flat_life_gear: gearExtract.defence.flat_life,
          base_ele_res: 30,
          fire_resistance: Math.min(75, rawFireRes),
          cold_resistance: Math.min(75, rawColdRes),
          lightning_resistance: Math.min(75, rawLightRes),
          chaos_resistance: Math.min(75, rawChaosRes),
          fire_resistance_uncapped: rawFireRes,
          cold_resistance_uncapped: rawColdRes,
          lightning_resistance_uncapped: rawLightRes,
          chaos_resistance_uncapped: rawChaosRes,
          resistance_breakdown: {
            base: { fire: 30, cold: 30, lightning: 30, chaos: 0 },
            gear: {
              fire: gearExtract.defence.fire_res_gear,
              cold: gearExtract.defence.cold_res_gear,
              lightning: gearExtract.defence.lightning_res_gear,
              chaos: gearExtract.defence.chaos_res_gear,
            },
            tree: extRes.tree,
            aura: extRes.aura,
          },
          less_damage_taken_pct: 80,
          engine_life: null,
          engine_ehp: null,
        },
        rules: {
          level_rule: "player_level_minus_1",
          less_damage_taken_pct: 80,
          more_damage_per_skill_8s_pct: 20,
          base_ele_res_pct: 30,
          allowed_skill_types: ["Melee", "Warcry", "Mark"],
          ignores_item_granted_skills: true,
          ignored_granted_skills: ignoredGrantedSkills,
        },
      });
      continue;
    }

    // Standard PoB2-modeled Minion or Companion skill
    const calcLookup = findMinionSkillCalculations(skillCalcs, group.index);
    const primaryMinion = calcLookup.primary ?? (group.index === mainGroupIdx ? mainCalcMinion : null);
    const isManifest = kind === "manifest_weapon";
    let minionSlots = {};
    let equipmentSource = "none";
    if (isManifest) {
      const linkedSetId = gem.skill_minion_item_set;
      const linkedSet = linkedSetId != null
        ? itemSets.find((s) => String(s.id) === String(linkedSetId))
        : null;
      const w1Raw = linkedSet?.item_details?.["Weapon 1"]
        ?? buildModel?.equipment_sets?.[0]?.slots?.["Weapon 1"]
        ?? null;
      if (w1Raw) {
        const res = normalizeSlotInput({ "Weapon 1": w1Raw }, MANIFEST_WEAPON_ALLOWED_SLOTS, diagnostics, companionId);
        minionSlots = res.slots;
        equipmentSource = linkedSet ? "pob2_item_set" : "player_weapon_1";
      }
    }

    companions.push({
      id: companionId,
      kind,
      name: primaryMinion?.name ?? gem.name ?? "Minion",
      skill_name: gem.name ?? null,
      minion_type: primaryMinion?.type ?? gem.skill_minion ?? null,
      skill_group_index: group.index,
      skill_group_id: group.id,
      gem_level: Number.isFinite(gem.level) ? gem.level : null,
      gem_quality: Number.isFinite(gem.quality) ? gem.quality : null,
      level: primaryMinion?.level ?? null,
      limit: primaryMinion?.limit ?? null,
      engine_status: primaryMinion ? "pob2_calculated" : "partial",
      can_equip: isManifest,
      allowed_slots: isManifest ? MANIFEST_WEAPON_ALLOWED_SLOTS : [],
      equipment_source: equipmentSource,
      equipped_count: Object.keys(minionSlots).length,
      offhand_disabled_by_2h: false,
      slots: minionSlots,
      skills: {
        active_skills: skillNames,
        supports: supportNames,
      },
      metrics: primaryMinion ?? null,
      metrics_by_scenario: calcLookup.by_scenario,
    });
  }

  // Sort Squire first, then modeled minions with higher DPS, then by group index
  companions.sort((a, b) => {
    const aRank = a.kind === "squire" ? 0 : 1;
    const bRank = b.kind === "squire" ? 0 : 1;
    if (aRank !== bRank) return aRank - bRank;
    const aDps = Number(a.metrics?.damage ?? 0);
    const bDps = Number(b.metrics?.damage ?? 0);
    if (aDps !== bDps) return bDps - aDps;
    return (a.skill_group_index ?? 0) - (b.skill_group_index ?? 0);
  });

  return { companions, diagnostics };
}
