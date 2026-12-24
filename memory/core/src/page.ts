// Страница записи для человека: HTML из того же файла .md, который читает сессия. Разбор — parse записи, второго нет; текст секций
// в HTML переводит marked, рисунок секции встаёт на страницу как в файле. Страница несёт разметку, которой ждёт панель страницы:
// секция и начало записи — блоки (data-block) со своим id, на блок ставят комментарий; пояснение узла — data-tip рисунка, как в файле.
import { marked } from "marked";
import { pieces } from "./figure.ts";
import { parse } from "./record.ts";

export type Page = { title: string; html: string };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Тело секции в HTML: текст — markdown, рисунки — как в файле. */
const body = (text: string) => pieces(text).map((p) => (typeof p === "string" ? (p.trim() ? marked.parse(p, { async: false }) : "") : p.src + "\n")).join("");

/** Страница записи из текста её файла: начало записи до первой секции — общая схема стоит сверху, — под ним секции по порядку файла. И то
 *  и другое — блоки: комментарий ставят на любой. В карточке одной секции и в миниатюре начала нет. id блока — имя секции, а без него — её заголовок. name — имя записи из её пути: заголовок,
 *  когда шапка его не называет;
 *  css — адрес стиля страниц у того, кто её отдаёт: страница из текста помечена классом plain — рисунку в ней цвета даёт стиль. */
export function page(text: string, name: string, css: string): Page {
  const rec = parse(text), title = rec.head?.name || name, lead = body(rec.lead.body);
  const blocks = rec.sections.map((s) => `<section data-block id="${esc(s.name || s.title)}">\n<h2>${esc(s.title)}</h2>\n${body(s.body)}</section>\n`).join("");
  const about = rec.head?.description ? `<p>${esc(rec.head.description)}</p>` : "";
  const html = `<!doctype html>\n<html lang="ru" class="plain">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<link rel="stylesheet" href="${esc(css)}">\n</head>\n<body>\n<header><h1>${esc(title)}</h1>${about}</header>\n${lead ? `<div data-block class="lead" id="lead">\n${lead}</div>\n` : ""}${blocks}</body>\n</html>\n`;
  return { title, html };
}
