#!/usr/bin/env node
/**
 * Caches PoE2 Passive Skill Tree locale packs (zh-CN, zh-TW) from poe2db.tw public 1.0 data
 * into gitignored `.local/poc-01/official-tree/locales/{zh-CN,zh-TW}.json`.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve(here, "..");
const officialPath = resolve(root, ".local/poc-01/official-tree/data.json");
const outDir = resolve(root, ".local/poc-01/official-tree/locales");

const cleanMarkup = (text) =>
  String(text ?? "")
    .replace(/<[a-z]+>\{([^}]+)\}/gi, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

const isPlaceholder = (value) => {
  const s = String(value ?? "").trim();
  return (
    !s ||
    /^WIP$/i.test(s) ||
    /^TBD$/i.test(s) ||
    /^DNT[-_ ]?UNUSED/i.test(s) ||
    /^\[DNT\]/i.test(s) ||
    /^Ascendancy[A-Za-z0-9_]+$/.test(s)
  );
};

const official = JSON.parse(await readFile(officialPath, "utf8"));
const officialBySkill = new Map();
for (const n of Object.values(official.nodes ?? {})) {
  if (n?.skill != null) officialBySkill.set(String(n.skill), n);
}

const targets = [
  { code: "zh-CN", url: "https://poe2db.tw/data/passive-skill-tree/1.0/data_cn.json" },
  { code: "zh-TW", url: "https://poe2db.tw/data/passive-skill-tree/1.0/data_tw.json" },
];

await mkdir(outDir, { recursive: true });

for (const { code, url } of targets) {
  const resp = await fetch(url, { headers: { "User-Agent": "Poe2Buddy/0.1" } });
  if (!resp.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${resp.status}`);
  }
  const raw = await resp.json();

  const nodes = {};
  let matched = 0;
  let variantCount = 0;
  for (const n of Object.values(raw.nodes ?? {})) {
    const sid = n?.skill != null ? String(n.skill) : null;
    if (!sid || !officialBySkill.has(sid)) continue;
    const name = !isPlaceholder(n.name) ? cleanMarkup(n.name) : null;
    const stats = Array.isArray(n.stats)
      ? n.stats.map(cleanMarkup).filter((s) => s && !isPlaceholder(s))
      : [];
    const flavour = Array.isArray(n.flavourText)
      ? n.flavourText.map(cleanMarkup).filter(Boolean)
      : [];
    const variantEffects = {};
    if (Array.isArray(n.variantEffects)) {
      for (const ve of n.variantEffects) {
        if (ve?.effect == null || !Array.isArray(ve.stats)) continue;
        const vStats = ve.stats.map(cleanMarkup).filter((s) => s && !isPlaceholder(s));
        if (vStats.length) {
          variantEffects[String(ve.effect)] = vStats;
          variantCount += 1;
        }
      }
    }
    const hasVariants = Object.keys(variantEffects).length > 0;
    if (!name && !stats.length && !flavour.length && !hasVariants) continue;
    const entry = {};
    if (name) entry.name = name;
    if (stats.length) entry.stats = stats;
    if (flavour.length) entry.flavour_text = flavour;
    if (hasVariants) entry.variant_effects = variantEffects;
    nodes[sid] = entry;
    matched += 1;
  }

  const classes = {};
  const ascendancies = {};
  const offClasses = Array.isArray(official.classes) ? official.classes : [];
  const locClasses = Array.isArray(raw.classes) ? raw.classes : [];
  for (let i = 0; i < Math.min(offClasses.length, locClasses.length); i += 1) {
    const enCls = offClasses[i];
    const locCls = locClasses[i];
    if (enCls?.name && !isPlaceholder(locCls?.name)) {
      classes[enCls.name] = cleanMarkup(locCls.name);
    }
    for (const asc of locCls?.ascendancies ?? []) {
      if (asc?.id && !isPlaceholder(asc?.name)) {
        ascendancies[asc.id] = cleanMarkup(asc.name);
      }
    }
  }

  const pack = {
    locale: code,
    source: url,
    fetched_at: new Date().toISOString(),
    matched_nodes: matched,
    nodes,
    classes,
    ascendancies,
  };
  const outPath = resolve(outDir, `${code}.json`);
  await writeFile(outPath, JSON.stringify(pack) + "\n", "utf8");
  console.log(`${code}: wrote ${matched} nodes (${variantCount} variants), ${Object.keys(classes).length} classes, ${Object.keys(ascendancies).length} ascendancies -> ${outPath}`);
}
