import { parsePobItem } from "./parse-item.mjs";

const KNOWN_KEYSTONES = new Map([
  ["iron reflexes", { code: "keystone_iron_reflexes", effect: "Converts all Evasion Rating into Armour (Evasion becomes 0)." }],
  ["chaos inoculation", { code: "keystone_chaos_inoculation", effect: "Maximum Life becomes 1; immune to Chaos damage and Bleeding." }],
  ["resolute technique", { code: "keystone_resolute_technique", effect: "Hits cannot be evaded, but never deal Critical Hits." }],
  ["eldritch battery", { code: "keystone_eldritch_battery", effect: "Converts all Energy Shield to Mana." }],
  ["mind over matter", { code: "keystone_mind_over_matter", effect: "All damage is taken from Mana before Life." }],
  ["blood magic", { code: "keystone_blood_magic", effect: "Removes all Mana; skills spend Life instead of Mana." }],
  ["giant's blood", { code: "keystone_giants_blood", effect: "Allows wielding Two-Handed weapons in one hand at triple attribute requirements." }],
  ["acrobatics", { code: "keystone_acrobatics", effect: "Evasion can evade all hits at reduced Evasion Rating." }],
]);

const RESISTANCE_ARMOUR_SLOTS = ["Helmet", "Body Armour", "Gloves", "Boots", "Belt", "Ring 1", "Ring 2", "Amulet"];

/**
 * Analyzes a normalized BuildModel to produce a structured Dependency Graph
 * (anoints, item-granted skills, jewel radii, keystone transforms, spirit reservations)
 * and actionable per-context diagnostics.
 */
export function analyzeBuild(buildModel, { passiveNodes = null } = {}) {
  const dependencies = [];
  const diagnostics = [];
  const slots = buildModel?.equipment_sets?.[0]?.slots ?? {};
  const skills = Array.isArray(buildModel?.skill_sets) ? buildModel.skill_sets : [];
  const nodes = Array.isArray(passiveNodes) && passiveNodes.length
    ? passiveNodes
    : (Array.isArray(buildModel?.passive_tree?.nodes) ? buildModel.passive_tree.nodes : []);
  const jewels = Array.isArray(buildModel?.passive_tree?.jewels) ? buildModel.passive_tree.jewels : [];
  const calcs = Array.isArray(buildModel?.calculations) ? buildModel.calculations : [];

  const nodeByName = new Map();
  const allocatedNodes = [];
  for (const n of nodes) {
    if (n?.name) nodeByName.set(String(n.name).toLowerCase(), n);
    if (n?.allocated) allocatedNodes.push(n);
  }

  // Parse equipment once for dependency & bottleneck extraction
  const parsedGear = [];
  for (const [slot, rawItem] of Object.entries(slots)) {
    const parsed = parsePobItem(rawItem?.raw_text ?? "", {
      slot,
      rarity: rawItem?.rarity,
      display_name: rawItem?.display_name,
      base_type: rawItem?.base_type,
    });
    parsedGear.push({ slot, item: parsed });
  }

  // 1) Item -> Anoint Notable dependencies
  for (const { slot, item } of parsedGear) {
    for (const enchant of item.enchants ?? []) {
      if (!enchant.anoint) continue;
      const targetNode = nodeByName.get(String(enchant.anoint).toLowerCase()) ?? null;
      const nodeId = targetNode ? String(targetNode.pob_id ?? targetNode.node_id ?? "") : null;
      const alreadyAllocated = Boolean(targetNode?.allocated);
      dependencies.push({
        id: `dep:anoint:${slot}:${enchant.anoint}`,
        kind: "anoint",
        source_type: "equipment",
        source_slot: slot,
        source_name: item.name,
        target_type: "passive_node",
        target_name: enchant.anoint,
        target_node_id: nodeId || null,
        already_allocated: alreadyAllocated,
      });
      if (alreadyAllocated) {
        diagnostics.push({
          severity: "warning",
          code: "anoint_redundant",
          message: `Anointed Notable ${enchant.anoint} on ${slot} (${item.name}) is also allocated on the passive tree`,
          path: `equipment.${slot}`,
          details: { slot, item: item.name, notable: enchant.anoint, node_id: nodeId },
        });
      }
    }

    // 2) Item -> Granted Skill dependencies
    for (const grantedLine of item.granted_skills ?? []) {
      const cleanName = String(grantedLine)
        .replace(/^Grants Skill:\s*/i, "")
        .replace(/^Level\s+\d+\s+/i, "")
        .trim();
      if (!cleanName) continue;
      dependencies.push({
        id: `dep:granted:${slot}:${cleanName}`,
        kind: "granted_skill",
        source_type: "equipment",
        source_slot: slot,
        source_name: item.name,
        target_type: "skill",
        target_name: cleanName,
        raw_line: grantedLine,
      });
    }
  }

  // 3) Socketed Jewel dependencies (radius + Keystone tether)
  for (const j of jewels) {
    const raw = String(j.raw_text ?? j.raw ?? "");
    const radiusMatch = raw.match(/^Radius:\s*(.+)$/m);
    const radiusLabel = j.radius ?? (radiusMatch ? radiusMatch[1].trim() : null);
    const keystoneMatch = raw.match(/Passives in Radius of ([^\r\n]+?) can be Allocated/i);
    const targetKeystone = keystoneMatch ? keystoneMatch[1].trim() : (j.radius_center?.name ?? null);
    const ksNode = targetKeystone ? nodeByName.get(targetKeystone.toLowerCase()) : null;
    dependencies.push({
      id: `dep:jewel:${j.node_id}`,
      kind: "jewel_socket",
      source_type: "jewel",
      source_name: j.display_name || j.title || j.base_type || "Jewel",
      source_node_id: String(j.node_id),
      rarity: j.rarity ?? null,
      radius: radiusLabel,
      target_type: targetKeystone ? "keystone" : "passive_socket",
      target_name: targetKeystone || `Jewel Socket #${j.node_id}`,
      target_node_id: ksNode ? String(ksNode.pob_id ?? ksNode.node_id ?? "") : String(j.node_id),
    });
  }

  // 4) Allocated Keystone structural transforms
  for (const n of allocatedNodes) {
    const key = String(n.name ?? "").toLowerCase();
    const info = KNOWN_KEYSTONES.get(key);
    if (!info) continue;
    dependencies.push({
      id: `dep:keystone:${n.pob_id ?? n.node_id}`,
      kind: "keystone_transform",
      source_type: "passive_node",
      source_name: n.name,
      source_node_id: String(n.pob_id ?? n.node_id),
      target_type: "mechanic",
      target_name: info.code,
      effect: info.effect,
    });
  }

  // 5) Spirit-reserving skill groups
  for (const g of skills) {
    if (g.enabled === false) continue;
    const actives = g.active_skills?.length ? g.active_skills : (g.active_skill?.name ? [g.active_skill] : []);
    for (const a of actives) {
      if (Number(a.spirit_reservation) > 0) {
        dependencies.push({
          id: `dep:spirit:${g.id}:${a.name}`,
          kind: "spirit_reservation",
          source_type: "skill",
          source_name: a.name,
          weapon_sets: g.weapon_sets ?? [g.weapon_set ?? 1],
          spirit_cost: Number(a.spirit_reservation),
          target_type: "resource",
          target_name: "Spirit",
        });
      }
    }
  }

  // 6) Actionable resistance-gap slot hints (slots with zero elemental resistance)
  const slotsWithoutRes = [];
  for (const { slot, item } of parsedGear) {
    if (!RESISTANCE_ARMOUR_SLOTS.includes(slot)) continue;
    // Skip mirror rings such as Kalandra's Touch that reflect the other ring.
    if (/kalandra'?s touch/i.test(String(item.name ?? ""))) continue;
    const allText = [...(item.implicits ?? []), ...(item.explicits ?? []), ...(item.rune_mods ?? [])]
      .map((m) => m.text)
      .join(" ");
    if (!/(Elemental|Fire|Cold|Lightning) Resistance/i.test(allText)) {
      slotsWithoutRes.push({ slot, name: item.name, rarity: item.rarity });
    }
  }
  // Surface non-unique (more easily replaceable) slots first.
  slotsWithoutRes.sort((a, b) => {
    const aUnique = String(a.rarity).toUpperCase() === "UNIQUE" ? 1 : 0;
    const bUnique = String(b.rarity).toUpperCase() === "UNIQUE" ? 1 : 0;
    return aUnique - bUnique || a.slot.localeCompare(b.slot);
  });

  // 7) Cross-Weapon-Set comparison diagnostic (e.g. big EHP / Block drop or tight Spirit in WS II)
  const ws1Map = calcs.find((c) => c.scenario === "mapping" && Number(c.weapon_set) === 1)?.metrics ?? null;
  const ws2Map = calcs.find((c) => c.scenario === "mapping" && Number(c.weapon_set) === 2)?.metrics ?? null;
  if (ws1Map && ws2Map) {
    if (Number(ws1Map.total_ehp) > 0 && Number(ws2Map.total_ehp) > 0) {
      const ratio = Number(ws2Map.total_ehp) / Number(ws1Map.total_ehp);
      if (ratio <= 0.6) {
        const dropPct = Math.round((1 - ratio) * 100);
        diagnostics.push({
          severity: "warning",
          code: "weapon_set_ehp_drop",
          message: `Weapon Set II EHP drops ${dropPct}% (${Math.round(ws1Map.total_ehp)} -> ${Math.round(ws2Map.total_ehp)})`,
          path: "calculations",
          details: {
            ws1_ehp: Math.round(ws1Map.total_ehp),
            ws2_ehp: Math.round(ws2Map.total_ehp),
            drop_pct: dropPct,
            ws1_block: ws1Map.block ?? null,
            ws2_block: ws2Map.block ?? null,
          },
        });
      }
    }
    if (Number.isFinite(Number(ws2Map.spirit_unreserved)) && Number(ws2Map.spirit_unreserved) >= 0 && Number(ws2Map.spirit_unreserved) <= 15) {
      diagnostics.push({
        severity: "info",
        code: "ws2_spirit_tight",
        message: `Weapon Set II has only ${Math.round(ws2Map.spirit_unreserved)} unreserved Spirit remaining`,
        path: "calculations",
        details: {
          weapon_set: 2,
          free: Math.round(ws2Map.spirit_unreserved),
          total: Math.round(ws2Map.spirit ?? 0),
        },
      });
    }
  }

  // Add resistance open-slot hint if any elemental resist is uncapped in base calc
  const baseMetrics = ws1Map ?? calcs[0]?.metrics ?? {};
  const uncappedElems = ["fire", "cold", "lightning"].filter((el) => {
    const val = baseMetrics[`${el}_resistance`];
    return val != null && Number(val) < 75;
  });
  if (uncappedElems.length && slotsWithoutRes.length) {
    diagnostics.push({
      severity: "info",
      code: "resistance_upgrade_slots",
      message: `Slots without resistance mods: ${slotsWithoutRes.map((s) => s.slot).join(", ")}`,
      path: "equipment_sets",
      details: {
        uncapped: uncappedElems,
        slots: slotsWithoutRes,
      },
    });
  }

  return { dependencies, diagnostics };
}
