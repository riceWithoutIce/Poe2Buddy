import { decodePob2Input } from "./decode-input.mjs";
import { runPob2Requests } from "./import-build.mjs";
import { parsePobItem } from "../build-model/parse-item.mjs";
import {
  diffItemMods,
  analyzeTreeDiffLinkages,
  detectComparisonCaveats,
} from "../build-model/compare-explain.mjs";

const TRACKED_METRICS = [
  { key: "total_ehp", unit: "num" },
  { key: "damage", unit: "num" },
  { key: "life", unit: "num" },
  { key: "energy_shield", unit: "num" },
  { key: "armour", unit: "num" },
  { key: "block", unit: "pct" },
  { key: "fire_resistance", unit: "pct" },
  { key: "cold_resistance", unit: "pct" },
  { key: "lightning_resistance", unit: "pct" },
  { key: "chaos_resistance", unit: "pct" },
  { key: "physical_max_hit", unit: "num" },
  { key: "fire_max_hit", unit: "num" },
  { key: "cold_max_hit", unit: "num" },
  { key: "lightning_max_hit", unit: "num" },
  { key: "chaos_max_hit", unit: "num" },
  { key: "spirit_unreserved", unit: "num" },
  { key: "movement_speed", unit: "mult" },
];

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Extracts structured gain/loss tradeoffs and verdict from PoB2 deltas & constraint checks.
 * Preserves unknown/null values rather than zeroing them.
 */
export function summarizeScenarioComparison(rawResult) {
  const baseMetrics = rawResult?.base_metrics ?? {};
  const variantMetrics = rawResult?.variant_metrics ?? {};
  const rawDeltas = rawResult?.deltas ?? {};
  const checks = Array.isArray(rawResult?.constraint_checks) ? rawResult.constraint_checks : [];

  const deltas = {};
  const gains = [];
  const losses = [];

  for (const { key, unit } of TRACKED_METRICS) {
    const raw = rawDeltas[key];
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      deltas[key] = null;
      continue;
    }
    const val = round2(raw);
    deltas[key] = val;
    const threshold = unit === "mult" ? 0.005 : 0.5;
    if (val >= threshold) {
      gains.push({ metric: key, delta: val, unit, before: baseMetrics[key] ?? null, after: variantMetrics[key] ?? null });
    } else if (val <= -threshold) {
      losses.push({ metric: key, delta: val, unit, before: baseMetrics[key] ?? null, after: variantMetrics[key] ?? null });
    }
  }

  const hasError = checks.some((c) => c.severity === "error");
  const hasSignificantLoss = losses.some((l) =>
    ["total_ehp", "damage", "life", "fire_resistance", "cold_resistance", "lightning_resistance", "chaos_resistance", "spirit_unreserved"].includes(l.metric)
  );
  const hasSignificantGain = gains.some((g) =>
    ["total_ehp", "damage", "life", "fire_resistance", "cold_resistance", "lightning_resistance", "chaos_resistance", "armour"].includes(g.metric)
  );

  let verdict = "neutral";
  if (hasError) verdict = "blocked";
  else if (hasSignificantGain && !hasSignificantLoss) verdict = "upgrade";
  else if (hasSignificantGain && hasSignificantLoss) verdict = "tradeoff";
  else if (hasSignificantLoss) verdict = "downgrade";

  return {
    base_metrics: baseMetrics,
    variant_metrics: variantMetrics,
    deltas,
    gains,
    losses,
    constraint_checks: checks,
    verdict,
    restored: rawResult?.restored === true,
  };
}

function overallVerdict(scenarioMap) {
  const list = Object.values(scenarioMap).map((s) => s.verdict);
  if (list.includes("blocked")) return "blocked";
  if (list.includes("downgrade") && !list.includes("upgrade")) return "downgrade";
  if (list.includes("tradeoff") || (list.includes("upgrade") && list.includes("downgrade"))) return "tradeoff";
  if (list.includes("upgrade")) return "upgrade";
  return "neutral";
}

/**
 * Evaluates single-item candidates and/or passive tree variants in a single isolated PoB2 headless session.
 * Guarantees base build immutability (each candidate is evaluated from the original snapshot and restored).
 */
export function compareBuildCandidates({
  input,
  itemCandidates = [],
  treeVariants = [],
  scenarios = ["mapping", "pinnacle"],
  weaponSet = 1,
  preserveConfig = true,
  officialTree = null,
  engineRoot,
} = {}) {
  const decoded = decodePob2Input(input);
  const requests = [
    {
      request_id: "cmp-load",
      operation: "load_build",
      scenario: scenarios[0] ?? "mapping",
      preserve_config: preserveConfig,
      weapon_set: weaponSet,
      build_xml: decoded.build_xml,
    },
  ];

  const plan = [];
  for (let i = 0; i < itemCandidates.length; i += 1) {
    const cand = itemCandidates[i];
    const id = cand.id || `cand:item:${i + 1}`;
    for (const sc of scenarios) {
      const reqId = `cmp-item-${i + 1}-${sc}`;
      const req = {
        request_id: reqId,
        operation: "compare_item",
        scenario: sc,
        preserve_config: preserveConfig,
        weapon_set: weaponSet,
        item_text: cand.item_text,
      };
      if (cand.slot) req.slot = cand.slot;
      requests.push(req);
      plan.push({ kind: "item", idx: i, id, scenario: sc, reqIndex: requests.length - 1 });
    }
  }

  for (let i = 0; i < treeVariants.length; i += 1) {
    const variant = treeVariants[i];
    const id = variant.id || `cand:tree:${i + 1}`;
    for (const sc of scenarios) {
      const reqId = `cmp-tree-${i + 1}-${sc}`;
      requests.push({
        request_id: reqId,
        operation: "compare_tree",
        scenario: sc,
        preserve_config: preserveConfig,
        weapon_set: weaponSet,
        add_nodes: (variant.add_nodes ?? []).map(String),
        remove_nodes: (variant.remove_nodes ?? []).map(String),
      });
      plan.push({ kind: "tree", idx: i, id, scenario: sc, reqIndex: requests.length - 1 });
    }
  }

  requests.push({
    request_id: "cmp-restore-verify",
    operation: "restore",
    scenario: scenarios[0] ?? "mapping",
    preserve_config: preserveConfig,
    weapon_set: weaponSet,
  });

  const responses = runPob2Requests(requests, { engineRoot });
  const loadResp = responses[0];
  if (loadResp?.status !== "ok") {
    throw new Error(`PoB2 load_build failed: ${(loadResp?.errors ?? []).join("; ") || loadResp?.status}`);
  }
  const restoreResp = responses[responses.length - 1];
  const baseInputHash = decoded.raw_input_hash;
  const baseSnapshot = loadResp.result?.snapshot ?? {};
  const baseItemDetails = baseSnapshot.item_details ?? {};
  const baseJewels = Array.isArray(baseSnapshot.jewels) ? baseSnapshot.jewels : [];
  const basePassiveNodes = Array.isArray(officialTree?.nodes) && officialTree.nodes.length
    ? officialTree.nodes
    : (Array.isArray(baseSnapshot.nodes) ? baseSnapshot.nodes : []);
  const baseMainSkill = loadResp.result?.metrics?.main_skill ?? null;

  const parseBaseSlotItem = (slotName) => {
    const rawDetail = slotName ? baseItemDetails[slotName] : null;
    if (!rawDetail?.raw) return null;
    const parsed = parsePobItem(rawDetail.raw, {
      slot: slotName,
      rarity: rawDetail.rarity,
      display_name: rawDetail.title,
      base_type: rawDetail.base_name,
    });
    parsed.raw_text = rawDetail.raw;
    return parsed;
  };

  const itemResults = itemCandidates.map((cand, i) => {
    const parsed = parsePobItem(cand.item_text ?? "", { slot: cand.slot ?? null });
    parsed.raw_text = cand.item_text ?? "";
    return {
      id: cand.id || `cand:item:${i + 1}`,
      kind: "item",
      label: cand.label || parsed.name || `Candidate ${i + 1}`,
      slot: cand.slot ?? null,
      rationale: cand.rationale ?? null,
      budget: cand.budget ?? null,
      market: cand.market ?? null,
      base_item: null,
      item: parsed,
      mod_diff: null,
      caveats: [],
      scenarios: {},
      errors: [],
      verdict: "neutral",
    };
  });

  const treeResults = treeVariants.map((variant, i) => ({
    id: variant.id || `cand:tree:${i + 1}`,
    kind: "tree",
    label: variant.label || `Tree Variant ${i + 1}`,
    rationale: variant.rationale ?? null,
    added_nodes: [],
    removed_nodes: [],
    net_points: 0,
    caveats: [],
    scenarios: {},
    errors: [],
    verdict: "neutral",
  }));

  for (const step of plan) {
    const resp = responses[step.reqIndex];
    const bucket = step.kind === "item" ? itemResults[step.idx] : treeResults[step.idx];
    if (!resp || resp.status !== "ok") {
      bucket.errors.push({ scenario: step.scenario, status: resp?.status ?? "error", errors: resp?.errors ?? [] });
      bucket.verdict = "blocked";
      continue;
    }
    const r = resp.result ?? {};
    if (step.kind === "item") {
      if (!bucket.slot && r.slot) bucket.slot = r.slot;
      if (!bucket.item.slot && r.slot) bucket.item.slot = r.slot;
    } else {
      bucket.added_nodes = Array.isArray(r.added_nodes) ? r.added_nodes.map(String) : [];
      bucket.removed_nodes = Array.isArray(r.removed_nodes) ? r.removed_nodes.map(String) : [];
      bucket.net_points = Number(r.net_points ?? (bucket.added_nodes.length - bucket.removed_nodes.length));
    }
    bucket.scenarios[step.scenario] = summarizeScenarioComparison(r);
  }

  for (const item of itemResults) {
    if (!item.errors.length) item.verdict = overallVerdict(item.scenarios);
    item.base_item = parseBaseSlotItem(item.slot);
    item.mod_diff = diffItemMods(item.base_item, item.item);
    item.caveats = detectComparisonCaveats({
      slot: item.slot,
      baseItem: item.base_item,
      candidateItem: item.item,
      equipmentSlots: baseItemDetails,
      mainSkill: baseMainSkill,
      scenarios: item.scenarios,
      modDiff: item.mod_diff,
    });
    // Never label a candidate as pure "upgrade" if it loses unmodeled minion/companion offensive mods.
    if (item.verdict === "upgrade" && item.caveats.some((c) => c.code === "caveat_lost_unmodeled_offense")) {
      item.verdict = "tradeoff";
      for (const sc of Object.values(item.scenarios)) {
        if (sc.verdict === "upgrade") sc.verdict = "tradeoff";
      }
    }
  }
  for (const tree of treeResults) {
    if (!tree.errors.length) tree.verdict = overallVerdict(tree.scenarios);
    tree.tree_linkages = analyzeTreeDiffLinkages({
      addedNodes: tree.added_nodes,
      removedNodes: tree.removed_nodes,
      passiveNodes: basePassiveNodes,
      jewels: baseJewels,
      equipmentSlots: baseItemDetails,
    });
    tree.caveats = detectComparisonCaveats({
      equipmentSlots: baseItemDetails,
      mainSkill: baseMainSkill,
      scenarios: tree.scenarios,
      treeVariant: tree,
      treeLinkages: tree.tree_linkages,
    });
    if (tree.caveats.some((c) => c.code === "caveat_jewel_socket_lost")) {
      tree.verdict = "blocked";
      for (const sc of Object.values(tree.scenarios)) sc.verdict = "blocked";
    } else if (tree.verdict === "upgrade" && tree.caveats.some((c) => c.code === "caveat_lost_unmodeled_offense")) {
      tree.verdict = "tradeoff";
      for (const sc of Object.values(tree.scenarios)) {
        if (sc.verdict === "upgrade") sc.verdict = "tradeoff";
      }
    }
  }

  return {
    schema_version: "0.1",
    base_input_hash: baseInputHash,
    weapon_set: weaponSet,
    scenarios: [...scenarios],
    engine: loadResp.engine ?? null,
    restored_verified: restoreResp?.status === "ok" && restoreResp?.result?.restored === true,
    items: itemResults,
    trees: treeResults,
  };
}
