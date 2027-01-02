// Основа «Мастерской»: записи проекта, его определение, картина флота и то, что читают и побудка (wake.ts), и действия с тикетом (action.ts), —
// стопка тикета, строка истории флота, «держатель ушёл». Стрелка одна: основа ← побудка ← доски.
// Схему существующих таблиц (def, tickets, lines, facts, came, seen, pending) не меняем: CREATE TABLE IF NOT EXISTS живую таблицу не правит, кодовых
// миграций нет — новая колонка положила бы доски проекта с прежними записями. Новое состояние — новой таблицей.
import { bySerial, actingDef, caseId, caseOf, changedWhat, errFields, HUMAN, kindOf, linkOf, machineOf, type Model, newId, prOf, Refusal, roleOf, type SessionRow, termMs, utcOf, utcWord, WorkshopDef, type WsOutcome, type WsPause, type WsState, type WsTerm, type WsWhen } from "@sb/protocol";
import { changed, type Ctx, type Env, outside, type Outside } from "../../env.ts";
import { peopleIn, projectFor, sessionsOf } from "../../project.ts";
import { type Db, type Op, records } from "../../records.ts";
import { line as historyLine } from "../analytics/contract.ts";
import { ensure, set } from "../clock/contract.ts";
import { here, savedIn, type Saved } from "../work/contract.ts";
import type { Errand } from "./errands.ts";

export const NAME = "workshop";
/** Сколько знаков чужой строки идёт в сводку. */
const SAID = 200;

const SCHEMA = [
  // применённое определение: откуда и с какого коммита
  "CREATE TABLE IF NOT EXISTS def (one INTEGER PRIMARY KEY CHECK (one = 1), repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, json TEXT NOT NULL)",
  // текст непрерывного режима из файла, который назвало применённое определение; не назвало — строки нет
  "CREATE TABLE IF NOT EXISTS persist (one INTEGER PRIMARY KEY CHECK (one = 1), text TEXT NOT NULL)",
  // holder — постоянный номер сессии или адрес человека; rev — метка последней правки, у каждой правки своя: правка проходит, только если
  // метка не сменилась с чтения, а её строки хронологии ложатся, только если метка тикета — её. key — ключ машинного поста: открытый тикет
  // с ключом один; count — сколько раз пришло его событие
  `CREATE TABLE IF NOT EXISTS tickets (n INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, title TEXT NOT NULL, gist TEXT NOT NULL, ready TEXT NOT NULL,
    machine TEXT NOT NULL, links TEXT NOT NULL, state TEXT NOT NULL, holder TEXT, outcome TEXT, fact TEXT, urgent INTEGER NOT NULL, by TEXT NOT NULL,
    since INTEGER NOT NULL, moved INTEGER NOT NULL, rev TEXT NOT NULL, key TEXT, count INTEGER NOT NULL DEFAULT 1)`,
  // счёт закрытых по доскам и исходам — по одному индексу: закрытых больше тысячи, и строк таблицы он не открывает
  "CREATE INDEX IF NOT EXISTS tickets_ended ON tickets (state, board, outcome, moved)",
  "CREATE INDEX IF NOT EXISTS tickets_key ON tickets (key) WHERE key IS NOT NULL",
  // sys — чья строка и о чём (LINE): 0 — слова роли или человека, иначе строка службы
  "CREATE TABLE IF NOT EXISTS lines (n INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, text TEXT NOT NULL, sys INTEGER NOT NULL)",
  // ключ машинного поста → его последний тикет: слияние переводит ключ на тикет, с которым слили. Ключа здесь нет — его держит колонка
  // tickets.key последнего тикета с ним: так живут ключи, заведённые до этой таблицы
  "CREATE TABLE IF NOT EXISTS keys (key TEXT PRIMARY KEY, n INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS lines_n ON lines (n)",
  // исход запроса на слияние — у запроса, а не у тикета: merged — слит, closed — закрыт без слияния; строки нет — запрос открыт. n — 0; у прежних строк — номер тикета, он ничего не значит
  // holds — слово книги о своём числе: в цели, держится до часа at; строки нет — ждать нечего
  "CREATE TABLE IF NOT EXISTS facts (n INTEGER NOT NULL, link TEXT NOT NULL, word TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (n, link))",
  "CREATE INDEX IF NOT EXISTS facts_link ON facts (link)",
  // срок тикета: до часа at он ждёт, в час случится text (or). Новый срок заменяет прежний; сменились держатель, состояние или доска — срока нет
  "CREATE TABLE IF NOT EXISTS terms (n INTEGER PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL)",
  // команда срока (WsWhen): живёт и уходит вместе с ним
  "CREATE TABLE IF NOT EXISTS conds (n INTEGER PRIMARY KEY, json TEXT NOT NULL)",
  // поручение: asker — номер поручившей сессии; passes — сколько было передач, 0 — тикет себе; told — держателю сказано, что ход кончается без решения. Тикет ушёл
  // на доску или закрыт — строки нет, он обычный; у закрытого тикета себе она остаётся
  "CREATE TABLE IF NOT EXISTS errands (n INTEGER PRIMARY KEY, asker TEXT NOT NULL, passes INTEGER NOT NULL, told INTEGER NOT NULL)",
  // кто спросил человека: asker — номер сессии, которая положила тикет на его доску. Унесли с доски или закрыли — строки нет; взяли и вернули —
  // вопрос прежний
  "CREATE TABLE IF NOT EXISTS questions (n INTEGER PRIMARY KEY, asker TEXT NOT NULL)",
  // что уже сказано побудкой: who — роль (новое на её досках) или позывной работника (строки его тикетов); line и ticket — номер последней
  // строки хронологии и последнего тикета, вошедших в сводку
  "CREATE TABLE IF NOT EXISTS seen (who TEXT PRIMARY KEY, line INTEGER NOT NULL, ticket INTEGER NOT NULL)",
  // ящик: строка, которой нет в тикете, ждёт побудки. role — чей: имя роли, номер сессии; строка, которую сейчас везут машине, — в своём
  // ящике с меткой отправки (wake.ts). key — event:номер у события, имя у числа роли вне цели: новая строка числа заменяет прежнюю
  "CREATE TABLE IF NOT EXISTS pending (role TEXT NOT NULL, key TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (role, key))",
  // кому о стоящем тикете уже сказано и когда: step — ступень очереди (stand.ts); тикет двигался позже at — счёт заново. n = 0 — последнее
  // уведомление человеку о стоящем
  "CREATE TABLE IF NOT EXISTS said (n INTEGER PRIMARY KEY, step INTEGER NOT NULL, at INTEGER NOT NULL)",
  // последний ответ проверки с расписанием о тикете: yes — «да» (тикет ещё держит другое ожидание), early — «рано», no — «нет»,
  // failed — команда не запустилась; lost — тоже, а последний её ответ — «рано»; rounds — сколько раз «нет» пришло за «рано»: круги правки
  "CREATE TABLE IF NOT EXISTS answers (n INTEGER NOT NULL, name TEXT NOT NULL, word TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, rounds INTEGER NOT NULL, PRIMARY KEY (n, name))",
  // числа книги: цель при последнем снимке — сменили её в определении, строка ляжет в открытые тикеты числа; «было» открытого тикета со ссылкой на число: значение, когда
  // ссылка легла, числа тогда ещё не мерили — NULL; число снова в цели, но ещё не вернулось: since — с какого часа в цели подряд, NULL — отсчёт прервало «рано»
  "CREATE TABLE IF NOT EXISTS goals (name TEXT PRIMARY KEY, goal TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS befores (name TEXT NOT NULL, ticket TEXT NOT NULL, value REAL, PRIMARY KEY (name, ticket))",
  "CREATE TABLE IF NOT EXISTS holds (name TEXT PRIMARY KEY, since INTEGER)",
  // пауза мастерской проекта: строка есть — пауза; кто и когда поставил
  "CREATE TABLE IF NOT EXISTS paused (one INTEGER PRIMARY KEY CHECK (one = 1), at INTEGER NOT NULL, by TEXT NOT NULL)",
  // срок стоящей паузы: до какого часа, что тогда сделают (text) и кого разбудить: who — номер сессии или адрес человека. Час прошёл — строка
  // остаётся: пауза стоит дольше обещанного. Паузу сняли — строки нет
  "CREATE TABLE IF NOT EXISTS pauseterm (one INTEGER PRIMARY KEY CHECK (one = 1), at INTEGER NOT NULL, text TEXT NOT NULL, who TEXT NOT NULL)",
];
export const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);
/** Мастерская проекта на паузе: никого не будят, такты, проходы чисел и проверок не идут. Ответ — с какого часа, чья и до какого часа. */
export async function paused(d: Db): Promise<WsPause | null> {
  const p = await d.first<{ at: number; by: string; till: number | null; word: string | null }>("SELECT p.at, p.by, t.at AS till, t.text AS word FROM paused p LEFT JOIN pauseterm t ON t.one = p.one");
  return p && { at: p.at, by: p.by, ...(p.till === null ? {} : { till: p.till, or: p.word! }) };
}

/** Записи проекта и мир вокруг на одно действие. after — что идёт следом за записью: у запроса — после ответа, у срока и события — сразу. */
export type Place = { env: Env; w: Outside; fleet: string; project: string; d: Db; trace: string; after: (work: Promise<unknown>) => unknown };
export const placeOf = (env: Env, w: Outside, fleet: string, project: string, trace = newId("t"), after: Place["after"] = (work) => work): Place => ({ env, w, fleet, project, d: db(env, fleet, project), trace, after });
/** Применённая мастерская проекта на одно действие: картина флота и каталоги моделей провайдеров спрашиваются раз. */
export type Shop = Place & { def: WorkshopDef; sessions: () => Promise<SessionRow[]>; models: Map<string, Promise<Model[]>> };
export function shopOf(p: Place, def: WorkshopDef, have?: SessionRow[]): Shop {
  let got = have && Promise.resolve(have);
  return { ...p, def, sessions: () => (got ??= sessionsOf(p.w, p.fleet)), models: new Map() };
}

export type Stored = {
  n: number; board: string; title: string; gist: string; ready: string; machine: string; links: string; state: WsState; holder: string | null;
  outcome: WsOutcome | null; fact: string | null; urgent: number; by: string; since: number; moved: number; rev: string; key: string | null; count: number;
};
/** Строка доски и мера похожести читают это: части для машин (machine, links) в чтении многих тикетов нет — она без предела длины. */
export const ROW = "n, board, title, gist, state, holder, outcome, urgent, since, moved, key, count";
/** Условия запроса к тикетам. Открытые — перечнем: «не закрыт» база ищет не по индексу, а просмотром всех, и закрытых тоже. Закрытые из
 *  названных номеров — с плюсом у состояния: он уводит базу от индекса состояния к номерам, иначе она читает всех закрытых. */
export const OPEN = "state IN ('free', 'taken')", CLOSED_OF = "+state = 'closed' AND n IN (SELECT value FROM json_each(?))";
/** Тикет себе — ожидание своей сессии (own правил поручения): остальным он не дело. Запись остаётся и у закрытого: ни в счёт, ни в чтение досок он не идёт. */
export const AWAITS = "n IN (SELECT n FROM errands WHERE passes = 0)";
export type Row = Pick<Stored, "n" | "board" | "title" | "gist" | "state" | "holder" | "outcome" | "urgent" | "since" | "moved" | "key" | "count">;
type Applied = Saved;

// Буква w отличает номер тикета от прочих «слово-число»: номера стоят в истории флота, документах и PR.
export const idOf = (project: string, n: number) => `${project}-w${n}`;
const TICKET = /^(.+)-w([1-9]\d*)$/;
const SHORT = /^w[1-9]\d*$/;
/** Номер, каким тикет назвали, — полным: короткий (w41) — тикет проекта запроса. Дальше входа короткого номера нет: в записях, ответах и истории он полный. */
export const full = (project: string, id: string): string => (SHORT.test(id) ? `${project}-${id}` : id);
/** Номер тикета → проект и число: poe2-w41. */
export function parse(id: string): { project: string; n: number } {
  const m = TICKET.exec(id);
  if (!m) throw new Refusal("no_ticket", `тикета ${id} нет: номер тикета — w41 у своего проекта, у другого — проект-w41`);
  return { project: m[1]!, n: Number(m[2]) };
}

/** Номер тикета этого проекта из его ссылки; ссылка на другое — undefined. */
export const ownOf = (project: string, link: string): number | undefined => {
  const m = TICKET.exec(link);
  return m && m[1] === project ? Number(m[2]) : undefined;
};
/** Число книги, которое держит тикет: ссылка на число из определения. Убранное из определения книга уже не снимет — оно не держит. */
export const numberOf = (def: WorkshopDef, links: string[]): string | undefined => links.find((l) => { const x = linkOf(l); return x.kind === "number" && !!def.numbers[x.name]; });
/** Имена проверок из ссылок тикета. */
export const checksOf = (links: string[]): string[] => links.map(linkOf).flatMap((x) => (x.kind === "check" ? [x.name] : []));

/** Сохранённое определение проекта — единственное место, где его читают; нет — null. */
export const saved = (env: Env, fleet: string, project: string): Promise<{ def: WorkshopDef; row: Applied } | null> => savedIn(db(env, fleet, project), WorkshopDef, project, "old_workshop", "workshop_apply");
/** Начало слова хозяйке доски о сроке свободного тикета: то же самое стоит строкой в тикете. */
export const FREE_DUE = "— у свободного ";
/** Последняя строка тикета, который переехал на Верфь: за нею — номер дела. */
export const MOVED = "закрыл: снято — переехало: ";
/** Своё определение проекта, который живёт на мастерской; нет его — null. Проект на Верфи — отказ с именем её инструментов, а назван тикет — и с номером дела, которым он стал; назвали дело — с вызовом, который его откроет.
 *  Модель спрашивают всегда: определение лежит здесь и посреди переезда, а работать по нему уже нельзя. */
export async function ownDef(env: Env, fleet: string, project: string, ticket?: string): Promise<{ def: WorkshopDef; row: Applied } | null> {
  const mine = here(env, fleet, project, NAME, async () => {
    const deed = ticket ? caseOf(ticket) : undefined, to = ticket && !deed && (await db(env, fleet, project).first<{ text: string }>("SELECT text FROM lines WHERE n = ? AND substr(text, 1, ?) = ?", parse(ticket).n, MOVED.length, MOVED))?.text.slice(MOVED.length);
    return `проект ${project} — на Верфи: вместо досок yard_get и yard_do. ${deed ? `Дело открывает yard_get {ticket: "${caseId(deed.project ?? project, deed.n)}"}` : to ? `${ticket} теперь ${to}` : 'Прежний тикет — yard_get {ticket: "w41"}: он стал делом'}`;
  });
  return (await Promise.all([saved(env, fleet, project), mine]))[0];
}
/** Действующее определение проекта: своё либо встроенное; row — применённое, у встроенного его нет. */
export const applied = async (env: Env, fleet: string, project: string, ticket?: string): Promise<{ def: WorkshopDef; row?: Applied }> => { const own = await ownDef(env, fleet, project, ticket); return { ...own, def: actingDef(project, own?.def) }; };
/** Определение для работы, которую никто не ждёт с ответом (срок часов, событие снаружи): прежняя форма — строка журнала lost, а не отказ. */
export const quietly = (env: Env, w: Outside, fleet: string, project: string, lost: string, data: Record<string, unknown> = {}) => applied(env, fleet, project).catch((e: unknown) => {
  if (!(e instanceof Refusal)) throw e;
  w.log.warn(lost, { module: NAME, fleet, project, ...data, ...errFields(e) });
  return null;
});
/** Мастерская идёт — работе по сроку, и соседу по службам: её определение. На паузе — молча null: спросят со следующего срока после снятия. */
export const running = async (env: Env, w: Outside, fleet: string, project: string, lost: string, data: Record<string, unknown> = {}) =>
  (await paused(db(env, fleet, project))) ? null : quietly(env, w, fleet, project, lost, data);

/** Держатель словами: позывной сессии с этим номером сейчас; сессии нет в картине — её номер. */
export const holderName = (holder: string, sessions: SessionRow[]): string => bySerial(sessions, holder)?.callsign ?? holder;
/** Чья сессия: работник роли — сессия с позывным работника И проектом этой мастерской. Сессия с тем же позывным в другом проекте или без
 *  проекта работником не бывает: её не останавливают, не будят и строкой роли не показывают. Правило одно — здесь; через него идут применение,
 *  побудка, панель и «держатель — работник роли». */
export const ours = (project: string, s: SessionRow | undefined): boolean => s?.spec.project === project;
/** Роль сессии в мастерской проекта; чужая сессия и сессия вне ролей — undefined. */
export const roleIn = (def: WorkshopDef, project: string, s: SessionRow | undefined): string | undefined => (s && ours(project, s) ? roleOf(def.roles, s.callsign) : undefined);
/** Позывной работника занят чужой сессией — причина словами; свободен или у своей — undefined. */
export function taken(project: string, sessions: SessionRow[], callsign: string): string | undefined {
  const s = sessions.find((x) => x.callsign === callsign);
  return !s || ours(project, s) ? undefined : `позывной занят сессией ${s.spec.project ? `проекта ${s.spec.project}` : "без проекта"}: смените имя роли`;
}
const say = (p: Place, what?: string) => changed({ platform: p.w.platform, fleet: p.fleet, trace: p.trace }, NAME, what);
/** Страницам: сменились тикеты проекта. */
export const said = (p: Place) => say(p, changedWhat("workshop", p.project));
/** Страницам: определение применено или сменилась пауза — устарело всё, что они читали у мастерской. */
export const redefined = (p: Place) => say(p);
export const cut = (text: string, max = SAID) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** Вид строки хронологии: слова роли или человека; строка службы; взятие — голое и с пояснением; повтор события по ключу; передача поручения; told —
 *  держателю она пришла своей побудкой, и сводка её не повторяет. */
export const LINE = { words: 0, service: 1, took: 2, tookWhy: 3, again: 4, passed: 5, told: 6 } as const;
export type Line = { text: string; sys: number; by?: string };
/** Правка тикета: что меняется, строки хронологии, записи той же пачкой (also — с условием «правка прошла») и условие на другой тикет
 *  (guard). term — новый срок, null — снять; сменились держатель, состояние или доска — прежний срок снят и так.
 *  asker — кто этой правкой спросил человека; тикет унесён с доски или закрыт — спросившей нет.
 *  errand — запись поручения, null — тикет стал обычным; ушёл из рук на доску или закрыт — записи нет и так. kind, text, data — её строка в истории флота; text не назван — слова её строк. */
/** Срок с командой, которая приводит его час раньше. */
export type Term = WsTerm & { when?: WsWhen };
export type Edit = { kind: string; by: string; set?: Partial<Omit<Stored, "n" | "rev" | "moved">>; lines?: Line[]; term?: Term | null; errand?: Errand | null; asker?: string; also?: (passed: Op) => Op[]; guard?: Op; text?: string; data?: Record<string, unknown> };
/** Записи о тикете, которого называет условие which: строка хронологии; срок — новый заменяет прежний, null — снять; поручение — так же. Одни у
 *  нового тикета и у правки прочитанного. */
export const lineOp = (l: Line, by: string, now: number, [which, ...params]: Op): Op =>
  [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, ? FROM tickets WHERE ${which}`, now, l.by ?? by, l.text, l.sys, ...params];
export const termOps = (term: Term | null, [which, ...params]: Op): Op[] => [
  ...["terms", "conds"].map((x): Op => [`DELETE FROM ${x} WHERE n IN (SELECT n FROM tickets WHERE ${which})`, ...params]),
  ...(term ? [[`INSERT INTO terms (n, at, text) SELECT n, ?, ? FROM tickets WHERE ${which}`, term.at, term.or, ...params] as Op] : []),
  ...(term?.when ? [[`INSERT INTO conds (n, json) SELECT n, ? FROM tickets WHERE ${which}`, JSON.stringify(term.when), ...params] as Op] : []),
];
/** Срок тикета, как его поставили. */
export async function termOf(d: Db, n: number): Promise<Term | undefined> {
  const x = await d.first<{ at: number; text: string; json: string | null }>("SELECT x.at, x.text, c.json FROM terms x LEFT JOIN conds c ON c.n = x.n WHERE x.n = ?", n);
  return x ? { at: x.at, or: x.text, ...(x.json ? { when: JSON.parse(x.json) as WsWhen } : {}) } : undefined;
}
export const askerOp = (asker: string | null, [which, ...params]: Op): Op => (asker
  ? [`INSERT INTO questions (n, asker) SELECT n, ? FROM tickets WHERE ${which} ON CONFLICT (n) DO UPDATE SET asker = excluded.asker`, asker, ...params]
  : [`DELETE FROM questions WHERE n IN (SELECT n FROM tickets WHERE ${which})`, ...params]);
export const errandOp = (e: Errand | null, [which, ...params]: Op): Op => (e
  ? [`INSERT INTO errands (n, asker, passes, told) SELECT n, ?, ?, ? FROM tickets WHERE ${which} ON CONFLICT (n) DO UPDATE SET asker = excluded.asker, passes = excluded.passes, told = excluded.told`, e.asker, e.passes, e.told ? 1 : 0, ...params]
  : [`DELETE FROM errands WHERE n IN (SELECT n FROM tickets WHERE ${which})`, ...params]);
/** Записать правку прочитанного тикета — одна пачка, всё или ничего: проходит, только если тикет не менялся с чтения, — из двух
 *  одновременных проходит одна. Прошла — страницам «изменилось», в историю флота строка. Ответ — прошла ли. */
export async function edit(p: Place, t: Pick<Stored, "n" | "board" | "state" | "holder" | "rev" | "urgent">, e: Edit): Promise<boolean> {
  const now = Date.now(), rev = newId("w"), set = { ...e.set, moved: now, rev }, lines = e.lines ?? [], guard = e.guard ?? [""];
  const passed: Op = ["(SELECT rev FROM tickets WHERE n = ?) = ?", t.n, rev], it: Op = ["n = ? AND rev = ?", t.n, rev];
  const [done] = await p.d.batch([
    [`UPDATE tickets SET ${Object.keys(set).map((k) => `${k} = ?`).join(", ")} WHERE n = ? AND rev = ?${guard[0]} RETURNING n`, ...Object.values(set), t.n, t.rev, ...guard.slice(1)],
    ...(e.also?.(passed) ?? []),
    ...(e.term !== undefined || ["holder", "state", "board"].some((k) => k in set) ? termOps(e.term ?? null, it) : []),
    ...(e.errand !== undefined || (e.set?.state && e.set.state !== "taken") ? [errandOp(e.errand ?? null, e.set?.state === "closed" ? [`${it[0]} AND NOT ${AWAITS}`, ...it.slice(1)] : it)] : []),
    ...(e.asker !== undefined || e.set?.board || e.set?.state === "closed" ? [askerOp(e.asker ?? null, it)] : []),
    ...lines.map((l) => lineOp(l, e.by, now, it)),
  ]);
  if (!done!.length) return false;
  const is = { ...t, ...e.set };
  await p.after(said(p).then(() => history(p, {
    msg: "ticket", kind: e.kind, who: e.by, text: e.text ?? lines.map((l) => l.text).join("\n"),
    data: { ticket: idOf(p.project, t.n), board: is.board, state: is.state, by: e.by, ...(is.holder ? { holder: is.holder } : {}), ...(is.outcome ? { outcome: is.outcome } : {}), ...(is.fact ? { fact: is.fact } : {}), ...hot(is), ...e.data },
  })));
  return true;
}

/** Люди мастерской — кого зовут и кому говорят. */
export const peopleOf = ({ w, fleet, project, def }: Shop): Promise<string[]> => peopleIn(w, fleet, project, def.call);

/** Срочность тикета в строке истории флота: событие срочного тикета несёт urgent — так «срочные свободные» читаются из истории. */
export const hot = (t: { urgent?: number | boolean | null }) => (t.urgent ? { urgent: true } : {});
/** Стопка тикета в событии истории: waits — сколько у открытого тикета открытых ожиданий и срок после события, тем же правилом, что доска
 *  и панель (waiting). По нему меры отличают «ждёт» от «можно брать»; ничего не ждёт, закрыт или тикет себе — он и есть ожидание — поля нет. */
async function pile({ env, fleet, project, d }: Place, data: Record<string, unknown>): Promise<{ waits?: number }> {
  if (data.state === "closed") return {};
  const n = parse(String(data.ticket)).n;
  const t = await d.first<{ n: number; links: string }>(`SELECT n, links FROM tickets WHERE n = ? AND state <> 'closed' AND NOT ${AWAITS}`, n);
  const is = t && (await waiting(d, project, (await applied(env, fleet, project)).def, [t])).get(n)!, waits = is ? is.waits.length + (is.term ? 1 : 0) : 0;
  return waits ? { waits } : {};
}
/** Строка истории флота от мастерской; проект в ней — всегда. Не записалась — строка журнала службы. */
export const history = (p: Place, l: { msg: string; kind: string; who: string; text: string; data: Record<string, unknown> }): Promise<void> =>
  (l.msg === "ticket" ? pile(p, l.data) : Promise.resolve({}))
    .then((more) => historyLine(p.env, p.w.fetch, p.fleet, { file: NAME, msg: l.msg, kind: l.kind, machine: machineOf(l.who) ?? "", session: kindOf(l.who) === "session" ? l.who : "", text: l.text.slice(0, 500), data: { project: p.project, ...l.data, ...more } }))
    .catch((e: unknown) => p.w.log.warn("строка истории мастерской не записалась", { module: NAME, fleet: p.fleet, ...errFields(e) }));

/** Строка о взятии тикета — условием запроса: по ней сводка отличает строки нынешней свободы тикета от прежних. */
export const tookLine = (sys: string) => `${sys} IN (${LINE.took}, ${LINE.tookWhy})`;

/** Свободный тикет доски человека, который положила туда сессия (asker), кто бы его ни завёл: со сроком — вопрос (дело идёт по рекомендации,
 *  человек может возразить до часа), без срока — проверка, которую он сам попросил показать. Сессия не спрашивала — это его дело, взятый — дело
 *  держателя: не вопрос. Держатель взятого вопроса ушёл — тикет читается проверкой намеренно: дело не доделано, ссылающиеся его и ждут. */
export const asking = (def: WorkshopDef, t: Pick<Stored, "board" | "state">, q: { asker?: string | null; term?: unknown }): "question" | "check" | null =>
  def.boards[t.board]?.owner !== HUMAN || t.state !== "free" || !q.asker ? null : q.term ? "question" : "check";
/** Кто спросил человека этим тикетом и до какого часа. */
export const questionOf = async (d: Db, n: number): Promise<{ asker?: string; term?: number }> =>
  (await d.first<{ asker: string; term: number }>("SELECT q.asker, x.at AS term FROM questions q LEFT JOIN terms x ON x.n = q.n WHERE q.n = ?", n)) ?? {};
/** Открытые тикеты, которые держат тех, кто на них ссылается: номер → ссылки. Доска человека не держит никого, кроме взятого держателем
 *  и проверки, которую человек просил показать. */
export async function holding(d: Db, project: string, def: WorkshopDef): Promise<Map<string, string[]>> {
  const open = await d.all<Pick<Stored, "n" | "board" | "state" | "links"> & { asker: string | null; term: number | null }>(`SELECT t.n, t.board, t.state, t.links, q.asker, x.at AS term FROM tickets t LEFT JOIN questions q ON q.n = t.n LEFT JOIN terms x ON x.n = t.n WHERE t.${OPEN}`);
  return new Map(open.filter((t) => t.state === "taken" || def.boards[t.board]?.owner !== HUMAN || asking(def, t, t) === "check").map((t) => [idOf(project, t.n), JSON.parse(t.links) as string[]]));
}

/** Ожидания тикета: открытые ссылки и срок. till — час, раньше которого не ответит проверка или не вернётся число: ожидание → час; ни одна не назвала — поля нет. */
export type Waits = { waits: string[]; term?: WsTerm; till?: Record<string, number> };
/** Последний ответ проверки о тикете: at — когда он сменился. */
type Answer = { n: number; name: string; word: string; text: string; at: number };
/** Час в начале слов «рано» проверки и числа — тем видом, каким службы пишут сроки: «до 2026-12-24 14:50 UTC: прошло 4 ч из 24». */
const TILL = /(?<=^(?:check|number):.* — рано: )до \d{4}-\d\d-\d\d \d\d:\d\d UTC(: |$)/;
/** Слова ожидания без часа — там, где он сказан числом. */
export const bare = (wait: string): string => wait.replace(TILL, "").replace(/: $/, "");
/** Чего ждёт каждый из тикетов — то, у чего есть кончающий: запрос на слияние без исхода, открытый тикет (вопрос человеку никого не держит), проверка с расписанием, пока она
 *  не спрошена или отвечает «рано», число книги, пока оно в цели и держится, и срок. Число вне цели и проверка без расписания — условие готовности: закрывают, но не держат. Правило
 *  одно доске, панели, такту и «сделано». answer — последний ответ проверки по её имени. */
export async function waiting(d: Db, project: string, def: WorkshopDef, held: { n: number; links: string }[]): Promise<Map<number, Waits & { answer(name: string): Answer | undefined; /** когда последний раз сменился ответ «рано» */ answered?: number }>> {
  if (!held.length) return new Map();
  const ns = JSON.stringify(held.map((t) => t.n)), mine = "WHERE n IN (SELECT value FROM json_each(?))";
  const [facts, terms, answers] = await d.batch([
    ["SELECT link, at FROM facts WHERE link IN (SELECT value FROM json_each(?))", JSON.stringify(held.flatMap((t) => (JSON.parse(t.links) as string[]).map((l) => prOf(l) ?? l)))], [`SELECT n, at, text FROM terms ${mine}`, ns], [`SELECT n, name, word, text, at FROM answers ${mine}`, ns],
  ]);
  const lastOf = new Map((answers as Answer[]).map((a) => [`${a.n} ${a.name}`, a])), early = new Map<number, number>();
  for (const a of answers as Answer[]) if (a.word === "early") early.set(a.n, Math.max(a.at, early.get(a.n) ?? 0));
  const termOf = new Map((terms as { n: number; at: number; text: string }[]).map((x) => [x.n, { at: x.at, or: x.text }]));
  const decided = new Map((facts as { link: string; at: number }[]).map((f) => [f.link, f.at]));
  // открытый тикет из ссылок — ожидание, кто бы на кого ни ссылался: кольцо ожиданий не пускает запись ссылки (ring)
  const alive = held.some((t) => t.links !== "[]") ? await holding(d, project, def) : new Map<string, string[]>();
  return new Map(held.map((t) => {
    const term = termOf.get(t.n), answer = (name: string) => lastOf.get(`${t.n} ${name}`), waits = (JSON.parse(t.links) as string[]).flatMap((l) => {
      const { kind, name } = linkOf(l), a = kind === "check" ? answer(name) : undefined;
      // «нет» и сбой запуска проверки — не ожидание: дело за держателем
      if (kind === "check") return !def.checks[name]?.every || (a && a.word !== "early") ? [] : [a ? `${l} — рано${a.text ? `: ${a.text}` : ""}` : l];
      if (kind === "number") return def.numbers[name]?.hold && decided.has(l) ? [`${l} — рано: до ${utcWord(decided.get(l)!)}: в цели, держится`] : [];
      return (kind === "pr" ? !decided.has(name) : alive.has(l)) ? [l] : [];
    });
    const till = Object.fromEntries(waits.flatMap((w) => { const at = utcOf(TILL.exec(w)?.[0] ?? ""); return at === undefined ? [] : [[w, at]]; }));
    return [t.n, { waits, answer, ...(early.has(t.n) ? { answered: early.get(t.n)! } : {}), ...(term ? { term } : {}), ...(Object.keys(till).length ? { till } : {}) }];
  }));
}

/** Проход мастерской проекта: сроки тикетов, чей час пришёл. Срок зовёт его ещё и в свой час — правилом на один раз. */
export const STAND = "workshop.stand";
const standTimer = (project: string, n?: number) => `${NAME}/${project}/stand${n === undefined ? "" : `/${n}`}`;
const STAND_MS = 10 * 60_000;
/** Мастерская проекта для соседа по службам: определение прочитано сейчас. */
export const shopIn = async (env: Env, w: Outside, fleet: string, project: string, trace?: string): Promise<Shop> => shopOf(placeOf(env, w, fleet, project, trace), (await applied(env, fleet, project)).def);
/** Доска есть в определении — её имя; нет — отказ со списком. */
export const boardIn = ({ def }: Pick<Shop, "def">, name: string): string => {
  if (!def.boards[name]) throw new Refusal("no_board", `доски ${name} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
  return name;
};
/** Доска, на которую ложится адресованное роли без вручения: первая её; роли нет, или досок у неё нет — доска событий. */
export const deskOf = ({ def }: Pick<Shop, "def">, role = ""): string | undefined => def.roles[role]?.boards[0] ?? def.events;
/** Записи проекта из запроса. */
export const placeIn = (ctx: Ctx, project: string): Place => placeOf(ctx.env, outside(ctx), ctx.fleet, project, ctx.trace, (work) => ctx.after(work));
export const shop = async (ctx: Ctx, named?: string): Promise<string> => (await projectFor(ctx, named)).id;
/** Проект запроса о тикете: названный, из полного номера, а у короткого — проект сессии. Назвали номер дела — сперва модель проекта: на Верфи отказ говорит, чем его открыть. */
export async function shopOfTicket(ctx: Ctx, named?: string, ticket?: string): Promise<string> {
  const deed = ticket === undefined ? undefined : caseOf(ticket);
  const project = await shop(ctx, named ?? (deed ? deed.project : ticket === undefined || SHORT.test(ticket) ? undefined : parse(ticket).project));
  if (deed) await ownDef(ctx.env, ctx.fleet, project, ticket);
  return project;
}
/** Проход мастерской идёт раз в десять минут — с применения определения либо с первого нового тикета. */
export const watched = (p: Place) => ensure(p.env, p.fleet, { id: standTimer(p.project), kind: STAND, every: STAND_MS, input: { project: p.project } });
/** Команда срока тикета: спрашивается своим правилом часов, пока срок стоит. */
export const WHEN = "workshop.when";
/** Срок тикета n зовёт проход в свой час; час сорвался — срок увидит ближайший. Есть команда — её спрашивают каждые every. */
export async function onTime(p: Place, n: number, { at, when }: Term): Promise<void> {
  await set(p.env, p.fleet, { id: standTimer(p.project, n), kind: STAND, at, input: { project: p.project } });
  if (when) await set(p.env, p.fleet, { id: `${NAME}/${p.project}/when/${n}`, kind: WHEN, every: termMs(when.every), input: { project: p.project, n } });
}
