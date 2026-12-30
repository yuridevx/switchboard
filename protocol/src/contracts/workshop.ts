// Договор «Мастерской»: работа проекта лежит на досках, работники берут тикеты сами. Определение — файл workshop.json
// в папке проекта репозитория ролей. Тикет — запись службы из двух частей: людям — заголовок, суть, условие готовности и хронология;
// машинам — свободный текст и ссылки. Исполнителя, очереди, срока, сна и вердикта у тикета нет.
import { Callsign, MachineAddr, Name, Person, request, z } from "../define.ts";
import { CALL_MS, kindOf } from "../frame.ts";
import { Serial } from "../wire.ts";
import { Goal } from "./book.ts";
import { Note } from "./note.ts";
import { atWork, Effort, NAME_FITS, SessionNow, type SessionRow, SessionState, Spec } from "./session.ts";
import { MEMORY_WRITERS } from "./models.ts";
import { SecretName } from "./secrets.ts";
import { WordAt } from "./talk.ts";
import { KindDef, PlaceDef, TagDef } from "./work.ts";

/** Адрес службы «Мастерская»: от него работник роли получает побудку, а тикет — строки-факты. */
export const WORKSHOP = ".workshop";

/** Имя файла определения мастерской: лежит в папке проекта. */
export const WORKSHOP_FILE = "workshop.json";
/** Хозяин доски человека: её разбирает человек, а не роль. */
export const HUMAN = "human";

/* ===== Определение ===== */

/** Срок словами: число и единица — s, m, h или d. */
export const Term = z.string().regex(/^[1-9]\d*[smhd]$/, "срок вида 90s, 20m, 2h или 3d");
const UNIT: Record<string, number> = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** Срок в миллисекундах. */
export const termMs = (t: string): number => Number(t.slice(0, -1)) * UNIT[t.at(-1)!]!;

/** Предел команды: она идёт одним запросом к машине, остаток предела запроса — на доставку и запись. */
export const COMMAND_MS = CALL_MS - 30_000;
/** Команда на машине без модели: bash (на Windows — Git Bash, как у инструмента Bash сессии), её машина at, предел for и папка cwd — без неё
 *  домашняя. Код выхода 0 — «да»; код CHECK_EARLY — «рано»: данных мало, судить нечего; иначе — «нет». */
export const Command = z.strictObject({ at: MachineAddr, run: z.string().min(1), for: Term.refine((t) => termMs(t) <= COMMAND_MS, `предел команды — не больше ${COMMAND_MS / 1000}s`), cwd: z.string().min(1).optional() });
export type Command = z.infer<typeof Command>;
export const CHECK_EARLY = 75;
/** Сколько знаков вывода команды идёт в работу: конец вывода. */
const CHECK_OUT = 4000;
/** Подстановка в команду: {имя} — значение. */
export const fill = (text: string, vars: Record<string, string>): string => Object.entries(vars).reduce((t, [k, v]) => t.replaceAll(`{${k}}`, v), text);
/** Запуск команды — поля запроса shell.run её машине. */
export function checkRun(c: Command) {
  const sec = termMs(c.for) / 1000;
  return { to: c.at, shell: "bash" as const, script: c.run, timeout: sec, wait: sec + 10, ...(c.cwd ? { cwd: c.cwd } : {}) };
}
/** Исход команды по снимку её запуска: pass — «да», text — конец вывода; early — «рано»; fail — слова для работы: чем кончилась и конец вывода. */
export function checkOutcome(c: Pick<Command, "run" | "for">, r: { state: string; code?: number; out?: string }): { word: "pass" | "early" | "fail"; text: string } {
  const out = (r.out ?? "").slice(-CHECK_OUT).trim();
  if (r.state === "done" && r.code === 0) return { word: "pass", text: out };
  return { word: r.code === CHECK_EARLY ? "early" : "fail", text: `проверка «${c.run}» не прошла: ${r.state === "failed" ? `код ${r.code}` : r.state === "timeout" ? `не уложилась в ${c.for}` : r.state}${out ? "\n" + out : ""}` };
}
/** Подключение к базе: вид один — ClickHouse; url — адрес его входа HTTP, key — имя секрета проекта с паролем
 *  пользователя: в файле пароля нет. */
export const ConnectionDef = z.strictObject({ kind: z.literal("clickhouse"), url: z.url(), user: z.string().min(1), key: SecretName });
/** Будильники роли: every — такт расписания (тихий без повода), numbers — числа книги, чей уход от цели будит роль, pr — события
 *  запросов на слияние будят держателя тикета с этим запросом, hook — имя адреса с секретом (адрес выдаёт hook.url), work — события работы
 *  автора, которые будят роль: положена версия документа (doc) или выложен сайт (site); kinds — виды документа; asks ничего не
 *  значит: такой будильник молчит, уберут его из определений — уйдёт и поле. Тикета у такой побудки нет: проверяющий пишет строку в тикет автора или сообщение ему.
 *  Стук будит любую роль. */
export const WakeWork = z.strictObject({ when: z.enum(["doc", "site"]), kinds: z.array(z.string().min(1)).min(1).optional(), asks: z.literal(true).optional() });
export type WakeWork = z.infer<typeof WakeWork>;
/** Подходит ли событие работы автора будильнику. */
export const workFits = (f: WakeWork, e: { when: WakeWork["when"]; kind?: string }): boolean =>
  f.when === e.when && (!f.kinds || (e.kind !== undefined && f.kinds.includes(e.kind))) && !f.asks;
export const WakeDef = z.strictObject({ every: Term.optional(), numbers: z.array(Name).optional(), pr: z.boolean().optional(), hook: Name.optional(), work: z.array(WakeWork).optional() });
/** Роль: слово для людей, обязанности словами, доски, которые она смотрит, будильники и число работников (нет — один); чем открыть её
 *  работников — машина, папка, ключ аккаунтов, модель и теги памяти.
 *  model — слова семейства без чисел версии (opus, gpt astra): работники держатся на последней его модели по каталогу провайдера роли;
 *  точное имя с версией держит эту версию. effort — уровень усилия из уровней этой модели, у линии Antigravity он выбирает модель линии; не назван —
 *  новый работник идёт на уровне новой сессии (effortFresh), а уровень живого мастерская не трогает. */
export const RoleDef = z.strictObject({
  title: z.string().min(1), duties: z.string().min(1), boards: z.array(Name).default([]), wake: WakeDef.optional(), size: z.number().int().min(1).optional(),
  at: MachineAddr, cwd: z.string().min(1), key: z.string().min(1), model: z.string().min(1), effort: Effort.optional(), tags: z.array(z.string()).optional(),
});
export type RoleDef = z.infer<typeof RoleDef>;
/** Документ работника name роли r в проекте project. */
export const openSpec = (name: string, project: string, r: RoleDef): Spec => ({
  name, cwd: r.cwd, project, key: r.key, model: r.model, ...(r.effort ? { effort: r.effort } : {}), ...(r.tags ? { tags: r.tags } : {}), title: r.title,
});
/** Доска: слово для людей, о чём она и хозяин — роль, которая отвечает, чтобы тикеты не старели; у доски человека — human. place — место проекта,
 *  на которое ложатся её тикеты, когда в самом тикете места не видно. */
export const BoardDef = z.strictObject({ title: z.string().min(1), about: z.string().min(1), owner: Name, place: z.string().min(1).optional() });
export type BoardDef = z.infer<typeof BoardDef>;
/** Число книги метрик: роль-хозяин, одна мера, цель, расписание и доска для тикета об уходе от цели. Мера — запрос к подключению from
 *  (query — путь файла запроса от папки определения, measure — имя готовой меры мастерской: запрос к событиям тикетов в истории флота,
 *  без from его считают службы своим доступом к истории;
 *  первая колонка первой строки ответа — значение, пустой ответ и NULL — «рано») либо команда на машине (check: первое слово первой
 *  строки вывода — значение, код 75 — «рано»; вывод — оба потока по порядку: нужен чистый — ошибки уводит сама команда, 2>файл). main — главное число проекта: его называет владелец, оно одно
 *  и в чтении книги стоит первым. params — параметры запроса: {имя:Тип} в его тексте. */
export const NumberDef = z.strictObject({
  title: z.string().min(1), owner: Name, from: Name.optional(), query: z.string().min(1).optional(), measure: Name.optional(), params: z.record(Name, z.string()).optional(),
  check: Command.optional(), goal: Goal, every: Term, board: Name.optional(), main: z.literal(true).optional(),
  /** число говорит, сколько ждёт прода самое старое слитое: по нему книга называет час прода; такое одно, единица цели — ч или дн */
  prod: z.literal(true).optional(),
  /** сколько подряд число пробудет в цели, чтобы считаться вернувшимся; не названо — вернулось первым же снимком в цели */
  hold: Term.optional(),
});
export type NumberDef = z.infer<typeof NumberDef>;
/** Проверка проекта: команда на машине, чьё «да» (код выхода 0) — факт «сделано» у тикета со ссылкой check:имя. title — имя для людей.
 *  В run подставляются {id} — номер тикета и {holder} — позывной держателя. Команду называет определение проекта, а не автор тикета:
 *  слово сессии фактом не становится. every — расписание: открытый тикет со ссылкой система спрашивает сама:
 *  код 0 — «да», тикет закрыт; код 75 — «рано», молча; иначе «нет» — сразу после «рано» это круг: строка в тикет и побудка держателю. */
export const CheckDef = Command.extend({ title: z.string().min(1), every: Term.optional() });
export type CheckDef = z.infer<typeof CheckDef>;
/** Команда срока: идёт на машине держателя, в его папке, раз в every. Код 0 — час пришёл раньше, 75 — «рано», спросят снова; другой — команда
 *  сломана, и об этом держателю тоже говорят сразу. */
export const WsWhen = CheckDef.omit({ at: true, cwd: true, title: true }).extend({ every: Term.refine((t) => termMs(t) >= 60_000, "спрашивают не чаще раза в минуту: every от 1m") });
export type WsWhen = z.infer<typeof WsWhen>;
/** Ссылка тикета на проверку проекта. */
export const checkLink = (name: string): string => `check:${name}`;
/** Определение мастерской проекта. Схема принимает всё; будильники, числа и подключения исполняют свои модули. kinds, places, tags и asks —
 *  словарь документов проекта: его читают службы и страница входом работы проекта; мастерская сверяет по нему только теги ролей. events — имя доски, на которую ложатся события служб проекта
 *  (неушедшая правка памяти, умерший вход аккаунта, комментарии к сайту без адресата): тикет по ключу, хозяина-роль
 *  доски будит новое на ней; не названа — такое событие остаётся строкой журнала. */
export const WorkshopDef = z.strictObject({
  project: Name,
  /** кого звать о новом тикете на доске человека; не назван — всех участников проекта */
  call: z.array(Person).optional(),
  roles: z.record(Name, RoleDef).default({}),
  boards: z.record(Name, BoardDef).default({}),
  /** проверки проекта: тикет ссылается на проверку по имени (check:имя) — её «да» закрывает его «сделано» */
  checks: z.record(Name, CheckDef).default({}),
  events: Name.optional(),
  numbers: z.record(Name, NumberDef).default({}),
  connections: z.record(Name, ConnectionDef).default({}),
  kinds: z.array(KindDef).default([]), places: z.array(PlaceDef).default([]), tags: z.array(TagDef).default([]),
  /** карта проекта: место, чьи части — её области; пустая строка — области — верхние места, но хозяина такой карте не назвать; не названо — карты у проекта нет */
  map: z.string().optional(),
  /** готовые просьбы человеку на экране «Документы» */
  asks: z.array(z.string()).default([]),
  /** кто пишет память проекта: строка — слова семейства модели («gpt astra», «neon»), версия не важна; модель, не подошедшая ни одной
   *  строке, память читает. Не назван — список флота */
  writers: z.array(z.string().min(1)).default(MEMORY_WRITERS),
  /** текст непрерывного режима для сессий проекта — путь файла .md от папки определения; {till} в нём — срок режима, {sheet} — файл сводки.
   *  Не назван — текст флота */
  persist: z.string().min(1).optional(),
  /** окно, по которому сжимаются разговоры сессий Claude Code проекта, токены: само сжатие — на 33 тысячи раньше. Уже окна модели, чаще сжатие.
   *  Не названо — по окну модели. Новый процесс берёт его при запуске, живой работает на прежнем */
  compact: z.number().int().min(200_000).max(1_000_000).optional(),
});
export type WorkshopDef = z.infer<typeof WorkshopDef>;
/** Короткое определение в ответе workshop.get: роли с досками и работниками, доски с хозяевами, имена чисел и подключений. Целое — с full: true. */
export const WorkshopBrief = z.object({
  roles: z.record(Name, RoleDef.pick({ title: true, boards: true, at: true, size: true }).strip()), boards: z.record(Name, BoardDef.pick({ title: true, owner: true }).strip()),
  numbers: z.array(Name), connections: z.array(Name), map: WorkshopDef.shape.map,
});
export const briefDef = (def: WorkshopDef) => WorkshopBrief.parse({ ...def, numbers: Object.keys(def.numbers), connections: Object.keys(def.connections) });
/** Действующее определение проекта — одно правило службам и странице: своё; ни одной доски в нём нет или нет его самого — со встроенной, хозяин
 *  которой человек. Без доски поручение лечь не может, и дочь осталась бы без задачи. Зовётся она, как доска человека в определениях: вопрос
 *  человеку кладут туда же, а своё определение с такой доской примет её тикеты. */
export function actingDef(project: string, own?: WorkshopDef): WorkshopDef {
  const def = own ?? WorkshopDef.parse({ project });
  return Object.keys(def.boards).length ? def : { ...def, boards: { [HUMAN]: { title: "Задачи", about: "Работа проекта", owner: HUMAN } } };
}

/** Имена работников роли: первый зовётся именем роли, второй и следующие — имя-2, имя-3 (до size; нет — один). */
export const roleWorkers = (role: string, size = 1): string[] => [role, ...Array.from({ length: size - 1 }, (_, i) => `${role}-${i + 2}`)];
/** Позывные работников роли: её имена на её машине. */
export const roleSessions = (role: string, r: Pick<RoleDef, "at" | "size">): string[] => roleWorkers(role, r.size).map((name) => `${name}@${r.at.slice(1)}`);
/** Роль сессии по её позывному: сессия — работник роли, если зовётся одним из её имён на её машине. Не работник — undefined. */
export const roleOf = (roles: Record<string, Pick<RoleDef, "at" | "size">>, callsign: string): string | undefined => Object.entries(roles).find(([role, r]) => roleSessions(role, r).includes(callsign))?.[0];

/** Кто работает в мастерской проекта — одно правило службам и странице: работники ролей по порядку определения, за ними сессии вне ролей, которые
 *  держат тикет или говорят с человеком. У роли без единой сессии — строка без сессии. */
export function crewOf(project: string, roles: Record<string, RoleDef>, sessions: SessionRow[], holds: (s: SessionRow) => boolean): Array<{ role?: string; s?: SessionRow }> {
  const at = new Map(sessions.map((s) => [s.callsign, s])), ours = (s?: SessionRow): s is SessionRow => s?.spec?.project === project;
  const staff = Object.entries(roles).flatMap(([role, r]) => { const have = roleSessions(role, r).map((c) => at.get(c)).filter(ours); return have.length ? have.map((s) => ({ role, s })) : [{ role }]; });
  return [...staff, ...sessions.filter((s) => (ours(s) && !!s.spec.human) || holds(s)).filter((s) => !(ours(s) && roleOf(roles, s.callsign))).map((s) => ({ s }))];
}

/** Запрос на слияние в ссылке тикета — полным именем владелец/репозиторий#номер или адресом запроса; ответ — полное имя. Не запрос — undefined. */
export function prOf(link: string): string | undefined {
  const m = /^([A-Za-z0-9-]+\/[\w.-]+)#([1-9]\d*)$/.exec(link) ?? /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[\w.-]+)\/pull\/([1-9]\d*)(?:[/?#].*)?$/.exec(link);
  return m ? `${m[1]}#${m[2]}` : undefined;
}
/** Ссылка тикета: вид того, на что она указывает, и его имя — полное имя запроса на слияние, имя числа книги или проверки;
 *  остальное — номер тикета, как записан. Ожидание в ответе чтения — та же ссылка, у проверки за именем стоит её последний ответ. */
export function linkOf(link: string): { kind: "pr" | "number" | "check" | "ticket"; name: string } {
  const pr = prOf(link), m = /^(number|check):(.*)$/s.exec(link);
  return pr ? { kind: "pr", name: pr } : m ? { kind: m[1] as "number" | "check", name: m[2]! } : { kind: "ticket", name: link };
}

/* ===== Тикет ===== */

/** Состояние тикета: свободен, взят (держатель один), закрыт. */
export const WsState = z.enum(["free", "taken", "closed"]);
export type WsState = z.infer<typeof WsState>;
/** Исход закрытого тикета: сделано, снято, дубль, ложная тревога. */
export const WsOutcome = z.enum(["done", "dropped", "dup", "false"]);
export type WsOutcome = z.infer<typeof WsOutcome>;
export const OUTCOME_WORD: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };
/** Строка хронологии: когда, кто, что; sys — строку написала система (взял, отдал, перенёс, слил, закрыл), а не работник. */
export const WsLine = z.object({ at: z.number(), by: z.string(), text: z.string(), sys: z.boolean().optional() });
export type WsLine = z.infer<typeof WsLine>;
/** Срок тикета: час и что будет сделано, когда он придёт. */
export const WsTerm = z.object({ at: z.number(), or: z.string() });
export type WsTerm = z.infer<typeof WsTerm>;
/** Счёт кусков дела — тикетов из его ссылок: закрытые по исходам, открытые по стопкам; round — открытые куски на повторном круге.
 *  Считается при чтении дела из самих кусков, нигде не хранится; нулей в счёте нет. */
export const WsPieces = z.object({
  done: z.number().optional(), dropped: z.number().optional(), dup: z.number().optional(), false: z.number().optional(),
  ready: z.number().optional(), work: z.number().optional(), wait: z.number().optional(), round: z.array(z.string()).optional(),
  /** номера всех кусков — только у дела: два куска и больше, сам не кусок другого дела и заведён не службой по ключу */
  all: z.array(z.string()).optional(),
});
export type WsPieces = z.infer<typeof WsPieces>;
/** Короткая строка тикета на доске — часть для людей. holder — кто держит сейчас: позывной сессии (по её постоянному номеру) или человек.
 *  since — когда заведён, moved — когда изменился последний раз, мс. key — ключ машинного поста, count — сколько раз пришло его событие.
 *  waits — чего открытый тикет ждёт: запрос на слияние без исхода, открытый тикет, проверка с расписанием, пока она отвечает «рано»; считается
 *  при чтении, ничего не ждёт — поля нет. term — срок тикета: до часа at (мс) он ждёт, в час случится or.
 *  root — у ждущего тикет: номер того, на ком держится цепочка; behind — сколько тикетов ждут этого, прямо и по цепочке, каждый один раз; ноль —
 *  поля нет; stands — с какого часа (мс) стоит тот, кто цепочку держит.
 *  asker — у поручения: позывной сессии, которая дала тикет держателю и сама его примет; passes — сколько было передач. В полном ответе asker есть и у вопроса человеку — кто его спросил: слово
 *  человека такой тикет закрывает; у тикета на его доске asker нет — это дело, его закрывают «сделано». Обычный тикет — полей нет.
 *  pieces — счёт кусков: есть у тикета со ссылками на тикеты.
 *  round — круг тикета в чтении досок: сколько раз его проверка ответила «нет» после «рано» (правка не удержала число); кругов не было — поля нет. */
export const WsRow = z.object({
  id: z.string(), board: z.string(), title: z.string(), state: WsState, holder: z.string().optional(), urgent: z.boolean().optional(),
  since: z.number(), moved: z.number(), outcome: WsOutcome.optional(), key: z.string().optional(), count: z.number().optional(), waits: z.array(z.string()).optional(), term: WsTerm.optional(), root: z.string().optional(), behind: z.number().optional(), stands: z.number().optional(), round: z.number().optional(),
  asker: z.string().optional(), passes: z.number().optional(), pieces: WsPieces.optional(),
  /** в полном ответе: раньше этого часа не кончится — самый поздний из его срока и часов всех, кого он ждёт; у кого-то одного часа нет — нет и у него */
  due: z.number().optional(),
  /** ждёт человека — о чём и кто завёл: ответить можно, не открывая тикет */
  gist: z.string().optional(), by: z.string().optional(),
  /** последнее, что о тикете сказали сессия или человек: у ждущего человека — после постановки, вопрос мог уже решиться; у закрытого дела и у
   *  закрытого с доски человека — чем кончилось и чьими словами. Слова закрытия с путём, номером или хэшем не отдаются: text пуст — слов для человека нет */
  said: WsLine.optional(),
  /** в полном ответе: кто из людей и когда об этом просил — его словом тикет начался. У кусков дела поля нет: просил он дело */
  asked: WsLine.pick({ at: true, by: true }).optional(),
  /** в полном ответе: закрыт слитым запросом — когда тот слит: в проде он только после выкладки */
  merged: z.number().optional(),
  /** в полном ответе: что названо в его части для машин — файлы кода, путём или одним именем, и записи (page/имя). Куда это ложится на карте,
   *  решает страница */
  refs: z.array(z.string()).optional(),
});
export type WsRow = z.infer<typeof WsRow>;
/** Строка тикета сессии: только то, по чему решают, брать ли. term — час срока, мс; board — когда спрошена не одна доска; outcome — у закрытого,
 *  найденного по словам. Прочее — в самом тикете. */
export const WsBrief = WsRow.pick({ id: true, title: true, holder: true, urgent: true, waits: true, behind: true, stands: true, asker: true, outcome: true }).extend({ term: z.number().optional(), board: z.string().optional() });
export type WsBrief = z.infer<typeof WsBrief>;
/** Стопка открытого тикета — одно правило службам и странице: есть открытое ожидание или срок — «ждёт» (wait), взят он или нет; иначе взят —
 *  «в работе» (work); иначе — «можно брать» (ready). */
export type WsPile = "ready" | "work" | "wait";
export const pileOf = (t: Pick<WsRow, "state" | "waits" | "term">): WsPile => (t.waits?.length || t.term ? "wait" : t.state === "taken" ? "work" : "ready");
/** С какого часа тикет стоит, если стоит и сейчас. Доска прочитана раньше, а row, строка сессии держателя, живая: он взялся за дело — тикет уже не
 *  стоит. Держатель ждёт ответа или лимита либо его в картине нет — верно то, что сказала служба. */
export const standsNow = (t: Pick<WsRow, "stands">, row?: Pick<SessionRow, "state" | "background" | "ask" | "wait">): number | undefined => (row && atWork(row) ? undefined : t.stands);
/** Тикет целиком: людям — суть, условие готовности, хронология, факт исхода «сделано»; машинам — свободный текст и ссылки. */
export const WsTicket = WsRow.extend({ by: z.string(), gist: z.string(), ready: z.string(), lines: z.array(WsLine), fact: z.string().optional(), machine: z.string(), links: z.array(z.string()) });
export type WsTicket = z.infer<typeof WsTicket>;
/** Доска с открытыми тикетами: срочные впереди, потом старшие; closed — закрытые по исходам. */
export const WsBoard = z.object({ name: z.string(), title: z.string(), about: z.string(), owner: z.string(), tickets: z.array(WsRow), closed: z.partialRecord(WsOutcome, z.number()), /** в полном ответе — закрытые за двое суток и закрытые куски открытых дел */ ended: z.array(WsRow).optional() });
export type WsBoard = z.infer<typeof WsBoard>;
/** Адрес страницы мастерской проекта; tab — её вкладка. */
export const shopPath = (project: string, tab = ""): string => `/workshop/${project}${tab ? `/${tab}` : ""}`;
/** Адрес страницы тикета; проект назван в самом номере: site-w12. */
export const ticketPath = (id: string): string => shopPath(id.slice(0, id.lastIndexOf("-w")), `t/${id}`);
/** Ждёт ли открытый тикет человека: он на доске человека, и держит его не сессия — взятый ею, как и поручение, её дело. */
export const forHuman = (board: Pick<WsBoard, "owner">, t: { holder?: string | null }): boolean => board.owner === HUMAN && (!t.holder || kindOf(t.holder) === "person");

/** Действие с тикетом: post — завести, add — дописать, edit — переписать, take — взять, give — отдать, move — перенести, merge — слить, close — закрыть,
 *  urgent — срочность. */
export const WsDo = z.enum(["post", "add", "edit", "take", "give", "move", "merge", "close", "urgent"]);
export type WsDo = z.infer<typeof WsDo>;
/** Меры части тикета для людей: заголовок — знаков, суть — строк; строка — LINE_MAX памяти. */
export const WS_TITLE_MAX = 80, WS_GIST_LINES = 3;

export const workshopApply = request("workshop.apply", {
  owner: "workshop", target: "service",
  tool: "Применить определение мастерской: workshop.json в папке проекта твоей памяти: правь там, в git его отправит машина. В файле: roles (title — имя работников: роль и предмет, до " + NAME_FITS + " знаков; duties, boards, at, cwd, key, model, effort, tags, size, wake: {every, numbers, pr, hook, work: [{when: doc | site, kinds, asks}]}), boards (title, about, owner — роль или human), call (кого звать о тикете доски человека), events (доска событий служб), numbers и connections (fleet://guide/workshop), checks (title, at, run, for, every), tags, persist (файл .md — непрерывный режим). Работники ролей открыты и запущены (opened); убранной роли и лишние по size — останавливаются (closed), тикеты свободны. Ошибка — bad_workshop с путём, действует прежнее; доску с тикетами убрать нельзя.",
  example: { project: "site" },
  input: z.object({ project: z.string() }),
  output: z.object({ commit: z.string(), roles: z.number(), boards: z.number(), opened: z.array(z.string()), closed: z.array(z.string()), failed: z.array(z.object({ worker: z.string(), why: z.string() })), notes: z.array(Note).optional() }),
});

/** Пауза мастерской: с какого часа и чья; till и or — до какого часа она обещана и что тогда сделают. Человек с кнопки срока не называет; час
 *  прошёл, а пауза стоит — срок остаётся: видно, что он вышел. */
export const WsPause = z.object({ at: z.number(), by: z.string(), till: z.number().optional(), or: z.string().optional() });
export type WsPause = z.infer<typeof WsPause>;

export const workshopGet = request("workshop.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Определение мастерской проекта: роли, доски с хозяевами, имена чисел и подключений; когда применено, paused — пауза. full: true — целиком.",
  example: {},
  input: z.object({ project: z.string().optional(), full: z.literal(true).optional() }),
  output: z.object({ project: z.string(), repo: z.string(), commit: z.string(), at: z.number(), paused: WsPause.optional(), def: z.union([WorkshopDef, WorkshopBrief]) }),
});

export const workshopPause = request("workshop.pause", {
  owner: "workshop", target: "service",
  tool: "Пауза мастерской: никого не будят, числа стоят, события и стуки ждут; board_do — как обычно. on: true — с in (1h) и or: тогда тебя разбудят, снимет on: false.",
  example: { on: true, in: "1h", or: "сниму" },
  /** in и or — срок паузы: сессии обязателен, человеку — по желанию */
  input: z.object({ project: z.string().optional(), on: z.boolean(), in: Term.optional(), or: z.string().min(1).optional() }),
  output: z.object({ paused: z.boolean(), till: z.number().optional() }),
});

/** Кончившееся дело и миг, когда его закрыли: по нему страница сама отбросит то, чьи сутки вышли. */
export const WsOver = z.object({ id: z.string(), at: z.number() });
export type WsOver = z.infer<typeof WsOver>;
export const boardGet = request("board.get", {
  owner: "workshop", target: "service", atHand: true, reads: true, long: { list: "tickets" },
  tool: "Доски мастерской одним списком: сначала что можно брать, срочные впереди, потом ждущие, потом взятые (holder). waits — чего ждёт, term — час срока, stands — стоит с, behind — сколько за ним, asker — кто поручил; cut — вошло не всё. Бери перед работой. board — одна доска. ticket — один тикет целиком; pieces — счёт тикетов из links. Чужие ожидания — по номеру. find — слова, и у закрытых. project — номер проекта (сессии не нужен).",
  example: { board: "problems" },
  /** full — ответ для страницы: ещё ended у досок, gist и by у ждущих человека. find — слова: на тех же досках только подошедшее, открытое и закрытое за всё время */
  input: z.object({ project: z.string().optional(), board: z.string().optional(), ticket: z.string().optional(), full: z.literal(true).optional(), find: z.string().min(1).optional() }),
  output: z.object({ boards: z.array(WsBoard).optional(), /** сессии, кроме ответа для страницы, — вместо досок: один список на все спрошенные; cut — хвост не вошёл в её ход */ tickets: z.array(WsBrief).optional(), cut: z.boolean().optional(), /** проект на паузе: чем занят сосед, меню проектов знает по его доскам */ paused: WsPause.optional(), /** человеку на страницу, у чтения всех досок: дела, что кончились за сутки, крупные первыми, и когда на досках ролей сделан последний тикет — за двое суток */ over: z.array(WsOver).optional(), made: z.number().optional(), /** ему же, у ответа для страницы: за сколько мс обычно кончается дело, когда осталось столько частей, — по их числу, с нуля; истории мало — короче */ usual: z.array(z.number()).optional(), ticket: WsTicket.optional() }),
});

export const boardDo = request("board.do", {
  owner: "workshop", target: "service", hidden: ["asker"], atHand: true,
  replaces: { session_rest: 'ждёт тикет: board_do {do: "post", to: свой позывной, title, in, or}, а ты бери следующую цель' },
  tool: "Действие с тикетом доски — do. post — завести: board, title (что болит, просто), gist (суть: что и зачем, без «как»), ready (готово, когда…); ответ называет similar — похожие открытые: тот же случай — допиши строку туда и слей свой (merge). key — событие службы: повтор — строкой в открытый тикет ключа. add — дописать: line — строка хронологии: держателю придёт сама, письмо — если ответ нужен сразу; machine — в часть для машин; links — ссылки: запрос на слияние (владелец/репозиторий#номер или адрес), тикет, число, сообщение; открытый запрос или тикет держит; unlink — снять их; in (2h) и or — срок: в час or придёт держателю; свободному ставит роль-хозяин доски. when: {run, for, every} к ним, держателю — команда на твоей машине в твоей папке раз в every, for — предел одного запуска: код 0 — or придёт раньше часа, 75 — «рано», другой — придёт с её выводом. На доску человека свободным — только с in и or (что делаешь без ответа) либо с word (просил показать). edit — переписать title, gist, ready. take — взять. give — отдать на доску: line — что сделано и что мешает. move — перенести: board. merge — слить дубль в into. close — закрыть: outcome done — держателю и с фактом: запрос из links слит и тикет не ждёт, тикеты из links закрыты, хоть один done, число — лишь книга, check:имя — «да», или человек; без факта чужое принимает хозяин доски; иначе no_fact; line — чем кончилось, фразой до 150 знаков, без номеров и путей: что стало иначе для человека, число и чего ещё нет, — он читает её на карте проекта; dropped — снято, false — ложная тревога: line — кто решил и почему. urgent — срочный, false — снять. Чужой взятый меняет и закрывает человек и хозяин доски; прочие дописывают. Поручение — post с to (позывной или роль) и ready: тикет сразу у той сессии, а ты его примешь. Она отдаёт give — вернётся тебе; give с to — передать дальше; закрывает и переписывает только поручившая: close done, line. Ждёшь чего-то сама — post с to: свой позывной, title, in и or: тикет сразу у тебя, board и ready не нужны; дождалась — close done, line. word: {text} — начало слов человека, session — если не тебе: права его, вопрос закроет; line — смысл и контекст. notes — замечания, запись прошла.",
  example: { do: "take", ticket: "w12" },
  input: z.object({
    do: WsDo, project: z.string().optional(), ticket: z.string().optional(), /** человек новому тикету доску может не назвать: ляжет на доску событий, а нет её — на первую; хозяйку доски зовут сразу */ board: z.string().optional(), title: z.string().min(1).optional(), gist: z.string().optional(), ready: z.string().optional(),
    line: z.string().min(1).optional(), machine: z.string().optional(), links: z.array(z.string().min(1)).optional(), unlink: z.array(z.string().min(1)).optional(), into: z.string().optional(), outcome: WsOutcome.optional(), urgent: z.boolean().optional(),
    in: Term.optional(), or: z.string().min(1).optional(), when: WsWhen.optional(),
    /** кому; человек на странице называет роль — тикет ложится свободным на первую её доску, а роли нет — на доску событий */
    to: z.string().min(1).optional(), asker: Callsign.optional(),
    key: z.string().min(1).optional(), word: WordAt.optional(),
  }),
  /** said — чьё слово легло в тикет и чем начинается: видно, то ли сообщение нашлось */
  output: z.object({ id: z.string(), state: WsState, board: z.string(), count: z.number().optional(), said: z.object({ by: z.string(), text: z.string() }).optional(), similar: z.array(WsRow).optional(), notes: z.array(Note).optional() }),
});

/** Ход сессии кончается, или она ушла (gone — почему): что с поручениями в её руках. Спрашивает машина сессии; serial — её постоянный номер:
 *  у убранной позывного в картине уже нет. words — ход вернуть с этими словами: есть поручение без решения. */
export const boardTurn = request("board.turn", {
  owner: "workshop", target: "service", machineOnly: true,
  input: z.object({ project: z.string(), serial: Serial, gone: z.string().min(1).optional() }),
  output: z.object({ words: z.string().optional() }),
});

/* ===== Панель работы ===== */

/** Строка панели — работник: его роль (у сессии вне ролей её нет), позывной, состояние сессии, чем занят ход, фраза «сейчас» с её временем,
 *  конец последнего хода и тикеты, которые он держит; у тикета waits — чего он ждёт: его открытые ссылки (запрос на слияние без исхода,
 *  открытый тикет). Строка без позывного — роль, у которой нет ни одной сессии. Устарела ли фраза, говорят её время и состояние рядом. */
export const PanelRow = z.object({
  role: z.string().optional(), callsign: Callsign.optional(), state: SessionState.optional(), doing: z.string().optional(), now: SessionNow.optional(), last: z.number().optional(),
  /** с работником говорит этот человек: побудки роли идут мимо него, пока человек не скажет «дальше сама» */
  human: z.string().optional(),
  /** то, чего строка работника ещё не сказала: держатель — он сам, состояние — «взят»; остальное — в самом тикете. term — час срока */
  tickets: z.array(WsRow.pick({ id: true, title: true, urgent: true }).extend({ waits: z.array(z.string()), term: z.number().optional() })),
});
export type PanelRow = z.infer<typeof PanelRow>;

export const panelGet = request("panel.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Панель работы мастерской: кто что делает сейчас — строка на работника. Бери перед работой: не делают ли это уже. В строке: doing — чем занят ход, now — его фраза «сейчас» и её время, last — конец последнего хода, tickets — что он держит: waits — чего ждёт, term — час срока. Строка без callsign — у роли нет сессий. Вне ролей — сессии с тикетом или с человеком.",
  example: {},
  input: z.object({ project: z.string().optional() }),
  output: z.object({ project: z.string(), workers: z.array(PanelRow) }),
});

/* ===== Будильники роли ===== */

const LATER = 'Разбудить себя или постучать позже — тикетом: board_do {do: "post", to: свой позывной, title, in, or}';
export const roleKnock = request("role.knock", {
  owner: "workshop", target: "service",
  tool: "Стук роли мастерской: «посмотри тикет». Будит одного свободного работника роли сводкой; занятому придёт после хода. role — роль; text — что посмотреть и зачем; ticket — тикет: его держатель из этой роли получит стук сам. Срочно ждёшь — стук роли-хозяину доски; разбудить себя — тикет себе: board_do.",
  example: { role: "coder", text: "site-w12 срочный: бот стоит", ticket: "site-w12" },
  // лишнее поле — отказ: стук со сроком, который отбросили молча, разбудил бы роль сразу
  input: z.strictObject({ project: z.string().optional(), role: z.string({ error: `кого зовёшь: имя роли. ${LATER}` }), text: z.string().min(1), ticket: z.string().optional() },
    { error: (i) => (i.code === "unrecognized_keys" ? `лишнее: ${i.keys.join(", ")}. Стук будит сейчас. ${LATER}` : undefined) }),
  /** to — кого разбудили */
  output: z.object({ to: Callsign }),
});

/** Побудка работника роли и сессии проекта вне ролей — держателя тикета. Работника будят с документом роли spec: сессии с таким именем нет —
 *  открыть по нему; остановлена — поднять. Сессию вне ролей — без spec: её нет или она остановлена — отказ, событие её не поднимает:
 *  остановил и убрал её человек. Затем ввод тегом вида wake.
 *  Ход не прерывается: побудка ждёт его конца в очереди ввода, и новая дописывает свои строки в ждущую — после хода сводка одна.
 *  Зовёт только служба «Мастерская». text — строки сводки. */
export const roleWake = request("role.wake", {
  owner: "host-work", target: "machine", wakes: true,
  input: z.object({ to: MachineAddr, name: Name, spec: Spec.optional(), text: z.string().min(1) }),
  output: z.object({ callsign: Callsign, queued: z.boolean() }),
});

/* ===== Адрес с секретом ===== */

/** Адрес роли для событий снаружи: POST на него будит роль. Тело — текст события либо JSON {key, text, links}.
 *  Секрет — 32 случайных байта в самом адресе; у служб хранится его хэш. Новый адрес отзывает прежний: на отозванный — 410, на чужой — 404. */
export const hookUrl = request("hook.url", {
  owner: "hooks", target: "service",
  tool: "Выдать адрес с секретом для событий снаружи: внешняя система шлёт на него POST — событие будит роль проекта сводкой. name — имя адреса роли (wake.hook в workshop_get с full: true); project — номер проекта (сессии не нужен). Тело POST — текст события или JSON {key, text, links}: с key — ещё и тикет по ключу на первой доске роли, повтор ключа — строка в нём; links — запросы на слияние и тикеты: событие ложится строкой в открытые тикеты с такой ссылкой и будит их держателей. Адрес показывается один раз. Новый адрес того же имени отзывает прежний. Отказ: no_rule — роли с таким адресом у проекта нет.",
  example: { name: "losses" },
  input: z.object({ project: z.string().optional(), name: z.string() }),
  output: z.object({ url: z.string() }),
});
