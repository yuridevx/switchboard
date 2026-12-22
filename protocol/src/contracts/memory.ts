// Договор памяти проекта в git: слово человека для записи памяти, сверка слова по ссылке и сигнал машины о новом коммите ветки.
// Формат записи, проверку и текст сообщения памяти знает проект памяти (@memory/core); здесь — только то, что ходит между частями флота.
import { Callsign, MachineAddr, Person, request, z } from "../define.ts";
import { Entity, Found, LogEntry, Part, Ref, Say, WordAt } from "./docs.ts";
import { Repo } from "./services.ts";

/** Адрес службы памяти проекта: от него идут события памяти и запросы машине; запросы экрана и слово человека машина принимает
 *  только от него — он сверил участие в проекте. */
export const MEMORY = ".memory";

/** Принятое слово человека: кто сказал, его слова дословно и где они сказаны — сессия и номер его сообщения в её разговоре. */
export const Said = z.object({ who: z.string(), words: z.string(), at: WordAt.optional() });
export type Said = z.infer<typeof Said>;

/** Следующая запись памяти в этом ходе идёт по слову человека. Без ссылки — его сообщение взято в идущий ход (сверяет машина);
 *  at: session и id — его сообщение в разговоре другой сессии проекта (сверяет служба по истории флота). Слова в коммит берёт машина
 *  из сверенного сообщения. Слова нет или ссылка не сошлась — отказ no_word. */
/** Скилы сессии — тем же списком, что идёт ей в сообщении памяти: их показывает меню «/» у любого харнеса. */
export const memorySkills = request("memory.skills", {
  owner: "host-memory", target: "session", reads: true,
  input: z.object({ to: Callsign }),
  output: z.object({ skills: z.array(z.object({ name: z.string(), about: z.string() })) }),
});

export const memoryWord = request("memory.word", {
  owner: "host-memory", target: "session",
  tool: "Назвать слово человека для записи памяти: записи памяти до конца этого хода идут по его слову. Бери перед правкой закреплённого (секция 🔒, запись fixed: whole), когда человек сам сказал её сделать, чтобы закрепить секцию, которой он сказал «да», и перед предложением (секция 🟡), которое пишешь с его слов: у него будет видно, с чьих оно слов. Без слова правка закреплённого получает отказ. to — твой позывной. Больше ничего — его сообщение взято в этот ход. Сказал он другой сессии проекта — at: {session, id}: её позывной и номер его сообщения в её разговоре (поле id входящей записи в session_history). Ответ: who и words — кто и что сказал; они дословно встанут в коммит. Отказы: no_word — сообщения человека в этом ходе нет или ссылка не сошлась с историей: предложи замену секцией 🟡 — она будет ждать слова; no_memory — сессия не на памяти проекта.",
  example: { to: "design@server" },
  input: z.object({ to: Callsign, at: WordAt.optional() }),
  output: Said,
});

/** Сверка слова человека по ссылке на его сообщение: запись разговора сессии session с номером id в истории флота, сессия — в проекте
 *  project. Кто и что сказал — из записи. Не сошлось — отказ no_word. Зовёт машина, которая судит запись. */
export const talkWord = request("talk.word", {
  owner: "analytics", target: "service", machineOnly: true, reads: true,
  input: z.object({ project: z.string().min(1), at: WordAt }),
  output: Said,
});

/** Секция в исходе проверки записи: файл (путь от корня репозитория), имя и заголовок. */
const Mark = z.object({ path: z.string(), name: z.string(), title: z.string(), held: z.string().optional() });
/** Машина отправила в ветку памяти новый коммит. Служба памяти проекта шлёт машинам флота и страницам кадр «изменилось» вида memory —
 *  машины получают ветку, экран перечитывает реестр — и делает из исхода проверки записи события проекту: records — положенные записи
 *  (path — файл от корня репозитория, name — имя записи, kind — вид из шапки; у коммита-слова человека пусто: слово меняет знаки секций, а не кладёт запись), sites — сайты папки проекта, чьи файлы коммит тронул
 *  (gone — папки сайта в ветке больше нет), что закреплено и снято словом человека, что ждёт слова, что названо нарушенным.
 *  Ответ: sites — адреса тронутых сайтов; fresh — адрес выдан этим сигналом; why — адреса нет и почему (имя занято, не годится в адрес).
 *  Повтор сигнала о том же коммите событий не даёт. */
export const memoryPushed = request("memory.pushed", {
  owner: "memory", target: "service", machineOnly: true,
  input: z.object({
    repo: Repo, commit: z.string().min(1), base: z.string().min(1), project: z.string().min(1), /** кто писал: позывной сессии или человек ~почта */ by: z.string().min(1), word: Said.optional(),
    paths: z.array(z.string()), records: z.array(z.object({ path: z.string(), name: z.string(), kind: z.string() })), sites: z.array(z.object({ name: z.string(), gone: z.boolean().optional() })),
    fixed: z.array(Mark), dropped: z.array(Mark), asked: z.array(Mark), broken: z.array(Mark.extend({ broken: z.array(z.string()) })),
  }),
  output: z.object({ sites: z.array(z.object({ name: z.string(), url: z.string().optional(), fresh: z.boolean().optional(), why: z.string().optional() })) }),
});

/* ===== Память проекта для экрана: машина читает и пишет свой клон по запросу. Служба реестра и копии текста не держит —
   какую машину спросить, решает она; любая машина флота на связи отвечает одинаково, потому что читает ветку. ===== */

/** Запись памяти в форме документа экрана: id — имя записи, place — её место (подпапки memory/), kind — вид из шапки, title — имя,
 *  about — описание, page — адрес страницы «место/имя.html», hash и at — коммит и время последней правки файла, rev — сколько
 *  коммитов его правили, state — ask: в записи есть секция, которая ждёт слова; bad — закреплённая названа нарушенной.
 *  shared — запись общей папки флота, а не папки проекта: имена записей двух папок могут совпасть. */
export const MemoryDoc = Entity.omit({ kind: true }).extend({ kind: z.string(), shared: z.boolean().optional() });
export type MemoryDoc = z.infer<typeof MemoryDoc>;
/** Секция записи со знаком — в форме части документа: id — «запись#секция» (у записи, закреплённой целиком, — имя записи и whole),
 *  text — заголовок и текст секции строками, state — ask: ждёт слова; у закреплённой — bad: названа нарушенной (note — чем),
 *  ok — держится проверкой held, none — на слове. instead — закреплённая секция, которую ждущая заменит. src — у закреплённой:
 *  кто, когда и какими словами закрепил (из коммита закрепления); у ждущей — кто и когда предложил. Рабочие секции — текст записи, частями не идут. */
export const MemoryPart = Part.extend({ name: z.string(), instead: z.string().optional(), shared: z.boolean().optional() });
export type MemoryPart = z.infer<typeof MemoryPart>;

/* Что спрашивают о памяти проекта — без адресата: машине запрос несёт ещё to, службе — нет (она выбирает машину сама). */
const To = { to: MachineAddr };
const BookIn = z.object({ project: z.string().min(1) });
const LogIn = z.object({ project: z.string().min(1), record: z.string().min(1).optional(), place: z.string().min(1).optional(), shared: z.boolean().optional(), after: z.string().regex(/^[0-9a-f]{40}$/, "after — полный номер коммита: 40 знаков hex").optional() });
const GrepIn = z.object({ project: z.string().min(1), pattern: z.string().min(1), mode: z.enum(["lines", "docs"]).optional() });
const TextIn = z.object({ project: z.string().min(1), tags: z.array(z.string()).optional() });
const SayIn = z.object({
  project: z.string().min(1),
  says: z.array(z.object({ record: z.string().min(1), section: z.string().optional(), /** слово о записи целиком */ whole: z.literal(true).optional(), shared: z.boolean().optional(), word: Say })
    .refine((s) => !(s.section !== undefined && s.whole), "слово — о секции (section) либо о записи целиком (whole), не о том и другом")).min(1),
});

/** Реестр памяти проекта: записи папки проекта и общей папки флота на нынешней ветке, их секции со знаком и ссылки записей
 *  (page/имя, at/место). commit — коммит ветки, с которого реестр прочитан. Отказы: no_memory_dir — у проекта нет адреса папки памяти. */
export const memoryBook = request("memory.book", {
  owner: "host-memory", target: "machine", reads: true,
  input: BookIn.extend(To),
  output: z.object({ commit: z.string(), docs: z.array(MemoryDoc), parts: z.array(MemoryPart), refs: z.array(Ref.extend({ shared: z.boolean().optional() })) }),
});

/** Журнал памяти — история git: record — одной записи; place — записей места и ниже; без них — всего проекта (с общей папкой флота).
 *  shared — запись или место общей папки флота. Строка: кто (автор коммита; у слова человека — он), когда, что — drew: запись положена,
 *  gone: убрана, offer: секция предложена, yes и drop: закреплена и снята словом человека (words — его слова из коммита),
 *  check: закреплённая названа нарушенной (text — чем). Новое сверху. after — коммит, который ты уже видел (его полный номер, 40 знаков hex): только то, что новее;
 *  commit — нынешний коммит ветки; more — сколько коммитов постарше не вошло. */
export const memoryLog = request("memory.log", {
  owner: "host-memory", target: "machine", reads: true,
  input: LogIn.extend(To),
  output: z.object({ log: z.array(LogEntry.extend({ shared: z.boolean().optional() })), commit: z.string(), more: z.number().int().positive().optional() }),
});

/** Поиск по тексту записей памяти на ветке клона: pattern — регулярное выражение JavaScript, регистр не различается (как у doc.grep).
 *  mode: lines — строки файла парой «номер, текст» (по умолчанию), docs — только записи с числом совпавших строк. more — ответ
 *  упёрся в предел: сколько записей и строк не вошло. Отказ: bad_pattern — шаблон не разобран или не уложился в предел времени поиска. */
export const memoryGrep = request("memory.grep", {
  owner: "host-memory", target: "machine", reads: true,
  input: GrepIn.extend(To),
  output: z.object({ found: z.array(Found.extend({ shared: z.boolean().optional() })), more: z.object({ docs: z.number(), hits: z.number() }).optional() }),
});

/** Что получит сессия проекта с этими тегами: сообщение «память целиком» текстом — тем же, что уходит сессии на её первый ход.
 *  Теги не названы — вся память. */
export const memoryText = request("memory.text", {
  owner: "host-memory", target: "machine", reads: true,
  input: TextIn.extend(To),
  output: z.object({ text: z.string(), commit: z.string() }),
});

/** Слово человека с устройства о секциях памяти: yes — ждущая секция закреплена (🟡 → 🔒; секция с instead заменяет прежнюю
 *  закреплённую — та убирается тем же коммитом), drop — ждущая секция убрана, закреплённая снова рабочая (знак снят, текст остаётся);
 *  section не названа — все ждущие секции записи разом. whole — слово о записи целиком: yes закрепляет её (fixed: whole в шапке),
 *  drop отпускает.
 *  Один вызов — один коммит от имени человека: by — он сам, name — его имя для автора коммита; слова — в коммите. Коммит идёт той же
 *  записью в ветку, что у сессии: проверка ядра, сведение, отправка, сигнал. Запрос машина принимает только от службы флота, которая
 *  сверила, что просит устройство человека; сессии и устройству напрямую — отказ no_word. Отказы: no_doc, no_part — записи или
 *  ждущей секции уже нет; conflict, race — запись изменилась и не свелась; отказ проверки ядра — её словом. */
export const memorySay = request("memory.say", {
  owner: "host-memory", target: "machine",
  input: SayIn.extend({ ...To, by: Person, name: z.string().optional() }),
  output: z.object({ commit: z.string() }),
});

/* ===== Память проекта для страницы: те же запросы без машины. Служба памяти проекта сверяет, что спросивший — участник проекта,
   выбирает машину на связи (первой — ту, где живут сессии проекта: клон тёплый) и отдаёт её ответ или отказ как есть.
   Машины на связи нет — отказ no_machine. ===== */
const viaService = { owner: "memory", target: "service" } as const;
export const projectBook = request("memory.project.book", { ...viaService, reads: true, input: BookIn, output: memoryBook.output });
export const projectLog = request("memory.project.log", { ...viaService, reads: true, input: LogIn, output: memoryLog.output });
export const projectGrep = request("memory.project.grep", { ...viaService, reads: true, input: GrepIn, output: memoryGrep.output });
export const projectText = request("memory.project.text", { ...viaService, reads: true, input: TextIn, output: memoryText.output });
/** Слово человека о секциях памяти — с его устройства: служба ставит его почту и передаёт слово машине (memory.say). Сессии — отказ
 *  no_word: она называет слово человека инструментом memory_word. Тикета слово не заводит: закрепление дойдёт до проекта событием из
 *  сигнала о коммите. */
export const projectSay = request("memory.project.say", { ...viaService, input: SayIn, output: memorySay.output });
