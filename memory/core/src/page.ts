// Страница записи для человека: HTML из того же файла .md, который читает сессия. Разбор — parse записи, второго нет; текст секций
// в HTML переводит marked, рисунок секции встаёт на страницу как в файле. Страница несёт разметку, которой ждёт панель страницы:
// секция и начало записи — блоки (data-block) со своим id, на блок ставят комментарий; пояснение узла — data-tip рисунка, как в файле.
import { marked } from "marked";
import { pieces } from "./figure.ts";
import { parse } from "./record.ts";

export type Page = { title: string; html: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Рисунок без своих цветов берёт цвета страницы: рисунок записи — узлы и стрелки без оформления. Свои атрибуты рисунка стиль не трогает.
 *  Цвет со смыслом рисунок называет именем цвета страницы — fill="var(--go)": хорошо и «должно» (--go), плохо и «сейчас» (--bad),
 *  акцент (--blue); у каждого значение для светлой и тёмной темы. Цвет числом с темой не меняется. */
const STYLE = `
:root { --bg: #fff; --fg: #1c211f; --line: #d9d8d0; --soft: #eceae3; --muted: #66706b; --go: #1f7a63; --bad: #cf3a34; --blue: #2f6fde; color-scheme: light dark; }
@media (prefers-color-scheme: dark) { :root { --bg: #1d2320; --fg: #e8ece9; --line: #343c38; --soft: #252c28; --muted: #98a39d; --go: #5fc3a6; --bad: #ef8a80; --blue: #7aa7ff; } }
body { margin: 0 auto; padding: 16px; max-width: 760px; background: var(--bg); color: var(--fg); font: 16px/1.45 system-ui, sans-serif; overflow-wrap: anywhere; }
h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 18px; margin: 0 0 10px; } h3 { font-size: 16px; }
header { margin-bottom: 20px; } header p { margin: 0; color: var(--muted); }
section[data-block] { margin: 0 0 20px; padding: 14px; border: 1px solid var(--line); border-radius: 12px; }
section[data-block] > :last-child { margin-bottom: 0; }
svg { display: block; width: 100%; max-width: 360px; height: auto; margin: 0 auto 10px; font: 14px system-ui, sans-serif; }
svg :is(rect, circle, ellipse, polygon):not([fill]) { fill: var(--soft); }
svg :is(rect, circle, ellipse, polygon):not([stroke]) { stroke: var(--line); }
svg :is(path, line, polyline):not([stroke]) { stroke: var(--muted); stroke-width: 1.5; }
svg :is(path, line, polyline):not([fill]) { fill: none; }
svg text:not([fill]) { fill: var(--fg); }
p, ul, ol, pre { margin: 0 0 10px; } pre { overflow-x: auto; padding: 10px; background: var(--soft); border-radius: 8px; font-size: 13.5px; }
code { font-family: ui-monospace, monospace; font-size: .92em; } a { color: inherit; }
table { border-collapse: collapse; } td, th { border: 1px solid var(--line); padding: 4px 8px; text-align: left; }
.lead { margin: 0 0 20px; } .lead > :last-child { margin-bottom: 0; }
.sb-framed header, .sb-thumb header p, .sb-thumb .lead, .sb-only .lead { display: none; }
`;

/** Тело секции в HTML: текст — markdown, рисунки — как в файле. */
const body = (text: string) => pieces(text).map((p) => (typeof p === "string" ? (p.trim() ? marked.parse(p, { async: false }) : "") : p.src + "\n")).join("");

/** Страница записи из текста её файла: начало записи до первой секции — общая схема стоит сверху, — под ним секции по порядку файла. И то
 *  и другое — блоки: комментарий ставят на любой. В карточке одной секции и в миниатюре начала нет. id блока — имя секции, а без него — её заголовок. name — имя записи из её пути: заголовок,
 *  когда шапка его не называет. */
export function page(text: string, name: string): Page {
  const rec = parse(text), title = rec.head?.name || name, lead = body(rec.lead.body);
  const blocks = rec.sections.map((s) => `<section data-block id="${esc(s.name || s.title)}">\n<h2>${esc(s.title)}</h2>\n${body(s.body)}</section>\n`).join("");
  const about = rec.head?.description ? `<p>${esc(rec.head.description)}</p>` : "";
  const html = `<!doctype html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n<header><h1>${esc(title)}</h1>${about}</header>\n${lead ? `<div data-block class="lead" id="lead">\n${lead}</div>\n` : ""}${blocks}</body>\n</html>\n`;
  return { title, html };
}
