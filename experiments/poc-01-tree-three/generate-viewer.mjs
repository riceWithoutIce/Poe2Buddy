#!/usr/bin/env node
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeOfficialTree, mergeAllocations } from "../../src/passive-tree/tree-normalizer.mjs";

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
const reportSnapshot = process.env.POE2_SNAPSHOT_PATH
  ? resolve(root, process.env.POE2_SNAPSHOT_PATH)
  : resolve(root, ".local/poc-01/reports/snapshot.json");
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

const className = base.character?.class_name ?? "Duelist";
const ascendancyName = base.character?.ascendancy ?? null;
const backgroundKey = String(className).toLowerCase().replace(/\s+/g, "-");
const backgroundPath = resolve(pobTreeDir, `background-${backgroundKey}.webp`);
const groupBgPath = resolve(pobTreeDir, "group-background.webp");
const masteryBgPath = resolve(pobTreeDir, "mastery-effect-active.webp");
const pobTreeLuaPath = resolve(pobTreeDir, "tree.lua");
const localesDir = resolve(root, ".local/poc-01/official-tree/locales");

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
for (const code of ["zh-CN", "zh-TW"]) {
  const pack = await loadOptionalLocale(code);
  if (pack) localePacks[code] = pack;
}

const backgroundImage = existsSync(backgroundPath) ? await readFile(backgroundPath) : null;
const groupBgImage = existsSync(groupBgPath) ? await readFile(groupBgPath) : null;
const masteryBgImage = existsSync(masteryBgPath) ? await readFile(masteryBgPath) : null;
const masteryCoords = existsSync(pobTreeLuaPath) && masteryBgImage
  ? parseMasterySpriteCoords(await readFile(pobTreeLuaPath, "utf8"))
  : new Map();

const tree = normalizeOfficialTree(official, { revision: "main" });
const merged = mergeAllocations(tree, base);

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
  if (connection && Number(connection.orbit) !== 0 && Number.isFinite(connection.orbitX) && Number.isFinite(connection.orbitY)) {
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
  if ((!connection || Number(connection.orbit ?? 0) === 0) && a.group != null && a.group === b.group && a.orbit && a.orbit === b.orbit) {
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

const medallions = [];
for (const [ascId, nodes] of ascNodeGroups.entries()) {
  const meta = ascendancyMetaById.get(ascId);
  const start = nodes.find((n) => n.is_ascendancy_start);
  let cx, cy;
  if (start && meta && (meta.offset_x !== 0 || meta.offset_y !== 0)) {
    cx = start.x + meta.offset_x;
    cy = start.y + meta.offset_y;
  } else {
    const xs = nodes.map((n) => n.x);
    const ys = nodes.map((n) => n.y);
    cx = (Math.min(...xs) + Math.max(...xs)) / 2;
    cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  }
  const maxDist = Math.max(...nodes.map((n) => Math.hypot(n.x - cx, n.y - cy)), 1000);
  const isActive = activeAscendancy?.id === ascId;
  const inActiveClass = Boolean(isActive || meta?.class_name === className);
  medallions.push({
    id: ascId,
    name: meta?.name ?? ascId,
    class_name: meta?.class_name ?? null,
    orig_cx: cx,
    orig_cy: cy,
    cx,
    cy,
    radius: round2(Math.max(1460, maxDist + 160)),
    active: isActive,
    in_active_class: inActiveClass,
    portrait_rect: isActive && meta ? classPortraitRect(meta.class_slot) : null,
  });
}

// Rigid-body separation pass so no two Ascendancy medallions overlap or crowd the main tree.
// Internal node positions and curved arc geometry within each Ascendancy remain 100% preserved.
const MAIN_OUTER_CLEARANCE = 14100;
const MEDALLION_GAP = 540;
medallions.sort((a, b) => a.id.localeCompare(b.id));
for (let iter = 0; iter < 140; iter++) {
  let moved = false;
  for (let i = 0; i < medallions.length; i++) {
    const a = medallions[i];
    // 1) Keep clear of main passive tree outer rim
    const distOrigin = Math.hypot(a.cx, a.cy) || 1;
    const minOrigin = MAIN_OUTER_CLEARANCE + a.radius;
    if (distOrigin < minOrigin) {
      const push = minOrigin - distOrigin;
      a.cx += (a.cx / distOrigin) * push;
      a.cy += (a.cy / distOrigin) * push;
      moved = true;
    }
    // 2) Separate overlapping medallion pairs
    for (let j = i + 1; j < medallions.length; j++) {
      const b = medallions[j];
      let dx = b.cx - a.cx;
      let dy = b.cy - a.cy;
      let dist = Math.hypot(dx, dy);
      const minDist = a.radius + b.radius + MEDALLION_GAP;
      if (dist < minDist) {
        if (dist < 1) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const overlap = minDist - dist;
        const ux = dx / dist;
        const uy = dy / dist;
        const wa = a.active ? 0.15 : 0.5;
        const wb = b.active ? 0.15 : 0.5;
        const sumW = wa + wb;
        a.cx -= ux * overlap * (wa / sumW);
        a.cy -= uy * overlap * (wa / sumW);
        b.cx += ux * overlap * (wb / sumW);
        b.cy += uy * overlap * (wb / sumW);
        moved = true;
      }
    }
  }
  if (!moved) break;
}

const ascShiftById = new Map();
for (const m of medallions) {
  const dx = m.cx - m.orig_cx;
  const dy = m.cy - m.orig_cy;
  ascShiftById.set(m.id, { dx, dy });
  m.cx = round2(m.cx);
  m.cy = round2(m.cy);
  delete m.orig_cx;
  delete m.orig_cy;
}

// Pick the label position around each medallion with maximum clearance from other medallions and the main tree.
for (const m of medallions) {
  const baseAngle = Math.atan2(m.cy, m.cx);
  const labelDist = m.radius + 320;
  let bestX = m.cx + Math.cos(baseAngle) * labelDist;
  let bestY = m.cy + Math.sin(baseAngle) * labelDist;
  let bestScore = -Infinity;
  const offsets = [0, 0.55, -0.55, 1.15, -1.15, 1.75, -1.75, Math.PI];
  for (const off of offsets) {
    const ang = baseAngle + off;
    const lx = m.cx + Math.cos(ang) * labelDist;
    const ly = m.cy + Math.sin(ang) * labelDist;
    let minClear = Math.hypot(lx, ly) - MAIN_OUTER_CLEARANCE;
    for (const other of medallions) {
      if (other === m) continue;
      const clear = Math.hypot(lx - other.cx, ly - other.cy) - other.radius;
      if (clear < minClear) minClear = clear;
    }
    // Slight preference for the natural outward radial direction when clearance is already ample.
    const score = Math.min(minClear, 900) - Math.abs(off) * 45;
    if (score > bestScore) {
      bestScore = score;
      bestX = lx;
      bestY = ly;
    }
  }
  m.label_x = round2(bestX);
  m.label_y = round2(bestY);
}

// Apply rigid-body medallion offsets to ascendancy nodes & curved arc centers.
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

// Compute bounds for active-class view (main + current class ascendancies) and full view (all ascendancies).
const computeGroupBounds = (includeAllAsc) => {
  let minX = mainMinX, maxX = mainMaxX, minY = mainMinY, maxY = mainMaxY;
  for (const m of medallions) {
    if (!includeAllAsc && !m.in_active_class) continue;
    minX = Math.min(minX, m.cx - m.radius - 260);
    maxX = Math.max(maxX, m.cx + m.radius + 260);
    minY = Math.min(minY, m.cy - m.radius - 260);
    maxY = Math.max(maxY, m.cy + m.radius + 260);
  }
  return { min_x: round2(minX), max_x: round2(maxX), min_y: round2(minY), max_y: round2(maxY) };
};
const classBounds = computeGroupBounds(false);
const fullBounds = computeGroupBounds(true);

const activeClassStart = drawableNodes.find((n) => n.classes_start?.includes(className)) ?? null;
const masteryDim = webpDimensions(masteryBgImage);
const groupBgDim = webpDimensions(groupBgImage);
const portraitDim = webpDimensions(backgroundImage);

const compact = {
  tree_version: merged.tree_version,
  character: {
    class_name: className,
    ascendancy: activeAscendancy?.name ?? ascendancyName,
    ascendancy_id: activeAscendancy?.id ?? null,
    level: base.character?.level ?? null,
    main_skill: base.character?.main_skill ?? null,
  },
  source: merged.source,
  locale_packs: localePacks,
  bounds: fullBounds,
  class_bounds: classBounds,
  main_bounds: {
    min_x: round2(mainMinX),
    max_x: round2(mainMaxX),
    min_y: round2(mainMinY),
    max_y: round2(mainMaxY),
  },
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
    medallions,
    masteries: masteryPatterns,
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
      stats: node.stats,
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
const html = template.replace("/*THREE*/", threeModule).replace("/*TREE_DATA*/", data);

await mkdir(output, { recursive: true });
await writeFile(resolve(output, "tree-viewer.html"), html, "utf8");
await writeFile(resolve(output, "tree-snapshot.json"), JSON.stringify(compact, null, 2) + "\n", "utf8");
console.log(resolve(output, "tree-viewer.html"));
