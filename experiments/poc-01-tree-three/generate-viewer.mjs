#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { normalizeOfficialTree, mergeAllocations } from "../../src/passive-tree/tree-normalizer.mjs";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve(here, "../..");
const source = resolve(root, ".local/poc-01/official-tree/data.json");
const threePath = resolve(root, ".local/poc-01/three/node_modules/three/build/three.module.min.js");
const threeCorePath = resolve(root, ".local/poc-01/three/node_modules/three/build/three.core.min.js");
const skillsJsonPath = resolve(root, ".local/poc-01/official-tree/assets/skills.json");
const skillsImagePath = resolve(root, ".local/poc-01/official-tree/assets/skills.webp");
const reportSnapshot = resolve(root, ".local/poc-01/reports/snapshot.json");
const output = process.env.POE2_TREE_REPORT_DIR ?? resolve(root, ".local/poc-01/tree-viewer");
const official = JSON.parse(await readFile(source, "utf8"));
const skillsAtlas = JSON.parse(await readFile(skillsJsonPath, "utf8"));
const skillsImage = await readFile(skillsImagePath);
const base = JSON.parse(await readFile(reportSnapshot, "utf8"));
const tree = normalizeOfficialTree(official, { revision: "main" });
const merged = mergeAllocations(tree, base);
const frames = skillsAtlas.frames ?? {};
const iconFrame = (icon) => {
  if (!icon) return null;
  const prefixOrder = ["normalActive", "notableActive", "keystoneActive", "masteryActive"];
  for (const prefix of prefixOrder) {
    const frame = frames[`${prefix}:${icon}`]?.frame;
    if (frame) return { x: frame.x, y: frame.y, w: frame.w, h: frame.h, key: `${prefix}:${icon}` };
  }
  return null;
};
const compact = {
  tree_version: merged.tree_version,
  source: merged.source,
  bounds: tree.bounds,
  icon_atlas: {
    data_url: `data:image/webp;base64,${skillsImage.toString("base64")}`,
    width: skillsAtlas.meta?.size?.w ?? 0,
    height: skillsAtlas.meta?.size?.h ?? 0,
    source: "grindinggear/poe2-skilltree-export/assets/skills.webp",
    revision: "main",
    hash: `sha256:${createHash("sha256").update(skillsImage).digest("hex")}`,
  },
  nodes: merged.nodes.map(({ official_id, pob_id, skill, name, type, icon, stats, x, y, group, orbit, orbit_index, links, ascendancy_id, allocated, allocation_mode }) => ({ official_id, pob_id, skill, name, type, icon, icon_frame: iconFrame(icon), stats, x, y, group, orbit, orbit_index, links, ascendancy_id, allocated, allocation_mode })),
  diagnostics: merged.diagnostics,
};
const three = await readFile(threePath);
const threeCore = await readFile(threeCorePath);
// Keep the generated report self-contained while preserving Three.js's ESM exports.
// An inline module does not create a global `THREE`, so import the vendored module
// through a data URL from the report's own module script.
const coreUrl = `data:text/javascript;base64,${threeCore.toString("base64")}`;
const threeSource = three.toString("utf8").replaceAll('"./three.core.min.js"', JSON.stringify(coreUrl));
const threeModule = `const T=await import("data:text/javascript;base64,${Buffer.from(threeSource).toString("base64")}");`;
const template = await readFile(resolve(here, "tree-viewer.template.html"), "utf8");
const data = JSON.stringify(compact).replace(/</g, "\\u003c");
const html = template.replace("/*THREE*/", threeModule).replace("/*TREE_DATA*/", data);
await mkdir(output, { recursive: true });
await writeFile(resolve(output, "tree-viewer.html"), html, "utf8");
await writeFile(resolve(output, "tree-snapshot.json"), JSON.stringify(compact, null, 2) + "\n", "utf8");
console.log(resolve(output, "tree-viewer.html"));
