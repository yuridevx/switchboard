// Прототип сборки сообщения памяти: индекс — из шапок записей, закреплённое — текстом из рисунка, скилы — из шапок файлов скилов.
// node compose.mjs <папка памяти> <вариант текста> <reader|writer> full|diff
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
const [dir, variant = "v1", role = "reader", what = "full"] = process.argv.slice(2);
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : [p]; });
const head = (text) => Object.fromEntries((text.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "").split("\n").map((l) => l.split(/:\s*(.*)/s).slice(0, 2)));
const files = walk(dir).filter((f) => f.endsWith(".md")).sort();
const recs = files.filter((f) => !f.includes("/skills/")).map((f) => ({ path: relative(dir, f), text: readFileSync(f, "utf8") })).map((r) => ({ ...r, ...head(r.text) }));
const skills = files.filter((f) => f.endsWith("SKILL.md")).map((f) => ({ path: relative(dir, f), ...head(readFileSync(f, "utf8")) }));
/** Текст секции без разметки рисунка: пояснение узла строкой «· …», подписи строками, прочий текст как есть. */
export const fold = (body) => body
  .replace(/<svg[\s\S]*?<\/svg>/g, (svg) => [...svg.matchAll(/<(g|path)\b[^>]*data-tip="([^"]*)"[^>]*?(\/>|>([\s\S]*?)<\/\1>)/g)].map((m) => [`  · ${m[2]}`, ...[...(m[4] ?? "").matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((t) => t[1])].join("\n")).join("\n"))
  .replace(/\n{3,}/g, "\n\n").trim();
const fixed = recs.flatMap((r) => [...r.text.matchAll(/^## 🔒 (.+?)(?: \{#([\w-]+)\})?\n([\s\S]*?)(?=^## |\Z)/gm)].map((m) => ({ rec: r.path, title: m[1], text: fold(m[3]) })));
const BRIEF = JSON.parse(readFileSync(new URL(`./brief.${variant}.json`, import.meta.url), "utf8"));
const out = [];
if (what === "full") {
  out.push(`<fleet kind="memory">`, `# Память проекта «Маяк»`, BRIEF.where.replace("{dir}", dir), BRIEF[role], "", "## Как пользоваться", ...BRIEF.how, "", "## Закреплено", ...fixed.map((p) => `### ${p.title} (запись ${p.rec})\n${p.text}`), "", "## Индекс", ...(BRIEF.feedback ? [BRIEF.feedback, ...recs.filter((r) => r.type === "feedback").map((r) => `- ${r.path} — ${r.name}: ${r.description}`), "Остальные записи:"] : []), ...recs.filter((r) => !BRIEF.feedback || r.type !== "feedback").map((r) => `- ${r.path} — ${r.name}: ${r.description}`), "", "## Скилы", ...skills.map((k) => `- ${k.name} — ${k.description} (файл ${k.path})`), `</fleet>`, BRIEF.end);
} else {
  const was = JSON.parse(readFileSync(what, "utf8"));
  const lines = [];
  for (const p of fixed) { const old = was.fixed.find((x) => x.title === p.title); if (!old) lines.push(`- Теперь действует (запись ${p.rec}): ${p.title}\n${p.text}`); else if (old.text !== p.text) lines.push(`- Закреплённое изменено (запись ${p.rec}): ${p.title}\n${p.text}`); }
  for (const r of recs) if (!was.recs.includes(r.path)) lines.push(`- Новая запись: ${r.path} — ${r.name}: ${r.description}`);
  out.push(`<fleet kind="memory">`, BRIEF.changed, ...lines, `</fleet>`, BRIEF.end);
}
if (process.argv.includes("--state")) console.log(JSON.stringify({ fixed, recs: recs.map((r) => r.path) }));
else console.log(out.join("\n"));
