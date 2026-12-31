import { parsePobItem } from "./parse-item.mjs";

const round1 = (n) => Math.round(Number(n) * 10) / 10;

function cleanText(v) {
  return String(v ?? "").trim();
}

function getAllModLines(parsed) {
  const out = [];
  for (const m of parsed?.rune_mods ?? []) if (m?.text) out.push(m.text);
  for (const m of parsed?.enchants ?? []) if (m?.text) out.push(m.text);
  for (const m of parsed?.implicits ?? []) if (m?.text) out.push(m.text);
  for (const m of parsed?.explicits ?? []) if (m?.text) out.push(m.text);
  return out;
}

function getBlockPct(metrics, fallback = 0) {
  const v = metrics?.block ?? metrics?.block_chance;
  return v != null && Number.isFinite(Number(v)) ? Number(v) : fallback;
}

function findCalc(buildModel, scenario, weaponSet) {
  const calcs = Array.isArray(buildModel?.calculations) ? buildModel.calculations : [];
  return calcs.find((c) => c.scenario === scenario && Number(c.weapon_set ?? 1) === Number(weaponSet))
    ?? calcs.find((c) => Number(c.weapon_set ?? 1) === Number(weaponSet))
    ?? calcs[0]
    ?? null;
}

function parseEquippedSlots(slotsMap = {}) {
  const map = new Map();
  for (const [slot, rawItem] of Object.entries(slotsMap ?? {})) {
    if (!rawItem) continue;
    const parsed = parsePobItem(rawItem.raw_text ?? "", {
      slot,
      rarity: rawItem.rarity,
      display_name: rawItem.display_name,
      base_type: rawItem.base_type,
    });
    const lines = getAllModLines(parsed);
    map.set(slot, {
      slot,
      raw: rawItem,
      parsed,
      lines,
      text: lines.join("\n"),
      name: parsed.name || rawItem.display_name || rawItem.base_type || slot,
      baseType: parsed.base_type || rawItem.base_type || "",
      rarity: String(parsed.rarity || rawItem.rarity || "NORMAL").toUpperCase(),
    });
  }
  return map;
}

function classifyWeaponSetRole(mh, oh) {
  const mhBase = cleanText(mh?.baseType).toLowerCase();
  const ohBase = cleanText(oh?.baseType).toLowerCase();
  if (/sceptre/.test(mhBase) && /shield|buckler/.test(ohBase)) return "ws_role_sceptre_shield";
  if (/sceptre/.test(mhBase)) return "ws_role_sceptre";
  if (/wand|staff/.test(mhBase) && /focus/.test(ohBase)) return "ws_role_caster_focus";
  if (/shield|buckler/.test(ohBase)) return "ws_role_melee_shield";
  if (/quarterstaff|longsword|greatsword|greataxe|maul|greatclub|bow|crossbow|spear|staff/.test(mhBase) && !oh) {
    return "ws_role_twohand";
  }
  if (mh && oh) return "ws_role_dual_wield";
  if (mh) return "ws_role_single";
  return "ws_role_empty";
}

function collectAllyPresenceBuffs(playerSlots) {
  const flatAdds = [];
  let allyAttackSpeedPct = 0;
  let allyCastSpeedPct = 0;
  let presenceAoEPct = 0;
  let sharesArmourPct = 0;
  let sharesEvasionPct = 0;
  let rareModStealSecs = 0;
  let rareModStealItem = null;
  let presenceSourceSlot = null;
  let presenceSourceName = null;
  let defenceShareItem = null;

  for (const [slot, entry] of playerSlots.entries()) {
    if (slot === "Weapon 1 Swap" || slot === "Weapon 2 Swap") continue;
    for (const line of entry.lines) {
      const flatM = line.match(/Allies in your Presence deal (\d+) to (\d+) added (?:Attack |Spell )?(Physical|Fire|Cold|Lightning|Chaos) Damage/i);
      if (flatM) {
        flatAdds.push({
          type: flatM[3].toLowerCase(),
          min: Number(flatM[1]),
          max: Number(flatM[2]),
          slot,
          item: entry.name,
        });
        presenceSourceSlot = presenceSourceSlot ?? slot;
        presenceSourceName = presenceSourceName ?? entry.name;
      }
      const asM = line.match(/Allies in your Presence have (\d+)% increased Attack Speed/i);
      if (asM) {
        allyAttackSpeedPct += Number(asM[1]);
        presenceSourceSlot = presenceSourceSlot ?? slot;
        presenceSourceName = presenceSourceName ?? entry.name;
      }
      const csM = line.match(/Allies in your Presence have (\d+)% increased Cast Speed/i);
      if (csM) {
        allyCastSpeedPct += Number(csM[1]);
      }
      const aoeM = line.match(/(\d+)% increased Presence Area of Effect/i);
      if (aoeM) presenceAoEPct += Number(aoeM[1]);

      const armShareM = line.match(/Allies in your Presence gain (\d+)% of the total Armour/i);
      if (armShareM) {
        sharesArmourPct += Number(armShareM[1]);
        defenceShareItem = entry;
      }
      const evaShareM = line.match(/Allies in your Presence gain (\d+)% of the total Evasion/i);
      if (evaShareM) {
        sharesEvasionPct += Number(evaShareM[1]);
        defenceShareItem = defenceShareItem ?? entry;
      }
      const stealM = line.match(/When you Kill a Rare Monster,\s*a random Linked Minion gains its Modifiers for (\d+) seconds/i)
        ?? line.match(/Linked Minion gains its Modifiers for (\d+) seconds/i);
      if (stealM) {
        rareModStealSecs = Math.max(rareModStealSecs, Number(stealM[1]));
        rareModStealItem = entry;
      }
    }
  }

  return {
    flat_adds: flatAdds,
    ally_attack_speed_pct: allyAttackSpeedPct,
    ally_cast_speed_pct: allyCastSpeedPct,
    presence_aoe_pct: presenceAoEPct,
    shares_armour_pct: sharesArmourPct,
    shares_evasion_pct: sharesEvasionPct,
    rare_mod_steal_secs: rareModStealSecs,
    rare_mod_steal_item: rareModStealItem,
    presence_source_slot: presenceSourceSlot,
    presence_source_name: presenceSourceName,
    defence_share_item: defenceShareItem,
  };
}

function collectCompanionPenaltySources(compSlots) {
  const penalties = [];
  for (const [slot, entry] of compSlots.entries()) {
    for (const line of entry.lines) {
      const allEle = line.match(/(-\d+)% to all Elemental Resistances/i);
      if (allEle) {
        const runes = entry.parsed.runes ?? [];
        const specificRune = runes.find((r) => /Sycophant/i.test(r))
          ?? (runes.length === 1 ? runes[0] : null);
        penalties.push({
          slot,
          item: entry.name,
          source: specificRune || entry.name,
          res: "all_ele",
          value: Number(allEle[1]),
        });
      }
      const singleEle = line.match(/(-\d+)% to (Fire|Cold|Lightning|Chaos) Resistance/i);
      if (singleEle) {
        penalties.push({
          slot,
          item: entry.name,
          source: entry.name,
          res: singleEle[2].toLowerCase(),
          value: Number(singleEle[1]),
        });
      }
    }
  }
  return penalties;
}

function cleanTreeStat(raw) {
  return String(raw ?? "")
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .trim();
}

/**
 * Audits persistent Presence Auras (Purity of Fire/Ice/Lightning) and Enduring Legacy
 * permanent Banners (+ Inspiring Leader / Dread Banner) to detect resistance layers
 * that PoB2 v0.26.0 omits or evaluates at level 1 from fractured/item-granted exports.
 */
function computePersistentAuraResAudit(nodes, playerSlots, skillSets) {
  let auraMagPct = 0;
  let bannerEleResBase = 0;
  let inspiringNode = null;
  let compTreeEle = 0;
  let compTreeChaos = 0;
  const compTreeNodes = [];

  for (const n of nodes ?? []) {
    if (!n?.allocated) continue;
    const rawStats = Array.isArray(n.pob_stats) && n.pob_stats.length ? n.pob_stats : (n.stats ?? []);
    for (const rawStat of rawStats) {
      const stat = cleanTreeStat(rawStat);
      let m;
      if ((m = stat.match(/^Aura Skills have (\d+)% increased Magnitudes?$/i))) {
        auraMagPct += Number(m[1]);
      } else if ((m = stat.match(/^Banners also grant \+(\d+)% to all Elemental Resistances/i))) {
        bannerEleResBase += Number(m[1]);
        inspiringNode = n;
      } else if ((m = stat.match(/^(?:Companions|Minions)\s+have\s+\+(\d+)%\s+to all Elemental Resistances$/i))) {
        compTreeEle += Number(m[1]);
        compTreeNodes.push(n);
      } else if ((m = stat.match(/^(?:Companions|Minions)\s+have\s+\+(\d+)%\s+to Chaos Resistance$/i))) {
        compTreeChaos += Number(m[1]);
        if (!compTreeNodes.includes(n)) compTreeNodes.push(n);
      }
    }
  }

  // Extract highest explicit item-granted skill levels (e.g. "Level 18 Purity of Lightning" on Belt)
  const itemGranted = new Map();
  for (const [slot, entry] of playerSlots.entries()) {
    for (const gs of entry.parsed.granted_skills ?? []) {
      const m = String(gs).match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i);
      if (!m) continue;
      const key = m[2].trim().toLowerCase();
      const lv = Number(m[1]);
      if (lv > (itemGranted.get(key)?.level ?? 0)) {
        itemGranted.set(key, { level: lv, slot, item: entry.name });
      }
    }
  }

  const magMult = 1 + auraMagPct / 100;
  const playerDelta = { fire: 0, cold: 0, lightning: 0 };
  const sources = [];
  const entities = [];
  const seenPur = new Set();

  let enduringGroup = null;
  const enduringBanners = [];
  let dreadBannerMaxRes = 0;

  for (const g of skillSets ?? []) {
    if (g.enabled === false) continue;
    const actives = g.active_skills?.length ? g.active_skills : (g.active_skill ? [g.active_skill] : []);
    const hasEnduring = actives.some((a) => /^Enduring Legacy$/i.test(String(a?.name ?? "")));
    if (hasEnduring) {
      enduringGroup = g;
      for (const a of actives) {
        if (/(Defiance|War|Dread) Banner/i.test(String(a?.name ?? ""))) {
          enduringBanners.push(a);
          if (/^Dread Banner$/i.test(String(a.name))) dreadBannerMaxRes = 4;
        }
      }
    }
    for (const a of actives) {
      if (a?.enabled === false) continue;
      const name = String(a?.name ?? "").trim();
      const pm = name.match(/^Purity of (Fire|Ice|Lightning)$/i);
      if (!pm || seenPur.has(name.toLowerCase())) continue;
      seenPur.add(name.toLowerCase());
      const el = pm[1].toLowerCase() === "ice" ? "cold" : pm[1].toLowerCase();
      const gemLv = Number(a.level) || 1;
      const granted = itemGranted.get(name.toLowerCase());
      const trueLv = Math.max(gemLv, granted?.level ?? 0);
      const pobVal = Math.floor((21 + gemLv) * magMult);
      const trueVal = Math.floor((21 + trueLv) * magMult);
      const delta = Math.max(0, trueVal - pobVal);
      if (delta > 0) {
        playerDelta[el] += delta;
        sources.push(`${name} Lv.${trueLv} (+${delta}% vs Lv.${gemLv})`);
      } else {
        sources.push(`${name} Lv.${trueLv} (+${trueVal}%)`);
      }
      if (granted) entities.push({ kind: "item", slot: granted.slot, name: granted.item });
      else entities.push({ kind: "skill", group_index: g.index, name });
    }
  }

  let bannerEleEff = 0;
  if (enduringGroup && enduringBanners.length && bannerEleResBase > 0) {
    bannerEleEff = Math.floor(bannerEleResBase * magMult);
    playerDelta.fire += bannerEleEff;
    playerDelta.cold += bannerEleEff;
    playerDelta.lightning += bannerEleEff;
    sources.push(`Enduring Legacy + ${inspiringNode?.name ?? "Inspiring Leader"} (+${bannerEleEff}% Ele)`);
    if (inspiringNode) {
      entities.push({ kind: "passive", node_id: String(inspiringNode.pob_id ?? inspiringNode.node_id), name: inspiringNode.name });
    }
    if (enduringGroup.slot && playerSlots.has(enduringGroup.slot)) {
      entities.push({ kind: "item", slot: enduringGroup.slot, name: playerSlots.get(enduringGroup.slot).name });
    }
  }
  if (dreadBannerMaxRes > 0) {
    sources.push(`Dread Banner (+${dreadBannerMaxRes}% Max Ele)`);
  }
  for (const cn of compTreeNodes) {
    entities.push({ kind: "passive", node_id: String(cn.pob_id ?? cn.node_id), name: cn.name });
  }

  const hasUnmodeledPlayerDelta = playerDelta.fire > 0 || playerDelta.cold > 0 || playerDelta.lightning > 0;
  return {
    aura_magnitude_pct: auraMagPct,
    player_delta: playerDelta,
    has_unmodeled_delta: hasUnmodeledPlayerDelta,
    banner_ele_eff: bannerEleEff,
    dread_banner_max_res: dreadBannerMaxRes,
    comp_tree_ele: compTreeEle,
    comp_tree_chaos: compTreeChaos,
    sources,
    entities,
  };
}

function findPassiveNode(nodes, nameRegex) {
  return (nodes ?? []).find((n) => n?.allocated && nameRegex.test(String(n.name ?? ""))) ?? null;
}

function findSkillGroupByRegex(skillSets, nameRegex) {
  for (const g of skillSets ?? []) {
    if (g.enabled === false) continue;
    const actives = g.active_skills?.length ? g.active_skills : (g.active_skill ? [g.active_skill] : []);
    for (const a of actives) {
      if (nameRegex.test(String(a?.name ?? ""))) {
        return { group: g, skill: a };
      }
    }
  }
  return null;
}

/**
 * Deterministically extracts a structured Build Engine / Core Mechanics model
 * from any normalized PoE2 BuildModel + optional official passive nodes & scaling analysis.
 * Zero hallucination: every chain step, breakpoint, and locked-slot rule carries exact live metrics & entity evidence.
 */
export function analyzeBuildMechanics(buildModel, {
  passiveNodes = null,
  scaling = null,
  companions = null,
  narratives = null,
} = {}) {
  const nodes = Array.isArray(passiveNodes) && passiveNodes.length
    ? passiveNodes
    : (Array.isArray(buildModel?.passive_tree?.nodes) ? buildModel.passive_tree.nodes : []);
  const skillSets = Array.isArray(buildModel?.skill_sets) ? buildModel.skill_sets : [];
  const skillCalcs = Array.isArray(buildModel?.skill_calculations) ? buildModel.skill_calculations : [];
  const compList = Array.isArray(companions) && companions.length
    ? companions
    : (Array.isArray(buildModel?.companions) ? buildModel.companions : []);

  const playerSlots = parseEquippedSlots(buildModel?.equipment_sets?.[0]?.slots ?? {});
  const mapWs1 = findCalc(buildModel, "mapping", 1)?.metrics ?? {};
  const mapWs2 = findCalc(buildModel, "mapping", 2)?.metrics ?? null;
  const pinWs1 = findCalc(buildModel, "pinnacle", 1)?.metrics ?? null;

  const squire = compList.find((c) => c.kind === "squire") ?? null;
  const squireSlots = parseEquippedSlots(squire?.slots ?? {});
  const allyBuffs = collectAllyPresenceBuffs(playerSlots);
  const auraResAudit = computePersistentAuraResAudit(nodes, playerSlots, skillSets);

  // Passive tree landmarks
  const sturdyAllyNode = findPassiveNode(nodes, /^Sturdy Ally$/i);
  const ironReflexesNode = findPassiveNode(nodes, /^Iron Reflexes$/i);
  const emergencyAidNode = findPassiveNode(nodes, /^Emergency Aid$/i);
  const ciNode = findPassiveNode(nodes, /^Chaos Inoculation$/i);
  const momNode = findPassiveNode(nodes, /^Mind over Matter$/i);
  const ebNode = findPassiveNode(nodes, /^Eldritch Battery$/i);
  const giantsBloodNode = findPassiveNode(nodes, /^Giant'?s Blood$/i);
  const resoluteTechNode = findPassiveNode(nodes, /^Resolute Technique$/i);
  const acrobaticsNode = findPassiveNode(nodes, /^Acrobatics$/i);

  // Companion combo pieces
  const squireBody = squireSlots.get("Body Armour") ?? null;
  const squireHelm = squireSlots.get("Helmet") ?? null;
  const squireWeapon = squireSlots.get("Weapon 1") ?? null;
  const squireGloves = squireSlots.get("Gloves") ?? null;
  const squireBoots = squireSlots.get("Boots") ?? null;

  const hasIronWill = Boolean(squire && [...squireSlots.values()].some((e) => /\bIron Will\b/i.test(e.text)));
  const hasIronGrip = Boolean(squire && [...squireSlots.values()].some((e) => /\bIron Grip\b/i.test(e.text)));
  const hasSpellToAttack = Boolean(
    squire && [...squireSlots.values()].some((e) => /Increases and Reductions to Spell damage also apply to Attacks/i.test(e.text)),
  );
  const ironWillEntry = squire ? [...squireSlots.values()].find((e) => /\bIron Will\b/i.test(e.text)) : null;
  const spellToAtkEntry = squire
    ? [...squireSlots.values()].find((e) => /Increases and Reductions to Spell damage also apply to Attacks/i.test(e.text))
    : null;

  const squireGroup = squire
    ? skillSets.find((g) => g.index === squire.skill_group_index) ?? null
    : null;
  const squireAttackSkills = (squireGroup?.active_skills ?? []).filter(
    (g) => !g.is_companion && !g.is_minion && !/Summon Squire/i.test(String(g.name ?? "")),
  );
  const squireLevelBonus = Number(squire?.offence?.synergies?.attack_skill_level_bonus ?? 0);
  const squireIronWillInc = Number(squire?.offence?.synergies?.iron_will_attack_inc_pct ?? 0);
  const squireRageOnHit = Number(squire?.offence?.synergies?.rage_on_melee_hit ?? 0);

  // Determine player top modeled skill for non-squire or secondary WS reference
  const modeledMapSkills = skillCalcs
    .filter((c) => c.scenario === "mapping" && Number(c.combined_dps || c.damage || 0) > 0)
    .sort((a, b) => Number(b.combined_dps || b.damage || 0) - Number(a.combined_dps || a.damage || 0));
  const topPlayerSkill = modeledMapSkills.find((s) => !/Raise Shield/i.test(String(s.skill_name ?? "")))
    ?? modeledMapSkills[0]
    ?? null;

  // Player minion/companion inc% from scaling archetype_pools if available
  const minionPool = (scaling?.archetype_pools ?? []).find((p) => p.archetype === "minion_companion")
    ?? (scaling?.archetype_pools ?? [])[0]
    ?? null;
  const playerAllyDmgInc = Number(minionPool?.total_inc_pct ?? 0);

  // 1) Identity & Archetype
  let archetypeCode = "mechArchGeneral";
  if (squire && (hasIronWill || hasSpellToAttack || (squire.attributes?.strength ?? 0) >= 600)) {
    archetypeCode = "mechArchStrStackSquire";
  } else if (squire) {
    archetypeCode = "mechArchSquire";
  } else if (compList.length > 0) {
    archetypeCode = "mechArchMinion";
  } else if (scaling?.profiles?.some((p) => p.id === scaling.default_profile_id && p.archetype === "spell_elem")) {
    archetypeCode = "mechArchSpell";
  } else if (topPlayerSkill) {
    archetypeCode = "mechArchAttack";
  }

  const ws1Mh = playerSlots.get("Weapon 1") ?? null;
  const ws1Oh = playerSlots.get("Weapon 2") ?? null;
  const ws2Mh = playerSlots.get("Weapon 1 Swap") ?? null;
  const ws2Oh = playerSlots.get("Weapon 2 Swap") ?? null;

  const corePillars = [];
  if (squire && (squire.attributes?.strength ?? 0) >= 600) {
    corePillars.push({ code: "pillarStrStack", params: { str: squire.attributes.strength }, tone: "gold" });
  }
  if (hasIronWill && hasSpellToAttack) {
    corePillars.push({ code: "pillarSpellToAtk", params: { pct: squireIronWillInc }, tone: "gold" });
  }
  if (allyBuffs.flat_adds.length || allyBuffs.ally_attack_speed_pct > 0 || allyBuffs.rare_mod_steal_secs > 0) {
    corePillars.push({ code: "pillarPresenceAura", params: { as: allyBuffs.ally_attack_speed_pct }, tone: "teal" });
  }
  if (ironReflexesNode) {
    corePillars.push({ code: "pillarIronReflexes", params: { armour: Math.round(mapWs1.armour ?? 0) }, tone: "blue" });
  }
  const ws1Block = getBlockPct(mapWs1, buildModel?.character?.defences?.block ?? 0);
  const ws2Block = getBlockPct(mapWs2, 0);

  if (ws1Block >= 20) {
    corePillars.push({ code: "pillarBlock", params: { block: Math.round(ws1Block) }, tone: "blue" });
  }
  if (squireAttackSkills.length >= 2) {
    corePillars.push({ code: "pillarDualSkillSquire", params: { count: squireAttackSkills.length }, tone: "teal" });
  }

  const identity = {
    archetype_code: archetypeCode,
    class_name: buildModel?.character?.class_name ?? "Unknown",
    ascendancy: buildModel?.character?.ascendancy ?? null,
    level: buildModel?.character?.level ?? null,
    primary_carrier: squire
      ? {
          kind: "companion",
          name: squire.name,
          level: squire.level,
          skills: squireAttackSkills.map((s) => ({
            name: s.name,
            level: s.level,
            effective_level: (s.level ?? 0) + squireLevelBonus,
            quality: s.quality ?? 0,
            group_index: squire.skill_group_index,
          })),
        }
      : {
          kind: "player_skill",
          name: topPlayerSkill?.skill_name ?? buildModel?.character?.main_skill ?? null,
          dps: topPlayerSkill ? Math.round(topPlayerSkill.combined_dps || topPlayerSkill.damage || 0) : null,
          group_index: topPlayerSkill?.group_index ?? null,
        },
    weapon_sets: {
      ws1: {
        role_code: classifyWeaponSetRole(ws1Mh, ws1Oh),
        main_hand: ws1Mh?.name ?? null,
        main_hand_base: ws1Mh?.baseType ?? null,
        off_hand: ws1Oh?.name ?? null,
        off_hand_base: ws1Oh?.baseType ?? null,
        ehp: mapWs1.total_ehp != null ? Math.round(mapWs1.total_ehp) : null,
        block: Math.round(ws1Block),
        spirit_unreserved: mapWs1.spirit_unreserved != null ? Math.round(mapWs1.spirit_unreserved) : null,
      },
      ws2: (ws2Mh || ws2Oh)
        ? {
            role_code: classifyWeaponSetRole(ws2Mh, ws2Oh),
            main_hand: ws2Mh?.name ?? null,
            main_hand_base: ws2Mh?.baseType ?? null,
            off_hand: ws2Oh?.name ?? null,
            off_hand_base: ws2Oh?.baseType ?? null,
            ehp: mapWs2?.total_ehp != null ? Math.round(mapWs2.total_ehp) : null,
            block: Math.round(ws2Block),
            spirit_unreserved: mapWs2?.spirit_unreserved != null ? Math.round(mapWs2.spirit_unreserved) : null,
          }
        : null,
    },
    core_pillars: corePillars,
  };

  // 2) Offense Chains (ordered causal flows)
  const offenseChains = [];

  if (squire) {
    const strSteps = [];
    const playerStr = Math.round(mapWs1.strength ?? buildModel?.character?.attributes?.strength ?? 0);
    const squireStr = Math.round(squire.attributes?.strength ?? 0);
    const bd = squire.attributes?.breakdown ?? {};
    const inheritedStr = Math.round(bd.inherited?.str ?? 0);
    const gearStr = Math.round(bd.gear?.str ?? 0);
    const gemStr = Math.round(bd.gem_bonus?.str ?? 0);
    const baseStr = Math.round(bd.base_all ?? 120);

    // Step 1: Player Strength Stack
    if (playerStr > 0) {
      strSteps.push({
        role: "source",
        title_key: "mechStepPlayerStrTitle",
        badge: `${playerStr} Str`,
        detail_key: "mechStepPlayerStrDesc",
        detail_params: { str: playerStr },
        entities: [{ kind: "tab", tab: "sec-stats", name: "Strength" }],
      });
    }

    // Step 2: Inheritance via Sturdy Ally
    if (inheritedStr > 0 || sturdyAllyNode) {
      strSteps.push({
        role: "transfer",
        title_key: "mechStepInheritStrTitle",
        badge: `${squireStr} Str`,
        detail_key: "mechStepInheritStrDesc",
        detail_params: {
          total: squireStr,
          base: baseStr,
          gem: gemStr,
          inherited: inheritedStr,
          gear: gearStr,
        },
        entities: sturdyAllyNode
          ? [{ kind: "passive", node_id: String(sturdyAllyNode.pob_id ?? sturdyAllyNode.node_id), name: sturdyAllyNode.name }]
          : [{ kind: "tab", tab: "sec-companions", name: "Sturdy Ally" }],
      });
    }

    // Step 3: Iron Will (Strength -> Spell Damage)
    if (hasIronWill) {
      const iwPct = Math.floor(squireStr / 2);
      strSteps.push({
        role: "convert",
        title_key: "mechStepIronWillTitle",
        badge: `+${iwPct}% Spell`,
        detail_key: "mechStepIronWillDesc",
        detail_params: { str: squireStr, pct: iwPct, item: ironWillEntry?.name ?? "Irongrasp" },
        entities: ironWillEntry
          ? [{ kind: "companion_item", companion_id: squire.id, slot: ironWillEntry.slot, name: ironWillEntry.name }]
          : [],
      });
    }

    // Step 4: Crown of Eyes (Spell Damage -> Attack Damage)
    if (hasSpellToAttack) {
      const atkPct = hasIronWill ? Math.floor(squireStr / 2) : squireIronWillInc;
      strSteps.push({
        role: "convert",
        title_key: "mechStepCrownEyesTitle",
        badge: hasIronWill ? `+${atkPct}% Attack` : "Spell → Attack",
        detail_key: hasIronWill ? "mechStepCrownEyesDesc" : "mechStepCrownEyesStandaloneDesc",
        detail_params: { pct: atkPct, item: spellToAtkEntry?.name ?? "Crown of Eyes" },
        entities: spellToAtkEntry
          ? [{ kind: "companion_item", companion_id: squire.id, slot: spellToAtkEntry.slot, name: spellToAtkEntry.name }]
          : [],
      });
    }

    // Step 5: Weapon Base DPS & +Level / Rage Amplifier
    if (squireWeapon || squireGloves) {
      const wepDps = squire.offence?.weapon?.total_weapon_dps;
      const wepAps = squire.offence?.weapon?.aps;
      const badgeParts = [];
      if (wepDps != null) badgeParts.push(`${Math.round(wepDps)} DPS`);
      if (squireLevelBonus > 0) badgeParts.push(`+${squireLevelBonus} Lv`);
      if (squireRageOnHit > 0) badgeParts.push(`+${squireRageOnHit} Rage`);
      const entities = [];
      if (squireWeapon) entities.push({ kind: "companion_item", companion_id: squire.id, slot: "Weapon 1", name: squireWeapon.name });
      if (squireGloves) entities.push({ kind: "companion_item", companion_id: squire.id, slot: "Gloves", name: squireGloves.name });
      strSteps.push({
        role: "amplify",
        title_key: "mechStepSquireGearAmpTitle",
        badge: badgeParts.join(" · ") || "—",
        detail_key: squireRageOnHit > 0 ? "mechStepSquireGearAmpRageDesc" : "mechStepSquireGearAmpDesc",
        detail_params: {
          weapon: squireWeapon?.name ?? "—",
          dps: wepDps != null ? round1(wepDps) : "—",
          aps: wepAps != null ? wepAps : "—",
          lvBonus: squireLevelBonus,
          rage: squireRageOnHit,
        },
        entities,
      });
    }

    // Step 6: Squire Active Skills Delivery
    if (squireAttackSkills.length) {
      const effLevels = squireAttackSkills.map((s) => (s.level ?? 0) + squireLevelBonus);
      const maxEff = Math.max(...effLevels);
      strSteps.push({
        role: "delivery",
        title_key: "mechStepSquireDeliveryTitle",
        badge: squireLevelBonus > 0 ? `Lv.${maxEff}` : `${squireAttackSkills.length} Skills`,
        detail_key: squireAttackSkills.length >= 2 ? "mechStepSquireDeliveryDualDesc" : "mechStepSquireDeliverySingleDesc",
        detail_params: {
          skills: squireAttackSkills.map((s) => `${s.name} (Lv.${(s.level ?? 0) + squireLevelBonus})`).join(" + "),
          count: squireAttackSkills.length,
        },
        entities: squireAttackSkills.map((s) => ({
          kind: "skill",
          group_index: squire.skill_group_index,
          name: s.name,
        })),
      });
    }

    const comboStatus = (hasIronWill && hasSpellToAttack)
      ? "active"
      : (hasIronWill !== hasSpellToAttack ? "partial" : "active");

    offenseChains.push({
      id: "chain:squire-engine",
      title_key: (hasIronWill && hasSpellToAttack) ? "mechChainSquireStrTitle" : "mechChainSquireCoreTitle",
      summary_key: (hasIronWill && hasSpellToAttack) ? "mechChainSquireStrSummary" : "mechChainSquireCoreSummary",
      summary_params: {
        str: squireStr,
        pct: squireIronWillInc,
        lvBonus: squireLevelBonus,
        dps: squire.offence?.weapon?.total_weapon_dps != null ? round1(squire.offence.weapon.total_weapon_dps) : "—",
      },
      status: comboStatus,
      steps: strSteps,
    });
  }

  // Chain 2: Presence / Aura & Ally Empowerment (for any build with Sceptre / Link / Banner / Ally scaling)
  const auraSteps = [];
  if (allyBuffs.flat_adds.length || allyBuffs.ally_attack_speed_pct > 0) {
    const flatDesc = allyBuffs.flat_adds.map((f) => `${f.min}-${f.max} ${f.type}`).join(" / ");
    const badgeParts = [];
    if (allyBuffs.ally_attack_speed_pct > 0) badgeParts.push(`+${allyBuffs.ally_attack_speed_pct}% AS`);
    if (allyBuffs.presence_aoe_pct > 0) badgeParts.push(`+${allyBuffs.presence_aoe_pct}% AoE`);
    auraSteps.push({
      role: "amplify",
      title_key: "mechStepPresenceWeaponTitle",
      badge: badgeParts.join(" · ") || `${allyBuffs.flat_adds.length} Flat`,
      detail_key: "mechStepPresenceWeaponDesc",
      detail_params: {
        item: allyBuffs.presence_source_name ?? "Weapon 1",
        flat: flatDesc || "—",
        as: allyBuffs.ally_attack_speed_pct,
        aoe: allyBuffs.presence_aoe_pct,
      },
      entities: allyBuffs.presence_source_slot
        ? [{ kind: "item", slot: allyBuffs.presence_source_slot, name: allyBuffs.presence_source_name }]
        : [],
    });
  }
  if (allyBuffs.rare_mod_steal_secs > 0 && allyBuffs.rare_mod_steal_item) {
    auraSteps.push({
      role: "amplify",
      title_key: "mechStepRareStealTitle",
      badge: `${allyBuffs.rare_mod_steal_secs}s`,
      detail_key: "mechStepRareStealDesc",
      detail_params: { item: allyBuffs.rare_mod_steal_item.name, secs: allyBuffs.rare_mod_steal_secs },
      entities: [{ kind: "item", slot: allyBuffs.rare_mod_steal_item.slot, name: allyBuffs.rare_mod_steal_item.name }],
    });
  }
  const bannerSkill = findSkillGroupByRegex(skillSets, /Standard|Banner/i);
  if (bannerSkill) {
    auraSteps.push({
      role: "amplify",
      title_key: "mechStepBannerTitle",
      badge: `Lv.${bannerSkill.skill.level ?? "?"}`,
      detail_key: "mechStepBannerDesc",
      detail_params: { skill: bannerSkill.skill.name },
      entities: [{ kind: "skill", group_index: bannerSkill.group.index, name: bannerSkill.skill.name }],
    });
  }
  if (playerAllyDmgInc > 0) {
    auraSteps.push({
      role: "source",
      title_key: "mechStepPlayerAllyPoolTitle",
      badge: `+${Math.round(playerAllyDmgInc)}%`,
      detail_key: "mechStepPlayerAllyPoolDesc",
      detail_params: { pct: Math.round(playerAllyDmgInc) },
      entities: [{ kind: "tab", tab: "sec-companions", name: "Minion / Companion %" }],
    });
  }
  if (auraSteps.length) {
    offenseChains.push({
      id: "chain:presence-aura",
      title_key: "mechChainPresenceTitle",
      summary_key: "mechChainPresenceSummary",
      summary_params: { count: auraSteps.length },
      status: "active",
      steps: auraSteps,
    });
  }

  // Chain 3: Player Direct Offense (primary for non-companion builds, secondary reference for WS II skills)
  if (topPlayerSkill && (!squire || Number(topPlayerSkill.combined_dps || topPlayerSkill.damage || 0) >= 500)) {
    const offSteps = [];
    const pinMatch = skillCalcs.find(
      (c) => c.scenario === "pinnacle" && c.group_index === topPlayerSkill.group_index && c.skill_name === topPlayerSkill.skill_name,
    );
    const mapDps = Math.round(topPlayerSkill.combined_dps || topPlayerSkill.damage || 0);
    const pinDps = pinMatch ? Math.round(pinMatch.combined_dps || pinMatch.damage || 0) : null;
    const preMitDps = topPlayerSkill.pre_mitigation_dps != null ? Math.round(topPlayerSkill.pre_mitigation_dps) : null;

    offSteps.push({
      role: "delivery",
      title_key: "mechStepPlayerSkillTitle",
      badge: `${mapDps.toLocaleString("en-US")} DPS`,
      detail_key: "mechStepPlayerSkillDesc",
      detail_params: {
        skill: topPlayerSkill.skill_name,
        ws: topPlayerSkill.weapon_set ?? 1,
        mapDps: mapDps.toLocaleString("en-US"),
        pinDps: pinDps != null ? pinDps.toLocaleString("en-US") : "—",
        zeroResDps: preMitDps != null ? preMitDps.toLocaleString("en-US") : "—",
      },
      entities: [{ kind: "skill", group_index: topPlayerSkill.group_index, name: topPlayerSkill.skill_name }],
    });

    if (giantsBloodNode) {
      offSteps.push({
        role: "convert",
        title_key: "mechStepKeystoneTitle",
        badge: "2H → 1H",
        detail_key: "mechStepGiantsBloodDesc",
        detail_params: { node: giantsBloodNode.name },
        entities: [{ kind: "passive", node_id: String(giantsBloodNode.pob_id ?? giantsBloodNode.node_id), name: giantsBloodNode.name }],
      });
    }
    if (resoluteTechNode) {
      offSteps.push({
        role: "convert",
        title_key: "mechStepKeystoneTitle",
        badge: "100% Hit / 0% Crit",
        detail_key: "mechStepResoluteTechDesc",
        detail_params: { node: resoluteTechNode.name },
        entities: [{ kind: "passive", node_id: String(resoluteTechNode.pob_id ?? resoluteTechNode.node_id), name: resoluteTechNode.name }],
      });
    }

    // Top empirical offense stat weight if available
    const offWeightKey = Object.keys(scaling?.offense_weights ?? {}).find((k) => k.endsWith(":mapping"));
    const topOffWeight = offWeightKey ? scaling.offense_weights[offWeightKey]?.weights?.[0] : null;
    if (topOffWeight && Number(topOffWeight.pct_damage ?? 0) > 0) {
      offSteps.push({
        role: "amplify",
        title_key: "mechStepTopOffWeightTitle",
        badge: `+${topOffWeight.pct_damage}%`,
        detail_key: "mechStepTopOffWeightDesc",
        detail_params: { mod: topOffWeight.mod, pct: topOffWeight.pct_damage },
        entities: [],
      });
    }

    offenseChains.push({
      id: "chain:player-offense",
      title_key: squire ? "mechChainPlayerSecondaryTitle" : "mechChainPlayerOffenseTitle",
      summary_key: squire ? "mechChainPlayerSecondarySummary" : "mechChainPlayerOffenseSummary",
      summary_params: { skill: topPlayerSkill.skill_name, ws: topPlayerSkill.weapon_set ?? 1 },
      status: "active",
      steps: offSteps,
    });
  }

  // 3) Defence & Survival Loops
  const defenceLoops = [];

  if (ironReflexesNode) {
    defenceLoops.push({
      id: "def:iron-reflexes",
      subject: "player",
      title_key: "mechDefIronReflexesTitle",
      status: "solid",
      badge: `${Math.round(mapWs1.armour ?? 0).toLocaleString("en-US")} Armour`,
      detail_key: "mechDefIronReflexesDesc",
      detail_params: { armour: Math.round(mapWs1.armour ?? 0).toLocaleString("en-US") },
      entities: [{ kind: "passive", node_id: String(ironReflexesNode.pob_id ?? ironReflexesNode.node_id), name: ironReflexesNode.name }],
    });
  }

  if (ws1Block >= 15 && ws1Oh) {
    const unluckyM = ws1Oh.text.match(/(\d+)% chance for Damage of Enemies Hitting you to be Unlucky/i);
    const hasLuckyBlock = /Block chance is Lucky/i.test(ws1Oh.text);
    defenceLoops.push({
      id: "def:shield-block",
      subject: "player",
      title_key: "mechDefBlockTitle",
      status: "solid",
      badge: `${Math.round(ws1Block)}% Block`,
      detail_key: unluckyM
        ? "mechDefBlockUnluckyDesc"
        : (hasLuckyBlock ? "mechDefBlockLuckyDesc" : "mechDefBlockDesc"),
      detail_params: {
        item: ws1Oh.name,
        block: Math.round(ws1Block),
        unlucky: unluckyM ? Number(unluckyM[1]) : 0,
      },
      entities: [{ kind: "item", slot: "Weapon 2", name: ws1Oh.name }],
    });
  }

  if ((allyBuffs.shares_armour_pct > 0 || allyBuffs.shares_evasion_pct > 0) && allyBuffs.defence_share_item) {
    defenceLoops.push({
      id: "def:presence-share",
      subject: "both",
      title_key: "mechDefPresenceShareTitle",
      status: "solid",
      badge: `${allyBuffs.shares_armour_pct || allyBuffs.shares_evasion_pct}% Share`,
      detail_key: "mechDefPresenceShareDesc",
      detail_params: {
        item: allyBuffs.defence_share_item.name,
        armourPct: allyBuffs.shares_armour_pct,
        evaPct: allyBuffs.shares_evasion_pct,
      },
      entities: [{ kind: "item", slot: allyBuffs.defence_share_item.slot, name: allyBuffs.defence_share_item.name }],
    });
  }

  for (const [node, code] of [
    [emergencyAidNode, "mechDefEmergencyAid"],
    [ciNode, "mechDefCI"],
    [momNode, "mechDefMoM"],
    [ebNode, "mechDefEB"],
    [acrobaticsNode, "mechDefAcrobatics"],
  ]) {
    if (!node) continue;
    defenceLoops.push({
      id: `def:${code}`,
      subject: "player",
      title_key: `${code}Title`,
      status: "solid",
      badge: node.name,
      detail_key: `${code}Desc`,
      detail_params: { node: node.name },
      entities: [{ kind: "passive", node_id: String(node.pob_id ?? node.node_id), name: node.name }],
    });
  }

  if (squire) {
    const immunities = [];
    if (squireBoots) {
      if (/Cannot be Knocked Back/i.test(squireBoots.text)) immunities.push("Knockback");
      if (/Cannot be Light Stunned/i.test(squireBoots.text)) immunities.push("Light Stun");
      if (/unaffected by Slows/i.test(squireBoots.text)) immunities.push("Slows");
    }
    defenceLoops.push({
      id: "def:squire-survival",
      subject: "companion",
      title_key: "mechDefSquireSurvivalTitle",
      status: "solid",
      badge: `-${squire.defences?.less_damage_taken_pct ?? 80}% Taken`,
      detail_key: immunities.length ? "mechDefSquireSurvivalBootsDesc" : "mechDefSquireSurvivalDesc",
      detail_params: {
        lessPct: squire.defences?.less_damage_taken_pct ?? 80,
        lifeGear: squire.defences?.flat_life_gear ?? 0,
        boots: squireBoots?.name ?? "—",
        immunities: immunities.join(" / "),
      },
      entities: squireBoots
        ? [{ kind: "companion_item", companion_id: squire.id, slot: "Boots", name: squireBoots.name }]
        : [{ kind: "tab", tab: "sec-companions", name: squire.name }],
    });
  }

  // Persistent Aura & Banner Resistance Layer (Purity + Enduring Legacy Banners + Companion Tree Res)
  if (auraResAudit.sources.length) {
    const pFireBase = Math.round(mapWs1.fire_resistance ?? 0);
    const pColdBase = Math.round(mapWs1.cold_resistance ?? 0);
    const pLightBase = Math.round(mapWs1.lightning_resistance ?? 0);
    const effFire = Math.min(75 + auraResAudit.dread_banner_max_res, pFireBase + auraResAudit.player_delta.fire);
    const effCold = Math.min(75 + auraResAudit.dread_banner_max_res, pColdBase + auraResAudit.player_delta.cold);
    const effLight = Math.min(75 + auraResAudit.dread_banner_max_res, pLightBase + auraResAudit.player_delta.lightning);
    defenceLoops.push({
      id: "def:aura-banner-res",
      subject: squire ? "both" : "player",
      title_key: "mechDefAuraBannerResTitle",
      status: "solid",
      badge: `${effFire}/${effCold}/${effLight}%`,
      detail_key: squire ? "mechDefAuraBannerResBothDesc" : "mechDefAuraBannerResPlayerDesc",
      detail_params: {
        sources: auraResAudit.sources.join(" · "),
        pFire: effFire,
        pCold: effCold,
        pLight: effLight,
        sFire: squire?.defences?.fire_resistance ?? 30,
        sCold: squire?.defences?.cold_resistance ?? 30,
        sLight: squire?.defences?.lightning_resistance ?? 30,
        sChaos: squire?.defences?.chaos_resistance ?? 0,
      },
      entities: auraResAudit.entities.slice(0, 5),
    });
  }

  // Top empirical defence weight from PoB2 scaling
  const topDefWeight = scaling?.defence_weights?.["mapping:ws1"]?.weights?.[0] ?? null;
  if (topDefWeight && Number(topDefWeight.pct_ehp ?? 0) > 0) {
    defenceLoops.push({
      id: "def:top-weight",
      subject: "player",
      title_key: "mechDefTopWeightTitle",
      status: "solid",
      badge: `+${topDefWeight.pct_ehp}% EHP`,
      detail_key: "mechDefTopWeightDesc",
      detail_params: {
        mod: topDefWeight.mod,
        deltaEhp: Math.round(topDefWeight.delta_ehp).toLocaleString("en-US"),
        pct: topDefWeight.pct_ehp,
      },
      entities: [],
    });
  }

  // 4) Breakpoints & Engine Risks
  const breakpoints = [];

  // 4a) Half-finished Iron Will / Crown of Eyes combo
  if (squire && hasIronWill && !hasSpellToAttack) {
    breakpoints.push({
      id: "bp:iron-will-no-coe",
      severity: "error",
      title_key: "mechBpIronWillNoCoeTitle",
      detail_key: "mechBpIronWillNoCoeDesc",
      detail_params: { item: ironWillEntry?.name ?? "Irongrasp", pct: Math.floor((squire.attributes?.strength ?? 0) / 2) },
      entities: ironWillEntry ? [{ kind: "companion_item", companion_id: squire.id, slot: ironWillEntry.slot, name: ironWillEntry.name }] : [],
    });
  }

  // 4b) Companion low resistances due to penalties
  if (squire) {
    const fRes = squire.defences?.fire_resistance ?? 30;
    const cRes = squire.defences?.cold_resistance ?? 30;
    const lRes = squire.defences?.lightning_resistance ?? 30;
    const minCompRes = Math.min(fRes, cRes, lRes);
    if (minCompRes <= 15) {
      const penSources = collectCompanionPenaltySources(squireSlots);
      breakpoints.push({
        id: "bp:squire-low-res",
        severity: minCompRes <= 0 ? "error" : "warning",
        title_key: "mechBpSquireLowResTitle",
        detail_key: penSources.length ? "mechBpSquireLowResPenDesc" : "mechBpSquireLowResDesc",
        detail_params: {
          fire: fRes,
          cold: cRes,
          light: lRes,
          sources: penSources.map((p) => `${p.source} (${p.value}%)`).join(" + "),
        },
        entities: penSources.map((p) => ({ kind: "companion_item", companion_id: squire.id, slot: p.slot, name: p.item })),
      });
    }

    // 4c) Ignored item-granted skills on Squire
    for (const ig of squire.rules?.ignored_granted_skills ?? []) {
      breakpoints.push({
        id: `bp:squire-ignored:${ig.slot}`,
        severity: "info",
        title_key: "mechBpSquireIgnoredSkillTitle",
        detail_key: "mechBpSquireIgnoredSkillDesc",
        detail_params: { item: ig.item, skill: ig.skill },
        entities: [{ kind: "companion_item", companion_id: squire.id, slot: ig.slot, name: ig.item }],
      });
    }

    // 4d) Single active skill on Squire missing +20% dual-skill bonus
    if (squireAttackSkills.length === 1) {
      breakpoints.push({
        id: "bp:squire-single-skill",
        severity: "info",
        title_key: "mechBpSquireSingleSkillTitle",
        detail_key: "mechBpSquireSingleSkillDesc",
        detail_params: { skill: squireAttackSkills[0].name },
        entities: [{ kind: "skill", group_index: squire.skill_group_index, name: squireAttackSkills[0].name }],
      });
    }
  }

  // 4e) Player elemental resistances (WS I) — account for persistent Aura/Banner layers omitted by PoB2
  const pFire = Math.round(mapWs1.fire_resistance ?? 75);
  const pCold = Math.round(mapWs1.cold_resistance ?? 75);
  const pLight = Math.round(mapWs1.lightning_resistance ?? 75);
  const effFire = Math.min(75, pFire + auraResAudit.player_delta.fire);
  const effCold = Math.min(75, pCold + auraResAudit.player_delta.cold);
  const effLight = Math.min(75, pLight + auraResAudit.player_delta.lightning);

  const resGaps = [];
  if (effFire < 75) resGaps.push({ key: "Fire", val: effFire, gap: 75 - effFire });
  if (effCold < 75) resGaps.push({ key: "Cold", val: effCold, gap: 75 - effCold });
  if (effLight < 75) resGaps.push({ key: "Lightning", val: effLight, gap: 75 - effLight });
  if (resGaps.length) {
    const worst = [...resGaps].sort((a, b) => a.val - b.val)[0];
    breakpoints.push({
      id: "bp:player-res-gap",
      severity: worst.val <= 45 ? "error" : "warning",
      title_key: "mechBpPlayerResGapTitle",
      detail_key: "mechBpPlayerResGapDesc",
      detail_params: {
        fire: effFire,
        cold: effCold,
        light: effLight,
        worstName: worst.key,
        worstVal: worst.val,
        worstGap: worst.gap,
      },
      entities: [{ kind: "tab", tab: "sec-stats", name: "Resistances" }],
    });
  } else if (auraResAudit.has_unmodeled_delta && (pFire < 75 || pCold < 75 || pLight < 75)) {
    breakpoints.push({
      id: "bp:player-res-aura-reliant",
      severity: "info",
      title_key: "mechBpAuraResRelianceTitle",
      detail_key: "mechBpAuraResRelianceDesc",
      detail_params: {
        rawFire: pFire,
        rawCold: pCold,
        rawLight: pLight,
        effFire,
        effCold,
        effLight,
        sources: auraResAudit.sources.join(" + "),
      },
      entities: auraResAudit.entities.slice(0, 4),
    });
  }

  // 4f) Weapon Set II cliff (EHP / Block / Fire Res / Spirit over-reservation)
  if (mapWs2 && (ws2Mh || ws2Oh)) {
    const ehp1 = Number(mapWs1.total_ehp ?? 0);
    const ehp2 = Number(mapWs2.total_ehp ?? 0);
    const dropPct = ehp1 > 0 ? Math.round(((ehp1 - ehp2) / ehp1) * 100) : 0;
    const sp2 = Math.round(mapWs2.spirit_unreserved ?? 0);
    const blk1 = Math.round(ws1Block);
    const blk2 = Math.round(ws2Block);
    const fireDrop = Math.round((mapWs1.fire_resistance ?? 0) - (mapWs2.fire_resistance ?? 0));
    if (dropPct >= 25 || sp2 < 0) {
      breakpoints.push({
        id: "bp:ws2-cliff",
        severity: sp2 < 0 ? "error" : "warning",
        title_key: "mechBpWs2CliffTitle",
        detail_key: sp2 < 0 ? "mechBpWs2CliffSpiritDesc" : "mechBpWs2CliffDesc",
        detail_params: {
          dropPct,
          ehp1: Math.round(ehp1).toLocaleString("en-US"),
          ehp2: Math.round(ehp2).toLocaleString("en-US"),
          blk1,
          blk2,
          fireDrop: Math.max(0, fireDrop),
          spirit2: sp2,
        },
        entities: ws2Mh ? [{ kind: "item", slot: "Weapon 1 Swap", name: ws2Mh.name }] : [],
      });
    }
  }

  // 5) Slot Roles (Locked Engine Pieces vs Semi-Locked vs Flexible Upgrade Slots)
  const lockedSlots = [];
  const semiLockedSlots = [];
  const flexibleSlots = [];

  const classifySlot = (owner, slot, entry) => {
    const name = entry.name;
    const text = entry.text;
    const entityRef = owner === "companion"
      ? { kind: "companion_item", companion_id: squire?.id ?? "companion:squire", slot, name }
      : { kind: "item", slot, name };

    // Companion items
    if (owner === "companion") {
      if (/\bIron Will\b/i.test(text)) {
        lockedSlots.push({
          owner,
          slot,
          name,
          base_type: entry.baseType,
          rarity: entry.rarity,
          reason_key: "mechLockIronWill",
          reason_params: { pct: squireIronWillInc || Math.floor((squire?.attributes?.strength ?? 0) / 2) },
          entity: entityRef,
        });
        return;
      }
      if (/Increases and Reductions to Spell damage also apply to Attacks/i.test(text)) {
        lockedSlots.push({
          owner,
          slot,
          name,
          base_type: entry.baseType,
          rarity: entry.rarity,
          reason_key: "mechLockCrownOfEyes",
          reason_params: { pct: squireIronWillInc },
          entity: entityRef,
        });
        return;
      }
      if (slot === "Weapon 1" || /\+\d+ to Level of all (?:Melee|Attack|Projectile|Spell) Skills/i.test(text)) {
        const lvM = text.match(/\+(\d+) to Level of all (?:Melee|Attack|Projectile|Spell) Skills/i);
        semiLockedSlots.push({
          owner,
          slot,
          name,
          base_type: entry.baseType,
          rarity: entry.rarity,
          reason_key: lvM ? "mechSemiSquireLvGear" : "mechSemiSquireWeapon",
          reason_params: { lv: lvM ? Number(lvM[1]) : 0, dps: squire?.offence?.weapon?.total_weapon_dps != null ? round1(squire.offence.weapon.total_weapon_dps) : "—" },
          entity: entityRef,
        });
        return;
      }
      if (/Cannot be Knocked Back|Cannot be Light Stunned|unaffected by Slows/i.test(text)) {
        semiLockedSlots.push({
          owner,
          slot,
          name,
          base_type: entry.baseType,
          rarity: entry.rarity,
          reason_key: "mechSemiSquireImmunity",
          reason_params: {},
          entity: entityRef,
        });
        return;
      }
      flexibleSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechFlexCompanion",
        reason_params: {},
        entity: entityRef,
      });
      return;
    }

    // Player items (skip Flasks & Charms from upgrade-slot locking table)
    if (/^(Flask|Charm)/i.test(slot)) return;

    if (/Linked Minion gains its Modifiers/i.test(text) || /The Hallowed Monarch/i.test(name)) {
      lockedSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechLockRareStealHelm",
        reason_params: { secs: allyBuffs.rare_mod_steal_secs || 60 },
        entity: entityRef,
      });
      return;
    }
    if (/Allies in your Presence gain \d+% of the total Armour/i.test(text) || /The Fallen Formation/i.test(name)) {
      lockedSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechLockPresenceBody",
        reason_params: { pct: allyBuffs.shares_armour_pct || 25 },
        entity: entityRef,
      });
      return;
    }
    if (/Kalandra'?s Touch/i.test(name)) {
      lockedSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechLockKalandra",
        reason_params: {},
        entity: entityRef,
      });
      return;
    }
    if (/Svalinn|Astramentis|Mageblood|Ingenuity/i.test(name)) {
      lockedSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechLockCoreUnique",
        reason_params: { item: name },
        entity: entityRef,
      });
      return;
    }
    if (slot === "Weapon 1" && /Allies in your Presence/i.test(text)) {
      semiLockedSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechSemiPresenceSceptre",
        reason_params: { as: allyBuffs.ally_attack_speed_pct },
        entity: entityRef,
      });
      return;
    }
    if (slot === "Weapon 2" && /Shield|Buckler/i.test(entry.baseType)) {
      semiLockedSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechSemiTankShield",
        reason_params: { block: Math.round(ws1Block) },
        entity: entityRef,
      });
      return;
    }
    if (slot === "Weapon 1 Swap" || slot === "Weapon 2 Swap") {
      flexibleSlots.push({
        owner,
        slot,
        name,
        base_type: entry.baseType,
        rarity: entry.rarity,
        reason_key: "mechFlexWeaponSwap",
        reason_params: {},
        entity: entityRef,
      });
      return;
    }

    // Remaining rare armour / jewellery slots = flexible upgrade targets
    const needRes = resGaps.length > 0;
    flexibleSlots.push({
      owner,
      slot,
      name,
      base_type: entry.baseType,
      rarity: entry.rarity,
      reason_key: (squire && needRes)
        ? "mechFlexPlayerResStr"
        : (needRes ? "mechFlexPlayerRes" : "mechFlexPlayerStat"),
      reason_params: {
        worstRes: resGaps[0]?.key ?? "Resistance",
      },
      entity: entityRef,
    });
  };

  for (const [slot, entry] of squireSlots.entries()) classifySlot("companion", slot, entry);
  for (const [slot, entry] of playerSlots.entries()) classifySlot("player", slot, entry);

  // 6) Playstyle & Combat Rotation (grounded strictly in active skills & buffs)
  const playstyleLoop = [];
  const linkSkill = findSkillGroupByRegex(skillSets, /Link/i);
  const curseAura = findSkillGroupByRegex(skillSets, /Blasphemy/i);
  const persistentSkills = [];
  if (squire) persistentSkills.push(squire.name);
  if (linkSkill) persistentSkills.push(linkSkill.skill.name);
  if (curseAura) persistentSkills.push(curseAura.skill.name);
  const enduringSkill = findSkillGroupByRegex(skillSets, /Enduring Legacy/i);
  if (enduringSkill) persistentSkills.push(enduringSkill.skill.name);

  if (persistentSkills.length) {
    playstyleLoop.push({
      step: 1,
      phase: "setup",
      title_key: "mechRotSetupTitle",
      detail_key: "mechRotSetupDesc",
      detail_params: { skills: persistentSkills.join(" · ") },
    });
  }
  if (squire && (allyBuffs.flat_adds.length || allyBuffs.shares_armour_pct > 0 || bannerSkill)) {
    playstyleLoop.push({
      step: playstyleLoop.length + 1,
      phase: "positioning",
      title_key: "mechRotPresenceTitle",
      detail_key: bannerSkill ? "mechRotPresenceBannerDesc" : "mechRotPresenceDesc",
      detail_params: {
        banner: bannerSkill?.skill.name ?? "Banner",
        armourPct: allyBuffs.shares_armour_pct,
        as: allyBuffs.ally_attack_speed_pct,
      },
    });
  }
  if (squire && squireAttackSkills.length >= 2) {
    playstyleLoop.push({
      step: playstyleLoop.length + 1,
      phase: "burst",
      title_key: "mechRotSquireDualTitle",
      detail_key: squireRageOnHit > 0 ? "mechRotSquireDualRageDesc" : "mechRotSquireDualDesc",
      detail_params: {
        skills: squireAttackSkills.map((s) => s.name).join(" + "),
        rage: squireRageOnHit,
      },
    });
  } else if (topPlayerSkill) {
    playstyleLoop.push({
      step: playstyleLoop.length + 1,
      phase: "burst",
      title_key: "mechRotPlayerBurstTitle",
      detail_key: "mechRotPlayerBurstDesc",
      detail_params: { skill: topPlayerSkill.skill_name },
    });
  }
  if (mapWs2 && (ws2Mh || ws2Oh) && ws1Block >= 20 && ws2Block === 0) {
    playstyleLoop.push({
      step: playstyleLoop.length + 1,
      phase: "caution",
      title_key: "mechRotWsSwapTitle",
      detail_key: "mechRotWsSwapDesc",
      detail_params: {
        ws1Item: ws1Oh?.name ?? "Shield",
        ws2Item: ws2Mh?.name ?? "Weapon II",
      },
    });
  }

  return {
    schema_version: "0.1",
    evidence_source: "deterministic_rule_engine",
    aura_res_audit: auraResAudit,
    identity,
    offense_chains: offenseChains,
    defence_loops: defenceLoops,
    breakpoints,
    slot_roles: {
      locked: lockedSlots,
      semi_locked: semiLockedSlots,
      flexible: flexibleSlots,
    },
    playstyle_loop: playstyleLoop,
    narratives: Array.isArray(narratives) ? narratives : [],
  };
}
