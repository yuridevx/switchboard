// Договор памяти проекта в git: чтения для экрана и сигнал машины о новом коммите ветки.
// Формат записи, проверку и текст сообщения памяти знает проект памяти (@memory/core); здесь — только то, что ходит между частями флота.
import { Callsign, Empty, request, z } from "../define.ts";
import { Repo } from "./github.ts";

/* ===== Слова о записи: ими говорят служба, машина и экран ===== */

/** Место p лежит в месте at или ниже. */
export const under = (at: string, p: string) => !at || p === at || p.startsWith(`${at}/`);

const WORDS: Record<string, string> = { "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*" }, shapes = new Map<string, RegExp>();
/** Образец строки шапки. Их десятки, а спрашивают о каждом файле каждого тикета: собирается один раз. */
const shapeOf = (c: string): RegExp => shapes.get(c) ?? shapes.set(c, new RegExp(`^${c.replace(/\*\*\/|\*\*|\*|[^\w/]/g, (x) => WORDS[x] ?? `\\${x}`)}${c.endsWith("/") ? ".*" : ""}$`)).get(c)!;
/** Держит ли запись файл path: code — строки её шапки. Строка — файл, папка или образец: * — в пределах одного имени, ** — на любую глубину. */
export const holds = (code: readonly string[], path: string): boolean => code.some((c) => (c.includes("*") ? shapeOf(c).test(path) : under(c.replace(/\/$/, ""), path)));

/** Имя сайта записей проекта. Имена с этим началом заняты: выкладка папкой на них получает отказ. */
export const DOCS_SITE = "docs-";
export const docsSite = (project: string) => `${DOCS_SITE}${project}`;

/** Строка журнала памяти: что с записью сделали. drew — запись положена; gone — убрана. */
export const LogWhat = z.enum(["drew", "gone"]);
export type LogWhat = z.infer<typeof LogWhat>;
export const LogEntry = z.object({ id: z.string(), at: z.number(), doc: z.string(), who: z.string(), what: LogWhat, text: z.string() });
export type LogEntry = z.infer<typeof LogEntry>;

/** Ссылка записи from: to — «page/имя» или «at/путь»; text — слова пункта, который начат ссылкой на место: кому и что даёт область записи. */
export const Ref = z.object({ from: z.string(), to: z.string(), text: z.string().optional() });
export type Ref = z.infer<typeof Ref>;

/** Скилы сессии — тем же списком, что идёт ей в сообщении памяти: их показывает меню «/» у любого харнеса. Сессия не на памяти — пусто. */
export const memorySkills = request("memory.skills", {
  owner: "host-memory", target: "session", reads: true,
  input: z.object({ to: Callsign }),
  output: z.object({ skills: z.array(z.object({ name: z.string(), about: z.string() })) }),
});

/** Машина отправила в ветку памяти новый коммит. Служба памяти проекта шлёт машинам флота и страницам кадр «изменилось» вида memory —
 *  машины получают ветку, экран перечитывает реестр — и будит роли, которые ждут записей: records — положенные записи (path — файл от корня
 *  репозитория, name — имя записи, kind — вид из шапки), sites — сайты папки проекта, чьи файлы коммит тронул (gone — папки сайта в ветке больше нет).
 *  Ответ: sites — адреса тронутых сайтов; fresh — адрес выдан этим сигналом; why — адреса нет и почему (имя занято, не годится в адрес).
 *  Повтор сигнала о том же коммите событий не даёт. */
export const memoryPushed = request("memory.pushed", {
  owner: "memory", target: "service", machineOnly: true,
  input: z.object({
    repo: Repo, commit: z.string().min(1), project: z.string().min(1), /** кто писал: позывной сессии или человек ~почта */ by: z.string().min(1),
    paths: z.array(z.string()), records: z.array(z.object({ path: z.string(), name: z.string(), kind: z.string() })), sites: z.array(z.object({ name: z.string(), gone: z.boolean().optional() })),
  }),
  output: z.object({ sites: z.array(z.object({ name: z.string(), url: z.string().optional(), fresh: z.boolean().optional(), why: z.string().optional() })) }),
});

/** Правка памяти сессии by в ветку не ушла, а отправить её некому: сессии больше нет, и копия отложена на машине, или она остановлена (stands) и
 *  копия на месте. dir — копия, files — файлы правки. Событие проекту: тикет на доске событий. */
export const memoryUnsent = request("memory.unsent", {
  owner: "memory", target: "service", machineOnly: true,
  input: z.object({ project: z.string().min(1), by: Callsign, dir: z.string().min(1), files: z.array(z.string()).min(1), stands: z.literal(true).optional() }),
  output: Empty,
});

/** Отправить в ветку правку, которая лежит в копии памяти сессии, и дождаться исхода. Просит служба, которая сейчас прочтёт файл из ветки: сессия
 *  правит его и тут же зовёт применение. waits — файлы копии, чьей правки в ветке так и нет, пути от корня репозитория; памяти у сессии нет — пусто. */
export const memorySend = request("memory.send", {
  owner: "host-memory", target: "session", machineOnly: true,
  input: z.object({ to: Callsign }),
  output: z.object({ waits: z.array(z.string()) }),
});

/* ===== Память проекта для экрана: машина читает и пишет свой клон по запросу. Служба реестра и копии текста не держит: любая машина флота
   на связи отвечает одинаково, потому что читает ветку. Спрашивает участник проекта; машины на связи нет — отказ offline. ===== */

/** Запись памяти для экрана: id — имя записи, place — её место (подпапки memory/), kind — вид из шапки, title — имя,
 *  about — описание, page — адрес страницы «место/имя.html», hash и at — коммит и время последней правки файла, rev — сколько
 *  коммитов его правили, drawn — час последней правки страницы, нарисованной сессией рядом (имя.html); нет — её рисует сайт из текста.
 *  code — что из кода держит запись, строками её шапки (holds); news — последнее, что в ней стало иначе: день и слова; fresh — запись о совсем новом.
 *  shared — запись общей папки флота, а не папки проекта: имена записей двух папок могут совпасть. */
export const MemoryDoc = z.object({
  id: z.string(), place: z.string(), kind: z.string(), title: z.string(), about: z.string().nullish(), tags: z.array(z.string()).nullish(),
  page: z.string().nullish(), hash: z.string().nullish(), at: z.number().nullish(), rev: z.number().nullish(), drawn: z.number().optional(), shared: z.boolean().optional(),
  code: z.array(z.string()).optional(), news: z.object({ at: z.number(), text: z.string(), fresh: z.literal(true).optional() }).optional(),
});
export type MemoryDoc = z.infer<typeof MemoryDoc>;
/** Схема, которую одобрил человек: главный рисунок записи doc ведёт место place, а названа page — запись в нём; такой записи нет — её ещё не построили.
 *  at — день, say — куда идём, одной фразой. На одно место и на одну запись — одна: из двух выбрала машина. Кто и что сказал, остаётся в записи: это для сессий. */
export const MemoryAim = z.object({ doc: z.string(), place: z.string(), page: z.string().optional(), at: z.number(), say: z.string() });
export type MemoryAim = z.infer<typeof MemoryAim>;
/** Чтения: о новом коммите ветки говорит служба памяти, а чья папка у проекта и кто в нём — запись проекта у флота; сменилось то или другое —
 *  прочитанное устарело. */
const reading = { owner: "host-memory", target: "project" as const, reads: true, uses: ["memory", "fleet"] };

/** Реестр памяти проекта: записи папки проекта и общей папки флота на нынешней ветке и ссылки записей
 *  (page/имя, at/место); aims — куда идут места и записи проекта; vision — куда идёт он сам, фразой «Направления»; записи нет — поля нет. Отказы: no_memory_dir — у проекта нет адреса папки памяти. */
export const memoryBook = request("memory.book", {
  ...reading,
  input: z.object({ project: z.string().min(1) }),
  output: z.object({ docs: z.array(MemoryDoc), refs: z.array(Ref.extend({ shared: z.boolean().optional() })), aims: z.array(MemoryAim), vision: z.string().optional() }),
});

/** Журнал памяти — история git: record — одной записи, shared — она из общей папки флота; без них — всего проекта, с общей папкой.
 *  Строка: кто (автор коммита), когда, что — drew: запись положена, gone: убрана. Новое сверху; more — сколько коммитов постарше не вошло. */
export const memoryLog = request("memory.log", {
  ...reading,
  input: z.object({ project: z.string().min(1), record: z.string().min(1).optional(), shared: z.boolean().optional() }),
  output: z.object({ log: z.array(LogEntry.extend({ shared: z.boolean().optional() })), more: z.number().int().positive().optional() }),
});

/** Поиск по записям памяти на ветке клона словами человека — правило слов одно на флот (signsOf). found — лучшие первыми: слово в имени важнее слова в описании, в описании —
 *  чем в тексте, редкое — чем частое; line — строка записи, за которую она нашлась. */
export const memoryGrep = request("memory.grep", {
  ...reading,
  input: z.object({ project: z.string().min(1), q: z.string().min(1) }),
  output: z.object({ found: z.array(z.object({ doc: z.string(), shared: z.boolean().optional(), line: z.string() })) }),
});

/** Что получит сессия проекта с этими тегами: сообщение «память целиком» текстом — тем же, что уходит сессии на её первый ход.
 *  Теги не названы — вся память. */
export const memoryText = request("memory.text", {
  ...reading,
  input: z.object({ project: z.string().min(1), tags: z.array(z.string()).optional() }),
  output: z.object({ text: z.string() }),
});
