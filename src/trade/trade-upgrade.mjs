import { compareBuildCandidates } from "../pob2/compare-build.mjs";
import { Trade2Client, findTradeStatId } from "./trade2-client.mjs";
import { convertToDivine } from "./trade-item-to-pob.mjs";

export const SLOT_TO_TRADE_CATEGORY = {
  Helmet: "armour.helmet",
  "Body Armour": "armour.chest",
  Gloves: "armour.gloves",
  Boots: "armour.boots",
  Amulet: "accessory.amulet",
  "Ring 1": "accessory.ring",
  "Ring 2": "accessory.ring",
  "Ring 3": "accessory.ring",
  Belt: "accessory.belt",
  "Weapon 2": "armour.shield",
};

const PROBE_KEY_TO_STAT_MATCHER = {
  fire_res_10: { pattern: /^\+#% total to Fire Resistance$/i, unitDiv: 10 },
  cold_res_10: { pattern: /^\+#% total to Cold Resistance$/i, unitDiv: 10 },
  lightning_res_10: { pattern: /^\+#% total to Lightning Resistance$/i, unitDiv: 10 },
  chaos_res_10: { pattern: /^\+#% total to Chaos Resistance$/i, unitDiv: 10 },
  life_100: { pattern: /^\+# total maximum Life$/i, unitDiv: 100 },
  es_100: { pattern: /^\+# to maximum Energy Shield$/i, unitDiv: 100 },
  armour_1000: { pattern: /^\+# to Armour$/i, unitDiv: 1000 },
  evasion_1000: { pattern: /^\+# to Evasion Rating$/i, unitDiv: 1000 },
  attack_speed_10: { pattern: /^#% increased Attack Speed$/i, unitDiv: 10 },
  crit_chance_30: { pattern: /^#% increased Critical Hit Chance$/i, unitDiv: 30 },
  crit_bonus_20: { pattern: /^\+#% to Critical Damage Bonus$/i, unitDiv: 20 },
};

const round2 = (n) => Math.round(Number(n) * 100) / 100;

/**
 * Builds an official PoE2 Trade2 query object for `POST /api/trade2/search/poe2/<league>`.
 */
export function buildTrade2Query({
  slot = null,
  category = null,
  uniqueName = null,
  baseType = null,
  rarity = null,
  maxPrice = null,
  currency = "divine",
  status = "securable",
  statFilters = [],
  weightedStats = [],
  minWeight = null,
  maxLevelReq = null,
  corrupted = null,
} = {}) {
  const query = {
    status: { option: status || "securable" },
    stats: [],
  };

  if (uniqueName) query.name = uniqueName;
  if (baseType) query.type = baseType;

  const filters = {};
  const resolvedCategory = category ?? (slot ? SLOT_TO_TRADE_CATEGORY[slot] : null);
  const typeFilters = {};
  if (resolvedCategory) typeFilters.category = { option: resolvedCategory };
  if (rarity) typeFilters.rarity = { option: String(rarity).toLowerCase() };
  if (Object.keys(typeFilters).length) filters.type_filters = { filters: typeFilters };

  if (maxPrice != null && Number.isFinite(Number(maxPrice)) && Number(maxPrice) > 0) {
    filters.trade_filters = {
      filters: {
        price: {
          option: String(currency || "divine").toLowerCase(),
          max: Number(maxPrice),
        },
      },
    };
  }

  if (maxLevelReq != null && Number.isFinite(Number(maxLevelReq))) {
    filters.req_filters = { filters: { lvl: { max: Number(maxLevelReq) } } };
  }

  if (typeof corrupted === "boolean") {
    filters.misc_filters = { filters: { corrupted: { option: String(corrupted) } } };
  }

  if (Object.keys(filters).length) query.filters = filters;

  if (Array.isArray(statFilters) && statFilters.length) {
    query.stats.push({
      type: "and",
      filters: statFilters.map((f) => ({
        id: f.id,
        value: f.value ?? {
          ...(f.min != null ? { min: Number(f.min) } : {}),
          ...(f.max != null ? { max: Number(f.max) } : {}),
        },
      })),
    });
  }

  if (Array.isArray(weightedStats) && weightedStats.length) {
    const group = {
      type: "weight",
      filters: weightedStats.map((w) => ({
        id: w.id,
        value: {
          weight: Number(w.weight),
          ...(w.min != null ? { min: Number(w.min) } : {}),
        },
      })),
    };
    if (minWeight != null && Number.isFinite(Number(minWeight))) {
      group.value = { min: Number(minWeight) };
    }
    query.stats.push(group);
  }

  if (!query.stats.length) {
    query.stats.push({ type: "and", filters: [] });
  }

  return query;
}

/**
 * Translates PoB2 `stat_weights` sensitivity probe output into official Trade2 weighted stat filters.
 */
export function buildWeightedStatsFromScaling({
  statsGroups = [],
  weights = [],
  metric = "ehp",
  maxStats = 8,
} = {}) {
  const scored = [];
  for (const w of weights ?? []) {
    const mapping = PROBE_KEY_TO_STAT_MATCHER[w.key];
    if (!mapping) continue;
    const rawPct = metric === "damage" ? Number(w.pct_damage ?? 0) : Number(w.pct_ehp ?? 0);
    if (!Number.isFinite(rawPct) || rawPct <= 0.05) continue;
    const stat = findTradeStatId(statsGroups, mapping.pattern);
    if (!stat) continue;
    const perPointWeight = round2((rawPct / mapping.unitDiv) * 100);
    if (perPointWeight <= 0) continue;
    scored.push({
      id: stat.id,
      text: stat.text,
      key: w.key,
      weight: perPointWeight,
      raw_pct: round2(rawPct),
    });
  }
  scored.sort((a, b) => b.weight - a.weight);
  return scored.slice(0, maxStats);
}

/**
 * Attaches budget checks and cost-efficiency metrics (`ΔEHP / div`, `ΔDPS / div`) to
 * PoB2-compared Trade2 item candidates without inventing missing currency rates.
 */
export function annotateTradeUpgradeScores(comparisonResult, {
  budgetAmount = null,
  budgetCurrency = "divine",
  currencyRates = null,
  primaryGoal = "ehp",
  sort = true,
} = {}) {
  const budgetDivine = budgetAmount != null
    ? convertToDivine(budgetAmount, budgetCurrency, currencyRates)
    : null;

  const items = (comparisonResult?.items ?? []).map((item) => {
    const m = item.market;
    if (!m) return item;
    const divEq = typeof m.divine_equivalent === "number" && Number.isFinite(m.divine_equivalent)
      ? m.divine_equivalent
      : null;

    let withinBudget = null;
    if (budgetDivine != null && divEq != null) {
      withinBudget = divEq <= budgetDivine + 1e-6;
    } else if (
      budgetAmount != null
      && m.price_amount != null
      && m.price_currency
      && String(m.price_currency).toLowerCase() === String(budgetCurrency).toLowerCase()
    ) {
      withinBudget = m.price_amount <= Number(budgetAmount) + 1e-6;
    }

    const mappingDeltas = item.scenarios?.mapping?.deltas ?? Object.values(item.scenarios ?? {})[0]?.deltas ?? {};
    const dEhp = typeof mappingDeltas.total_ehp === "number" ? mappingDeltas.total_ehp : null;
    const dDps = typeof mappingDeltas.damage === "number" ? mappingDeltas.damage : null;

    const costEfficiency = {
      ehp_per_divine: divEq != null && divEq > 0 && dEhp != null ? round2(dEhp / divEq) : null,
      dps_per_divine: divEq != null && divEq > 0 && dDps != null ? round2(dDps / divEq) : null,
    };

    return {
      ...item,
      market: {
        ...m,
        within_budget: withinBudget,
        budget_amount: budgetAmount,
        budget_currency: budgetAmount != null ? budgetCurrency : null,
        cost_efficiency: costEfficiency,
      },
    };
  });

  if (sort) {
    const verdictRank = { upgrade: 0, tradeoff: 1, neutral: 2, downgrade: 3, blocked: 4 };
    items.sort((a, b) => {
      const va = verdictRank[a.verdict] ?? 5;
      const vb = verdictRank[b.verdict] ?? 5;
      if (va !== vb) return va - vb;

      const ba = a.market?.within_budget === false ? 1 : 0;
      const bb = b.market?.within_budget === false ? 1 : 0;
      if (ba !== bb) return ba - bb;

      const key = primaryGoal === "dps" ? "dps_per_divine" : "ehp_per_divine";
      const ea = a.market?.cost_efficiency?.[key] ?? -Infinity;
      const eb = b.market?.cost_efficiency?.[key] ?? -Infinity;
      if (ea !== eb) return eb - ea;

      const pa = a.market?.divine_equivalent ?? Infinity;
      const pb = b.market?.divine_equivalent ?? Infinity;
      return pa - pb;
    });
  }

  return {
    ...comparisonResult,
    items,
  };
}

/**
 * End-to-end Trade2 market query + PoB2 single-item dual-scenario upgrade comparison.
 */
export async function searchAndCompareTradeUpgrades({
  input,
  slot,
  league,
  query,
  sort = { price: "asc" },
  limit = 5,
  scenarios = ["mapping", "pinnacle"],
  weaponSet = 1,
  preserveConfig = true,
  budgetAmount = null,
  budgetCurrency = "divine",
  primaryGoal = "ehp",
  officialTree = null,
  engineRoot,
  client = null,
} = {}) {
  if (!slot) throw new TypeError("slot is required for searchAndCompareTradeUpgrades");
  if (!league) throw new TypeError("league is required for searchAndCompareTradeUpgrades");

  const tradeClient = client ?? new Trade2Client();
  const searchResult = await tradeClient.queryListings({
    league,
    query,
    sort,
    limit,
    includeCurrencyRates: true,
  });

  const marketSnapshot = {
    source: "pathofexile.com/api/trade2",
    listing_kind: "listing",
    league,
    slot,
    query_id: searchResult.query_id,
    trade_url: searchResult.trade_url,
    total_listings: searchResult.total_listings,
    fetched_count: searchResult.listings.length,
    sampled_at: searchResult.sampled_at,
    currency_rates: searchResult.currency_rates,
  };

  if (!searchResult.listings.length) {
    return {
      schema_version: "0.1",
      base_input_hash: null,
      weapon_set: weaponSet,
      scenarios: [...scenarios],
      restored_verified: true,
      market_snapshot: marketSnapshot,
      items: [],
      trees: [],
    };
  }

  const itemCandidates = searchResult.listings.map((entry, idx) => ({
    id: `trade:${entry.market.listing_id || idx + 1}`,
    label: entry.market.item_name || `${slot} Listing #${idx + 1}`,
    slot,
    item_text: entry.item_text,
    market: entry.market,
  }));

  const compared = compareBuildCandidates({
    input,
    itemCandidates,
    scenarios,
    weaponSet,
    preserveConfig,
    officialTree,
    engineRoot,
  });

  const annotated = annotateTradeUpgradeScores(compared, {
    budgetAmount,
    budgetCurrency,
    currencyRates: searchResult.currency_rates,
    primaryGoal,
    sort: true,
  });

  return {
    ...annotated,
    market_snapshot: marketSnapshot,
  };
}
