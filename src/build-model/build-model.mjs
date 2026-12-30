import { createHash } from "node:crypto";
import { mergeAllocations } from "../passive-tree/tree-normalizer.mjs";
import { analyzeBuild } from "./analyze-build.mjs";
import { buildCompanionsModel } from "./companion-model.mjs";

const sha256 = (value) =>
  "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");

const issue = (severity, code, message, path = null, details = null) => ({
  severity,
  code,
  message,
  path,
  ...(details ? { details } : {}),
});

const numOrNull = (value) => (Number.isFinite(value) ? value : null);

function parseRawItem(slot, raw, detail = null) {
  const rawText = String(detail?.raw ?? raw ?? "");
  const lines = rawText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const rarityLine = lines.find((line) => line.startsWith("Rarity:"));
  const rarity = detail?.rarity ?? (rarityLine ? rarityLine.replace(/^Rarity:\s*/i, "").trim() : lines[0] ?? null);
  const displayName = detail?.title ?? lines[1] ?? null;
  const baseType = detail?.base_name ?? lines[2] ?? null;
  return {
    item_id: detail?.id != null ? `item:${detail.id}` : `item:${slot.toLowerCase().replaceAll(" ", "-")}`,
    slot,
    raw_text: rawText,
    rarity,
    display_name: displayName,
    base_type: baseType,
    item_type: detail?.type ?? null,
    active: detail?.active !== false,
    mods: lines.slice(4),
    source_status: rawText ? "parsed" : "unknown",
  };
}

function normalizeItems(items = {}, itemDetails = null) {
  const details = itemDetails && typeof itemDetails === "object" ? itemDetails : {};
  const slotNames = new Set([...Object.keys(items ?? {}), ...Object.keys(details)]);
  return Object.fromEntries(
    [...slotNames].map((slot) => [slot, parseRawItem(slot, items?.[slot], details[slot] ?? null)])
  );
}

function normalizeJewels(jewels = []) {
  if (!Array.isArray(jewels)) return [];
  return jewels.map((jewel) => ({
    node_id: String(jewel.node_id),
    item_id: jewel.item_id != null ? `item:${jewel.item_id}` : `jewel:${jewel.node_id}`,
    rarity: jewel.rarity ?? null,
    display_name: jewel.title ?? null,
    base_type: jewel.base_name ?? null,
    item_type: jewel.type ?? null,
    raw_text: String(jewel.raw ?? ""),
  }));
}

function normalizeSkillGroups(snapshot = {}, metrics = {}) {
  const groups = Array.isArray(snapshot.skill_groups) ? snapshot.skill_groups : [];
  if (!groups.length) {
    return [{
      id: "skill-set:main",
      index: 1,
      enabled: true,
      is_main: true,
      label: null,
      slot: null,
      source: null,
      weapon_set: snapshot.weapon_set ?? 1,
      weapon_sets: [snapshot.weapon_set ?? 1],
      active_skill: {
        id: metrics.main_skill ? `skill:${String(metrics.main_skill).toLowerCase().replaceAll(" ", "-")}` : null,
        name: metrics.main_skill ?? null,
        level: null,
        quality: null,
      },
      active_skills: metrics.main_skill
        ? [{
            id: `skill:${String(metrics.main_skill).toLowerCase().replaceAll(" ", "-")}`,
            name: metrics.main_skill,
            level: null,
            quality: null,
            enabled: true,
            spirit_reservation: null,
          }]
        : [],
      supports: [],
      triggers: [],
      conditions: { frenzy_charges: numOrNull(metrics.frenzy) },
    }];
  }

  return groups.map((group, idx) => {
    const gems = Array.isArray(group.gems) ? group.gems : [];
    const normalizedGems = gems.map((gem) => {
      const name = gem.name ?? gem.name_spec ?? null;
      return {
        id: gem.skill_id ?? (name ? `skill:${String(name).toLowerCase().replaceAll(" ", "-")}` : null),
        name,
        gem_id: gem.gem_id ?? null,
        level: numOrNull(gem.level),
        quality: numOrNull(gem.quality),
        enabled: gem.enabled !== false,
        is_support: gem.is_support === true,
        is_minion: gem.is_minion === true,
        is_companion: gem.is_companion === true,
        tag_string: gem.tag_string ?? null,
        req_str_weight: numOrNull(gem.req_str_weight),
        req_dex_weight: numOrNull(gem.req_dex_weight),
        req_int_weight: numOrNull(gem.req_int_weight),
        skill_minion: gem.skill_minion ?? null,
        skill_minion_item_set: gem.skill_minion_item_set ?? null,
        spirit_reservation: numOrNull(gem.spirit_reservation),
      };
    });
    const activeSkills = normalizedGems.filter((g) => !g.is_support);
    const supports = normalizedGems.filter((g) => g.is_support);
    const triggers = activeSkills
      .filter((g) => /cast on|trigger|barrier/i.test(String(g.name ?? "")))
      .map((g) => g.name);
    const mainIdx = Math.max(0, (Number(group.main_active_skill) || 1) - 1);
    const primary = activeSkills[mainIdx] ?? activeSkills[0] ?? null;
    const weaponSets = [];
    if (group.set1 !== false) weaponSets.push(1);
    if (group.set2 !== false) weaponSets.push(2);
    const primarySet = weaponSets[0] ?? (snapshot.weapon_set ?? 1);

    return {
      id: `skill-set:${group.index ?? idx + 1}`,
      index: group.index ?? idx + 1,
      enabled: group.enabled !== false,
      is_main: group.is_main === true,
      label: group.label ?? null,
      slot: group.slot ?? null,
      source: group.source ?? null,
      weapon_set: primarySet,
      weapon_sets: weaponSets.length ? weaponSets : [1],
      active_skill: primary
        ? { id: primary.id, name: primary.name, level: primary.level, quality: primary.quality }
        : { id: null, name: null, level: null, quality: null },
      active_skills: activeSkills,
      supports,
      triggers,
      conditions: {
        frenzy_charges: numOrNull(metrics.frenzy_charges ?? metrics.frenzy),
        endurance_charges: numOrNull(metrics.endurance_charges),
        power_charges: numOrNull(metrics.power_charges),
      },
    };
  });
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
  return {
    tree_version: snapshot.tree_version ?? null,
    nodes: normalized,
    allocations,
    jewels: normalizeJewels(snapshot.jewels),
  };
}

export function buildModelFromPob2Load({
  buildXml,
  rawInput = null,
  inputFormat = "pob2_xml",
  rawInputHash = null,
  loadResponse,
  extraCalculations = [],
  skillCalculations = [],
  officialTree = null,
  companionItems = null,
  importedAt = new Date().toISOString(),
}) {
  if (typeof buildXml !== "string" || !buildXml.includes("<PathOfBuilding2")) {
    throw new TypeError("buildXml must contain a PathOfBuilding2 root");
  }
  if (!loadResponse || loadResponse.status !== "ok") {
    throw new Error("PoB2 load response must have status ok");
  }
  const result = loadResponse.result ?? {};
  const metrics = result.metrics ?? {};
  const snapshot = result.snapshot ?? {};
  const xmlHash = result.build_hash ?? sha256(buildXml);
  const inputHash = rawInputHash ?? (rawInput != null ? sha256(rawInput) : xmlHash);
  const diagnostics = [];

  const character = {
    class_name: metrics.class_name ?? null,
    ascendancy: metrics.ascendancy ?? null,
    level: numOrNull(metrics.level),
    attributes: {
      strength: numOrNull(metrics.strength),
      dexterity: numOrNull(metrics.dexterity),
      intelligence: numOrNull(metrics.intelligence),
    },
    requirements: {
      strength: numOrNull(metrics.required_strength),
      dexterity: numOrNull(metrics.required_dexterity),
      intelligence: numOrNull(metrics.required_intelligence),
    },
    resources: {
      life: numOrNull(metrics.life),
      life_unreserved: numOrNull(metrics.life_unreserved),
      energy_shield: numOrNull(metrics.energy_shield),
      ward: numOrNull(metrics.ward),
      mana: numOrNull(metrics.mana),
      mana_unreserved: numOrNull(metrics.mana_unreserved),
      spirit: numOrNull(metrics.spirit),
      spirit_reserved: numOrNull(metrics.spirit_reserved),
      spirit_unreserved: numOrNull(metrics.spirit_unreserved),
    },
    defences: {
      armour: numOrNull(metrics.armour),
      evasion: numOrNull(metrics.evasion),
      block: numOrNull(metrics.block),
      fire_resistance: numOrNull(metrics.fire_resistance),
      cold_resistance: numOrNull(metrics.cold_resistance),
      lightning_resistance: numOrNull(metrics.lightning_resistance),
      chaos_resistance: numOrNull(metrics.chaos_resistance),
      total_ehp: numOrNull(metrics.total_ehp),
      max_hit: {
        physical: numOrNull(metrics.physical_max_hit),
        fire: numOrNull(metrics.fire_max_hit),
        cold: numOrNull(metrics.cold_max_hit),
        lightning: numOrNull(metrics.lightning_max_hit),
        chaos: numOrNull(metrics.chaos_max_hit),
      },
    },
  };

  if (!character.class_name) diagnostics.push(issue("error", "class_missing", "PoB2 did not return a class", "character.class_name"));
  if (!character.ascendancy) diagnostics.push(issue("warning", "ascendancy_missing", "PoB2 did not return an Ascendancy", "character.ascendancy"));
  if (!metrics.main_skill) diagnostics.push(issue("error", "main_skill_missing", "PoB2 did not identify a main skill", "skills"));

  // Requirement & resource diagnostics (never silently zeroed).
  for (const attr of ["strength", "dexterity", "intelligence"]) {
    const cur = character.attributes[attr];
    const req = character.requirements[attr];
    if (cur != null && req != null && cur < req) {
      diagnostics.push(issue("error", "attribute_insufficient", `${attr} (${cur}) is below required (${req})`, `character.attributes.${attr}`, { attribute: attr, current: cur, required: req }));
    }
  }
  if (character.resources.spirit_unreserved != null && character.resources.spirit_unreserved < 0) {
    diagnostics.push(issue("error", "spirit_insufficient", `Unreserved Spirit is negative (${character.resources.spirit_unreserved})`, "character.resources.spirit_unreserved", { current: character.resources.spirit_unreserved, required: 0 }));
  }
  for (const res of ["fire_resistance", "cold_resistance", "lightning_resistance"]) {
    const val = character.defences[res];
    if (val != null && val < 75) {
      diagnostics.push(issue("warning", `${res}_uncapped`, `${res.replace("_", " ")} is ${val}% (below 75% cap)`, `character.defences.${res}`, { current: val, target: 75 }));
    }
  }

  const passiveTree = officialTree
    ? { ...mergeAllocations(officialTree, snapshot), jewels: normalizeJewels(snapshot.jewels) }
    : normalizeNodes(snapshot);
  if (!passiveTree.tree_version) diagnostics.push(issue("warning", "tree_version_missing", "Passive Tree version is unavailable", "passive_tree.tree_version"));
  if (!passiveTree.nodes.length) diagnostics.push(issue("warning", "passive_tree_empty", "No Passive Tree nodes were returned", "passive_tree.nodes"));
  if (passiveTree.nodes.some((node) => node.source_status === "pob_only")) {
    diagnostics.push(issue("needs_review", "official_node_mapping_pending", "Some nodes have no official tree mapping", "passive_tree.nodes"));
  }
  if (Array.isArray(passiveTree.diagnostics)) {
    for (const entry of passiveTree.diagnostics) {
      diagnostics.push(issue(entry.severity ?? "needs_review", entry.code, `PoB2 node ${entry.node_id} not found in official tree snapshot`, "passive_tree.nodes", entry));
    }
  }

  const evidenceId = "evidence:import:pob2";
  const scenario = loadResponse.calculation_context?.scenario ?? "mapping";
  const primaryWs = metrics.weapon_set ?? snapshot.weapon_set ?? 1;
  const calculations = [{
    id: `calc:${scenario}:ws${primaryWs}`,
    scenario,
    weapon_set: primaryWs,
    enemy: metrics.enemy ?? null,
    metrics,
    config: snapshot.config ?? {},
    evidence_id: evidenceId,
  }];
  for (const extra of extraCalculations ?? []) {
    if (!extra?.metrics) continue;
    const sc = extra.scenario ?? "mapping";
    const ws = extra.weapon_set ?? extra.metrics.weapon_set ?? 1;
    const id = `calc:${sc}:ws${ws}`;
    if (calculations.some((c) => c.id === id)) continue;
    calculations.push({
      id,
      scenario: sc,
      weapon_set: ws,
      enemy: extra.metrics.enemy ?? null,
      metrics: extra.metrics,
      config: extra.config ?? snapshot.config ?? {},
      evidence_id: evidenceId,
    });
  }

  const equipmentSets = Array.isArray(snapshot.item_sets) && snapshot.item_sets.length
    ? snapshot.item_sets.map((set) => ({
        id: `equipment-set:${set.id}`,
        title: set.title ?? "Default",
        active: set.active === true,
        weapon_set: set.weapon_set ?? primaryWs,
        slots: normalizeItems(set.items, set.item_details),
      }))
    : [{
        id: `equipment-set:${snapshot.active_item_set?.id ?? 1}`,
        title: snapshot.active_item_set?.title ?? "Default",
        active: true,
        weapon_set: primaryWs,
        slots: normalizeItems(snapshot.items, snapshot.item_details),
      }];
  // Keep active equipment set at index 0 for backward compatibility.
  equipmentSets.sort((a, b) => Number(b.active) - Number(a.active));

  const model = {
    schema_version: "0.1",
    identity: {
      build_id: inputHash,
      input_format: inputFormat,
      input_hash: inputHash,
      imported_at: importedAt,
    },
    character,
    equipment_sets: equipmentSets,
    skill_sets: normalizeSkillGroups(snapshot, metrics),
    passive_tree: passiveTree,
    calculations,
    skill_calculations: Array.isArray(skillCalculations) ? skillCalculations : [],
    companions: [],
    dependencies: [],
    issues: diagnostics,
    recommendations: [],
    evidence: [{
      evidence_id: evidenceId,
      source_type: "PathOfBuilding-PoE2",
      engine_version: loadResponse.engine?.version ?? null,
      engine_revision: loadResponse.engine?.revision ?? null,
      input_hash: inputHash,
      xml_hash: xmlHash,
      generated_at: loadResponse.calculation_context?.generated_at ?? importedAt,
      exact: true,
    }],
    source: {
      format: inputFormat,
      raw_input_preserved: true,
      raw_input_hash: inputHash,
      xml_hash: xmlHash,
    },
  };

  const companionResult = buildCompanionsModel({
    buildModel: model,
    snapshot,
    companionItems,
  });
  model.companions = companionResult.companions;

  const analysis = analyzeBuild(model);
  model.dependencies = analysis.dependencies;
  model.issues = [...model.issues, ...companionResult.diagnostics, ...analysis.diagnostics];
  return model;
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
  if (!model.passive_tree?.allocations) diagnostics.push(issue("error", "passive_allocations_missing", "Passive Tree allocations are missing", "passive_tree.allocations"));
  return diagnostics;
}

export { sha256 };
