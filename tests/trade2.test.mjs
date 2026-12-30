import test from "node:test";
import assert from "node:assert/strict";
import { TradeRateLimiter, parseRateLimitHeaders } from "../src/trade/rate-limiter.mjs";
import {
  cleanGggMarkup,
  tradeItemToPobText,
  extractListingMeta,
  convertToDivine,
} from "../src/trade/trade-item-to-pob.mjs";
import {
  Trade2Client,
  computeCurrencyRatesFromCx,
  findTradeStatId,
} from "../src/trade/trade2-client.mjs";
import {
  buildTrade2Query,
  buildWeightedStatsFromScaling,
  annotateTradeUpgradeScores,
} from "../src/trade/trade-upgrade.mjs";
import {
  normalizeStatTemplate,
  buildPriceCheckPlan,
  summarizeListingPrices,
  priceCheckItem,
} from "../src/trade/price-check.mjs";
import { parsePobItem } from "../src/build-model/parse-item.mjs";

const SYNTH_TRADE_ENTRY = {
  id: "synth-listing-001",
  listing: {
    method: "psapi",
    indexed: "2026-12-30T08:00:00Z",
    price: { type: "~b/o", amount: 150, currency: "exalted" },
    fee: 14200,
    account: { name: "SyntheticSeller#0000" },
    whisper: "@SyntheticSeller Hi",
  },
  item: {
    rarity: "Rare",
    name: "Storm Stride",
    typeLine: "Apostle Leggings",
    baseType: "Apostle Leggings",
    ilvl: 82,
    corrupted: true,
    properties: [
      { name: "Quality", values: [["+20%", 1]] },
      { name: "Armour", values: [["245", 1]] },
      { name: "Evasion Rating", values: [["210", 1]] },
    ],
    requirements: [
      { name: "Level", values: [["72", 0]] },
      { name: "Str", values: [["68", 0]] },
      { name: "Dex", values: [["68", 0]] },
    ],
    sockets: [{ group: 0 }, { group: 0 }],
    socketedItems: [
      { baseType: "Greater Fire Rune" },
      { baseType: "Greater Lightning Rune" },
    ],
    enchantMods: [{ description: "Allocates [Resilience]" }],
    runeMods: ["+14% to [Resistance|Fire Resistance]", "+14% to Lightning Resistance"],
    fracturedMods: ["30% increased Movement Speed"],
    desecratedMods: ["+95 to maximum Life"],
    explicitMods: [
      "+38% to Fire Resistance",
      "+34% to Lightning Resistance",
    ],
  },
};

test("TradeRateLimiter parses GGG dynamic rate-limit headers and enforces safety margin", () => {
  const headers = new Map([
    ["x-rate-limit-policy", "trade-search-request-limit"],
    ["x-rate-limit-rules", "Ip"],
    ["x-rate-limit-ip", "8:10:60,15:60:120"],
    ["x-rate-limit-ip-state", "7:10:0,7:60:0"],
  ]);
  const parsed = parseRateLimitHeaders(headers);
  assert.equal(parsed.policy, "trade-search-request-limit");
  assert.equal(parsed.rules.Ip.length, 2);
  assert.equal(parsed.rules.Ip[0].maxHits, 8);
  assert.equal(parsed.rules.Ip[0].currentHits, 7);

  let fakeNow = 10_000;
  const limiter = new TradeRateLimiter({ safetyMargin: 1, minSpacingMs: 0, nowFn: () => fakeNow });
  limiter.updateFromHeaders("trade-search", headers);
  // 7 >= (8 - 1), so limiter must wait ~10.25s before next search request
  const delay = limiter.nextDelayMs("trade-search");
  assert.ok(delay >= 10_000 && delay <= 10_500, `Expected ~10.25s delay, got ${delay}`);

  fakeNow += 11_000;
  assert.equal(limiter.nextDelayMs("trade-search"), 0);
});

test("tradeItemToPobText converts GGG Trade2 JSON cleanly into PoB2 text and round-trips through parsePobItem", () => {
  assert.equal(cleanGggMarkup("+14% to [Resistance|Fire Resistance]"), "+14% to Fire Resistance");

  const pobText = tradeItemToPobText(SYNTH_TRADE_ENTRY);
  assert.match(pobText, /^Rarity: RARE/m);
  assert.match(pobText, /^Storm Stride$/m);
  assert.match(pobText, /^Apostle Leggings$/m);
  assert.match(pobText, /^Armour: 245$/m);
  assert.match(pobText, /^Evasion: 210$/m);
  assert.match(pobText, /^Sockets: S S$/m);
  assert.match(pobText, /^Rune: Greater Fire Rune$/m);
  assert.match(pobText, /^Implicits: 3$/m);
  assert.match(pobText, /\{fractured\}30% increased Movement Speed/);
  assert.match(pobText, /\{desecrated\}\+95 to maximum Life/);
  assert.match(pobText, /^Corrupted$/m);

  const parsed = parsePobItem(pobText, { slot: "Boots" });
  assert.equal(parsed.rarity, "RARE");
  assert.equal(parsed.name, "Storm Stride");
  assert.equal(parsed.base_type, "Apostle Leggings");
  assert.equal(parsed.requirements.level, 72);
  assert.equal(parsed.requirements.str, 68);
  assert.equal(parsed.runes.length, 2);
  assert.equal(parsed.corrupted, true);
  assert.ok(parsed.explicits.some((m) => m.kind === "fractured" && /Movement Speed/.test(m.text)));
  assert.ok(parsed.explicits.some((m) => m.kind === "desecrated" && /maximum Life/.test(m.text)));
});

test("computeCurrencyRatesFromCx derives direct and bridged rates and keeps unknown currencies null", () => {
  const cxPayload = {
    markets: [
      {
        league: "Conquerors of Wraeclast",
        market_pair: [
          "Metadata/Items/Currency/CurrencyModValues",
          "Metadata/Items/Currency/CurrencyAddModToRare",
        ],
        volume_traded: {
          "Metadata/Items/Currency/CurrencyModValues": 100,
          "Metadata/Items/Currency/CurrencyAddModToRare": 20000,
        },
      },
      {
        league: "Conquerors of Wraeclast",
        market_pair: [
          "Metadata/Items/Currency/CurrencyRerollRare",
          "Metadata/Items/Currency/CurrencyAddModToRare",
        ],
        volume_traded: {
          "Metadata/Items/Currency/CurrencyRerollRare": 1000,
          "Metadata/Items/Currency/CurrencyAddModToRare": 10000,
        },
      },
    ],
  };

  const rates = computeCurrencyRatesFromCx(cxPayload, { league: "Conquerors of Wraeclast", hourTimestamp: 1700000000 });
  assert.equal(rates.rates_to_divine.divine, 1);
  assert.equal(rates.rates_to_divine.exalted, 0.005); // 100 / 20000
  assert.equal(rates.rates_to_exalted.divine, 200);
  // 2-hop bridge: 1 chaos = 10 ex * 0.005 div/ex = 0.05 div
  assert.equal(rates.rates_to_divine.chaos, 0.05);

  assert.equal(convertToDivine(150, "exalted", rates), 0.75);
  assert.equal(convertToDivine(5, "unknown-currency", rates), null);

  const meta = extractListingMeta(SYNTH_TRADE_ENTRY, {
    league: "Conquerors of Wraeclast",
    queryId: "q123",
    currencyRates: rates,
  });
  assert.equal(meta.listing_kind, "listing");
  assert.equal(meta.divine_equivalent, 0.75);
  assert.equal(meta.gold_fee, 14200);
  assert.match(meta.trade_url, /pathofexile\.com\/trade2\/search\/poe2\/Conquerors%20of%20Wraeclast\/q123/);
  // Privacy hygiene: seller account / whisper not included in public listing meta
  assert.equal("account" in meta, false);
  assert.equal("whisper" in meta, false);
});

test("buildTrade2Query and buildWeightedStatsFromScaling construct valid official Trade2 search queries", () => {
  const statsGroups = [
    {
      id: "pseudo",
      entries: [
        { id: "pseudo.pseudo_total_fire_resistance", text: "+#% total to Fire Resistance", type: "pseudo" },
        { id: "pseudo.pseudo_total_lightning_resistance", text: "+#% total to Lightning Resistance", type: "pseudo" },
        { id: "pseudo.pseudo_total_life", text: "+# total maximum Life", type: "pseudo" },
      ],
    },
  ];

  const found = findTradeStatId(statsGroups, /\+#% total to Fire Resistance/i);
  assert.equal(found.id, "pseudo.pseudo_total_fire_resistance");

  const weighted = buildWeightedStatsFromScaling({
    statsGroups,
    weights: [
      { key: "fire_res_10", pct_ehp: 12.5 },
      { key: "lightning_res_10", pct_ehp: 8.0 },
      { key: "life_100", pct_ehp: 3.0 },
    ],
    metric: "ehp",
  });
  assert.equal(weighted.length, 3);
  assert.equal(weighted[0].id, "pseudo.pseudo_total_fire_resistance");

  const q = buildTrade2Query({
    slot: "Boots",
    maxPrice: 2,
    currency: "divine",
    statFilters: [{ id: found.id, min: 30 }],
    weightedStats: weighted,
    minWeight: 50,
  });
  assert.equal(q.status.option, "securable");
  assert.equal(q.filters.type_filters.filters.category.option, "armour.boots");
  assert.equal(q.filters.trade_filters.filters.price.max, 2);
  assert.equal(q.stats.length, 2);
  assert.equal(q.stats[1].type, "weight");
  assert.equal(q.stats[1].value.min, 50);
});

test("Trade2Client performs mocked search+fetch with rate limiting and annotateTradeUpgradeScores ranks by cost efficiency", async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts?.method || "GET" });
    const headers = new Map([
      ["x-rate-limit-rules", "Ip"],
      ["x-rate-limit-ip", "8:10:60"],
      ["x-rate-limit-ip-state", "1:10:0"],
    ]);
    if (url.includes("/api/trade2/search/")) {
      return { ok: true, status: 200, headers, text: async () => JSON.stringify({ id: "qMock", total: 12, result: ["synth-listing-001"] }) };
    }
    if (url.includes("/api/trade2/fetch/")) {
      return { ok: true, status: 200, headers, text: async () => JSON.stringify({ result: [SYNTH_TRADE_ENTRY] }) };
    }
    return { ok: true, status: 200, headers, text: async () => JSON.stringify({ markets: [] }) };
  };

  const client = new Trade2Client({
    fetchImpl: fakeFetch,
    cacheDir: null,
    rateLimiter: new TradeRateLimiter({ minSpacingMs: 0, sleepFn: async () => {} }),
  });

  const res = await client.queryListings({
    league: "Conquerors of Wraeclast",
    query: buildTrade2Query({ slot: "Boots", maxPrice: 2 }),
    limit: 3,
    includeCurrencyRates: false,
  });
  assert.equal(res.query_id, "qMock");
  assert.equal(res.total_listings, 12);
  assert.equal(res.listings.length, 1);
  assert.match(res.listings[0].item_text, /Storm Stride/);
  assert.equal(calls.length, 2);

  const ranked = annotateTradeUpgradeScores(
    {
      items: [
        {
          id: "expensive",
          verdict: "upgrade",
          market: { price_amount: 4, price_currency: "divine", divine_equivalent: 4 },
          scenarios: { mapping: { deltas: { total_ehp: 4000, damage: 0 } } },
        },
        {
          id: "best-value",
          verdict: "upgrade",
          market: { price_amount: 1, price_currency: "divine", divine_equivalent: 1 },
          scenarios: { mapping: { deltas: { total_ehp: 3000, damage: 0 } } },
        },
        {
          id: "blocked",
          verdict: "blocked",
          market: { price_amount: 0.5, price_currency: "divine", divine_equivalent: 0.5 },
          scenarios: { mapping: { deltas: { total_ehp: 9000, damage: 0 } } },
        },
      ],
    },
    { budgetAmount: 2, budgetCurrency: "divine", primaryGoal: "ehp" }
  );
  assert.equal(ranked.items[0].id, "best-value");
  assert.equal(ranked.items[0].market.within_budget, true);
  assert.equal(ranked.items[0].market.cost_efficiency.ehp_per_divine, 3000);
  assert.equal(ranked.items[1].id, "expensive");
  assert.equal(ranked.items[1].market.within_budget, false);
  assert.equal(ranked.items[2].id, "blocked");
});

test("price-check builds Unique exact queries, Rare similar/relaxed queries, and summarizes listing ranges", async () => {
  assert.equal(normalizeStatTemplate("+123 to maximum Life"), "# to maximum life");
  assert.equal(normalizeStatTemplate("35% increased Movement Speed"), "#% increased movement speed");

  const statsGroups = [
    {
      id: "explicit",
      entries: [
        { id: "explicit.stat_ms", text: "#% increased Movement Speed", type: "explicit" },
        { id: "explicit.stat_life", text: "# to maximum Life", type: "explicit" },
        { id: "explicit.stat_str", text: "# to Strength", type: "explicit" },
        { id: "explicit.stat_chaos", text: "#% to Chaos Resistance", type: "explicit" },
      ],
    },
  ];

  const uniquePlan = buildPriceCheckPlan({
    parsedItem: {
      rarity: "UNIQUE",
      name: "The Hallowed Monarch",
      base_type: "Lavish Crown",
      corrupted: true,
      corrupted_label: "Twice Corrupted",
      explicits: [],
    },
    slot: "Helmet",
  });
  assert.equal(uniquePlan.mode, "unique_exact");
  assert.equal(uniquePlan.primary_query.name, "The Hallowed Monarch");
  assert.deepEqual(uniquePlan.premium_notes, ["twice_corrupted"]);

  const rarePlan = buildPriceCheckPlan({
    parsedItem: {
      rarity: "RARE",
      name: "Storm Stride",
      base_type: "Apostle Leggings",
      explicits: [
        { text: "35% increased Movement Speed" },
        { text: "+123 to maximum Life" },
        { text: "+33 to Strength" },
        { text: "+21% to Chaos Resistance" },
      ],
    },
    slot: "Boots",
    statsGroups,
  });
  assert.equal(rarePlan.mode, "rare_similar");
  assert.equal(rarePlan.filters_used.length, 4);
  assert.equal(rarePlan.filters_used[0].id, "explicit.stat_ms");
  assert.equal(rarePlan.filters_used[0].min, 28); // floor(35 * 0.8)
  assert.ok(rarePlan.relaxed_query);

  const summary = summarizeListingPrices([
    { market: { price_amount: 1, price_currency: "divine", divine_equivalent: 1 } },
    { market: { price_amount: 2, price_currency: "divine", divine_equivalent: 2 } },
    { market: { price_amount: 3, price_currency: "divine", divine_equivalent: 3 } },
  ]);
  assert.equal(summary.display_range, "1–3 divine");
  assert.equal(summary.median.amount, 2);

  // Mocked end-to-end relaxed fallback check
  let searchCall = 0;
  const fakeFetch = async (url) => {
    const headers = new Map([["x-rate-limit-rules", "Ip"], ["x-rate-limit-ip", "8:10:60"], ["x-rate-limit-ip-state", "1:10:0"]]);
    if (url.includes("/api/trade2/data/stats")) return { ok: true, status: 200, headers, text: async () => JSON.stringify({ result: statsGroups }) };
    if (url.includes("/api/trade2/search/")) {
      searchCall += 1;
      if (searchCall === 1) return { ok: true, status: 200, headers, text: async () => JSON.stringify({ id: "qEmpty", total: 0, result: [] }) };
      return { ok: true, status: 200, headers, text: async () => JSON.stringify({ id: "qRelaxed", total: 5, result: ["synth-listing-001"] }) };
    }
    if (url.includes("/api/trade2/fetch/")) return { ok: true, status: 200, headers, text: async () => JSON.stringify({ result: [SYNTH_TRADE_ENTRY] }) };
    return { ok: true, status: 200, headers, text: async () => JSON.stringify({ markets: [] }) };
  };
  const client = new Trade2Client({
    fetchImpl: fakeFetch,
    cacheDir: null,
    rateLimiter: new TradeRateLimiter({ minSpacingMs: 0, sleepFn: async () => {} }),
  });
  const pc = await priceCheckItem({
    league: "Conquerors of Wraeclast",
    slot: "Boots",
    item: {
      rarity: "RARE",
      name: "Storm Stride",
      base_type: "Apostle Leggings",
      explicits: [
        { text: "35% increased Movement Speed" },
        { text: "+123 to maximum Life" },
        { text: "+33 to Strength" },
        { text: "+21% to Chaos Resistance" },
      ],
    },
    client,
  });
  assert.equal(pc.mode, "rare_relaxed");
  assert.equal(pc.total_listings, 5);
  assert.equal(pc.price_summary.min.amount, 150);
  assert.equal(pc.price_summary.min.currency, "exalted");
});
