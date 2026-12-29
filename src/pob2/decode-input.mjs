import { createHash } from "node:crypto";
import { inflateSync } from "node:zlib";

export function sha256(value) {
  return "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Decode either raw PoB2 XML or an inline PoB2 share code (URL-safe base64 + zlib).
 * Always preserves the original raw input and computes its SHA-256 hash.
 */
export function decodePob2Input(rawInput) {
  if (typeof rawInput !== "string") {
    throw new TypeError("PoB2 input must be a string (XML or inline share code)");
  }
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error("PoB2 input is empty");
  }

  const rawInputHash = sha256(rawInput);

  if (trimmed.startsWith("<")) {
    if (!trimmed.includes("<PathOfBuilding2")) {
      throw new Error("XML input does not contain a <PathOfBuilding2> root element");
    }
    return {
      input_format: "pob2_xml",
      raw_input: rawInput,
      raw_input_hash: rawInputHash,
      build_xml: rawInput,
      xml_hash: rawInputHash,
    };
  }

  // Inline PoB2 share code: strip whitespace, convert URL-safe base64, pad, and zlib-inflate.
  const compact = trimmed.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/_=-]+$/.test(compact)) {
    throw new Error("Input is neither valid PoB2 XML nor a valid base64 share code");
  }
  let base64 = compact.replaceAll("-", "+").replaceAll("_", "/");
  const rem = base64.length % 4;
  if (rem === 2) base64 += "==";
  else if (rem === 3) base64 += "=";
  else if (rem === 1) throw new Error("Invalid PoB2 share code base64 length");

  let xml;
  try {
    const compressed = Buffer.from(base64, "base64");
    xml = inflateSync(compressed).toString("utf8");
  } catch (error) {
    throw new Error(`Failed to decode PoB2 share code (zlib/base64): ${error.message}`);
  }

  if (!xml.includes("<PathOfBuilding2")) {
    throw new Error("Decoded share code does not contain a <PathOfBuilding2> root element");
  }

  return {
    input_format: "pob2_share_code",
    raw_input: rawInput,
    raw_input_hash: rawInputHash,
    build_xml: xml,
    xml_hash: sha256(xml),
  };
}
