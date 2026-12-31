#!/usr/bin/env node
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeOfficialTree, mergeAllocations } from "../../src/passive-tree/tree-normalizer.mjs";
import { parsePobItem } from "../../src/build-model/parse-item.mjs";
import { buildCompanionsModel } from "../../src/build-model/companion-model.mjs";
import { analyzeBuildMechanics } from "../../src/build-model/build-mechanics.mjs";
import { generateBuildRecommendations } from "../../src/recommendations/build-advisor.mjs";
import { loadPob2GemCatalog } from "../../src/pob2/gem-catalog.mjs";
import { loadMessageTable } from "../../src/i18n/i18n.mjs";
import { MOD_TRANSLATION_RULES, GEM_TAG_TRANSLATIONS } from "../../src/i18n/game-i18n.mjs";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve(here, "../..");
const source = resolve(root, ".local/poc-01/official-tree/data.json");
const threePath = resolve(root, ".local/poc-01/three/node_modules/three/build/three.module.min.js");
const threeCorePath = resolve(root, ".local/poc-01/three/node_modules/three/build/three.core.min.js");
const skillsJsonPath = resolve(root, ".local/poc-01/official-tree/assets/skills.json");
const skillsImagePath = resolve(root, ".local/poc-01/official-tree/assets/skills.webp");
const frameJsonPath = resolve(root, ".local/poc-01/official-tree/assets/frame.json");
const frameImagePath = resolve(root, ".local/poc-01/official-tree/assets/frame.webp");
const pobTreeDir = resolve(root, ".local/poc-01/pob2/TreeData/1_0");
const pobAssetsDir = resolve(root, ".local/poc-01/pob2/Assets");
const reportSnapshot = process.env.POE2_SNAPSHOT_PATH
  ? resolve(root, process.env.POE2_SNAPSHOT_PATH)
  : resolve(root, ".local/poc-01/reports/snapshot.json");
const explicitBuildModel = process.env.POE2_BUILD_MODEL_PATH
  ? resolve(root, process.env.POE2_BUILD_MODEL_PATH)
  : reportSnapshot.replace(/-snapshot\.json$/i, "-build-model.json");
const explicitComparisons = process.env.POE2_COMPARISONS_PATH
  ? resolve(root, process.env.POE2_COMPARISONS_PATH)
  : reportSnapshot.replace(/-snapshot\.json$/i, "-comparisons.json");
const explicitScaling = process.env.POE2_SCALING_PATH
  ? resolve(root, process.env.POE2_SCALING_PATH)
  : reportSnapshot.replace(/-snapshot\.json$/i, "-scaling.json");
const explicitCompanionItems = process.env.POE2_COMPANION_ITEMS_PATH
  ? resolve(root, process.env.POE2_COMPANION_ITEMS_PATH)
  : reportSnapshot.replace(/-snapshot\.json$/i, "-squire-items.json");
const output = process.env.POE2_TREE_REPORT_DIR ?? resolve(root, ".local/poc-01/tree-viewer");

const hashBytes = (buf) => `sha256:${createHash("sha256").update(buf).digest("hex")}`;
const round2 = (value) => Math.round(value * 100) / 100;

function webpDimensions(buf) {
  if (!buf || buf.length < 30) return { w: 0, h: 0 };
  const chunk = buf.subarray(12, 16).toString("ascii");
  if (chunk === "VP8X") {
    const w = 1 + buf[24] + (buf[25] << 8) + (buf[26] << 16);
    const h = 1 + buf[27] + (buf[28] << 8) + (buf[29] << 16);
    return { w, h };
  }
  return { w: 0, h: 0 };
}

// Parse sprite coordinates for `mastery-effect-active.webp` from PoB2 TreeData/1_0/tree.lua.
function parseMasterySpriteCoords(luaText) {
  const map = new Map();
  if (!luaText) return map;
  const start = luaText.indexOf('["mastery-effect-active.webp"]={');
  if (start < 0) return map;
  const end = luaText.indexOf('\t\t["skills.webp"]={', start);
  const block = luaText.slice(start, end > start ? end : start + 40000);
  const re = /\["([^"]+)"\]=\{\s*h=(\d+),\s*w=(\d+),\s*x=(\d+),\s*y=(\d+)\s*\}/g;
  for (const match of block.matchAll(re)) {
    map.set(match[1], [Number(match[4]), Number(match[5]), Number(match[3]), Number(match[2])]);
  }
  return map;
}

const official = JSON.parse(await readFile(source, "utf8"));
const skillsAtlas = JSON.parse(await readFile(skillsJsonPath, "utf8"));
const skillsImage = await readFile(skillsImagePath);
const frameAtlas = JSON.parse(await readFile(frameJsonPath, "utf8"));
const frameImage = await readFile(frameImagePath);
const base = JSON.parse(await readFile(reportSnapshot, "utf8"));
const buildModelEarly = existsSync(explicitBuildModel)
  ? JSON.parse(await readFile(explicitBuildModel, "utf8"))
  : null;

const className = base.character?.class_name ?? buildModelEarly?.character?.class_name ?? "Duelist";
const ascendancyName = base.character?.ascendancy ?? buildModelEarly?.character?.ascendancy ?? null;
const backgroundKey = String(className).toLowerCase().replace(/\s+/g, "-");
const backgroundPath = resolve(pobTreeDir, `background-${backgroundKey}.webp`);
const groupBgPath = resolve(pobTreeDir, "group-background.webp");
const masteryBgPath = resolve(pobTreeDir, "mastery-effect-active.webp");
const pobTreeLuaPath = resolve(pobTreeDir, "tree.lua");
const localesDir = resolve(root, ".local/poc-01/official-tree/locales");
const jewelIconsDir = resolve(root, ".local/poc-01/official-tree/assets/jewels");
const itemIconsDir = resolve(root, ".local/poc-01/official-tree/assets/items");
const gemIconsDir = resolve(root, ".local/poc-01/official-tree/assets/gems");
const runeIconsDir = resolve(root, ".local/poc-01/official-tree/assets/runes");

const slugify = (value) =>
  String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function loadOptionalLocale(code) {
  const filePath = resolve(localesDir, `${code}.json`);
  if (!existsSync(filePath)) return null;
  const raw = await readFile(filePath);
  const parsed = JSON.parse(raw.toString("utf8"));
  return {
    code,
    source: parsed.source ?? `.local/poc-01/official-tree/locales/${code}.json`,
    hash: hashBytes(raw),
    nodes: parsed.nodes ?? {},
    ascendancies: parsed.ascendancies ?? {},
    classes: parsed.classes ?? {},
  };
}

const localePacks = {};
const gameLocalePacks = {};
for (const code of ["zh-CN", "zh-TW"]) {
  const pack = await loadOptionalLocale(code);
  if (pack) localePacks[code] = pack;
  const gameFile = resolve(localesDir, `game-${code}.json`);
  if (existsSync(gameFile)) {
    const raw = await readFile(gameFile);
    const parsed = JSON.parse(raw.toString("utf8"));
    gameLocalePacks[code] = {
      code,
      source: parsed.source ?? `.local/poc-01/official-tree/locales/game-${code}.json`,
      hash: hashBytes(raw),
      entities: parsed.entities ?? {},
      descriptions: parsed.descriptions ?? {},
    };
  }
}

const backgroundImage = existsSync(backgroundPath) ? await readFile(backgroundPath) : null;
const groupBgImage = existsSync(groupBgPath) ? await readFile(groupBgPath) : null;
const masteryBgImage = existsSync(masteryBgPath) ? await readFile(masteryBgPath) : null;
const masteryCoords = existsSync(pobTreeLuaPath) && masteryBgImage
  ? parseMasterySpriteCoords(await readFile(pobTreeLuaPath, "utf8"))
  : new Map();

const tree = normalizeOfficialTree(official, { revision: "main" });
const merged = mergeAllocations(tree, base);

const stripTreeMarkup = (text) =>
  String(text ?? "")
    .replace(/<[a-z]+>\{([^}]+)\}/gi, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

const rawVariantsBySkill = new Map();
for (const rawNode of Object.values(official.nodes ?? {})) {
  if (rawNode?.skill != null && Array.isArray(rawNode.variantEffects) && rawNode.variantEffects.length) {
    rawVariantsBySkill.set(String(rawNode.skill), rawNode.variantEffects);
  }
}

function matchVariantEffectId(pobId, nodeStats) {
  const variants = rawVariantsBySkill.get(String(pobId));
  if (!variants?.length || !Array.isArray(nodeStats) || !nodeStats.length) return undefined;
  const statSet = new Set(nodeStats.map(stripTreeMarkup));
  let bestId = undefined;
  let bestScore = 0;
  for (const ve of variants) {
    if (ve?.effect == null || !Array.isArray(ve.stats) || !ve.stats.length) continue;
    const score = ve.stats.reduce((acc, s) => acc + (statSet.has(stripTreeMarkup(s)) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestId = String(ve.effect);
    }
  }
  return bestScore > 0 ? bestId : undefined;
}

// Resolve active class & ascendancy metadata from official tree classes list.
const ascendancyMetaById = new Map();
for (const cls of tree.classes) {
  (cls.ascendancies ?? []).forEach((asc, idx) => {
    if (!asc?.id) return;
    ascendancyMetaById.set(asc.id, {
      id: asc.id,
      name: asc.name ?? null,
      class_name: cls.name,
      class_slot: idx + 1,
      offset_x: Number.isFinite(asc.offsetX) ? asc.offsetX : 0,
      offset_y: Number.isFinite(asc.offsetY) ? asc.offsetY : 0,
      flavour_text: asc.flavourText ?? null,
    });
  });
}
const activeAscendancy = [...ascendancyMetaById.values()].find(
  (asc) => (asc.name && asc.name === ascendancyName) || asc.id === ascendancyName
) ?? null;

// PoB2 background-<class>.webp is a 2x2 sheet (3000x3000) of 1500x1500 portraits.
function classPortraitRect(slot) {
  const s = Math.max(0, Math.min(3, Number(slot) || 0));
  return { x: (s % 2) * 1500, y: Math.floor(s / 2) * 1500, w: 1500, h: 1500 };
}

const frames = skillsAtlas.frames ?? {};
const iconFrame = (icon, node) => {
  if (!icon || node.is_mastery || node.is_only_image || node.type === "class_start") return null;
  const prefixOrder = node.type === "keystone"
    ? ["keystoneActive", "notableActive", "normalActive"]
    : node.type === "notable" || (node.type === "ascendancy" && node.is_notable)
      ? ["notableActive", "normalActive"]
      : ["normalActive", "notableActive", "keystoneActive"];
  for (const prefix of prefixOrder) {
    const rect = frames[`${prefix}:${icon}`]?.frame;
    if (rect) return [rect.x, rect.y, rect.w, rect.h];
  }
  return null;
};

const frameRect = (key) => {
  const rect = frameAtlas.frames?.[`frame:${key}`]?.frame;
  return rect ? [rect.x, rect.y, rect.w, rect.h] : null;
};

// Map official frame.json variants including Blighted, Oracle, Multichoice, and Jewel alt frames.
const nodeFrames = (node) => {
  if (node.is_mastery || node.is_only_image || node.type === "class_start") return null;
  if (node.type === "keystone") return {
    unallocated: frameRect("KeystoneFrameUnallocated"),
    allocated: frameRect("KeystoneFrameAllocated"),
    can_allocate: frameRect("KeystoneFrameCanAllocate"),
  };
  if (node.type === "ascendancy_start") return {
    unallocated: frameRect("AscendancyStartNode"),
    allocated: frameRect("AscendancyStartNode"),
    can_allocate: frameRect("AscendancyStartNode"),
  };
  if (node.type === "ascendancy") {
    if (node.is_multiple_choice || node.is_multiple_choice_option) {
      return {
        unallocated: frameRect("AscendancyFrameMultichoiceUnallocated"),
        allocated: frameRect("AscendancyFrameMultichoiceAllocated"),
        can_allocate: frameRect("AscendancyFrameMultichoiceCanAllocate"),
      };
    }
    if (node.ascendancy_id === "Druid1") {
      const prefix = node.is_notable ? "OracleFrameNotable" : "OracleFrame";
      return {
        unallocated: frameRect(`${prefix}Unallocated`),
        allocated: frameRect(`${prefix}Allocated`),
        can_allocate: frameRect(`${prefix}CanAllocate`),
      };
    }
    const prefix = node.is_notable ? "AscendancyFrameNotable" : "AscendancyFrameNormal";
    return {
      unallocated: frameRect(`${prefix}Unallocated`),
      allocated: frameRect(`${prefix}Allocated`),
      can_allocate: frameRect(`${prefix}CanAllocate`),
    };
  }
  if (node.type === "jewel_socket") {
    if (node.is_blighted) {
      return {
        unallocated: frameRect("JewelSocketAltNormal"),
        allocated: frameRect("JewelSocketAltActive"),
        can_allocate: frameRect("JewelSocketAltCanAllocate"),
      };
    }
    return {
      unallocated: frameRect("JewelFrameUnallocated"),
      allocated: frameRect("JewelFrameAllocated"),
      can_allocate: frameRect("JewelFrameCanAllocate"),
    };
  }
  if (node.type === "notable") {
    const prefix = node.is_blighted ? "BlightedNotableFrame" : "NotableFrame";
    return {
      unallocated: frameRect(`${prefix}Unallocated`),
      allocated: frameRect(`${prefix}Allocated`),
      can_allocate: frameRect(`${prefix}CanAllocate`),
    };
  }
  if (node.unlock_constraint?.ascendancy === "Druid1") {
    return {
      unallocated: frameRect("OracleFrameUnallocated"),
      allocated: frameRect("OracleFrameAllocated"),
      can_allocate: frameRect("OracleFrameCanAllocate"),
    };
  }
  return {
    unallocated: frameRect("PSSkillFrame"),
    allocated: frameRect("PSSkillFrameActive"),
    can_allocate: frameRect("PSSkillFrameHighlighted"),
  };
};

// Exact PoB2 tree-unit diameters (2 * GetNodeTargetSize from PassiveTree.lua).
function nodeSize(node) {
  if (node.type === "keystone") return { frame: 240, icon: 162 };
  if (node.type === "ascendancy_start") return { frame: 100, icon: 0 };
  if (node.type === "ascendancy") {
    return node.is_notable || node.is_multiple_choice || node.is_multiple_choice_option
      ? { frame: 204, icon: 108 }
      : { frame: 160, icon: 76 };
  }
  if (node.type === "jewel_socket") return { frame: 156, icon: 106 };
  if (node.type === "notable") return { frame: 160, icon: 108 };
  if (node.type === "class_start") return { frame: 120, icon: 0 };
  return { frame: 108, icon: 74 };
}

// Keep implemented ascendancies (with a real name) or any ascendancy containing allocated nodes.
const allocatedAscIds = new Set(merged.nodes.filter((n) => n.allocated && n.ascendancy_id).map((n) => n.ascendancy_id));
const validAscIds = new Set(
  [...ascendancyMetaById.values()]
    .filter((asc) => Boolean(asc.name) || allocatedAscIds.has(asc.id))
    .map((asc) => asc.id)
);

// Match PoB2 unlockConstraint visibility & filter out unimplemented placeholder ascendancies.
function isNodeUnlocked(node) {
  if (node.allocated) return true;
  if (node.ascendancy_id && !validAscIds.has(node.ascendancy_id)) return false;
  if (node.unlock_constraint) {
    const requiredAsc = node.unlock_constraint.ascendancy;
    if (requiredAsc && activeAscendancy?.id !== requiredAsc) return false;
  }
  return true;
}

const isDrawableSkillNode = (node) =>
  Number.isFinite(node.x) &&
  Number.isFinite(node.y) &&
  !node.is_mastery &&
  !node.is_only_image &&
  isNodeUnlocked(node);

// First pass of skill nodes (before pruning detached unallocated blighted jewel sockets).
const candidateSkillNodes = merged.nodes.filter(isDrawableSkillNode);
const candidateById = new Map(candidateSkillNodes.map((node) => [node.pob_id, node]));

// Build symmetric visible adjacency & connectors (including exact curved arcs).
const connectors = [];
const visibleNeighbors = new Map();
const seenConnectors = new Set();

function registerNeighbor(aId, bId) {
  let setA = visibleNeighbors.get(aId);
  if (!setA) {
    setA = new Set();
    visibleNeighbors.set(aId, setA);
  }
  setA.add(bId);
}

function shortestArcDelta(a1, a2) {
  let d = a2 - a1;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  return d;
}

function computeArc(a, b, connection) {
  if (connection) {
    if (Number.isFinite(connection.orbitX) && Number.isFinite(connection.orbitY)) {
      const cx = connection.orbitX;
      const cy = connection.orbitY;
      const r1 = Math.hypot(a.x - cx, a.y - cy);
      const r2 = Math.hypot(b.x - cx, b.y - cy);
      if (r1 > 5 && Math.abs(r1 - r2) <= Math.max(4, r1 * 0.03)) {
        const a1 = Math.atan2(a.y - cy, a.x - cx);
        const a2 = Math.atan2(b.y - cy, b.x - cx);
        const delta = shortestArcDelta(a1, a2);
        if (Math.abs(delta) > 0.01 && Math.abs(delta) < Math.PI - 0.005) {
          return { cx: round2(cx), cy: round2(cy), r: round2((r1 + r2) / 2), a1: round2(a1), d: round2(delta) };
        }
      }
    }
    // Explicit connection entry with orbit: 0 and no orbitX/orbitY (PoB2 orbit=2147483647)
    // explicitly overrides same-group same-orbit curvature and forces a straight line.
    return null;
  }
  if (a.group != null && a.group === b.group && a.orbit && a.orbit === b.orbit) {
    const group = tree.groups[String(a.group)];
    if (group && Number.isFinite(group.x) && Number.isFinite(group.y)) {
      const r1 = Math.hypot(a.x - group.x, a.y - group.y);
      const r2 = Math.hypot(b.x - group.x, b.y - group.y);
      if (r1 > 5 && Math.abs(r1 - r2) <= Math.max(4, r1 * 0.03)) {
        const a1 = Math.atan2(a.y - group.y, a.x - group.x);
        const a2 = Math.atan2(b.y - group.y, b.x - group.x);
        const delta = shortestArcDelta(a1, a2);
        if (Math.abs(delta) > 0.01 && Math.abs(delta) < Math.PI - 0.005) {
          return { cx: round2(group.x), cy: round2(group.y), r: round2((r1 + r2) / 2), a1: round2(a1), d: round2(delta) };
        }
      }
    }
  }
  return null;
}

for (const node of candidateSkillNodes) {
  const outgoing = new Map((node.connections ?? []).map((conn) => [String(conn.to ?? ""), conn]));
  for (const to of node.links ?? []) {
    const other = candidateById.get(to);
    if (!other) continue;
    if (node.hide_connection || other.hide_connection) continue;
    if ((node.ascendancy_id ?? null) !== (other.ascendancy_id ?? null)) continue;

    const key = node.pob_id < to ? `${node.pob_id}:${to}` : `${to}:${node.pob_id}`;
    if (seenConnectors.has(key)) continue;
    seenConnectors.add(key);

    registerNeighbor(node.pob_id, to);
    registerNeighbor(to, node.pob_id);

    const connection = outgoing.get(to)
      ?? (other.connections ?? []).find((item) => String(item.to ?? "") === node.pob_id)
      ?? null;
    const arc = computeArc(node, other, connection);

    let state = "normal";
    let mode = "shared";
    if (node.allocated && other.allocated) {
      state = "active";
      if (node.allocation_mode === "weapon_set_1" || other.allocation_mode === "weapon_set_1") mode = "weapon_set_1";
      else if (node.allocation_mode === "weapon_set_2" || other.allocation_mode === "weapon_set_2") mode = "weapon_set_2";
    } else if (node.allocated || other.allocated) {
      state = "intermediate";
    }

    connectors.push({
      a: node.pob_id,
      b: to,
      asc: node.ascendancy_id ?? null,
      state,
      mode,
      arc,
    });
  }
}

// Hide detached unallocated blighted jewel sockets (e.g. Sinister Jewel Sockets parked beside hub).
const drawableNodes = candidateSkillNodes.filter((node) => {
  if (node.allocated) return true;
  if (node.is_blighted && node.is_jewel_socket && !(visibleNeighbors.get(node.pob_id)?.size > 0)) {
    return false;
  }
  return true;
});

// Build Mastery cluster watermark patterns (435 clusters -> 63 unique patterns in mastery-effect-active.webp).
const allocatedGroups = new Set(drawableNodes.filter((n) => n.allocated && n.group != null).map((n) => String(n.group)));
const allocatedIds = new Set(drawableNodes.filter((node) => node.allocated).map((node) => node.pob_id));
const masteryPatterns = [];
if (masteryBgImage && masteryCoords.size > 0) {
  for (const node of merged.nodes) {
    if (!node.is_mastery || !Number.isFinite(node.x) || !Number.isFinite(node.y)) continue;
    if (!node.active_effect_image) continue;
    const rect = masteryCoords.get(node.active_effect_image);
    if (!rect) continue;
    const groupActive = (node.group != null && allocatedGroups.has(String(node.group)))
      || (node.links ?? []).some((id) => allocatedIds.has(id));
    masteryPatterns.push({
      x: round2(node.x),
      y: round2(node.y),
      rect,
      active: groupActive,
    });
  }
}

// Compute main tree bounds (excluding Ascendancy islands) and Ascendancy medallions.
let mainMinX = Infinity, mainMaxX = -Infinity, mainMinY = Infinity, mainMaxY = -Infinity;
const ascNodeGroups = new Map();
for (const node of drawableNodes) {
  if (!node.ascendancy_id) {
    if (node.x < mainMinX) mainMinX = node.x;
    if (node.x > mainMaxX) mainMaxX = node.x;
    if (node.y < mainMinY) mainMinY = node.y;
    if (node.y > mainMaxY) mainMaxY = node.y;
  } else {
    let list = ascNodeGroups.get(node.ascendancy_id);
    if (!list) {
      list = [];
      ascNodeGroups.set(node.ascendancy_id, list);
    }
    list.push(node);
  }
}

const ascendancies = [];
const ascShiftById = new Map();
for (const [ascId, nodes] of ascNodeGroups.entries()) {
  const meta = ascendancyMetaById.get(ascId);
  const start = nodes.find((n) => n.is_ascendancy_start);
  let origCx, origCy;
  if (start && meta && (meta.offset_x !== 0 || meta.offset_y !== 0)) {
    origCx = start.x + meta.offset_x;
    origCy = start.y + meta.offset_y;
  } else {
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    origCx = (Math.min(...xs) + Math.max(...xs)) / 2;
    origCy = (Math.min(...ys) + Math.max(...ys)) / 2;
  }
  // Translate every Ascendancy rigidly to the central (0, 0) hub wheel (matching in-game PoE2!).
  const dx = -origCx;
  const dy = -origCy;
  ascShiftById.set(ascId, { dx, dy });

  const isActive = activeAscendancy?.id === ascId;
  const inActiveClass = Boolean(isActive || meta?.class_name === className);
  ascendancies.push({
    id: ascId,
    name: meta?.name ?? ascId,
    class_name: meta?.class_name ?? null,
    class_slot: meta?.class_slot ?? 0,
    active: isActive,
    in_active_class: inActiveClass,
    portrait_rect: inActiveClass && meta ? classPortraitRect(meta.class_slot) : null,
  });
}

// Sort ascendancies: active first, then same class, then alphabetical by class & name.
ascendancies.sort((a, b) => {
  if (a.active !== b.active) return a.active ? -1 : 1;
  if (a.in_active_class !== b.in_active_class) return a.in_active_class ? -1 : 1;
  const clsCmp = String(a.class_name ?? "").localeCompare(String(b.class_name ?? ""));
  if (clsCmp !== 0) return clsCmp;
  return String(a.name ?? "").localeCompare(String(b.name ?? ""));
});

// Apply rigid-body translation to center all Ascendancy nodes & curved arc centers at (0, 0).
for (const node of drawableNodes) {
  if (!node.ascendancy_id) continue;
  const shift = ascShiftById.get(node.ascendancy_id);
  if (shift) {
    node.x += shift.dx;
    node.y += shift.dy;
  }
}
for (const conn of connectors) {
  if (!conn.asc || !conn.arc) continue;
  const shift = ascShiftById.get(conn.asc);
  if (shift) {
    conn.arc.cx = round2(conn.arc.cx + shift.dx);
    conn.arc.cy = round2(conn.arc.cy + shift.dy);
  }
}

const mainBounds = {
  min_x: round2(mainMinX),
  max_x: round2(mainMaxX),
  min_y: round2(mainMinY),
  max_y: round2(mainMaxY),
};

const activeClassStart = drawableNodes.find((n) => n.classes_start?.includes(className)) ?? null;
const masteryDim = webpDimensions(masteryBgImage);
const groupBgDim = webpDimensions(groupBgImage);
const portraitDim = webpDimensions(backgroundImage);

// Parse PoB2 jewel raw text into clean structured mods (resolving {range:x}(a-b) values).
function resolveRangeMod(line) {
  const rangeMatch = line.match(/\{range:([0-9.]+)\}/);
  const ratio = rangeMatch ? Number(rangeMatch[1]) : null;
  let kind = "explicit";
  if (line.includes("{fractured}")) kind = "fractured";
  else if (line.includes("{crafted}")) kind = "crafted";
  else if (line.includes("{desecrated}")) kind = "desecrated";
  let text = line.replace(/\{[^}]+\}/g, "").trim();
  if (ratio !== null && Number.isFinite(ratio)) {
    text = text.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, lo, hi) => {
      const a = Number(lo), b = Number(hi);
      const val = a + (b - a) * ratio;
      return Number.isInteger(a) && Number.isInteger(b) ? String(Math.round(val)) : String(Math.round(val * 10) / 10);
    });
  }
  return { text, kind };
}

// Exact PoB2 jewel radii (Modules/Data.lua * PassiveTreeJewelDistanceMultiplier 0.84).
const JEWEL_RADIUS_MULTIPLIER = 0.84;
const JEWEL_RADIUS_OUTER = {
  small: 1000 * JEWEL_RADIUS_MULTIPLIER,
  medium: 1150 * JEWEL_RADIUS_MULTIPLIER,
  large: 1300 * JEWEL_RADIUS_MULTIPLIER,
  "very large": 1500 * JEWEL_RADIUS_MULTIPLIER,
  "increased small": 1400 * JEWEL_RADIUS_MULTIPLIER,
  "increased medium": 1610 * JEWEL_RADIUS_MULTIPLIER,
  "increased large": 1820 * JEWEL_RADIUS_MULTIPLIER,
  "increased very large": 2100 * JEWEL_RADIUS_MULTIPLIER,
};

function resolveJewelRadiusOuter(label) {
  if (!label) return null;
  const val = JEWEL_RADIUS_OUTER[String(label).trim().toLowerCase()];
  return Number.isFinite(val) ? round2(val) : null;
}

const nodeByLowerName = new Map();
for (const n of drawableNodes) {
  if (n.name && !n.ascendancy_id) {
    const key = n.name.trim().toLowerCase();
    if (!nodeByLowerName.has(key) || n.is_keystone || n.is_notable) {
      nodeByLowerName.set(key, n);
    }
  }
}

function parseJewel(rawJewel) {
  const lines = String(rawJewel.raw ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let radius = null, itemLevel = null, limitedTo = null, catalyst = null, corrupted = false;
  let implicitsStart = -1, implicitCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("Radius:")) radius = line.slice(7).trim();
    else if (line.startsWith("Item Level:")) itemLevel = Number(line.slice(11).trim()) || null;
    else if (line.startsWith("Limited to:")) limitedTo = line.slice(11).trim();
    else if (line.startsWith("Catalyst:")) catalyst = line.slice(9).trim();
    else if (line.startsWith("Implicits:")) {
      implicitCount = Number(line.slice(10).trim()) || 0;
      implicitsStart = i + 1;
    }
  }
  const implicitMods = [];
  const explicitMods = [];
  if (implicitsStart >= 0) {
    for (let i = implicitsStart; i < lines.length; i++) {
      const line = lines[i];
      if (line === "Corrupted") {
        corrupted = true;
        continue;
      }
      if (/^(Unique ID|Crafted|Prefix|Suffix|Catalyst|CatalystQuality|Item Level|LevelReq|Radius|Limited to):/i.test(line)) {
        continue;
      }
      const parsed = resolveRangeMod(line);
      if (!parsed.text) continue;
      if (i < implicitsStart + implicitCount) implicitMods.push(parsed);
      else explicitMods.push(parsed);
    }
  }

  // Detect Keystone-centered jewels such as "Passives in Radius of Necromantic Talisman can be Allocated".
  let radiusCenter = null;
  const combinedMods = explicitMods.map((m) => m.text).join(" ");
  const keystoneMatch = combinedMods.match(/in Radius of ([A-Za-z' -]+?) can be Allocated/i);
  if (keystoneMatch) {
    const target = nodeByLowerName.get(keystoneMatch[1].trim().toLowerCase());
    if (target) {
      radiusCenter = {
        node_id: target.pob_id,
        name: target.name,
        x: round2(target.x),
        y: round2(target.y),
      };
    }
  }

  return {
    node_id: String(rawJewel.node_id),
    title: rawJewel.title ?? lines[1] ?? null,
    base_name: rawJewel.base_name ?? lines[2] ?? null,
    rarity: rawJewel.rarity ?? null,
    radius,
    radius_outer: resolveJewelRadiusOuter(radius),
    radius_inner: 0,
    radius_center: radiusCenter,
    item_level: itemLevel,
    limited_to: limitedTo,
    catalyst,
    corrupted,
    implicit_mods: implicitMods,
    mods: explicitMods,
  };
}

const jewelByNodeId = new Map(
  (Array.isArray(base.jewels) ? base.jewels : []).map((j) => [String(j.node_id), parseJewel(j)])
);

const jewelIcons = {};
for (const jewel of jewelByNodeId.values()) {
  const candidates = [slugify(jewel.title), slugify(jewel.base_name)].filter(Boolean);
  for (const key of candidates) {
    for (const ext of ["webp", "png"]) {
      const filePath = resolve(jewelIconsDir, `${key}.${ext}`);
      if (!existsSync(filePath)) continue;
      if (!jewelIcons[key]) {
        const bytes = await readFile(filePath);
        jewelIcons[key] = {
          data_url: `data:image/${ext};base64,${bytes.toString("base64")}`,
          source: `.local/poc-01/official-tree/assets/jewels/${key}.${ext}`,
          hash: hashBytes(bytes),
        };
      }
      jewel.icon_key = key;
      break;
    }
    if (jewel.icon_key) break;
  }
}

const buildModel = explicitBuildModel !== reportSnapshot && existsSync(explicitBuildModel)
  ? JSON.parse(await readFile(explicitBuildModel, "utf8"))
  : null;

const notableIdByLowerName = new Map();
for (const node of drawableNodes) {
  if (node.is_notable && node.name && !notableIdByLowerName.has(node.name.toLowerCase())) {
    notableIdByLowerName.set(node.name.toLowerCase(), node.pob_id);
  }
}

const itemIcons = {};
async function resolveItemIconKey(item) {
  const candidates = [
    slugify(item.name),
    slugify(item.base_type),
    slugify(item.slot),
  ].filter(Boolean);
  for (const key of candidates) {
    for (const ext of ["webp", "png"]) {
      const filePath = resolve(itemIconsDir, `${key}.${ext}`);
      if (!existsSync(filePath)) continue;
      if (!itemIcons[key]) {
        const bytes = await readFile(filePath);
        itemIcons[key] = {
          data_url: `data:image/${ext};base64,${bytes.toString("base64")}`,
          source: `.local/poc-01/official-tree/assets/items/${key}.${ext}`,
          hash: hashBytes(bytes),
        };
      }
      return key;
    }
  }
  return null;
}

const runeIcons = {};
async function resolveRuneIconKey(name) {
  const key = slugify(name);
  if (!key) return null;
  if (runeIcons[key]) return key;
  for (const ext of ["webp", "png"]) {
    const filePath = resolve(runeIconsDir, `${key}.${ext}`);
    if (!existsSync(filePath)) continue;
    const bytes = await readFile(filePath);
    runeIcons[key] = {
      data_url: `data:image/${ext};base64,${bytes.toString("base64")}`,
      source: `.local/poc-01/official-tree/assets/runes/${key}.${ext}`,
      hash: hashBytes(bytes),
    };
    return key;
  }
  return null;
}

const parsedEquipment = {};
const rawSlotEntries = buildModel?.equipment_sets?.[0]?.slots
  ? Object.entries(buildModel.equipment_sets[0].slots).map(([slot, item]) => [slot, item.raw_text ?? "", item])
  : Object.entries(base.item_details ?? {}).map(([slot, item]) => [slot, item.raw ?? item.raw_text ?? "", item]);

for (const [slot, rawText, meta] of rawSlotEntries) {
  if (!rawText) continue;
  const parsed = parsePobItem(rawText, {
    slot,
    rarity: meta.rarity,
    display_name: meta.display_name ?? meta.name,
    base_type: meta.base_type,
  });
  parsed.anoint_links = parsed.anoint_notables
    .map((name) => ({ name, pob_id: notableIdByLowerName.get(name.toLowerCase()) ?? null }));
  parsed.icon_key = await resolveItemIconKey(parsed);
  parsed.raw_text = rawText;
  const socketCount = parsed.sockets ? parsed.sockets.split(/\s+/).filter(Boolean).length : 0;
  const totalSockets = Math.max(socketCount, (parsed.runes ?? []).length);
  const socketEntries = [];
  for (let i = 0; i < totalSockets; i += 1) {
    const runeName = parsed.runes?.[i] ?? null;
    socketEntries.push({
      index: i,
      rune_name: runeName,
      icon_key: runeName ? await resolveRuneIconKey(runeName) : null,
    });
  }
  parsed.socket_entries = socketEntries;
  parsedEquipment[slot] = parsed;
}

const parsedJewels = [...jewelByNodeId.entries()].map(([nodeId, jewel]) => ({
  node_id: nodeId,
  ...jewel,
}));

const gemIcons = {};
async function resolveGemIconKey(name) {
  const key = slugify(name);
  if (!key) return null;
  if (gemIcons[key]) return key;
  for (const ext of ["webp", "png"]) {
    const filePath = resolve(gemIconsDir, `${key}.${ext}`);
    if (!existsSync(filePath)) continue;
    const bytes = await readFile(filePath);
    gemIcons[key] = {
      data_url: `data:image/${ext};base64,${bytes.toString("base64")}`,
      source: `.local/poc-01/official-tree/assets/gems/${key}.${ext}`,
      hash: hashBytes(bytes),
    };
    return key;
  }
  return null;
}

const rawSkillGroups = Array.isArray(buildModel?.skill_sets)
  ? buildModel.skill_sets
  : (Array.isArray(base.skill_groups) ? base.skill_groups : []).map((g, idx) => ({
      id: `skill:${idx + 1}`,
      index: idx + 1,
      enabled: g.enabled !== false,
      is_main: Boolean(g.is_main),
      label: g.label ?? null,
      slot: g.slot ?? null,
      source: g.source ?? null,
      weapon_set: g.weapon_set ?? null,
      weapon_sets: g.weapon_sets ?? null,
      active_skill: g.active_skills?.[0] ?? null,
      active_skills: g.active_skills ?? [],
      supports: g.supports ?? [],
    }));

const pob2RootDir = resolve(root, ".local/poc-01/pob2");
const gemCatalog = await loadPob2GemCatalog(pob2RootDir);

const skillGroups = [];
for (const g of rawSkillGroups) {
  const actives = [];
  const srcActives = g.active_skills?.length ? g.active_skills : (g.active_skill ? [g.active_skill] : []);
  for (const a of srcActives) {
    actives.push({
      ...a,
      icon_key: await resolveGemIconKey(a.name),
      detail: gemCatalog.lookup(a.name, a.level),
    });
  }
  const supports = [];
  for (const s of g.supports ?? []) {
    supports.push({
      ...s,
      icon_key: await resolveGemIconKey(s.name),
      detail: gemCatalog.lookup(s.name, s.level),
    });
  }
  skillGroups.push({
    ...g,
    active_skill: actives[0] ?? null,
    active_skills: actives,
    supports,
  });
}

const statIconCandidates = {
  str: ["normalActive:Art/2DArt/SkillIcons/passives/plusstrength.png"],
  dex: ["normalActive:Art/2DArt/SkillIcons/passives/plusdexterity.png"],
  int: ["normalActive:Art/2DArt/SkillIcons/passives/plusintelligence.png"],
  life: ["normalActive:Art/2DArt/SkillIcons/passives/life1.png"],
  es: ["normalActive:Art/2DArt/SkillIcons/passives/EnergyShieldNode.png"],
  ward: ["notableActive:Art/2DArt/SkillIcons/passives/Knight/KnightBlockGuardBuff.png", "normalActive:Art/2DArt/SkillIcons/passives/EnergyShieldNode.png"],
  mana: ["normalActive:Art/2DArt/SkillIcons/passives/mana.png"],
  spirit: ["notableActive:Art/2DArt/SkillIcons/passives/Invoker/InvokerEvasionEnergyShieldGrantsSpirit.png", "notableActive:Art/2DArt/SkillIcons/passives/Tactician/TacticianLessSpiritCostBuff.png"],
  armour: ["normalActive:Art/2DArt/SkillIcons/passives/ArmourAndEnergyShieldNode.png", "normalActive:Art/2DArt/SkillIcons/passives/blockstr.png"],
  evasion: ["normalActive:Art/2DArt/SkillIcons/passives/EvasionNode.png"],
  block: ["normalActive:Art/2DArt/SkillIcons/passives/shieldblock.png"],
  speed: ["normalActive:Art/2DArt/SkillIcons/passives/MovementSpeedandEvasion.png"],
  endurance: ["normalActive:Art/2DArt/SkillIcons/passives/chargestr.png"],
  phys: ["normalActive:Art/2DArt/SkillIcons/passives/PhysicalDamageNode.png"],
  fire: ["normalActive:Art/2DArt/SkillIcons/passives/FireResistNode.png", "normalActive:Art/2DArt/SkillIcons/passives/fireresist.png"],
  cold: ["normalActive:Art/2DArt/SkillIcons/passives/ColdResistNode.png", "normalActive:Art/2DArt/SkillIcons/passives/coldresist.png"],
  light: ["normalActive:Art/2DArt/SkillIcons/passives/LightningResistNode.png"],
  chaos: ["notableActive:Art/2DArt/SkillIcons/passives/AcolyteOfChayulaExtraChaosResistance.png", "normalActive:Art/2DArt/SkillIcons/passives/ChaosDamage.png"],
};
const statIcons = {};
for (const [key, list] of Object.entries(statIconCandidates)) {
  for (const frameKey of list) {
    const rect = frames[frameKey]?.frame;
    if (rect) {
      statIcons[key] = [rect.x, rect.y, rect.w, rect.h];
      break;
    }
  }
}

let comparisonsData = null;
if (existsSync(explicitComparisons)) {
  const rawCmp = JSON.parse(await readFile(explicitComparisons, "utf8"));
  const enrichItemSockets = async (srcItem) => {
    if (!srcItem) return null;
    const copy = { ...srcItem };
    const socketCount = copy.sockets ? copy.sockets.split(/\s+/).filter(Boolean).length : 0;
    const totalSockets = Math.max(socketCount, (copy.runes ?? []).length);
    const socketEntries = [];
    for (let i = 0; i < totalSockets; i += 1) {
      const runeName = copy.runes?.[i] ?? null;
      socketEntries.push({
        index: i,
        rune_name: runeName,
        icon_key: runeName ? await resolveRuneIconKey(runeName) : null,
      });
    }
    copy.socket_entries = socketEntries;
    copy.icon_key = await resolveItemIconKey(copy);
    return copy;
  };
  const items = [];
  for (const cand of rawCmp.items ?? []) {
    items.push({
      ...cand,
      base_item: await enrichItemSockets(cand.base_item),
      item: await enrichItemSockets(cand.item),
    });
  }
  comparisonsData = {
    schema_version: rawCmp.schema_version ?? "0.1",
    base_input_hash: rawCmp.base_input_hash ?? null,
    weapon_set: rawCmp.weapon_set ?? 1,
    scenarios: rawCmp.scenarios ?? ["mapping", "pinnacle"],
    restored_verified: rawCmp.restored_verified === true,
    market_snapshot: rawCmp.market_snapshot ?? null,
    items,
    trees: Array.isArray(rawCmp.trees) ? rawCmp.trees : [],
  };
}

const scalingData = existsSync(explicitScaling)
  ? JSON.parse(await readFile(explicitScaling, "utf8"))
  : null;

const companionItemsSupplement = existsSync(explicitCompanionItems)
  ? JSON.parse(await readFile(explicitCompanionItems, "utf8"))
  : null;

let rawCompanions = Array.isArray(buildModel?.companions) ? buildModel.companions : [];
let extraCompanionIssues = [];
if (companionItemsSupplement || !rawCompanions.length) {
  const synthModel = buildModel ?? {
    character: {
      class_name: className,
      ascendancy: activeAscendancy?.name ?? ascendancyName,
      level: base.character?.level ?? null,
      attributes: base.character?.attributes ?? {},
    },
    equipment_sets: [{ active: true, slots: {} }],
    skill_sets: rawSkillGroups,
    passive_tree: { nodes: merged.nodes },
    calculations: [],
    skill_calculations: [],
  };
  const compRes = buildCompanionsModel({
    buildModel: synthModel,
    snapshot: base,
    companionItems: companionItemsSupplement,
    passiveNodes: merged.nodes,
  });
  rawCompanions = compRes.companions;
  extraCompanionIssues = compRes.diagnostics;
}

const enrichedCompanions = [];
for (const comp of rawCompanions) {
  const enrichedSlots = {};
  for (const [slot, item] of Object.entries(comp.slots ?? {})) {
    const rawText = String(item?.raw_text ?? item?.raw ?? "");
    if (!rawText) continue;
    const parsed = parsePobItem(rawText, {
      slot,
      rarity: item.rarity,
      display_name: item.display_name ?? item.name,
      base_type: item.base_type,
    });
    parsed.anoint_links = parsed.anoint_notables
      .map((name) => ({ name, pob_id: notableIdByLowerName.get(name.toLowerCase()) ?? null }));
    parsed.icon_key = await resolveItemIconKey(parsed);
    parsed.raw_text = rawText;
    const socketCount = parsed.sockets ? parsed.sockets.split(/\s+/).filter(Boolean).length : 0;
    const totalSockets = Math.max(socketCount, (parsed.runes ?? []).length);
    const socketEntries = [];
    for (let i = 0; i < totalSockets; i += 1) {
      const runeName = parsed.runes?.[i] ?? null;
      socketEntries.push({
        index: i,
        rune_name: runeName,
        icon_key: runeName ? await resolveRuneIconKey(runeName) : null,
      });
    }
    parsed.socket_entries = socketEntries;
    enrichedSlots[slot] = parsed;
  }
  enrichedCompanions.push({
    ...comp,
    slots: enrichedSlots,
  });
}

// Attach effective post-gear skill level & official PoB2 multiplier to Squire's socketed attack skills
const squireComp = enrichedCompanions.find((c) => c.kind === "squire") ?? null;
const squireAtkLvBonus = Number(squireComp?.offence?.synergies?.attack_skill_level_bonus ?? 0);
if (squireComp && squireAtkLvBonus > 0) {
  for (const g of skillGroups) {
    const isSquireGrp = (squireComp.skill_group_index != null && Number(g.index) === Number(squireComp.skill_group_index))
      || (g.active_skills ?? []).some((a) => /^Summon Squire$/i.test(String(a.name ?? "")));
    if (!isSquireGrp) continue;
    for (const a of g.active_skills ?? []) {
      if (/^Summon Squire$/i.test(String(a.name ?? ""))) continue;
      const isAtk = a.detail?.gem_type === "Attack"
        || (a.detail?.tags ?? []).some((t) => /attack|melee|strike|slam/i.test(t));
      if (!isAtk || !Number.isFinite(Number(a.level))) continue;
      const effLv = Number(a.level) + squireAtkLvBonus;
      a.effective_level = effLv;
      a.effective_detail = gemCatalog.lookup(a.name, effLv);
    }
  }
}

const baseIssues = Array.isArray(buildModel?.issues) ? buildModel.issues : [];
const mergedIssues = [...baseIssues];
for (const iss of extraCompanionIssues) {
  const dup = mergedIssues.some(
    (e) => e.code === iss.code && e.path === iss.path && e.message === iss.message
  );
  if (!dup) mergedIssues.push(iss);
}

const buildMechanics = buildModel
  ? analyzeBuildMechanics(buildModel, {
      passiveNodes: merged.nodes,
      scaling: scalingData,
      companions: rawCompanions,
    })
  : null;

// Reconcile static PoB2 resistance warnings with persistent Aura/Banner effective resistances
const auraAudit = buildMechanics?.aura_res_audit;
let finalIssues = mergedIssues;
if (auraAudit?.has_unmodeled_delta) {
  const ws1Calc = (buildModel?.calculations ?? []).find((c) => c.scenario === "mapping" && Number(c.weapon_set ?? 1) === 1)?.metrics
    ?? buildModel?.character?.defences
    ?? {};
  const effByEl = {
    fire: Math.min(75, Math.round(ws1Calc.fire_resistance ?? 75) + auraAudit.player_delta.fire),
    cold: Math.min(75, Math.round(ws1Calc.cold_resistance ?? 75) + auraAudit.player_delta.cold),
    lightning: Math.min(75, Math.round(ws1Calc.lightning_resistance ?? 75) + auraAudit.player_delta.lightning),
  };
  const allCapped = effByEl.fire >= 75 && effByEl.cold >= 75 && effByEl.lightning >= 75;
  finalIssues = mergedIssues.filter((iss) => {
    const codeM = String(iss.code ?? "").match(/^(fire|cold|lightning)_resistance_uncapped$/i);
    if (codeM && effByEl[codeM[1].toLowerCase()] >= 75) return false;
    if (iss.code === "resistance_uncapped") {
      const m = String(iss.path ?? "").match(/(fire|cold|lightning)_resistance/i);
      if (m && effByEl[m[1].toLowerCase()] >= 75) return false;
    }
    if (allCapped && iss.code === "resistance_upgrade_slots") return false;
    return true;
  });
  if (allCapped) {
    finalIssues.unshift({
      severity: "info",
      code: "resistance_aura_banner_capped",
      message: `Resistances reach 75% via persistent Auras/Banners (${auraAudit.sources.join(" + ")})`,
      path: "defences.resistances",
      details: {
        raw_fire: Math.round(ws1Calc.fire_resistance ?? 0),
        raw_cold: Math.round(ws1Calc.cold_resistance ?? 0),
        raw_lightning: Math.round(ws1Calc.lightning_resistance ?? 0),
        sources: auraAudit.sources,
      },
    });
  }
}

// Deduplicate dependencies by id (e.g. Grim Shackle duplicate Grants Skill lines in older snapshots)
const rawDeps = Array.isArray(buildModel?.dependencies) ? buildModel.dependencies : [];
const dedupedDeps = [];
const seenDepIds = new Set();
for (const dep of rawDeps) {
  const key = dep.id || `${dep.kind}:${dep.source_name}:${dep.target_name}`;
  if (seenDepIds.has(key)) continue;
  seenDepIds.add(key);
  dedupedDeps.push(dep);
}

const buildOverview = {
  character: buildModel?.character ?? {
    class_name: className,
    ascendancy: activeAscendancy?.name ?? ascendancyName,
    level: base.character?.level ?? null,
    attributes: null,
    requirements: null,
    resources: null,
    defences: null,
  },
  calculations: buildModel?.calculations ?? [],
  skill_calculations: buildModel?.skill_calculations ?? [],
  equipment: parsedEquipment,
  companions: enrichedCompanions,
  mechanics: buildMechanics,
  recommendations: null,
  item_icons: itemIcons,
  gem_icons: gemIcons,
  rune_icons: runeIcons,
  stat_icons: statIcons,
  jewels: parsedJewels,
  skills: skillGroups,
  dependencies: dedupedDeps,
  issues: finalIssues,
  comparisons: comparisonsData,
  scaling: scalingData,
  evidence: buildModel?.evidence?.[0] ?? null,
  source: {
    input_hash: buildModel?.identity?.raw_input_hash ?? buildModel?.source?.input_hash ?? base.build_hash ?? null,
    tree_version: buildModel?.passive_tree?.tree_version ?? merged.tree_version,
  },
};

buildOverview.recommendations = generateBuildRecommendations({
  buildOverview,
  nodes: merged.nodes,
  economy: null,
  league: comparisonsData?.market_snapshot?.league ?? "Conquerors of Wraeclast",
  lang: "cn",
});

const uiChromeFiles = {
  item_unique_l: "itemsheaderuniqueleft.png",
  item_unique_m: "itemsheaderuniquemiddle.png",
  item_unique_r: "itemsheaderuniqueright.png",
  item_rare_l: "itemsheaderrareleft.png",
  item_rare_m: "itemsheaderraremiddle.png",
  item_rare_r: "itemsheaderrareright.png",
  item_magic_l: "itemsheadermagicleft.png",
  item_magic_m: "itemsheadermagicmiddle.png",
  item_magic_r: "itemsheadermagicright.png",
  item_normal_l: "itemsheaderwhiteleft.png",
  item_normal_m: "itemsheaderwhitemiddle.png",
  item_normal_r: "itemsheaderwhiteright.png",
  item_gem_l: "itemsheadergemleft.png",
  item_gem_m: "itemsheadergemmiddle.png",
  item_gem_r: "itemsheadergemright.png",
  sep_unique: "itemsseparatorunique.png",
  sep_rare: "itemsseparatorrare.png",
  sep_magic: "itemsseparatormagic.png",
  sep_normal: "itemsseparatorwhite.png",
  sep_gem: "itemsseparatorgem.png",
  node_normal_l: "normalpassiveheaderleft.png",
  node_normal_m: "normalpassiveheadermiddle.png",
  node_normal_r: "normalpassiveheaderright.png",
  node_notable_l: "notablepassiveheaderleft.png",
  node_notable_m: "notablepassiveheadermiddle.png",
  node_notable_r: "notablepassiveheaderright.png",
  node_keystone_l: "keystonepassiveheaderleft.png",
  node_keystone_m: "keystonepassiveheadermiddle.png",
  node_keystone_r: "keystonepassiveheaderright.png",
  node_jewel_l: "jewelpassiveheaderleft.png",
  node_jewel_m: "jewelpassiveheadermiddle.png",
  node_jewel_r: "jewelpassiveheaderright.png",
  node_asc_l: "ascendancypassiveheaderleft.png",
  node_asc_m: "ascendancypassiveheadermiddle.png",
  node_asc_r: "ascendancypassiveheaderright.png",
  sym_fractured: "fractureditemsymbol.png",
  sym_veiled: "veileditemsymbol.png",
  sym_vaal: "vaalitemicon.png",
  skill_frame: "skillpanelskilliconframe.png",
};
const uiChrome = {};
for (const [key, filename] of Object.entries(uiChromeFiles)) {
  const filePath = resolve(pobAssetsDir, filename);
  if (!existsSync(filePath)) continue;
  const bytes = await readFile(filePath);
  uiChrome[key] = `data:image/png;base64,${bytes.toString("base64")}`;
}

// Embed cached official PoE2 popup2 symbols & optional local client UI pack (.local/ui-pack/)
const cachedChromeDir = resolve(root, ".local/poc-01/official-tree/assets/ui-chrome");
const desecratedSymPath = resolve(cachedChromeDir, "desecrated-symbol.webp");
if (existsSync(desecratedSymPath)) {
  const bytes = await readFile(desecratedSymPath);
  uiChrome.sym_desecrated = `data:image/webp;base64,${bytes.toString("base64")}`;
}

// Embed repo-tracked modular hand-painted dark-gothic UI bitmap textures (experiments/poc-01-tree-three/assets/ui/)
const repoUiDir = resolve(here, "assets/ui");
const repoUiFiles = {
  theme_window_crown: ["window-crown.png", "image/png"],
  theme_inventory_altar: ["inventory-altar.jpg", "image/jpeg"],
  theme_arch_niche_4: ["arch-niche-4.png", "image/png"],
  theme_arch_niche_3: ["arch-niche-3.png", "image/png"],
  theme_portrait_frame: ["portrait-frame.png", "image/png"],
  theme_res_bar_bg: ["res-bar-bg.png", "image/png"],
  theme_socket_ring: ["socket-ring.png", "image/png"],
  theme_stone_tile: ["stone-panel-tile.jpg", "image/jpeg"],
};
for (const [key, [filename, mime]] of Object.entries(repoUiFiles)) {
  const p = resolve(repoUiDir, filename);
  if (!existsSync(p)) continue;
  const bytes = await readFile(p);
  uiChrome[key] = `data:${mime};base64,${bytes.toString("base64")}`;
}

const localUiPackDir = resolve(root, ".local/ui-pack");
for (const slotKey of ["window-crown", "inventory-bg", "character-bg", "socket-ring"]) {
  for (const ext of ["webp", "png", "jpg"]) {
    const p = resolve(localUiPackDir, `${slotKey}.${ext}`);
    if (!existsSync(p)) continue;
    const bytes = await readFile(p);
    const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
    uiChrome[`pack_${slotKey.replaceAll("-", "_")}`] = `data:${mime};base64,${bytes.toString("base64")}`;
    break;
  }
}

// Build offline @font-face declarations for official PoE2 fonts (cached in .local/)
const fontFaceRules = [];
const fontSpecs = [
  ["Poe2Display", "OptimusPrincepsSemiBold.ttf", "font/ttf", "truetype", 600],
  ["Poe2Body", "fontin-regular-webfont.woff", "font/woff", "woff", 400],
  ["Poe2SmallCaps", "fontin-smallcaps-webfont.woff", "font/woff", "woff", 400],
];
for (const [family, filename, mime, format, weight] of fontSpecs) {
  const fp = resolve(cachedChromeDir, filename);
  if (!existsSync(fp)) continue;
  const bytes = await readFile(fp);
  fontFaceRules.push(
    `@font-face{font-family:'${family}';font-weight:${weight};font-style:normal;font-display:swap;src:url('data:${mime};base64,${bytes.toString("base64")}') format('${format}');}`
  );
}
const fontCss = fontFaceRules.join("\n");

const compact = {
  tree_version: merged.tree_version,
  character: {
    class_name: className,
    ascendancy: activeAscendancy?.name ?? ascendancyName,
    ascendancy_id: activeAscendancy?.id ?? null,
    level: base.character?.level ?? null,
    main_skill: base.character?.main_skill ?? null,
  },
  build_overview: buildOverview,
  ui_chrome: uiChrome,
  i18n: loadMessageTable(),
  mod_rules: MOD_TRANSLATION_RULES,
  gem_tags_i18n: GEM_TAG_TRANSLATIONS,
  source: merged.source,
  locale_packs: localePacks,
  game_locale_packs: gameLocalePacks,
  bounds: mainBounds,
  main_bounds: mainBounds,
  icon_atlas: {
    data_url: `data:image/webp;base64,${skillsImage.toString("base64")}`,
    width: skillsAtlas.meta?.size?.w ?? 0,
    height: skillsAtlas.meta?.size?.h ?? 0,
    source: "grindinggear/poe2-skilltree-export/assets/skills.webp",
    revision: "main",
    hash: hashBytes(skillsImage),
  },
  render_model: {
    connectors,
    ascendancies,
    masteries: masteryPatterns,
    jewel_icons: jewelIcons,
    class_start_id: activeClassStart?.pob_id ?? null,
    mastery_atlas: masteryBgImage && masteryPatterns.length
      ? {
          data_url: `data:image/webp;base64,${masteryBgImage.toString("base64")}`,
          width: masteryDim.w || 1952,
          height: masteryDim.h || 1928,
          source: "PathOfBuildingCommunity/PathOfBuilding-PoE2/TreeData/1_0/mastery-effect-active.webp",
          hash: hashBytes(masteryBgImage),
        }
      : null,
    hub_portrait: backgroundImage
      ? {
          data_url: `data:image/webp;base64,${backgroundImage.toString("base64")}`,
          width: portraitDim.w || 3000,
          height: portraitDim.h || 3000,
          center_rect: classPortraitRect(activeAscendancy?.class_name === className ? activeAscendancy.class_slot : 0),
          class_name: className,
          source: `PathOfBuildingCommunity/PathOfBuilding-PoE2/TreeData/1_0/background-${backgroundKey}.webp`,
          hash: hashBytes(backgroundImage),
        }
      : null,
    hub_frame: groupBgImage
      ? {
          data_url: `data:image/webp;base64,${groupBgImage.toString("base64")}`,
          width: groupBgDim.w || 4000,
          height: groupBgDim.h || 2000,
          bg_rect: { x: 2000, y: 0, w: 2000, h: 2000 },
          active_rect: { x: 0, y: 0, w: 2000, h: 2000 },
          source: "PathOfBuildingCommunity/PathOfBuilding-PoE2/TreeData/1_0/group-background.webp",
          hash: hashBytes(groupBgImage),
        }
      : null,
    frame_atlas: {
      data_url: `data:image/webp;base64,${frameImage.toString("base64")}`,
      width: frameAtlas.meta?.size?.w ?? 0,
      height: frameAtlas.meta?.size?.h ?? 0,
      source: "grindinggear/poe2-skilltree-export/assets/frame.webp",
      hash: hashBytes(frameImage),
    },
  },
  nodes: drawableNodes.map((node) => {
    const neighbors = [...(visibleNeighbors.get(node.pob_id) ?? [])];
    const canAllocate = !node.allocated && node.type !== "class_start" && neighbors.some((id) => allocatedIds.has(id));
    const size = nodeSize(node);
    const jewel = jewelByNodeId.get(node.pob_id) ?? undefined;
    const stats = node.allocated && node.pob_stats?.length ? node.pob_stats : node.stats;
    const variantEffectId = matchVariantEffectId(node.pob_id, stats);
    return {
      official_id: node.official_id,
      pob_id: node.pob_id,
      name: node.name,
      type: node.type,
      is_notable: node.is_notable,
      is_blighted: node.is_blighted,
      icon: node.icon,
      icon_frame: iconFrame(node.icon, node),
      frames: nodeFrames(node),
      frame_size: size.frame,
      icon_size: size.icon,
      can_allocate: canAllocate,
      stats,
      variant_effect_id: variantEffectId,
      jewel,
      flavour_text: node.flavour_text.length ? node.flavour_text : undefined,
      recipe: node.recipe.length ? node.recipe : undefined,
      granted_skill: node.granted_skill ?? undefined,
      x: round2(node.x),
      y: round2(node.y),
      links: neighbors,
      ascendancy_id: node.ascendancy_id,
      allocated: node.allocated,
      allocation_mode: node.allocation_mode,
      classes_start: node.classes_start,
      is_ascendancy_start: node.is_ascendancy_start,
    };
  }),
  diagnostics: merged.diagnostics,
};

const three = await readFile(threePath);
const threeCore = await readFile(threeCorePath);
const coreUrl = `data:text/javascript;base64,${threeCore.toString("base64")}`;
const threeSource = three.toString("utf8").replaceAll('"./three.core.min.js"', JSON.stringify(coreUrl));
const threeModule = `const T=await import("data:text/javascript;base64,${Buffer.from(threeSource).toString("base64")}");`;
const template = await readFile(resolve(here, "tree-viewer.template.html"), "utf8");
const data = JSON.stringify(compact).replace(/</g, "\\u003c");
const html = template
  .replace("/*POE2_FONTS*/", fontCss)
  .replace("/*THREE*/", threeModule)
  .replace("/*TREE_DATA*/", data);

await mkdir(output, { recursive: true });
await writeFile(resolve(output, "tree-viewer.html"), html, "utf8");
await writeFile(resolve(output, "tree-snapshot.json"), JSON.stringify(compact, null, 2) + "\n", "utf8");
console.log(resolve(output, "tree-viewer.html"));
