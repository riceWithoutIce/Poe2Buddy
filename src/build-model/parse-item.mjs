/**
 * Parses PoB2 item raw text into structured tooltip sections with resolved `{range:x}` rolls.
 * Keeps unknown fields explicit and preserves tag kinds (rune, enchant, fractured, crafted, desecrated).
 */

export function resolveRangeTokens(line) {
  const rangeMatch = line.match(/\{range:([^}]+)\}/);
  const factors = rangeMatch
    ? rangeMatch[1].split(",").map((part) => Number(part.trim())).filter((n) => Number.isFinite(n))
    : [];
  const defaultFactor = factors.length ? factors[0] : 0.5;
  let rangeIndex = 0;

  let text = line.replace(/\{[^}]+\}/g, "").trim();
  text = text.replace(/\((-?\d+(?:\.\d+)?)-(-?\d+(?:\.\d+)?)\)/g, (_, loStr, hiStr) => {
    const lo = Number(loStr);
    const hi = Number(hiStr);
    const factor = factors[rangeIndex] ?? defaultFactor;
    rangeIndex += 1;
    const raw = lo + (hi - lo) * factor;
    const hasDecimal = loStr.includes(".") || hiStr.includes(".");
    return hasDecimal ? String(Math.round(raw * 10) / 10) : String(Math.round(raw));
  });
  return text;
}

const PROPERTY_PREFIXES = [
  "Armour:",
  "Evasion Rating:",
  "Evasion:",
  "Energy Shield:",
  "Runic Ward:",
  "Ward:",
  "Spirit:",
  "Block Chance:",
  "Physical Damage:",
  "Elemental Damage:",
  "Fire Damage:",
  "Cold Damage:",
  "Lightning Damage:",
  "Chaos Damage:",
  "Critical Hit Chance:",
  "Attacks per Second:",
  "Quality:",
  "Catalyst:",
  "CatalystQuality:",
  "Charm Slots:",
  "Limited to:",
  "Radius:",
];

const IGNORED_META_PREFIXES = [
  "Rarity:",
  "Unique ID:",
  "Crafted:",
  "Prefix:",
  "Suffix:",
  "Variant:",
  "Selected Variant:",
  "League:",
  "Source:",
  "ArmourBasePercentile:",
  "EvasionBasePercentile:",
  "EnergyShieldBasePercentile:",
  "WardBasePercentile:",
  "QualityType:",
];

function classifyModKind(rawLine, text) {
  if (/^Grants Skill:/i.test(text)) return "granted_skill";
  if (/\{rune\}/i.test(rawLine)) return "rune";
  if (/\{enchant\}/i.test(rawLine)) return "enchant";
  if (/\{fractured\}/i.test(rawLine)) return "fractured";
  if (/\{desecrated\}/i.test(rawLine)) return "desecrated";
  if (/\{crafted\}/i.test(rawLine)) return "crafted";
  return "explicit";
}

export function parsePobItem(rawText, meta = {}) {
  const lines = String(rawText ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let rarity = String(meta.rarity ?? "NORMAL").toUpperCase();
  const headerLines = [];
  const properties = [];
  const runes = [];
  const grantedSkills = [];
  let sockets = null;
  let itemLevel = null;
  let levelReq = null;
  let strReq = null;
  let dexReq = null;
  let intReq = null;
  let implicitsCount = 0;
  let corrupted = false;
  let corruptedLabel = null;
  let mirrored = false;

  let idx = 0;
  if (lines[0] && /^Rarity:/i.test(lines[0])) {
    rarity = lines[0].replace(/^Rarity:\s*/i, "").trim().toUpperCase();
    idx = 1;
  }

  // Read display name and base type before first key:value metadata line.
  while (idx < lines.length && headerLines.length < 2) {
    const line = lines[idx];
    if (
      line.includes(":") ||
      line.startsWith("{") ||
      /^(Corrupted|Twice Corrupted|Mirrored)$/i.test(line)
    ) {
      break;
    }
    headerLines.push(line);
    idx += 1;
  }

  let name = meta.display_name || headerLines[0] || meta.base_type || "Unknown Item";
  let baseType = meta.base_type || (headerLines.length > 1 ? headerLines[1] : headerLines[0] || "");
  if (rarity === "MAGIC" || rarity === "NORMAL") {
    name = headerLines[0] || meta.display_name || baseType;
    baseType = meta.base_type || (headerLines[1] || "");
  } else if (headerLines.length >= 2) {
    name = headerLines[0];
    baseType = headerLines[1];
  }

  let modStartIndex = lines.length;
  for (let i = idx; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^Implicits:\s*\d+/i.test(line)) {
      implicitsCount = Number(line.match(/\d+/)?.[0] ?? 0);
      modStartIndex = i + 1;
      break;
    }
    if (/^Item Level:\s*/i.test(line)) {
      itemLevel = Number(line.replace(/^Item Level:\s*/i, "").trim()) || null;
      continue;
    }
    if (/^LevelReq:\s*/i.test(line)) {
      levelReq = Number(line.replace(/^LevelReq:\s*/i, "").trim()) || null;
      continue;
    }
    if (/^StrReq:\s*/i.test(line)) {
      strReq = Number(line.replace(/^StrReq:\s*/i, "").trim()) || null;
      continue;
    }
    if (/^DexReq:\s*/i.test(line)) {
      dexReq = Number(line.replace(/^DexReq:\s*/i, "").trim()) || null;
      continue;
    }
    if (/^IntReq:\s*/i.test(line)) {
      intReq = Number(line.replace(/^IntReq:\s*/i, "").trim()) || null;
      continue;
    }
    if (/^Requires:\s*/i.test(line)) {
      const reqStr = line.replace(/^Requires:\s*/i, "");
      const lvM = reqStr.match(/Level\s+(\d+)/i);
      const sM = reqStr.match(/(\d+)\s*Str/i);
      const dM = reqStr.match(/(\d+)\s*Dex/i);
      const iM = reqStr.match(/(\d+)\s*Int/i);
      if (lvM) levelReq = Number(lvM[1]);
      if (sM) strReq = Number(sM[1]);
      if (dM) dexReq = Number(dM[1]);
      if (iM) intReq = Number(iM[1]);
      continue;
    }
    if (/^Sockets:\s*/i.test(line)) {
      sockets = line.replace(/^Sockets:\s*/i, "").trim();
      continue;
    }
    if (/^Rune:\s*/i.test(line)) {
      runes.push(line.replace(/^Rune:\s*/i, "").trim());
      continue;
    }
    if (/^Grants Skill:/i.test(line)) {
      grantedSkills.push(resolveRangeTokens(line));
      continue;
    }
    const propPrefix = PROPERTY_PREFIXES.find((p) => line.startsWith(p));
    if (propPrefix) {
      const rawLabel = propPrefix.slice(0, -1);
      const normLabel = rawLabel === "Evasion Rating" ? "Evasion" : rawLabel;
      properties.push({
        label: normLabel,
        value: line.slice(propPrefix.length).trim(),
      });
      continue;
    }
    if (IGNORED_META_PREFIXES.some((p) => line.startsWith(p))) {
      continue;
    }
    // If there is no `Implicits:` line at all, treat remaining lines as mods.
    if (!line.includes(":")) {
      modStartIndex = i;
      break;
    }
  }

  const enchants = [];
  const runeMods = [];
  const implicits = [];
  const explicits = [];
  const anointNotables = [];

  let implicitConsumed = 0;
  for (let i = modStartIndex; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (/^Twice Corrupted$/i.test(rawLine)) {
      corrupted = true;
      corruptedLabel = "Twice Corrupted";
      continue;
    }
    if (/^Corrupted$/i.test(rawLine)) {
      corrupted = true;
      corruptedLabel = corruptedLabel || "Corrupted";
      continue;
    }
    if (/^Mirrored$/i.test(rawLine)) {
      mirrored = true;
      continue;
    }
    if (IGNORED_META_PREFIXES.some((p) => rawLine.startsWith(p))) continue;

    const text = resolveRangeTokens(rawLine);
    if (!text) continue;

    const kind = classifyModKind(rawLine, text);
    const inImplicitBlock = implicitConsumed < implicitsCount;
    if (inImplicitBlock) implicitConsumed += 1;

    const allocMatch = text.match(/^Allocates\s+(.+)$/i);
    if (allocMatch) {
      anointNotables.push(allocMatch[1].trim());
    }

    if (kind === "granted_skill") {
      grantedSkills.push(text);
    } else if (kind === "rune") {
      runeMods.push({ text, kind });
    } else if (kind === "enchant") {
      enchants.push({ text, kind, anoint: allocMatch ? allocMatch[1].trim() : null });
    } else if (inImplicitBlock) {
      implicits.push({ text, kind: "implicit" });
    } else {
      explicits.push({ text, kind });
    }
  }

  // Deduplicate granted_skills by normalized skill name, keeping the highest explicit Level N
  const dedupedGranted = [];
  const grantedByKey = new Map();
  for (const gs of grantedSkills) {
    const lvM = String(gs).match(/^Grants Skill:\s*(?:Level\s+(\d+)\s+)?(.+)$/i);
    const lv = lvM?.[1] ? Number(lvM[1]) : 0;
    const key = String(lvM?.[2] ?? gs).trim().toLowerCase();
    const prevIdx = grantedByKey.get(key);
    if (prevIdx == null) {
      grantedByKey.set(key, dedupedGranted.length);
      dedupedGranted.push({ text: gs, lv });
    } else if (lv > dedupedGranted[prevIdx].lv) {
      dedupedGranted[prevIdx] = { text: gs, lv };
    }
  }

  return {
    slot: meta.slot ?? null,
    rarity,
    name,
    base_type: baseType,
    item_level: itemLevel,
    level_req: levelReq,
    requirements: {
      level: levelReq,
      str: strReq,
      dex: dexReq,
      int: intReq,
    },
    sockets,
    runes,
    properties,
    enchants,
    rune_mods: runeMods,
    granted_skills: dedupedGranted.map((g) => g.text),
    implicits,
    explicits,
    anoint_notables: anointNotables,
    corrupted,
    corrupted_label: corruptedLabel,
    mirrored,
  };
}
