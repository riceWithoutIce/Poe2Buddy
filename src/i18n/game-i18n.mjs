/**
 * Table-driven PoE2 Game Entity & Modifier Line Translation Engine.
 * Supports `en`, `zh-CN`, and `zh-TW` with exact numeric/range preservation
 * and safe English fallback for any unrecognized mod line.
 */

export const MOD_TRANSLATION_RULES = [
  // Attributes & Resources
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to all Attributes$", c: "$1 全属性", t: "$1 全屬性" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Strength and Dexterity$", c: "$1 力量和敏捷", t: "$1 力量和敏捷" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Strength and Intelligence$", c: "$1 力量和智慧", t: "$1 力量和智慧" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Dexterity and Intelligence$", c: "$1 敏捷和智慧", t: "$1 敏捷和智慧" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Strength$", c: "$1 力量", t: "$1 力量" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Dexterity$", c: "$1 敏捷", t: "$1 敏捷" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Intelligence$", c: "$1 智慧", t: "$1 智慧" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to maximum Life$", c: "$1 最大生命", t: "$1 最大生命" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to maximum Mana$", c: "$1 最大魔力", t: "$1 最大魔力" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to maximum Energy Shield$", c: "$1 最大能量护盾", t: "$1 最大能量護盾" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to maximum Runic Ward$", c: "$1 最大符文结界", t: "$1 最大符文結界" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) to Spirit$", c: "$1 精魂", t: "$1 精魂" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased maximum Life$", c: "最大生命提高 $1%", t: "最大生命提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased maximum Mana$", c: "最大魔力提高 $1%", t: "最大魔力提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Spirit$", c: "精魂提高 $1%", t: "精魂提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?) Life Regeneration per second$", c: "每秒回复 $1 点生命", t: "每秒回復 $1 點生命" },
  { p: "^Regenerate (\\d+(?:\\.\\d+)?)% of maximum Life per second$", c: "每秒回复 $1% 最大生命", t: "每秒回復 $1% 最大生命" },

  // Resistances
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% to all Elemental Resistances$", c: "$1% 全元素抗性", t: "$1% 全元素抗性" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% to Fire Resistance$", c: "$1% 火焰抗性", t: "$1% 火焰抗性" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% to Cold Resistance$", c: "$1% 冰霜抗性", t: "$1% 冰霜抗性" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% to Lightning Resistance$", c: "$1% 闪电抗性", t: "$1% 閃電抗性" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% to Chaos Resistance$", c: "$1% 混沌抗性", t: "$1% 混沌抗性" },

  // Defences & Block & Armour-to-Elemental
  { p: "^(\\d+(?:\\.\\d+)?)% increased Armour and Evasion$", c: "护甲与闪避提高 $1%", t: "護甲與閃避提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Armour and Energy Shield$", c: "护甲与能量护盾提高 $1%", t: "護甲與能量護盾提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Evasion and Energy Shield$", c: "闪避与能量护盾提高 $1%", t: "閃避與能量護盾提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Armour$", c: "护甲提高 $1%", t: "護甲提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Evasion(?: Rating)?$", c: "闪避值提高 $1%", t: "閃避值提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Energy Shield$", c: "能量护盾提高 $1%", t: "能量護盾提高 $1%" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% of Armour also applies to Elemental Damage$", c: "$1% 护甲同时作用于元素伤害减免", t: "$1% 護甲同時作用於元素傷害減免" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Block chance$", c: "格挡几率提高 $1%", t: "格擋機率提高 $1%" },
  { p: "^Chance to Block Damage is Lucky$", c: "格挡伤害几率判定为幸运", t: "格擋傷害機率判定為幸運" },
  { p: "^You take (\\d+(?:\\.\\d+)?)% of damage from Blocked Hits$", c: "你承受格挡击中伤害的 $1%", t: "你承受格擋擊中傷害的 $1%" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?) Physical Damage taken from Attack Hits$", c: "受到攻击击中的物理伤害 $1", t: "受到攻擊擊中的物理傷害 $1" },
  { p: "^(\\d+(?:\\.\\d+)?)% chance for Damage of Enemies Hitting you to be Unlucky$", c: "击中你的敌人伤害有 $1% 几率判定为不幸", t: "擊中你的敵人傷害有 $1% 機率判定為不幸" },
  { p: "^Also grants (\\d+(?:\\.\\d+)?) Guard$", c: "同时获得 $1 点防卫值 (Guard)", t: "同時獲得 $1 點防衛值 (Guard)" },

  // Speed, Utility, Quality, Crafting, Charms & Flasks
  { p: "^(\\d+(?:\\.\\d+)?)% increased Movement Speed$", c: "移动速度提高 $1%", t: "移動速度提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Cooldown Recovery Rate$", c: "冷却回复速度提高 $1%", t: "冷卻回復速度提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased effect of Socketed Augment Items$", c: "已镶嵌增强物品效果提高 $1%", t: "已鑲嵌增強物品效果提高 $1%" },
  { p: "^\\+1 Suffix Modifier allowed$", c: "额外允许 +1 条后缀词缀", t: "額外允許 +1 條後綴詞綴" },
  { p: "^Has (\\d+) Charm Slots$", c: "拥有 $1 个护符插槽", t: "擁有 $1 個護符插槽" },
  { p: "^(\\d+(?:\\.\\d+)?)% of Flask Recovery applied Instantly$", c: "$1% 的药剂回复立即生效", t: "$1% 的藥劑回復立即生效" },
  { p: "^All Mage's Legacies have (\\d+(?:\\.\\d+)?)% increased effect per duplicate Mage's Legacy you have$", c: "你每拥有一个重复的法师传承，所有法师传承效果提高 $1%", t: "你每擁有一個重複的法師傳承，所有法師傳承效果提高 $1%" },
  { p: "^Legacy of Quicksilver$", c: "水银传承", t: "水銀傳承" },
  { p: "^Legacy of Gold$", c: "黄金传承", t: "黃金傳承" },
  { p: "^Legacy of Bismuth$", c: "铋金传承", t: "鉍金傳承" },
  { p: "^Reflects opposite Ring$", c: "镜像复制另一侧戒指的效果", t: "鏡像複製另一側戒指的效果" },
  { p: "^(\\d+(?:\\.\\d+)?)% to Maximum Quality$", c: "+$1% 最大品质上限", t: "+$1% 最大品質上限" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Rarity of Items found$", c: "物品稀有度提高 $1%", t: "物品稀有度提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Light Radius$", c: "照亮范围提高 $1%", t: "照亮範圍提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% less Damage$", c: "造成的伤害总降 $1%", t: "造成的傷害總降 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Elemental Damage with Attacks$", c: "攻击元素伤害提高 $1%", t: "攻擊元素傷害提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Attack Damage while Shapeshifted$", c: "变形期间攻击伤害提高 $1%", t: "變形期間攻擊傷害提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Critical Hit Chance while Shapeshifted$", c: "变形期间暴击几率提高 $1%", t: "變形期間暴擊機率提高 $1%" },

  // Flask & Charm triggers
  { p: "^Used when you become Frozen$", c: "当你被冰冻时自动触发", t: "當你被冰凍時自動觸發" },
  { p: "^Used when you become Poisoned$", c: "当你中毒时自动触发", t: "當你中毒時自動觸發" },
  { p: "^Used when you kill a Rare or Unique enemy$", c: "当你击杀稀有或暗金敌人时自动触发", t: "當你擊殺稀有或傳奇敵人時自動觸發" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased maximum Charges$", c: "最大充能上限提高 $1%", t: "最大充能上限提高 $1%" },
  { p: "^Possessed by Spirit Of The Boar for (\\d+) seconds on use$", c: "使用时获得野猪之灵附身，持续 $1 秒", t: "使用時獲得野豬之靈附身，持續 $1 秒" },
  { p: "^Recover Life equal to (\\d+(?:\\.\\d+)?)% of Mana Flask's Recovery Amount when used$", c: "使用时额外回复等同于魔力药剂回复量 $1% 的生命", t: "使用時額外回復等同於魔力藥劑回復量 $1% 的生命" },
  { p: "^Recover Mana equal to (\\d+(?:\\.\\d+)?)% of Life Flask's Recovery Amount when used$", c: "使用时额外回复等同于生命药剂回复量 $1% 的魔力", t: "使用時額外回復等同於生命藥劑回復量 $1% 的魔力" },
  { p: "^(\\d+(?:\\.\\d+)?)% more Recovery if used while on Low Life$", c: "濒血状态下使用时回复量总增 $1%", t: "瀕血狀態下使用時回復量總增 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% reduced Charges per use$", c: "每次使用的充能消耗降低 $1%", t: "每次使用的充能消耗降低 $1%" },
  { p: "^This Flask cannot be Used but applies its Effect constantly$", c: "该药剂无法主动使用，但其效果常驻生效", t: "該藥劑無法主動使用，但其效果常駐生效" },
  { p: "^(\\d+(?:\\.\\d+)?)% reduced Amount Recovered$", c: "回复总量降低 $1%", t: "回復總量降低 $1%" },

  // Minion, Companion, Allies in Presence, Banner & Aura
  { p: "^Allies in your Presence deal (\\d+) to (\\d+) added Attack Lightning Damage$", c: "存在范围内的友军攻击附加 $1 到 $2 点闪电伤害", t: "存在範圍內的友軍攻擊附加 $1 到 $2 點閃電傷害" },
  { p: "^Allies in your Presence deal (\\d+) to (\\d+) added Attack Physical Damage$", c: "存在范围内的友军攻击附加 $1 到 $2 点物理伤害", t: "存在範圍內的友軍攻擊附加 $1 到 $2 點物理傷害" },
  { p: "^Allies in your Presence deal (\\d+) to (\\d+) added Attack Fire Damage$", c: "存在范围内的友军攻击附加 $1 到 $2 点火焰伤害", t: "存在範圍內的友軍攻擊附加 $1 到 $2 點火焰傷害" },
  { p: "^Allies in your Presence deal (\\d+) to (\\d+) added Attack Cold Damage$", c: "存在范围内的友军攻击附加 $1 到 $2 点冰霜伤害", t: "存在範圍內的友軍攻擊附加 $1 到 $2 點冰霜傷害" },
  { p: "^Allies in your Presence deal (\\d+(?:\\.\\d+)?)% increased Damage$", c: "存在范围内的友军造成的伤害提高 $1%", t: "存在範圍內的友軍造成的傷害提高 $1%" },
  { p: "^Allies in your Presence have (\\d+(?:\\.\\d+)?)% increased Critical Hit Chance$", c: "存在范围内的友军暴击几率提高 $1%", t: "存在範圍內的友軍暴擊機率提高 $1%" },
  { p: "^Allies in your Presence have (\\d+(?:\\.\\d+)?)% increased Critical Damage Bonus$", c: "存在范围内的友军暴击伤害加成提高 $1%", t: "存在範圍內的友軍暴擊傷害加成提高 $1%" },
  { p: "^Allies in your Presence gain (\\d+(?:\\.\\d+)?)% of the total Armour on your equipped Armour Items$", c: "存在范围内的友军获得你已装备护甲部位总护甲值的 $1%", t: "存在範圍內的友軍獲得你已裝備護甲部位總護甲值的 $1%" },
  { p: "^Allies in your Presence gain (\\d+(?:\\.\\d+)?)% of the total Evasion on your equipped Armour Items$", c: "存在范围内的友军获得你已装备护甲部位总闪避值的 $1%", t: "存在範圍內的友軍獲得你已裝備護甲部位總閃避值的 $1%" },
  { p: "^Minions deal ([+-]?\\d+(?:\\.\\d+)?)% increased Damage$", c: "召唤物造成的伤害提高 $1%", t: "召喚物造成的傷害提高 $1%" },
  { p: "^Minions have ([+-]?\\d+(?:\\.\\d+)?)% increased Critical Hit Chance$", c: "召唤物暴击几率提高 $1%", t: "召喚物暴擊機率提高 $1%" },
  { p: "^Minions have ([+-]?\\d+(?:\\.\\d+)?)% increased Critical Damage Bonus$", c: "召唤物暴击伤害加成提高 $1%", t: "召喚物暴擊傷害加成提高 $1%" },
  { p: "^Minions have ([+-]?\\d+(?:\\.\\d+)?)% increased Attack and Cast Speed$", c: "召唤物攻击和施法速度提高 $1%", t: "召喚物攻擊和施法速度提高 $1%" },
  { p: "^Minions have ([+-]?\\d+(?:\\.\\d+)?)% increased Movement Speed$", c: "召唤物移动速度提高 $1%", t: "召喚物移動速度提高 $1%" },
  { p: "^Companions deal ([+-]?\\d+(?:\\.\\d+)?)% increased Damage$", c: "同伴造成的伤害提高 $1%", t: "夥伴造成的傷害提高 $1%" },
  { p: "^Companions have ([+-]?\\d+(?:\\.\\d+)?)% increased Movement Speed$", c: "同伴移动速度提高 $1%", t: "夥伴移動速度提高 $1%" },
  { p: "^Companions gain (\\d+(?:\\.\\d+)?)% Damage as Extra Cold Damage$", c: "同伴获得等同于伤害 $1% 的额外冰霜伤害", t: "夥伴獲得等同於傷害 $1% 的額外冰霜傷害" },
  { p: "^Companions gain (\\d+(?:\\.\\d+)?)% Damage as Extra Chaos Damage$", c: "同伴获得等同于伤害 $1% 的额外混沌伤害", t: "夥伴獲得等同於傷害 $1% 的額外混沌傷害" },
  { p: "^Companions gain (\\d+(?:\\.\\d+)?)% Damage as Extra Fire Damage$", c: "同伴获得等同于伤害 $1% 的额外火焰伤害", t: "夥伴獲得等同於傷害 $1% 的額外火焰傷害" },
  { p: "^Companions gain (\\d+(?:\\.\\d+)?)% Damage as Extra Lightning Damage$", c: "同伴获得等同于伤害 $1% 的额外闪电伤害", t: "夥伴獲得等同於傷害 $1% 的額外閃電傷害" },
  { p: "^([+-]?\\d+(?:\\.\\d+)?)% increased Presence Area of Effect$", c: "存在范围（Presence）面积提高 $1%", t: "存在範圍（Presence）面積提高 $1%" },
  { p: "^Aura Skills have (\\d+(?:\\.\\d+)?)% increased Magnitudes?$", c: "光环技能效果增幅提高 $1%", t: "光環技能效果增幅提高 $1%" },
  { p: "^Banner Skills have (\\d+(?:\\.\\d+)?)% increased Aura Magnitudes?$", c: "战旗技能光环效果提高 $1%", t: "戰旗技能光環效果提高 $1%" },
  { p: "^Banners also grant (\\d+(?:\\.\\d+)?)% of Life Regenerated per second to affected targets$", c: "战旗同时使受影响目标每秒回复 $1% 生命", t: "戰旗同時使受影響目標每秒回復 $1% 生命" },
  { p: "^On Killing a Rare monster, a random Linked Minion gains its Modifiers for (\\d+) seconds$", c: "击杀稀有怪物时，一名随机链接的召唤物获得其词缀，持续 $1 秒", t: "擊殺稀有怪物時，一名隨機連結的召喚物獲得其詞綴，持續 $1 秒" },

  // Jewel Radius modifiers
  { p: "^Upgrades Radius to Small$", c: "珠宝作用范围升级为：小范围", t: "珠寶作用範圍升級為：小範圍" },
  { p: "^Upgrades Radius to Medium$", c: "珠宝作用范围升级为：中范围", t: "珠寶作用範圍升級為：中範圍" },
  { p: "^Upgrades Radius to Large$", c: "珠宝作用范围升级为：大范围", t: "珠寶作用範圍升級為：大範圍" },
  { p: "^Upgrades Radius to Very Large$", c: "珠宝作用范围升级为：超大范围", t: "珠寶作用範圍升級為：超大範圍" },
  { p: "^(\\d+(?:\\.\\d+)?)% reduced Effect of Small Passive Skills in Radius$", c: "范围内小型天赋的效果降低 $1%", t: "範圍內小型天賦的效果降低 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Effect of Small Passive Skills in Radius$", c: "范围内小型天赋的效果提高 $1%", t: "範圍內小型天賦的效果提高 $1%" },
  { p: "^(\\d+(?:\\.\\d+)?)% increased Effect of Notable Passive Skills in Radius$", c: "范围内核心大点的效果提高 $1%", t: "範圍內核心大點的效果提高 $1%" },
  { p: "^without being connected to your tree$", c: "无需与已有天赋路径相连", t: "無需與已有天賦路徑相連" },
];

const COMPILED_RULES = MOD_TRANSLATION_RULES.map((r) => ({
  ...r,
  re: new RegExp(r.p, "i"),
}));

/**
 * Resolves a localized game entity name (Unique, Base, Rune, Skill, Support, Keystone, Notable).
 */
export function translateEntityName(name, lang, { gamePacks = null, treePacks = null } = {}) {
  const clean = String(name ?? "").trim();
  if (!clean || lang === "en") return clean;
  const order = lang === "zh-TW" ? ["zh-TW", "zh-CN"] : ["zh-CN"];
  for (const code of order) {
    const hit = gamePacks?.[code]?.entities?.[clean];
    if (hit) return hit;
    // Also check tree pack nodes by English name match if indexed
    const nodeHit = treePacks?.[code]?.by_en_name?.[clean.toLowerCase()];
    if (nodeHit) return nodeHit;
  }
  return clean;
}

/**
 * Translates a PoE2 modifier line into `zh-CN` or `zh-TW`, preserving exact numeric values
 * and safely falling back to original English when a line has no verified template.
 */
export function translateModLine(line, lang, { gamePacks = null, treePacks = null } = {}) {
  const raw = String(line ?? "").trim();
  if (!raw || lang === "en") return raw;
  const isTw = lang === "zh-TW";

  // 1) Compositional wrappers
  const bondedMatch = raw.match(/^Bonded:\s*(.+)$/i);
  if (bondedMatch) {
    const inner = translateModLine(bondedMatch[1], lang, { gamePacks, treePacks });
    return `${isTw ? "羈絆：" : "羁绊："}${inner}`;
  }

  const grantsLvMatch = raw.match(/^Grants Skill:\s*Level\s+(\d+)\s+(.+)$/i);
  if (grantsLvMatch) {
    const skillLoc = translateEntityName(grantsLvMatch[2].trim(), lang, { gamePacks, treePacks });
    return isTw
      ? `賦予技能：等級 ${grantsLvMatch[1]} ${skillLoc}`
      : `赋予技能：等级 ${grantsLvMatch[1]} ${skillLoc}`;
  }
  const grantsPlainMatch = raw.match(/^Grants Skill:\s*(.+)$/i);
  if (grantsPlainMatch) {
    const skillLoc = translateEntityName(grantsPlainMatch[1].trim(), lang, { gamePacks, treePacks });
    return isTw ? `賦予技能：${skillLoc}` : `赋予技能：${skillLoc}`;
  }

  const allocMatch = raw.match(/^Allocates\s+(.+)$/i);
  if (allocMatch) {
    const notLoc = translateEntityName(allocMatch[1].trim(), lang, { gamePacks, treePacks });
    return isTw ? `塗油配置：${notLoc}` : `涂油配置：${notLoc}`;
  }

  const notableRadMatch = raw.match(/^Notable Passive Skills in Radius also grant\s+(.+)$/i);
  if (notableRadMatch) {
    const inner = translateModLine(notableRadMatch[1], lang, { gamePacks, treePacks });
    return isTw
      ? `範圍內核心大點額外賦予：${inner}`
      : `范围内核心大点额外赋予：${inner}`;
  }

  const smallRadMatch = raw.match(/^Small Passive Skills in Radius also grant\s+(.+)$/i);
  if (smallRadMatch) {
    const inner = translateModLine(smallRadMatch[1], lang, { gamePacks, treePacks });
    return isTw
      ? `範圍內小型天賦額外賦予：${inner}`
      : `范围内小型天赋额外赋予：${inner}`;
  }

  const fromNothingMatch = raw.match(/^Passives in Radius of (.+?) can be Allocated(?:\s+without being connected to your tree)?$/i);
  if (fromNothingMatch) {
    const ksLoc = translateEntityName(fromNothingMatch[1].trim(), lang, { gamePacks, treePacks });
    const suffix = /without being connected/i.test(raw)
      ? (isTw ? "（無需相連）" : "（无需相连）")
      : "";
    return isTw
      ? `${ksLoc} 範圍內的天賦可直接配置${suffix}`
      : `${ksLoc} 范围内的天赋可直接分配${suffix}`;
  }

  // 2) Direct template matching
  for (const rule of COMPILED_RULES) {
    const m = raw.match(rule.re);
    if (m) {
      const tpl = isTw ? rule.t : rule.c;
      return raw.replace(rule.re, tpl);
    }
  }

  // 3) Single-line Keystone / Entity name (e.g. "Zealot's Oath" on Flesh Crucible)
  const entityLoc = translateEntityName(raw, lang, { gamePacks, treePacks });
  if (entityLoc && entityLoc !== raw) return entityLoc;

  // 4) Safe fallback: preserve exact English mod text (never fabricate translation)
  return raw;
}

export const GEM_TAG_TRANSLATIONS = {
  Attack: { c: "攻击", t: "攻擊" },
  Spell: { c: "法术", t: "法術" },
  Minion: { c: "召唤生物", t: "召喚物" },
  Companion: { c: "伙伴", t: "夥伴" },
  Aura: { c: "光环", t: "光環" },
  Buff: { c: "增益", t: "增益" },
  Banner: { c: "战旗", t: "鬥旗" },
  Warcry: { c: "战吼", t: "戰吼" },
  Guard: { c: "防卫", t: "防禦" },
  Curse: { c: "诅咒", t: "詛咒" },
  Mark: { c: "印记", t: "印記" },
  Trigger: { c: "触发", t: "觸發" },
  Meta: { c: "元技能", t: "元技能" },
  Duration: { c: "持续时间", t: "持續時間" },
  Persistent: { c: "常驻", t: "持續" },
  Area: { c: "范围效果", t: "範圍效果" },
  AoE: { c: "范围效果", t: "範圍效果" },
  Physical: { c: "物理", t: "物理" },
  Fire: { c: "火焰", t: "火焰" },
  Cold: { c: "冰霜", t: "冰冷" },
  Lightning: { c: "闪电", t: "閃電" },
  Chaos: { c: "混沌", t: "混沌" },
  Elemental: { c: "元素", t: "元素" },
  Melee: { c: "近战", t: "近戰" },
  Strike: { c: "打击", t: "打擊" },
  Slam: { c: "猛击", t: "猛擊" },
  Projectile: { c: "投射物", t: "投射物" },
  Nova: { c: "新星", t: "新星" },
  Channelling: { c: "持续吟唱", t: "引導" },
  Travel: { c: "位移", t: "移動" },
  Movement: { c: "移动", t: "移動" },
  Hazard: { c: "地形危害", t: "危害" },
  Payoff: { c: "终结", t: "終結" },
  Combo: { c: "连击", t: "連擊" },
  Totem: { c: "图腾", t: "圖騰" },
  Trap: { c: "陷阱", t: "陷阱" },
  Mine: { c: "地雷", t: "地雷" },
  Brand: { c: "烙印", t: "烙印" },
  Shapeshift: { c: "变形", t: "變形" },
  Bear: { c: "巨熊", t: "巨熊" },
  Wolf: { c: "狼形态", t: "狼形態" },
  Wyvern: { c: "飞龙", t: "飛龍" },
  Active: { c: "主动", t: "主動" },
  Support: { c: "辅助", t: "輔助" },
  Spirit: { c: "精魂", t: "精魂" },
  Skill: { c: "技能", t: "技能" },
  Herald: { c: "捷", t: "捷" },
  Stance: { c: "姿态", t: "姿態" },
  Glory: { c: "荣耀", t: "榮耀" },
  Valour: { c: "胆魄", t: "勇氣" },
  Shield: { c: "盾牌", t: "盾牌" },
  Quarterstaff: { c: "长杖", t: "細杖" },
  Mace: { c: "锤", t: "錘" },
  "One Hand Mace": { c: "单手锤", t: "單手錘" },
  "Two Hand Mace": { c: "双手锤", t: "雙手錘" },
  Sword: { c: "剑", t: "劍" },
  Axe: { c: "斧", t: "斧" },
  Bow: { c: "弓", t: "弓" },
  Crossbow: { c: "弩", t: "弩" },
  Spear: { c: "长矛", t: "長矛" },
  Sceptre: { c: "权杖", t: "權杖" },
  Wand: { c: "法杖", t: "法杖" },
  Staff: { c: "长杖", t: "長杖" },
  Flail: { c: "连枷", t: "連枷" },
  Dagger: { c: "匕首", t: "匕首" },
  Claw: { c: "爪", t: "爪" },
  Focus: { c: "法器", t: "法器" },
  Unarmed: { c: "空手", t: "空手" },
  Occult: { c: "秘术", t: "秘術" },
  Primal: { c: "原始", t: "原始" },
  Martial: { c: "武技", t: "武技" },
};

export function translateGemTag(tag, lang) {
  const raw = String(tag ?? "").trim();
  if (!raw || lang === "en") return raw;
  const isTw = lang === "zh-TW";
  const direct = GEM_TAG_TRANSLATIONS[raw];
  if (direct) return isTw ? direct.t : direct.c;
  // Support comma- or slash-separated compound weapon requirements (e.g. "Mace, Shield")
  if (/[,/]/.test(raw)) {
    return raw
      .split(/(\s*[,/]\s*)/)
      .map((part) => {
        if (/^\s*[,/]\s*$/.test(part)) return part;
        const hit = GEM_TAG_TRANSLATIONS[part.trim()];
        return hit ? (isTw ? hit.t : hit.c) : part;
      })
      .join("");
  }
  return raw;
}
