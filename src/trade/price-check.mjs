import { parsePobItem } from "../build-model/parse-item.mjs";
import { Trade2Client } from "./trade2-client.mjs";
import { buildTrade2Query, SLOT_TO_TRADE_CATEGORY } from "./trade-upgrade.mjs";

const BASE_TYPE_TO_CATEGORY = [
  [/Quarterstaff|Warstaff/i, "weapon.warstaff"],
  [/Sceptre/i, "weapon.sceptre"],
  [/Wand/i, "weapon.wand"],
  [/Staff/i, "weapon.staff"],
  [/Crossbow/i, "weapon.crossbow"],
  [/Bow/i, "weapon.bow"],
  [/Spear/i, "weapon.spear"],
  [/Two Hand|Greathammer|Greatclub|Greataxe|Greatsword|Maul/i, "weapon.twomelee"],
  [/Sword|Axe|Mace|Dagger|Claw|Flail/i, "weapon.onemelee"],
  [/Shield|Buckler|Targe|Tower/i, "armour.shield"],
  [/Focus/i, "armour.focus"],
  [/Quiver/i, "armour.quiver"],
  [/Diamond|Ruby|Emerald|Sapphire|Time-Lost/i, "jewel"],
  [/Charm/i, "flask.charm"],
  [/Flask/i, "flask"],
];

const HIGH_VALUE_MOD_PATTERNS = [
  { re: /Movement Speed/i, priority: 100 },
  { re: /to Level of all/i, priority: 98 },
  { re: /increased Physical Damage|Adds .* Physical Damage/i, priority: 92 },
  { re: /Critical Hit Chance|Critical Damage Bonus/i, priority: 90 },
  { re: /increased Attack Speed|increased Cast Speed/i, priority: 88 },
  { re: /Armour also applies to Elemental Damage/i, priority: 86 },
  { re: /effect of Socketed/i, priority: 85 },
  { re: /to Spirit/i, priority: 84 },
  { re: /to maximum Life/i, priority: 80 },
  { re: /to maximum Energy Shield/i, priority: 78 },
  { re: /Resistance/i, priority: 75 },
  { re: /to all Attributes|to Strength|to Dexterity|to Intelligence/i, priority: 72 },
  { re: /Adds .* (Fire|Cold|Lightning|Chaos) Damage/i, priority: 70 },
  { re: /Minions|Companions/i, priority: 68 },
];

export function normalizeStatTemplate(text) {
  return String(text ?? "")
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/[+-]?\d+(?:\.\d+)?/g, "#")
    .replace(/\+#/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function buildStatLookupIndex(statsGroups = []) {
  const index = new Map();
  const priorityGroups = ["explicit", "desecrated", "fractured", "implicit"];
  const byId = new Map((statsGroups ?? []).map((g) => [String(g?.id ?? "").toLowerCase(), g]));

  for (const gid of priorityGroups) {
    const group = byId.get(gid);
    if (!group) continue;
    for (const entry of group.entries ?? []) {
      const rawText = String(entry?.text ?? "");
      if (!rawText || /Monsters have|Area contains|Waystones/i.test(rawText)) continue;
      const tpl = normalizeStatTemplate(rawText);
      if (!tpl) continue;
      if (!index.has(tpl)) {
        index.set(tpl, { id: entry.id, text: rawText, type: entry.type ?? gid });
      }
    }
  }
  return index;
}

function extractModNumbers(modText) {
  const nums = [];
  for (const m of String(modText ?? "").matchAll(/[+-]?(\d+(?:\.\d+)?)/g)) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) nums.push(val);
  }
  return nums;
}

function scoreModPriority(modText) {
  for (const { re, priority } of HIGH_VALUE_MOD_PATTERNS) {
    if (re.test(modText)) return priority;
  }
  return 40;
}

export function matchModToTradeStat(modText, statIndex, { minFactor = 0.8 } = {}) {
  const clean = String(modText ?? "").trim();
  if (!clean) return null;
  const tpl = normalizeStatTemplate(clean);
  const hit = statIndex.get(tpl);
  if (!hit) return null;

  const nums = extractModNumbers(clean);
  let minVal = null;
  if (nums.length === 1) {
    const v = nums[0];
    minVal = v <= 5 ? v : Math.max(1, Math.floor(v * minFactor));
  } else if (nums.length >= 2) {
    const avg = (nums[0] + nums[1]) / 2;
    minVal = Math.max(1, Math.floor(avg * minFactor));
  }

  return {
    id: hit.id,
    text: hit.text,
    mod_text: clean,
    min: minVal,
    priority: scoreModPriority(clean),
  };
}

function inferTradeCategory(parsedItem, slot) {
  if (slot && SLOT_TO_TRADE_CATEGORY[slot]) {
    return SLOT_TO_TRADE_CATEGORY[slot];
  }
  const hay = `${parsedItem?.base_type ?? ""} ${parsedItem?.name ?? ""}`;
  for (const [re, cat] of BASE_TYPE_TO_CATEGORY) {
    if (re.test(hay)) return cat;
  }
  return null;
}

/**
 * Builds primary (and optional relaxed fallback) Trade2 price-check queries for an equipped item or jewel.
 */
export function buildPriceCheckPlan({
  parsedItem,
  slot = null,
  statsGroups = [],
  minFactor = 0.8,
  maxMods = 4,
} = {}) {
  const rarity = String(parsedItem?.rarity ?? "RARE").toUpperCase();
  const premiumNotes = [];
  if (parsedItem?.corrupted_label === "Twice Corrupted") premiumNotes.push("twice_corrupted");
  else if (parsedItem?.corrupted) premiumNotes.push("corrupted");
  if ((parsedItem?.anoint_notables ?? []).length > 0) premiumNotes.push("anointed");
  if (parsedItem?.mirrored) premiumNotes.push("mirrored");

  if (rarity === "UNIQUE" || rarity === "RELIC") {
    const query = buildTrade2Query({
      uniqueName: parsedItem.name,
      status: "securable",
    });
    return {
      mode: "unique_exact",
      primary_query: query,
      relaxed_query: null,
      filters_used: [{ id: "unique_name", text: parsedItem.name, min: null }],
      relaxed_filters: [],
      premium_notes: premiumNotes,
    };
  }

  const statIndex = buildStatLookupIndex(statsGroups);
  const candidateMods = [
    ...(parsedItem?.explicits ?? []),
    ...(parsedItem?.implicits ?? []),
  ]
    .map((m) => String(m?.text ?? m ?? "").trim())
    .filter(Boolean);

  const seenIds = new Set();
  const matched = [];
  for (const line of candidateMods) {
    const hit = matchModToTradeStat(line, statIndex, { minFactor });
    if (!hit || seenIds.has(hit.id)) continue;
    seenIds.add(hit.id);
    matched.push(hit);
  }
  matched.sort((a, b) => b.priority - a.priority);

  const category = inferTradeCategory(parsedItem, slot);
  const primaryFilters = matched.slice(0, maxMods);
  const relaxedFilters = matched.slice(0, Math.min(2, matched.length)).map((f) => ({
    ...f,
    min: f.min != null && f.min > 5 ? Math.max(1, Math.floor(f.min * 0.85)) : f.min,
  }));

  const primaryQuery = buildTrade2Query({
    category,
    rarity: "nonunique",
    status: "securable",
    statFilters: primaryFilters.map((f) => ({ id: f.id, ...(f.min != null ? { min: f.min } : {}) })),
  });

  const relaxedQuery = primaryFilters.length > 2
    ? buildTrade2Query({
        category,
        rarity: "nonunique",
        status: "securable",
        statFilters: relaxedFilters.map((f) => ({ id: f.id, ...(f.min != null ? { min: f.min } : {}) })),
      })
    : null;

  return {
    mode: "rare_similar",
    primary_query: primaryQuery,
    relaxed_query: relaxedQuery,
    filters_used: primaryFilters,
    relaxed_filters: relaxedFilters,
    premium_notes: premiumNotes,
  };
}

function fmtPriceSingle(p) {
  if (!p || p.amount == null || !p.currency) return null;
  return `${p.amount} ${p.currency}`;
}

export function summarizeListingPrices(listings = []) {
  const priced = listings
    .map((entry) => entry?.market ?? entry)
    .filter((m) => m && m.price_amount != null && m.price_currency);

  if (!priced.length) return null;

  const sorted = [...priced].sort((a, b) => {
    const da = a.divine_equivalent ?? Infinity;
    const db = b.divine_equivalent ?? Infinity;
    if (da !== db) return da - db;
    return a.price_amount - b.price_amount;
  });

  const minItem = sorted[0];
  const medIdx = Math.floor((sorted.length - 1) / 2);
  const medItem = sorted[medIdx];
  const highIdx = Math.min(sorted.length - 1, 4);
  const highItem = sorted[highIdx];

  const minObj = {
    amount: minItem.price_amount,
    currency: minItem.price_currency,
    divine_equivalent: minItem.divine_equivalent ?? null,
  };
  const medianObj = {
    amount: medItem.price_amount,
    currency: medItem.price_currency,
    divine_equivalent: medItem.divine_equivalent ?? null,
  };
  const highObj = {
    amount: highItem.price_amount,
    currency: highItem.price_currency,
    divine_equivalent: highItem.divine_equivalent ?? null,
  };

  let displayRange = fmtPriceSingle(minObj);
  if (highObj.currency === minObj.currency) {
    displayRange = highObj.amount !== minObj.amount
      ? `${minObj.amount}–${highObj.amount} ${minObj.currency}`
      : `${minObj.amount} ${minObj.currency}`;
  } else {
    displayRange = `${fmtPriceSingle(minObj)} – ${fmtPriceSingle(highObj)}`;
  }

  return {
    min: minObj,
    median: medianObj,
    p5: highObj,
    display_range: displayRange,
    divine_min: minObj.divine_equivalent,
    divine_median: medianObj.divine_equivalent,
    sample_count: sorted.length,
  };
}

/**
 * Executes an on-demand Trade2 price check for a single equipped item, jewel, or Squire item.
 */
export async function priceCheckItem({
  rawText = null,
  item = null,
  slot = null,
  league = null,
  limit = 8,
  minFactor = 0.8,
  client = null,
} = {}) {
  const tradeClient = client ?? new Trade2Client();
  const parsedItem = item && item.name && Array.isArray(item.explicits)
    ? item
    : parsePobItem(String(rawText ?? item?.raw_text ?? ""), {
        slot: slot ?? item?.slot ?? null,
        rarity: item?.rarity,
        display_name: item?.name ?? item?.title ?? item?.display_name,
        base_type: item?.base_type ?? item?.base_name,
      });

  let resolvedLeague = league;
  if (!resolvedLeague) {
    const leagues = await tradeClient.fetchLeagues();
    resolvedLeague = leagues.find((l) => !/HC|Hardcore|SSF|Standard/i.test(l.id))?.id
      ?? leagues[0]?.id
      ?? "Conquerors of Wraeclast";
  }

  const rarity = String(parsedItem.rarity ?? "RARE").toUpperCase();
  const statsGroups = rarity === "UNIQUE" || rarity === "RELIC"
    ? []
    : await tradeClient.fetchStats();

  const plan = buildPriceCheckPlan({
    parsedItem,
    slot: slot ?? parsedItem.slot ?? null,
    statsGroups,
    minFactor,
  });

  let result = await tradeClient.queryListings({
    league: resolvedLeague,
    query: plan.primary_query,
    sort: { price: "asc" },
    limit,
    includeCurrencyRates: true,
  });

  let mode = plan.mode;
  let filtersUsed = plan.filters_used;

  if (result.total_listings === 0 && plan.relaxed_query) {
    result = await tradeClient.queryListings({
      league: resolvedLeague,
      query: plan.relaxed_query,
      sort: { price: "asc" },
      limit,
      includeCurrencyRates: true,
    });
    mode = "rare_relaxed";
    filtersUsed = plan.relaxed_filters;
  }

  const summary = summarizeListingPrices(result.listings);
  if (!summary) mode = "no_matches";

  return {
    status: "ok",
    mode,
    league: resolvedLeague,
    sampled_at: result.sampled_at,
    listing_kind: "listing",
    source: "pathofexile.com/api/trade2",
    item_name: parsedItem.name,
    rarity,
    total_listings: result.total_listings,
    sample_count: result.listings.length,
    trade_url: result.trade_url,
    price_summary: summary,
    ex_per_div: result.currency_rates?.rates_to_exalted?.divine ?? null,
    filters_used: filtersUsed.map((f) => ({
      id: f.id,
      text: f.text,
      min: f.min ?? null,
    })),
    premium_notes: plan.premium_notes,
  };
}
