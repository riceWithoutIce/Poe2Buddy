import { createHash } from "node:crypto";
import { mergeAllocations } from "../passive-tree/tree-normalizer.mjs";

const sha256 = (value) =>
  "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");

const issue = (severity, code, message, path = null) => ({
  severity,
  code,
  message,
  path,
});

function normalizeItems(items = {}) {
  return Object.fromEntries(Object.entries(items).map(([slot, raw]) => {
    const lines = String(raw ?? "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return [slot, {
      item_id: `item:${slot.toLowerCase().replaceAll(" ", "-")}`,
      slot,
      raw_text: String(raw ?? ""),
      rarity: lines[0] ?? null,
      display_name: lines[1] ?? null,
      base_type: lines[2] ?? null,
      mods: lines.slice(4),
      source_status: raw ? "parsed" : "unknown",
    }];
  }));
}

function normalizeNodes(snapshot = {}, officialTree = null) {
  const nodes = Array.isArray(snapshot.nodes) ? snapshot.nodes : [];
  const allocations = { shared: [], weapon_set_1: [], weapon_set_2: [] };
  const normalized = nodes.map((node) => {
    const mode = Number(node.allocation_mode ?? node.allocMode ?? 0);
    const allocationMode = mode === 1 ? "weapon_set_1" : mode === 2 ? "weapon_set_2" : "shared";
    if (node.allocated) allocations[allocationMode].push(String(node.id));
    return {
      node_id: String(node.id),
      official_id: node.official_id ?? null,
      name: node.name ?? null,
      x: Number.isFinite(node.x) ? node.x : null,
      y: Number.isFinite(node.y) ? node.y : null,
      links: Array.isArray(node.links) ? node.links.map(String) : [],
      stats: Array.isArray(node.stats) ? node.stats : [],
      ascendancy_id: node.ascendancy_id ?? null,
      allocation_mode: allocationMode,
      allocated: node.allocated === true,
      source_status: officialTree && node.official_id ? "matched" : "pob_only",
    };
  });
  return { tree_version: snapshot.tree_version ?? null, nodes: normalized, allocations };
}

export function buildModelFromPob2Load({ buildXml, loadResponse, officialTree = null, importedAt = new Date().toISOString() }) {
  if (typeof buildXml !== "string" || !buildXml.includes("<PathOfBuilding2")) {
    throw new TypeError("buildXml must contain a PathOfBuilding2 root");
  }
  if (!loadResponse || loadResponse.status !== "ok") {
    throw new Error("PoB2 load response must have status ok");
  }
  const result = loadResponse.result ?? {};
  const metrics = result.metrics ?? {};
  const snapshot = result.snapshot ?? {};
  const inputHash = result.build_hash ?? sha256(buildXml);
  const diagnostics = [];

  const character = {
    class_name: metrics.class_name ?? null,
    ascendancy: metrics.ascendancy ?? null,
    level: Number.isFinite(metrics.level) ? metrics.level : null,
    attributes: {
      strength: metrics.strength ?? null,
      dexterity: metrics.dexterity ?? null,
      intelligence: metrics.intelligence ?? null,
    },
  };
  if (!character.class_name) diagnostics.push(issue("error", "class_missing", "PoB2 did not return a class", "character.class_name"));
  if (!character.ascendancy) diagnostics.push(issue("warning", "ascendancy_missing", "PoB2 did not return an Ascendancy", "character.ascendancy"));
  if (!metrics.main_skill) diagnostics.push(issue("error", "main_skill_missing", "PoB2 did not identify a main skill", "skills"));

  const passiveTree = officialTree ? mergeAllocations(officialTree, snapshot) : normalizeNodes(snapshot);
  if (!passiveTree.tree_version) diagnostics.push(issue("warning", "tree_version_missing", "Passive Tree version is unavailable", "passive_tree.tree_version"));
  if (!passiveTree.nodes.length) diagnostics.push(issue("warning", "passive_tree_empty", "No Passive Tree nodes were returned", "passive_tree.nodes"));
  if (passiveTree.nodes.some((node) => node.source_status === "pob_only")) {
    diagnostics.push(issue("needs_review", "official_node_mapping_pending", "Some nodes have no official tree mapping", "passive_tree.nodes"));
  }

  return {
    schema_version: "0.1",
    identity: {
      build_id: inputHash,
      input_format: "pob2_xml",
      input_hash: inputHash,
      imported_at: importedAt,
    },
    character,
    equipment_sets: [{
      id: "equipment-set:1",
      active: true,
      weapon_set: snapshot.weapon_set ?? 1,
      slots: normalizeItems(snapshot.items),
    }],
    skill_sets: [{
      id: "skill-set:main",
      weapon_set: snapshot.weapon_set ?? 1,
      active_skill: {
        id: metrics.main_skill ? `skill:${String(metrics.main_skill).toLowerCase().replaceAll(" ", "-")}` : null,
        name: metrics.main_skill ?? null,
        level: null,
      },
      supports: [],
      triggers: [],
      conditions: { frenzy_charges: metrics.frenzy ?? null },
    }],
    passive_tree: passiveTree,
    calculations: [],
    dependencies: [],
    issues: diagnostics,
    recommendations: [],
    evidence: [{
      evidence_id: "evidence:import:pob2",
      source_type: "PathOfBuilding-PoE2",
      engine_version: loadResponse.engine?.version ?? null,
      engine_revision: loadResponse.engine?.revision ?? null,
      input_hash: inputHash,
      generated_at: loadResponse.calculation_context?.generated_at ?? importedAt,
      exact: true,
    }],
    source: {
      format: "pob2_xml",
      raw_input_preserved: true,
      raw_input_hash: inputHash,
    },
  };
}

export function validateBuildModel(model) {
  const diagnostics = [];
  if (!model || typeof model !== "object") return [issue("error", "model_invalid", "BuildModel must be an object")];
  for (const path of ["identity", "character", "equipment_sets", "skill_sets", "passive_tree", "evidence"]) {
    if (model[path] == null) diagnostics.push(issue("error", "field_missing", `BuildModel field is missing: ${path}`, path));
  }
  if (model.source?.raw_input_preserved !== true) diagnostics.push(issue("error", "raw_input_not_preserved", "Original input must be preserved", "source.raw_input_preserved"));
  if (!Array.isArray(model.equipment_sets) || !model.equipment_sets.length) diagnostics.push(issue("error", "equipment_sets_empty", "At least one equipment set is required", "equipment_sets"));
  if (!Array.isArray(model.skill_sets) || !model.skill_sets.length) diagnostics.push(issue("error", "skill_sets_empty", "At least one skill set is required", "skill_sets"));
  return diagnostics;
}

export { sha256 };
