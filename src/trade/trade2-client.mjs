import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { TradeRateLimiter } from "./rate-limiter.mjs";
import {
  tradeItemToPobText,
  extractListingMeta,
  buildTradeSearchUrl,
} from "./trade-item-to-pob.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");
const defaultCacheDir = resolve(repoRoot, ".local/poc-01/trade-cache");

const DEFAULT_USER_AGENT = "OAuth poe2buddy/0.1 (local-offline-advisor)";
const TRADE_HOST = "https://www.pathofexile.com";
const CX_HOST = "https://web.poecdn.com";

// Canonical mapping for core PoE2 currencies between GGG Currency Exchange item IDs and Trade2 short IDs.
const CORE_CURRENCY_SHORT_MAP = {
  "Metadata/Items/Currency/CurrencyModValues": "divine",
  "Metadata/Items/Currency/CurrencyAddModToRare": "exalted",
  "Metadata/Items/Currency/CurrencyRerollRare": "chaos",
  "Metadata/Items/Currency/CurrencyUpgradeToRare": "alch",
  "Metadata/Items/Currency/CurrencyUpgradeMagicToRare": "regal",
  "Metadata/Items/Currency/CurrencyRemoveMod": "annul",
  "Metadata/Items/Currency/CurrencyDuplicate": "mirror",
  "Metadata/Items/Currency/CurrencyCorrupt": "vaal",
  "Metadata/Items/Currency/CurrencyAddModToMagic": "aug",
  "Metadata/Items/Currency/CurrencyUpgradeToMagic": "transmute",
  "Metadata/Items/Currency/CurrencyWeaponQuality": "whetstone",
  "Metadata/Items/Currency/CurrencyArmourQuality": "scrap",
  "Metadata/Items/Currency/CurrencyGemQuality": "gcp",
  "Metadata/Items/Currency/CurrencyAddEquipmentSocket": "artificer",
  "Metadata/Items/Currency/CurrencyGreaterAddModToRare": "greater-exalted-orb",
  "Metadata/Items/Currency/CurrencyPerfectAddModToRare": "perfect-exalted-orb",
};

const SHORT_TO_GAME_ID = Object.fromEntries(
  Object.entries(CORE_CURRENCY_SHORT_MAP).map(([gid, shortId]) => [shortId, gid])
);

const slug = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function readJsonCache(filePath, ttlMs) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(await readFile(filePath, "utf8"));
    if (raw?.cached_at && Date.now() - raw.cached_at <= ttlMs) {
      return raw.payload;
    }
  } catch {
    return null;
  }
  return null;
}

async function writeJsonCache(filePath, payload) {
  if (!filePath) return;
  await mkdir(resolve(filePath, ".."), { recursive: true });
  await writeFile(
    filePath,
    JSON.stringify({ cached_at: Date.now(), payload }, null, 2) + "\n",
    "utf8"
  );
}

/**
 * Computes currency -> Divine and currency -> Exalted exchange rates from an official
 * GGG Currency Exchange hourly snapshot (`web.poecdn.com/api/currency-exchange/poe2/<hour>`).
 */
export function computeCurrencyRatesFromCx(cxPayload, { league, staticEntries = null, hourTimestamp = null } = {}) {
  const markets = Array.isArray(cxPayload?.markets) ? cxPayload.markets : [];
  const leagueLower = String(league ?? "").trim().toLowerCase();
  const leagueMarkets = markets.filter(
    (m) => String(m?.league ?? "").trim().toLowerCase() === leagueLower
  );

  // Build dynamic shortId lookup from static data + core fallback map.
  const gameIdToShort = { ...CORE_CURRENCY_SHORT_MAP };
  if (Array.isArray(staticEntries)) {
    for (const group of staticEntries) {
      for (const entry of group?.entries ?? []) {
        if (entry?.id && entry?.text && SHORT_TO_GAME_ID[entry.id]) {
          gameIdToShort[SHORT_TO_GAME_ID[entry.id]] = entry.id;
        }
      }
    }
  }

  // Graph of direct volume-weighted exchange rates: adj[fromShort][toShort] = { rate, volume }
  const adj = new Map();
  const recordEdge = (fromId, toId, rate, vol) => {
    if (!fromId || !toId || !Number.isFinite(rate) || rate <= 0) return;
    if (!adj.has(fromId)) adj.set(fromId, new Map());
    const prev = adj.get(fromId).get(toId);
    if (!prev || vol > prev.volume) {
      adj.get(fromId).set(toId, { rate, volume: vol });
    }
  };

  const volumes = {};
  for (const m of leagueMarkets) {
    const pair = Array.isArray(m.market_pair) ? m.market_pair : [];
    if (pair.length !== 2) continue;
    const [rawA, rawB] = pair;
    const shortA = gameIdToShort[rawA] ?? slug(rawA.split("/").pop());
    const shortB = gameIdToShort[rawB] ?? slug(rawB.split("/").pop());

    // GGG CX fields: volume_traded.{id} or lowest_ratio / highest_ratio
    const volMap = m.volume_traded ?? {};
    const volA = Number(volMap[rawA] ?? 0);
    const volB = Number(volMap[rawB] ?? 0);
    if (volA > 0 && volB > 0) {
      // 1 unit of A traded for (volB / volA) units of B
      recordEdge(shortA, shortB, volB / volA, volA);
      recordEdge(shortB, shortA, volA / volB, volB);
      volumes[`${shortA}/${shortB}`] = { [shortA]: volA, [shortB]: volB };
    }
  }

  const deriveToTarget = (targetShort) => {
    const rates = { [targetShort]: 1 };
    // 1-hop direct markets
    for (const [from, edges] of adj.entries()) {
      if (from === targetShort) continue;
      if (edges.has(targetShort)) {
        rates[from] = Math.round(edges.get(targetShort).rate * 1e6) / 1e6;
      }
    }
    // 2-hop via exalted or divine bridge for currencies not directly paired
    const bridges = ["exalted", "divine", "chaos"].filter((b) => b !== targetShort && rates[b] > 0);
    for (const [from, edges] of adj.entries()) {
      if (rates[from] != null) continue;
      for (const bridge of bridges) {
        if (edges.has(bridge)) {
          rates[from] = Math.round(edges.get(bridge).rate * rates[bridge] * 1e6) / 1e6;
          break;
        }
      }
    }
    return rates;
  };

  return {
    league,
    source: "ggg_currency_exchange",
    kind: "hourly_traded_exchange_rate",
    hour_timestamp: hourTimestamp,
    sampled_at: new Date().toISOString(),
    market_count: leagueMarkets.length,
    rates_to_divine: deriveToTarget("divine"),
    rates_to_exalted: deriveToTarget("exalted"),
    volumes,
  };
}

/**
 * Resolves official Trade2 stat IDs from cached `/api/trade2/data/stats` entries.
 */
export function findTradeStatId(statsGroups, textOrRegex, preferredGroupIds = ["pseudo", "explicit", "implicit", "enchant"]) {
  const groups = Array.isArray(statsGroups) ? statsGroups : [];
  const matcher = textOrRegex instanceof RegExp
    ? (t) => textOrRegex.test(t)
    : (t) => String(t ?? "").toLowerCase() === String(textOrRegex ?? "").toLowerCase();

  const ordered = [
    ...preferredGroupIds
      .map((id) => groups.find((g) => String(g?.id ?? "").toLowerCase() === id))
      .filter(Boolean),
    ...groups.filter((g) => !preferredGroupIds.includes(String(g?.id ?? "").toLowerCase())),
  ];

  for (const group of ordered) {
    for (const entry of group?.entries ?? []) {
      if (matcher(String(entry?.text ?? ""))) {
        return { id: entry.id, text: entry.text, type: entry.type ?? group.id };
      }
    }
  }
  return null;
}

export class Trade2Client {
  constructor({
    fetchImpl = globalThis.fetch,
    cacheDir = defaultCacheDir,
    userAgent = DEFAULT_USER_AGENT,
    rateLimiter = null,
    maxRetries = 2,
  } = {}) {
    if (typeof fetchImpl !== "function") {
      throw new TypeError("Trade2Client requires a fetch implementation");
    }
    this.fetchImpl = fetchImpl;
    this.cacheDir = cacheDir;
    this.userAgent = userAgent;
    this.rateLimiter = rateLimiter ?? new TradeRateLimiter();
    this.maxRetries = maxRetries;
  }

  async _requestJson(url, { method = "GET", body = null, policyKey = "static" } = {}) {
    let attempt = 0;
    while (true) {
      await this.rateLimiter.waitForSlot(policyKey);
      const headers = {
        "User-Agent": this.userAgent,
        Accept: "application/json",
      };
      if (body != null) headers["Content-Type"] = "application/json";

      const res = await this.fetchImpl(url, {
        method,
        headers,
        body: body != null ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
      });

      this.rateLimiter.updateFromHeaders(policyKey, res.headers);

      if (res.status === 429 && attempt < this.maxRetries) {
        attempt += 1;
        continue;
      }

      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }

      if (!res.ok) {
        const apiErr = json?.error?.message ? `: ${json.error.message}` : "";
        const err = new Error(`Trade2 API HTTP ${res.status} for ${url}${apiErr}`);
        err.status = res.status;
        err.body = json ?? text.slice(0, 300);
        throw err;
      }

      if (!json) {
        throw new Error(`Trade2 API returned non-JSON response for ${url}`);
      }
      return json;
    }
  }

  async fetchLeagues({ forceRefresh = false } = {}) {
    const cachePath = this.cacheDir ? resolve(this.cacheDir, "leagues.json") : null;
    if (!forceRefresh) {
      const cached = await readJsonCache(cachePath, 12 * 3600 * 1000);
      if (cached) return cached;
    }
    const json = await this._requestJson(`${TRADE_HOST}/api/trade2/data/leagues`, { policyKey: "static" });
    const list = (json.result ?? []).filter((l) => l.realm === "poe2");
    await writeJsonCache(cachePath, list);
    return list;
  }

  async fetchStats({ forceRefresh = false } = {}) {
    const cachePath = this.cacheDir ? resolve(this.cacheDir, "stats.json") : null;
    if (!forceRefresh) {
      const cached = await readJsonCache(cachePath, 24 * 3600 * 1000);
      if (cached) return cached;
    }
    const json = await this._requestJson(`${TRADE_HOST}/api/trade2/data/stats`, { policyKey: "static" });
    const groups = json.result ?? [];
    await writeJsonCache(cachePath, groups);
    return groups;
  }

  async fetchStaticData({ forceRefresh = false } = {}) {
    const cachePath = this.cacheDir ? resolve(this.cacheDir, "static.json") : null;
    if (!forceRefresh) {
      const cached = await readJsonCache(cachePath, 24 * 3600 * 1000);
      if (cached) return cached;
    }
    const json = await this._requestJson(`${TRADE_HOST}/api/trade2/data/static`, { policyKey: "static" });
    const groups = json.result ?? [];
    await writeJsonCache(cachePath, groups);
    return groups;
  }

  async fetchCurrencyRates({ league, forceRefresh = false } = {}) {
    if (!league) throw new TypeError("league is required for fetchCurrencyRates");
    const hourTs = (Math.floor(Date.now() / 1000 / 3600) - 1) * 3600;
    const cachePath = this.cacheDir
      ? resolve(this.cacheDir, `cx-${slug(league)}-${hourTs}.json`)
      : null;
    if (!forceRefresh) {
      const cached = await readJsonCache(cachePath, 65 * 60 * 1000);
      if (cached) return cached;
    }
    const raw = await this._requestJson(`${CX_HOST}/api/currency-exchange/poe2/${hourTs}`, { policyKey: "cx" });
    const computed = computeCurrencyRatesFromCx(raw, { league, hourTimestamp: hourTs });
    await writeJsonCache(cachePath, computed);
    return computed;
  }

  async searchListings({ league, query, sort = { price: "asc" } } = {}) {
    if (!league) throw new TypeError("league is required for searchListings");
    if (!query || typeof query !== "object") throw new TypeError("query object is required");
    const url = `${TRADE_HOST}/api/trade2/search/poe2/${encodeURIComponent(league)}`;
    const json = await this._requestJson(url, {
      method: "POST",
      body: { query, sort },
      policyKey: "trade-search",
    });
    return {
      query_id: json.id ?? null,
      total: Number(json.total ?? 0),
      complexity: Number(json.complexity ?? 0),
      result_ids: Array.isArray(json.result) ? json.result : [],
      trade_url: buildTradeSearchUrl(league, json.id),
    };
  }

  async fetchListings({ ids = [], queryId, limit = 10 } = {}) {
    const slice = ids.slice(0, Math.max(1, Math.min(Number(limit) || 10, 10)));
    if (!slice.length) return [];
    const qs = queryId ? `?query=${encodeURIComponent(queryId)}` : "";
    const url = `${TRADE_HOST}/api/trade2/fetch/${slice.join(",")}${qs}`;
    const json = await this._requestJson(url, { policyKey: "trade-fetch" });
    return Array.isArray(json.result) ? json.result : [];
  }

  /**
   * High-level search + fetch + PoB2 text conversion in one rate-limited call.
   */
  async queryListings({
    league,
    query,
    sort = { price: "asc" },
    limit = 6,
    includeCurrencyRates = true,
  } = {}) {
    const sampledAt = new Date().toISOString();
    let currencyRates = null;
    if (includeCurrencyRates) {
      try {
        currencyRates = await this.fetchCurrencyRates({ league });
      } catch {
        currencyRates = null;
      }
    }

    const search = await this.searchListings({ league, query, sort });
    if (!search.result_ids.length) {
      return {
        league,
        query_id: search.query_id,
        trade_url: search.trade_url,
        total_listings: search.total,
        sampled_at: sampledAt,
        currency_rates: currencyRates,
        listings: [],
      };
    }

    const rawEntries = await this.fetchListings({
      ids: search.result_ids,
      queryId: search.query_id,
      limit,
    });

    const listings = rawEntries.map((entry) => ({
      item_text: tradeItemToPobText(entry),
      market: extractListingMeta(entry, {
        league,
        queryId: search.query_id,
        sampledAt,
        currencyRates,
      }),
    }));

    return {
      league,
      query_id: search.query_id,
      trade_url: search.trade_url,
      total_listings: search.total,
      sampled_at: sampledAt,
      currency_rates: currencyRates,
      listings,
    };
  }
}
