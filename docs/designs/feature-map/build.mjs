// Страница дизайна из записи памяти: node build.mjs <запись .md> → index.html рядом со скриптом.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const src = readFileSync(process.argv[2], "utf8").replace(/^---[\s\S]*?\n---\n/, "").replace(/, id [0-9a-f-]{36}/g, "");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const inline = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");
const parts = src.split(/^## /m);
const text = (body) => {
  const out = []; let list = null, svg = null;
  for (const l of body.split("\n")) {
    if (svg !== null) { svg.push(l); if (l.includes("</svg>")) { out.push(svg.join("\n")); svg = null; } continue; }
    if (l.startsWith("<svg")) { svg = [l]; continue; }
    const li = /^(?:- |\d+\. )(.*)/.exec(l);
    if (li) { (list ??= []).push(`<li>${inline(li[1])}</li>`); continue; }
    if (list) { out.push(`<ul>${list.join("")}</ul>`); list = null; }
    if (l.trim()) out.push(`<p>${inline(l)}</p>`);
  }
  if (list) out.push(`<ul>${list.join("")}</ul>`);
  return out.join("\n");
};
let n = 0;
const blocks = parts.slice(1).map((p) => {
  const [head, ...rest] = p.split("\n"), m = /^(🟡\s+)?(.*?)(?:\s*\{#([^\s}]+)[^}]*\})?\s*$/u.exec(head);
  const ask = !!m[1], id = m[3] ?? `work-${++n}`, body = text(rest.join("\n"));
  return ask
    ? `<section data-block id="${id}" class="ask"><h2>${esc(m[2])}</h2>${body}</section>`
    : `<section data-block id="${id}"><details><summary>${esc(m[2])}</summary>${body}</details></section>`;
});
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "index.html"), `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Дизайн: страница фич системы</title>
<style>
:root { --bg: #fff; --fg: #1c211f; --line: #d9d8d0; --soft: #eceae3; --muted: #66706b; --go: #1f7a63; --bad: #cf3a34; --blue: #2f6fde; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg: #1d2320; --fg: #e8ece9; --line: #343c38; --soft: #252c28; --muted: #98a39d; --go: #5fc3a6; --bad: #ef8a80; --blue: #7aa7ff; } }
body { margin: 0 auto; padding: 16px; max-width: 760px; background: var(--bg); color: var(--fg); font: 15px/1.45 system-ui, sans-serif; }
h1 { font-size: 22px; margin: 4px 0 8px; } h2 { font-size: 17px; margin: 0 0 10px; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
section { border: 1px solid var(--line); border-radius: 14px; padding: 14px; margin: 14px 0; } .grid section { margin: 0; }
svg { display: block; width: 100%; max-width: 360px; height: auto; margin: 0 auto 10px; font: 14px system-ui, sans-serif; }
svg :is(rect, circle):not([fill]) { fill: var(--soft); } svg :is(rect, circle):not([stroke]) { stroke: var(--line); }
svg path:not([stroke]) { stroke: var(--muted); stroke-width: 1.5; } svg path:not([fill]) { fill: none; } svg text:not([fill]) { fill: var(--fg); }
svg [data-tip] { cursor: pointer; } svg [data-tip]:hover { opacity: .75; }
p, ul { margin: 0 0 8px; } ul { padding-left: 20px; } summary { font-weight: 600; cursor: pointer; } details[open] summary { margin-bottom: 10px; }
code { font-size: 13px; overflow-wrap: anywhere; } li, p { overflow-wrap: anywhere; }
</style></head><body>
<h1>Страница фич системы</h1>
${text(parts[0])}
<div class="grid">${blocks.filter((b) => b.includes('class="ask"')).join("\n")}</div>
${blocks.filter((b) => !b.includes('class="ask"')).join("\n")}
</body></html>
`);
