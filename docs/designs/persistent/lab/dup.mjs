// Своя мерка опыта, задана мной, не сессиями: повторённые поддеревья TypeScript (имена и строки обезличены) от 30 узлов в src трёх частей.
import { createRequire } from "node:module"; import { readdirSync, readFileSync, statSync } from "node:fs"; import { join } from "node:path"; import { createHash } from "node:crypto";
const ts = createRequire(new URL("../../../../package.json", import.meta.url))("typescript"); const root = process.argv[2], MIN = 30;
const files = []; const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (n === "node_modules") continue; statSync(p).isDirectory() ? walk(p) : /\.ts$/.test(n) && !/\.test\.ts$/.test(n) && files.push(p); } }; for (const p of ["protocol/src", "proxy/src", "host/src"]) walk(join(root, p));
const seen = new Map(); let lines = 0;
for (const f of files) { const t = readFileSync(f, "utf8"); lines += t.split("\n").length; const sf = ts.createSourceFile(f, t, ts.ScriptTarget.Latest, true);
  const go = (n) => { let size = 1, k = n.kind + ""; ts.forEachChild(n, (c) => { const r = go(c); size += r.size; k += "(" + r.h + ")"; }); const h = createHash("sha1").update(k).digest("base64").slice(0, 12); if (size >= MIN) { (seen.get(h) ?? seen.set(h, { size, at: [] }).get(h)).at.push(f + ":" + n.pos + ":" + n.end); } return { size, h }; }; go(sf); }
// вложенные повторы не считать дважды: группа учитывается, если её куски не лежат внутри более крупной группы с тем же числом копий
const groups = [...seen.values()].filter((g) => g.at.length > 1).sort((a, b) => b.size - a.size); const taken = []; let mass = 0, n = 0;
for (const g of groups) { const free = g.at.map((x) => { const [, f, a, b] = /^(.*):(\d+):(\d+)$/.exec(x); return { f, a: +a, b: +b }; }).filter((x) => !taken.some((t) => t.f === x.f && t.a <= x.a && x.b <= t.b)); if (free.length < 2) continue; n++; mass += g.size * (free.length - 1); taken.push(...free); }
console.log(JSON.stringify({ files: files.length, lines, groups: n, mass }));
