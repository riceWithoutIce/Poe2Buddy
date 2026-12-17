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

function nodeType(node) {
  if (node.ascendancyId) return "ascendancy";
  if (node.isJewelSocket) return "jewel_socket";
  if (node.isKeystone) return "keystone";
  if (node.isNotable) return "notable";
  if (node.isMastery) return "mastery";
  if (node.id?.includes("Start")) return "class_start";
  return "normal";
}

export function normalizeOfficialTree(exportData, { revision = null, source = "grindinggear/poe2-skilltree-export" } = {}) {
  if (!exportData || typeof exportData !== "object" || !exportData.nodes) {
    throw new TypeError("official tree export must contain nodes");
  }
  const nodes = Object.entries(exportData.nodes).map(([pobId, raw]) => ({
    official_id: raw.id ?? null,
    pob_id: String(pobId),
    skill: raw.skill ?? null,
    name: raw.name ?? null,
    type: nodeType(raw),
    icon: raw.icon ?? null,
    stats: Array.isArray(raw.stats) ? raw.stats : [],
    x: Number.isFinite(raw.x) ? raw.x : null,
    y: Number.isFinite(raw.y) ? raw.y : null,
    group: raw.group ?? null,
    orbit: raw.orbit ?? null,
    orbit_index: raw.orbitIndex ?? null,
    connections: Array.isArray(raw.connections) ? raw.connections : [],
    links: Array.isArray(raw.out) ? raw.out.map(String) : [],
    ascendancy_id: raw.ascendancyId ?? null,
  }));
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
    classes: Array.isArray(exportData.classes) ? exportData.classes : [],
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
  const nodes = officialTree.nodes.map((node) => {
    const allocation = byOfficial.get(node.official_id) ?? byPob.get(node.pob_id);
    const mode = Number(allocation?.allocation_mode ?? 0);
    return {
      ...node,
      allocated: allocation?.allocated === true,
      allocation_mode: mode === 1 ? "weapon_set_1" : mode === 2 ? "weapon_set_2" : "shared",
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
    diagnostics,
  };
}

export { sha256 };
