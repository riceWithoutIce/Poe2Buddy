#!/usr/bin/env node
/**
 * Caches PoE2 Game Entity translations (Uniques, Item Bases, Runes/Idols/Soul Cores, Skill & Support Gems)
 * from poe2db.tw public pages into gitignored `.local/poc-01/official-tree/locales/game-{zh-CN,zh-TW}.json`.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve(here, "..");
const outDir = resolve(root, ".local/poc-01/official-tree/locales");

const snapshotPath = process.env.POE2_SNAPSHOT_PATH
  ? resolve(root, process.env.POE2_SNAPSHOT_PATH)
  : resolve(root, ".local/poc-01/tree-viewer/tree-snapshot.json");

function toPoe2DbSlug(name) {
  return String(name ?? "")
    .trim()
    .replace(/['’]/g, "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function parseTitleName(html, slug, englishName) {
  const m = html.match(/<title>([^<]+)<\/title>/i);
  if (!m) return null;
  let raw = m[1].split(" - ")[0].trim();
  if (!raw || raw.toLowerCase() === slug.toLowerCase() || raw.toLowerCase() === englishName.toLowerCase()) return null;
  if (/^(WIP|404|Error|PoE2DB|流亡)/i.test(raw)) return null;
  // Unique item titles often format as "暗金名 基底名" (e.g. "溃灭之阵 层叠锁甲"); take first token if space-separated and CJK
  if (raw.includes(" ") && /[\u4e00-\u9fff]/.test(raw)) {
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length === 2 && !englishName.includes("of ")) {
      // Keep full string for bases with qualifiers or pick unique name cleanly via <h1> if present
      const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i)?.[1]?.trim();
      if (h1 && /[\u4e00-\u9fff]/.test(h1) && h1.length <= 24) return h1;
      return parts[0];
    }
  }
  return raw;
}

function parseGemDescription(html) {
  const m = html.match(/class="secDescrText"[^>]*>([\s\S]*?)<\/div>/i);
  if (!m) return null;
  const cleaned = m[1]
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned || !/[\u4e00-\u9fff]/.test(cleaned)) return null;
  return cleaned;
}

const gemNameSet = new Set();
const names = new Set([
  // Common bases & currencies always useful across builds
  "Amethyst Ring",
  "Breach Ring",
  "Stellar Amulet",
  "Utility Belt",
  "Ring",
  "Diamond",
  "Ruby",
  "Emerald",
  "Sapphire",
  "Time-Lost Ruby",
  "Time-Lost Emerald",
  "Time-Lost Sapphire",
]);

if (existsSync(snapshotPath)) {
  const snap = JSON.parse(await readFile(snapshotPath, "utf8"));
  const ov = snap.build_overview ?? {};
  for (const item of Object.values(ov.equipment ?? {})) {
    if (item.base_type) names.add(item.base_type);
    if (String(item.rarity).toUpperCase() === "UNIQUE" && item.name) names.add(item.name);
    for (const r of item.runes ?? []) names.add(r);
  }
  for (const j of ov.jewels ?? []) {
    if (j.base_name) names.add(j.base_name);
    if (String(j.rarity).toUpperCase() === "UNIQUE" && j.title) names.add(j.title);
  }
  for (const g of ov.skills ?? []) {
    for (const a of g.active_skills ?? []) if (a.name) { names.add(a.name); gemNameSet.add(a.name); }
    for (const s of g.supports ?? []) if (s.name) { names.add(s.name); gemNameSet.add(s.name); }
  }
  for (const cand of ov.comparisons?.items ?? []) {
    if (cand.item?.base_type) names.add(cand.item.base_type);
  }
}

const entityList = [...names].sort();
console.log(`Resolving ${entityList.length} PoE2 game entities (${gemNameSet.size} gems) for zh-CN & zh-TW...`);

async function fetchEntity(name, langPath) {
  const slug = toPoe2DbSlug(name);
  if (!slug) return null;
  // Support gem Roman tier suffixes (e.g. "Ancestral Call II" -> try exact slug first, then base slug without tier)
  const candidates = [slug];
  const tierMatch = name.match(/^(.+?)\s+(I|II|III|IV|V)$/);
  if (tierMatch) candidates.push(toPoe2DbSlug(tierMatch[1]));

  for (let i = 0; i < candidates.length; i += 1) {
    const curSlug = candidates[i];
    const url = `https://poe2db.tw/${langPath}/${curSlug}`;
    try {
      const resp = await fetch(url, { headers: { "User-Agent": "Poe2Buddy/0.1" } });
      if (!resp.ok) continue;
      const html = await resp.text();
      const parsed = parseTitleName(html, curSlug, name);
      if (parsed) {
        const finalName = tierMatch && !new RegExp(`\\s${tierMatch[2]}$`).test(parsed)
          ? `${parsed} ${tierMatch[2]}`
          : parsed;
        const description = gemNameSet.has(name) ? parseGemDescription(html) : null;
        return { name: finalName, description };
      }
    } catch {}
  }
  return null;
}

async function runPool(items, workerFn, concurrency = 6) {
  const entities = {};
  const descriptions = {};
  let idx = 0;
  async function next() {
    while (idx < items.length) {
      const cur = items[idx++];
      const val = await workerFn(cur);
      if (val?.name) entities[cur] = val.name;
      if (val?.description) descriptions[cur] = val.description;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, next));
  return { entities, descriptions };
}

await mkdir(outDir, { recursive: true });

for (const [locale, langPath] of [["zh-CN", "cn"], ["zh-TW", "tw"]]) {
  const { entities, descriptions } = await runPool(entityList, (name) => fetchEntity(name, langPath), 6);
  const pack = {
    locale,
    source: `https://poe2db.tw/${langPath}/`,
    fetched_at: new Date().toISOString(),
    count: Object.keys(entities).length,
    description_count: Object.keys(descriptions).length,
    entities,
    descriptions,
  };
  const outPath = resolve(outDir, `game-${locale}.json`);
  await writeFile(outPath, JSON.stringify(pack, null, 2) + "\n", "utf8");
  console.log(`${locale}: cached ${pack.count}/${entityList.length} entities, ${pack.description_count} gem descriptions -> ${outPath}`);
}
