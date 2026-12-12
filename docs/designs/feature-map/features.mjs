#!/usr/bin/env node
// Опыт дизайна «страница фич»: два числа по записям фич и коду.
//   node features.mjs unmapped <папка записей> <репозиторий> [--list]   файлов кода, которые не держит ни одна фича
//   node features.mjs behind   <папка записей> <репозиторий> <коммит сверки> [--list]   фич, чей код менялся после сверки
// Запись фичи — файл .md с шапкой, в шапке code: [пути]. Путь — файл, папка (всё внутри) или шаблон со звёздочкой.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const [what, dir, repo, ...rest] = process.argv.slice(2);
const list = rest.includes("--list");
const git = (...a) => {
  const r = spawnSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout;
};

/** Код, который должен быть описан фичей: исходники частей без тестов, стендов и снимков. */
const PARTS = ["protocol/src/", "platform/src/", "services/src/", "host/src/", "keeper/", "proxy/", "web/src/", "tools/", "memory/"];
const isCode = (p) => PARTS.some((d) => p.startsWith(d)) && /\.(ts|tsx|go|mjs|css)$/.test(p)
  && !/(\.test\.|_test\.go$|\/test\/|\/stand\/|\/mock\/|\/sample\/|\/shots|test-[a-z]+\.ts$)/.test(p);

const walk = (d) => readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".md") ? [p] : []; });
const features = walk(dir).map((path) => {
  const text = readFileSync(path, "utf8"), head = text.startsWith("---\n") ? text.slice(4, text.indexOf("\n---", 3)) : "";
  const key = (k) => head.split("\n").find((l) => l.startsWith(`${k}:`))?.slice(k.length + 1).trim() ?? "";
  const code = key("code").replace(/^\[|\]$/g, "").split(",").map((s) => s.trim().replace(/^["']|["']$/g, "")).filter(Boolean);
  return { path, name: key("name").replace(/^"|"$/g, ""), type: key("type"), code };
}).filter((f) => f.type === "feature");

const rx = (g) => new RegExp(`^${g.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}${g.includes("*") || /\.[a-z]+$/.test(g) ? "$" : "(/|$)"}`);
for (const f of features) f.rx = f.code.map(rx);
const holders = (p) => features.filter((f) => f.rx.some((r) => r.test(p)));

if (what === "unmapped") {
  const files = git("ls-files").split("\n").filter(isCode);
  const free = files.filter((p) => !holders(p).length);
  console.log(`${free.length} из ${files.length} файлов кода вне фич; фич ${features.length}`);
  if (list) for (const p of free) console.log(p);
} else if (what === "behind") {
  const stamp = rest[0];
  const log = git("log", "--format=@%h %s", "--name-only", `${stamp}..origin/main`).split("\n");
  const hit = new Map();
  let commit = "";
  for (const line of log) {
    if (line.startsWith("@")) commit = line.slice(1);
    else if (line && isCode(line)) for (const f of holders(line)) (hit.get(f) ?? hit.set(f, new Set()).get(f)).add(commit);
  }
  console.log(`${hit.size} из ${features.length} фич: код менялся после сверки ${stamp}`);
  if (list) for (const [f, cs] of hit) console.log(`${f.name}: ${cs.size} коммитов`);
} else { console.error("unmapped | behind"); process.exit(2); }
