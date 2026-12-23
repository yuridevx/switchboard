// Замечания к записи памяти: механика страницы записи и признаки текста. Запись они не останавливают — автор узнаёт о них
// в ответе на свою запись. чьё: код — меры записи документа службы на день переноса, на формате файла .md.
import { pieces } from "./figure.ts";
import { ABOUT_MAX } from "./message.ts";
import type { Head, MemoryRecord, Section } from "./record.ts";

/** Замечание: sign — признак, path — файл, section — блок страницы сайта, если замечание о нём. */
export type Note = { sign: string; text: string; path: string; section?: string };

/** Мера строки, которую человек читает глазами: строка тикета. */
export const LINE_MAX = 150;
/** Мера «текст»: сколько знаков вне рисунка блок страницы несёт без замечания. Подобрана на 134 блоках трёх проектов (срез 2 дек.). */
export const TEXT_MAX = 300;
/** Служебное в видимом тексте: путь к файлу, имя инструмента или внутреннее имя через подчёркивание, номер тикета — человек по
 *  ним не пойдёт. Узнаётся по форме, а не по списку. Путь начинается с границы слова: без неё длинное слово (данные в
 *  странице) разбирается заново с каждой своей буквы — минуты вместо миллисекунд. */
export const SERVICE = /(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w.-]+)+|(?<![\w-])[\w-]+(?:\/[\w.-]+)+\.[a-z]{1,5}(?![\p{L}\d])|(?<![\p{L}\d_])[a-z]+(?:_[a-z]+)+(?![\p{L}\d_])|(?<![\p{L}\d-])(?=[a-z0-9]*[a-z])(?=[a-z0-9]*\d)[a-z0-9]{4,}-w?\d+(?![\p{L}\d-])/u;
/** Ширина колонки записи на странице: рисунок шире — замечание. */
const WIDTH = 760;
const SIGNS: [sign: string, re: RegExp, say: string][] = [
  ["нажим", /(?:^|[^\p{L}])(ВАЖНО|НИКОГДА|ВСЕГДА|ОБЯЗАТЕЛЬНО|ОБЯЗАН[АЫ]?|НЕЛЬЗЯ|КРИТИЧНО|MUST|NEVER|ALWAYS|CRITICAL|IMPORTANT)(?![\p{L}])|!!/u, "скажи ровно и с причиной"],
  ["подпорка", /думай по шагам|шаг за шагом|step by step|не ленись|будь внимател|будь тщател/i, "сильная модель делает это сама"],
];

/** Во сколько раз рисунок ужмётся в поле шириной to: одна цифра после запятой. */
const shrink = (wide: number, to: number) => (wide / to).toFixed(1).replace(".", ",");
const cut = (s: string) => (s.length > 90 ? `${s.slice(0, 90)}…` : s);
/** Цитата в «ёлочках» — чужие слова: разбор, который цитирует нажим, сам нажимом не становится. */
const said = (s: string) => s.replace(/«[^»]*»/g, "");
const ban = (l: string) => /^(?:[-*·]\s*)?(?:не|нельзя|никогда|запрещено)(?![\p{L}])/iu.test(l.trim());

/** Строки текста, как их читает человек: абзац файла — одна строка, пункт списка, заголовок и строка ограды кода — свои. */
function paragraphs(text: string): string[] {
  const out: string[] = [];
  let fence = false, joins = false;
  for (const raw of text.split("\n")) {
    const l = raw.trim(), edge = /^(```|~~~)/.test(l);
    if (edge) fence = !fence;
    if (!l) { joins = false; continue; }
    const own = fence || edge || /^([-*+·|]|\d+[.)]|#{1,6})(\s|$)/.test(l);
    if (joins && !own) out[out.length - 1] += " " + l; else out.push(l);
    joins = !fence && !edge;
  }
  return out;
}

/** Видимые строки секции: у рисунка — пояснения «· …» и подписи. */
const linesOf = (s: Section): string[] => [s.title, ...pieces(s.body).flatMap((p) => (typeof p === "string" ? paragraphs(p) : p.lines.map((l) => l.trim())))].filter(Boolean);

/** Отменяет ли запись base → now правку файла was → text целиком: строки, которые правка положила, в base стоят, а в now их нет; строки, которые она
 *  убрала, вернулись. Так ложится старый текст, записанный поверх свежего. Пустые строки не в счёт. */
export function undoes(edit: { was: string; text: string }, base: string, now: string): boolean {
  const [was, text, had, has] = [edit.was, edit.text, base, now].map((t) => new Set(t.split("\n").map((l) => l.trim()).filter(Boolean))) as [Set<string>, Set<string>, Set<string>, Set<string>];
  const put = [...text].filter((l) => !was.has(l)), cut = [...was].filter((l) => !text.has(l));
  return put.length + cut.length > 0 && put.every((l) => had.has(l) && !has.has(l)) && cut.every((l) => !had.has(l) && has.has(l));
}

/** Что проверка записи знает о папке вокруг записи. */
export type Around = {
  /** есть ли то, на что ведёт ссылка: page/<имя записи> или at/<место> */
  known(dest: string): boolean;
  /** теги записи, которых нет в словаре проекта */
  strange: string[];
};

/** Замечания к записи path. */
export function recordNotes(path: string, rec: MemoryRecord & { head: Head }, o: Around): Note[] {
  const notes: Note[] = [], note = (sign: string, text: string) => notes.push({ sign, text, path });
  const all = [rec.lead, ...rec.sections], names = rec.sections.map((s) => s.name).filter(Boolean);
  for (const name of new Set(names.filter((x, i) => names.indexOf(x) !== i))) note("имя", `имя {#${name}} стоит у двух секций записи: по имени секцию находят ссылки и комментарии — дай второй своё`);
  for (const dest of new Set(all.flatMap((s) => [...s.body.matchAll(/\]\(((?:page|at)\/[^)\s]*)\)/g)].map((m) => m[1]!)))) {
    if (!o.known(dest)) note("ссылка", `${dest} — ${dest.startsWith("page/") ? "такой записи" : "такого места"} нет`);
  }
  for (const f of all.flatMap((s) => pieces(s.body))) if (typeof f !== "string" && f.wide > WIDTH) note("ширина", `рисунок с viewBox шириной ${f.wide}: колонка страницы записи — ${WIDTH}, шире рисунок ужмётся в ${shrink(f.wide, WIDTH)} раза и подписи помельчают. Поставь viewBox шириной не больше ${WIDTH}: блоки, которые не входят рядом, — столбцом`);
  // признак называется один раз, по первому месту
  const work = all.flatMap(linesOf);
  for (const [sign, re, say] of SIGNS) {
    const hit = work.find((l) => re.test(said(l)));
    if (hit) note(sign, `«${cut(hit)}» — ${say}`);
  }
  // три запрета подряд: строки списка или абзацы, которые начинаются с отрицания
  const at = work.findIndex((_, i) => ban(work[i]!) && ban(work[i + 1] ?? "") && ban(work[i + 2] ?? ""));
  if (at >= 0) note("запреты", `три запрета подряд, начиная с «${cut(work[at]!)}» — скажи, что делать`);
  const seen = new Map<string, number>();
  for (const l of work) { const k = l.toLowerCase(); if (k.length >= 40) seen.set(k, (seen.get(k) ?? 0) + 1); }
  const twice = [...seen].find(([, n]) => n > 1);
  if (twice) note("повтор", `фраза стоит дважды: «${cut(twice[0])}» — оставь её в одном месте: читатель ищет разницу между двумя и не находит`);
  const about = rec.head.description.length;
  if (about > ABOUT_MAX) note("описание", `описание записи (description) — ${about} знаков при мере ${ABOUT_MAX}: в индексе и в заметке сессиям оно обрезано. Описание — одна строка, что запись несёт, а не её пересказ`);
  // кавычка открыта и не закрыта: значение встало в индекс вместе с ней
  for (const k of ["name", "description"] as const) if (/^["']/.test(rec.head[k])) note("шапка", `значение ${k} в шапке начинается с кавычки, а закрывающей нет: в индекс строка встала с кавычкой — закрой её или убери`);
  for (const tag of o.strange) note("тег", `тега «${tag}» в словаре проекта нет: по нему запись не достанется ни одной сессии — исправь тег или добавь его в словарь`);
  return notes;
}
