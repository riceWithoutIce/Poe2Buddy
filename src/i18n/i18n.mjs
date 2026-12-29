import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const DEFAULT_MESSAGES_PATH = resolve(here, "messages.json");

let cachedTable = null;

/**
 * Loads the declarative multi-language message table from `src/i18n/messages.json`.
 */
export function loadMessageTable(filePath = DEFAULT_MESSAGES_PATH) {
  if (filePath === DEFAULT_MESSAGES_PATH && cachedTable) return cachedTable;
  const parsed = JSON.parse(readFileSync(filePath, "utf8"));
  if (filePath === DEFAULT_MESSAGES_PATH) cachedTable = parsed;
  return parsed;
}

/**
 * Extracts sorted `{placeholder}` token names from a message template string.
 */
export function extractPlaceholders(template) {
  const names = new Set();
  const str = String(template ?? "");
  for (const match of str.matchAll(/\{([a-zA-Z0-9_]+)\}/g)) {
    names.add(match[1]);
  }
  return [...names].sort();
}

/**
 * Interpolates `{key}` placeholders in a message template.
 */
export function interpolate(template, params = null) {
  const str = String(template ?? "");
  if (!params || typeof params !== "object") return str;
  return str.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, name) => {
    if (Object.prototype.hasOwnProperty.call(params, name) && params[name] != null) {
      return String(params[name]);
    }
    return whole;
  });
}

/**
 * Validates that every message key covers every declared locale with identical placeholders.
 */
export function validateMessageTable(table) {
  const errors = [];
  const locales = (table?.meta?.locales ?? []).map((l) => l.code);
  if (!locales.length) {
    return { valid: false, errors: ["meta.locales must declare at least one locale"] };
  }
  const messages = table?.messages ?? {};
  const keys = Object.keys(messages);
  if (!keys.length) {
    return { valid: false, errors: ["messages table is empty"] };
  }

  const baseLocale = locales[0];
  for (const key of keys) {
    const row = messages[key];
    if (!row || typeof row !== "object") {
      errors.push(`Key "${key}" is not an object`);
      continue;
    }
    const baseText = row[baseLocale];
    const baseVars = extractPlaceholders(baseText);
    for (const code of locales) {
      const val = row[code];
      if (typeof val !== "string" || !val.trim()) {
        errors.push(`Key "${key}" missing non-empty translation for locale "${code}"`);
        continue;
      }
      const vars = extractPlaceholders(val);
      if (vars.join(",") !== baseVars.join(",")) {
        errors.push(
          `Key "${key}" placeholder mismatch for "${code}": expected [${baseVars.join(", ")}], got [${vars.join(", ")}]`
        );
      }
    }
  }
  return { valid: errors.length === 0, errors, localeCount: locales.length, keyCount: keys.length };
}

/**
 * Creates a reusable runtime translator over a message table.
 */
export function createTranslator(table = loadMessageTable(), initialLocale = null) {
  const locales = table?.meta?.locales ?? [];
  const localeCodes = new Set(locales.map((l) => l.code));
  const fallbackMap = table?.meta?.fallbackOrder ?? {};
  const messages = table?.messages ?? {};
  let current = initialLocale && localeCodes.has(initialLocale)
    ? initialLocale
    : (table?.meta?.defaultLocale ?? locales[0]?.code ?? "en");

  function chainFor(code) {
    return fallbackMap[code] ?? [code, "en"];
  }

  function t(key, params = null) {
    const row = messages[key];
    if (!row) return key;
    for (const code of chainFor(current)) {
      if (typeof row[code] === "string" && row[code].length > 0) {
        return interpolate(row[code], params);
      }
    }
    return key;
  }

  function has(key, code = current) {
    const row = messages[key];
    return Boolean(row && typeof row[code] === "string" && row[code].length > 0);
  }

  function setLocale(next) {
    if (!localeCodes.has(next)) return false;
    current = next;
    return true;
  }

  return {
    get locale() {
      return current;
    },
    locales,
    setLocale,
    t,
    has,
  };
}
