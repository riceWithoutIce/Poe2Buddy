import { createHash } from "node:crypto";

const sha256 = (value) =>
  "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function resolveClassesStart(raw, classes) {
  if (Array.isArray(raw.classesStart) && raw.classesStart.length) {
    return raw.classesStart.map(String);
  }
  if (Array.isArray(raw.classStartIndex) && raw.classStartIndex.length) {
    return raw.classStartIndex
      .map((index) => classes[Number(index)]?.name)
      .filter(Boolean);
  }
  return [];
}

function nodeType(node, classesStart = []) {
  if (classesStart.length > 0) return "class_start";
  if (node.isAscendancyStart) return "ascendancy_start";
  if (node.isOnlyImage) return "only_image";
  if (node.isMastery) return "mastery";
  if (node.ascendancyId) return "ascendancy";
  if (node.isJewelSocket) return "jewel_socket";
  if (node.isKeystone) return "keystone";
  if (node.isNotable) return "notable";
  if (node.id?.includes("Start")) return "class_start";
  return "normal";
}

export function normalizeOfficialTree(exportData, { revision = null, source = "grindinggear/poe2-skilltree-export" } = {}) {
  if (!exportData || typeof exportData !== "object" || !exportData.nodes) {
    throw new TypeError("official tree export must contain nodes");
  }
  const classes = Array.isArray(exportData.classes) ? exportData.classes : [];
  const nodes = Object.entries(exportData.nodes)
    .filter(([pobId, raw]) => pobId !== "root" && raw && typeof raw === "object")
    .map(([pobId, raw]) => {
      const classesStart = resolveClassesStart(raw, classes);
      return {
        official_id: raw.id ?? null,
        pob_id: String(pobId),
        skill: raw.skill ?? null,
        name: raw.name ?? null,
        type: nodeType(raw, classesStart),
        icon: raw.icon ?? null,
        active_effect_image: raw.activeEffectImage ?? null,
        stats: Array.isArray(raw.stats) ? raw.stats : [],
        flavour_text: Array.isArray(raw.flavourText) ? raw.flavourText : [],
        recipe: Array.isArray(raw.recipe) ? raw.recipe : [],
        granted_skill: raw.grantedSkill
          ? {
              name: raw.grantedSkill.baseType || raw.grantedSkill.typeLine || raw.grantedSkill.name || null,
              description: raw.grantedSkill.secDescrText ?? null,
            }
          : null,
        unlock_constraint: raw.unlockConstraint ?? null,
        x: Number.isFinite(raw.x) ? raw.x : null,
        y: Number.isFinite(raw.y) ? raw.y : null,
        group: raw.group ?? null,
        orbit: raw.orbit ?? null,
        orbit_index: raw.orbitIndex ?? null,
        connections: Array.isArray(raw.connections) ? raw.connections : [],
        links: Array.isArray(raw.out) ? raw.out.map(String).filter((id) => id !== "root") : [],
        ascendancy_id: raw.ascendancyId ?? null,
        classes_start: classesStart,
        hide_connection: raw.hideConnection === true,
        is_ascendancy_start: raw.isAscendancyStart === true,
        is_only_image: raw.isOnlyImage === true,
        is_jewel_socket: raw.isJewelSocket === true,
        is_keystone: raw.isKeystone === true,
        is_notable: raw.isNotable === true,
        is_mastery: raw.isMastery === true,
        is_blighted: raw.isBlighted === true,
        is_multiple_choice: raw.isMultipleChoice === true,
        is_multiple_choice_option: raw.isMultipleChoiceOption === true,
      };
    });
  const byOfficialId = Object.fromEntries(nodes.filter((node) => node.official_id).map((node) => [node.official_id, node.pob_id]));
  const byPobId = Object.fromEntries(nodes.map((node) => [node.pob_id, node.official_id]));
  return {
    tree: exportData.tree ?? null,
    source,
    revision,
    hash: sha256(stableJson(exportData)),
    bounds: {
      min_x: exportData.min_x ?? null,
      min_y: exportData.min_y ?? null,
      max_x: exportData.max_x ?? null,
      max_y: exportData.max_y ?? null,
    },
    classes,
    groups: exportData.groups ?? {},
    jewel_slots: Array.isArray(exportData.jewelSlots) ? exportData.jewelSlots : [],
    nodes,
    by_official_id: byOfficialId,
    by_pob_id: byPobId,
  };
}

export function mergeAllocations(officialTree, pobSnapshot = {}) {
  if (!officialTree?.nodes) throw new TypeError("officialTree must be normalized");
  const pobNodes = Array.isArray(pobSnapshot.nodes) ? pobSnapshot.nodes : [];
  const byPob = new Map(pobNodes.map((node) => [String(node.id), node]));
  const byOfficial = new Map(pobNodes.filter((node) => node.official_id).map((node) => [node.official_id, node]));
  const diagnostics = [];
  const allocations = { shared: [], weapon_set_1: [], weapon_set_2: [] };
  const nodes = officialTree.nodes.map((node) => {
    const allocation = byOfficial.get(node.official_id) ?? byPob.get(node.pob_id);
    const mode = Number(allocation?.allocation_mode ?? allocation?.allocMode ?? 0);
    const allocationMode = mode === 1 ? "weapon_set_1" : mode === 2 ? "weapon_set_2" : "shared";
    const allocated = allocation?.allocated === true;
    if (allocated) allocations[allocationMode].push(node.pob_id);
    const pobStats = allocated && Array.isArray(allocation?.stats) && allocation.stats.length
      ? allocation.stats
      : null;
    return {
      ...node,
      allocated,
      allocation_mode: allocationMode,
      ...(pobStats ? { pob_stats: pobStats } : {}),
      source_status: allocation ? "matched" : "official_only",
    };
  });
  for (const node of pobNodes) {
    const matched = node.official_id && officialTree.by_official_id[node.official_id]
      ? true : Boolean(officialTree.by_pob_id[String(node.id)]);
    if (!matched) {
      diagnostics.push({ severity: "needs_review", code: "pob_node_not_in_official_tree", node_id: String(node.id), official_id: node.official_id ?? null });
    }
  }
  return {
    tree_version: pobSnapshot.tree_version ?? officialTree.tree ?? null,
    source: { source: officialTree.source, revision: officialTree.revision, hash: officialTree.hash },
    nodes,
    allocations,
    diagnostics,
  };
}

export { sha256 };
