#!/usr/bin/env node
import { createReadStream, existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Trade2Client } from "../src/trade/trade2-client.mjs";
import { priceCheckItem } from "../src/trade/price-check.mjs";
import { fetchPoeNinjaEconomy } from "../src/recommendations/poe-ninja-economy.mjs";
import { generateBuildRecommendations } from "../src/recommendations/build-advisor.mjs";

const args = process.argv.slice(2);
const getArgument = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? fallback : fallback;
};
const port = Number(getArgument("--port", "8123"));
const root = resolve(getArgument("--directory", fileURLToPath(new URL("../.local/poc-01/tree-viewer/", import.meta.url))));
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webp": "image/webp",
};

// Shared rate-limited Trade2 client for on-demand local price checks (strictly 127.0.0.1 only).
const sharedTradeClient = new Trade2Client();

function readJsonBody(request, maxBytes = 256 * 1024) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    request.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error("Request body too large"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolveBody(text ? JSON.parse(text) : {});
      } catch (err) {
        rejectBody(err);
      }
    });
    request.on("error", rejectBody);
  });
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

const server = createServer(async (request, response) => {
  try {
    const requestPath = decodeURIComponent((request.url ?? "/").split("?", 1)[0]);

    if (requestPath === "/api/trade/capabilities" && request.method === "GET") {
      sendJson(response, 200, {
        live_price_check: true,
        live_advisor: true,
        source: "pathofexile.com/api/trade2",
      });
      return;
    }

    if (requestPath === "/api/advisor/recommendations" && request.method === "POST") {
      try {
        const body = await readJsonBody(request);
        const snapPath = resolve(root, "tree-snapshot.json");
        if (!existsSync(snapPath)) {
          sendJson(response, 404, { status: "error", message: "tree-snapshot.json not found" });
          return;
        }
        const snap = JSON.parse(await readFile(snapPath, "utf8"));
        const buildOverview = snap.build_overview ?? {};
        const nodes = Array.isArray(snap.nodes) ? snap.nodes : [];
        const league = body.league
          || buildOverview.comparisons?.market_snapshot?.league
          || "Conquerors of Wraeclast";
        const lang = body.lang === "en" ? "us" : "cn";
        const forceRefresh = Boolean(body.force_refresh);

        // 1) Politely fetch official poe.ninja PoE2 Exchange Economy (6h disk cache, 60s cooldown)
        const economy = await fetchPoeNinjaEconomy({ league, forceRefresh });

        // 2) Compute baseline recommendations to identify top unique candidates for optional Trade2 median quotes
        const baseRecs = generateBuildRecommendations({
          buildOverview,
          nodes,
          economy,
          league,
          lang,
        });

        // 3) Politely check up to 3 top recommended Uniques via rate-limited official Trade2 API
        const tradePrices = {};
        if (body.include_trade_quotes !== false) {
          const topUniques = (baseRecs.gear?.uniques ?? []).slice(0, 3);
          for (const u of topUniques) {
            try {
              const pc = await priceCheckItem({
                item: { rarity: "UNIQUE", name: u.name, slot: u.slot },
                slot: u.slot,
                league,
                limit: 6,
                client: sharedTradeClient,
              });
              if (pc?.status === "ok" && pc.price_summary) {
                const ps = pc.price_summary;
                const div = ps.divine_median != null ? Number(ps.divine_median) : null;
                const medLabel = ps.median?.amount != null && ps.median?.currency
                  ? `${ps.median.amount} ${ps.median.currency}`
                  : (ps.display_range || (div != null ? `${Math.round(div * 10) / 10} div` : null));
                if (medLabel) {
                  tradePrices[u.name.toLowerCase()] = {
                    price_label: medLabel,
                    tier: div == null ? "mid" : (div < 1.5 ? "budget" : (div < 12 ? "mid" : "endgame")),
                    trade_url: pc.trade_url || null,
                  };
                }
              }
            } catch {
              // Keep graceful fallback when rate-limited or offline
            }
          }
        }

        const finalRecs = generateBuildRecommendations({
          buildOverview,
          nodes,
          economy,
          tradePrices,
          league,
          lang,
        });
        sendJson(response, 200, { status: "ok", recommendations: finalRecs });
      } catch (err) {
        sendJson(response, 500, {
          status: "error",
          message: err?.message ?? String(err),
        });
      }
      return;
    }

    if (requestPath === "/api/trade/price-check" && request.method === "POST") {
      try {
        const body = await readJsonBody(request);
        const result = await priceCheckItem({
          rawText: body.raw_text ?? null,
          item: body.item ?? null,
          slot: body.slot ?? null,
          league: body.league ?? null,
          limit: Number(body.limit) || 8,
          client: sharedTradeClient,
        });
        sendJson(response, 200, result);
      } catch (err) {
        sendJson(response, err?.status === 429 ? 429 : 500, {
          status: "error",
          message: err?.message ?? String(err),
        });
      }
      return;
    }

    const relativePath = normalize(requestPath).replace(/^([/\\])+/, "") || "tree-viewer.html";
    const filePath = resolve(join(root, relativePath));
    if (filePath !== root && !filePath.startsWith(`${root}${process.platform === "win32" ? "\\" : "/"}`)) {
      response.writeHead(403);
      response.end("Forbidden");
      return;
    }
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("Not a file");
    response.writeHead(200, { "Content-Type": contentTypes[extname(filePath).toLowerCase()] ?? "application/octet-stream" });
    createReadStream(filePath).pipe(response);
  } catch {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Serving ${root} at http://127.0.0.1:${port}/tree-viewer.html`);
});
