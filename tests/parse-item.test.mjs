import test from "node:test";
import assert from "node:assert/strict";
import { parsePobItem, resolveRangeTokens } from "../src/build-model/parse-item.mjs";

test("resolves single and multi-range PoB2 tokens accurately", () => {
  assert.equal(resolveRangeTokens("{tags:attribute}{range:0.84}+(50-100) to all Attributes"), "+92 to all Attributes");
  assert.equal(resolveRangeTokens("{range:0}+(5-7) to all Attributes"), "+5 to all Attributes");
  assert.equal(resolveRangeTokens("{range:0,0.5}Adds (2-6) to (10-20) Physical Damage"), "Adds 2 to 15 Physical Damage");
});

test("parses Astramentis with Catalyst, Anoint enchant, implicits, and explicits", () => {
  const raw = [
    "Rarity: UNIQUE",
    "Astramentis",
    "Stellar Amulet",
    "Catalyst: Adaptive",
    "CatalystQuality: 20",
    "Item Level: 80",
    "LevelReq: 24",
    "Implicits: 2",
    "{enchant}Allocates Relentless Fallen",
    "{tags:attribute}{range:0}+(5-7) to all Attributes",
    "{tags:attribute}{range:0.84}+(50-100) to all Attributes",
    "{tags:physical,attack}-4 Physical Damage taken from Attack Hits",
  ].join("\n");

  const parsed = parsePobItem(raw, { slot: "Amulet" });
  assert.equal(parsed.rarity, "UNIQUE");
  assert.equal(parsed.name, "Astramentis");
  assert.equal(parsed.base_type, "Stellar Amulet");
  assert.equal(parsed.item_level, 80);
  assert.equal(parsed.level_req, 24);
  assert.deepEqual(parsed.anoint_notables, ["Relentless Fallen"]);
  assert.equal(parsed.enchants.length, 1);
  assert.equal(parsed.implicits.length, 1);
  assert.equal(parsed.implicits[0].text, "+5 to all Attributes");
  assert.equal(parsed.explicits.length, 2);
  assert.equal(parsed.explicits[0].text, "+92 to all Attributes");
});

test("parses Rare Boots with runes, fractured, crafted, desecrated, and corrupted flags", () => {
  const raw = [
    "Rarity: RARE",
    "Plague League",
    "Apostle Leggings",
    "Armour: 318",
    "Energy Shield: 88",
    "Item Level: 82",
    "Quality: 20",
    "Sockets: S S",
    "Rune: Serle's Triumph",
    "Rune: Perfect Robust Rune",
    "LevelReq: 70",
    "Implicits: 2",
    "{enchant}{rune}+1 Suffix Modifier allowed",
    "{enchant}{rune}+24 to Strength",
    "{tags:speed}{prefix}{fractured}35% increased Movement Speed",
    "{tags:defences}{suffix}{desecrated}{range:0.4}+(38-43)% of Armour also applies to Elemental Damage",
    "{suffix}{crafted}60% increased effect of Socketed Augment Items",
    "Corrupted",
  ].join("\n");

  const parsed = parsePobItem(raw, { slot: "Boots" });
  assert.equal(parsed.sockets, "S S");
  assert.deepEqual(parsed.runes, ["Serle's Triumph", "Perfect Robust Rune"]);
  assert.equal(parsed.rune_mods.length, 2);
  assert.deepEqual(parsed.explicits.map((m) => m.kind), ["fractured", "desecrated", "crafted"]);
  assert.equal(parsed.explicits[1].text, "+40% of Armour also applies to Elemental Damage");
  assert.equal(parsed.corrupted, true);
});
