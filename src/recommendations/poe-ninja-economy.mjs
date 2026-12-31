import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");
const defaultCacheDir = resolve(repoRoot, ".local/meta-cache");
const NINJA_BASE = "https://poe.ninja/poe2/api/economy/exchange/current/overview";
const USER_AGENT = "Poe2Buddy/0.1 (local interactive build advisor)";

export const POE2_NINJA_EXCHANGE_TYPES = [
  "Currency",
  "Essences",
  "LineageSupportGems",
  "Runes",
  "Idols",
  "SoulCores",
  "UncutGems",
];

const DEFAULT_CACHE_TTL_MS = 6 * 3600 * 1000;
const MIN_REFRESH_COOLDOWN_MS = 60 * 1000;

function slugLeague(league) {
  return String(league || "standard").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function normKey(name) {
  return String(name ?? "").trim().toLowerCase().replace(/[’']/g, "'");
}

function round3(n) {
  return Math.round(Number(n) * 1000) / 1000;
}

/**
 * Fetches officially documented poe.ninja PoE2 Exchange Economy overviews on demand
 * with polite local disk caching (6h TTL) and a 60s refresh cooldown.
 */
export async function fetchPoeNinjaEconomy({
  league = "Conquerors of Wraeclast",
  types = POE2_NINJA_EXCHANGE_TYPES,
  forceRefresh = false,
  cacheDir = defaultCacheDir,
  fetchImpl = globalThis.fetch,
  ttlMs = DEFAULT_CACHE_TTL_MS,
} = {}) {
  const cachePath = cacheDir ? resolve(cacheDir, `ninja-economy-${slugLeague(league)}.json`) : null;
  let existingCache = null;
  if (cachePath && existsSync(cachePath)) {
    try {
      existingCache = JSON.parse(await readFile(cachePath, "utf8"));
    } catch {
      existingCache = null;
    }
  }

  const ageMs = existingCache?.fetched_at ? Date.now() - Number(existingCache.fetched_at) : Infinity;
  if (existingCache && (!forceRefresh ? ageMs < ttlMs : ageMs < MIN_REFRESH_COOLDOWN_MS)) {
    return {
      ...existingCache,
      from_cache: true,
      cooldown_applied: Boolean(forceRefresh && ageMs < MIN_REFRESH_COOLDOWN_MS),
    };
  }

  const rates = { divine: 1, exalted: null, chaos: null };
  const itemsByName = {};
  const categoryCounts = {};
  const errors = [];

  for (const type of types) {
    const url = `${NINJA_BASE}?league=${encodeURIComponent(league)}&type=${encodeURIComponent(type)}`;
    try {
      const res = await fetchImpl(url, {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (!res.ok) {
        errors.push(`${type}: HTTP ${res.status}`);
        continue;
      }
      const json = await res.json();
      if (type === "Currency" && json?.core?.rates) {
        if (Number(json.core.rates.exalted) > 0) rates.exalted = Number(json.core.rates.exalted);
        if (Number(json.core.rates.chaos) > 0) rates.chaos = Number(json.core.rates.chaos);
      }

      const itemMetaById = new Map();
      for (const meta of json?.items ?? []) {
        if (meta?.id) itemMetaById.set(meta.id, meta);
      }

      let count = 0;
      for (const line of json?.lines ?? []) {
        const meta = itemMetaById.get(line.id);
        const displayName = meta?.name || line.id;
        if (!displayName) continue;
        const divVal = Number(line.primaryValue);
        const exVal = Number.isFinite(divVal) && rates.exalted ? Math.round(divVal * rates.exalted * 10) / 10 : null;
        itemsByName[normKey(displayName)] = {
          id: line.id,
          name: displayName,
          category: type,
          divine_value: Number.isFinite(divVal) ? round3(divVal) : null,
          exalted_value: exVal,
          volume_divine: Number.isFinite(Number(line.volumePrimaryValue)) ? Math.round(Number(line.volumePrimaryValue)) : null,
          change_7d_pct: Number.isFinite(Number(line.sparkline?.totalChange))
            ? Math.round(Number(line.sparkline.totalChange) * 10) / 10
            : null,
        };
        count += 1;
      }
      categoryCounts[type] = count;
    } catch (err) {
      errors.push(`${type}: ${err?.message ?? String(err)}`);
    }
  }

  // Recompute exalted values if Currency arrived after another type or rates updated
  if (rates.exalted) {
    for (const entry of Object.values(itemsByName)) {
      if (entry.divine_value != null && entry.exalted_value == null) {
        entry.exalted_value = Math.round(entry.divine_value * rates.exalted * 10) / 10;
      }
    }
  }

  const snapshot = {
    schema_version: "0.1",
    source: "poe.ninja/poe2/api/economy/exchange",
    league,
    fetched_at: Date.now(),
    sampled_at: new Date().toISOString(),
    rates,
    category_counts: categoryCounts,
    item_count: Object.keys(itemsByName).length,
    items: itemsByName,
    errors,
    from_cache: false,
    cooldown_applied: false,
  };

  if (cachePath && snapshot.item_count > 0) {
    await mkdir(cacheDir, { recursive: true });
    await writeFile(cachePath, JSON.stringify(snapshot, null, 2));
  }

  return snapshot;
}

/**
 * Looks up an item/rune/idol/support gem price from a fetched poe.ninja PoE2 economy snapshot.
 */
export function lookupNinjaPrice(economy, name) {
  if (!economy?.items || !name) return null;
  return economy.items[normKey(name)] ?? null;
}

/**
 * Formats a compact price label (e.g. "0.45 div" or "42 ex") and cost tier.
 */
export function formatEconomyPrice(entry) {
  if (!entry || entry.divine_value == null) return { label: null, tier: "unknown" };
  const div = Number(entry.divine_value);
  const ex = entry.exalted_value != null ? Number(entry.exalted_value) : null;
  let label;
  if (div >= 1) label = `${Math.round(div * 10) / 10} div`;
  else if (ex != null && ex >= 1) label = `${Math.round(ex)} ex`;
  else if (ex != null && ex > 0) label = `<1 ex`;
  else label = `${Math.round(div * 100) / 100} div`;

  const tier = div < 1.5 ? "budget" : (div < 12 ? "mid" : "endgame");
  return { label, tier, divine_value: div, exalted_value: ex, change_7d_pct: entry.change_7d_pct ?? null };
}
