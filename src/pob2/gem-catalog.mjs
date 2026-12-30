import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

/**
 * Lightweight offline reader for PoB2 `Data/Gems.lua` and `Data/Skills/*.lua`.
 * Extracts gem tags, attribute color, tier, family, weapon requirements,
 * description, cast time, cooldown, cost multiplier, and Spirit reservation.
 */

function unescapeLuaString(str) {
  return String(str ?? "")
    .replace(/\\n/g, "\n")
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, "\\");
}

function parseGemsLua(luaText) {
  const byName = new Map();
  const blockRe = /\t\["([^"]+)"\]\s*=\s*\{([\s\S]*?)\n\t\},/g;
  for (const match of luaText.matchAll(blockRe)) {
    const body = match[2];
    const name = body.match(/\bname\s*=\s*"([^"]+)"/)?.[1];
    if (!name) continue;
    const entry = {
      name,
      game_id: body.match(/\bgameId\s*=\s*"([^"]+)"/)?.[1] ?? null,
      granted_effect_id: body.match(/\bgrantedEffectId\s*=\s*"([^"]+)"/)?.[1] ?? null,
      alt_effect_id: body.match(/\badditionalGrantedEffectId1\s*=\s*"([^"]+)"/)?.[1] ?? null,
      gem_type: body.match(/\bgemType\s*=\s*"([^"]+)"/)?.[1] ?? null,
      gem_family: body.match(/\bgemFamily\s*=\s*"([^"]+)"/)?.[1] ?? null,
      tag_string: body.match(/\btagString\s*=\s*"([^"]*)"/)?.[1] ?? "",
      weapon_req: body.match(/\bweaponRequirements\s*=\s*"([^"]+)"/)?.[1] ?? null,
      tier: Number(body.match(/\bTier\s*=\s*(\d+)/)?.[1] ?? 0) || null,
      req_str: Number(body.match(/\breqStr\s*=\s*(\d+)/)?.[1] ?? 0),
      req_dex: Number(body.match(/\breqDex\s*=\s*(\d+)/)?.[1] ?? 0),
      req_int: Number(body.match(/\breqInt\s*=\s*(\d+)/)?.[1] ?? 0),
      is_support: /\bsupport\s*=\s*true\b/.test(body),
    };
    if (!byName.has(name.toLowerCase())) {
      byName.set(name.toLowerCase(), entry);
    }
  }
  return byName;
}

function parseSkillFile(luaText, byEffectId, bySkillName) {
  const parts = luaText.split(/\nskills\["/);
  for (let i = 1; i < parts.length; i += 1) {
    const chunk = parts[i];
    const idEnd = chunk.indexOf('"]');
    if (idEnd < 0) continue;
    const effectId = chunk.slice(0, idEnd);
    const body = chunk.slice(idEnd + 2);
    const name = body.match(/\bname\s*=\s*"([^"]+)"/)?.[1] ?? null;
    const descMatch = body.match(/\bdescription\s*=\s*"((?:[^"\\]|\\.)*)"/);
    const description = descMatch ? unescapeLuaString(descMatch[1]) : null;
    const color = Number(body.match(/\bcolor\s*=\s*(\d+)/)?.[1] ?? 0) || null;
    const castTime = body.match(/\bcastTime\s*=\s*([\d.]+)/)?.[1];
    const isSupport = /\bsupport\s*=\s*true\b/.test(body.slice(0, 600));

    // Read level stats from `levels = { ... }` block (covers levels 1..40)
    const levelsIdx = body.indexOf("\tlevels = {");
    const levelsEnd = levelsIdx >= 0 ? body.indexOf("\n\t},", levelsIdx) : -1;
    const levelsSlice = levelsIdx >= 0
      ? body.slice(levelsIdx, levelsEnd > levelsIdx ? levelsEnd + 4 : levelsIdx + 4800)
      : "";
    const manaMultMatch = levelsSlice.match(/\bmanaMultiplier\s*=\s*(-?\d+)/);
    const spiritFlatMatch = levelsSlice.match(/\bspiritReservationFlat\s*=\s*(\d+)/);
    const cooldownMatch = levelsSlice.match(/\bcooldown\s*=\s*([\d.]+)/);
    const critMatch = levelsSlice.match(/\bcritChance\s*=\s*([\d.]+)/);
    const levelCosts = {};
    const levelMultipliers = {};
    const levelAddAttackTimes = {};
    for (const row of levelsSlice.matchAll(/\[(\d+)\]\s*=\s*\{([^\n]*)\}/g)) {
      const lv = Number(row[1]);
      const line = row[2];
      const cm = line.match(/cost\s*=\s*\{\s*Mana\s*=\s*(\d+)/);
      if (cm) levelCosts[lv] = Number(cm[1]);
      const bm = line.match(/\bbaseMultiplier\s*=\s*([\d.]+)/);
      if (bm) levelMultipliers[lv] = Number(bm[1]);
      const at = line.match(/\badditionalAttackTime\s*=\s*([\d.]+)/);
      if (at) levelAddAttackTimes[lv] = Number(at[1]);
    }

    const record = {
      effect_id: effectId,
      name,
      description,
      color,
      is_support: isSupport,
      cast_time: castTime != null ? Number(castTime) : null,
      cost_multiplier: manaMultMatch ? 100 + Number(manaMultMatch[1]) : null,
      spirit_reservation: spiritFlatMatch ? Number(spiritFlatMatch[1]) : null,
      cooldown: cooldownMatch ? Number(cooldownMatch[1]) : null,
      crit_chance: critMatch ? Number(critMatch[1]) : null,
      level_costs: levelCosts,
      level_multipliers: levelMultipliers,
      level_add_attack_times: levelAddAttackTimes,
    };

    byEffectId.set(effectId, record);
    if (name && !bySkillName.has(name.toLowerCase())) {
      bySkillName.set(name.toLowerCase(), record);
    }
  }
}

export async function loadPob2GemCatalog(pob2Dir) {
  const gemsPath = resolve(pob2Dir, "Data/Gems.lua");
  if (!existsSync(gemsPath)) {
    return { lookup: () => null };
  }
  const gemsByName = parseGemsLua(await readFile(gemsPath, "utf8"));
  const byEffectId = new Map();
  const bySkillName = new Map();

  const skillFiles = [
    "Data/Skills/act_str.lua",
    "Data/Skills/act_dex.lua",
    "Data/Skills/act_int.lua",
    "Data/Skills/sup_str.lua",
    "Data/Skills/sup_dex.lua",
    "Data/Skills/sup_int.lua",
    "Data/Skills/other.lua",
  ];
  for (const rel of skillFiles) {
    const p = resolve(pob2Dir, rel);
    if (!existsSync(p)) continue;
    parseSkillFile(await readFile(p, "utf8"), byEffectId, bySkillName);
  }

  return {
    lookup(name, level = null) {
      if (!name) return null;
      const key = String(name).trim().toLowerCase();
      const gem = gemsByName.get(key) ?? null;
      const skill =
        (gem?.granted_effect_id && byEffectId.get(gem.granted_effect_id)) ||
        (gem?.alt_effect_id && byEffectId.get(gem.alt_effect_id)) ||
        bySkillName.get(key) ||
        null;
      if (!gem && !skill) return null;

      // Prefer primary effect description, fall back to alternate effect (e.g. Banner active vs reservation)
      const altSkill = gem?.alt_effect_id ? byEffectId.get(gem.alt_effect_id) : null;
      const description = skill?.description || altSkill?.description || null;
      const spiritReservation = skill?.spirit_reservation ?? altSkill?.spirit_reservation ?? null;
      const costMultiplier = skill?.cost_multiplier ?? altSkill?.cost_multiplier ?? null;
      const cooldown = skill?.cooldown ?? altSkill?.cooldown ?? null;
      const castTime = skill?.cast_time ?? altSkill?.cast_time ?? null;
      const critChance = skill?.crit_chance ?? altSkill?.crit_chance ?? null;
      const manaCost = level != null
        ? (skill?.level_costs?.[Number(level)] ?? altSkill?.level_costs?.[Number(level)] ?? null)
        : null;
      const baseMult = level != null
        ? (skill?.level_multipliers?.[Number(level)] ?? altSkill?.level_multipliers?.[Number(level)] ?? null)
        : null;
      const addAttackTime = level != null
        ? (skill?.level_add_attack_times?.[Number(level)] ?? altSkill?.level_add_attack_times?.[Number(level)] ?? null)
        : null;

      const colorNum = skill?.color ?? altSkill?.color ?? null;
      const attrColor = colorNum === 1 ? "str" : colorNum === 2 ? "dex" : colorNum === 3 ? "int" : "meta";

      return {
        name: gem?.name ?? skill?.name ?? name,
        is_support: Boolean(gem?.is_support ?? skill?.is_support),
        gem_type: gem?.gem_type ?? null,
        gem_family: gem?.gem_family ?? null,
        tags: gem?.tag_string ? gem.tag_string.split(",").map((t) => t.trim()).filter(Boolean) : [],
        weapon_req: gem?.weapon_req ?? null,
        tier: gem?.tier ?? null,
        attr_color: attrColor,
        cast_time: castTime,
        cooldown,
        crit_chance: critChance,
        cost_multiplier: costMultiplier,
        spirit_reservation: spiritReservation,
        mana_cost: manaCost,
        base_multiplier_pct: baseMult != null ? Math.round(baseMult * 100) : null,
        additional_attack_time: addAttackTime,
        description,
      };
    },
  };
}
