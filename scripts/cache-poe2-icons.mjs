#!/usr/bin/env node
/**
 * Caches official PoE2 2D artwork (items, jewels, active skills, support gems)
 * from public poe2db.tw / cdn.poe2db.tw pages into gitignored `.local/poc-01/official-tree/assets/`.
 * Existing cached files are reused offline without re-fetching.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parsePobItem } from "../src/build-model/parse-item.mjs";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve(here, "..");
const buildModelPath = process.argv[2]
  ? resolve(root, process.argv[2])
  : process.env.POE2_BUILD_MODEL_PATH
    ? resolve(root, process.env.POE2_BUILD_MODEL_PATH)
    : resolve(root, ".local/poc-01/real-builds/knight-build-model.json");

const assetsRoot = resolve(root, ".local/poc-01/official-tree/assets");
const itemsDir = resolve(assetsRoot, "items");
const jewelsDir = resolve(assetsRoot, "jewels");
const gemsDir = resolve(assetsRoot, "gems");
const runesDir = resolve(assetsRoot, "runes");

const slugify = (value) =>
  String(value ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const poe2dbSlug = (value) =>
  String(value ?? "").replace(/['’]/g, "").replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_|_$/g, "");

async function fetchPoe2dbIconUrl(lookupName, kind) {
  const candidates = [lookupName];
  // For tiered PoE2 support gems like "Vanguard I" or "Stun II", also try without tier suffix if needed.
  if (kind === "gem" && /\s+(?:I|II|III|IV|V)$/.test(lookupName)) {
    candidates.push(lookupName.replace(/\s+(?:I|II|III|IV|V)$/, ""));
  }
  for (const name of candidates) {
    const pageUrl = `https://poe2db.tw/us/${encodeURIComponent(poe2dbSlug(name))}`;
    try {
      const res = await fetch(pageUrl, { headers: { "User-Agent": "Poe2Buddy/0.1" } });
      if (!res.ok) continue;
      const html = await res.text();
      if (kind === "active_skill") {
        // Prefer PoE2 4K skill icon; fallback to gem item art or og:image.
        const skillImg = html.match(/https:\/\/cdn\.poe2db\.tw\/image\/art\/2dart\/skillicons\/[^"'\s)]+\.(?:webp|png)/i)?.[0];
        if (skillImg) return skillImg;
      }
      const og = html.match(/property="og:image"\s+content="([^"]+)"/i)?.[1];
      if (og && /cdn\.poe2db\.tw\/image\/Art\//i.test(og)) return og;
      const itemImg = html.match(/https:\/\/cdn\.poe2db\.tw\/image\/Art\/(?:2DItems|2DArt\/SkillIcons)[^"'\s)]+\.(?:webp|png)/i)?.[0];
      if (itemImg) return itemImg;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

async function ensureCached(targetDir, cacheKey, lookupNames, kind) {
  const outPath = resolve(targetDir, `${cacheKey}.webp`);
  if (existsSync(outPath)) {
    return { key: cacheKey, status: "cached", path: outPath };
  }
  for (const name of lookupNames.filter(Boolean)) {
    const imgUrl = await fetchPoe2dbIconUrl(name, kind);
    if (!imgUrl) continue;
    try {
      const imgRes = await fetch(imgUrl, { headers: { "User-Agent": "Poe2Buddy/0.1" } });
      if (!imgRes.ok) continue;
      const buf = Buffer.from(await imgRes.arrayBuffer());
      if (buf.length < 100) continue;
      await writeFile(outPath, buf);
      return { key: cacheKey, status: "downloaded", url: imgUrl, bytes: buf.length };
    } catch {
      // Try next lookup name
    }
  }
  return { key: cacheKey, status: "missing", lookups: lookupNames };
}

async function runPool(tasks, concurrency = 6) {
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const idx = cursor++;
      results[idx] = await tasks[idx]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  return results;
}

await mkdir(itemsDir, { recursive: true });
await mkdir(jewelsDir, { recursive: true });
await mkdir(gemsDir, { recursive: true });
await mkdir(runesDir, { recursive: true });

const bm = JSON.parse(await readFile(buildModelPath, "utf8"));
const tasks = [];
const seen = new Set();

// 1) Equipment slots (player + companions)
const queueEquipmentSlots = (slotsObj) => {
  for (const [slot, rawItem] of Object.entries(slotsObj ?? {})) {
    const parsed = parsePobItem(rawItem.raw_text ?? "", {
      slot,
      rarity: rawItem.rarity,
      display_name: rawItem.display_name,
      base_type: rawItem.base_type,
    });
    const isUnique = parsed.rarity === "UNIQUE";
    const primaryName = isUnique ? parsed.name : (parsed.base_type || parsed.name);
    const key = slugify(primaryName);
    if (key && !seen.has(`item:${key}`)) {
      seen.add(`item:${key}`);
      const lookups = isUnique ? [parsed.name, parsed.base_type] : [parsed.base_type, parsed.name];
      tasks.push(() => ensureCached(itemsDir, key, lookups, "item"));
    }

    // Socketed runes / soul cores / idols / augments
    for (const runeName of parsed.runes ?? []) {
      const rKey = slugify(runeName);
      if (!rKey || seen.has(`rune:${rKey}`)) continue;
      seen.add(`rune:${rKey}`);
      tasks.push(() => ensureCached(runesDir, rKey, [runeName], "rune"));
    }
  }
};

queueEquipmentSlots(bm.equipment_sets?.[0]?.slots ?? {});
for (const comp of bm.companions ?? []) {
  queueEquipmentSlots(comp.slots ?? {});
}

// 2) Skill groups (active skills + support gems)
for (const group of bm.skill_sets ?? []) {
  const actives = group.active_skills?.length ? group.active_skills : (group.active_skill ? [group.active_skill] : []);
  for (const gem of actives) {
    const key = slugify(gem.name);
    if (!key || seen.has(`gem:${key}`)) continue;
    seen.add(`gem:${key}`);
    tasks.push(() => ensureCached(gemsDir, key, [gem.name], "active_skill"));
  }
  for (const sup of group.supports ?? []) {
    const key = slugify(sup.name);
    if (!key || seen.has(`gem:${key}`)) continue;
    seen.add(`gem:${key}`);
    tasks.push(() => ensureCached(gemsDir, key, [sup.name], "gem"));
  }
}

const results = await runPool(tasks, 6);

// 3) Official PoE2 UI fonts & chrome assets (web.poecdn.com / cdn.poe2db.tw)
const uiChromeDir = resolve(assetsRoot, "ui-chrome");
await mkdir(uiChromeDir, { recursive: true });
const directAssets = [
  ["OptimusPrincepsSemiBold.ttf", "https://web.poecdn.com/font/OptimusPrincepsSemiBold.ttf"],
  ["fontin-regular-webfont.woff", "https://web.poecdn.com/font/fontin-regular-webfont.woff"],
  ["fontin-smallcaps-webfont.woff", "https://web.poecdn.com/font/fontin-smallcaps-webfont.woff"],
  ["desecrated-symbol.webp", "https://cdn.poe2db.tw/image/item/popup2/desecrated-symbol.webp"],
];
for (const [filename, url] of directAssets) {
  const outPath = resolve(uiChromeDir, filename);
  if (existsSync(outPath)) {
    results.push({ key: filename, status: "cached", path: outPath });
    continue;
  }
  try {
    const res = await fetch(url, { headers: { "User-Agent": "Poe2Buddy/0.1" } });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length > 100) {
        await writeFile(outPath, buf);
        results.push({ key: filename, status: "downloaded", url, bytes: buf.length });
        continue;
      }
    }
  } catch {}
  results.push({ key: filename, status: "missing", lookups: [url] });
}

const summary = { cached: 0, downloaded: 0, missing: [] };
for (const r of results) {
  if (r.status === "cached") summary.cached += 1;
  else if (r.status === "downloaded") summary.downloaded += 1;
  else summary.missing.push(r);
}
console.log(JSON.stringify(summary, null, 2));
