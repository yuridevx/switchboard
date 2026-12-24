// Проверка записи в память — чистая функция: состояние папки «было» (ветка) и «стало» (итог автора после сведения) и вправе ли он писать →
// принято или отказ с причиной словами, плюс замечания. Диска, сети и часов не знает; кто такой автор, решает тот, кто зовёт.
import { isDirection, layout } from "./layout.ts";
import type { Entry } from "./message.ts";
import { type Note, recordNotes } from "./notes.ts";
import { type MemoryRecord, parse } from "./record.ts";
import { siteNotes } from "./site.ts";

export type { Note };

export type Write = {
  /** папка памяти на ветке и итог автора после сведения */
  was: Entry[]; now: Entry[];
  /** все изменённые пути папки между «было» и «стало» — и те, что в состояние не идут: файл вне раскладки, картинка сайта */
  paths: string[];
  /** из них убранные */
  removed: string[];
  /** автор вправе писать память */
  writes: boolean;
  /** словари проекта: виды записей, теги и места; не названы — не сверяются */
  types?: string[]; tags?: string[]; places?: string[];
  /** папка — общая папка флота, а автор — сессия проекта: её файлы получают сессии всех проектов */
  shared?: boolean;
};

export type Refusal = {
  /** no_writer — автору писать нельзя; conflict — в файле метки несведённой правки; no_head — у записи нет шапки или её полей;
   *  bad_record — запись не читается как запись */
  word: "no_writer" | "conflict" | "no_head" | "bad_record";
  why: string;
};

export type Verdict = { ok: false; refusal: Refusal } | { ok: true; notes: Note[] };

/** Метки несведённой правки, какими их ставит git. */
export const MARKS = /^(<{7}|>{7})( |$)/m;
/** Файл текста записи, чью страницу держит путь: тот же путь с .md. */
const textOf = (page: string) => page.replace(/\.html$/, ".md");
const refuse = (word: Refusal["word"], why: string): Verdict => ({ ok: false, refusal: { word, why } });

export function check(w: Write): Verdict {
  const was = new Map(w.was.map((e) => [e.path, e.text]));
  const touched = w.now.filter((e) => was.get(e.path) !== e.text);
  if (!w.paths.length) return { ok: true, notes: [] };
  // сайт — страницы для людей, в память сессий он не идёт: его собирает любой автор, замечания к страницам идут как у всех
  if (!w.writes && w.paths.some((p) => layout(p).kind !== "site")) return refuse("no_writer", "писать в память проекта на твоей модели нельзя: запись не принята. Новое, что стоит сохранить, назови в ответе строкой «Для памяти: …» — её запишет сильная модель");
  const torn = touched.filter((e) => MARKS.test(e.text));
  if (torn.length) return refuse("conflict", `правки не свелись — в файле остались метки несведённой правки (<<<<<<< и >>>>>>>): ${torn.map((e) => e.path).join(", ")}. Открой файл, оставь один текст из двух и убери метки`);

  const isRecord = (e: Entry) => layout(e.path).kind === "record";
  const records = touched.filter(isRecord).map((e) => ({ path: e.path, rec: parse(e.text) }));
  const headless = records.filter((r) => !r.rec.head?.name || !r.rec.head.description || !r.rec.head.type);
  if (headless.length) return refuse("no_head", `у записи нет шапки или её полей: ${headless.map((r) => r.path).join(", ")}. Запись начинается строками между «---»: name, description (одна строка: по ней запись находят в индексе), type, tags`);
  // имя записи — её адрес (page/имя): в папке оно одно
  const twin = records.flatMap((r) => { const name = (layout(r.path) as { name: string }).name, other = w.now.find((e) => e.path !== r.path && isRecord(e) && (layout(e.path) as { name: string }).name === name); return other ? [`${r.path} и ${other.path}`] : []; });
  if (twin.length) return refuse("bad_record", `имя записи уже носит другой файл: ${twin[0]}. Имя записи — её адрес, в папке оно одно: дай записи своё имя файла или дополни ту запись`);
  const odd = w.types ? records.filter((r) => !w.types!.includes(r.rec.head!.type)) : [];
  if (odd.length) return refuse("bad_record", `вида записи нет в словаре проекта: ${odd.map((r) => `${r.rec.head!.type} (${r.path})`).join(", ")}; есть ${w.types!.join(", ") || "ни одного"}`);

  const all = w.now.filter(isRecord).map((e) => layout(e.path) as { place: string; name: string });
  const known = (dest: string) => (dest.startsWith("page/") ? all.some((r) => r.name === dest.slice(5)) : dest === "at/" || all.some((r) => r.place === dest.slice(3) || r.place.startsWith(`${dest.slice(3)}/`)));
  // главный рисунок записи — первый на её странице, svg или из блоков, а страницы нет — в тексте
  const drawn = (path: string) => w.now.some((e) => textOf(e.path) === path && /<svg[\s>]|\sdata-pic[\s=>]/.test(e.text));
  // текст вне раскладки могли принять за запись: автор узнаёт, что читатели его не получат. Данные и скрипты проекта (меры, рубежи) записью не бывают
  const notes: Note[] = w.paths.filter((p) => layout(p).kind === "other" && /\.(md|html)$/i.test(p) && !w.removed.includes(p)).map((path) => ({ sign: "раскладка", path, text: "файл вне раскладки: в индекс и на страницу не попадёт. Запись — memory/место/имя.md, её страница для человека — имя.html рядом, скил — skills/имя/SKILL.md" }));
  if (w.shared) notes.push({ sign: "общая", path: w.paths[0]!, text: `правка в общей папке флота (${w.paths.join(", ")}): её получат сессии всех проектов. Знание своего проекта клади в его папку` });
  for (const r of records) {
    const { place } = layout(r.path) as { place: string };
    const of = (rec: MemoryRecord): Note[] => {
      const { head } = rec, note = (sign: string, text: string): Note => ({ sign, path: r.path, text });
      return head ? [
        // место — папка записи: по нему её ищут; корень памяти — место записей всего проекта
        ...(w.places && place && !w.places.includes(place) ? [note("место", `места «${place}» в словаре проекта нет: есть ${w.places.join(", ") || "ни одного"} — перенеси запись или добавь место в словарь`)] : []),
        ...(!head.tags.length && !isDirection(r.path) ? [note("тег", "у записи нет тегов: она идёт в индекс каждой сессии проекта. Знание одной роли — с её тегом (tags в шапке)")] : []),
        ...(head.news === null ? [note("новое", "строка news в шапке не прочитана, на карте проекта её не будет: нужны день и слова — «news: 2026-12-24 что стало иначе», о совсем новом — «news: 2026-12-24 новое: что это»")] : []),
        ...(head.aim === null ? [note("схема", "строка aim в шапке не прочитана: схемы не будет ни на карте, ни в памяти сессий. Нужны место или запись, день, кто сказал, его слова и фраза, куда идём, — «aim: page/fork 2026-12-24 владелец «ок» Одно нажатие — и копия», о месте — «aim: at/system/work …»")] : []),
        // записи по адресу ещё нет, а место, где она встанет, названо — схему одобрили раньше кода
        ...(head.aim ? [head.aim.place !== undefined ? `at/${head.aim.place}` : `page/${head.aim.page}`].filter((to) => !known(to)).map((to) => note("схема", `строка aim ведёт к ${to}, а ${to.startsWith("page/") ? "такой записи нет. Схема о том, чего ещё нет, называет и место, где оно встанет: «at/место page/имя»" : "такого места нет"}: на карту она не встанет`)) : []),
        ...(head.aim && !drawn(r.path) ? [note("схема", "в шапке строка aim, а рисунка нет ни на странице записи, ни в тексте: показать на карте нечего. Нарисуй схему первым рисунком или убери строку")] : []),
        ...recordNotes(r.path, { ...rec, head }, { known, strange: w.tags ? head.tags.filter((t) => !w.tags!.includes(t)) : [] }),
      ] : [];
    };
    // замечание — тому, кто его принёс: стояло в записи и до этой правки — её автору чинить чужое незачем
    const before = was.get(r.path), stood = new Set(before === undefined ? [] : of(parse(before)).map((n) => n.text));
    notes.push(...of(r.rec).filter((n) => !stood.has(n.text)));
  }
  for (const e of touched) { const p = layout(e.path); if (p.kind === "page" || (p.kind === "site" && p.page)) notes.push(...siteNotes(e.text, e.path)); }
  // страница записи живёт рядом с её текстом: текста нет — открыть её неоткуда
  for (const e of w.now) if (layout(e.path).kind === "page" && !w.now.some((x) => x.path === textOf(e.path)) && [e.path, textOf(e.path)].some((p) => w.paths.includes(p))) notes.push({ sign: "раскладка", path: e.path, text: `рядом нет записи ${textOf(e.path)}: страницу без текста никто не увидит. Положи запись под этим именем или убери страницу` });
  return { ok: true, notes };
}
