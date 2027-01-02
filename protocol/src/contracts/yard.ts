// Договор «Верфи» — второй модели проекта, рядом с мастерской (page/d-workshop-lead). Дело держит служба, а не сессия: работник приходит на дело и уходит.
// Цели стоят деревом, как карта; у ветки целей одна ведущая; «готово» — строки до начала работы, на каждую отвечает названный: запрос на слияние,
// проверка, число, другое дело, чужая сессия, человек. Определение — файл yard.json в папке проекта.
import { MachineAddr, Name, request, z } from "../define.ts";
import { NAME_IS } from "../frame.ts";
import { Note } from "./note.ts";
import { Effort } from "./session.ts";
import { WordAt } from "./talk.ts";
import { CompactAt, MeasureDef, PlaceDef, ProjectDef, TagDef, Term, WsWhen } from "./work.ts";
import { shopPath, ticketPath } from "./workshop.ts";

/** Адрес службы «Верфь»: от него идут побудки, задачи и строки-факты. */
export const YARD = ".yard";
/** Имя файла определения: лежит в папке проекта. */
export const YARD_FILE = "yard.json";
/** Верхняя цель — сам проект: имя её в делах, числах и вызовах. */
export const TOP = "project";

/* ===== Номер дела ===== */

/** Номер дела — y12, полный — site-y12: буква отличает его от тикета мастерской. */
export const caseId = (project: string, n: number): string => `${project}-y${n}`;
const FULL = /^(.+)-y([1-9]\d*)$/, SHORT = /^y([1-9]\d*)$/;
/** Номер, как его назвали, — проект и число; короткий — дело проекта, который его назвал: проекта в ответе нет. Не номер дела — undefined. */
export function caseOf(id: string): { project?: string; n: number } | undefined {
  const full = FULL.exec(id), short = SHORT.exec(id);
  return full ? { project: full[1]!, n: Number(full[2]) } : short ? { n: Number(short[1]) } : undefined;
}
/** Дело на странице проекта: полный номер — путь. */
export const casePath = (id: string): string => `${shopPath(id.slice(0, id.lastIndexOf("-y")), "goals")}?d=${id}`;
/** Страница работы по её полному номеру: дела или тикета. */
export const workPath = (id: string): string => (caseOf(id) ? casePath(id) : ticketPath(id));

/* ===== Определение ===== */

/** Чем открыть сессию. Чего не названо — у цели выше, а нет и наверху — у корневой сессии проекта. model — слова семейства или точное имя, как у роли. compact — окно
 *  сжатия постоянной сессии: у ведущей не названо — как у проекта, у руки и приёмщицы — PACK. */
export const SessionDef = z.strictObject({ at: MachineAddr, cwd: z.string().min(1), key: z.string().min(1), model: z.string().min(1), effort: Effort, tags: z.array(z.string()), compact: CompactAt }).partial();
export type SessionDef = z.infer<typeof SessionDef>;
/** Рука или приёмщица цели. name — позывной: она постоянная, одна на все дела цели и берёт их первой, по одному; нет его — приходит на дело и уходит. */
export const HandDef = SessionDef.extend({ name: Name.optional() });
export type HandDef = z.infer<typeof HandDef>;
/** Дешевле всего окно в 240–300 тысяч: разговор растёт на 3,4 тысячи за вызов, и каждый вызов его перечитывает (POE2, 30 дек. – 2 янв.; page/d-yard-first-day). */
export const PACK = 300_000;

const ASK = new RegExp(`^(?:pr|human|session(?::([a-z0-9][\\w.-]*)/(.+))?|check:(${NAME_IS})|number:(${NAME_IS})(?:/(.+))?|((?:${NAME_IS}-)?y[1-9]\\d*))$`);
/** Кто отвечает на строку «готово»: pr — запросы и коммиты, названные в деле; check:имя — проверка проекта; number:имя — число книги, у числа со
 *  многими предметами — number:имя/предмет; номер дела — оно само; session — чужая сессия на модели приёмки, session:ключ/слова — на этой; human. */
export type Asker = { kind: "pr" | "human" } | { kind: "session"; key?: string; model?: string } | { kind: "check"; name: string } | { kind: "number"; name: string; part?: string } | { kind: "case"; id: string };
export function askerOf(ask: string): Asker {
  const m = ASK.exec(ask);
  if (!m) throw new Error(`не ответчик: ${ask}`);
  if (m[6]) return { kind: "case", id: m[6] };
  if (m[4]) return { kind: "number", name: m[4], ...(m[5] ? { part: m[5] } : {}) };
  if (m[3]) return { kind: "check", name: m[3] };
  return ask === "pr" || ask === "human" ? { kind: ask } : { kind: "session", ...(m[1] ? { key: m[1], model: m[2]! } : {}) };
}
/** Строка «готово»: условие словами и тот, кто на неё отвечает. plan — строка замысла: её спрашивают раньше работы; code — действует, когда в деле названа правка; only — у своей строки дела:
 *  строки целей к нему не прибавляются, принимают по своим. */
export const ReadyLine = z.strictObject({ text: z.string().min(1), ask: z.string().regex(ASK, "ask — кто ответит: pr, check:имя, number:имя, номер дела (y12), session, session:ключ/модель или human"), plan: z.literal(true).optional(), code: z.literal(true).optional(), only: z.literal(true).optional() });
export type ReadyLine = z.infer<typeof ReadyLine>;

/** Сроки: чего не названо — у цели выше, наверху — PACE. size не наследуется: место нужно у цели и у каждой выше. */
export const Pace = z.strictObject({
  /** молчит столько — работник уходит; столько же после слов человека сессию не будят */
  quiet: Term,
  /** сводка ведущей не чаще; повтор вопроса, у которого своего шага нет */
  beat: Term,
  /** сколько терпим «рано» и молчание, прежде чем сказать выше */
  early: Term,
  /** присмотр после «готово»; 0 — повторяющееся: ушло снова — новое дело */
  watch: z.union([Term, z.literal(0)]),
  /** столько «нет» на одну строку — и решает ведущая */
  rounds: z.number().int().min(1),
  /** сколько рук разом у цели со всем, что под ней; 0 — задач не давать */
  size: z.number().int().min(0),
  /** число книги: пока оно вне своей цели, новых работниц и приёмщиц здесь и под ней не открывают — машина занята. Не снято — открывают */
  load: Name,
}).partial();
export type Pace = z.infer<typeof Pace>;
/** Общие сроки: замеры — page/d-workshop-lead. */
export const PACE = { quiet: "1h", beat: "30m", early: "24h", watch: "3d", rounds: 3 } as const satisfies Pace;
/** Рук разом: у цели и у всего проекта. */
export const SIZE = 4, SIZE_ALL = 8;

/** Что у цели: чем открыть работника и чужую сессию, строки, которые проверяют всегда, сроки и адрес для событий снаружи. */
const GoalDef = { worker: HandDef.optional(), judge: HandDef.optional(), ready: z.array(ReadyLine.omit({ only: true })).optional(), pace: Pace.optional(), hook: Name.optional() };
/** Тег: метка памяти, а с местом, ведущей, числом или строками — цель. place — адрес карты любой глубины; lead — своя ведущая ветки: имя тега — её
 *  позывной, чего в нём не названо — у worker. Порядок тегов — порядок соседних целей. */
export const YardTag = TagDef.extend({ ...GoalDef, place: z.string().min(1).optional(), lead: SessionDef.optional() });
export type YardTag = z.infer<typeof YardTag>;
/** Число: чья цель (без tag — справочное) и где чинят; main — главное у своей цели. each — одно и то же у многих: мера отдаёт строки «значение, предмет», цель —
 *  у каждого, само число — сколько дотянули. urgent — сторож: красный берёт руку первым. */
export const YardNumber = MeasureDef.extend({ tag: z.string().min(1).optional(), place: z.string().min(1).optional(), each: z.literal(true).optional(), urgent: z.literal(true).optional() });
export type YardNumber = z.infer<typeof YardNumber>;
/** Определение Верфи. Свои поля GoalDef — у верхней цели, самого проекта: её ведёт корневая сессия. Обязателен один project. */
export const YardDef = z.strictObject({ ...ProjectDef, places: z.array(PlaceDef.omit({ owner: true })).default([]), ...GoalDef, tags: z.array(YardTag).default([]), numbers: z.record(Name, YardNumber).default({}) });
export type YardDef = z.infer<typeof YardDef>;

/* ===== Дело ===== */

/** Ответ на строку «готово». */
export const YardWord = z.enum(["yes", "no", "early"]);
export type YardWord = z.infer<typeof YardWord>;
/** Чем кончилось дело: сделано, снято, дубль. */
export const YardEnd = z.enum(["done", "dropped", "dup"]);
export type YardEnd = z.infer<typeof YardEnd>;
/** Что с делом сейчас: его делают, оно ждёт ответа, своей очереди за рукой, ведущую, человека, стоит под присмотром, кончено. */
export const YardState = z.enum(["go", "wait", "next", "stuck", "you", "watch", "over"]);
export type YardState = z.infer<typeof YardState>;
/** Ступень: замысел, работа, приёмка, присмотр. */
export const YardStage = z.enum(["plan", "work", "judge", "watch"]);
export type YardStage = z.infer<typeof YardStage>;

/** Строка дела: tag — у поручения её нет; step — что сейчас, словами; who — чьими руками; asker — кто поручил или спросил; queue — место в очереди за рукой. */
export const YardRow = z.object({
  id: z.string(), tag: z.string().optional(), title: z.string(), state: YardState, stage: YardStage.optional(), step: z.string(), who: z.string().optional(), asker: z.string().optional(),
  urgent: z.boolean().optional(), since: z.number(), moved: z.number(), till: z.number().optional(), queue: z.number().optional(), end: YardEnd.optional(), place: z.string().optional(),
  /** чьи ещё цели его ждут: их число или место в его «готово» */
  also: z.array(z.string()).optional(),
  /** есть ступень замысла: его принимают раньше работы */
  plan: z.literal(true).optional(),
});
export type YardRow = z.infer<typeof YardRow>;
/** Строка «готово» с ответом; from — чья она: тег цели, у своей строки дела поля нет. */
export const YardLine = ReadyLine.extend({ word: YardWord.optional(), note: z.string().optional(), at: z.number().optional(), from: z.string().optional() });
/** Задача дела: замысел, работа, приёмка строки, вопрос человеку. question — номер вопроса: его называет ответ. end — чем кончилась: сделано, «нет», без решения. */
export const YardTask = z.object({ kind: z.enum(["plan", "do", "judge", "ask"]), question: z.number().optional(), who: z.string().optional(), text: z.string(), at: z.number(), till: z.number().optional(), or: z.string().optional(), options: z.array(z.string()).optional(), end: z.enum(["done", "no", "lost"]).optional(), over: z.number().optional(), line: z.string().optional() });
export type YardTask = z.infer<typeof YardTask>;
/** Дело целиком. was — номер тикета, которым оно было до переезда. */
export const YardCase = YardRow.extend({
  gist: z.string(), by: z.string(), was: z.string().optional(), links: z.array(z.string()), machine: z.string().optional(), ready: z.array(YardLine), tasks: z.array(YardTask), lines: z.array(z.object({ at: z.number(), by: z.string(), text: z.string(), sys: z.boolean().optional() })), pace: Pace.optional(),
});
export type YardCase = z.infer<typeof YardCase>;

/* ===== Цель ===== */

/** Что с целью: взята; чинят; стоит — ждут ведущую; idle — вне меры, а у неё и под ней нет ни дел, ни чисел в очереди; ждёт очереди; на паузе — рук ей не дают; без числа. */
export const GoalState = z.enum(["won", "go", "stands", "idle", "waits", "paused", "blank"]);
export type GoalState = z.infer<typeof GoalState>;
/** Клетка: число цели tag о месте place — чем она держится; from — чьё это место, когда оно цель. */
export const YardCell = z.object({ number: z.string(), title: z.string(), tag: z.string(), place: z.string().optional(), from: z.string().optional(), value: z.number().optional(), at: z.number().optional(), goal: z.string(), out: z.boolean().optional(), urgent: z.boolean().optional(), case: z.string().optional() });
export type YardCell = z.infer<typeof YardCell>;
/** Цель для страницы: up — цель выше, lead — позывной своей ведущей, value и goal — главное число, parts — предметы числа с each, queue — место в очереди за
 *  рукой; hands и cases — открытое в ней самой. rules — что названо у неё самой: кто делает и принимает, что проверяют всегда, сроки. */
export const YardGoal = z.object({
  tag: z.string(), title: z.string(), about: z.string().optional(), place: z.string().optional(), up: z.string().optional(), state: GoalState, number: z.string().optional(), what: z.string().optional(), value: z.number().optional(), at: z.number().optional(), goal: z.string().optional(),
  parts: z.array(z.object({ key: z.string(), value: z.number(), out: z.boolean().optional(), case: z.string().optional() })).optional(),
  lead: z.string().optional(), hands: z.number(), cases: z.number(), queue: z.number().optional(), /** число, из-за которого новых сессий здесь не открывают */ load: z.string().optional(),
  /** нагрузка ведущей: сколько раз за сутки ей было что решать и с какого часа ждёт её самый старый вопрос */
  day: z.number().optional(), waits: z.number().optional(),
  rules: z.object({ worker: HandDef.optional(), judge: HandDef.optional(), ready: z.array(z.string()).optional(), pace: Pace.optional() }).optional(),
});
export type YardGoal = z.infer<typeof YardGoal>;

/** Вопрос человеку: question — его номер, ответ — на него; text — о чём, options — варианты, or — что сделают без ответа; accept — это приёмка: «да» или «нет» со словами; said — что он уже сказал,
 *  не ответив: молчание такой вопрос не решит. */
export const YardAsk = YardRow.extend({ question: z.number(), text: z.string(), options: z.array(z.string()).optional(), or: z.string().optional(), accept: z.literal(true).optional(), said: z.string().optional() });
export type YardAsk = z.infer<typeof YardAsk>;

/** Цель одной строкой: hands, cases и day — рук, открытых дел и сделанных за сутки у неё со всем, что под ней. */
const GoalBrief = z.object({ tag: z.string(), title: z.string(), number: z.string().optional(), state: GoalState, hands: z.number().optional(), cases: z.number().optional(), day: z.number().optional(), lead: z.string().optional() });
export type GoalBrief = z.infer<typeof GoalBrief>;
/** moved — у найденного по словам: ищут и среди законченных; step нет только в полном списке. */
const CaseBrief = YardRow.pick({ id: true, tag: true, title: true, state: true, step: true, who: true, asker: true, urgent: true, till: true }).partial({ step: true }).extend({ moved: z.number().optional() });

export const yardGet = request("yard.get", {
  owner: "yard", target: "service", atHand: true, reads: true, hidden: ["page"], long: { list: "cases" },
  tool: "Работа проекта на Верфи: цели и дела. Без полей — mine: твои открытые задачи; goals: чем заняты и что следующее по порядку, прочее — счётом. tag — одна цель: её число, чем держится (cells), цели под ней, дела; project — весь проект. ticket — дело: «готово» с ответами, задачи, хронология; длинное — свежим концом, с full: true — всё; и прежний тикет — w41. find — слова, и у законченных. full — все открытые дела строками, с tag — его ветки; cut — вошло не всё: дальше full: номер последнего. Бери перед работой: не делают ли это уже.",
  example: { tag: "sekhema" },
  /** full — с ticket: дело со всей историей прежнего тикета; без него — открытые дела по порядку номеров, номер — только те, что после него. page — ответ для страницы: все цели и открытые дела */
  input: z.object({ project: z.string().optional(), tag: z.string().optional(), ticket: z.string().optional(), find: z.string().min(1).optional(), full: z.union([z.literal(true), z.string()]).optional(), page: z.literal(true).optional() }),
  output: z.object({
    mine: z.array(CaseBrief).optional(), goals: z.array(GoalBrief).optional(), cells: z.array(YardCell).optional(), cases: z.array(CaseBrief).optional(), /** конец cases не вошёл в ход модели */ cut: z.boolean().optional(), more: z.string().optional(), case: YardCase.optional(),
    page: z.object({ goals: z.array(YardGoal), cells: z.array(YardCell), cases: z.array(YardRow), asks: z.array(YardAsk), at: z.number(), commit: z.string() }).optional(),
  }),
});

export const YardDo = z.enum(["case", "task", "done", "say", "edit", "drop"]);
export type YardDo = z.infer<typeof YardDo>;
export const yardDo = request("yard.do", {
  owner: "yard", target: "service", atHand: true,
  tool: "Действие на Верфи — do; ticket — номер дела или поручения (y12). case — завести дело: tag — чья цель (не знаешь — не называй), title (что болит, просто), gist (что и зачем, без «как»), ready — строки «готово»: [{text, ask}], ask — кто ответит: pr, check:имя, number:имя, y12, session (чужая сессия), human; only: true — без строк цели, мелкому; place — где чинят, to — кто делает (нет — придёт работник), in — отложить. В ответе similar: тот же случай — строка туда, своё сними (drop, into). task — дать задачу: с ticket — в деле: to — кому, и себе; без него — поручение: to, title, gist — ответ вернётся тебе; to: \"human\" — вопрос человеку, целиком: прежний он заменит; options, in и or — что сделаешь без ответа; себе (to — свой позывной) — ожидание: in, or, when. done — сдать свою задачу: line — что вышло, links — правка: владелец/репозиторий#номер или владелец/репозиторий@коммит, правки не было — []; не выходит или не принимаешь — no: true, line — почему. Ответ человека — word и question, номер вопроса из yard_get; он принял дело целиком — all: true. say — строка в дело; с in и or — срок задаче: в час or придёт той, у кого она; when: {run, every} — команда на твоей машине до 90 с, раз в every, не чаще 1m: код 0 — придёт раньше, 75 — «рано». edit — переписать title, gist, ready, tag, place, links, pace, in, urgent. drop — снять: line — почему; into — дубль этого. Править, снять и передать можно любое дело: line — почему, услышат занятые им и ведущая. word: {text} — начало слов человека, session — если сказал не тебе. notes — замечания, запись прошла.",
  example: { do: "done", ticket: "y12", line: "Герой обходит столб: 40 проходов из 40", links: ["acme/bot#418"] },
  input: z.object({
    do: YardDo, project: z.string().optional(), ticket: z.string().optional(), tag: z.string().optional(), title: z.string().min(1).optional(), gist: z.string().optional(), ready: z.array(ReadyLine).optional(), place: z.string().optional(),
    links: z.array(z.string().min(1)).optional(), to: z.string().min(1).optional(), line: z.string().min(1).optional(), no: z.boolean().optional(), question: z.number().int().optional(), all: z.boolean().optional(), machine: z.string().optional(),
    in: Term.optional(), or: z.string().min(1).optional(), when: WsWhen.omit({ for: true }).strip().optional(), options: z.array(z.string().min(1)).max(4).optional(), pace: Pace.omit({ size: true, load: true }).optional(), into: z.string().optional(), urgent: z.boolean().optional(), word: WordAt.optional(),
  }),
  output: z.object({ id: z.string(), state: YardState, step: z.string().optional(), said: z.object({ by: z.string(), text: z.string() }).optional(), similar: z.array(CaseBrief).optional(), notes: z.array(Note).optional() }),
});

/** Что переезд сделал или сделает: сколько чего чем станет (returned — поручения, чей ответ уже у давшей), у каких целей, кто ведущая, кто доделает взятое и уйдёт; paused — мастерская стоит на паузе; unsaid — что в ящиках ждало того, кому сказать уже нельзя. */
export const YardMove = z.object({ cases: z.number(), errands: z.number(), questions: z.number(), waits: z.number(), returned: z.number(), events: z.number(), goals: z.record(z.string(), z.number()), leads: z.array(z.string()), leaving: z.array(z.string()), paused: z.boolean().optional(), unsaid: z.array(z.string()).optional() });
export type YardMove = z.infer<typeof YardMove>;
export const yardApply = request("yard.apply", {
  owner: "yard", target: "service",
  tool: "Применить определение Верфи — yard.json в папке проекта твоей памяти: правь там, отправки в git дождётся. Проект ещё на мастерской — ответ plan: что куда ляжет; ничего не пишет. С move: true — переезд: открытые тикеты станут делами с прежним номером рядом, поручения, вопросы и сроки останутся, сессии ролей с именем тега станут ведущими; обратной команды нет. boards: {доска: тег} — чья цель у тикетов доски; не названа — тег с её именем, иначе project. Поля файла — fleet://guide/yard. Ошибка — bad_yard с путём, действует прежнее.",
  example: { move: true },
  input: z.object({ project: z.string().optional(), move: z.literal(true).optional(), boards: z.record(z.string(), z.string()).optional() }),
  /** plan — переезда ещё не было: так он пройдёт; moved — прошёл */
  output: z.object({ commit: z.string(), goals: z.number(), numbers: z.number(), plan: YardMove.optional(), moved: YardMove.optional(), notes: z.array(Note).optional() }),
});
