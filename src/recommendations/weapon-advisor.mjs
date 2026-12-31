import { buildPoe2dbUrl, buildTrade2ItemSearchUrl } from "./poe2db-links.mjs";
import { formatEconomyPrice, lookupNinjaPrice } from "./poe-ninja-economy.mjs";

function getItemModLines(item) {
  if (!item) return [];
  const out = [];
  for (const m of item.rune_mods ?? []) if (m?.text) out.push(m.text);
  for (const m of item.enchants ?? []) if (m?.text) out.push(m.text);
  for (const m of item.implicits ?? []) if (m?.text) out.push(m.text);
  for (const m of item.explicits ?? []) if (m?.text) out.push(m.text);
  return out;
}

function enrichMaterials(names, economy, lang) {
  return (names ?? []).map((name) => {
    const ninja = lookupNinjaPrice(economy, name);
    const fmt = formatEconomyPrice(ninja);
    return {
      name,
      price_label: fmt.label,
      poe2db_url: buildPoe2dbUrl(name, lang),
    };
  });
}

function auditAffixSpecs(specs, modLines) {
  return specs.map((spec) => {
    const hitLine = modLines.find((line) => spec.match.test(line)) ?? null;
    return {
      tier: spec.tier,
      label_key: spec.label_key,
      status: hitLine ? "hit" : "missing",
      matched_line: hitLine,
    };
  });
}

function detectDeadMods(deadRules, modLines) {
  const found = [];
  for (const line of modLines) {
    for (const rule of deadRules) {
      if (rule.match.test(line)) {
        found.push({ line, note_key: rule.note_key });
        break;
      }
    }
  }
  return found;
}

const ROLE_CONFIGS = {
  companion_melee_carry: {
    title_key: "wepRoleSquireMeleeTitle",
    subtitle_key: "wepRoleSquireMeleeSub",
    avoid_key: "wepAvoidSquireIncDmg",
    bases: [
      { name: "Bolting Quarterstaff", note_key: "wepBaseBoltingQs" },
      { name: "Slicing Quarterstaff", note_key: "wepBaseSlicingQs" },
      { name: "Crackling Quarterstaff", note_key: "wepBaseCracklingQs" },
    ],
    prefixes: [
      { tier: "T0", label_key: "wepAffLocalPhysPct", match: /\d+% increased Physical Damage/i },
      { tier: "T0", label_key: "wepAffFlatPhysOrEle", match: /Adds \d+ to \d+ (?:Physical|Cold|Lightning|Fire) Damage/i },
      { tier: "T1", label_key: "wepAffElemPenOrExtra", match: /Penetrate \d+% .*Resistance|Gain \d+% of Damage as Extra/i },
    ],
    suffixes: [
      { tier: "T0", label_key: "wepAffMeleeLevels", match: /\+\d+ to Level of all (?:Melee|Attack) Skills/i },
      { tier: "T0", label_key: "wepAffLocalAttackSpeed", match: /\d+% increased Attack Speed/i },
      { tier: "T1", label_key: "wepAffLocalCritOrBonus", match: /Critical Hit Chance|Critical Damage Bonus/i },
    ],
    dead_rules: [
      { match: /Gain \d+ Mana per enemy killed|Leeches .* as Mana|Mana Regeneration/i, note_key: "wepDeadSquireMana" },
      { match: /increased Elemental Damage with Attacks/i, note_key: "wepDeadSquireDilutedInc" },
    ],
    augments: [
      { name: "Saqawal's Rune of the Sky", note_key: "advRuneSkyReason" },
      { name: "Idol of the Sycophant", note_key: "wepAugSycophantNote" },
      { name: "Greater Iron Rune", note_key: "advRuneIronReason" },
    ],
    crafting: {
      ilvl_req: 81,
      title_key: "craftSquireQsTitle",
      stop_rule_key: "craftSquireQsStop",
      steps: [
        {
          step: 1,
          title_key: "craftStepBaseQualTitle",
          detail_key: "craftSquireQsStep1",
          materials: ["Blacksmith's Whetstone", "Artificer's Orb"],
        },
        {
          step: 2,
          title_key: "craftStepMagicStartTitle",
          detail_key: "craftSquireQsStep2",
          materials: ["Orb of Transmutation", "Orb of Augmentation", "Essence of Battle", "Essence of Electricity"],
        },
        {
          step: 3,
          title_key: "craftStepRegalFractureTitle",
          detail_key: "craftSquireQsStep3",
          materials: ["Regal Orb", "Fracturing Orb"],
        },
        {
          step: 4,
          title_key: "craftStepExaltOmenTitle",
          detail_key: "craftSquireQsStep4",
          materials: ["Exalted Orb", "Chaos Orb", "Omen of Whittling"],
        },
        {
          step: 5,
          title_key: "craftStepDesecrateSocketTitle",
          detail_key: "craftSquireQsStep5",
          materials: ["Saqawal's Rune of the Sky", "Idol of the Sycophant", "Vaal Orb"],
        },
      ],
    },
  },

  player_presence_sceptre: {
    title_key: "wepRolePresenceSceptreTitle",
    subtitle_key: "wepRolePresenceSceptreSub",
    avoid_key: "wepAvoidPlayerSelfDmg",
    bases: [
      { name: "Omen Sceptre", note_key: "wepBaseOmenSceptre" },
      { name: "Shrine Sceptre", note_key: "wepBaseShrineSceptre" },
      { name: "Chronal Sceptre", note_key: "wepBaseChronalSceptre" },
    ],
    prefixes: [
      { tier: "T0", label_key: "wepAffSpiritPct", match: /\d+% increased Spirit|\+\d+ to Spirit/i },
      { tier: "T0", label_key: "wepAffAllyFlatDmg", match: /Allies in your Presence deal \d+ to \d+ added Attack/i },
      { tier: "T1", label_key: "wepAffAllyIncDmg", match: /Allies in your Presence deal \d+% increased Damage/i },
    ],
    suffixes: [
      { tier: "T0", label_key: "wepAffAllyAttackSpeed", match: /Allies in your Presence have \d+% increased Attack Speed/i },
      { tier: "T0", label_key: "wepAffStrength", match: /\+\d+ to Strength|\+\d+ to all Attributes/i },
      { tier: "T1", label_key: "wepAffPresenceOrAllyCrit", match: /Presence Area of Effect|Allies in your Presence have \d+% increased Critical/i },
    ],
    dead_rules: [
      { match: /Minions have \d+% increased maximum Life/i, note_key: "wepDeadSceptreMinionLife" },
      { match: /Mana Regeneration|Gain \d+ Mana per enemy killed/i, note_key: "wepDeadGenericMana" },
    ],
    augments: [
      { name: "Snake Idol", note_key: "advRuneSnakeIdolReason" },
      { name: "Perfect Robust Rune", note_key: "advRuneRobustReason" },
    ],
    crafting: {
      ilvl_req: 80,
      title_key: "craftSceptreTitle",
      stop_rule_key: "craftSceptreStop",
      steps: [
        {
          step: 1,
          title_key: "craftStepBaseQualTitle",
          detail_key: "craftSceptreStep1",
          materials: ["Artificer's Orb"],
        },
        {
          step: 2,
          title_key: "craftStepMagicStartTitle",
          detail_key: "craftSceptreStep2",
          materials: ["Orb of Transmutation", "Orb of Augmentation", "Essence of Command"],
        },
        {
          step: 3,
          title_key: "craftStepRegalFractureTitle",
          detail_key: "craftSceptreStep3",
          materials: ["Regal Orb", "Fracturing Orb"],
        },
        {
          step: 4,
          title_key: "craftStepExaltOmenTitle",
          detail_key: "craftSceptreStep4",
          materials: ["Exalted Orb", "Chaos Orb", "Omen of Whittling"],
        },
        {
          step: 5,
          title_key: "craftStepSocketFinishTitle",
          detail_key: "craftSceptreStep5",
          materials: ["Snake Idol"],
        },
      ],
    },
  },

  player_tank_shield: {
    title_key: "wepRoleTankShieldTitle",
    subtitle_key: "wepRoleTankShieldSub",
    avoid_key: "wepAvoidShieldLowBase",
    bases: [
      { name: "Tawhoan Tower Shield", note_key: "wepBaseTawhoanShield" },
      { name: "Svalinn", note_key: "advGearSvalinnReason" },
    ],
    prefixes: [
      { tier: "T0", label_key: "wepAffMaxLife", match: /\+\d+ to maximum Life/i },
      { tier: "T0", label_key: "wepAffLocalArmour", match: /\d+% increased Armour|\+\d+ to Armour/i },
      { tier: "T1", label_key: "wepAffBlockChance", match: /\d+% increased Block chance/i },
    ],
    suffixes: [
      { tier: "T0", label_key: "wepAffStrength", match: /\+\d+ to Strength|\+\d+ to all Attributes/i },
      { tier: "T0", label_key: "wepAffMaxOrEleRes", match: /Maximum .* Resistance|to (?:Fire|Cold|Lightning|all Elemental) Resistance/i },
      { tier: "T1", label_key: "wepAffChaosRes", match: /to Chaos Resistance/i },
    ],
    dead_rules: [
      { match: /Thorns|Reflects \d+ Physical/i, note_key: "wepDeadThorns" },
    ],
    augments: [
      { name: "Ox Idol", note_key: "advRuneOxIdolReason" },
      { name: "Perfect Robust Rune", note_key: "advRuneRobustReason" },
    ],
    crafting: {
      ilvl_req: 81,
      title_key: "craftShieldTitle",
      stop_rule_key: "craftShieldStop",
      steps: [
        {
          step: 1,
          title_key: "craftStepBaseQualTitle",
          detail_key: "craftShieldStep1",
          materials: ["Armourer's Scrap", "Artificer's Orb"],
        },
        {
          step: 2,
          title_key: "craftStepMagicStartTitle",
          detail_key: "craftShieldStep2",
          materials: ["Orb of Transmutation", "Orb of Augmentation", "Essence of the Body"],
        },
        {
          step: 3,
          title_key: "craftStepRegalFractureTitle",
          detail_key: "craftShieldStep3",
          materials: ["Regal Orb", "Fracturing Orb"],
        },
        {
          step: 4,
          title_key: "craftStepExaltOmenTitle",
          detail_key: "craftShieldStep4",
          materials: ["Exalted Orb", "Chaos Orb", "Ox Idol"],
        },
      ],
    },
  },

  player_melee_carry: {
    title_key: "wepRolePlayerMeleeTitle",
    subtitle_key: "wepRolePlayerMeleeSub",
    avoid_key: "wepAvoidGenericLowDps",
    bases: [
      { name: "Bolting Quarterstaff", note_key: "wepBaseBoltingQs" },
      { name: "Dread Longsword", note_key: "wepBaseDreadLongsword" },
    ],
    prefixes: [
      { tier: "T0", label_key: "wepAffLocalPhysPct", match: /\d+% increased Physical Damage/i },
      { tier: "T0", label_key: "wepAffFlatPhysOrEle", match: /Adds \d+ to \d+ (?:Physical|Cold|Lightning|Fire) Damage/i },
      { tier: "T1", label_key: "wepAffElemDmgAtk", match: /increased Elemental Damage with Attacks/i },
    ],
    suffixes: [
      { tier: "T0", label_key: "wepAffMeleeLevels", match: /\+\d+ to Level of all (?:Melee|Attack) Skills/i },
      { tier: "T0", label_key: "wepAffLocalAttackSpeed", match: /\d+% increased Attack Speed/i },
      { tier: "T1", label_key: "wepAffLocalCritOrBonus", match: /Critical Hit Chance|Critical Damage Bonus/i },
    ],
    dead_rules: [
      { match: /Light Radius|Reduced Attribute Requirements/i, note_key: "wepDeadGenericMana" },
    ],
    augments: [
      { name: "Greater Iron Rune", note_key: "advRuneIronReason" },
      { name: "Saqawal's Rune of the Sky", note_key: "advRuneSkyReason" },
    ],
    crafting: {
      ilvl_req: 81,
      title_key: "craftMeleeWepTitle",
      stop_rule_key: "craftSquireQsStop",
      steps: [
        {
          step: 1,
          title_key: "craftStepBaseQualTitle",
          detail_key: "craftSquireQsStep1",
          materials: ["Blacksmith's Whetstone", "Artificer's Orb"],
        },
        {
          step: 2,
          title_key: "craftStepMagicStartTitle",
          detail_key: "craftSquireQsStep2",
          materials: ["Orb of Transmutation", "Orb of Augmentation", "Essence of Battle"],
        },
        {
          step: 3,
          title_key: "craftStepRegalFractureTitle",
          detail_key: "craftSquireQsStep3",
          materials: ["Regal Orb", "Fracturing Orb"],
        },
        {
          step: 4,
          title_key: "craftStepExaltOmenTitle",
          detail_key: "craftSquireQsStep4",
          materials: ["Exalted Orb", "Chaos Orb", "Omen of Whittling"],
        },
      ],
    },
  },

  utility_swap: {
    title_key: "wepRoleUtilitySwapTitle",
    subtitle_key: "wepRoleUtilitySwapSub",
    avoid_key: "wepAvoidSwapSpirit",
    bases: [
      { name: "Dread Longsword", note_key: "wepBaseDreadLongsword" },
    ],
    prefixes: [
      { tier: "T1", label_key: "wepAffLocalPhysPct", match: /\d+% increased Physical Damage/i },
      { tier: "T1", label_key: "wepAffFlatPhysOrEle", match: /Adds \d+ to \d+ (?:Physical|Cold|Lightning|Fire) Damage/i },
    ],
    suffixes: [
      { tier: "T1", label_key: "wepAffLocalAttackSpeed", match: /\d+% increased Attack Speed/i },
      { tier: "T1", label_key: "wepAffUtilityDebuff", match: /Broken Armour|Magnitude of Shock|Intimidate|Exposure/i },
    ],
    dead_rules: [],
    augments: [
      { name: "Greater Storm Rune", note_key: "wepAugStormNote" },
    ],
    crafting: null,
  },
};

function buildWeaponBlueprint({
  id,
  owner,
  companionId = null,
  slot,
  role,
  currentItem,
  dpsSummary = null,
  economy = null,
  league = "Conquerors of Wraeclast",
  lang = "cn",
}) {
  const cfg = ROLE_CONFIGS[role] ?? ROLE_CONFIGS.player_melee_carry;
  const modLines = getItemModLines(currentItem);
  const prefixes = auditAffixSpecs(cfg.prefixes, modLines);
  const suffixes = auditAffixSpecs(cfg.suffixes, modLines);
  const deadMods = detectDeadMods(cfg.dead_rules ?? [], modLines);

  const hitCount = [...prefixes, ...suffixes].filter((x) => x.status === "hit").length;
  const totalCount = prefixes.length + suffixes.length;

  const augments = (cfg.augments ?? []).map((a) => {
    const ninja = lookupNinjaPrice(economy, a.name);
    const fmt = formatEconomyPrice(ninja);
    return {
      name: a.name,
      note_key: a.note_key,
      price_label: fmt.label,
      change_7d_pct: fmt.change_7d_pct ?? null,
      poe2db_url: buildPoe2dbUrl(a.name, lang),
    };
  });

  const isRareOrCraftable = !currentItem || String(currentItem.rarity ?? "RARE").toUpperCase() !== "UNIQUE";
  const crafting = (isRareOrCraftable && cfg.crafting)
    ? {
        ilvl_req: cfg.crafting.ilvl_req,
        title_key: cfg.crafting.title_key,
        stop_rule_key: cfg.crafting.stop_rule_key,
        steps: cfg.crafting.steps.map((st) => ({
          step: st.step,
          title_key: st.title_key,
          detail_key: st.detail_key,
          materials: enrichMaterials(st.materials, economy, lang),
        })),
      }
    : null;

  return {
    id,
    owner,
    companion_id: companionId,
    slot,
    role,
    title_key: cfg.title_key,
    subtitle_key: cfg.subtitle_key,
    avoid_key: cfg.avoid_key,
    current_item: currentItem
      ? {
          name: currentItem.name || currentItem.display_name || slot,
          base_type: currentItem.base_type || "",
          rarity: String(currentItem.rarity ?? "RARE").toUpperCase(),
          dps_summary: dpsSummary,
        }
      : null,
    audit_score: { hit: hitCount, total: totalCount },
    recommended_bases: cfg.bases.map((b) => ({
      name: b.name,
      note_key: b.note_key,
      poe2db_url: buildPoe2dbUrl(b.name, lang),
    })),
    prefixes,
    suffixes,
    dead_mods: deadMods,
    augments,
    crafting,
    trade_url: buildTrade2ItemSearchUrl(league),
  };
}

/**
 * Builds structured weapon recommendations, live prefix/suffix audits against currently equipped items,
 * and step-by-step PoE2 Rare Crafting blueprints for both Companion/Squire and Player weapons.
 */
export function generateWeaponBlueprints({
  buildOverview,
  economy = null,
  league = "Conquerors of Wraeclast",
  lang = "cn",
} = {}) {
  const blueprints = [];
  const equipment = buildOverview?.equipment ?? {};
  const companions = Array.isArray(buildOverview?.companions) ? buildOverview.companions : [];
  const squire = companions.find((c) => c.kind === "squire") ?? null;

  // 1) Squire primary weapon (highest DPS leverage on Squire builds!)
  if (squire) {
    const sqWep = squire.slots?.["Weapon 1"] ?? null;
    const wOff = squire.offence?.weapon;
    const dpsSummary = wOff?.total_weapon_dps != null
      ? `${Math.round(wOff.total_weapon_dps)} DPS · ${wOff.aps ?? "?"}/s`
      : null;
    blueprints.push(buildWeaponBlueprint({
      id: "wep:squire:weapon1",
      owner: "companion",
      companionId: squire.id,
      slot: "Weapon 1",
      role: "companion_melee_carry",
      currentItem: sqWep,
      dpsSummary,
      economy,
      league,
      lang,
    }));
  }

  // 2) Player Weapon 1 (Sceptre vs Direct Melee/Caster)
  const pWep1 = equipment["Weapon 1"] ?? null;
  if (pWep1) {
    const isSceptre = /sceptre/i.test(String(pWep1.base_type ?? ""));
    blueprints.push(buildWeaponBlueprint({
      id: "wep:player:weapon1",
      owner: "player",
      slot: "Weapon 1",
      role: isSceptre ? "player_presence_sceptre" : "player_melee_carry",
      currentItem: pWep1,
      economy,
      league,
      lang,
    }));
  }

  // 3) Player Weapon 2 (Shield)
  const pWep2 = equipment["Weapon 2"] ?? null;
  if (pWep2 && /shield|buckler/i.test(String(pWep2.base_type ?? ""))) {
    blueprints.push(buildWeaponBlueprint({
      id: "wep:player:weapon2",
      owner: "player",
      slot: "Weapon 2",
      role: "player_tank_shield",
      currentItem: pWep2,
      economy,
      league,
      lang,
    }));
  }

  // 4) Player Weapon 1 Swap (Utility weapon)
  const pSwap1 = equipment["Weapon 1 Swap"] ?? null;
  if (pSwap1) {
    blueprints.push(buildWeaponBlueprint({
      id: "wep:player:swap1",
      owner: "player",
      slot: "Weapon 1 Swap",
      role: "utility_swap",
      currentItem: pSwap1,
      economy,
      league,
      lang,
    }));
  }

  return blueprints;
}
