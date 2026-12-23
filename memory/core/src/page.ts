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

/** Тело секции в HTML: текст — markdown, рисунки — как в файле. */
const body = (text: string) => pieces(text).map((p) => (typeof p === "string" ? (p.trim() ? marked.parse(p, { async: false }) : "") : p.src + "\n")).join("");

/** Страница записи из текста её файла. Секции со знаком (🟡 ждёт слова, 🔒 закреплена) — блоки страницы по порядку файла; над ними —
 *  начало записи до первой секции, открытым: общая схема стоит сверху. Рабочие секции — ниже и свёрнуты: человек смотрит то, что решает он.
 *  В карточке одной секции и в миниатюре начала нет. У записи без секций со знаком рабочий текст и есть страница — он развёрнут.
 *  Запись, закреплённая целиком, — один блок с именем записи. name — имя записи из её пути: заголовок, когда шапка его не называет;
 *  css — адрес стиля страниц у того, кто её отдаёт: страница из текста помечена классом plain — рисунку в ней цвета даёт стиль. */
export function page(text: string, name: string, css: string): Page {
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
  const below = !work ? "" : blocks ? `<details class="work">\n<summary>Рабочий текст</summary>\n${work}</details>\n` : `<section>\n${work}</section>\n`;
  const about = rec.head?.description ? `<p>${esc(rec.head.description)}</p>` : "";
  // данные частей — в форме, которую панель ждёт от ответа о частях: строки с именем записи и own — запись самой страницы
  const data = !parts.length ? "" : `<script type="application/json" id="sb-parts">${JSON.stringify({ own: name, rows: parts.map((p) => ({ ...p, doc: name, docTitle: title })) }).replace(/</g, "\\u003c")}</script>\n`;
  const html = `<!doctype html>\n<html lang="ru" class="plain">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<link rel="stylesheet" href="${esc(css)}">\n</head>\n<body>\n<header><h1>${esc(title)}</h1>${about}</header>\n${above}${blocks}${below}${data}</body>\n</html>\n`;
  return { title, html, parts };
}
