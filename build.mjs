import fs from "node:fs";
import { build } from "esbuild";

fs.mkdirSync("dist", { recursive: true });
fs.copyFileSync("index.html", "dist/index.html");

await build({
  entryPoints: ["src/raffle.mjs"],
  bundle: true,
  format: "esm",
  outfile: "dist/raffle.js",
});

await build({
  entryPoints: ["server.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: "server.mjs",
  external: ["pg"],
});

console.log("Built dist/index.html, dist/raffle.js, dist/raffle.css, and server.mjs");
