// Замечания к записи памяти: механика страницы записи и признаки текста. Запись они не останавливают — автор узнаёт о них
// в ответе на свою запись. чьё: код — меры записи документа службы на день переноса, на формате файла .md.
import { type Figure, pieces } from "./figure.ts";
import { oneLine as flat } from "./markup.ts";
import { ABOUT_MAX } from "./message.ts";
import { type Head, keyOf, type MemoryRecord, type Section, words } from "./record.ts";

/** Замечание: sign — признак, path — файл, section — имя секции (у страницы сайта — блока), если замечание о ней. */
export type Note = { sign: string; text: string; path: string; section?: string };

/** Мера строки, которую человек читает глазами: строка ждущей секции. */
export const LINE_MAX = 150;
/** Мера «текст»: сколько знаков вне рисунка секция несёт без замечания. Подобрана на 134 секциях трёх проектов (срез 2 дек.). */
export const TEXT_MAX = 300;
/** Служебное в видимом тексте: путь к файлу, имя инструмента или внутреннее имя через подчёркивание, номер тикета — человек по
 *  ним не пойдёт. Узнаётся по форме, а не по списку. Путь начинается с границы слова: без неё длинное слово (данные в
 *  странице) разбирается заново с каждой своей буквы — минуты вместо миллисекунд. */
export const SERVICE = /(?:~|\.{1,2})?\/[\w.-]+(?:\/[\w.-]+)+|(?<![\w-])[\w-]+(?:\/[\w.-]+)+\.[a-z]{1,5}(?![\p{L}\d])|(?<![\p{L}\d_])[a-z]+(?:_[a-z]+)+(?![\p{L}\d_])|(?<![\p{L}\d-])(?=[a-z0-9]*[a-z])(?=[a-z0-9]*\d)[a-z0-9]{4,}-w?\d+(?![\p{L}\d-])/u;
/** Ширина колонки записи на странице: рисунок шире — замечание. */
const WIDTH = 760;
/** Поле карточки разбора на телефоне: секцию, которая ждёт слова, человек проверяет там, и проверяет рисунок, а не текст. */
const CARD = { w: 360, h: 480 };
/** Сколько новых слов пояснение должно добавить к подписям узла, чтобы не быть их повтором. */
const ADDS = 3;
const SIGNS: [sign: string, re: RegExp, say: string][] = [
  ["нажим", /(?:^|[^\p{L}])(ВАЖНО|НИКОГДА|ВСЕГДА|ОБЯЗАТЕЛЬНО|ОБЯЗАН[АЫ]?|НЕЛЬЗЯ|КРИТИЧНО|MUST|NEVER|ALWAYS|CRITICAL|IMPORTANT)(?![\p{L}])|!!/u, "скажи ровно и с причиной"],
  ["подпорка", /думай по шагам|шаг за шагом|step by step|не ленись|будь внимател|будь тщател/i, "сильная модель делает это сама"],
];

/** Во сколько раз рисунок ужмётся в поле шириной to: одна цифра после запятой. */
const shrink = (wide: number, to: number) => (wide / to).toFixed(1).replace(".", ",");
const cut = (s: string) => (s.length > 90 ? `${s.slice(0, 90)}…` : s);
/** Слова строки для сверки подписи с пояснением: буквы и цифры, длиннее двух знаков, без регистра. */
const wordsOf = (s: string) => new Set(s.toLowerCase().match(/[\p{L}\d]{3,}/gu) ?? []);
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

/** Секция в мерах: видимые строки (у рисунка — пояснения «· …» и подписи), рисунки и знаки текста вне рисунка. */
function measure(s: Section): { lines: string[]; figs: Figure[]; out: number } {
  const parts = pieces(s.body), figs = parts.filter((p): p is Figure => typeof p !== "string");
  return {
    lines: parts.flatMap((p) => (typeof p === "string" ? paragraphs(p) : p.lines.map((l) => l.trim()))), figs,
    out: flat(parts.filter((p) => typeof p === "string").join(" ")).length,
  };
}

/** Отменяет ли запись base → now правку файла was → text целиком: строки, которые правка положила, в base стоят, а в now их нет; строки, которые она
 *  убрала, вернулись. Так ложится старый текст, записанный поверх свежего. Пустые строки не в счёт. */
export function undoes(edit: { was: string; text: string }, base: string, now: string): boolean {
  const [was, text, had, has] = [edit.was, edit.text, base, now].map((t) => new Set(t.split("\n").map((l) => l.trim()).filter(Boolean))) as [Set<string>, Set<string>, Set<string>, Set<string>];
  const put = [...text].filter((l) => !was.has(l)), cut = [...was].filter((l) => !text.has(l));
  return put.length + cut.length > 0 && put.every((l) => had.has(l) && !has.has(l)) && cut.every((l) => !had.has(l) && has.has(l));
}

/** Что проверка записи знает о папке вокруг записи. */
export type Around = {
  /** закреплённые секции других записей — для признака «копия» */
  otherFixed: { path: string; s: Section }[];
  /** есть ли то, на что ведёт ссылка: page/<имя записи> или at/<место> */
  known(dest: string): boolean;
  /** теги записи, которых нет в словаре проекта */
  strange: string[];
};

/** Замечания к записи path. Секции, которые ждут слова (🟡), человек читает глазами с телефона: у них меры карточки. */
export function recordNotes(path: string, rec: MemoryRecord & { head: Head }, o: Around): Note[] {
  const notes: Note[] = [], note = (sign: string, text: string, s?: Section) => notes.push({ sign, text, path, ...(s ? { section: keyOf(s) } : {}) });
  const all = [rec.lead, ...rec.sections].map((s) => ({ s, ...measure(s) }));
  const marked = all.filter((x) => x.s.state !== "work"), rest = all.filter((x) => x.s.state === "work");
  const names = rec.sections.map((s) => s.name).filter(Boolean);
  for (const name of new Set(names.filter((x, i) => names.indexOf(x) !== i))) note("имя", `имя {#${name}} стоит у двух секций записи: по имени секцию находят замок и ссылки — дай второй своё`);
  for (const dest of new Set(all.flatMap((x) => [...x.s.body.matchAll(/\]\(((?:page|at)\/[^)\s]*)\)/g)].map((m) => m[1]!)))) {
    if (!o.known(dest)) note("ссылка", `${dest} — ${dest.startsWith("page/") ? "такой записи" : "такого места"} нет`);
  }
  for (const f of all.flatMap((x) => x.figs)) if (f.wide > WIDTH) note("ширина", `рисунок с viewBox шириной ${f.wide}: колонка страницы записи — ${WIDTH}, шире рисунок ужмётся в ${shrink(f.wide, WIDTH)} раза и подписи помельчают. Поставь viewBox шириной не больше ${WIDTH}: блоки, которые не входят рядом, — столбцом`);
  // признак называется у каждой секции со знаком, где он есть: человек видит его у предложения, которое закрепляет;
  // в рабочем тексте записи — один раз, по первому месту
  const text = (x: (typeof all)[number]) => [x.s.title, ...x.lines].filter(Boolean);
  const work = rest.flatMap(text);
  for (const [sign, re, say] of SIGNS) {
    for (const x of marked) if (re.test(said(text(x).join("\n")))) note(sign, `«${cut(flat(text(x).join(" ")))}» — ${say}`, x.s);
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
  for (const x of marked) {
    const dup = o.otherFixed.find((f) => words(f.s) === words(x.s));
    if (dup) note("копия", `те же слова уже закреплены в записи ${dup.path} (секция «${dup.s.title}»): сошлись на ту секцию, а не повторяй`, x.s);
  }
  // дальше — меры секции, которая ждёт слова: человек читает её глазами — заголовок, рисунок, короткие строки
  const asks = all.filter((x) => x.s.state === "ask");
  for (const x of asks) {
    const long = text(x).find((l) => l.length > LINE_MAX);
    if (long) note("длинно", `«${cut(long)}» — строка в ${long.length} знаков при мере ${LINE_MAX}: секцию, которая ждёт слова, человек читает глазами — заголовок, рисунок, короткие строки; подробности — в рабочую секцию`, x.s);
  }
  // служебное — отдельно: в секции, которая ждёт слова, человек читает видимые строки; пояснения узлов (строки «· …») он
  // открывает сам, и агенту они идут текстом — служебному место там или в рабочей секции
  for (const x of asks) {
    for (const l of text(x)) {
      const hit = l.startsWith("· ") ? null : SERVICE.exec(l);
      if (hit) { note("служебное", `«${hit[0]}» в строке «${cut(l)}» — путь, имя инструмента или номер тикета в секции, которая ждёт слова: человек по ним не пойдёт. Перенеси в пояснение узла (data-tip) или в рабочую секцию, в строке оставь человеческое название`, x.s); break; }
    }
  }
  for (const x of asks) {
    const size = `рисуй под поле карточки на телефоне — viewBox не шире ${CARD.w} и не выше ${CARD.h}`;
    const wide = Math.max(0, ...x.figs.map((f) => f.wide)), tall = Math.max(0, ...x.figs.map((f) => f.tall));
    if (!x.figs.length) note("рисунок", `в секции, которая ждёт слова, нет рисунка: человек проверяет рисунок, а не текст — нарисуй её смысл, строки оставь короткими подписями; ${size}`, x.s);
    // замечание называет рисунок, что сделать и зачем: без числа сжатия и предела viewBox его правили реже меры (находка недели памяти, 20 дек.)
    const over = x.figs.filter((f) => f.wide > CARD.w).length;
    if (wide > CARD.w) note("ширина", `${over > 1 ? `рисунков шире ${CARD.w} в секции — ${over}, самый широкий` : "рисунок"} с viewBox шириной ${wide}: секцию, которая ждёт слова, человек проверяет в карточке разбора на телефоне шириной ${CARD.w} — там рисунок ужмётся в ${shrink(wide, CARD.w)} раза и подписи не прочесть. Поставь viewBox шириной не больше ${CARD.w} и высотой не больше ${CARD.h}: блоки, стоявшие рядом, — столбцом`, x.s);
    // пара «рисунок ↔ текст»: человек смотрит рисунок, агент читает подписи и пояснения — расхождение ловит запись, а не человек
    const q = (l: string[]) => l.slice(0, 3).map((c) => `«${cut(c)}»`).join(", ") + (l.length > 3 ? ` и ещё ${l.length - 3}` : "");
    const loose = x.figs.flatMap((f) => f.loose), many = loose.length > 1;
    if (loose.length) note("подпись", `${many ? "подписи" : "подпись"} ${q(loose)} на рисунке — вне узла с пояснением: агент получает ${many ? "их строками" : "её строкой"} без связи, человеку не на что нажать — внеси в узел (элемент с data-tip), к которому ${many ? "они относятся" : "она относится"}, или дай узлу с ${many ? "ними" : "ней"} своё пояснение`, x.s);
    const echo = x.figs.flatMap((f) => f.nodes).map((n) => ({ tip: n.tip, caps: n.caps.join(" ") })).filter((n) => { const had = wordsOf(n.caps); return n.caps && [...wordsOf(n.tip)].filter((w) => !had.has(w)).length < ADDS; });
    for (const e of echo.slice(0, 3)) note("пояснение", `узел с подписью «${cut(e.caps)}» и пояснением «${cut(e.tip)}»: пояснение добавляет к подписи меньше ${ADDS} новых слов — человек, нажав на узел, и агент, читающий пояснение строкой под подписью, не узнают ничего сверх подписи. Допиши в data-tip этого узла то, чего на рисунке не видно, — причину, условие или пример; дописать нечего — убери data-tip`, x.s);
    // рисунок есть, а смысл остался в тексте: человек смотрит рисунок, абзацы рядом он не читает
    const pic = flat(x.figs.flatMap((f) => f.caps).join(" ")).length;
    if (x.figs.length && x.out > TEXT_MAX && x.out > pic) note("текст", `в секции ${x.out} знаков текста вне рисунка при ${pic} на нём и мере ${TEXT_MAX}: человек проверяет рисунок, а не абзацы — перенеси смысл в узлы рисунка и их пояснения, подробности — в рабочую секцию`, x.s);
    if (tall > CARD.h) note("высота", `рисунок высотой ${tall} в секции, которая ждёт слова: ${size}; не входит — раздели секцию или вынеси подробности в рабочую`, x.s);
  }
  const about = rec.head.description.length;
  if (about > ABOUT_MAX) note("описание", `описание записи (description) — ${about} знаков при мере ${ABOUT_MAX}: в индексе и в заметке сессиям оно обрезано. Описание — одна строка, что запись несёт, а не её пересказ`);
  // кавычка открыта и не закрыта: значение встало в индекс вместе с ней
  for (const k of ["name", "description"] as const) if (/^["']/.test(rec.head[k])) note("шапка", `значение ${k} в шапке начинается с кавычки, а закрывающей нет: в индекс строка встала с кавычкой — закрой её или убери`);
  for (const tag of o.strange) note("тег", `тега «${tag}» в словаре проекта нет: по нему запись не достанется ни одной сессии — исправь тег или добавь его в словарь`);
  return notes;
}
