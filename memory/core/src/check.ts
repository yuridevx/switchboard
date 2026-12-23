// Проверка записи в память — чистая функция: состояние папки «было» (ветка) и «стало» (итог автора после сведения), вправе ли
// он писать и принятое слово человека → принято или отказ с причиной словами, плюс замечания. Диска, сети и часов не знает;
// кто такой автор и как сверено слово человека, решает тот, кто зовёт.
// Замок: закреплённое (🔒 и запись с fixed: whole) меняет только слово человека. Сравниваются слова секции — подписи, пояснения
// и текст без различий в пробелах: перерисовать рисунок, не меняя слов, автор может сам. В замок входят и «чем держится» секции,
// и описание записи, закреплённой целиком: оно — её строка в индексе у всех сессий.
import { layout } from "./layout.ts";
import type { Entry } from "./message.ts";
import { type Note, recordNotes } from "./notes.ts";
import { fixed, keyOf as key, parse, type Section, sectionText, words } from "./record.ts";
import { siteNotes } from "./site.ts";

export type { Note };

/** Очередь на слово человека: ждущих секций в папке не больше, чем он закрепил за неделю, и не меньше этого числа. */
const QUEUE_MIN = 8;
/** За сколько суток считается, сколько секций человек закрепил: по этому числу растёт предел очереди на его слово. */
export const QUEUE_DAYS = 7;
/** Предел очереди на слово человека: сколько секций он закрепил за неделю, но не меньше QUEUE_MIN. */
export const queueMax = (agreed: number): number => Math.max(QUEUE_MIN, agreed);

export type Write = {
  /** папка памяти на ветке и итог автора после сведения */
  was: Entry[]; now: Entry[];
  /** все изменённые пути папки между «было» и «стало» — и те, что в состояние не идут: файл вне раскладки, картинка сайта */
  paths: string[];
  /** из них убранные */
  removed: string[];
  /** автор вправе писать память */
  writes: boolean;
  /** запись пришла со словом человека: изменения закреплённого в ней — его слово. Сверено до вызова: ядро ему верит */
  word?: boolean;
  /** словари проекта: виды записей, теги и места; не названы — не сверяются */
  types?: string[]; tags?: string[]; places?: string[];
  /** папка — общая папка флота, а автор — сессия проекта: её файлы получают сессии всех проектов */
  shared?: boolean;
  /** сколько секций этой папки человек закрепил за QUEUE_DAYS суток — предел очереди на его слово растёт с этим числом */
  agreed?: number;
};

/** Секция в исходе проверки: файл, имя (у безымянной — заголовок; у записи, закреплённой целиком, — "") и заголовок. */
export type Mark = { path: string; name: string; title: string; held?: string };

export type Refusal = {
  /** no_writer — автору писать нельзя; conflict — в файле метки несведённой правки; no_head — у записи нет шапки или её полей;
   *  bad_record — запись не читается как запись; whole, fixed_missing, fixed_changed — закреплённое тронуто без слова;
   *  no_word — секция помечена закреплённой без слова человека */
  word: "no_writer" | "conflict" | "no_head" | "bad_record" | "whole" | "fixed_missing" | "fixed_changed" | "no_word";
  why: string;
};

export type Verdict =
  | { ok: false; refusal: Refusal }
  | {
      ok: true; notes: Note[];
      /** закреплено словом человека: новые секции и секции с новыми словами */
      fixed: Mark[];
      /** снято словом человека */
      dropped: Mark[];
      /** ждёт слова: секция появилась или сменила слова */
      asked: Mark[];
      /** закреплённая секция названа нарушенной: новые строки «нарушена» */
      broken: (Mark & { broken: string[] })[];
    };

const WHOLE = "";
/** Файл текста записи, чью страницу держит путь: тот же путь с .md. */
const textOf = (page: string) => page.replace(/\.html$/, ".md");
const say = (l: { path: string; s: Section }[]) => l.map((x) => `«${x.s.title}» (${x.path}${x.s.name ? `#${x.s.name}` : ""})`).join("; ");
const refuse = (word: Refusal["word"], why: string): Verdict => ({ ok: false, refusal: { word, why } });

/** Закреплённое записи по ключам: секции 🔒 — по имени; запись, закреплённая целиком, — одной частью. lock — то, что меняет
 *  только слово человека: слова и «чем держится» секции, у записи целиком — слова и описание из шапки. */
function locks(text: string | undefined): Map<string, Section & { lock: string }> {
  if (text === undefined) return new Map();
  const head = parse(text).head;
  return new Map(fixed(text).map((s) => [head?.whole ? WHOLE : key(s), { ...s, lock: `${words(s)}\n${head?.whole ? head.description : s.held}` }]));
}

export function check(w: Write): Verdict {
  const was = new Map(w.was.map((e) => [e.path, e.text])), now = new Map(w.now.map((e) => [e.path, e.text]));
  const touched = w.now.filter((e) => was.get(e.path) !== e.text), gone = w.was.filter((e) => !now.has(e.path));
  if (!w.paths.length) return { ok: true, notes: [], fixed: [], dropped: [], asked: [], broken: [] };
  // сайт — страницы для людей, в память сессий он не идёт: его собирает любой автор, замечания к страницам идут как у всех
  if (!w.writes && w.paths.some((p) => layout(p).kind !== "site")) return refuse("no_writer", "писать в память проекта на твоей модели нельзя: запись не принята. Новое, что стоит сохранить, назови в ответе строкой «Для памяти: …» — её запишет сильная модель");
  const torn = touched.filter((e) => /^(<{7}|>{7})( |$)/m.test(e.text));
  if (torn.length) return refuse("conflict", `правки не свелись — в файле остались метки несведённой правки (<<<<<<< и >>>>>>>): ${torn.map((e) => e.path).join(", ")}. Открой файл, оставь один текст из двух и убери метки`);

  const isRecord = (e: Entry) => layout(e.path).kind === "record";
  const records = touched.filter(isRecord).map((e) => ({ path: e.path, text: e.text, rec: parse(e.text) }));
  const headless = records.filter((r) => !r.rec.head?.name || !r.rec.head.description || !r.rec.head.type);
  if (headless.length) return refuse("no_head", `у записи нет шапки или её полей: ${headless.map((r) => r.path).join(", ")}. Запись начинается строками между «---»: name, description (одна строка: по ней запись находят в индексе), type, tags`);
  // имя записи — её адрес (page/имя): в папке оно одно
  const twin = records.flatMap((r) => { const name = (layout(r.path) as { name: string }).name, other = w.now.find((e) => e.path !== r.path && isRecord(e) && (layout(e.path) as { name: string }).name === name); return other ? [`${r.path} и ${other.path}`] : []; });
  if (twin.length) return refuse("bad_record", `имя записи уже носит другой файл: ${twin[0]}. Имя записи — её адрес, в папке оно одно: дай записи своё имя файла или дополни ту запись`);
  const odd = w.types ? records.filter((r) => !w.types!.includes(r.rec.head!.type)) : [];
  if (odd.length) return refuse("bad_record", `вида записи нет в словаре проекта: ${odd.map((r) => `${r.rec.head!.type} (${r.path})`).join(", ")}; есть ${w.types!.join(", ") || "ни одного"}`);

  // замок: что закреплено было и стало в каждой тронутой или убранной записи
  type At = { path: string; s: Section; k: string };
  const moved: At[] = [], lost: At[] = [], changed: At[] = [], born: At[] = [], broken: (Mark & { broken: string[] })[] = [];
  const mark = ({ path, s, k }: At): Mark => ({ path, name: k, title: s.title, ...(s.held ? { held: s.held } : {}) });
  for (const path of [...records.map((r) => r.path), ...gone.filter(isRecord).map((e) => e.path)]) {
    const a = locks(was.get(path)), b = locks(now.get(path));
    for (const [k, s] of a) {
      const next = b.get(k);
      if (!next) (k === WHOLE ? moved : lost).push({ path, s, k });
      else if (next.lock !== s.lock) (k === WHOLE ? moved : changed).push({ path, s: next, k });
    }
    for (const [k, s] of b) {
      if (!a.has(k)) born.push({ path, s, k });
      const told = s.broken.join("\n");
      if (told && told !== (a.get(k)?.broken.join("\n") ?? "")) broken.push({ ...mark({ path, s, k }), broken: s.broken });
    }
  }
  if (!w.word) {
    if (moved.length) return refuse("whole", `запись закреплена целиком: ${moved.map((x) => x.path).join(", ")} — её слова и описание меняет только человек. Верни текст; замену предложи отдельной записью — она будет ждать его слова`);
    if (lost.length) return refuse("fixed_missing", `в записи нет закреплённой секции: ${say(lost)}. Верни секцию со знаком 🔒 или предложи замену: новую секцию 🟡 с instead=имя`);
    if (changed.length) return refuse("fixed_changed", `закреплённая секция изменена — её текст или «чем держится» (held): ${say(changed)}. Верни как было (текст в ветке) или предложи замену: новую секцию 🟡 с instead=${key(changed[0]!.s)}`);
    if (born.length) return refuse("no_word", `секция помечена закреплённой (🔒) без слова человека: ${say(born)}. Закрепляет его слово: поставь знак 🟡 — секция будет ждать слова; предлагаешь своё правило — назови в секции два случая, где без него вышла ошибка`);
  }

  // секции со знаком в тронутых записях: что ждёт слова, чем заменяет и есть ли у них текст
  const asked: Mark[] = [], added: Section[] = [];
  for (const r of records) {
    const before = was.get(r.path), old = new Map((before === undefined ? [] : parse(before).sections).filter((s) => s.state === "ask").map((s) => [key(s), s]));
    const held = locks(before);
    for (const s of r.rec.sections.filter((x) => x.state !== "work")) {
      if (s.instead && !held.has(s.instead)) return refuse("bad_record", `закреплённой секции ${s.instead} в записи ${r.path} нет: instead называет секцию, которую «${s.title}» заменит`);
      if (!sectionText(s)) return refuse("bad_record", `у секции «${s.title}» (${r.path}) нет текста: секции со знаком нужны заголовок и содержимое`);
      if (s.state !== "ask") continue;
      const prev = old.get(key(s));
      if (!prev) added.push(s);
      if (!prev || words(prev) !== words(s)) asked.push(mark({ path: r.path, s, k: key(s) }));
    }
  }

  const all = w.now.filter(isRecord).map((e) => ({ path: e.path, text: e.text, place: layout(e.path) as { place: string; name: string } }));
  const known = (dest: string) => (dest.startsWith("page/") ? all.some((r) => r.place.name === dest.slice(5)) : dest === "at/" || all.some((r) => r.place.place === dest.slice(3) || r.place.place.startsWith(`${dest.slice(3)}/`)));
  // файл вне раскладки запись не держит: автор узнаёт, что читатели его не получат
  const notes: Note[] = w.paths.filter((p) => layout(p).kind === "other" && !w.removed.includes(p)).map((path) => ({ sign: "раскладка", path, text: "файл вне раскладки: в индекс и на страницу не попадёт. Запись — memory/место/имя.md, её страница для человека — имя.html рядом, скил — skills/имя/SKILL.md" }));
  if (w.shared) notes.push({ sign: "общая", path: w.paths[0]!, text: `правка в общей папке флота (${w.paths.join(", ")}): её получат сессии всех проектов. Знание своего проекта клади в его папку` });
  for (const r of records) {
    const head = r.rec.head!, place = (layout(r.path) as { place: string }).place;
    // место — папка записи: по нему её ищут; корень памяти — место записей всего проекта
    if (w.places && place && !w.places.includes(place)) notes.push({ sign: "место", path: r.path, text: `места «${place}» в словаре проекта нет: есть ${w.places.join(", ") || "ни одного"} — перенеси запись или добавь место в словарь` });
    if (!head.tags.length) notes.push({ sign: "тег", path: r.path, text: "у записи нет тегов: она идёт в индекс каждой сессии проекта. Знание одной роли — с её тегом (tags в шапке)" });
    notes.push(...recordNotes(r.path, { ...r.rec, head }, {
      otherFixed: all.filter((x) => x.path !== r.path && !parse(x.text).head?.whole).flatMap((x) => fixed(x.text).map((s) => ({ path: x.path, s }))),
      known, strange: w.tags ? head.tags.filter((t) => !w.tags!.includes(t)) : [],
    }));
  }
  for (const e of touched) { const p = layout(e.path); if (p.kind === "page" || (p.kind === "site" && p.page)) notes.push(...siteNotes(e.text, e.path)); }
  // страница записи живёт рядом с её текстом: текста нет — открыть её неоткуда
  for (const e of w.now) if (layout(e.path).kind === "page" && !now.has(textOf(e.path)) && [e.path, textOf(e.path)].some((p) => w.paths.includes(p))) notes.push({ sign: "раскладка", path: e.path, text: `рядом нет записи ${textOf(e.path)}: страницу без текста никто не увидит. Положи запись под этим именем или убери страницу` });
  // очередь на слово — по силам человека: запись, которая сама добавила ждущую секцию сверх предела, узнаёт об этом.
  // Это свойство папки, а не записи: считаются ждущие секции всех записей
  if (added.length) {
    const waits = all.reduce((n, r) => n + parse(r.text).sections.filter((s) => s.state === "ask").length, 0), max = queueMax(w.agreed ?? 0);
    if (waits > max) notes.push({ sign: "очередь", path: records.find((r) => r.rec.sections.includes(added[0]!))!.path, text: `слова человека в проекте ждут ${waits} секций при пределе ${max} (за неделю он закрепил ${w.agreed ?? 0}): столько он не разберёт. На слово неси цель и границы — то, что решает он; из новых секций этой записи (${added.map((s) => `«${s.title}»`).join(", ")}) оставь рабочими остальные: сними с них знак 🟡` });
  }
  // слово человека принято: целиком закреплённая запись с новыми словами — закреплена заново, без записи или пометки — снята
  const stays = (x: At) => locks(now.get(x.path)).has(x.k);
  return {
    ok: true, notes, asked, broken,
    fixed: w.word ? [...born, ...changed, ...moved.filter(stays).map((x) => ({ ...x, s: locks(now.get(x.path)).get(x.k)! }))].map(mark) : [],
    dropped: w.word ? [...lost, ...moved.filter((x) => !stays(x))].map(mark) : [],
  };
}
