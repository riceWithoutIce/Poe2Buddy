import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadMessageTable, validateMessageTable, createTranslator } from "../src/i18n/i18n.mjs";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const root = resolve(here, "..");

test("messages.json passes full locale coverage and placeholder parity validation", () => {
  const table = loadMessageTable();
  const result = validateMessageTable(table);
  assert.equal(result.valid, true, `Validation errors:\n${result.errors.join("\n")}`);
  assert.equal(result.localeCount, 3);
  assert.ok(result.keyCount >= 140, `Expected comprehensive i18n table, got ${result.keyCount} keys`);
});

test("createTranslator interpolates named params and switches locales cleanly", () => {
  const tr = createTranslator(loadMessageTable(), "en");
  assert.equal(tr.t("secStatsTitle"), "Character");
  assert.equal(tr.t("skillCount", { shown: 5, total: 17 }), "5/17 groups");
  assert.equal(tr.t("issueResUncapped", { elem: "Fire", cur: 37, cap: 75, gap: 38 }), "Fire Resist 37% (38% below 75% cap)");

  assert.equal(tr.setLocale("zh-CN"), true);
  assert.equal(tr.t("secStatsTitle"), "角色");
  assert.equal(tr.t("statEs"), "能量护盾");
  assert.equal(tr.t("skillCount", { shown: 5, total: 17 }), "5/17 组");

  assert.equal(tr.setLocale("zh-TW"), true);
  assert.equal(tr.t("statEs"), "能量護盾");
  assert.equal(tr.t("statArmour"), "護甲");
  assert.equal(tr.t("statBlock"), "格擋");
  assert.equal(tr.t("skillCount", { shown: 5, total: 17 }), "5/17 組");

  assert.equal(tr.setLocale("unsupported-locale"), false);
  assert.equal(tr.locale, "zh-TW");
});

test("createTranslator honors locale fallback order when a key is partially translated", () => {
  const mockTable = {
    meta: {
      defaultLocale: "zh-TW",
      fallbackOrder: { "zh-TW": ["zh-TW", "zh-CN", "en"], "zh-CN": ["zh-CN", "en"], en: ["en"] },
      locales: [
        { code: "en", label: "EN" },
        { code: "zh-CN", label: "简中" },
        { code: "zh-TW", label: "繁中" },
      ],
    },
    messages: {
      onlyCn: { en: "EN text", "zh-CN": "简中回退" },
      onlyEn: { en: "EN fallback" },
    },
  };
  const tr = createTranslator(mockTable, "zh-TW");
  assert.equal(tr.t("onlyCn"), "简中回退");
  assert.equal(tr.t("onlyEn"), "EN fallback");
  assert.equal(tr.t("missingKey"), "missingKey");
});

test("every i18n key referenced in tree-viewer.template.html exists in messages.json", () => {
  const table = loadMessageTable();
  const html = readFileSync(resolve(root, "experiments/poc-01-tree-three/tree-viewer.template.html"), "utf8");
  const referenced = new Set();

  for (const m of html.matchAll(/data-i18n(?:-(?:title|placeholder))?="([a-zA-Z0-9_]+)"/g)) {
    referenced.add(m[1]);
  }
  for (const m of html.matchAll(/\btr\(\s*['"]([a-zA-Z0-9_]+)['"]/g)) {
    referenced.add(m[1]);
  }

  assert.ok(referenced.size > 60, `Expected >60 referenced i18n keys, found ${referenced.size}`);
  const missing = [...referenced].filter((k) => !Object.prototype.hasOwnProperty.call(table.messages, k));
  assert.deepEqual(missing, [], `Missing keys in src/i18n/messages.json: ${missing.join(", ")}`);
});

test("every Layer-1 item property label has a localized prop* entry in messages.json", () => {
  const table = loadMessageTable();
  const requiredProps = [
    "propArmour", "propEvasion", "propEnergyShield", "propRunicWard", "propWard",
    "propSpirit", "propQuality", "propBlockChance", "propPhysicalDamage", "propElementalDamage",
    "propCriticalHitChance", "propAttacksPerSecond", "propWeaponRange",
    "propCharmSlots", "propCatalyst", "propCatalystQuality",
  ];
  const missing = requiredProps.filter((k) => !table.messages[k]);
  assert.deepEqual(missing, [], `Missing Layer-1 property i18n keys: ${missing.join(", ")}`);
});
