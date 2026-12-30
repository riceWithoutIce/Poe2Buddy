import test from "node:test";
import assert from "node:assert/strict";
import { translateEntityName, translateModLine, translateGemTag } from "../src/i18n/game-i18n.mjs";

const mockGamePacks = {
  "zh-CN": {
    entities: {
      "The Fallen Formation": "溃灭之阵",
      "Chronal Sceptre": "时序权杖",
      "Transience": "无常",
      "Raise Shield": "举盾",
      "Stag Idol": "雄鹿雕像",
    },
  },
};

const mockTreePacks = {
  "zh-CN": {
    by_en_name: {
      "relentless fallen": "无情陨落",
      "necromantic talisman": "死灵护符",
      "zealot's oath": "狂热誓言",
    },
  },
  "zh-TW": {
    by_en_name: {
      "relentless fallen": "無情殞落",
      "necromantic talisman": "死靈護符",
      "zealot's oath": "狂熱誓言",
    },
  },
};

test("translateEntityName resolves zh-CN, falls back cleanly for zh-TW, and preserves English in en", () => {
  assert.equal(translateEntityName("Chronal Sceptre", "zh-CN", { gamePacks: mockGamePacks }), "时序权杖");
  assert.equal(translateEntityName("Chronal Sceptre", "zh-TW", { gamePacks: mockGamePacks }), "时序权杖");
  assert.equal(translateEntityName("Chronal Sceptre", "en", { gamePacks: mockGamePacks }), "Chronal Sceptre");
  assert.equal(translateEntityName("Unknown Rare Name", "zh-CN", { gamePacks: mockGamePacks }), "Unknown Rare Name");
});

test("translateModLine translates compositional PoE2 modifiers accurately in zh-CN & zh-TW and falls back safely", () => {
  const ctx = { gamePacks: mockGamePacks, treePacks: mockTreePacks };

  assert.equal(
    translateModLine("Allies in your Presence deal 98% increased Damage", "zh-CN", ctx),
    "存在范围内的友军造成的伤害提高 98%"
  );
  assert.equal(
    translateModLine("Allies in your Presence deal 1 to 40 added Attack Lightning Damage", "zh-TW", ctx),
    "存在範圍內的友軍攻擊附加 1 到 40 點閃電傷害"
  );
  assert.equal(
    translateModLine("Bonded: +20 to maximum Life", "zh-CN", ctx),
    "羁绊：+20 最大生命"
  );
  assert.equal(
    translateModLine("Grants Skill: Level 19 Transience", "zh-CN", ctx),
    "赋予技能：等级 19 无常"
  );
  assert.equal(
    translateModLine("Allocates Relentless Fallen", "zh-TW", ctx),
    "塗油配置：無情殞落"
  );
  assert.equal(
    translateModLine("Notable Passive Skills in Radius also grant Minions have 11% increased Critical Damage Bonus", "zh-CN", ctx),
    "范围内核心大点额外赋予：召唤物暴击伤害加成提高 11%"
  );
  assert.equal(
    translateModLine("Passives in Radius of Necromantic Talisman can be Allocated", "zh-CN", ctx),
    "死灵护符 范围内的天赋可直接分配"
  );
  assert.equal(
    translateModLine("Some Unseen Future League Mod +5%", "zh-CN", ctx),
    "Some Unseen Future League Mod +5%"
  );
  assert.equal(
    translateModLine("Allies in your Presence deal 98% increased Damage", "en", ctx),
    "Allies in your Presence deal 98% increased Damage"
  );
});

test("translateGemTag translates single and compound PoE2 gem tags cleanly", () => {
  assert.equal(translateGemTag("Companion", "zh-CN"), "伙伴");
  assert.equal(translateGemTag("Companion", "zh-TW"), "夥伴");
  assert.equal(translateGemTag("Mace, Shield", "zh-CN"), "锤, 盾牌");
  assert.equal(translateGemTag("Companion", "en"), "Companion");
  assert.equal(translateGemTag("UnknownTag", "zh-CN"), "UnknownTag");
});
