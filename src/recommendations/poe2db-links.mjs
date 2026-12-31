import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const repoRoot = resolve(here, "../..");
const defaultCacheDir = resolve(repoRoot, ".local/meta-cache/poe2db");
const USER_AGENT = "Poe2Buddy/0.1 (local interactive build advisor)";

export function poe2dbSlug(name) {
  return String(name ?? "")
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

/**
 * Builds a canonical poe2db.tw chronicle URL (defaults to Chinese `/cn/`, or `/us/` for EN).
 */
export function buildPoe2dbUrl(entityName, lang = "cn") {
  const slug = poe2dbSlug(entityName);
  if (!slug) return lang === "us" ? "https://poe2db.tw/us/" : "https://poe2db.tw/cn/";
  const prefix = lang === "us" ? "us" : "cn";
  return `https://poe2db.tw/${prefix}/${encodeURIComponent(slug)}`;
}

/**
 * Builds a direct pre-filtered poe.ninja PoE2 Builds ladder URL for the player's cohort.
 * Respects poe.ninja policy: opens the public webpage for the user instead of scraping closed internal APIs.
 */
export function buildPoeNinjaLadderUrl({
  league = "Conquerors of Wraeclast",
  ascendancy = null,
  className = null,
  skills = [],
  items = [],
} = {}) {
  const leagueSlug = String(league || "conquerorsofwraeclast")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
  const params = new URLSearchParams();
  if (ascendancy) params.set("class", ascendancy);
  else if (className) params.set("class", className);
  const cleanSkills = (skills ?? []).filter(Boolean).slice(0, 2);
  if (cleanSkills.length) params.set("skills", cleanSkills.join(","));
  const cleanItems = (items ?? []).filter(Boolean).slice(0, 2);
  if (cleanItems.length) params.set("items", cleanItems.join(","));
  const qs = params.toString();
  return `https://poe.ninja/poe2/builds/${leagueSlug}${qs ? `?${qs}` : ""}`;
}

/**
 * Builds an official PoE2 Trade2 search page URL for a named unique/item/gem.
 */
export function buildTrade2ItemSearchUrl(league = "Conquerors of Wraeclast") {
  return `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}`;
}

/**
 * Politely fetches & disk-caches (24h TTL) a single entity's Chinese chronicle title & summary
 * from poe2db.tw/cn/ on explicit user request. Never throws on network errors.
 */
export async function fetchPoe2dbSummary(entityName, {
  lang = "cn",
  cacheDir = defaultCacheDir,
  fetchImpl = globalThis.fetch,
  ttlMs = 24 * 3600 * 1000,
} = {}) {
  const slug = poe2dbSlug(entityName);
  const url = buildPoe2dbUrl(entityName, lang);
  if (!slug) return { name: entityName, url, title: null, description: null, cached: false };

  const cachePath = cacheDir ? resolve(cacheDir, `${lang}-${slug.toLowerCase()}.json`) : null;
  if (cachePath && existsSync(cachePath)) {
    try {
      const parsed = JSON.parse(await readFile(cachePath, "utf8"));
      if (parsed?.cached_at && Date.now() - Number(parsed.cached_at) < ttlMs) {
        return { ...parsed.data, cached: true };
      }
    } catch {
      // Ignore stale/corrupt cache
    }
  }

  try {
    const res = await fetchImpl(url, {
      headers: { "User-Agent": USER_AGENT, Accept: "text/html" },
    });
    if (!res.ok) {
      return { name: entityName, url, title: null, description: null, status: res.status, cached: false };
    }
    const html = await res.text();
    const rawTitle = html.match(/<title>([^<]+)<\/title>/i)?.[1]?.trim() ?? null;
    const cleanTitle = rawTitle ? rawTitle.replace(/\s*-\s*PoE2DB.*$/i, "").trim() : null;
    const metaDesc = html.match(/<meta\s+name="description"\s+content="([^"]+)"/i)?.[1]?.trim()
      ?? html.match(/<meta\s+property="og:description"\s+content="([^"]+)"/i)?.[1]?.trim()
      ?? null;
    const data = {
      name: entityName,
      url,
      title: cleanTitle,
      description: metaDesc ? metaDesc.replace(/\s+/g, " ").slice(0, 180) : null,
      status: 200,
    };
    if (cachePath) {
      await mkdir(cacheDir, { recursive: true });
      await writeFile(cachePath, JSON.stringify({ cached_at: Date.now(), data }, null, 2));
    }
    return { ...data, cached: false };
  } catch {
    return { name: entityName, url, title: null, description: null, cached: false };
  }
}
