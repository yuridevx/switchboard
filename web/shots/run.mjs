// Снимки экранов страницы на моке флота, рабочая копия: node shots/run.mjs [часть имени, ещё одна] → shots/out/run
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { take } from "./take.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), web = path.join(here, "..");
const dist = path.join(here, "out", "dist", "run");
await build({ root: web, logLevel: "error", build: { outDir: dist, emptyOutDir: true } });
const t0 = Date.now(), out = path.join(here, "out", "run");
const { names, problems } = await take({ dist, out, only: process.argv[2] });
console.log(`снимков ${names.length} за ${((Date.now() - t0) / 1000).toFixed(0)} с — ${path.relative(process.cwd(), out)} · замечаний ${problems.length}`);
for (const p of problems) console.log("  ✗ " + p);
process.exit(problems.length ? 1 : 0);
