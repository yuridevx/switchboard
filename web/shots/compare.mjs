// Чем внешний вид страницы разнится между двумя коммитами: node shots/compare.mjs <коммит до> [коммит после] [--only=часть имени,ещё одна]
// Без второго коммита «после» — рабочая копия, с незакоммиченным. Обе сборки снимает один список экранов (screens.mjs — рабочей копии) в одних
// условиях (take.mjs); снимки сверяются точка в точку. Отличающиеся ложатся рядом: shots/out/compare/<снимок>.{до,после,разница}.png.
// Выход 0 — вид тот же, 1 — разный либо «после» есть замечания: действие не нашло своего, экран не затих, едет вбок.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { build } from "vite";
import { take } from "./take.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.join(here, "../.."), out = path.join(here, "out");
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const [from, to] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!from) throw new Error("назови коммит «до»: node shots/compare.mjs <коммит до> [коммит после] [--only=часть имени,ещё одна]");
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8" }).trim();

/** Код коммита — архивом внутрь рабочей копии: копий git не заводит, общего .git не трогает. Зависимости — ссылками на установленные здесь, свои пакеты — самого коммита. */
function checkout(ref) {
  const sha = git("rev-parse", "--verify", `${ref}^{commit}`), dir = path.join(out, "code", sha.slice(0, 12));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  execFileSync("tar", ["-x", "-C", dir], { input: execFileSync("git", ["archive", sha], { cwd: root, maxBuffer: 1 << 30 }) });
  if (git("show", `${sha}:package-lock.json`) !== fs.readFileSync(path.join(root, "package-lock.json"), "utf8").trim()) console.log(`! у ${ref} другой package-lock.json: он собран с зависимостями рабочей копии`);
  for (const at of [".", "web", "protocol"]) {
    const own = path.join(root, at, "node_modules"), mine = path.join(dir, at, "node_modules");
    if (!fs.existsSync(own)) continue;
    fs.mkdirSync(mine);
    for (const name of fs.readdirSync(own)) if (name !== "@sb" && !name.startsWith(".")) fs.symlinkSync(fs.realpathSync(path.join(own, name)), path.join(mine, name), "junction");
  }
  fs.mkdirSync(path.join(dir, "node_modules/@sb"));
  for (const name of ["protocol", "web"]) fs.symlinkSync(path.join(dir, name), path.join(dir, "node_modules/@sb", name), "junction");
  return { dir, drop: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** Точки двух снимков, которые не совпали: сколько, где и картинка — серый снимок с отмеченным отличием. */
async function pixels(page, a, b) {
  const url = (f) => "data:image/png;base64," + fs.readFileSync(f).toString("base64");
  return page.evaluate(async ([x, y]) => {
    const load = async (src) => { const i = new Image(); i.src = src; await i.decode(); const c = new OffscreenCanvas(i.width, i.height).getContext("2d"); c.drawImage(i, 0, 0); return c.getImageData(0, 0, i.width, i.height); };
    const [p, q] = [await load(x), await load(y)];
    if (p.width !== q.width || p.height !== q.height) return { n: Infinity, where: `размер ${p.width}×${p.height} → ${q.width}×${q.height}` };
    const c = Object.assign(document.createElement("canvas"), { width: p.width, height: p.height }), g = c.getContext("2d"), d = g.createImageData(p.width, p.height);
    let n = 0, l = p.width, t = p.height, r = 0, bot = 0;
    for (let i = 0; i < p.data.length; i += 4) {
      const off = p.data[i] !== q.data[i] || p.data[i + 1] !== q.data[i + 1] || p.data[i + 2] !== q.data[i + 2];
      const pale = 200 + (q.data[i] + q.data[i + 1] + q.data[i + 2]) / 14;
      d.data.set(off ? [230, 0, 60, 255] : [pale, pale, pale, 255], i);
      if (!off) continue;
      n++;
      const px = (i / 4) % p.width, py = Math.floor(i / 4 / p.width);
      (l = Math.min(l, px)), (r = Math.max(r, px)), (t = Math.min(t, py)), (bot = Math.max(bot, py));
    }
    g.putImageData(d, 0, 0);
    return { n, where: `${l},${t} — ${r},${bot}`, png: c.toDataURL("image/png").split(",")[1] };
  }, [url(a), url(b)]);
}

const sides = [];
for (const [word, ref] of [["до", from], ["после", to]]) {
  const code = ref ? checkout(ref) : { dir: root, drop() {} };
  const dist = path.join(out, "dist", word), shots = path.join(out, word);
  await build({ root: path.join(code.dir, "web"), logLevel: "error", build: { outDir: dist, emptyOutDir: true } });
  const t0 = Date.now(), r = await take({ dist, out: shots, only });
  console.log(`${word}: ${ref ?? "рабочая копия"} · снимков ${r.names.length} за ${((Date.now() - t0) / 1000).toFixed(0)} с · замечаний ${r.problems.length}`);
  code.drop();
  sides.push({ ...r, shots });
}
if (sides[0].chrome !== sides[1].chrome) throw new Error(`половины сняты разным Chrome: «до» — ${sides[0].chrome}, «после» — ${sides[1].chrome}. Запусти сравнение ещё раз`);
const [was, now] = sides, there = path.join(out, "compare");
fs.rmSync(there, { recursive: true, force: true });
fs.mkdirSync(there, { recursive: true });
const browser = await chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" }), page = await browser.newPage();
const odd = [];
for (const name of [...new Set([...was.names, ...now.names])].sort()) {
  const [a, b] = [was, now].map((s) => path.join(s.shots, `${name}.png`));
  if (!was.names.includes(name) || !now.names.includes(name)) { odd.push(`${name}: снят только ${was.names.includes(name) ? "«до»" : "«после»"}`); continue; }
  if (fs.readFileSync(a).equals(fs.readFileSync(b))) continue;
  const d = await pixels(page, a, b);
  if (!d.n) continue;
  odd.push(`${name}: точек ${d.n === Infinity ? "—" : d.n}, место ${d.where}`);
  fs.copyFileSync(a, path.join(there, `${name}.до.png`));
  fs.copyFileSync(b, path.join(there, `${name}.после.png`));
  if (d.png) fs.writeFileSync(path.join(there, `${name}.разница.png`), Buffer.from(d.png, "base64"));
}
await browser.close();
console.log(odd.length ? `разных снимков ${odd.length}, рядом — ${path.relative(process.cwd(), there)}` : `вид тот же: ${now.names.length} снимков совпали точка в точку`);
for (const x of odd) console.log("  ≠ " + x);
// замечание «до» — не помеха: у прежнего кода экрана могло не быть. «После» каждое действие обязано найти своё
for (const x of now.problems) console.log("  ✗ " + x);
process.exit(odd.length || now.problems.length ? 1 : 0);
