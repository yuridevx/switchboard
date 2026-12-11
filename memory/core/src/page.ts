// Страница записи для человека: HTML из того же файла .md, который читает сессия. Разбор — parse записи, второго нет; текст секций
// в HTML переводит marked, рисунок секции встаёт на страницу как в файле. Страница несёт разметку, которой ждёт панель страницы:
// секция со знаком — блок (data-block) со своим id и именем части (data-part); пояснение узла — data-tip рисунка, как в файле.
// Данные частей для панели страница несёт в себе (script#sb-parts): они из того же разбора, второго запроса за ними панель не делает.
import { marked } from "marked";
import { pieces } from "./figure.ts";
import { fixed, parse, sectionText, type Section } from "./record.ts";

/** Часть страницы для панели: секция со знаком. state: ask — ждёт слова, ok — закреплена, bad — закреплена и названа нарушенной
 *  (note — что и где расходится). text — текст секции без разметки рисунка. */
export type PagePart = { id: string; title: string; text: string; state: "ask" | "ok" | "bad"; note?: string };
export type Page = { title: string; html: string; parts: PagePart[] };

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
section[data-block] > :last-child, details.work > :last-child { margin-bottom: 0; }
svg { display: block; width: 100%; max-width: 360px; height: auto; margin: 0 auto 10px; font: 14px system-ui, sans-serif; }
svg :is(rect, circle, ellipse, polygon):not([fill]) { fill: var(--soft); }
svg :is(rect, circle, ellipse, polygon):not([stroke]) { stroke: var(--line); }
svg :is(path, line, polyline):not([stroke]) { stroke: var(--muted); stroke-width: 1.5; }
svg :is(path, line, polyline):not([fill]) { fill: none; }
svg text:not([fill]) { fill: var(--fg); }
p, ul, ol, pre { margin: 0 0 10px; } pre { overflow-x: auto; padding: 10px; background: var(--soft); border-radius: 8px; font-size: 13.5px; }
code { font-family: ui-monospace, monospace; font-size: .92em; } a { color: inherit; }
table { border-collapse: collapse; } td, th { border: 1px solid var(--line); padding: 4px 8px; text-align: left; }
details.work { margin: 0 0 20px; color: var(--muted); } details.work > summary { cursor: pointer; margin-bottom: 10px; }
details.work[open] { color: var(--fg); }
.lead { margin: 0 0 20px; } .lead > :last-child { margin-bottom: 0; }
.sb-framed header, .sb-thumb header p, .sb-thumb details.work, .sb-thumb .lead, .sb-only .lead { display: none; }
`;

/** Тело секции в HTML: текст — markdown, рисунки — как в файле. */
const body = (text: string) => pieces(text).map((p) => (typeof p === "string" ? (p.trim() ? (marked.parse(p, { async: false }) as string) : "") : p.src + "\n")).join("");

/** Страница записи из текста её файла. Секции со знаком (🟡 ждёт слова, 🔒 закреплена) — блоки страницы по порядку файла; над ними —
 *  начало записи до первой секции, открытым: общая схема стоит сверху. Рабочие секции — ниже и свёрнуты: человек смотрит то, что решает он.
 *  В карточке одной секции и в миниатюре начала нет. У записи без секций со знаком рабочий текст и есть страница — он развёрнут.
 *  Запись, закреплённая целиком, — один блок с именем записи. name — имя записи из её пути: заголовок, когда шапка его не называет. */
export function page(text: string, name: string): Page {
  const rec = parse(text), title = rec.head?.name || name;
  const part = (s: Section, id: string): PagePart => ({
    id, title: s.title, text: sectionText(s), state: s.state === "ask" ? "ask" : s.broken.length ? "bad" : "ok", ...(s.broken.length ? { note: s.broken.join("; ") } : {}),
  });
  const block = (s: Section, id: string, inner: string) => `<section data-block data-part="${esc(id)}" id="${esc(id)}">\n<h2>${esc(s.title)}</h2>\n${inner}</section>\n`;
  const parts: PagePart[] = [];
  let blocks = "", work = "", lead = "";
  if (rec.head?.whole) {
    // закреплена целиком: одна часть — вся запись под своим именем; заголовки секций внутри неё — её текст
    const whole = fixed(text)[0]!;
    parts.push(part(whole, name));
    blocks = block({ ...whole, title }, name, body(whole.body));
  } else {
    lead = body(rec.lead.body);
    for (const s of rec.sections) {
      // секция со знаком без имени частью не станет: панели не по чему её спросить — такую запись не пускает проверка записи
      if (s.state !== "work" && s.name) { parts.push(part(s, s.name)); blocks += block(s, s.name, body(s.body)); }
      else work += `<h2${s.name ? ` id="${esc(s.name)}"` : ""}>${esc(s.title)}</h2>\n${body(s.body)}`;
    }
  }
  // начало записи — общая схема и вводное — стоит над секциями открытым: сверху общее, ниже детали. Частью оно не становится:
  // блока панели и имени части у него нет. У записи без секций со знаком начало — часть её текста, как и было
  const above = lead && blocks ? `<div class="lead">\n${lead}</div>\n` : "";
  if (!above) work = lead + work;
  const below = !work ? "" : blocks ? `<details class="work">\n<summary>Рабочий текст</summary>\n${work}</details>\n` : work;
  const about = rec.head?.description ? `<p>${esc(rec.head.description)}</p>` : "";
  // данные частей — в форме, которую панель ждёт от ответа о частях: строки с именем записи и own — запись самой страницы
  const data = !parts.length ? "" : `<script type="application/json" id="sb-parts">${JSON.stringify({ own: name, rows: parts.map((p) => ({ ...p, doc: name, docTitle: title })) }).replace(/</g, "\\u003c")}</script>\n`;
  const html = `<!doctype html>\n<html lang="ru">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>${STYLE}</style>\n</head>\n<body>\n<header><h1>${esc(title)}</h1>${about}</header>\n${above}${blocks}${below}${data}</body>\n</html>\n`;
  return { title, html, parts };
}
