// Договор «Мастерской»: работа проекта лежит на досках, работники берут тикеты сами. Определение — файл workshop.json рядом с factory.json
// в папке проекта репозитория ролей. Тикет — запись службы из двух частей: людям — заголовок, суть, условие готовности и хронология;
// машинам — свободный текст и ссылки. Исполнителя, очереди, срока, сна и вердикта у тикета нет.
import { Callsign, MachineAddr, Name, Person, request, z } from "../define.ts";
import { WordAt } from "./docs.ts";
import { Goal } from "./book.ts";
import { KindDef, Opener, PlaceDef, RuleCheck, TagDef, Term } from "./factory.ts";
import { Note } from "./note.ts";
import { SessionNow, SessionState, Spec } from "./session.ts";
import { MEMORY_WRITERS } from "./services.ts";

/** Адрес службы «Мастерская»: от него работник роли получает побудку, а тикет — строки-факты. */
export const WORKSHOP = ".workshop";

/** Имя файла определения мастерской: лежит там же, где factory.json проекта. */
export const WORKSHOP_FILE = "workshop.json";
/** Хозяин доски человека: её разбирает человек, а не роль. */
export const HUMAN = "human";

/* ===== Определение ===== */

/** Подключение к базе: вид один — ClickHouse; url — адрес его входа HTTP, key — имя ключа флота вида clickhouse с паролем
 *  пользователя: в файле пароля нет. */
export const ConnectionDef = z.strictObject({ kind: z.literal("clickhouse"), url: z.url(), user: z.string().min(1), key: z.string().min(1) });
/** Будильники роли: every — такт расписания (тихий без повода), numbers — числа книги, чей уход от цели будит роль, pr — события
 *  запросов на слияние будят держателя тикета с этим запросом, hook — имя адреса с секретом (адрес выдаёт hook.url), work — события работы
 *  автора, которые будят роль: положена версия документа (doc) или выложен сайт (site); kinds — виды документа, asks — только версия,
 *  которая тронула секции, ждущие слова. Тикета у такой побудки нет: проверяющий пишет строку в тикет автора или сообщение ему.
 *  Стук будит любую роль. */
export const WakeWork = z.strictObject({ when: z.enum(["doc", "site"]), kinds: z.array(z.string().min(1)).min(1).optional(), asks: z.literal(true).optional() });
export const WakeDef = z.strictObject({ every: Term.optional(), numbers: z.array(Name).optional(), pr: z.boolean().optional(), hook: Name.optional(), work: z.array(WakeWork).optional() });
/** Роль: слово для людей, обязанности словами, доски, которые она смотрит, будильники и число работников (нет — один); чем открыть её
 *  работников — машина, папка, ключ аккаунтов, модель, кусочки и теги памяти — общей формой с постом фабрики.
 *  memory общей формы — работники роли на памяти проекта вместо кусочков.
 *  model — слова семейства без чисел версии (opus, gpt astra): работники держатся на последней его модели по каталогу провайдера роли;
 *  точное имя с версией держит эту версию. */
export const RoleDef = Opener.extend({
  title: z.string().min(1), duties: z.string().min(1), boards: z.array(Name).default([]), wake: WakeDef.optional(),
  size: z.number().int().min(1).optional(),
});
export type RoleDef = z.infer<typeof RoleDef>;
/** Доска: слово для людей, о чём она и хозяин — роль, которая отвечает, чтобы тикеты не старели; у доски человека — human. */
export const BoardDef = z.strictObject({ title: z.string().min(1), about: z.string().min(1), owner: Name });
export type BoardDef = z.infer<typeof BoardDef>;
/** Число книги метрик: роль-хозяин, одна мера, цель, расписание и доска для тикета об уходе от цели. Мера — запрос к подключению from
 *  (query — путь файла запроса от папки определения, measure — имя готовой меры мастерской: запрос к событиям тикетов в истории флота,
 *  без from его считают службы своим доступом к истории;
 *  первая колонка первой строки ответа — значение, пустой ответ и NULL — «рано») либо команда на машине (check — как проверка правила
 *  входа: первое слово первой строки вывода — значение, код 75 — «рано»). main — главное число проекта: его называет владелец, оно одно
 *  и в чтении книги стоит первым. params — параметры запроса: {имя:Тип} в его тексте. */
export const NumberDef = z.strictObject({
  title: z.string().min(1), owner: Name, from: Name.optional(), query: z.string().min(1).optional(), measure: Name.optional(), params: z.record(Name, z.string()).optional(),
  check: RuleCheck.optional(), goal: Goal, every: Term, board: Name.optional(), main: z.literal(true).optional(),
});
export type NumberDef = z.infer<typeof NumberDef>;
/** Проверка проекта: команда на машине, чьё «да» (код выхода 0) — факт «сделано» у тикета со ссылкой check:имя. Форма — проверка правила
 *  входа; title — имя для людей. В run подставляются {id} — номер тикета и {holder} — позывной держателя. Команду называет определение
 *  проекта, а не автор тикета: слово сессии фактом не становится. every — расписание: открытый тикет со ссылкой система спрашивает сама:
 *  код 0 — «да», тикет закрыт; код 75 — «рано», молча; иначе «нет» — сразу после «рано» это круг: строка в тикет и побудка держателю. */
export const CheckDef = RuleCheck.extend({ title: z.string().min(1), every: Term.optional() });
export type CheckDef = z.infer<typeof CheckDef>;
/** Ссылка тикета на проверку проекта. */
export const checkLink = (name: string): string => `check:${name}`;
/** Ссылка-ожидание события: тикет ждёт, пока на адрес роли не придёт событие с этой ссылкой. Метку — строку без пробелов — знает тот, кто
 *  событие пришлёт: скрипт проекта. */
export const waitLink = (mark: string): string => `wait:${mark}`;
/** Определение мастерской проекта. Схема принимает всё; будильники, числа и подключения исполняют свои модули. kinds, places, tags и asks —
 *  словарь документов проекта: его читают службы и страница входом работы проекта; мастерская сверяет по нему только теги ролей. events — имя доски, на которую ложатся события служб проекта
 *  (расхождение с закреплённым, очередь на слово, умерший вход аккаунта, комментарии к сайту без адресата): тикет по ключу, хозяина-роль
 *  доски будит новое на ней; не названа — такое событие остаётся строкой журнала. */
export const WorkshopDef = z.strictObject({
  project: Name,
  /** кого звать о новом вопросе человеку — тикете, который лёг на доску человека */
  call: z.array(Person).optional(),
  roles: z.record(Name, RoleDef).default({}),
  boards: z.record(Name, BoardDef).default({}),
  /** проверки проекта: тикет ссылается на проверку по имени (check:имя) — её «да» закрывает его «сделано» */
  checks: z.record(Name, CheckDef).default({}),
  events: Name.optional(),
  numbers: z.record(Name, NumberDef).default({}),
  connections: z.record(Name, ConnectionDef).default({}),
  kinds: z.array(KindDef).default([]), places: z.array(PlaceDef).default([]), tags: z.array(TagDef).default([]),
  /** готовые просьбы человеку на экране «Документы» — той же формы, что у фабрики */
  asks: z.array(z.string()).default([]),
  /** кто пишет память проекта: строка — слова семейства модели («gpt astra», «neon»), версия не важна; модель, не подошедшая ни одной
   *  строке, память читает. Не назван — список флота */
  writers: z.array(z.string().min(1)).default(MEMORY_WRITERS),
});
export type WorkshopDef = z.infer<typeof WorkshopDef>;

/** Имена работников роли: первый зовётся именем роли, второй и следующие — имя-2, имя-3 (до size; нет — один). */
export const roleWorkers = (role: string, size = 1): string[] => [role, ...Array.from({ length: size - 1 }, (_, i) => `${role}-${i + 2}`)];
/** Позывные работников роли: её имена на её машине. */
export const roleSessions = (role: string, r: Pick<RoleDef, "at" | "size">): string[] => roleWorkers(role, r.size).map((name) => `${name}@${r.at.slice(1)}`);
/** Роль сессии по её позывному: сессия — работник роли, если зовётся одним из её имён на её машине. Не работник — undefined. */
export const roleOf = (roles: Record<string, RoleDef>, callsign: string): string | undefined => Object.entries(roles).find(([role, r]) => roleSessions(role, r).includes(callsign))?.[0];

/** Запрос на слияние в ссылке тикета — полным именем владелец/репозиторий#номер или адресом запроса; ответ — полное имя. Не запрос — undefined. */
export function prOf(link: string): string | undefined {
  const m = /^([A-Za-z0-9-]+\/[\w.-]+)#([1-9]\d*)$/.exec(link) ?? /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[\w.-]+)\/pull\/([1-9]\d*)(?:[/?#].*)?$/.exec(link);
  return m ? `${m[1]}#${m[2]}` : undefined;
}

/* ===== Тикет ===== */

/** Состояние тикета: свободен, взят (держатель один), закрыт. */
export const WsState = z.enum(["free", "taken", "closed"]);
export type WsState = z.infer<typeof WsState>;
/** Исход закрытого тикета: сделано, снято, дубль, ложная тревога. */
export const WsOutcome = z.enum(["done", "dropped", "dup", "false"]);
export type WsOutcome = z.infer<typeof WsOutcome>;
/** Строка хронологии: когда, кто, что; sys — строку написала система (взял, отдал, перенёс, слил, закрыл), а не работник. */
export const WsLine = z.object({ at: z.number(), by: z.string(), text: z.string(), sys: z.boolean().optional() });
export type WsLine = z.infer<typeof WsLine>;
/** Короткая строка тикета на доске — часть для людей. holder — кто держит сейчас: позывной сессии (по её постоянному номеру) или человек.
 *  since — когда заведён, moved — когда изменился последний раз, мс. key — ключ машинного поста, count — сколько раз пришло его событие.
 *  waits — чего открытый тикет ждёт: его открытые ссылки, у взятого и у свободного; считается при чтении, ничего не ждёт — поля нет.
 *  round — круг тикета в чтении досок: сколько раз его проверка ответила «нет» после «рано» (правка не удержала число); кругов не было — поля нет. */
export const WsRow = z.object({
  id: z.string(), board: z.string(), title: z.string(), state: WsState, holder: z.string().optional(), urgent: z.boolean().optional(),
  since: z.number(), moved: z.number(), outcome: WsOutcome.optional(), key: z.string().optional(), count: z.number().optional(), waits: z.array(z.string()).optional(), round: z.number().optional(),
});
export type WsRow = z.infer<typeof WsRow>;
/** Стопка открытого тикета — одно правило службам и странице: есть открытое ожидание — «ждёт» (wait), взят он или нет; иначе взят —
 *  «в работе» (work); иначе — «можно брать» (ready). */
export type WsPile = "ready" | "work" | "wait";
export const pileOf = (t: Pick<WsRow, "state" | "waits">): WsPile => (t.waits?.length ? "wait" : t.state === "taken" ? "work" : "ready");
/** Счёт кусков дела — тикетов из его ссылок: закрытые по исходам, открытые по стопкам; round — открытые куски на повторном круге.
 *  Считается при чтении дела из самих кусков, нигде не хранится; нулей в счёте нет. */
export const WsPieces = z.object({
  done: z.number().optional(), dropped: z.number().optional(), dup: z.number().optional(), false: z.number().optional(),
  ready: z.number().optional(), work: z.number().optional(), wait: z.number().optional(), round: z.array(z.string()).optional(),
});
export type WsPieces = z.infer<typeof WsPieces>;
/** Тикет целиком: людям — суть, условие готовности, хронология, факт исхода «сделано»; машинам — свободный текст и ссылки.
 *  pieces — счёт его кусков: есть у тикета со ссылками на тикеты. */
export const WsTicket = WsRow.extend({ by: z.string(), gist: z.string(), ready: z.string(), lines: z.array(WsLine), fact: z.string().optional(), machine: z.string(), links: z.array(z.string()), pieces: WsPieces.optional() });
export type WsTicket = z.infer<typeof WsTicket>;
/** Доска с открытыми тикетами: срочные впереди, потом старшие; closed — закрытые по исходам. */
export const WsBoard = z.object({ name: z.string(), title: z.string(), about: z.string(), owner: z.string(), tickets: z.array(WsRow), closed: z.partialRecord(WsOutcome, z.number()) });
export type WsBoard = z.infer<typeof WsBoard>;

/** Действие с тикетом: post — завести, add — дописать, edit — переписать, take — взять, give — отдать, move — перенести, merge — слить, close — закрыть,
 *  urgent — срочность. */
export const WsDo = z.enum(["post", "add", "edit", "take", "give", "move", "merge", "close", "urgent"]);
export type WsDo = z.infer<typeof WsDo>;
/** Меры части тикета для людей: заголовок — знаков, суть — строк; строка — LINE_MAX, как у секции документа, которая ждёт слова. */
export const WS_TITLE_MAX = 80, WS_GIST_LINES = 3;

export const workshopApply = request("workshop.apply", {
  owner: "workshop", target: "service",
  tool: "Применить определение мастерской: workshop.json из папки проекта в git. Бери после push. Папку называет запись проекта (project_set {project, repo}); не названа — отказ no_repo. В файле: roles (title, duties, boards, at, cwd, key, model, pieces, tags, size, wake: {every, numbers, pr, hook, work: [{when: doc | site, kinds, asks}] — запись документа и выкладка сайта будят роль, тикета нет}), boards (title, about, owner — роль или human), call (кого из проекта звать о тикете доски человека), events (доска событий служб), numbers и connections (book_get), checks (title, at, run, for, every), tags. Сессии работников ролей открываются (opened), у убранной роли и лишние по size — останавливаются (closed), их тикеты свободны. Ошибка в файле — отказ bad_workshop с путём, действует прежнее; доску с открытыми тикетами убрать нельзя. Отказ factory — проект ведёт фабрика.",
  example: { project: "site" },
  input: z.object({ project: z.string() }),
  output: z.object({ commit: z.string(), roles: z.number(), boards: z.number(), opened: z.array(z.string()), closed: z.array(z.string()), failed: z.array(z.object({ worker: z.string(), why: z.string() })) }),
});

export const workshopGet = request("workshop.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Определение мастерской проекта: роли с обязанностями и досками, доски с хозяевами, числа, подключения; откуда и когда применено, paused — пауза. project — номер проекта (сессии не нужен). Отказы: no_workshop — определение не применено; factory — проект ведёт фабрика.",
  example: {},
  input: z.object({ project: z.string().optional() }),
  output: z.object({ project: z.string(), repo: z.string(), commit: z.string(), at: z.number(), paused: z.boolean(), def: WorkshopDef }),
});

export const workshopPause = request("workshop.pause", {
  owner: "workshop", target: "service",
  tool: "Пауза мастерской: никого не будят, числа и проверки стоят, события и стуки ждут; board_do — как обычно. Снятие говорит накопленное. on: true — пауза, false — снять.",
  example: { on: true },
  input: z.object({ project: z.string().optional(), on: z.boolean() }),
  output: z.object({ paused: z.boolean() }),
});

export const boardGet = request("board.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Доски мастерской: открытые тикеты — номер, заголовок, свободен (free) или взят (taken) и кем, срочный, когда заведён и изменён, waits — чего ждёт, round — круг; срочные первыми, затем старшие; closed — закрытые по исходам. Бери перед работой. board — одна доска. ticket — один тикет: суть, условие готовности, хронология, machine, links, pieces — счёт их тикетов. project — номер проекта (сессии не нужен).",
  example: { board: "problems" },
  input: z.object({ project: z.string().optional(), board: z.string().optional(), ticket: z.string().optional() }),
  output: z.object({ boards: z.array(WsBoard).optional(), ticket: WsTicket.optional() }),
});

export const boardDo = request("board.do", {
  owner: "workshop", target: "service",
  tool: "Действие с тикетом доски — do. post — завести: board, title (что болит, словами человека), gist (суть: что и зачем, без «как»), ready (готово, когда…); ответ называет similar — похожие открытые: тот же случай — допиши строку туда и слей свой (merge). Пост службы — с key: пока тикет с этим ключом открыт, событие — строка в нём и счётчик count. add — дописать: line — строка хронологии; machine — в часть для машин (журналы, сырьё); links — ссылки: запрос на слияние (владелец/репозиторий#номер или адрес), тикет, число, сообщение, wait:метка — событие на адрес роли; открытый запрос, тикет, wait без события — тикет ждёт; unlink — снять их. edit — переписать title, gist, ready: прежний заголовок — в хронологию. take — взять: держатель один, взят другим — отказ taken. give — отдать на доску: line — что сделано и что мешает. move — перенести: board. merge — слить дубль в into: строки переезжают, исход «дубль». close — закрыть: outcome done — только с фактом: запрос из links слит и тикет не ждёт, тикеты из links закрыты, хоть один done, число — лишь книга, check:имя — «да» проверки проекта, или человек; сессии — только держателю; иначе no_fact; dropped — снято, false — ложная тревога: line — кто решил и почему. urgent — срочный (urgent: false — снять). Чужой взятый тикет возвращает, правит и снимает человек и роль-хозяин доски. line и machine — любому действию. word: {session, id} — слово человека. Строки о действиях («взял», «закрыл») пишет система. notes — замечания к части для людей, запись прошла: «длинно» — заголовок за 80 знаков, суть за три строки, строка за 150; «служебное» — путь, имя инструмента или номер тикета: их место — machine и links. Назначить тикет нельзя: он никого не будит. Отказы: no_ticket, no_board, closed, not_yours, bad_input.",
  example: { do: "take", ticket: "site-w12" },
  input: z.object({
    do: WsDo, project: z.string().optional(), ticket: z.string().optional(), board: z.string().optional(), title: z.string().min(1).optional(), gist: z.string().optional(), ready: z.string().optional(),
    line: z.string().min(1).optional(), machine: z.string().optional(), links: z.array(z.string().min(1)).optional(), unlink: z.array(z.string().min(1)).optional(), into: z.string().optional(), outcome: WsOutcome.optional(), urgent: z.boolean().optional(),
    key: z.string().min(1).optional(), word: WordAt.optional(),
  }),
  output: z.object({ id: z.string(), state: WsState, board: z.string(), count: z.number().optional(), similar: z.array(WsRow).optional(), notes: z.array(Note).optional() }),
});

/* ===== Панель работы ===== */

/** Строка панели — работник: его роль (у сессии вне ролей её нет), позывной, состояние сессии, чем занят ход, фраза «сейчас» с её временем,
 *  конец последнего хода и тикеты, которые он держит; у тикета waits — чего он ждёт: его открытые ссылки (запрос на слияние без исхода,
 *  открытый тикет). Строка без позывного — роль, у которой нет ни одной сессии. Устарела ли фраза, говорят её время и состояние рядом. */
export const PanelRow = z.object({
  role: z.string().optional(), callsign: Callsign.optional(), state: SessionState.optional(), doing: z.string().optional(), now: SessionNow.optional(), last: z.number().optional(),
  /** с работником говорит этот человек: побудки роли идут мимо него, пока человек не скажет «дальше сама» */
  human: z.string().optional(),
  tickets: z.array(WsRow.extend({ waits: z.array(z.string()) })),
});
export type PanelRow = z.infer<typeof PanelRow>;

export const panelGet = request("panel.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Панель работы мастерской: кто что делает сейчас — строка на работника. Бери перед работой: не делают ли это уже. В строке: role, callsign, state, doing — чем занят ход, now — его фраза «сейчас» и её время (пишет сам — session_now), last — конец последнего хода, tickets — тикеты, которые он держит, у каждого waits — чего он ждёт: его открытые ссылки. Строка без callsign — у роли нет сессий. Вне ролей — сессии с тикетом или с человеком.",
  example: {},
  input: z.object({ project: z.string().optional() }),
  output: z.object({ project: z.string(), workers: z.array(PanelRow) }),
});

/* ===== Будильники роли ===== */

export const roleKnock = request("role.knock", {
  owner: "workshop", target: "service",
  tool: "Стук роли мастерской: «посмотри тикет». Будит одного свободного работника роли сводкой; занятому придёт после хода — ход не прерывается. role — роль; text — что посмотреть и зачем; ticket — тикет: его держатель из этой роли получит стук сам. in — отложить (20m, 2h). Без role — себе, любой сессии: {in, text}; с ticket своего — тикет ждёт срока. Тикет никого не будит: срочно ждёшь — стук роли-хозяину доски. Отказы: no_role — роли нет в определении; bad_input.",
  example: { role: "coder", text: "site-w12 срочный: бот стоит", ticket: "site-w12" },
  input: z.object({ project: z.string().optional(), role: Name.optional(), text: z.string().min(1), ticket: z.string().optional(), in: Term.optional() }),
  /** to — кого разбудили; at — когда придёт отложенный стук, мс */
  output: z.object({ to: Callsign.optional(), at: z.number().optional() }),
});

/** Побудка работника роли и сессии проекта вне ролей — держателя тикета. Работника будят с документом роли spec: сессии с таким именем нет —
 *  открыть по нему; остановлена — поднять. Сессию вне ролей — без spec: её нет или она остановлена — отказ, событие её не поднимает:
 *  остановил и убрал её человек. Затем ввод тегом вида wake.
 *  Ход не прерывается: побудка ждёт его конца в очереди ввода, и новая дописывает свои строки в ждущую — после хода сводка одна.
 *  Зовёт только служба «Мастерская». text — строки сводки. */
export const roleWake = request("role.wake", {
  owner: "host-work", target: "machine",
  input: z.object({ to: MachineAddr, name: Name, spec: Spec.optional(), text: z.string().min(1) }),
  output: z.object({ callsign: Callsign, queued: z.boolean() }),
});
