// Договор «Мастерской»: работа проекта лежит на досках, работники берут тикеты сами. Определение — файл workshop.json рядом с factory.json
// в папке проекта репозитория ролей. Тикет — запись службы из двух частей: людям — заголовок, суть, условие готовности и хронология;
// машинам — свободный текст и ссылки. Исполнителя, очереди, срока, сна и вердикта у тикета нет.
import { Name, request, z } from "../define.ts";
import { sessionName } from "../frame.ts";
import { Goal } from "./book.ts";
import { KindDef, PlaceDef, RuleCheck, TagDef, Term } from "./factory.ts";
import { Note } from "./note.ts";

/** Имя файла определения мастерской: лежит там же, где factory.json проекта. */
export const WORKSHOP_FILE = "workshop.json";
/** Хозяин доски человека: её разбирает человек, а не роль. */
export const HUMAN = "human";

/* ===== Определение ===== */

/** Подключение к базе: вид один — ClickHouse; url — адрес его входа HTTP, key — имя ключа флота вида clickhouse с паролем
 *  пользователя: в файле пароля нет. */
export const ConnectionDef = z.strictObject({ kind: z.literal("clickhouse"), url: z.url(), user: z.string().min(1), key: z.string().min(1) });
/** Будильники роли: every — такт расписания, numbers — числа книги, чей уход от цели будит роль, pr — события запросов на слияние,
 *  hook — имя адреса с секретом. */
export const WakeDef = z.strictObject({ every: Term.optional(), numbers: z.array(Name).optional(), pr: z.boolean().optional(), hook: Name.optional() });
/** Роль: слово для людей, обязанности словами, доски, которые она смотрит, будильники, теги памяти, модель и число работников (нет — один).
 *  memory — работники роли на новой памяти вместо кусочков. */
export const RoleDef = z.strictObject({
  title: z.string().min(1), duties: z.string().min(1), boards: z.array(Name).default([]), wake: WakeDef.optional(), tags: z.array(z.string()).optional(),
  model: z.string().min(1), size: z.number().int().min(1).optional(), memory: z.boolean().optional(),
});
export type RoleDef = z.infer<typeof RoleDef>;
/** Доска: слово для людей, о чём она и хозяин — роль, которая отвечает, чтобы тикеты не старели; у доски человека — human. */
export const BoardDef = z.strictObject({ title: z.string().min(1), about: z.string().min(1), owner: Name });
export type BoardDef = z.infer<typeof BoardDef>;
/** Число книги метрик: роль-хозяин, одна мера, цель, расписание и доска для тикета об уходе от цели. Мера — запрос к подключению
 *  (from; query — путь файла запроса от папки определения: первая колонка первой строки ответа — значение, пустой ответ и NULL — «рано»)
 *  либо команда на машине (check — как проверка правила входа: первое слово первой строки вывода — значение, код 75 — «рано»). */
export const NumberDef = z.strictObject({
  title: z.string().min(1), owner: Name, from: Name.optional(), query: z.string().min(1).optional(), check: RuleCheck.optional(),
  goal: Goal, every: Term, board: Name.optional(),
});
export type NumberDef = z.infer<typeof NumberDef>;
/** Определение мастерской проекта. Схема принимает всё; будильники, числа и подключения исполняют свои модули. kinds, places и tags —
 *  словарь памяти проекта: мастерская сверяет по нему только теги ролей. */
export const WorkshopDef = z.strictObject({
  project: Name,
  roles: z.record(Name, RoleDef).default({}),
  boards: z.record(Name, BoardDef).default({}),
  numbers: z.record(Name, NumberDef).default({}),
  connections: z.record(Name, ConnectionDef).default({}),
  kinds: z.array(KindDef).default([]), places: z.array(PlaceDef).default([]), tags: z.array(TagDef).default([]),
});
export type WorkshopDef = z.infer<typeof WorkshopDef>;

/** Имена работников роли: первый зовётся именем роли, второй и следующие — имя-2, имя-3 (до size; нет — один). */
export const roleWorkers = (role: string, size = 1): string[] => [role, ...Array.from({ length: size - 1 }, (_, i) => `${role}-${i + 2}`)];
/** Роль сессии по её позывному: сессия — работник роли, если зовётся одним из её имён. Не работник — undefined. */
export function roleOf(roles: Record<string, RoleDef>, callsign: string): string | undefined {
  const name = sessionName(callsign);
  return Object.entries(roles).find(([role, r]) => roleWorkers(role, r.size).includes(name))?.[0];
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
 *  since — когда заведён, moved — когда изменился последний раз, мс. key — ключ машинного поста, count — сколько раз пришло его событие. */
export const WsRow = z.object({
  id: z.string(), board: z.string(), title: z.string(), state: WsState, holder: z.string().optional(), urgent: z.boolean().optional(),
  since: z.number(), moved: z.number(), outcome: WsOutcome.optional(), key: z.string().optional(), count: z.number().optional(),
});
export type WsRow = z.infer<typeof WsRow>;
/** Тикет целиком: людям — суть, условие готовности, хронология, факт исхода «сделано»; машинам — свободный текст и ссылки. */
export const WsTicket = WsRow.extend({ by: z.string(), gist: z.string(), ready: z.string(), lines: z.array(WsLine), fact: z.string().optional(), machine: z.string(), links: z.array(z.string()) });
export type WsTicket = z.infer<typeof WsTicket>;
/** Доска с открытыми тикетами: срочные впереди, потом старшие; closed — счёт закрытых по исходам. */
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
  tool: "Применить определение мастерской: службы читают workshop.json из папки проекта репозитория ролей (там же, где factory.json), проверяют целиком и применяют. Бери после push правки. repo — владелец/имя или владелец/имя/папка. В файле: roles (title, duties, boards, wake, tags, model, size), boards (title, about, owner — роль или human), tags; connections — базы: kind clickhouse, url, user, key — имя ключа флота вида clickhouse с паролем; numbers — числа книги: title, owner — роль, goal («≥ 60 %»), every, board — доска тикета об уходе от цели, мера — from и query (подключение и путь файла запроса от папки определения) либо check {at, run, for, cwd} — команда на машине. Ошибка в файле — отказ bad_workshop с путём к месту, действует прежнее; доску с открытыми тикетами убрать нельзя. Отказ factory — проект ведёт фабрика (project_set).",
  example: { project: "site", repo: "team/roles" },
  input: z.object({ project: z.string(), repo: z.string() }),
  output: z.object({ commit: z.string(), roles: z.number(), boards: z.number() }),
});

export const workshopGet = request("workshop.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Определение мастерской проекта: роли с обязанностями и досками, доски с хозяевами, числа, подключения; откуда и когда применено. project — номер проекта (сессии не нужен). Отказы: no_workshop — определение не применено; factory — проект ведёт фабрика.",
  example: {},
  input: z.object({ project: z.string().optional() }),
  output: z.object({ project: z.string(), repo: z.string(), commit: z.string(), at: z.number(), def: WorkshopDef }),
});

export const boardGet = request("board.get", {
  owner: "workshop", target: "service", reads: true,
  tool: "Доски мастерской: открытые тикеты коротко — номер, заголовок, свободен (free) или взят (taken) и кем, срочный, когда заведён и изменён; срочные первыми, потом старшие; closed — счёт закрытых по исходам. Бери перед работой: что свободно и что уже делают. board — одна доска. ticket — один тикет целиком: суть, условие готовности, хронология, часть для машин (machine, links); номер тикета — проект-wчисло. project — номер проекта (сессии не нужен).",
  example: { board: "problems" },
  input: z.object({ project: z.string().optional(), board: z.string().optional(), ticket: z.string().optional() }),
  output: z.object({ boards: z.array(WsBoard).optional(), ticket: WsTicket.optional() }),
});

export const boardDo = request("board.do", {
  owner: "workshop", target: "service",
  tool: "Действие с тикетом доски — do. post — завести: board, title (что болит, словами человека), gist (суть: что и зачем, без «как»), ready (готово, когда…); ответ называет similar — похожие открытые тикеты: тот же случай — допиши строку туда и слей свой (merge). Пост службы — с key: пока тикет с этим ключом открыт, событие — строка в нём и счётчик count, а не новый тикет. add — дописать: line — строка хронологии, одна фраза; machine — в часть для машин (журналы, запросы, сырьё — без предела); links — ссылки (PR, число, сообщение, тикеты). edit — переписать title, gist, ready: прежний заголовок уходит в хронологию. take — взять: держатель один, взят другим — отказ taken с его именем. give — отдать на доску: line — что сделано и что мешает. move — перенести: board. merge — слить дубль в into: строки переезжают, исход «дубль». close — закрыть: outcome done — сделано, только с фактом: закрывает человек, а тикет со ссылкой number:имя — книга метрик, когда число в цели; сессии отказ no_fact (положи вопрос на доску человека); dropped — снято, false — ложная тревога: line — кто решил и почему. urgent — срочный (urgent: false — снять). Чужой взятый тикет возвращает, переписывает и закрывает человек и роль-хозяин доски. line и machine можно дать любому действию. Строки «взял», «отдал», «перенёс», «слил», «закрыл», «переписал» пишет система. notes — замечания к части для людей, запись прошла: «длинно» — заголовок длиннее 80 знаков, суть длиннее трёх строк, строка длиннее 150; «служебное» — путь, имя инструмента или номер тикета: их место — machine и links. Назначить тикет нельзя: он никого не будит. Отказы: no_ticket, no_board, closed, not_yours, bad_input.",
  example: { do: "take", ticket: "site-w12" },
  input: z.object({
    do: WsDo, project: z.string().optional(), ticket: z.string().optional(), board: z.string().optional(), title: z.string().min(1).optional(), gist: z.string().optional(), ready: z.string().optional(),
    line: z.string().min(1).optional(), machine: z.string().optional(), links: z.array(z.string().min(1)).optional(), into: z.string().optional(), outcome: WsOutcome.optional(), urgent: z.boolean().optional(),
    key: z.string().min(1).optional(),
  }),
  output: z.object({ id: z.string(), state: WsState, board: z.string(), count: z.number().optional(), similar: z.array(WsRow).optional(), notes: z.array(Note).optional() }),
});
