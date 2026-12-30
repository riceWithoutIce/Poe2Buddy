/**
 * Explainability & Linkage helpers for Poe2Buddy build comparisons:
 * 1) Structured item modifier diff (lost / gained / changed / kept)
 * 2) Exact PoB2 Jewel-Radius spatial intersection & Time-Lost scaled bonus calculation for Passive Tree diffs
 * 3) Jewel-socket loss, anoint redundancy, and honest PoB2 engine modeling caveats
 */

const DEFENSIVE_UTILITY_SKILLS = new Set([
  "raise shield",
  "war banner",
  "dread banner",
  "defiance banner",
  "time of need",
  "overwhelming presence",
  "magma barrier",
  "blink",
  "scavenged plating",
  "cast on block",
  "herald of ash",
  "herald of ice",
  "herald of thunder",
  "wind dancer",
  "ghost dance",
  "grim feast",
  "blasphemy",
]);

const UNMODELED_MOD_PATTERNS = [
  { key: "companion_hit_redirect", re: /taken from your.*Companion'?s Life/i },
  { key: "armour_to_elemental", re: /Armour also applies to Elemental/i },
  { key: "presence_allies", re: /Allies in your Presence/i },
  { key: "shapeshifted", re: /while Shapeshifted/i },
  { key: "recently_cond", re: /\bRecently\b/i },
];

// Exact PoB2 jewel radii (Modules/Data.lua * PassiveTreeJewelDistanceMultiplier 0.84).
export const JEWEL_RADIUS_MULTIPLIER = 0.84;
export const JEWEL_RADIUS_OUTER = {
  small: 1000 * JEWEL_RADIUS_MULTIPLIER,
  medium: 1150 * JEWEL_RADIUS_MULTIPLIER,
  large: 1300 * JEWEL_RADIUS_MULTIPLIER,
  "very large": 1500 * JEWEL_RADIUS_MULTIPLIER,
  "increased small": 1400 * JEWEL_RADIUS_MULTIPLIER,
  "increased medium": 1610 * JEWEL_RADIUS_MULTIPLIER,
  "increased large": 1820 * JEWEL_RADIUS_MULTIPLIER,
  "increased very large": 2100 * JEWEL_RADIUS_MULTIPLIER,
};

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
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
      return Number.isInteger(a) && Number.isInteger(b) ? String(Math.round(val)) : String(Math.round(val * 10) / 10);
    });
  }
  return text;
}

function parseJewelLines(rawJewel) {
  if (Array.isArray(rawJewel?.mods) && rawJewel.mods.length) {
    return {
      radius: rawJewel.radius ?? null,
      mods: rawJewel.mods.map((m) => String(m.text ?? m).trim()).filter(Boolean),
    };
  }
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
  return { radius, mods };
}

function resolveJewelRadiusOuter(label, mods = []) {
  let effective = label ? String(label).trim().toLowerCase() : null;
  for (const m of mods) {
    const up = m.match(/Upgrades Radius to\s+(Very Large|Large|Medium|Small)/i);
    if (up) {
      effective = up[1].trim().toLowerCase();
      break;
    }
  }
  if (!effective) return null;
  const val = JEWEL_RADIUS_OUTER[effective];
  return Number.isFinite(val) ? round2(val) : null;
}

function scaleModText(effectText, multiplier) {
  if (!effectText || !Number.isFinite(multiplier) || multiplier === 0) return null;
  const sign = multiplier > 0 ? "+" : "-";
  const absMul = Math.abs(multiplier);
  let scaledAny = false;
  const scaled = effectText.replace(/([+-]?)(\d+(?:\.\d+)?)(%?)/g, (full, _s, numStr, pct) => {
    const v = Number(numStr);
    if (!Number.isFinite(v)) return full;
    scaledAny = true;
    const prod = v * absMul;
    const clean = Number.isInteger(prod) ? String(prod) : String(Math.round(prod * 10) / 10);
    return `${sign}${clean}${pct}`;
  });
  return scaledAny ? scaled : `${sign}${absMul}× ${effectText}`;
}

function collectNormalizedMods(item) {
  if (!item) return [];
  const groups = [
    ...(item.enchants ?? []).map((m) => ({ text: m.text, section: "enchant", kind: m.kind ?? "enchant" })),
    ...(item.rune_mods ?? []).map((m) => ({ text: m.text, section: "rune", kind: "rune" })),
    ...(item.granted_skills ?? []).map((t) => ({ text: t, section: "granted", kind: "granted_skill" })),
    ...(item.implicits ?? []).map((m) => ({ text: m.text, section: "implicit", kind: m.kind ?? "implicit" })),
    ...(item.explicits ?? []).map((m) => ({ text: m.text, section: "explicit", kind: m.kind ?? "explicit" })),
  ];
  return groups
    .map((entry) => ({
      ...entry,
      text: String(entry.text ?? "").trim(),
    }))
    .filter((entry) => Boolean(entry.text));
}

function modSignature(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/\(\s*\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?\s*\)/g, "#")
    .replace(/[+-]?\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

function firstNumericValue(text) {
  const m = String(text ?? "").match(/[+-]?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/**
 * Compares currently equipped item mods against a candidate item's mods.
 * Returns { lost, gained, changed, kept }.
 */
export function diffItemMods(baseItem, candidateItem) {
  const baseMods = collectNormalizedMods(baseItem);
  const candMods = collectNormalizedMods(candidateItem);

  const usedCand = new Set();
  const kept = [];
  const changed = [];
  const lost = [];
  const gained = [];

  const unmatchedBase = [];
  for (const bm of baseMods) {
    const exactIdx = candMods.findIndex((cm, idx) => !usedCand.has(idx) && cm.text.toLowerCase() === bm.text.toLowerCase());
    if (exactIdx >= 0) {
      usedCand.add(exactIdx);
      kept.push({ text: bm.text, section: bm.section });
    } else {
      unmatchedBase.push(bm);
    }
  }

  for (const bm of unmatchedBase) {
    const sig = modSignature(bm.text);
    const sigIdx = candMods.findIndex((cm, idx) => !usedCand.has(idx) && modSignature(cm.text) === sig);
    if (sigIdx >= 0) {
      usedCand.add(sigIdx);
      const cm = candMods[sigIdx];
      const bv = firstNumericValue(bm.text);
      const cv = firstNumericValue(cm.text);
      changed.push({
        before: bm.text,
        after: cm.text,
        section: cm.section,
        delta: bv != null && cv != null ? round2(cv - bv) : null,
      });
    } else {
      lost.push({ text: bm.text, section: bm.section, kind: bm.kind });
    }
  }

  for (let i = 0; i < candMods.length; i += 1) {
    if (!usedCand.has(i)) {
      const cm = candMods[i];
      gained.push({ text: cm.text, section: cm.section, kind: cm.kind });
    }
  }

  return { lost, gained, changed, kept };
}

/**
 * Checks whether a skill name is primarily a defensive/utility skill rather than a primary DPS skill.
 */
export function isDefensiveUtilitySkill(skillName) {
  if (!skillName) return false;
  return DEFENSIVE_UTILITY_SKILLS.has(String(skillName).trim().toLowerCase());
}

/**
 * Analyzes Passive Tree diff linkages against socketed jewels (exact PoB2 radius math),
 * removed/added notables & keystones, socketed jewel-socket loss, and equipment anoint conflicts.
 */
export function analyzeTreeDiffLinkages({
  addedNodes = [],
  removedNodes = [],
  passiveNodes = [],
  jewels = [],
  equipmentSlots = {},
} = {}) {
  const nodeById = new Map();
  const nodeByLowerName = new Map();
  for (const n of passiveNodes ?? []) {
    const id = String(n.pob_id ?? n.node_id ?? n.id ?? "");
    if (!id) continue;
    nodeById.set(id, n);
    if (n.name && !n.ascendancy_id) {
      const key = String(n.name).trim().toLowerCase();
      if (!nodeByLowerName.has(key) || n.type === "keystone" || n.is_keystone || n.type === "notable" || n.is_notable) {
        nodeByLowerName.set(key, n);
      }
    }
  }

  const isNotable = (n) => Boolean(n && (n.type === "notable" || n.is_notable === true));
  const isKeystone = (n) => Boolean(n && (n.type === "keystone" || n.is_keystone === true));
  const isJewelSocket = (n) => Boolean(n && (n.type === "jewel_socket" || n.is_jewel_socket === true));

  const resolvedAdded = addedNodes.map((id) => nodeById.get(String(id))).filter(Boolean);
  const resolvedRemoved = removedNodes.map((id) => nodeById.get(String(id))).filter(Boolean);
  const addedSet = new Set(addedNodes.map(String));
  const removedSet = new Set(removedNodes.map(String));

  const jewelImpacts = [];
  const removedSocketedJewels = [];
  const lostUnmodeledEffects = [];

  for (const rawJewel of jewels ?? []) {
    const socketId = String(rawJewel.node_id ?? "");
    const title = rawJewel.title || rawJewel.display_name || rawJewel.base_name || `Jewel #${socketId}`;
    const baseName = rawJewel.base_name || rawJewel.base_type || null;

    if (removedSet.has(socketId)) {
      removedSocketedJewels.push({ node_id: socketId, title, base_name: baseName });
    }

    const { radius, mods } = parseJewelLines(rawJewel);
    const radiusOuter = Number.isFinite(rawJewel.radius_outer)
      ? rawJewel.radius_outer
      : resolveJewelRadiusOuter(radius, mods);
    const radiusInner = Number.isFinite(rawJewel.radius_inner) ? rawJewel.radius_inner : 0;
    if (!(radiusOuter > 0)) continue;

    // Resolve center: either remote Keystone ("Passives in Radius of X can be Allocated") or the jewel socket itself
    let centerNode = null;
    const ksMatch = mods.join(" ").match(/in Radius of ([A-Za-z' -]+?) can be Allocated/i);
    if (ksMatch) {
      centerNode = nodeByLowerName.get(ksMatch[1].trim().toLowerCase()) ?? null;
    } else if (rawJewel.radius_center?.x != null && rawJewel.radius_center?.y != null) {
      centerNode = rawJewel.radius_center;
    }
    if (!centerNode) {
      centerNode = nodeById.get(socketId) ?? null;
    }
    if (!centerNode || !Number.isFinite(centerNode.x) || !Number.isFinite(centerNode.y)) continue;

    const inRadius = (n) => {
      if (!n || n.ascendancy_id) return false;
      const nid = String(n.pob_id ?? n.node_id ?? n.id ?? "");
      if (nid === socketId) return false;
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) return false;
      const d = Math.hypot(n.x - centerNode.x, n.y - centerNode.y);
      return d <= radiusOuter && d >= radiusInner;
    };

    const addIn = resolvedAdded.filter(inRadius);
    const remIn = resolvedRemoved.filter(inRadius);
    if (!addIn.length && !remIn.length) continue;

    const addedNotables = addIn.filter(isNotable).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name }));
    const removedNotables = remIn.filter(isNotable).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name }));
    const addedSmall = addIn.filter((n) => !isNotable(n) && !isKeystone(n) && !isJewelSocket(n)).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name }));
    const removedSmall = remIn.filter((n) => !isNotable(n) && !isKeystone(n) && !isJewelSocket(n)).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name }));

    const netNotables = addedNotables.length - removedNotables.length;
    const netSmall = addedSmall.length - removedSmall.length;
    const scaledBonuses = [];
    const radiusNotes = [];

    for (const modText of mods) {
      const notableGrant = modText.match(/Notable Passive Skills in Radius also grant\s+(.+)$/i);
      if (notableGrant && netNotables !== 0) {
        const effect = notableGrant[1].trim();
        const scaled = scaleModText(effect, netNotables);
        scaledBonuses.push({
          scope: "notable",
          count_delta: netNotables,
          per_node_effect: effect,
          total_effect: scaled,
          raw_mod: modText,
        });
        if (netNotables < 0 && /(Minions?|Companions?|Allies|Presence|Banner|Aura)/i.test(effect)) {
          lostUnmodeledEffects.push(`${scaled} (${title})`);
        }
        continue;
      }
      const smallGrant = modText.match(/Small Passive Skills in Radius also grant\s+(.+)$/i);
      if (smallGrant && netSmall !== 0) {
        const effect = smallGrant[1].trim();
        const scaled = scaleModText(effect, netSmall);
        scaledBonuses.push({
          scope: "small",
          count_delta: netSmall,
          per_node_effect: effect,
          total_effect: scaled,
          raw_mod: modText,
        });
        if (netSmall < 0 && /(Minions?|Companions?|Allies|Presence|Banner|Aura)/i.test(effect)) {
          lostUnmodeledEffects.push(`${scaled} (${title})`);
        }
        continue;
      }
      if (/Effect of Small Passive Skills in Radius/i.test(modText) && (addedSmall.length || removedSmall.length)) {
        radiusNotes.push(modText);
      } else if (/Effect of Notable Passive Skills in Radius/i.test(modText) && (addedNotables.length || removedNotables.length)) {
        radiusNotes.push(modText);
      } else if (/in Radius of .+ can be Allocated/i.test(modText)) {
        radiusNotes.push(modText);
      }
    }

    jewelImpacts.push({
      socket_id: socketId,
      jewel_title: title,
      jewel_base: baseName,
      radius: radius ?? null,
      radius_center_name: ksMatch ? ksMatch[1].trim() : null,
      added_notables: addedNotables,
      removed_notables: removedNotables,
      added_small_count: addedSmall.length,
      removed_small_count: removedSmall.length,
      net_notables: netNotables,
      net_small: netSmall,
      scaled_bonuses: scaledBonuses,
      radius_notes: radiusNotes,
    });
  }

  // Check removed node direct stats for unmodeled/minion/banner/presence effects
  for (const rn of resolvedRemoved) {
    for (const st of rn.stats ?? []) {
      const clean = String(st).replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2").replace(/\[([^\]]+)\]/g, "$1");
      if (/(Minions?|Companions?|Allies|Banner|Presence Area|Glory)/i.test(clean)) {
        lostUnmodeledEffects.push(`${clean} (${rn.name})`);
      }
    }
  }

  // Check anoint redundancy if an added node is already anointed on equipped gear
  const redundantAnoints = [];
  for (const [slot, rawItem] of Object.entries(equipmentSlots ?? {})) {
    const raw = String(rawItem?.raw ?? rawItem?.raw_text ?? "");
    for (const match of raw.matchAll(/Allocates\s+([^\r\n]+)/gi)) {
      const notableName = match[1].trim();
      const targetNode = nodeByLowerName.get(notableName.toLowerCase());
      const tid = targetNode ? String(targetNode.pob_id ?? targetNode.node_id ?? targetNode.id) : null;
      if (tid && addedSet.has(tid)) {
        redundantAnoints.push({ slot, notable: notableName, node_id: tid });
      }
    }
  }

  return {
    added_notables: resolvedAdded.filter(isNotable).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name })),
    removed_notables: resolvedRemoved.filter(isNotable).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name })),
    added_keystones: resolvedAdded.filter(isKeystone).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name })),
    removed_keystones: resolvedRemoved.filter(isKeystone).map((n) => ({ id: String(n.pob_id ?? n.node_id ?? n.id), name: n.name })),
    jewel_impacts: jewelImpacts,
    removed_socketed_jewels: removedSocketedJewels,
    redundant_anoints: redundantAnoints,
    lost_unmodeled_effects: lostUnmodeledEffects,
  };
}

/**
 * Detects honest PoB2 engine modeling boundaries and key decision caveats for a comparison.
 */
export function detectComparisonCaveats({
  slot = null,
  baseItem = null,
  candidateItem = null,
  equipmentSlots = {},
  mainSkill = null,
  scenarios = {},
  modDiff = null,
  treeVariant = null,
  treeLinkages = null,
} = {}) {
  const caveats = [];
  const seen = new Set();
  const push = (code, severity, details = {}) => {
    if (seen.has(code)) return;
    seen.add(code);
    caveats.push({ code, severity, details });
  };

  if (isDefensiveUtilitySkill(mainSkill)) {
    push("caveat_main_skill_defensive", "warning", { main_skill: mainSkill });
  }

  if (slot === "Ring 1" || slot === "Ring 2") {
    const otherSlot = slot === "Ring 2" ? "Ring 1" : "Ring 2";
    const otherItem = equipmentSlots?.[otherSlot];
    const otherName = String(otherItem?.display_name ?? otherItem?.name ?? otherItem?.title ?? "");
    if (/kalandra'?s touch/i.test(otherName)) {
      push("caveat_kalandra_mirror", "info", { slot, mirror_slot: otherSlot, mirror_item: "Kalandra's Touch" });
    }
  }

  const mapEhp = scenarios?.mapping?.deltas?.total_ehp;
  const pinEhp = scenarios?.pinnacle?.deltas?.total_ehp;
  if (typeof mapEhp === "number" && typeof pinEhp === "number" && mapEhp * pinEhp < 0 && Math.abs(mapEhp) >= 500 && Math.abs(pinEhp) >= 500) {
    push("caveat_scenario_divergence", "warning", {
      mapping_ehp: Math.round(mapEhp),
      pinnacle_ehp: Math.round(pinEhp),
    });
  }

  // Tree diff linkages: socketed jewel removal, jewel-radius scaled impacts, redundant anoints
  if (treeLinkages) {
    if (treeLinkages.removed_socketed_jewels?.length) {
      push("caveat_jewel_socket_lost", "error", {
        jewels: treeLinkages.removed_socketed_jewels.map((j) => j.title),
      });
    }
    if (treeLinkages.jewel_impacts?.length) {
      for (const ji of treeLinkages.jewel_impacts) {
        const key = `caveat_jewel_radius_impact:${ji.socket_id}`;
        if (!seen.has(key)) {
          seen.add(key);
          caveats.push({
            code: "caveat_jewel_radius_impact",
            severity: ji.net_notables < 0 || ji.scaled_bonuses.some((b) => b.count_delta < 0) ? "warning" : "info",
            details: {
              socket_id: ji.socket_id,
              jewel_title: ji.jewel_title,
              radius: ji.radius,
              added_notables: ji.added_notables.map((n) => n.name),
              removed_notables: ji.removed_notables.map((n) => n.name),
              added_small_count: ji.added_small_count,
              removed_small_count: ji.removed_small_count,
              scaled_bonuses: ji.scaled_bonuses,
              radius_notes: ji.radius_notes,
            },
          });
        }
      }
    }
    if (treeLinkages.redundant_anoints?.length) {
      push("caveat_anoint_redundant", "warning", {
        anoints: treeLinkages.redundant_anoints,
      });
    }
  }

  const textsToCheck = [
    ...(modDiff?.lost ?? []).map((m) => m.text),
    ...(modDiff?.gained ?? []).map((m) => m.text),
    ...(treeVariant?.rationale ? [treeVariant.rationale] : []),
  ];
  const matchedUnmodeled = [];
  for (const text of textsToCheck) {
    for (const pat of UNMODELED_MOD_PATTERNS) {
      if (pat.re.test(text) && !matchedUnmodeled.includes(pat.key)) {
        matchedUnmodeled.push(pat.key);
      }
    }
  }
  if (matchedUnmodeled.length) {
    push("caveat_unmodeled_mod", "info", { kinds: matchedUnmodeled });
  }

  const allEquipRaw = Object.values(equipmentSlots ?? {})
    .map((x) => String(x?.raw_text ?? x?.raw ?? ""))
    .join("\n");
  if (/Allies in your Presence/i.test(allEquipRaw) && isDefensiveUtilitySkill(mainSkill)) {
    push("caveat_companion_aura_dps", "info", { main_skill: mainSkill });
  }

  const lostOffenseMods = [
    ...(modDiff?.lost ?? [])
      .map((m) => m.text)
      .filter((t) => /(Minions?|Companions?|Allies in your Presence).*(Damage|Critical|Attack Speed|Cast Speed)/i.test(t)),
    ...(treeLinkages?.lost_unmodeled_effects ?? []).filter((t) => /(Minions?|Companions?|Allies|Banner|Critical)/i.test(t)),
  ];
  if (lostOffenseMods.length) {
    push("caveat_lost_unmodeled_offense", "warning", {
      count: lostOffenseMods.length,
      samples: lostOffenseMods.slice(0, 4),
    });
  }

  return caveats;
}
