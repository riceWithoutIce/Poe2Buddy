/**
 * Converts official GGG PoE2 Trade2 JSON item entries into canonical PoB2 item text
 * and extracts structured, evidence-tagged market listing metadata.
 */

const FRAME_TYPE_TO_RARITY = {
  0: "NORMAL",
  1: "MAGIC",
  2: "RARE",
  3: "UNIQUE",
  9: "RELIC",
  10: "RELIC",
};

const PROPERTY_MAP = new Map([
  ["armour", "Armour"],
  ["evasion rating", "Evasion"],
  ["evasion", "Evasion"],
  ["energy shield", "Energy Shield"],
  ["runic ward", "Runic Ward"],
  ["ward", "Ward"],
  ["spirit", "Spirit"],
  ["block chance", "Block Chance"],
  ["physical damage", "Physical Damage"],
  ["elemental damage", "Elemental Damage"],
  ["fire damage", "Fire Damage"],
  ["cold damage", "Cold Damage"],
  ["lightning damage", "Lightning Damage"],
  ["chaos damage", "Chaos Damage"],
  ["critical hit chance", "Critical Hit Chance"],
  ["attacks per second", "Attacks per Second"],
  ["quality", "Quality"],
  ["charm slots", "Charm Slots"],
  ["radius", "Radius"],
  ["limited to", "Limited to"],
]);

/**
 * Removes PoE2 GGG inline markup like `[Resistance|Resistances]` or `[Armour]`.
 */
export function cleanGggMarkup(value) {
  return String(value ?? "")
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\r?\n/g, " ")
    .trim();
}

function normalizeModEntry(entry) {
  if (!entry) return null;
  if (typeof entry === "string") {
    const text = cleanGggMarkup(entry);
    return text ? { text, flags: [] } : null;
  }
  if (typeof entry === "object") {
    const text = cleanGggMarkup(entry.description ?? entry.text ?? "");
    if (!text) return null;
    const flags = [];
    if (entry.flags && typeof entry.flags === "object") {
      for (const [k, v] of Object.entries(entry.flags)) {
        if (v) flags.push(k);
      }
    }
    return { text, flags };
  }
  return null;
}

function formatModWithTags(entry, extraTags = []) {
  const norm = normalizeModEntry(entry);
  if (!norm) return null;
  const tagSet = new Set([...extraTags, ...norm.flags]);
  const prefix = [...tagSet].map((t) => `{${t}}`).join("");
  return `${prefix}${norm.text}`;
}

function extractPropertyValue(prop) {
  const values = Array.isArray(prop?.values) ? prop.values : [];
  if (!values.length) return null;
  // Elemental Damage can have multiple [range, type] tuples; join cleanly.
  const parts = values
    .map((tuple) => (Array.isArray(tuple) ? cleanGggMarkup(tuple[0]) : cleanGggMarkup(tuple)))
    .filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function normalizeRarity(item) {
  if (item?.rarity && typeof item.rarity === "string") {
    return item.rarity.trim().toUpperCase();
  }
  if (Number.isInteger(item?.frameType) && FRAME_TYPE_TO_RARITY[item.frameType]) {
    return FRAME_TYPE_TO_RARITY[item.frameType];
  }
  return "RARE";
}

/**
 * Converts a GGG `api/trade2/fetch` result entry (or its `.item` object)
 * into canonical PoB2 item text compatible with `parsePobItem` and PoB2 `compare_item`.
 */
export function tradeItemToPobText(entryOrItem) {
  const item = entryOrItem?.item ?? entryOrItem;
  if (!item || typeof item !== "object") {
    throw new TypeError("tradeItemToPobText requires a Trade2 item object");
  }

  const lines = [];
  const rarity = normalizeRarity(item);
  lines.push(`Rarity: ${rarity}`);

  const name = cleanGggMarkup(item.name ?? "");
  const typeLine = cleanGggMarkup(item.typeLine ?? item.baseType ?? "");
  if (name) lines.push(name);
  if (typeLine) lines.push(typeLine);

  const grantedSkills = [];
  for (const prop of item.properties ?? []) {
    const rawName = cleanGggMarkup(prop?.name ?? "");
    const lower = rawName.toLowerCase();
    if (lower.startsWith("grants skill:")) {
      grantedSkills.push(rawName);
      continue;
    }
    const mapped = PROPERTY_MAP.get(lower);
    if (!mapped) continue;
    let val = extractPropertyValue(prop);
    if (!val) continue;
    if (mapped === "Quality") {
      val = val.replace(/^\+/, "").replace(/%$/, "").trim();
    }
    lines.push(`${mapped}: ${val}`);
  }

  for (const gs of item.grantedSkills ?? []) {
    const gText = typeof gs === "string"
      ? cleanGggMarkup(gs)
      : cleanGggMarkup(gs?.values?.[0]?.[0] ?? gs?.name ?? "");
    if (gText) {
      grantedSkills.push(/^Grants Skill:/i.test(gText) ? gText : `Grants Skill: ${gText}`);
    }
  }

  if (Number.isFinite(Number(item.ilvl)) && Number(item.ilvl) > 0) {
    lines.push(`Item Level: ${Number(item.ilvl)}`);
  }

  const reqParts = [];
  for (const req of item.requirements ?? []) {
    const rName = cleanGggMarkup(req?.name ?? "").toLowerCase();
    const rVal = extractPropertyValue(req);
    const num = rVal ? Number(rVal.match(/\d+/)?.[0] ?? NaN) : NaN;
    if (!Number.isFinite(num)) continue;
    if (rName === "level") {
      lines.push(`LevelReq: ${num}`);
      reqParts.push(`Level ${num}`);
    } else if (rName === "str" || rName === "strength") {
      lines.push(`StrReq: ${num}`);
      reqParts.push(`${num} Str`);
    } else if (rName === "dex" || rName === "dexterity") {
      lines.push(`DexReq: ${num}`);
      reqParts.push(`${num} Dex`);
    } else if (rName === "int" || rName === "intelligence") {
      lines.push(`IntReq: ${num}`);
      reqParts.push(`${num} Int`);
    }
  }
  if (reqParts.length > 0 && !lines.some((l) => l.startsWith("LevelReq:"))) {
    lines.push(`Requires: ${reqParts.join(", ")}`);
  }

  const socketCount = Array.isArray(item.sockets) ? item.sockets.length : 0;
  if (socketCount > 0) {
    lines.push(`Sockets: ${Array(socketCount).fill("S").join(" ")}`);
  }
  for (const sockItem of item.socketedItems ?? []) {
    const rName = cleanGggMarkup(sockItem?.baseType || sockItem?.typeLine || sockItem?.name || "");
    if (rName) lines.push(`Rune: ${rName}`);
  }
  for (const gs of grantedSkills) {
    lines.push(gs);
  }

  const enchants = (item.enchantMods ?? []).map((m) => formatModWithTags(m, ["enchant"])).filter(Boolean);
  const runes = (item.runeMods ?? []).map((m) => formatModWithTags(m, ["rune"])).filter(Boolean);
  const implicits = (item.implicitMods ?? []).map((m) => formatModWithTags(m)).filter(Boolean);

  const fractured = (item.fracturedMods ?? []).map((m) => formatModWithTags(m, ["fractured"])).filter(Boolean);
  const desecrated = (item.desecratedMods ?? []).map((m) => formatModWithTags(m, ["desecrated"])).filter(Boolean);
  const crafted = (item.craftedMods ?? []).map((m) => formatModWithTags(m, ["crafted"])).filter(Boolean);
  const explicits = (item.explicitMods ?? []).map((m) => formatModWithTags(m)).filter(Boolean);

  lines.push(`Implicits: ${enchants.length + runes.length + implicits.length}`);
  lines.push(...enchants, ...runes, ...implicits);
  lines.push(...fractured, ...desecrated, ...crafted, ...explicits);

  if (item.mirrored) lines.push("Mirrored");
  if (item.doubleCorrupted) lines.push("Twice Corrupted");
  else if (item.corrupted) lines.push("Corrupted");

  return lines.join("\n") + "\n";
}

export function buildTradeSearchUrl(league, queryId) {
  if (!league || !queryId) return null;
  return `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`;
}

/**
 * Converts a price amount in any Trade2 currency short-id to Divine Orbs using official
 * Currency Exchange rates. Returns null when the rate is unknown (never zeroed).
 */
export function convertToDivine(amount, currencyId, currencyRates = null) {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return null;
  const cur = String(currencyId ?? "").trim().toLowerCase();
  if (!cur) return null;
  if (cur === "divine") return Math.round(num * 1000) / 1000;
  const rate = currencyRates?.rates_to_divine?.[cur];
  if (typeof rate === "number" && Number.isFinite(rate) && rate > 0) {
    return Math.round(num * rate * 1000) / 1000;
  }
  return null;
}

/**
 * Extracts structured, privacy-safe market listing metadata from a GGG Trade2 fetch entry.
 * Omits seller account names/whispers by default to preserve public-repo privacy hygiene.
 */
export function extractListingMeta(tradeEntry, {
  league = null,
  queryId = null,
  sampledAt = new Date().toISOString(),
  currencyRates = null,
} = {}) {
  const listing = tradeEntry?.listing ?? {};
  const item = tradeEntry?.item ?? {};
  const price = listing.price ?? null;
  const amount = price && Number.isFinite(Number(price.amount)) ? Number(price.amount) : null;
  const currency = price?.currency ? String(price.currency).trim().toLowerCase() : null;
  const divineEq = amount != null && currency ? convertToDivine(amount, currency, currencyRates) : null;

  return {
    listing_id: tradeEntry?.id ?? null,
    listing_kind: "listing",
    source: "pathofexile.com/api/trade2",
    league,
    query_id: queryId,
    trade_url: buildTradeSearchUrl(league, queryId),
    price_amount: amount,
    price_currency: currency,
    price_type: price?.type ?? null,
    divine_equivalent: divineEq,
    gold_fee: Number.isFinite(Number(listing.fee)) ? Number(listing.fee) : null,
    indexed_at: listing.indexed ?? null,
    method: listing.method ?? null,
    sampled_at: sampledAt,
    item_name: cleanGggMarkup(item.name || item.typeLine || item.baseType || ""),
    base_type: cleanGggMarkup(item.baseType || item.typeLine || ""),
    rarity: normalizeRarity(item),
    icon_url: item.icon ?? null,
  };
}
