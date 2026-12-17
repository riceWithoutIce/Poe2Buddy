#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";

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

const server = createServer(async (request, response) => {
  try {
    const requestPath = decodeURIComponent((request.url ?? "/").split("?", 1)[0]);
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
