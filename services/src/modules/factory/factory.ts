// Фабрика: тикеты флота. Тикет — единица работы проекта: исполнитель, состояние и заметки с вердиктами; записи — объект на проект.
// Исполнитель — пост из определения проекта либо сессия по позывному. Пост — очередь роли: тикеты из неё берут его сессии,
// свободная — срочный, потом старший; тикет, который сессия уже вела (возврат, проснувшийся), ждёт её. У поста своё правило разговора
// (context): на границе тикетов разговор сессии продолжается или начинается заново — по предмету тикета (key). Пост «по предмету» отдаёт
// тикеты одного предмета одной сессии по очереди. У поста «по предмету» с корнем линий (lineRoot) предмет разговора — линия: место прямо
// под корнем; дорожки одной линии идут в одном разговоре и могут идти у двух сессий сразу, одна дорожка — у одной. Работу посту с раздающими (givers) дают только их сессии. Определение — файл factory.json
// в репозитории ролей, применяется явным вызовом; битое не применяется. Тикет отдаётся сессии запросом «дать работу» её машине; кончает
// работу вердикт — сессии, которая его ведёт, машины этой сессии или человека — либо срок. Тикеты заводят и правила входа из определения:
// по сроку правила идёт проверка-скрипт на машине, код 0 — тихо, иначе её вывод — находка: новый тикет или заметка в открытый с тем же
// ключом. Тем же событием правила приходит зов по имени (ticket.new {on}) и запрос на адрес с секретом (модуль «Входы»).
// Сессия, которая ведёт тикет, может усыпить его (место свободно) и передать другому исполнителю. Спящий тикет ждёт события, которое
// назвал: итога каждого названного тикета (сдан, снят или встал) или своего срока — будит первое; ещё его будит resume. Заметка не будит:
// она доходит до сессии при выдаче и отказом перед «сдал»; пишущему ответ называет, когда её прочтут, а закрытый тикет заметку не берёт. Итог тикета ложится одной заметкой в тикет, с которого он заведён, и в тикеты,
// которые его ждут.
// Правило входа с событием работы (when) — проверка: автор положил документ, выложил сайт или сказал «сдал» — тикет получает пост-проверяющий,
// а помнит он тикет, который автор держит в работе. Проверяющий сдаёт его списком замечаний; замечания идут автору заметкой. «Сдал» автора
// ждёт проверяющих: тикет спит с отложенным вердиктом — все ответили «чисто» — закрывается сам, есть замечания — возвращается той же сессии
// (второй возврат — «стоп»), проверка встала — встаёт следом.
// Тикет правила с циклом (тема) — работа: служба ведёт её по этапам цикла из определения. Этап-роль — тикет у поста этапа: его «сдал» —
// следующий этап, за последним работа закрыта; «вернул» — этап возврата и следующий круг, круг сверх предела — «стоп». Этап-проверка —
// работа спит без исполнителя: по часам идёт мера-команда, код 0 — вперёд, код «рано» — повтор через выдержку этапа до предела ожидания,
// иначе — назад с её выводом. Срок темы запускает её меру, только пока работы нет. Событие темы от сессии или человека не остаётся заметкой
// без читателя: спящую у исполнителя работу оно будит, работу на этапе-проверке возвращает на этап возврата; мера не закрывает работу
// поверх заметок сессий и людей, которых никто не читал.
// Сама Фабрика ничего не чинит и не повторяет: отказ машины, второй возврат и вышедший срок ставят тикет в «стоп» с причиной.
// «Стоп», который поставила платформа (служба или машина), идёт событием правила stop — тикетом посту-надзирателю; один раз на тикет.
// «Стоп» по слову сессии или человека, повторный «стоп» и «стоп» тикета самого надзирателя зовут людей проекта.
import {
  CALL_MS, canReach, checkOutcome, checkRun, contract, cycleEntry, type CycleDef, deliverTo, errFields, FACTORY, FACTORY_FILE, factoryApply, FactoryDef, factoryGet, factoryPause, type FactoryState, type FileIn, kindOf, MACHINE_RULES, machineOf, measureOutcome, newId, type PostDef, postOf, postSessions, type Problem, type Project, Refusal,
  RULE_CHECK_MS, type RuleDef, type RuleWhen, sessionName, type Spec, splitPiece, stageBack, type StageDef, stagePosts, termMs, type Ticket, type TicketAct, ticketList, ticketNew, type TicketNote, ticketSet, type TicketState, type Verdict, within,
} from "@sb/protocol";
import { type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { type Db, type Op, records } from "../../records.ts";
import { line as historyLine } from "../analytics/contract.ts";
import { drop, list as timers, next, on, set } from "../clock/contract.ts";
import { file, fleetRepos, merged } from "../github/contract.ts";
import { sendTo } from "../reach/contract.ts";
import { lineKey, lineOf, linesOf } from "./lines.ts";

const NAME = "factory";
/** Вид правила часов: срок тикета в работе. */
const TERM = "factory.term";
/** Вид правила часов: срок правила входа по времени. */
const RULE = "factory.rule";
/** Вид правила часов: спящий тикет дождался своего срока. */
const START = "factory.start";
/** Вид правила часов: мера работы, которая стоит на этапе-проверке. */
const STAGE = "factory.stage";
/** Возвратов тикету: второй ставит его в «стоп». */
const RETURNS = 2;
/** Место срочного тикета в очереди: впереди обычных (у них 0). */
const FIRST = -1;
/** Сколько знаков заметок идёт сессии разом — вместе с тикетом и в отказе перед «сдал»; что не вошло, читается ticket_list. */
const NOTES_OUT = 4000;
/** Сколько тикетов очереди поста с корнем линий читает одна раздача: голова очереди — срочные и старшие; остальные ждут следующей. */
const QUEUE = 500;
/** Настройка флота со списком репозиториев ролей: определение проекта читается только из них. */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS tickets (n INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, text TEXT NOT NULL, dest TEXT,
    state TEXT NOT NULL, session TEXT, target TEXT, runs TEXT NOT NULL DEFAULT '{}', by TEXT NOT NULL, why TEXT, key TEXT, rule TEXT,
    returns INTEGER NOT NULL DEFAULT 0, since INTEGER NOT NULL, moved INTEGER NOT NULL, term INTEGER, until INTEGER, start INTEGER,
    rank INTEGER NOT NULL DEFAULT 0, dropped INTEGER NOT NULL DEFAULT 0, files TEXT)`,
  "CREATE INDEX IF NOT EXISTS tickets_state ON tickets (state, dest)",
  "CREATE TABLE IF NOT EXISTS notes (n INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, verdict TEXT, text TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS notes_n ON notes (n, at)",
  // применённое определение: откуда и с какого коммита; пауза — рядом с ним
  "CREATE TABLE IF NOT EXISTS def (one INTEGER PRIMARY KEY CHECK (one = 1), repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, json TEXT NOT NULL, paused INTEGER NOT NULL DEFAULT 0)",
  // тикет → тикет, с которого он заведён: итог ляжет туда заметкой
  "CREATE TABLE IF NOT EXISTS parents (n INTEGER PRIMARY KEY, parent INTEGER NOT NULL)",
  // спящий тикет → тикет, итога которого он ждёт: строка уходит с итогом; строк не осталось — тикет просыпается
  "CREATE TABLE IF NOT EXISTS waits (n INTEGER NOT NULL, blocker INTEGER NOT NULL, PRIMARY KEY (n, blocker))",
  "CREATE INDEX IF NOT EXISTS waits_blocker ON waits (blocker)",
  // о чём разговор сессии поста: последний выданный ей тикет и его предмет — по ним решается «заново» и свой предмет в очереди
  "CREATE TABLE IF NOT EXISTS talks (session TEXT PRIMARY KEY, n INTEGER NOT NULL, key TEXT)",
  // тикет, который проверка вернула автору с замечаниями: строка уходит с первой записью автора (версия документа, сайт) или с его «сдал»
  "CREATE TABLE IF NOT EXISTS returned (n INTEGER PRIMARY KEY)",
  // работа темы → этап цикла, на котором она стоит, круг и время входа на этап; у тикета без цикла строки нет
  "CREATE TABLE IF NOT EXISTS works (n INTEGER PRIMARY KEY, stage TEXT NOT NULL, round INTEGER NOT NULL, entered INTEGER NOT NULL)",
  // отложенный «сдал»: тикет спит, пока его работу читают проверяющие, — чьё слово и с какой заметкой закроет его без нового хода
  "CREATE TABLE IF NOT EXISTS held (n INTEGER PRIMARY KEY, by TEXT NOT NULL, text TEXT NOT NULL)",
  // тикет-голос совета → работа темы и вход на этап-совет, к которому он относится; say — «за» (yes) или «против» (no), снятый голос слова не несёт
  // вставший тикет → номер последней заметки, показанной тому, кто его снимал: отказ снять приходит один раз на новые события
  "CREATE TABLE IF NOT EXISTS shown (n INTEGER PRIMARY KEY, seen INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS votes (n INTEGER PRIMARY KEY, work INTEGER NOT NULL, entered INTEGER NOT NULL, say TEXT)",
];
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);

/** Сессия, которая вела тикет: seen — номер последней заметки, которую она получила. */
type Run = { s: string; seen?: number };
type Stored = {
  n: number; title: string; text: string; dest: string | null; state: TicketState; session: string | null; target: string | null; runs: string;
  by: string; why: string | null; key: string | null; rule: string | null; returns: number;
  since: number; moved: number; term: number | null; until: number | null; start: number | null; rank: number; dropped: number; files: string | null;
  /** тикет, с которого этот заведён, и тикеты, которых он ждёт (номера через запятую), — у строки, прочитанной вместе с ними */
  parent?: number | null; waits?: string | null;
  /** этап, круг и время входа на этап — у работы темы */
  stage?: string | null; round?: number | null; entered?: number | null;
};
type Applied = { repo: string; sha: string; at: number; paused: number; json: string };
/** Чтение тикета вместе с тем, с кого он заведён, кого ждёт и на каком этапе цикла стоит. */
const WITH = "t.*, p.parent, (SELECT group_concat(w.blocker) FROM waits w WHERE w.n = t.n) AS waits, k.stage, k.round, k.entered FROM tickets t LEFT JOIN parents p ON p.n = t.n LEFT JOIN works k ON k.n = t.n";
/** Сколько строк несёт один ответ списка тикетов; что не вошло, ответ называет числом more. */
const LIST_MAX = 500;
/** То же без текста — строка списка. */
const ROW = WITH.replace("t.*", "t.n, t.title, '' AS text, t.dest, t.state, t.session, t.by, t.why, t.key, t.rule, t.returns, t.since, t.moved, t.until, t.start, t.rank, t.dropped");

const idOf = (project: string, n: number) => `${project}-${n}`;
/** Номер тикета → проект и порядковое число. */
function parse(id: string): { project: string; n: number } {
  const cut = id.lastIndexOf("-");
  const n = Number(id.slice(cut + 1));
  if (cut < 1 || !Number.isInteger(n) || n < 1) throw new Refusal("no_ticket", `${id} — не номер тикета: номер вида проект-число`);
  return { project: id.slice(0, cut), n };
}
const timer = (project: string, n: number) => `${NAME}/${project}/${n}`;
/** Имя разового правила часов: спящий тикет дождался своего срока. */
const startTimer = (project: string, n: number) => `${NAME}/${project}/start/${n}`;
/** Имя разового правила часов: мера работы на этапе-проверке. */
const stageTimers = (project: string) => `${NAME}/${project}/stage/`;
const stageTimer = (project: string, n: number) => stageTimers(project) + n;
/** Имена правил часов у правил входа проекта: начало общее, чтобы прочитать и снять их разом. */
const ruleTimers = (project: string) => `${NAME}/${project}/on/`;
const runOf = (s: Pick<Stored, "runs">): Run | undefined => (JSON.parse(s.runs) as Record<string, Run>)[0];
const runs = (r: Run) => JSON.stringify({ 0: r });
/** Подстановка определения: {id} — номер тикета. */
const fill = (text: string, id: string) => text.replaceAll("{id}", id);
/** Мера с подстановкой {since}: момент, после которого она считает факты, — миллисекунды Unix. */
const sinceOf = <C extends { run: string }>(c: C, since: number): C => ({ ...c, run: c.run.replaceAll("{since}", String(since)) });

/** Применённое определение проекта; нет — null. */
async function applied(env: Env, fleet: string, project: string): Promise<{ def: FactoryDef; row: Applied } | null> {
  const row = await db(env, fleet, project).first<Applied>("SELECT repo, sha, at, paused, json FROM def WHERE one = 1");
  return row ? { def: JSON.parse(row.json) as FactoryDef, row } : null;
}

/** Номера вставших тикетов, которыми занят надзиратель: их называют ключом открытые тикеты правила stop. */
const watched = async (d: Db): Promise<Set<string>> =>
  new Set((await d.all<{ key: string }>("SELECT key FROM tickets WHERE rule = ? AND state <> 'done'", MACHINE_RULES.stop)).map((x) => x.key));

/** Тикет глазами спросившего. Строка списка — без текста, файлов и заметок: их несёт тикет, названный по номеру (full).
 *  busy — вставшие тикеты у надзирателя: остальные вставшие ждут человека. */
const ticket = (project: string, s: Stored, def: FactoryDef | null, busy: Set<string>, full?: { notes: TicketNote[] }): Ticket => {
  const id = idOf(project, s.n);
  const check = s.state === "work" && s.dest ? def?.posts?.[s.dest]?.check : undefined;
  return {
    id, project, title: s.title, state: s.state, by: s.by, returns: s.returns, since: s.since, moved: s.moved,
    ...(s.dest ? { to: s.dest } : {}), ...(s.session ? { session: s.session } : {}), ...(s.why ? { why: s.why } : {}), ...(s.key ? { key: s.key } : {}),
    ...(s.stage ? { stage: s.stage, round: s.round!, entered: s.entered! } : {}),
    ...(s.state === "stop" && !busy.has(id) ? { human: true } : {}),
    ...(s.rule ? { on: s.rule } : {}), ...(s.start ? { start: s.start } : {}), ...(s.until ? { until: s.until } : {}), ...(s.dropped ? { dropped: true } : {}),
    ...(s.rank < 0 ? { first: true } : {}), ...(s.waits ? { after: String(s.waits).split(",").map((n) => idOf(project, Number(n))) } : {}),
    ...(check ? { check: { ...check, run: fill(check.run, id) } } : {}), ...(s.parent ? { parent: idOf(project, s.parent) } : {}),
    ...(full ? { text: s.text, notes: full.notes, ...(s.files ? { files: JSON.parse(s.files) as FileIn[] } : {}) } : {}),
  };
};

/** Проекты флота — из записей объекта флота, в момент вопроса. */
const projects = (w: Pick<Outside, "platform">, fleet: string): Promise<Project[]> => within(w.platform.projects(fleet), CALL_MS, "объект флота не назвал проекты");

/** Проект ведёт мастерская: значение — у записи проекта, фабрика его только читает. У такого проекта она стоит, как на паузе:
 *  тикетов не выдаёт, правил входа и мер не запускает, новых тикетов не принимает; её тикеты и определение остаются на месте. */
const workshop = async (w: Pick<Outside, "platform">, fleet: string, project: string): Promise<boolean> => (await projects(w, fleet)).find((p) => p.id === project)?.system === "workshop";
const refuseWorkshop = (project: string, word = "workshop") => new Refusal(word, `проект ${project} — мастерская: фабрика его не ведёт; вернуть фабрику — project_set {project, system: "factory"}`);

/** Проект есть, и пришедший — его участник или админ флота. Ответ — сам проект. */
async function member(ctx: Ctx, project: string): Promise<Project> {
  const all = await projects(ctx, ctx.fleet);
  const p = all.find((x) => x.id === project);
  if (!p) throw new Refusal("no_project", `проекта ${project} нет: ${all.map((x) => `${x.id} — ${x.name}`).join(", ") || "проектов нет"}`);
  if (!ctx.who.admin && !p.members.includes(ctx.who.person)) throw new Refusal("forbidden", `проект ${project} — не ваш`);
  return p;
}

/** Проект запроса: названный или проект сессии, которая пришла; пришедший — его участник. Правило одно для фабрики и соседних служб. */
export async function projectFor(ctx: Ctx, named?: string): Promise<Project> {
  let project = named;
  if (!project && kindOf(ctx.who.addr) === "session") project = (await within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии")).find((s) => s.callsign === ctx.who.addr)?.spec.project;
  if (!project) throw new Refusal("no_project", "назовите проект: project — номер из people_list");
  return member(ctx, project);
}
const projectOf = async (ctx: Ctx, named?: string): Promise<string> => (await projectFor(ctx, named)).id;

/** Устав проекта для соседней службы: посты, правила входа, виды документов и места. Не применён — null. */
export async function definition(env: Env, fleet: string, project: string): Promise<FactoryDef | null> {
  return (await applied(env, fleet, project))?.def ?? null;
}

/** Записи фабрики сменились — страницам «изменилось». Кадр один на работу и идёт, когда она кончилась: его шлёт тот, кто работу начал, —
 *  запрос, срок часов или вход для соседней службы; движения внутри работы (итоги, пробуждения, раздача) своего кадра не дают. */
const said = (w: Outside, fleet: string, trace?: string) => changed({ platform: w.platform, fleet, trace }, NAME);

/** Строка истории флота: движение тикета или событие определения. Машина — та, где сессия тикета или исполнитель. Не записалась — строка журнала службы. */
function history(env: Env, w: Outside, fleet: string, l: { msg: string; kind: string; who?: string; text?: string; data: Record<string, unknown> }): Promise<void> {
  const who = l.who ?? "";
  return historyLine(env, w.fetch, fleet, { file: NAME, msg: l.msg, kind: l.kind, machine: machineOf(who) ?? "", session: kindOf(who) === "session" ? who : "", text: (l.text ?? "").slice(0, 500), data: l.data })
    .catch((e: unknown) => w.log.warn("строка истории фабрики не записалась", { module: NAME, fleet, ...errFields(e) }));
}
const trail = (env: Env, w: Outside, fleet: string, project: string, s: Stored, move: string, by: string, text = "", more: Record<string, unknown> = {}) =>
  history(env, w, fleet, { msg: "ticket", kind: move, who: s.session ?? (kindOf(s.dest ?? "") === "session" ? s.dest! : by), text, data: { ticket: idOf(project, s.n), project, state: s.state, by, ...(s.dest ? { to: s.dest } : {}), ...(s.stage ? { stage: s.stage, round: s.round } : {}), ...more } });

/** Позвать людей проекта: тикет встал. Не ушло — строка журнала. */
async function call(env: Env, w: Outside, fleet: string, def: FactoryDef | null, title: string, text: string): Promise<void> {
  for (const to of def?.call ?? [])
    await sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to, title, text, kind: "ask", force: true }).catch((e: unknown) => w.log.warn("человек не позван", { module: NAME, fleet, to, ...errFields(e) }));
}

/** Запрос машине от имени службы: ответ или слова отказа. Мимо входа служб — адрес части машины по цели запроса ставится здесь тем же правилом. */
async function toMachine(w: Outside, fleet: string, trace: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<{ ok: true; result?: unknown } | { ok: false; why: string }> {
  try {
    const to = deliverTo(contract.request(frame.type)?.target ?? "machine", frame.to);
    const r = await within(w.platform.deliver(fleet, { ...frame, to, id: newId("r"), trace, from: FACTORY }), CALL_MS, "машина не ответила");
    return r && !r.ok ? { ok: false, why: `${r.error}${r.why ? `: ${r.why}` : ""}` } : { ok: true, result: r?.result };
  } catch (e) {
    return { ok: false, why: e instanceof Refusal ? `${e.word}${e.why ? `: ${e.why}` : ""}` : errFields(e).why ?? String(e) };
  }
}

/* ===== Кто ведёт тикет ===== */

/** Пост исполнителя: сам пост либо пост, которому принадлежит сессия; исполнитель вне постов — undefined. */
const doer = (def: FactoryDef | null, to: string | null | undefined): { name: string; post: PostDef } | undefined =>
  !def || !to ? undefined : def.posts[to] ? { name: to, post: def.posts[to]! } : postOf(def.posts, to);

/** Почему пришедший не вправе дать работу исполнителю to; вправе — null. У поста с раздающими работу другому дают только их сессии;
 *  тикет самой себе, службы флота, правила определения и человек проходят. */
function ungiven(def: FactoryDef | null, by: string, to: string | null | undefined): Refusal | null {
  if (kindOf(by) !== "session" || by === to) return null;
  const dest = doer(def, to);
  if (!dest?.post.givers) return null;
  const from = postOf(def!.posts, by)?.name;
  return from && dest.post.givers.includes(from) ? null : new Refusal("not_giver", `посту ${dest.name} работу раздают ${dest.post.givers.join(", ")}: отдай находку им`);
}

/** Тикет посту с корнем линий: его ключ называет линию — иначе отказ. Пост без корня и исполнитель-сессия — ключ свободный.
 *  exact — ключ ровно линия: событие правила входа. */
function lined(def: FactoryDef | null, to: string | null | undefined, key: string | null | undefined, exact = false): void {
  const post = to ? def?.posts?.[to] : undefined;
  if (post?.lineRoot) lineOf(to!, post.lineRoot, def!.places, key, exact);
}

/** Куда встаёт тикет: в очередь к цели (посту или сессии) либо в «стоп». Цели нет — бэклог. */
type Plan = { state: "ready"; target: string | null; term: number | null } | { state: "stop"; why: string };

function plan(def: FactoryDef | null, s: Pick<Stored, "dest" | "term" | "runs">): Plan {
  const dest = s.dest;
  if (!dest) return { state: "ready", target: null, term: s.term };
  // пост — очередь роли: новый тикет ждёт любую его сессию; тот, который сессия поста уже вела (возврат, проснувшийся), — её
  const post = def?.posts?.[dest];
  if (post) return { state: "ready", target: runOf(s)?.s ?? dest, term: termMs(post.for) };
  if (kindOf(dest) === "session") return s.term ? { state: "ready", target: dest, term: s.term } : { state: "stop", why: "тикету сессии нужен срок работы: for" };
  return { state: "stop", why: `исполнителя ${dest} нет: ни поста, ни сессии` };
}

/** Правка записи тикета по плану. */
function planSets(p: Plan): { sets: string; params: (string | number | null)[] } {
  if (p.state === "ready") return { sets: "state = 'ready', target = ?, term = ?, session = NULL, until = NULL, why = NULL", params: [p.target, p.term] };
  return { sets: "state = 'stop', until = NULL, why = ?", params: [p.why] };
}

/* ===== Работа ===== */

/** Заметка, которую сессия ещё не получала: её номер в записях, от кого и текст. */
type Fresh = { rowid: number; by: string; text: string };
/** Заметки сессии одним куском, по порядку прихода. В предел знаков идут свежие; что не вошло, называется числом — читается ticket_list. */
function pack(id: string, notes: Fresh[]): string {
  const lines: string[] = [];
  let left = NOTES_OUT;
  for (const x of [...notes].reverse()) {
    const line = `— ${x.by}: ${x.text}`;
    if (lines.length && line.length > left) break;
    lines.unshift(line.slice(0, NOTES_OUT));
    left -= line.length;
  }
  const more = notes.length - lines.length;
  return [`Заметки к тикету (${notes.length}):`, ...(more ? [`— ещё ${more} раньше: ticket_list {"ticket":"${id}"}`] : []), ...lines].join("\n");
}

/** Пишет сессия или человек: их слово кто-то должен прочесть. Служба и машина пишут счётчики и итоги — их судит мера. */
const living = (a: string) => ["session", "person", "device"].includes(kindOf(a) ?? "");
/** Заметки тикета t, которых исполнитель не читал: слово сессии или человека (не службы и не машины, чей адрес начинается с точки или
 *  собаки), не самого ведущего, новее последней выданной ему заметки и новее последнего вердикта сессии или человека — вердикт дают,
 *  увидев все заметки. Условие для строки заметок x рядом с тикетом t. */
const UNREAD = `x.verdict IS NULL AND substr(x.by, 1, 1) NOT IN ('.', '@') AND x.by IS NOT coalesce(json_extract(t.runs, '$."0".s'), '')
  AND x.rowid > coalesce(json_extract(t.runs, '$."0".seen'), 0)
  AND x.rowid > coalesce((SELECT max(v.rowid) FROM notes v WHERE v.n = t.n AND v.verdict IS NOT NULL AND substr(v.by, 1, 1) NOT IN ('.', '@')), 0)`;

/** Заметки вставшего тикета t, которых никто не читал: всё, что легло после слова, которым он встал, — события правила, итоги, слово
 *  сессий — и не показано тому, кто его снимал. Вставший тикет держит ключ правила: событие ложится в него заметкой. */
const STOPPED = `x.verdict IS NULL AND x.rowid > coalesce((SELECT max(v.rowid) FROM notes v WHERE v.n = t.n AND v.verdict IS NOT NULL), 0)
  AND x.rowid > coalesce((SELECT h.seen FROM shown h WHERE h.n = t.n), 0)`;

/** Разбудить спящий тикет: он встаёт в очередь к своей цели, названные ожидания и срок сняты. Будят итог названных тикетов, срок и resume —
 *  заметка не будит. Ответ — проснулся ли: раздать готовое должен тот, кто звал. */
async function wake(env: Env, w: Outside, fleet: string, project: string, n: number, by: string, now: number, from?: string): Promise<boolean> {
  const d = db(env, fleet, project);
  const got = await d.batch([
    ["SELECT moved FROM tickets WHERE n = ? AND state = 'wait'", n],
    ["UPDATE tickets SET state = 'ready', start = NULL, moved = ? WHERE n = ? AND state = 'wait' RETURNING *", now, n],
    ["DELETE FROM waits WHERE n = ?", n],
  ]);
  const s = got[1]![0] as unknown as Stored | undefined;
  if (!s) return false;
  await drop(env, fleet, { id: startTimer(project, n) });
  await trail(env, w, fleet, project, s, "wake", by, "", { waited_ms: now - ((got[0]![0] as { moved: number } | undefined)?.moved ?? now), ...(from ? { from } : {}) });
  return true;
}

/** Исход тикета для тех, кто его ждёт: clean — сдан без замечаний или снят, bad — проверяющий сдал с замечаниями, fell — встал. */
type Outcome = "clean" | "bad" | "fell";

/** Отложенный «сдал» спящего тикета: автор сдал, а его работу ещё читают проверяющие. Своя запись, а не «последний вердикт — сдал»:
 *  работа темы, сдавшая прошлый этап, спит на кусках без отложенного слова — итог куска её будит, а не закрывает. Нет — null. */
const pending = (d: Db, n: number): Promise<{ by: string; text: string } | null> => d.first<{ by: string; text: string }>("SELECT by, text FROM held WHERE n = ?", n);

/** Тикет с отложенным «сдал» дождался не «чисто»: замечания — возврат той же сессии, второй возврат — «стоп»; проверка встала — он встаёт
 *  следом. Закрытым он не становится. Ответ — изменился ли тикет. */
async function bounce(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, n: number, outcome: "bad" | "fell", from: string, now: number): Promise<boolean> {
  const d = db(env, fleet, project);
  const why = outcome === "bad" ? "второй возврат" : `проверка ${from} встала`;
  const text = outcome === "bad" ? `проверка ${from} вернула замечания: они в заметках тикета` : why;
  const got = await d.batch([
    outcome === "bad"
      ? ["UPDATE tickets SET state = CASE WHEN returns + 1 >= ?1 THEN 'stop' ELSE 'ready' END, why = CASE WHEN returns + 1 >= ?1 THEN ?2 ELSE NULL END, returns = returns + 1, start = NULL, moved = ?3 WHERE n = ?4 AND state = 'wait' RETURNING *", RETURNS, why, now, n]
      : ["UPDATE tickets SET state = 'stop', why = ?, start = NULL, moved = ? WHERE n = ? AND state = 'wait' RETURNING *", why, now, n],
    ["INSERT INTO notes (n, at, by, verdict, text) SELECT ?, ?, ?, ?, ? WHERE changes() > 0", n, now, FACTORY, outcome === "bad" ? "back" : "stop", text],
    ["DELETE FROM waits WHERE n = ?", n],
    ["DELETE FROM held WHERE n = ?", n],
  ]);
  const s = got[0]![0] as unknown as Stored | undefined;
  if (!s) return false;
  if (outcome === "bad" && s.state !== "stop") await d.run("INSERT OR IGNORE INTO returned (n) VALUES (?)", n);
  await trail(env, w, fleet, project, s, s.state === "stop" ? "stop" : "back", FACTORY, text, { from });
  if (s.state === "stop") {
    await fell(env, w, fleet, project, def, s, FACTORY, now);
    await report(env, w, fleet, project, def, s, `${idOf(project, n)} встал: ${s.why ?? ""}`, now, "fell");
  }
  return true;
}

/** Итог тикета без родителя — сессии, которая его завела, одним сообщением, как итог хода ведомого: у неё нет тикета, куда он лёг бы
 *  заметкой. Не зовём саму исполнительницу, человека (он видит страницу) и автора события правила (ему замечания идут своим путём).
 *  Сессии уже нет — строка журнала. */
async function tell(w: Outside, fleet: string, project: string, s: Stored, text: string): Promise<void> {
  if (s.rule || kindOf(s.by) !== "session" || s.by === s.session || s.by === s.dest || s.by === runOf(s)?.s) return;
  const r = await toMachine(w, fleet, newId("t"), { type: "notice", to: s.by, kind: "result", text: `Тикет ${idOf(project, s.n)}: ${s.title}\n${text}` });
  if (!r.ok) w.log.warn("итог тикета заведшей сессии не ушёл", { module: NAME, fleet, project, ticket: idOf(project, s.n), to: s.by, why: r.why });
}

/** Итог тикета — тем, кому он нужен: сессии, которая завела его не с тикета, тикету, с которого этот заведён, и тикетам, которые его ждут; каждому — одна заметка. Ждущий,
 *  у которого итог есть у всех названных, просыпается; ждущий с отложенным «сдал» закрывается словом своей сессии, а не «чистый» исход
 *  возвращает или ставит его сразу. Ответ — есть ли что раздать. */
async function report(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, s: Stored, text: string, now: number, outcome: Outcome = "clean"): Promise<boolean> {
  const d = db(env, fleet, project);
  const got = await d.batch([
    ["SELECT parent AS n FROM parents WHERE n = ?", s.n],
    ["DELETE FROM waits WHERE blocker = ? RETURNING n", s.n],
  ]);
  const waiting = (got[1] as unknown as { n: number }[]).map((x) => x.n);
  const parents = (got[0] as unknown as { n: number }[]).map((x) => x.n);
  if (!parents.length) await tell(w, fleet, project, s, text);
  const to = [...new Set([...parents, ...waiting])];
  if (!to.length) return false;
  await d.batch(to.map((n): Op => ["INSERT INTO notes (n, at, by, verdict, text) VALUES (?, ?, ?, NULL, ?)", n, now, FACTORY, text]));
  let woke = false;
  for (const n of waiting) {
    // работа на этапе-совете ждёт голоса: их итог считает совет, а не будит её
    const counted = await tally(env, w, fleet, project, def, n, idOf(project, s.n), outcome, now);
    if (counted !== null) {
      if (counted) woke = true;
      continue;
    }
    const held = await pending(d, n);
    if (held && outcome !== "clean") {
      if (await bounce(env, w, fleet, project, def, n, outcome, idOf(project, s.n), now)) woke = true;
      continue;
    }
    const left = await d.first<{ c: number }>("SELECT count(*) AS c FROM waits WHERE n = ?", n);
    if (left?.c) continue;
    if (held ? await close(env, w, fleet, project, def, n, held, now) : await wake(env, w, fleet, project, n, FACTORY, now, idOf(project, s.n))) woke = true;
  }
  return woke;
}

/** Тикет с отложенным «сдал» дождался проверяющих: закрыт словом своей сессии, без её хода; работа темы тем же словом идёт на следующий
 *  этап. Ответ — закрылся ли. */
async function close(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, n: number, held: { by: string; text: string }, now: number): Promise<boolean> {
  const d = db(env, fleet, project);
  const was = await d.first<Stored>(`SELECT ${WITH} WHERE t.n = ? AND t.state = 'wait'`, n);
  if (!was) return false;
  if (was.stage) {
    // слово «сдал» уже записано заметкой, когда его отложили: переход второй заметки не пишет
    const at = stageOf(def, was);
    const { s, word } = await go(env, w, fleet, project, def, was, "why" in at ? { stop: at.why } : ahead(at, was.round!), { by: held.by, verdict: null, note: "" }, now);
    await settle(env, w, fleet, project, def, was, s, word, FACTORY, held.text, newId("t"));
    return true;
  }
  const s = (await d.batch([["UPDATE tickets SET state = 'done', target = NULL, why = NULL, start = NULL, moved = ? WHERE n = ? AND state = 'wait' RETURNING *", now, n], ["DELETE FROM held WHERE n = ?", n]]))[0]![0] as unknown as Stored | undefined;
  if (!s) return false;
  await trail(env, w, fleet, project, s, "done", held.by, held.text, { checked: true });
  await report(env, w, fleet, project, def, s, `${idOf(project, n)} сдан${held.text ? `: ${held.text}` : ""}`, now);
  return true;
}

/** Текст тикета для сессии: что сделать, замечание возврата, заметки, которых сессия ещё не получала (повторные находки, слово человека, итоги тикетов), и чем работа кончается. */
function body(id: string, s: Stored, last: { back?: string; notes: Fresh[]; at?: At; prev?: { verdict: Verdict; text: string } }): string {
  const at = last.at;
  return [
    `Тикет ${id}: ${s.title}`,
    ...(s.text ? ["", fill(s.text, id)] : []),
    // работа темы: этап цикла, круг из предела, задание этапа и чем кончился прошлый этап
    ...(at ? ["", `Этап ${at.i + 1} из ${at.cycle.stages.length} — ${at.stage.title ?? at.stage.name} (${at.stage.name}), круг ${s.round} из ${at.cycle.rounds}.${at.stage.text ? `\n${at.stage.text}` : ""}`] : []),
    ...(last.prev && !last.back ? ["", `Итог прошлого этапа — ${last.prev.verdict === "back" ? "вернули" : "сдан"}${last.prev.text ? `: ${last.prev.text}` : ""}`] : []),
    ...(last.back ? ["", `Вернули с замечанием: ${last.back}`] : []),
    ...(last.notes.length ? ["", pack(id, last.notes)] : []),
    ...(at ? ["", `Это работа темы: verdict "done" сдаёт этап — работа уйдёт ${at.i + 1 < at.cycle.stages.length ? `на этап ${at.cycle.stages[at.i + 1]!.name}` : "в закрытые: этап последний"}; verdict "back" вернёт её на этап ${stageBack(at.cycle, at.stage).name} следующим кругом${at.i > 0 ? ` (другой, более ранний этап — "stage")` : ""}. Куски работы — дочерние тикеты (ticket_new), только на этот круг: усыпи работу до их итогов — after.`] : []),
    "",
    `Работа кончается вердиктом — инструмент ticket_set: {"ticket":"${id}","verdict":"done","note":"что сделано"}. Вернуть с замечанием — verdict "back"; нужен человек — verdict "stop" с вопросом в note. Ждёшь чужого тикета — усыпи свой: {"ticket":"${id}","after":["номер тикета"],"note":"чего ждёшь"} — он вернётся тебе с итогом; ждёшь времени — {"ticket":"${id}","in":"40m"}.`,
  ].join("\n");
}

/** Когда прочтут заметку, положенную в тикет: слово для пишущего по состоянию тикета. Спящего заметка не будит — ответ называет, чего он ждёт. */
async function readsOf(d: Db, project: string, s: Stored): Promise<string> {
  if (s.state === "work") return `в работе у ${s.session ?? "сессии"}: заметка дойдёт ей перед «сдал»`;
  if (s.state === "ready") return s.dest ? "в очереди: заметка придёт исполнителю вместе с тикетом" : "в бэклоге без исполнителя: заметку прочтут, когда тикет назначат";
  if (s.state === "stop") return "тикет стоит: заметку прочтут, когда его вернут в очередь";
  const stage = await d.first<{ stage: string }>("SELECT stage FROM works WHERE n = ?", s.n);
  const waits = (await d.all<{ blocker: number }>("SELECT blocker FROM waits WHERE n = ? ORDER BY blocker", s.n)).map((x) => idOf(project, x.blocker));
  const why = (await pending(d, s.n)) ? "сдан и ждёт проверяющих" : stage && !s.dest ? `стоит на этапе ${stage.stage} без исполнителя` : [waits.length ? `ждёт ${waits.join(", ")}` : "", s.start ? `ждёт до ${new Date(s.start).toISOString()}` : ""].filter(Boolean).join(", ") || "спит";
  return `тикет спит — ${why}: заметка его не будит, её прочтут после пробуждения. Нужно сейчас — тикет исполнителю (ticket_new) или событие темы`;
}

/** Тикет встал: кому об этом сказать. «Стоп» платформы — службы или машины — идёт событием правила stop: тикетом посту-надзирателю с ключом
 *  вставшего тикета; пока такой тикет открыт, повтор ложится в него заметкой. Людей проекта зовут, когда надзиратель уже разбирал этот тикет
 *  (его тикет закрыт), встал тикет самого надзирателя, «стоп» — слово сессии или человека либо правила stop у проекта нет. */
async function fell(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, s: Stored, by: string, now: number): Promise<void> {
  const id = idOf(project, s.n);
  const rule = def?.on.find((r) => r.name === MACHINE_RULES.stop);
  if (def && rule && (by === FACTORY || kindOf(by) === "machine") && s.rule !== rule.name) {
    const past = await db(env, fleet, project).first<{ state: TicketState }>("SELECT state FROM tickets WHERE rule = ? AND key = ? ORDER BY n DESC LIMIT 1", rule.name, id);
    if (past?.state !== "done") {
      const f = await found(env, w, fleet, project, def, rule, { key: id, text: `${id} встал: ${s.why ?? ""}\n${s.title}`, by: FACTORY }, newId("t"), now);
      await ruleLine(env, w, fleet, project, rule.name, "name", f.note ? "note" : "ticket", { text: s.why ?? "", data: { ticket: f.id, by: FACTORY, fell: id } });
      return;
    }
  }
  await call(env, w, fleet, def, `Тикет ${id} встал`, `${s.title} — ${s.why ?? ""}`);
}

/** Тикет в «стоп» с причиной — если он ещё в том состоянии, из которого его ставят. Итог — заведшему и ждущим. Ответ — тикет и проснулся ли кто. */
async function stop(env: Env, w: Outside, fleet: string, project: string, n: number, from: TicketState, why: string, by: string, def: FactoryDef | null, now = Date.now()): Promise<{ s: Stored; woke: boolean } | null> {
  const got = await db(env, fleet, project).batch([
    ["UPDATE tickets SET state = 'stop', why = ?1, moved = ?2, until = NULL WHERE n = ?3 AND state = ?4 RETURNING *", why, now, n, from],
    ["INSERT INTO notes (n, at, by, verdict, text) SELECT ?1, ?2, ?3, 'stop', ?4 WHERE changes() > 0", n, now, by, why],
  ]);
  const s = (got[0]![0] as unknown as Stored | undefined) ?? null;
  if (!s) return null;
  await trail(env, w, fleet, project, s, "stop", by, why);
  await fell(env, w, fleet, project, def, s, by, now);
  return { s, woke: await report(env, w, fleet, project, def, s, `${idOf(project, n)} встал: ${why}`, now, "fell") };
}

/** Кому идут вопросы сессии по тикету: создателю тикета — человеку или сессии (не ей самой); тикет завело правило входа — человеку из call проекта. */
function askerOf(def: FactoryDef | null, s: Pick<Stored, "by">, session: string): string | undefined {
  const kind = kindOf(s.by);
  if (kind === "session") return s.by === session ? undefined : s.by;
  return kind === "person" || kind === "device" ? s.by : def?.call?.[0];
}

/** Отдать взятый тикет сессии: запрос «дать работу» машине и срок работы на часах. Машина отказала — «стоп» с её словами. */
async function give(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, s: Stored, trace: string): Promise<void> {
  const id = idOf(project, s.n);
  const d = db(env, fleet, project);
  const session = s.session!;
  const name = sessionName(session);
  // документ сессии поста — из определения поста (сессии нет — машина откроет её); сессии вне определения — без документа
  const post = def?.posts ? postOf(def.posts, session)?.post : undefined;
  // линия ключа у поста с корнем линий — по живым местам определения; корня нет или ключ линию не называет — null
  const lineIn = (key: string | null | undefined) => (post?.lineRoot ? lineKey(post.lineRoot, def!.places, key) : null);
  const spec = post
    ? ({ name, cwd: post.cwd, project, key: post.key, model: post.model, ...(post.pieces ? { pieces: post.pieces } : {}), ...(post.tags ? { tags: post.tags } : {}), ...(post.memory ? { memory: true } : {}), ...(post.title ? { title: post.title } : {}) } as Spec)
    : undefined;
  // заметки, которых сессия ещё не получала: после последней выданной ей, а у новой сессии тикета — после последнего вердикта.
  // Номер последней заметки тикета запоминается в записи: что придёт позже, сессия увидит до того, как тикет закроет
  // граница тикета: разговор сессии поста начинается заново перед каждым тикетом (fresh) или перед тикетом другого предмета (thread).
  // Предмет — ключ тикета, у поста с корнем линий — линия: смена дорожки внутри линии разговор продолжает.
  // Тот же тикет подряд разговор продолжает всегда. Сжатие большого разговора решает машина: размер знает она
  const talk = post ? await d.first<{ n: number; key: string | null }>("SELECT n, key FROM talks WHERE session = ?", session) : null;
  const line = lineIn(s.key), wasLine = lineIn(talk?.key);
  const same = post?.lineRoot ? !!line && line === wasLine : !!s.key && talk?.key === s.key;
  const clear = !!post && talk?.n !== s.n && (post.context === "fresh" || (post.context === "thread" && !same));
  // после «заново» прежних заметок в разговоре нет: тикет несёт их как новой сессии
  const ran = runOf(s);
  const seen = !clear && ran?.s === session ? ran.seen : undefined;
  const notes = await d.batch([
    ["SELECT text FROM notes WHERE n = ? AND verdict = 'back' ORDER BY at DESC LIMIT 1", s.n],
    // работа темы несёт новому исполнителю этапа все заметки: симптомы пришли до вердиктов прошлых этапов
    ["SELECT rowid, by, text FROM notes WHERE n = ?1 AND verdict IS NULL AND rowid > coalesce(?2, (SELECT max(rowid) FROM notes WHERE n = ?1 AND verdict IS NOT NULL AND NOT EXISTS (SELECT 1 FROM works WHERE n = ?1)), 0) ORDER BY rowid", s.n, seen ?? null],
    ["SELECT coalesce(max(rowid), 0) AS top FROM notes WHERE n = ?", s.n],
    ["SELECT stage, round FROM works WHERE n = ?", s.n],
    ["SELECT verdict, text FROM notes WHERE n = ? AND verdict IS NOT NULL ORDER BY rowid DESC LIMIT 1", s.n],
  ]);
  const work = notes[3]![0] as Pick<Stored, "stage" | "round"> | undefined;
  const at = work ? stageOf(def, { rule: s.rule, stage: work.stage }) : undefined;
  const last = {
    back: s.returns ? (notes[0]![0] as { text?: string } | undefined)?.text : undefined, notes: notes[1] as unknown as Fresh[],
    ...(at && !("why" in at) ? { at, prev: notes[4]![0] as { verdict: Verdict; text: string } | undefined } : {}),
  };
  const kept = runs({ s: session, seen: (notes[2]![0] as { top: number }).top });
  await d.run("UPDATE tickets SET runs = ? WHERE n = ? AND state = 'work'", kept, s.n);
  const now_ = { ...s, ...work, runs: kept };
  const r = await toMachine(w, fleet, trace, {
    type: "work.give", to: "@" + machineOf(session), name, ticket: id, text: body(id, now_, last),
    ...(spec ? { spec } : {}), ...(s.rule ? { on: s.rule } : {}), ...(s.key ? { key: s.key } : {}), ...(s.files ? { files: JSON.parse(s.files) as FileIn[] } : {}),
    ...(askerOf(def, s, session) ? { asker: askerOf(def, s, session) } : {}), ...(clear ? { clear: true } : {}),
  });
  if (!r.ok) {
    // итог вставшего тикета мог разбудить ждущих: они раздаются сразу
    const st = await stop(env, w, fleet, project, s.n, "work", `работа не дана: ${r.why}`, FACTORY, def);
    if (st?.woke) await run(env, w, fleet, project, trace);
    return;
  }
  // прошлый тикет сессии поста знает и пост, чей разговор продолжается: строка выдачи называет прежний предмет при любом правиле
  if (post) await d.run("INSERT INTO talks (session, n, key) VALUES (?1, ?2, ?3) ON CONFLICT (session) DO UPDATE SET n = ?2, key = ?3", session, s.n, s.key);
  await set(env, fleet, { id: timer(project, s.n), kind: TERM, at: s.until!, input: { project, n: s.n } });
  await trail(env, w, fleet, project, now_, "given", FACTORY, "", {
    ...(clear ? { clear: true } : {}), ...(s.key ? { key: s.key } : {}),
    // замер правил разговора по живым тикетам: правило поста, прежний предмет сессии, тот же ли это тикет
    ...(post ? { context: post.context ?? "keep", ...(talk?.key ? { was: talk.key } : {}), ...(talk?.n === s.n ? { again: true } : {}) } : {}),
    // у поста с корнем линий — линия тикета и прежняя линия разговора: по ним снимается доля выдач с очисткой
    ...(line ? { line } : {}), ...(wasLine ? { was_line: wasLine } : {}),
  });
}

/** Раздать готовое. Место берётся одной записью — два одновременных события не запустят тикет дважды. У сессии один тикет в работе.
 *  Сначала сессия получает своё (возврат, проснувшийся, тикет по позывному), потом свободные сессии поста берут из его очереди:
 *  срочный, потом старший. У поста «по предмету» занят предмет, а не исполнитель: тикет, чей предмет в работе у другой сессии поста,
 *  не выдаётся — ни из очереди, ни свой; среди обычных сессия берёт сначала свой предмет — тот, о котором её разговор.
 *  У поста «по предмету» с корнем линий занята дорожка (точный ключ), а свой предмет — линия: срочный, линия разговора сессии, линия,
 *  где не работает другая сессия поста, старший. Линию считает функция разбора, не запрос: очередь такого поста читается, выбор
 *  делается здесь, а место берёт запись с теми же условиями — гонка двух событий оставит тикет в очереди до следующего.
 *  Запросы не перечисляют посты и сессии: число значений в каждом от размера определения не зависит. Проект на паузе — тикеты не выдаются. */
export async function run(env: Env, w: Outside, fleet: string, project: string, trace: string, now = Date.now()): Promise<void> {
  const a = await applied(env, fleet, project);
  if (a?.row.paused || (await workshop(w, fleet, project))) return;
  const def = a?.def ?? null;
  // посты «по предмету» — одним значением: имена читает сам запрос
  const threads = JSON.stringify(Object.entries(def?.posts ?? {}).filter(([, p]) => p.context === "thread").map(([name]) => name));
  /** Предмет тикета t в работе у другой сессии его поста; me — сессия, которой тикет достался бы. */
  const held = (me: string) => `(t.key IS NOT NULL AND EXISTS (SELECT 1 FROM tickets b WHERE b.state = 'work' AND b.dest = t.dest AND b.key = t.key AND b.session <> ${me}))`;
  const ops: Op[] = [
    // своё — сессии: по одному на свободную сессию
    [
      `UPDATE tickets SET state = 'work', moved = ?, until = ? + term, session = target WHERE n IN (
         SELECT n FROM (
           SELECT t.n, row_number() OVER (PARTITION BY t.target ORDER BY t.rank, t.n) AS same
           FROM tickets t WHERE t.state = 'ready' AND t.target LIKE '%@%' AND NOT EXISTS (SELECT 1 FROM tickets b WHERE b.state = 'work' AND b.session = t.target)
             AND NOT (t.dest IN (SELECT value FROM json_each(?)) AND ${held("t.target")})
         ) WHERE same = 1
       ) RETURNING *`,
      now, now, threads,
    ],
  ];
  // очередь поста: каждая свободная сессия берёт срочный, потом старший; у поста «по предмету» — срочный, свой предмет, старший
  const linePosts = Object.entries(def?.posts ?? {}).filter(([, p]) => p.context === "thread" && p.lineRoot);
  for (const [name, post] of Object.entries(def?.posts ?? {}))
    for (const session of post.context === "thread" && post.lineRoot ? [] : postSessions(name, post))
      ops.push(
        post.context === "thread"
          ? [
              `UPDATE tickets SET state = 'work', moved = ?1, until = ?1 + term, session = ?2 WHERE n = (
                 SELECT t.n FROM tickets t WHERE t.state = 'ready' AND t.target = ?3 AND NOT ${held("?2")}
                 ORDER BY t.rank, coalesce(t.key = (SELECT key FROM talks WHERE session = ?2), 0) DESC, t.n LIMIT 1
               ) AND NOT EXISTS (SELECT 1 FROM tickets b WHERE b.state = 'work' AND b.session = ?2) RETURNING *`,
              now, session, name,
            ]
          : [
              `UPDATE tickets SET state = 'work', moved = ?, until = ? + term, session = ? WHERE n = (
                 SELECT t.n FROM tickets t WHERE t.state = 'ready' AND t.target = ? ORDER BY t.rank, t.n LIMIT 1
               ) AND NOT EXISTS (SELECT 1 FROM tickets b WHERE b.state = 'work' AND b.session = ?) RETURNING *`,
              now, now, session, name, session,
            ],
      );
  const d = db(env, fleet, project);
  const taken = (await d.batch(ops)).flat() as unknown as Stored[];
  // очереди постов с корнем линий — после своего: сессия, получившая возврат, уже занята
  for (const [name, post] of linePosts) {
    const sessions = postSessions(name, post);
    const got = await d.batch([
      ["SELECT n, key, rank FROM tickets WHERE state = 'ready' AND target = ? ORDER BY rank, n LIMIT ?", name, QUEUE],
      ["SELECT session, key, dest FROM tickets WHERE state = 'work' AND (dest = ?1 OR session IN (SELECT value FROM json_each(?2)))", name, JSON.stringify(sessions)],
      ["SELECT session, key FROM talks WHERE session IN (SELECT value FROM json_each(?))", JSON.stringify(sessions)],
    ]);
    const lineIn = (key: string | null) => lineKey(post.lineRoot!, def!.places, key);
    const queue = (got[0] as unknown as { n: number; key: string | null; rank: number }[]).map((t) => ({ ...t, line: lineIn(t.key) }));
    const work = got[1] as unknown as { session: string; key: string | null; dest: string | null }[];
    const talks = new Map((got[2] as unknown as { session: string; key: string | null }[]).map((t) => [t.session, lineIn(t.key)]));
    /** Работа поста у других сессий: по ней заняты дорожки и линии. */
    const others = (me: string) => work.filter((b) => b.dest === name && b.session !== me);
    const picks: Op[] = [];
    for (const session of sessions) {
      if (work.some((b) => b.session === session)) continue;
      const busy = others(session);
      const keys = new Set(busy.map((b) => b.key)), lines = new Set(busy.map((b) => lineIn(b.key)));
      const mine = talks.get(session);
      /** Место тикета среди равных по срочности: линия разговора, свободная линия, остальные. */
      const tier = (t: { line: string | null }) => (t.line && t.line === mine ? 0 : lines.has(t.line) ? 2 : 1);
      const pick = queue.filter((t) => !(t.key && keys.has(t.key))).sort((a, b) => a.rank - b.rank || tier(a) - tier(b) || a.n - b.n)[0];
      if (!pick) continue;
      queue.splice(queue.indexOf(pick), 1);
      work.push({ session, key: pick.key, dest: name });
      picks.push([
        `UPDATE tickets AS t SET state = 'work', moved = ?1, until = ?1 + term, session = ?2 WHERE t.n = ?3 AND t.state = 'ready' AND t.target = ?4
           AND NOT ${held("?2")} AND NOT EXISTS (SELECT 1 FROM tickets b WHERE b.state = 'work' AND b.session = ?2) RETURNING *`,
        now, session, pick.n, name,
      ]);
    }
    if (picks.length) taken.push(...((await d.batch(picks)).flat() as unknown as Stored[]));
  }
  await Promise.all(taken.map((s) => give(env, w, fleet, project, def, s, trace)));
}

/** После движения тикета: срок на часах, зов человека, итог заведшему и ждущим, строка истории и раздача готового. */
async function settle(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, was: Stored | null, s: Stored, move: string, by: string, note: string, trace: string, bad = false): Promise<void> {
  const id = idOf(project, s.n);
  const now = Date.now();
  if (was?.state === "work" && s.state !== "work") await drop(env, fleet, { id: timer(project, s.n) });
  // тикет больше не спит: его срок и названные ожидания сняты — кто бы его ни разбудил, передал или снял
  if (was?.state === "wait" && s.state !== "wait") {
    await drop(env, fleet, { id: startTimer(project, s.n) });
    if (was.stage) await drop(env, fleet, { id: stageTimer(project, s.n) });
    await db(env, fleet, project).batch([["DELETE FROM waits WHERE n = ?", s.n], ["DELETE FROM held WHERE n = ?", s.n]]);
  }
  // у назначения — из какого состояния тикет ушёл: «из работы» — его передала сессия, которая его вела
  await trail(env, w, fleet, project, s, move, by, note, { ...(move === "assign" && was ? { from: was.state } : {}), ...(move === "defer" && s.start ? { start: s.start } : {}) });
  if (s.state === "stop" && was?.state !== "stop") {
    await fell(env, w, fleet, project, def, s, by, now);
    await report(env, w, fleet, project, def, s, `${id} встал: ${s.why ?? ""}`, now, "fell");
  }
  if (s.state === "done" && was?.state !== "done") await report(env, w, fleet, project, def, s, `${id} ${s.dropped ? "снят" : "сдан"}${note ? `: ${note}` : ""}`, now, bad ? "bad" : "clean");
  // возврат в очередь — тоже вердикт: родительскому тикету он не итог, а заведшая сессия иначе о нём не узнает
  if (move === "back" && s.state === "ready" && !(await db(env, fleet, project).first("SELECT 1 FROM parents WHERE n = ?", s.n))) await tell(w, fleet, project, s, `${id} возвращён${note ? `: ${note}` : ""}`);
  await run(env, w, fleet, project, trace);
}

// срок работы вышел, а вердикта нет: «стоп»; тикет уже не в работе — срок не про него
on(TERM, async (env, fleet, input, w) => {
  const { project, n } = input as { project: string; n: number };
  const got = await db(env, fleet, project).first<Stored>("SELECT * FROM tickets WHERE n = ? AND state = 'work' AND until <= ?", n, w.now);
  if (!got) return;
  const def = (await applied(env, fleet, project))?.def ?? null;
  if (!(await stop(env, w, fleet, project, n, "work", "срок вышел", FACTORY, def, w.now))) return;
  const trace = newId("t");
  await run(env, w, fleet, project, trace, w.now);
  await said(w, fleet, trace);
});

const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });

/* ===== Правка тикета и вердикт ===== */

/** Почему пришедшему нельзя сделать это с тикетом; можно — null. Одно правило: им отказывает запись и по нему чтение называет доступные действия.
 *  Вердикт тикету в работе: сессия — только та, что его ведёт; машина — тикету своей сессии; человек — любому. */
function barred(id: string, was: Pick<Stored, "state" | "session">, by: string, act: TicketAct): Refusal | null {
  if (act === "verdict") {
    if (was.state !== "work") return new Refusal("bad_state", `тикет ${id} — ${was.state}: вердикт дают тикету в работе`);
    const kind = kindOf(by);
    if (kind === "session" && was.session !== by) return new Refusal("not_yours", `тикет ${id} ведёт ${was.session ?? "не сессия"}`);
    if (kind === "machine" && machineOf(was.session ?? "") !== machineOf(by)) return new Refusal("not_yours", `тикет ${id} ведёт сессия другой машины`);
    return null;
  }
  if (act === "resume") return was.state === "stop" || was.state === "wait" ? null : new Refusal("bad_state", `тикет ${id} — ${was.state}: в очередь возвращают вставший или спящий`);
  if (act === "drop") return was.state === "done" ? new Refusal("bad_state", `тикет ${id} уже закрыт`) : null;
  if (was.state === "done") return new Refusal("bad_state", `тикет ${id} уже закрыт: исполнителя не меняют`);
  // тикет в работе передаёт другому исполнителю только сессия, которая его ведёт
  if (was.state === "work" && !(kindOf(by) === "session" && was.session === by)) return new Refusal("bad_state", `тикет ${id} — work: тикет в работе передаёт сессия, которая его ведёт; остальным — тикет в очереди, спящий или вставший`);
  return null;
}
/** PR в заметке сдачи: «PR #340» или адрес …/pull/340. */
const PR = /\bPR\s*#(\d+)|\/pull\/(\d+)/gi;
const ACTS: TicketAct[] = ["verdict", "resume", "drop", "assign"];

/** Правки одного тикета от одного автора. Каждая проходит, только если тикет всё ещё в том же состоянии; заметка — той же пачкой.
 *  Тикет уже ушёл — отказ bad_state. planned — правка по плану. more — записи той же пачки: проходят только вместе с правкой. */
function mover(env: Env, fleet: string, project: string, def: FactoryDef | null, was: Stored, by: string, now: number) {
  const d = db(env, fleet, project);
  const move = async (sets: string, params: (string | number | null)[], verdict: Verdict | null, text: string, more: (moved: string) => Op[] = () => []): Promise<Stored> => {
    const ops: Op[] = [[`UPDATE tickets SET ${sets}, moved = ? WHERE n = ? AND state = ? RETURNING *`, ...params, now, was.n, was.state]];
    if (verdict || text) ops.push(["INSERT INTO notes (n, at, by, verdict, text) SELECT ?, ?, ?, ?, ? WHERE changes() > 0", was.n, now, by, verdict, text]);
    // правка прошла — у тикета её момент: по нему записи той же пачки узнают, что идут с ней, а не после чужой
    ops.push(...more(`EXISTS (SELECT 1 FROM tickets WHERE n = ${was.n} AND moved = ${now})`));
    const s = (await d.batch(ops))[0]![0] as unknown as Stored | undefined;
    if (!s) throw new Refusal("bad_state", `тикет ${idOf(project, was.n)} уже изменён: прочитайте его заново`);
    return s;
  };
  const planned = (extra: string, more: (string | number | null)[], verdict: Verdict | null, text: string) => {
    const { sets, params } = planSets(plan(def, was));
    return move(sets + extra, [...params, ...more], verdict, text);
  };
  return { move, planned };
}

/** Вердикт тикету в работе — от сессии, машины или человека. «Сдал» закрывает тикет; «стоп» ставит с причиной; «вернул» возвращает его
 *  той же сессии, второй возврат — «стоп». same — возврат оставляет тикет в работе: проверка поста не прошла. Ответ — тикет после правки
 *  и слово движения для истории. */
async function decide(env: Env, fleet: string, project: string, def: FactoryDef | null, was: Stored, v: { verdict: Verdict; note: string; by: string; same?: boolean }, now: number): Promise<{ s: Stored; word: string }> {
  const { move, planned } = mover(env, fleet, project, def, was, v.by, now);
  let s: Stored;
  if (v.verdict === "done") s = await move("state = 'done', until = NULL, why = NULL, target = NULL", [], "done", v.note);
  else if (v.verdict === "stop") s = await move("state = 'stop', until = NULL, why = ?", [v.note || "нужен человек"], "stop", v.note);
  else {
    const again = was.returns + 1;
    if (again >= RETURNS) s = await move("state = 'stop', until = NULL, why = 'второй возврат', returns = ?", [again], "back", v.note);
    else if (v.same) s = await move("returns = ?", [again], "back", v.note);
    else s = await planned(", returns = ?", [again], "back", v.note);
  }
  return { s, word: s.state === "stop" && v.verdict === "back" ? "stop" : v.verdict };
}

/* ===== Работа темы: этапы цикла ===== */

/** Где работа стоит по применённому определению: правило темы, её цикл, этап и его место в цикле. */
type At = { rule: RuleDef; cycle: CycleDef; i: number; stage: StageDef };
/** Этап работы читается из определения, копии у тикета нет: цикла или этапа больше нет — why. */
function stageOf(def: FactoryDef | null, s: Pick<Stored, "rule" | "stage">): At | { why: string } {
  const rule = def?.on.find((r) => r.name === s.rule);
  const cycle = rule?.cycle !== undefined ? def!.cycles?.[rule.cycle] : undefined;
  if (!rule || !cycle) return { why: `цикла работы темы ${s.rule} больше нет в определении` };
  const i = cycle.stages.findIndex((x) => x.name === s.stage);
  return i < 0 ? { why: `этапа ${s.stage} больше нет в цикле ${rule.cycle}` } : { rule, cycle, i, stage: cycle.stages[i]! };
}

/** Куда работа идёт: на этап своего цикла, закрыта или встаёт с причиной. */
type Step = { stage: StageDef; round: number } | { done: true } | { stop: string };
/** «Вперёд»: следующий этап цикла, круг тот же; за последним этапом работа закрыта. */
const ahead = (at: At, round: number): Step => (at.i + 1 < at.cycle.stages.length ? { stage: at.cycle.stages[at.i + 1]!, round } : { done: true });
/** «Назад»: этап возврата из определения (нет — первый) либо названный — только строго более ранний; круг + 1, круг сверх предела — «стоп». */
function behind(at: At, round: number, named?: string): Step {
  const earlier = at.cycle.stages.slice(0, at.i);
  const to = named === undefined ? stageBack(at.cycle, at.stage) : earlier.find((x) => x.name === named);
  if (!to) throw new Refusal("bad_input", `этап возврата ${named} — не более ранний этап цикла: раньше этапа ${at.stage.name} — ${earlier.map((x) => x.name).join(", ") || "этапов нет"}`);
  return round + 1 > at.cycle.rounds ? { stop: `круг ${round + 1} сверх предела цикла — ${at.cycle.rounds}` } : { stage: to, round: round + 1 };
}

/** Переход работы — одна запись: работа входит на этап и получает его исполнителя, закрывается или встаёт. Этап-роль — очередь его
 *  поста: тот же пост сохраняет сессию, которая вела работу, другой берёт свой срок, привязка сброшена. Этап-проверка — работа спит без
 *  исполнителя, меру запускают часы через выдержку этапа. Этап-совет — работа спит без исполнителя и ждёт голоса: каждому посту совета
 *  служба заводит тикет-голос. Вход на этап обнуляет счётчик возвратов внутри этапа и ставит новое время
 *  входа. v — чьё слово двигает работу и заметка с ним. Ответ — работа после записи и слово движения для истории. */
async function go(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, was: Stored, step: Step, v: { by: string; verdict: Verdict | null; note: string }, now: number): Promise<{ s: Stored; word: string }> {
  const { move } = mover(env, fleet, project, def, was, v.by, now);
  const clean = (moved: string): Op[] => [[`DELETE FROM held WHERE n = ? AND ${moved}`, was.n], [`DELETE FROM waits WHERE n = ? AND ${moved}`, was.n]];
  const kept = { stage: was.stage, round: was.round, entered: was.entered };
  if ("done" in step) return { s: { ...(await move("state = 'done', until = NULL, start = NULL, why = NULL, target = NULL", [], v.verdict, v.note, clean)), ...kept }, word: "done" };
  if ("stop" in step) return { s: { ...(await move("state = 'stop', until = NULL, start = NULL, why = ?", [step.stop], v.verdict, v.note, clean)), ...kept }, word: "stop" };
  const { stage, round } = step;
  const post = stage.post !== undefined ? def?.posts[stage.post] : undefined;
  const same = !!post && was.dest === stage.post;
  const s = await move(
    "state = ?, dest = ?, target = ?, term = ?, runs = ?, session = NULL, until = NULL, start = NULL, why = NULL, returns = 0",
    post ? ["ready", stage.post!, (same && runOf(was)?.s) || stage.post!, termMs(post.for), same ? was.runs : "{}"] : ["wait", null, null, null, "{}"],
    v.verdict, v.note,
    (moved) => [[`UPDATE works SET stage = ?, round = ?, entered = ? WHERE n = ? AND ${moved}`, stage.name, round, now, was.n], ...clean(moved)],
  );
  const on = { ...s, stage: stage.name, round, entered: now };
  if (stage.check !== undefined) await set(env, fleet, { id: stageTimer(project, was.n), kind: STAGE, at: now + (stage.in ? termMs(stage.in) : 0), input: { project, n: was.n } });
  if (stage.council) await ballots(env, w, fleet, project, def, on, stage, now);
  return { s: on, word: v.verdict === "back" ? "back" : "next" };
}

/* ===== Этап-совет ===== */

/** Вход работы на этап-совет: каждому посту совета — тикет-голос по договору проверяющих: текст работы, итог прошлого этапа и вопрос
 *  этапа. Работа ждёт все голоса. Раздаёт голоса тот, кто двигал работу, — вместе с её переходом. */
async function ballots(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, work: Stored, stage: StageDef, now: number): Promise<void> {
  const d = db(env, fleet, project);
  const id = idOf(project, work.n);
  const prev = await d.first<{ verdict: Verdict; text: string }>("SELECT verdict, text FROM notes WHERE n = ? AND verdict IS NOT NULL ORDER BY rowid DESC LIMIT 1", work.n);
  const text = [
    `Голос совета по работе ${id}: ${work.title}`,
    ...(work.text ? ["", work.text] : []),
    ...(prev ? ["", `Итог прошлого этапа — ${prev.verdict === "back" ? "вернули" : "сдан"}${prev.text ? `: ${prev.text}` : ""}`] : []),
    "", `Вопрос этапа ${stage.title ?? stage.name}${stage.text ? `: ${stage.text}` : ""}`,
    "", `Заметки работы — ticket_list {"ticket":"${id}"}. Прочитай названное сама и отдай голос вердиктом: «за» — ticket_set {ticket, verdict: "done"} без problems; «против» — verdict "done" с problems: [{at — где, text — что не так, что сделать и зачем}]. Сама ничего не правь.`,
  ].join("\n");
  for (const post of stage.council!.posts) {
    const vote = await create(env, w, fleet, project, def, { title: `Голос: ${work.title}`, text, to: post, by: FACTORY, key: id, term: null }, now);
    await d.batch([
      ["INSERT INTO votes (n, work, entered) VALUES (?, ?, ?)", vote.n, work.n, work.entered!],
      ["INSERT INTO parents (n, parent) VALUES (?, ?)", vote.n, work.n],
      ["INSERT INTO waits (n, blocker) VALUES (?, ?)", work.n, vote.n],
    ]);
    await trail(env, w, fleet, project, vote, "new", FACTORY, vote.title, { vote: id, stage: stage.name });
  }
}

/** Итог голоса для работы на этапе-совете. Голос встал — работа встаёт с причиной; остались голоса без итога — ждёт; собраны все —
 *  «за» не меньше порога — вперёд, иначе назад на этап возврата следующим кругом: замечания голосов уже лежат в работе заметками.
 *  Снятый голос слова не несёт — он не «за». Ответ: null — тикет не работа на этапе-совете; иначе — сменилась ли работа. */
async function tally(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, n: number, from: string, outcome: Outcome, now: number): Promise<boolean | null> {
  const d = db(env, fleet, project);
  const was = await d.first<Stored>(`SELECT ${WITH} WHERE t.n = ? AND t.state = 'wait' AND k.n IS NOT NULL`, n);
  const at = was ? stageOf(def, was) : null;
  if (!was || !at || "why" in at || !at.stage.council) return null;
  let step: Step, verdict: Verdict, note: string;
  if (outcome === "fell") [step, verdict, note] = [{ stop: `голос ${from} встал` }, "stop", ""];
  else {
    if ((await d.first<{ c: number }>("SELECT count(*) AS c FROM waits WHERE n = ?", n))?.c) return false;
    const got = await d.first<{ yes: number; all_: number }>("SELECT coalesce(sum(say = 'yes'), 0) AS yes, count(*) AS all_ FROM votes WHERE work = ? AND entered = ?", n, was.entered!);
    const { pass } = at.stage.council;
    const yes = got?.yes ?? 0;
    note = `совет: «за» ${yes} из ${got?.all_ ?? 0}, порог ${pass}`;
    [step, verdict] = yes >= pass ? [ahead(at, was.round!), "done"] : [behind(at, was.round!), "back"];
  }
  const { s, word } = await go(env, w, fleet, project, def, was, step, { by: FACTORY, verdict, note }, now);
  await settle(env, w, fleet, project, def, was, s, word, FACTORY, note, newId("t"));
  return true;
}

/** Мера работы на этапе-проверке: команда этапа — мера темы или своя — на её машине, {since} — время входа на этап. Код 0 — вперёд, вывод
 *  остаётся заметкой и итогом; код «рано» — работа ждёт на том же этапе и круге: повтор через выдержку этапа, пока не вышел предел
 *  ожидания от входа на этап, — на пределе и без предела «стоп», круг не потрачен; иначе — назад с выводом. Машина не ответила — «стоп»,
 *  круг не потрачен. Ответ — сменилась ли работа. */
async function measure(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef, n: number, now: number, trace: string): Promise<boolean> {
  const was = await db(env, fleet, project).first<Stored>(`SELECT ${WITH} WHERE t.n = ? AND t.state = 'wait' AND k.n IS NOT NULL`, n);
  const at = was ? stageOf(def, was) : null;
  if (!was || !at || "why" in at) return false;
  const { stage, rule } = at;
  const own = stage.check === true ? rule.check : stage.check;
  if (!own) return false;
  const cmd = sinceOf(own, was.entered!);
  const line = (outcome: string, data: Record<string, unknown> = {}, text = "") => ruleLine(env, w, fleet, project, rule.name, "time", outcome, { machine: cmd.at, text, data: { ticket: idOf(project, n), stage: stage.name, round: was.round, ...data } });
  const r = await toMachine(w, fleet, trace, { type: "shell.run", ...checkRun(cmd, cmd.at, cmd.cwd) });
  let step: Step, verdict: Verdict, note: string;
  if (!r.ok) {
    [step, verdict, note] = [{ stop: `мера этапа ${stage.name} не запущена: ${r.why}` }, "stop", ""];
    await line("failed", {}, r.why);
  } else {
    const got = r.result as { state: string; code?: number; out?: string; ms?: number };
    const o = measureOutcome(cmd, got);
    await line(o.word, { ...(got.code !== undefined ? { code: got.code } : {}), ...(got.ms !== undefined ? { ms: got.ms } : {}) }, o.text);
    if (o.word === "early" && stage.in && stage.wait && now < was.entered! + termMs(stage.wait)) {
      await set(env, fleet, { id: stageTimer(project, n), kind: STAGE, at: now + termMs(stage.in), input: { project, n } });
      return false;
    }
    // зелёная мера не закрывает работу поверх слова, которого никто не читал: оно идёт исполнителю этапа возврата, круг тот же
    const unread = o.word === "pass" ? ((await db(env, fleet, project).first<{ c: number }>(`SELECT count(*) AS c FROM notes x JOIN tickets t ON t.n = x.n WHERE x.n = ? AND ${UNREAD}`, n))?.c ?? 0) : 0;
    const to = stageBack(at.cycle, at.stage);
    if (unread && to !== stage) [step, verdict, note] = [{ stage: to, round: was.round! }, "back", `мера сошлась, но в работе непрочитанных заметок — ${unread}: работа возвращена на этап ${to.name}, круг тот же${o.text ? `\n${o.text}` : ""}`];
    else [step, verdict, note] = o.word === "pass" ? [ahead(at, was.round!), "done", o.text] : o.word === "early" ? [{ stop: `мера не набрала данных: этап ${stage.name}${stage.wait ? `, предел ожидания ${stage.wait}` : ""}` }, "stop", o.text] : [behind(at, was.round!), "back", o.text];
  }
  const { s, word } = await go(env, w, fleet, project, def, was, step, { by: FACTORY, verdict, note }, now);
  await settle(env, w, fleet, project, def, was, s, word, FACTORY, note, trace);
  return true;
}

// выдержка этапа-проверки вышла: мера работы. Проект на паузе или у мастерской — запуск ждёт снятия паузы
on(STAGE, async (env, fleet, input, w) => {
  const { project, n } = input as { project: string; n: number };
  const a = await applied(env, fleet, project);
  if (!a || a.row.paused || (await workshop(w, fleet, project))) return;
  const trace = newId("t");
  if (await measure(env, w, fleet, project, a.def, n, w.now, trace)) await said(w, fleet, trace);
});

/* ===== Проверяющие ===== */

/** Что держит «сдал» сессии: событие работы «сдал» заводит свои проверки, потом читаются проверки тикета без итога. disagree — автор
 *  не согласен с замечаниями и сдаёт то же самое: новых проверок события «сдал» нет. Ответ: open — их номера, stuck — номер вставшей;
 *  держать нечему — null. */
async function checking(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, was: Stored, by: string, note: string, trace: string, disagree: boolean): Promise<{ open: number[]; stuck?: string } | null> {
  const names = (def?.on ?? []).filter(holds).map((r) => r.name);
  if (!names.length) return null;
  const id = idOf(project, was.n);
  if (!disagree) await authored(env, w, fleet, { project, when: "done", author: by, key: id, text: `Сдан тикет ${id}: ${was.title}${note ? `\nЗаметка «сдал»: ${note}` : ""}\nТекст тикета и его заметки — ticket_list {"ticket":"${id}"}.`, trace });
  const open = await db(env, fleet, project).all<{ n: number; state: TicketState }>(
    "SELECT c.n, c.state FROM parents p JOIN tickets c ON c.n = p.n WHERE p.parent = ? AND c.state <> 'done' AND c.rule IN (SELECT value FROM json_each(?)) ORDER BY c.n", was.n, JSON.stringify(names),
  );
  if (!open.length) return null;
  const stuck = open.find((c) => c.state === "stop");
  return { open: open.map((c) => c.n), ...(stuck ? { stuck: idOf(project, stuck.n) } : {}) };
}

/** Замечания проверки автору, у которого тикета в работе не было: тикет на его позывной со сроком поста-проверяющего — тем же путём,
 *  каким автору приходят комментарии человека к сайту. У проверки с тикетом автора замечания уже легли в него заметкой. */
async function told(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef, check: Stored, text: string, trace: string): Promise<void> {
  if (kindOf(check.by) !== "session" || (await db(env, fleet, project).first("SELECT 1 FROM parents WHERE n = ?", check.n))) return;
  const term = def.posts[check.dest ?? ""]?.for;
  if (!term) return;
  try {
    const { id } = await asked(env, w, fleet, { project, to: check.by, for: term, key: check.key ?? undefined, title: `Замечания проверки «${check.rule}»: ${check.key ?? ""}`, text: `${text}\n\nПоправь и положи снова — проверка пойдёт заново. Не согласна — сдай этот тикет с пояснением.`, by: FACTORY, trace });
    w.log.info("замечания проверки ушли автору тикетом", { module: NAME, fleet, project, check: idOf(project, check.n), ticket: id, to: check.by });
  } catch (e) {
    // автора уже нет во флоте: замечания остаются в тикете проверки
    if (!(e instanceof Refusal)) throw e;
    w.log.warn("замечания проверки автору не ушли", { module: NAME, fleet, project, check: idOf(project, check.n), to: check.by, ...errFields(e) });
  }
}

/* ===== Сон ===== */

/** Тикеты, которых названный собирается ждать: каждый есть в этом проекте, и ни один не ждёт его самого — иначе круг не кончится. Ответ — их номера. */
async function blockers(env: Env, fleet: string, project: string, n: number | null, after: string[]): Promise<number[]> {
  const d = db(env, fleet, project);
  const ids = [...new Set(after.map((id) => {
    const p = parse(id);
    if (p.project !== project) throw new Refusal("bad_input", `тикет ${id} — другого проекта: ждут тикеты своего`);
    return p.n;
  }))];
  const have = new Set((await d.all<{ n: number }>(`SELECT n FROM tickets WHERE n IN (${ids.map(() => "?").join(", ")})`, ...ids)).map((x) => x.n));
  const none = ids.find((x) => !have.has(x));
  if (none !== undefined) throw new Refusal("no_ticket", `тикета ${idOf(project, none)} нет`);
  if (n === null) return ids;
  if (ids.includes(n)) throw new Refusal("bad_input", "тикет не ждёт сам себя");
  // круг: кто-то из названных — сам или через своих — уже ждёт этот тикет
  let edge = ids;
  for (let depth = 0; depth < 20 && edge.length; depth++) {
    edge = (await d.all<{ blocker: number }>(`SELECT DISTINCT blocker FROM waits WHERE n IN (${edge.map(() => "?").join(", ")}) LIMIT 50`, ...edge)).map((x) => x.blocker);
    if (edge.includes(n)) throw new Refusal("bad_input", `круг ожидания: один из названных тикетов сам ждёт ${idOf(project, n)}`);
  }
  return ids;
}

/** Усыплённый тикет записывает, кого ждёт, и ставит свой срок на часы. Ждут только тикеты без итога — в очереди, в работе или спящие; у остальных
 *  итог уже есть. Ждать нечего и срока нет — тикет сразу просыпается. Ответ — проснулся ли. */
async function slept(env: Env, w: Outside, fleet: string, project: string, s: Stored, ids: number[], now: number): Promise<boolean> {
  const d = db(env, fleet, project);
  const open = ids.length
    ? await d.all<{ n: number }>(`INSERT OR IGNORE INTO waits (n, blocker) SELECT ?, n FROM tickets WHERE n IN (${ids.map(() => "?").join(", ")}) AND state IN ('ready', 'work', 'wait') RETURNING blocker AS n`, s.n, ...ids)
    : [];
  if (s.start) await set(env, fleet, { id: startTimer(project, s.n), kind: START, at: s.start, input: { project } });
  return !open.length && !s.start ? wake(env, w, fleet, project, s.n, FACTORY, now) : false;
}

// спящий тикет дождался своего срока: просыпается, даже если названные тикеты ещё без итога — срок рядом с ними — предел ожидания
on(START, async (env, fleet, input, w) => {
  const { project } = input as { project: string };
  let woke = false;
  for (const { n } of await db(env, fleet, project).all<{ n: number }>("SELECT n FROM tickets WHERE state = 'wait' AND start IS NOT NULL AND start <= ?", w.now)) if (await wake(env, w, fleet, project, n, FACTORY, w.now)) woke = true;
  const trace = newId("t");
  await run(env, w, fleet, project, trace, w.now);
  if (woke) await said(w, fleet, trace);
});

/* ===== Новый тикет и правила входа ===== */

type Draft = { title: string; text: string; to: string | null; by: string; key?: string; rule?: string; term: number | null; start?: number; after?: number[]; first?: boolean; files?: FileIn[]; /** этап, с которого начинается работа темы, и её круг */ stage?: string; round?: number };

/** Завести тикет: запись и её место — одной пачкой, тикет не виден «в очереди» раньше, чем узнал свою цель. Тикет со сроком или ожиданиями
 *  заводится спящим. Исполнителю негде встать — отказ. Тикет правила заводится, только пока у правила и ключа нет открытого: условие стоит
 *  в самой вставке, и из двух одновременных событий тикет заводит одно — второму ответ undefined. */
async function create(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, t: Draft & { rule?: undefined }, now: number): Promise<Stored>;
async function create(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, t: Draft, now: number): Promise<Stored | undefined>;
async function create(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef | null, t: Draft, now: number): Promise<Stored | undefined> {
  const p = plan(def, { dest: t.to, term: t.term, runs: "{}" });
  if (p.state === "stop") throw new Refusal("no_dest", p.why);
  const { sets, params } = planSets(p);
  const sleeps = !!(t.start || t.after?.length);
  const got = await db(env, fleet, project).batch([
    [
      `INSERT INTO tickets (title, text, dest, state, by, key, rule, since, moved, term, start, rank, files) SELECT ?1, ?2, ?3, 'ready', ?4, ?5, ?6, ?7, ?7, ?8, ?9, ?10, ?11
       WHERE ?6 IS NULL OR NOT EXISTS (SELECT 1 FROM tickets WHERE rule = ?6 AND key IS ?5 AND state <> 'done')`,
      t.title, t.text, t.to, t.by, t.key ?? null, t.rule ?? null, now, t.term, t.start ?? null, t.first ? FIRST : 0, t.files?.length ? JSON.stringify(t.files) : null,
    ],
    // changes() — строки прошлого запроса пачки: вставки не было — место и этап не пишутся
    [`UPDATE tickets SET ${sets}${sleeps ? ", state = 'wait'" : ""} WHERE n = last_insert_rowid() AND changes() > 0 RETURNING *`, ...params],
    ...(t.stage ? [["INSERT INTO works (n, stage, round, entered) SELECT last_insert_rowid(), ?, ?, ? WHERE changes() > 0", t.stage, t.round ?? 1, now] as [string, ...(string | number)[]]] : []),
  ]);
  if (!got[1]![0]) return undefined;
  const made = { ...(got[1]![0] as unknown as Stored), ...(t.stage ? { stage: t.stage, round: t.round ?? 1, entered: now } : {}) };
  if (sleeps && (await slept(env, w, fleet, project, made, t.after ?? [], now))) return { ...made, state: "ready", start: null };
  return made;
}

/** Откуда событие правила входа: срок часов, зов по имени, запрос на адрес с секретом или работа автора. */
type Source = "time" | "name" | "hook" | "work";
/** Что принесло событие: ключ (нет — ключ правила или его имя), текст, файлы и кто его прислал. */
type Found = { key?: string; text: string; files?: FileIn[]; by: string; /** чьё действие вызвало событие службы: по нему видно, внешний ли это симптом */ cause?: string };

/** Строка истории «rule»: исход одного срабатывания правила входа. */
const ruleLine = (env: Env, w: Outside, fleet: string, project: string, rule: string, source: Source, outcome: string, o: { machine?: string; text?: string; data?: Record<string, unknown> } = {}) =>
  history(env, w, fleet, { msg: "rule", kind: outcome, who: o.machine, text: o.text, data: { project, rule, source, ...o.data } });

/** Повод пришёл снова: последний открытый тикет с этим правилом (null — тикет без правила) и ключом получает текст заметкой. author —
 *  только тикет, заведённый им. Ответ — номер тикета; открытого нет — undefined. */
async function noted(d: Db, rule: string | null, key: string | null, by: string, text: string, now: number, author: string | null = null): Promise<number | undefined> {
  const open = await d.all<{ n: number }>(
    "INSERT INTO notes (n, at, by, verdict, text) SELECT n, ?1, ?2, NULL, ?3 FROM tickets WHERE rule IS ?4 AND key IS ?5 AND (?6 IS NULL OR by = ?6) AND state <> 'done' ORDER BY n DESC LIMIT 1 RETURNING n",
    now, by, text, rule, key, author,
  );
  return open[0]?.n;
}

/** Событие правила входа: открытый тикет с тем же правилом и ключом получает его заметкой, а файлы — к своим; иначе — новый тикет посту правила.
 *  Спящий тикет заметка не будит: работе на этапе-проверке симптом — только заметка, судит мера. Новый тикет темы — работа: первый этап
 *  её цикла, круг 1; исполнитель — у этапа. */
async function found(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef, rule: RuleDef, f: Found, trace: string, now: number): Promise<{ id: string; note: boolean }> {
  const key = f.key ?? rule.key ?? rule.name;
  const d = db(env, fleet, project);
  const note = () => noted(d, rule.name, key, f.by, f.text || `событие правила «${rule.name}»`, now);
  // тема с мерой-командой начинает с первого этапа, круг 1; тема с оценкой (последний этап — пост или совет) — с суда, круг 0:
  // первый суд и есть «до», первая находка круга не тратит
  const entry = rule.cycle !== undefined && def.cycles?.[rule.cycle] ? cycleEntry(def.cycles[rule.cycle]!) : undefined;
  const first = entry?.name;
  const round = entry?.judged ? 0 : 1;
  let open = await note();
  let made = open === undefined ? await create(env, w, fleet, project, def, { title: rule.title ?? rule.name, text: [rule.text, f.text].filter(Boolean).join("\n\n"), to: rule.to ?? null, by: f.by, key, rule: rule.name, term: null, files: f.files, stage: first?.name, round }, now) : undefined;
  // тикет завело одновременное событие того же правила и ключа: это ложится в него заметкой
  if (open === undefined && !made && (open = await note()) === undefined) throw new Refusal("busy", `тикет правила «${rule.name}» с ключом ${key} закрылся, пока событие шло: пришлите его снова`);
  if (open !== undefined) {
    if (f.files?.length) {
      const had = await d.first<{ files: string | null }>("SELECT files FROM tickets WHERE n = ?", open);
      await d.run("UPDATE tickets SET files = ? WHERE n = ?", JSON.stringify([...(had?.files ? (JSON.parse(had.files) as FileIn[]) : []), ...f.files]), open);
    }
    if (rule.cycle !== undefined) await symptom(env, w, fleet, project, def, open, f, trace, now);
    return { id: idOf(project, open), note: true };
  }
  if (!made) throw new Error("событие правила: ни тикета, ни заметки");
  // работа темы входит на свой этап тем же переходом, что ведёт её дальше: исполнителя ставит он
  if (first) made = (await go(env, w, fleet, project, def, made, { stage: first, round }, { by: f.by, verdict: null, note: "" }, now)).s;
  await settle(env, w, fleet, project, def, null, made, "new", f.by, made.title, trace);
  return { id: idOf(project, made.n), note: false };
}

/** Симптом в открытую работу темы уже лёг заметкой. На последнем этапе у роли или совета внешний симптом отправляет работу на этап
 *  возврата без расхода круга: «за» судьи её уже не закроет. Событие сессии или человека не остаётся без читателя: работу, спящую у
 *  исполнителя, оно будит; работу на этапе-проверке, где исполнителя нет, возвращает на этап возврата без расхода круга. Событие,
 *  вызванное самим исполнителем этапа, внешним не считается; событие службы или машины на этих этапах, симптом работе в руках
 *  исполнителя, на этапе-совете до суда и вставшей работе — только заметка. */
async function symptom(env: Env, w: Outside, fleet: string, project: string, def: FactoryDef, n: number, f: Found, trace: string, now: number): Promise<void> {
  const was = await db(env, fleet, project).first<Stored>(`SELECT ${WITH} WHERE t.n = ? AND t.state IN ('ready', 'work', 'wait') AND k.n IS NOT NULL`, n);
  const at = was ? stageOf(def, was) : null;
  if (!was || !at || "why" in at) return;
  const author = f.cause ?? f.by;
  const by = postOf(def.posts, author)?.name;
  if (by !== undefined && stagePosts(at.stage).includes(by)) return;
  const to = stageBack(at.cycle, at.stage);
  const judged = at.i > 0 && at.i === at.cycle.stages.length - 1 && at.stage.check === undefined;
  if (!judged) {
    if (!living(author) || was.state !== "wait") return;
    // работа спит у исполнителя этапа: событие её будит — заметка придёт ему вместе с ней; отложенный «сдал» ждёт проверяющих
    if (was.dest) {
      if (!(await pending(db(env, fleet, project), n)) && (await wake(env, w, fleet, project, n, f.by, now))) await run(env, w, fleet, project, trace);
      return;
    }
    // этап-совет до суда ждёт голоса; этап-проверка без исполнителя — работа идёт на этап возврата
    if (at.stage.check === undefined || to === at.stage) return;
  }
  const note = `внешний симптом на этапе ${at.stage.name}: работа возвращена на этап ${to.name}, круг тот же`;
  const { s, word } = await go(env, w, fleet, project, def, was, { stage: to, round: was.round! }, { by: FACTORY, verdict: "back", note }, now);
  await settle(env, w, fleet, project, def, was, s, word, FACTORY, note, trace);
}

type Asked = { project: string; to?: string; title: string; text?: string; key?: string; for?: string; in?: string; after?: string[]; first?: boolean; files?: FileIn[]; by: string };

/** Новый тикет по просьбе: исполнитель — пост проекта или сессия флота со сроком; запись и её место. Правило одно для пришедшего и для соседней службы. */
async function make(env: Env, w: Outside, fleet: string, i: Asked): Promise<{ def: FactoryDef | null; made: Stored }> {
  if (await workshop(w, fleet, i.project)) throw refuseWorkshop(i.project);
  const def = (await applied(env, fleet, i.project))?.def ?? null;
  const now = Date.now();
  if (i.to !== undefined && !def?.posts?.[i.to]) {
    if (kindOf(i.to) !== "session") throw new Refusal("no_dest", `исполнителя ${i.to} нет: поста с таким именем у проекта ${i.project} нет; сессии — позывной вида site@laptop`);
    if (!i.for) throw new Refusal("no_term", "тикету сессии нужен срок работы: for — 20m, 2h, 1d");
    if (!(await within(w.platform.sessions(fleet), CALL_MS, "платформа не назвала сессии")).some((s) => s.callsign === i.to)) throw new Refusal("no_session", `сессии ${i.to} нет во флоте`);
  }
  if ((i.in || i.after) && i.to === undefined) throw new Refusal("bad_input", "спать может тикет с исполнителем: назовите to");
  // работу посту с раздающими даёт сессия раздающего; предмет посту «по предмету» сессия называет сама: без него срез пошёл бы
  // рядом с соседом в то же место
  const refusal = ungiven(def, i.by, i.to);
  if (refusal) throw refusal;
  lined(def, i.to, i.key);
  const dest = doer(def, i.to);
  if (kindOf(i.by) === "session" && !i.key && dest?.post.context === "thread") throw new Refusal("bad_input", `посту ${dest.name} нужен key — предмет тикета: место кода или тема; тикеты одного предмета идут одной сессии по очереди`);
  const after = i.after ? await blockers(env, fleet, i.project, null, i.after) : undefined;
  const made = await create(
    env, w, fleet, i.project, def,
    { title: i.title, text: i.text ?? "", to: i.to ?? null, by: i.by, key: i.key, files: i.files, term: i.for ? termMs(i.for) : null, first: i.first, after, ...(i.in ? { start: now + termMs(i.in) } : {}) },
    now,
  );
  return { def, made };
}

/** Тикет от соседней службы: проект называет она, участие в проекте не сверяется — пришедшего с пропуском за ней нет. Ответ — номер тикета.
 *  once — повод повторяется: открытый тикет этой службы с тем же ключом получает текст заметкой (note: true), второй не заводится. */
export async function raise(env: Env, w: Outside, fleet: string, i: Asked & { trace: string; once?: boolean }): Promise<{ id: string; note: boolean }> {
  const open = i.once ? await noted(db(env, fleet, i.project), null, i.key ?? null, i.by, i.text || i.title, Date.now(), i.by) : undefined;
  const r = open !== undefined ? { id: idOf(i.project, open), note: true } : { ...(await asked(env, w, fleet, i)), note: false };
  await said(w, fleet, i.trace);
  return r;
}
async function asked(env: Env, w: Outside, fleet: string, i: Asked & { trace: string }): Promise<{ id: string }> {
  const { def, made } = await make(env, w, fleet, i);
  await settle(env, w, fleet, i.project, def, null, made, "new", i.by, i.title, i.trace);
  return { id: idOf(i.project, made.n) };
}

/** Событие правила входа по его имени — зов ticket.new {on} и запрос на адрес с секретом. Правила нет — отказ no_rule. Проект на паузе событие
 *  не теряет: тикет встаёт в очередь и ждёт снятия паузы. У проекта-мастерской правила фабрики не идут — тот же отказ no_rule: соседняя
 *  служба читает его как «правила нет». */
export async function event(env: Env, w: Outside, fleet: string, e: Found & { project: string; rule: string; source: Source; trace: string }): Promise<{ id: string; note: boolean }> {
  const f = await happened(env, w, fleet, e);
  await said(w, fleet, e.trace);
  return f;
}
async function happened(env: Env, w: Outside, fleet: string, e: Found & { project: string; rule: string; source: Source; trace: string }): Promise<{ id: string; note: boolean }> {
  if (await workshop(w, fleet, e.project)) throw refuseWorkshop(e.project, "no_rule");
  const a = await applied(env, fleet, e.project);
  const rule = a?.def.on.find((r) => r.name === e.rule);
  if (!a || !rule) throw new Refusal("no_rule", `правила входа ${e.rule} у проекта ${e.project} нет${a ? `: есть ${a.def.on.map((r) => r.name).join(", ") || "ни одного"}` : ": определение не применено"}`);
  // ключ темы — имя её правила: с чужим ключом у темы открылась бы вторая работа
  if (rule.cycle !== undefined && e.key !== undefined && e.key !== rule.name) throw new Refusal("bad_input", `у темы ${rule.name} своего key нет: открытая работа темы одна — событие без key ляжет в неё заметкой`);
  // пост правила с корнем линий: событие называет ровно линию — дорожку называет тот, кто заводит кусок работы
  const key = e.key ?? rule.key ?? rule.name;
  lined(a.def, rule.to, key, true);
  const f = await found(env, w, fleet, e.project, a.def, rule, { ...e, key }, e.trace, Date.now());
  await ruleLine(env, w, fleet, e.project, rule.name, e.source, f.note ? "note" : "ticket", { text: e.text, data: { ticket: f.id, by: e.by } });
  return f;
}

/** Правило — проверка, чьего ответа автор ждёт: с событием работы и не теневое. */
const holds = (r: RuleDef | undefined): boolean => !!r?.when && !r.shadow;

/** Событие работы автора: положена версия документа, выложен сайт или сказано «сдал». Каждое правило с этим событием, под чей фильтр
 *  работа подходит, даёт тикет своему посту-проверяющему; ключ — предмет работы: пока проверка предмета открыта, следующая его версия
 *  ложится в неё заметкой. Правило с asks берёт только версию, которая тронула секции, ждущие слова (asks события). Тикет проверки помнит тикет, который автор держит в работе: замечания лягут туда заметкой. Работу самого
 *  проверяющего его же пост не проверяет. Определения нет — событий нет. Ответ — номера тикетов проверок. */
export async function worked(env: Env, w: Outside, fleet: string, e: Work): Promise<string[]> {
  const ids = await authored(env, w, fleet, e);
  if (ids.length) await said(w, fleet, e.trace);
  return ids;
}
type Work = { project: string; when: RuleWhen; author: string; key: string; text: string; kind?: string; asks?: boolean; trace: string };
async function authored(env: Env, w: Outside, fleet: string, e: Work): Promise<string[]> {
  const a = await applied(env, fleet, e.project);
  if (!a || (await workshop(w, fleet, e.project))) return [];
  const post = postOf(a.def.posts, e.author)?.name;
  const rules = a.def.on.filter((r) => r.when === e.when && r.to !== post && (!r.kinds || (e.kind !== undefined && r.kinds.includes(e.kind))) && (!r.asks || !!e.asks) && (!r.posts || (post !== undefined && r.posts.includes(post))));
  const d = db(env, fleet, e.project);
  const now = Date.now();
  const held = kindOf(e.author) === "session" ? await d.first<Pick<Stored, "n" | "by" | "rule" | "key">>("SELECT n, by, rule, key FROM tickets WHERE state = 'work' AND session = ? LIMIT 1", e.author) : null;
  // тикет с замечаниями проверки (его завела фабрика автору без тикета) держит проверки только своего предмета: другой документ,
  // положенный той же сессией, — не его работа, иначе чужие замечания вернут и поставят его
  const up = held && (e.when === "done" || !(held.by === FACTORY && !held.rule && held.key !== e.key)) ? held : null;
  // автор положил запись после возврата с замечаниями: его «сдал» — уже не несогласие, сверка пойдёт заново
  if (up && e.when !== "done") await d.run("DELETE FROM returned WHERE n = ?", up.n);
  if (!rules.length) return [];
  const text = `${e.text}\nАвтор: ${e.author}.\nПрочитай названное сама и отдай замечания вердиктом: ticket_set {ticket, verdict: "done", problems: [{at — где, text — что не так, что сделать и зачем}]}; замечаний нет — verdict "done" без problems. Сама ничего не правь.`;
  const ids: string[] = [];
  for (const rule of rules) {
    const f = await found(env, w, fleet, e.project, a.def, rule, { key: e.key, text, by: e.author }, e.trace, now);
    if (!f.note && up && holds(rule)) await d.run("INSERT OR IGNORE INTO parents (n, parent) VALUES (?, ?)", parse(f.id).n, up.n);
    await ruleLine(env, w, fleet, e.project, rule.name, "work", f.note ? "note" : "ticket", { text: e.text, data: { ticket: f.id, by: e.author, when: e.when } });
    ids.push(f.id);
  }
  return ids;
}

/** Замечания проверяющего одним текстом: так их читает автор — заметкой своего тикета или тикетом себе. */
const problemsText = (rule: string, problems: Problem[]) => [`Замечания проверки «${rule}» (${problems.length}):`, ...problems.map((p) => `— ${p.at ? `${p.at}: ` : ""}${p.text}`)].join("\n");

/** Правило входа с адресом: пришедший — участник проекта, правило есть и у него hook. Ответ — проект. Спрашивают «Входы» перед выдачей адреса. */
export async function hookable(ctx: Ctx, named: string | undefined, rule: string): Promise<string> {
  const project = await projectOf(ctx, named);
  const def = (await applied(ctx.env, ctx.fleet, project))?.def;
  if (!def?.on.some((r) => r.name === rule && r.hook)) throw new Refusal("no_rule", `правила входа ${rule} с адресом (hook: true) у проекта ${project} нет`);
  return project;
}

// срок правила входа: проект на паузе — пропуск; проверка вернула 0 — тихо, ни тикета, ни хода модели; иначе её вывод — находка.
// Правило без проверки — находка каждый срок. Срок темы — её мера: красная заводит работу с первого этапа, пока работа открыта — молчит. Исход каждого срабатывания — строка истории «rule».
on(RULE, async (env, fleet, input, w) => {
  const { project, rule: name } = input as { project: string; rule: string };
  const a = await applied(env, fleet, project);
  const rule = a?.def.on.find((r) => r.name === name);
  if (!a || !rule) return w.log.warn("правила входа нет в определении", { module: NAME, fleet, project, rule: name });
  const line = (outcome: string, data: Record<string, unknown> = {}, text = "") => ruleLine(env, w, fleet, project, name, "time", outcome, { machine: rule.check?.at, text, data });
  if (a.row.paused) return line("paused");
  if (await workshop(w, fleet, project)) return line("workshop");
  const trace = newId("t");
  let out = "";
  let ran: Record<string, unknown> = {};
  // срок темы молчит, пока её работа открыта: ни команды, ни заметки. Работы нет — мера считает с закрытия прошлой работы темы
  const topic = rule.cycle !== undefined;
  const past = topic ? await db(env, fleet, project).first<{ open: number; closed: number | null }>("SELECT sum(state <> 'done') AS open, max(CASE WHEN state = 'done' THEN moved END) AS closed FROM tickets WHERE rule = ?", name) : null;
  if (past?.open) return line("open");
  if (rule.check) {
    const cmd = topic ? sinceOf(rule.check, past?.closed ?? 0) : rule.check;
    const r = await toMachine(w, fleet, trace, { type: "shell.run", ...checkRun(cmd, cmd.at, cmd.cwd) });
    // машина не ответила или отказала — проверки не было: это не находка, о машине без связи зовёт наблюдение
    if (!r.ok) return line("failed", {}, r.why);
    const got = r.result as { state: string; code?: number; out?: string; ms?: number };
    ran = { ...(got.code !== undefined ? { code: got.code } : {}), ...(got.ms !== undefined ? { ms: got.ms } : {}) };
    // «рано» знает только мера темы: данных мало — тихо, как на зелёном; обычному правилу код 75 — находка
    let bad: string | null;
    if (topic) {
      const m = measureOutcome(cmd, got);
      bad = m.word === "fail" ? m.text : null;
    } else {
      const c = checkOutcome(cmd, got);
      bad = c.good ? null : c.text;
    }
    if (bad === null) return line("quiet", ran);
    out = bad;
  }
  const f = await found(env, w, fleet, project, a.def, rule, { text: out, by: FACTORY }, trace, w.now);
  await line(f.note ? "note" : "ticket", { ...ran, ticket: f.id }, out);
  await said(w, fleet, trace);
});

/** Правила часов проекта — по правилам входа определения: новое и изменённое ставится, снятое убирается; правило с прежним сроком идёт как шло. */
async function schedule(env: Env, fleet: string, project: string, def: FactoryDef, now: number): Promise<void> {
  const base = ruleTimers(project);
  const have = new Map((await timers(env, fleet, base)).map((t) => [t.id.slice(base.length), t]));
  for (const rule of def.on) {
    if (!rule.every && !rule.cron) continue;
    const every = rule.every ? termMs(rule.every) : undefined;
    const old = have.get(rule.name);
    have.delete(rule.name);
    if (old && old.every === every && old.cron === rule.cron && old.tz === rule.tz) continue;
    await set(env, fleet, { id: base + rule.name, kind: RULE, input: { project, rule: rule.name }, ...(every ? { every } : { cron: rule.cron!, ...(rule.tz ? { tz: rule.tz } : {}) }) }, now);
  }
  for (const gone of have.keys()) await drop(env, fleet, { id: base + gone });
}

/* ===== Определение ===== */

/** Файл определения → проверенное определение. Ошибки — все разом, каждая с путём к месту в файле. */
async function check(ctx: Ctx, project: string, text: string): Promise<FactoryDef> {
  const bad = (errors: string[]) => new Refusal("bad_factory", errors.join("; "));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw bad([`${FACTORY_FILE} — не JSON: ${e instanceof Error ? e.message : e}`]);
  }
  const parsed = FactoryDef.safeParse(raw);
  if (!parsed.success) throw bad(parsed.error.issues.map((i) => `${i.path.join(".") || "файл"}: ${i.message}`));
  const def = parsed.data;
  const errors: string[] = [];
  if (def.project !== project) errors.push(`project: в файле ${def.project}, применяется к ${project}`);
  const repos = await fleetRepos(ctx.env, ctx.fleet);
  const machines = new Set((await within(ctx.platform.machines(ctx.fleet), CALL_MS, "платформа не назвала машины")).map((m) => m.name));
  const place = (path: string, at: string) => {
    const m = at.slice(1);
    if (!machines.has(m)) errors.push(`${path}: машины ${m} нет во флоте`);
    else if (!canReach(ctx.who, m)) errors.push(`${path}: до машины ${m} вы не достаёте`);
  };
  for (const [name, post] of Object.entries(def.posts)) {
    place(`posts.${name}.at`, post.at);
    for (const p of post.pieces ?? []) if (!repos.includes(splitPiece(p)?.repo ?? "")) errors.push(`posts.${name}.pieces: роли ${p} нет в списке репозиториев флота (Флот → Профили)`);
    for (const t of post.tags ?? []) if (!def.tags.some((x) => x.name === t)) errors.push(`posts.${name}.tags: тега ${t} нет в словаре tags`);
    // вторая и следующие сессии поста зовутся имя-2, имя-3: такое имя не должно быть занято
    for (const session of postSessions(name, post).slice(1).map(sessionName)) if (def.posts[session]) errors.push(`posts.${name}.size: имя сессии ${session} занято постом`);
    if (post.lineRoot && !def.places.some((x) => x.path === post.lineRoot)) errors.push(`posts.${name}.lineRoot: места ${post.lineRoot} нет в places`);
    for (const g of post.givers ?? []) if (!def.posts[g]) errors.push(`posts.${name}.givers: поста ${g} нет в posts`);
  }
  for (const [name, cycle] of Object.entries(def.cycles ?? {})) {
    const at = (i: number) => `cycles.${name}.stages[${i}]`;
    const last = cycle.stages.length - 1;
    const seen: string[] = [];
    cycle.stages.forEach((stage, i) => {
      const path = at(i);
      if ([stage.post, stage.council, stage.check].filter((x) => x !== undefined).length !== 1) errors.push(`${path}: у этапа ровно один исполнитель — post, council или check`);
      if (seen.includes(stage.name)) errors.push(`${path}.name: этап ${stage.name} уже есть`);
      if (stage.back !== undefined && !seen.includes(stage.back)) errors.push(`${path}.back: этап возврата ${stage.back} — не более ранний этап цикла`);
      seen.push(stage.name);
      // ключ работы — тема, а не линия: пост с корнем линий этап не ведёт
      for (const p of stagePosts(stage)) {
        const where = `${path}.${stage.post !== undefined ? "post" : "council.posts"}`;
        if (!def.posts[p]) errors.push(`${where}: поста ${p} нет в posts`);
        else if (def.posts[p].lineRoot) errors.push(`${where}: у поста ${p} корень линий — этап цикла он не ведёт`);
      }
      if (stage.council && stage.council.pass > stage.council.posts.length) errors.push(`${path}.council.pass: порог больше числа постов совета`);
      if (stage.check === undefined && (stage.in !== undefined || stage.wait !== undefined)) errors.push(`${path}: in и wait бывают у этапа-проверки`);
      if (stage.wait !== undefined && stage.in === undefined) errors.push(`${path}.wait: предел ожидания бывает только с in`);
      else if (stage.wait !== undefined && termMs(stage.wait) < termMs(stage.in!)) errors.push(`${path}.wait: предел ожидания — не меньше in`);
      if (typeof stage.check === "object") {
        if (i === last) errors.push(`${path}.check: последний этап — мера темы: check: true, пост или совет; своей команды у него нет`);
        place(`${path}.check.at`, stage.check.at);
        if (termMs(stage.check.for) > RULE_CHECK_MS) errors.push(`${path}.check.for: предел проверки — не больше ${RULE_CHECK_MS / 1000}s`);
      }
    });
    // судья не автор: кто ведёт последний этап, другие этапы цикла не ведёт
    const judges = stagePosts(cycle.stages[last]!);
    cycle.stages.slice(0, last).forEach((stage, i) => {
      for (const p of stagePosts(stage)) if (judges.includes(p)) errors.push(`${at(i)}: пост ${p} ведёт последний этап цикла — судья не автор: другие этапы он не ведёт`);
    });
  }
  const names = new Set<string>();
  def.on.forEach((rule, i) => {
    const path = `on[${i}]`;
    if (names.has(rule.name)) errors.push(`${path}.name: правило ${rule.name} уже есть`);
    names.add(rule.name);
    // вход у правила не больше чем один: срок или адрес; без входа правило зовут по имени
    if ([rule.every, rule.cron, rule.hook, rule.when].filter((x) => x !== undefined).length > 1) errors.push(`${path}: у правила не больше одного входа — every, cron, hook или when`);
    // фильтры и «только запись» — слова проверки: без события работы им не к чему относиться
    if (!rule.when && (rule.kinds || rule.posts || rule.asks || rule.shadow)) errors.push(`${path}: kinds, posts, asks и shadow бывают у правила с when`);
    if (rule.kinds && rule.when !== "doc") errors.push(`${path}.kinds: виды документов бывают у правила с when: doc`);
    if (rule.asks && rule.when !== "doc") errors.push(`${path}.asks: секции, ждущие слова, бывают у правила с when: doc`);
    for (const k of rule.kinds ?? []) if (!def.kinds.some((x) => x.name === k)) errors.push(`${path}.kinds: вида ${k} нет в kinds`);
    for (const p of rule.posts ?? []) if (!def.posts[p]) errors.push(`${path}.posts: поста ${p} нет в posts`);
    // тема: правило с циклом вместо поста; её check — мера, команда этапов check: true её цикла, и срок ей не обязателен
    if ((rule.to === undefined) === (rule.cycle === undefined)) errors.push(`${path}: у правила ровно одно из to и cycle`);
    const cycle = rule.cycle !== undefined ? def.cycles?.[rule.cycle] : undefined;
    if (rule.cycle !== undefined) {
      if (!cycle) errors.push(`${path}.cycle: цикла ${rule.cycle} нет в cycles`);
      if (rule.when) errors.push(`${path}: у темы — правила с cycle — события работы when нет`);
      if (rule.key !== undefined) errors.push(`${path}.key: у темы своего ключа события нет: ключ — имя правила`);
    }
    const measured = !!cycle?.stages.some((s) => s.check === true);
    if (cycle && measured && !rule.check) errors.push(`${path}.check: в цикле ${rule.cycle} есть этап check: true — теме нужна мера: check`);
    if (cycle && !measured && rule.check) errors.push(`${path}.check: check темы — её мера, а в цикле ${rule.cycle} нет этапа check: true`);
    if (rule.check && rule.cycle === undefined && rule.every === undefined && rule.cron === undefined) errors.push(`${path}.check: проверка бывает у правила со сроком`);
    if (rule.tz && !rule.cron) errors.push(`${path}.tz: часовой пояс бывает у cron`);
    if (rule.cron)
      try {
        next({ cron: rule.cron, tz: rule.tz }, Date.now());
      } catch (e) {
        errors.push(`${path}.cron: ${e instanceof Refusal ? e.why : e}`);
      }
    if (rule.to !== undefined && !def.posts[rule.to]) errors.push(`${path}.to: поста ${rule.to} нет в posts`);
    if (rule.check) {
      place(`${path}.check.at`, rule.check.at);
      if (termMs(rule.check.for) > RULE_CHECK_MS) errors.push(`${path}.check.for: предел проверки правила — не больше ${RULE_CHECK_MS / 1000}s`);
    }
  });
  if (errors.length) throw bad(errors);
  return def;
}

export const factory: Module = {
  name: NAME,
  handlers: [
    handle(ticketNew, async (i, ctx) => {
      const project = await projectOf(ctx, i.project);
      if (i.on !== undefined) {
        // событие правила входа: исполнитель, название и срок — у правила
        if (i.to !== undefined || i.title !== undefined || i.for || i.in || i.after || i.first !== undefined) throw new Refusal("bad_input", "событие правила входа несёт только on, key, text и files: исполнитель и название — у правила");
        return { id: (await event(ctx.env, outside(ctx), ctx.fleet, { project, rule: i.on, source: "name", key: i.key, text: i.text ?? "", files: i.files, by: ctx.who.addr, trace: ctx.trace })).id };
      }
      if (!i.title) throw new Refusal("bad_input", "тикету нужно название: title");
      const { def, made } = await make(ctx.env, outside(ctx), ctx.fleet, { ...i, title: i.title, project, by: ctx.who.addr });
      // тикет, заведённый сессией со своего тикета в работе, помнит его: итог ляжет туда заметкой
      if (kindOf(ctx.who.addr) === "session") {
        const d = db(ctx.env, ctx.fleet, project);
        const up = await d.first<{ n: number }>("SELECT n FROM tickets WHERE state = 'work' AND session = ? AND n <> ? LIMIT 1", ctx.who.addr, made.n);
        if (up) await d.run("INSERT INTO parents (n, parent) VALUES (?, ?)", made.n, up.n);
      }
      ctx.after(settle(ctx.env, outside(ctx), ctx.fleet, project, def, null, made, "new", ctx.who.addr, i.title, ctx.trace).finally(() => said(outside(ctx), ctx.fleet, ctx.trace)));
      return { id: idOf(project, made.n) };
    }),

    handle(ticketList, async (i, ctx) => {
      const d = (project: string) => db(ctx.env, ctx.fleet, project);
      if (i.ticket) {
        const { project, n } = parse(i.ticket);
        await member(ctx, project);
        const got = await d(project).batch([
          [`SELECT ${WITH} WHERE t.n = ?`, n],
          ["SELECT at, by, verdict, text FROM notes WHERE n = ? ORDER BY at", n],
        ]);
        const s = got[0]![0] as unknown as Stored | undefined;
        if (!s) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
        const notes = (got[1] as unknown as { at: number; by: string; verdict: Verdict | null; text: string }[]).map((x) => ({ at: x.at, by: x.by, text: x.text, ...(x.verdict ? { verdict: x.verdict } : {}) }));
        const acts = ACTS.filter((act) => !barred(i.ticket!, s, ctx.who.addr, act));
        return { tickets: [{ ...ticket(project, s, (await applied(ctx.env, ctx.fleet, project))?.def ?? null, await watched(d(project)), { notes }), acts }] };
      }
      const project = await projectOf(ctx, i.project);
      const where = ["1 = 1"];
      const params: (string | number)[] = [];
      if (i.state) (where.push("t.state = ?"), params.push(i.state));
      if (i.to) (where.push("t.dest = ?"), params.push(i.to));
      if (i.session) (where.push("t.session = ?"), params.push(i.session));
      // предмет и всё, что ниже по пути: звено пути сравнивается целиком — сосед с общим началом имени не попадает
      if (i.key) (where.push("(t.key = ? OR substr(t.key, 1, ?) = ?)"), params.push(i.key, i.key.length + 1, `${i.key}/`));
      // строка списка — без текста: текст тикета читают по его номеру
      const rows = await d(project).all<Stored>(`SELECT ${ROW} WHERE ${where.join(" AND ")} ORDER BY t.n DESC LIMIT ${LIST_MAX}`, ...params);
      // список упёрся в предел — считаем, сколько строк не вошло: усечение называется числом
      const more = rows.length < LIST_MAX ? 0 : (await d(project).first<{ c: number }>(`SELECT count(*) AS c FROM tickets t WHERE ${where.join(" AND ")}`, ...params))!.c - rows.length;
      const def = (await applied(ctx.env, ctx.fleet, project))?.def ?? null;
      const busy = rows.some((s) => s.state === "stop") ? await watched(d(project)) : new Set<string>();
      return { tickets: rows.map((s) => ticket(project, s, def, busy)), ...(more > 0 ? { more } : {}) };
    }),

    handle(ticketSet, async (i, ctx) => {
      if (i.stage !== undefined && i.verdict !== "back") throw new Refusal("bad_input", "stage — этап возврата работы темы: называется только с verdict back");
      const { project, n } = parse(i.ticket);
      await member(ctx, project);
      const d = db(ctx.env, ctx.fleet, project);
      const was = await d.first<Stored>(`SELECT ${WITH} WHERE t.n = ?`, n);
      if (!was) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
      if (i.stage !== undefined && !was.stage) throw new Refusal("bad_input", `stage — этап возврата работы темы: тикет ${i.ticket} — не работа темы`);
      // работа темы всегда у исполнителя своего этапа, а её предмет — тема
      if (was.stage && (i.to !== undefined || i.key !== undefined)) throw new Refusal("bad_input", `тикет ${i.ticket} — работа темы ${was.rule}: её ведёт исполнитель этапа ${was.stage}, to и key ей не меняют; кусок работы — дочерний тикет (ticket_new)`);
      // исполнитель, предмет, ожидания и срочность задаются одним вызовом: между двумя выдача забрала бы тикет без его зависимости.
      // Рядом с вердиктом, resume и drop они бы молча потерялись
      const sleep = i.after !== undefined || !!i.in;
      const placed = i.to !== undefined || i.key !== undefined || sleep;
      const ends = [i.verdict, i.resume, i.drop].filter(Boolean).length;
      if (ends > 1 || (ends && (placed || i.first !== undefined))) throw new Refusal("bad_input", "verdict, resume и drop — каждый отдельной правкой: с to, key, in, after и first они не сочетаются");
      const def = (await applied(ctx.env, ctx.fleet, project))?.def ?? null;
      const by = ctx.who.addr;
      const now = Date.now();
      const w = outside(ctx);
      /** Этап работы темы по определению; цикла или этапа больше нет — отказ: такую работу поставило применение определения. */
      const staged = (): At => {
        const at = stageOf(def, was);
        if ("why" in at) throw new Refusal("bad_state", `${at.why}: работу снимают (drop) или возвращают цикл в определение`);
        return at;
      };
      // работа без исполнителя ждёт меру своего этапа: её ожидания и пробуждение — дело службы
      if (was.stage && was.state === "wait" && !was.dest && (i.resume || i.after !== undefined || i.in)) throw new Refusal("bad_state", `работа ${i.ticket} стоит на этапе ${was.stage} без исполнителя: её двигает мера этапа или голоса совета, а не resume, in или after`);
      /** Кто поставил тикет в «стоп»: предел кругов — служба, а не слово сессии: такой «стоп» идёт надзирателю. */
      let mover_ = by;
      // тикет проверки — тикет правила с событием работы: его «сдал» несёт замечания автору
      const rule = def?.on.find((r) => r.name === was.rule && r.when);
      // тикет-голос совета — тот же договор: «сдал» без замечаний — «за», с замечаниями — «против»
      const vote = !!(await d.first("SELECT 1 FROM votes WHERE n = ?", n));
      if (i.problems && !((rule || vote) && i.verdict === "done")) throw new Refusal("bad_input", "problems — замечания проверяющего: их несёт только «сдал» тикета проверки или голоса совета");
      let note = [i.note, i.problems && problemsText(rule?.name ?? "совет", i.problems)].filter(Boolean).join("\n");
      const { move, planned } = mover(ctx.env, ctx.fleet, project, def, was, by, now);
      /** Отказ, если пришедшему это с тикетом нельзя. */
      const no = (act: TicketAct) => {
        const refusal = barred(i.ticket, was, by, act);
        if (refusal) throw refusal;
      };
      let s: Stored;
      let word: string;
      if (i.verdict) {
        no("verdict");
        // «сдал» от сессии, которая не видела пришедших заметок: один отказ с их текстом — что ей показано, записано в тикете, второй «сдал» пройдёт
        if (i.verdict === "done" && kindOf(by) === "session") {
          const ran = runOf(was);
          const fresh = await d.all<Fresh>("SELECT rowid, by, text FROM notes WHERE n = ? AND verdict IS NULL AND rowid > ? AND by <> ? ORDER BY rowid", n, ran?.seen ?? 0, by);
          if (fresh.length) {
            await d.run("UPDATE tickets SET runs = ? WHERE n = ? AND state = 'work'", runs({ s: ran?.s ?? by, seen: fresh.at(-1)!.rowid }), n);
            ctx.after(trail(ctx.env, w, ctx.fleet, project, was, "unread", by, "", { notes: fresh.length }));
            throw new Refusal("unread", `к тикету ${i.ticket} пришли заметки, которых ты ещё не видела. Учти их и сдай снова.\n${pack(i.ticket, fresh)}`);
          }
        }
        // «сдал» сессии поста, который сдаёт работу PR: каждый PR, названный в заметке сдачи, слит — иначе тикет сдан, а работа в main не попала
        const repo = i.verdict === "done" && kindOf(by) === "session" && !rule && !vote ? def && postOf(def.posts, by)?.post.pr : undefined;
        if (repo) for (const pr of new Set([...note.matchAll(PR)].map((m) => Number(m[1] ?? m[2])))) {
          if (!(await merged(ctx, repo, pr))) throw new Refusal("not_merged", `PR #${pr} не слит — усыпи тикет до слияния`);
        }
        // «сдал» сессии ждёт проверяющих её работы: сначала проверки события «сдал», потом — есть ли у тикета проверки без итога.
        // Проверка встала — тикет встаёт следом; идут — спит с отложенным «сдал»; тикет самой проверки никто не проверяет
        // «сдал» тикета, который проверка вернула с замечаниями, без новой записи автора: он не согласен — новой сверки нет, тикет закрыт;
        // строка истории «disagree» считает такие закрытия — ложные замечания проверок
        const disagree = i.verdict === "done" && kindOf(by) === "session" && !rule && !vote && !!(await d.first("DELETE FROM returned WHERE n = ? RETURNING n", n));
        if (disagree) {
          note = `не согласен${note ? `: ${note}` : ""}`;
          ctx.after(trail(ctx.env, w, ctx.fleet, project, was, "disagree", by, note));
        }
        const held = i.verdict === "done" && kindOf(by) === "session" && !rule && !vote ? await checking(ctx.env, w, ctx.fleet, project, def, was, by, note, ctx.trace, disagree) : null;
        if (held?.stuck) ({ s, word } = await decide(ctx.env, ctx.fleet, project, def, was, { verdict: "stop", note: `проверка ${held.stuck} встала`, by }, now));
        else if (held) {
          s = await move("state = 'wait', target = ?, session = NULL, until = NULL, start = NULL", [by], "done", note, (moved) => [[`INSERT OR REPLACE INTO held (n, by, text) SELECT ?, ?, ? WHERE ${moved}`, n, by, note]]);
          const open = await d.all<{ n: number }>(`INSERT OR IGNORE INTO waits (n, blocker) SELECT ?, n FROM tickets WHERE n IN (${held.open.map(() => "?").join(", ")}) AND state IN ('ready', 'work', 'wait') RETURNING blocker AS n`, n, ...held.open);
          word = "checking";
          // проверяющие успели ответить, пока вердикт записывался: ждать некого
          if (!open.length && (await close(ctx.env, w, ctx.fleet, project, def, n, { by, text: note }, now))) s = { ...s, state: "done" };
        }
        // работа темы: «сдал» — следующий этап, «вернул» роли — этап возврата и следующий круг. Возврат от машины остаётся внутри этапа
        else if (was.stage && (i.verdict === "done" || (i.verdict === "back" && kindOf(by) !== "machine"))) {
          const at = staged();
          ({ s, word } = await go(ctx.env, w, ctx.fleet, project, def, was, i.verdict === "done" ? ahead(at, was.round!) : behind(at, was.round!, i.stage), { verdict: i.verdict, note, by }, now));
          if (word === "stop") mover_ = FACTORY;
        }
        // голос совета: слово записано той же пачкой, что закрывает тикет, — счёт совета читает его по итогу голоса
        else if (vote && i.verdict === "done") {
          s = await move("state = 'done', until = NULL, why = NULL, target = NULL", [], "done", note, (moved) => [[`UPDATE votes SET say = ? WHERE n = ? AND ${moved}`, i.problems ? "no" : "yes", n]]);
          word = "done";
        }
        // возврат от машины сессии — проверка поста не прошла: тикет остаётся у той же сессии
        else ({ s, word } = await decide(ctx.env, ctx.fleet, project, def, was, { verdict: i.verdict, note, by, same: kindOf(by) === "machine" }, now));
      } else if (sleep && was.state === "work") {
        // сессия усыпляет тикет, который ведёт: место свободно, тикет вернётся ей — с итогом названных тикетов или по сроку, что раньше
        if (i.to !== undefined || i.key !== undefined || i.first !== undefined) throw new Refusal("bad_input", `тикет ${i.ticket} — work: тикет в работе усыпляют отдельной правкой, без to, key и first`);
        if (was.session !== by) throw new Refusal("not_yours", `тикет ${i.ticket} ведёт ${was.session ?? "не сессия"}: усыпить его может только она`);
        const after = i.after?.length ? await blockers(ctx.env, ctx.fleet, project, n, i.after) : [];
        s = await move("state = 'wait', target = ?, session = NULL, until = NULL, start = ?", [by, i.in ? now + termMs(i.in) : null], null, note);
        if (await slept(ctx.env, w, ctx.fleet, project, s, after, now)) s = { ...s, state: "ready", start: null };
        word = "defer";
      } else if (i.resume) {
        no("resume");
        // спящий просыпается к своей цели; вставший встаёт в очередь заново
        // вставшая работа темы входит на свой этап заново — круг тот же: исполнителя этапа называет определение
        if (was.state === "wait") s = await move("state = 'ready', start = NULL", [], null, note || "разбужен");
        else if (was.stage) s = (await go(ctx.env, w, ctx.fleet, project, def, was, { stage: staged().stage, round: was.round! }, { by, verdict: null, note: note || "возвращён в очередь" }, now)).s;
        else s = await planned(", returns = 0", [], null, note || "возвращён в очередь");
        word = "resume";
      } else if (i.drop) {
        no("drop");
        // вставший тикет с событиями, которых никто не читал, молча не снимают: один отказ с их текстом, второй drop пройдёт
        if (was.state === "stop") {
          const fresh = await d.all<Fresh>(`SELECT x.rowid, x.by, x.text FROM notes x JOIN tickets t ON t.n = x.n WHERE x.n = ? AND ${STOPPED} ORDER BY x.rowid`, n);
          if (fresh.length) {
            await d.run("INSERT OR REPLACE INTO shown (n, seen) VALUES (?, ?)", n, fresh.at(-1)!.rowid);
            ctx.after(trail(ctx.env, w, ctx.fleet, project, was, "unread", by, "", { notes: fresh.length, drop: true }));
            throw new Refusal("unread", `в тикет ${i.ticket}, пока он стоял, пришло заметок — ${fresh.length}: их никто не читал. Реши их судьбу и сними снова.\n${pack(i.ticket, fresh)}`);
          }
        }
        s = await move("state = 'done', until = NULL, target = NULL, dropped = 1", [], null, note || "снят");
        word = "drop";
      } else {
        // правка без вердикта: исполнитель, предмет, ожидания, срок, срочность, заметка — одной записью
        const sets: string[] = [];
        const params: (string | number | null)[] = [];
        let more: (moved: string) => Op[] = () => [];
        if (placed) {
          // место тикета меняет тот, кто вправе назначить ему исполнителя; посту с раздающими — их сессии и человек
          no("assign");
          const refusal = ungiven(def, by, i.to ?? was.dest);
          if (refusal) throw refusal;
        }
        if (i.key !== undefined) {
          if (was.state === "work") throw new Refusal("bad_state", `тикет ${i.ticket} — work: предмет меняют тикету не в работе`);
          (sets.push("key = ?"), params.push(i.key));
        }
        if (i.to !== undefined || i.key !== undefined) lined(def, i.to ?? was.dest, i.key ?? was.key);
        // спящий тикет остаётся спящим со своими ожиданиями, пока их не сменили этой же правкой
        let sleeps = was.state === "wait";
        if (sleep) {
          if (was.state !== "ready" && was.state !== "wait") throw new Refusal("bad_state", `тикет ${i.ticket} — ${was.state}: ожидания ставят тикету в очереди или спящему`);
          // отложенный «сдал» закрывает тикет словом его сессии, когда ответят проверяющие: итог постороннего тикета закрыл бы его без их ответа
          if (was.state === "wait" && (await pending(d, n))) throw new Refusal("bad_state", `тикет ${i.ticket} сдан и ждёт проверяющих: его ожидания не меняют`);
          const start = i.in ? now + termMs(i.in) : was.start;
          const ids = i.after?.length ? await blockers(ctx.env, ctx.fleet, project, n, i.after) : [];
          const open = `SELECT n FROM tickets WHERE n IN (${ids.join(", ") || "NULL"}) AND state IN ('ready', 'work', 'wait')`;
          // названный список заменяет прежний целиком; не назван — ожидания прежние
          const left = (await d.first<{ c: number }>(i.after ? `SELECT count(*) AS c FROM (${open})` : "SELECT count(*) AS c FROM waits WHERE n = ?", ...(i.after ? [] : [n])))?.c ?? 0;
          if (i.after) more = (moved) => [[`DELETE FROM waits WHERE n = ? AND ${moved}`, n], [`INSERT OR IGNORE INTO waits (n, blocker) SELECT ?, n FROM (${open}) WHERE ${moved}`, n]];
          sleeps = !!(start || left);
          (sets.push("start = ?"), params.push(sleeps ? start : null));
        }
        if (i.to !== undefined) {
          const term = i.for ? termMs(i.for) : was.term;
          const p = plan(def, { ...was, dest: i.to, term, runs: "{}" });
          if (p.state === "stop") throw new Refusal(kindOf(i.to) === "session" && !term ? "no_term" : "no_dest", p.why);
          // вставший тикет исполнителя меняет, но в очередь не идёт: его возвращает resume
          const to = was.state === "stop" ? { sets: "term = ?", params: [p.term] } : planSets(p);
          (sets.push(to.sets, "dest = ?", "runs = '{}'"), params.push(...to.params, i.to));
        } else if (i.for) (sets.push("term = ?"), params.push(termMs(i.for)));
        if (i.first !== undefined) {
          if (was.state === "done") throw new Refusal("bad_state", `тикет ${i.ticket} уже закрыт`);
          (sets.push("rank = ?"), params.push(i.first ? FIRST : 0));
        }
        // состояние — последним: оно перекрывает «в очередь» из плана исполнителя
        if (was.state === "wait" || was.state === "ready") (sets.push("state = ?"), params.push(sleeps ? "wait" : "ready"));
        else if (was.state === "work" && i.to !== undefined) sets.push("start = NULL");
        if (!sets.some((x) => x !== "state = ?") && !note) throw new Refusal("bad_input", "нечего менять: назовите verdict, resume, drop, in, after, to, key, for, first или note");
        // заметку в закрытый тикет никто не прочтёт: отказ словом вместо молчаливой записи
        if (was.state === "done" && note) throw new Refusal("closed", `тикет ${i.ticket} закрыт: заметку в нём никто не прочтёт — заведи новый тикет исполнителю (ticket_new) и сошлись на этот`);
        s = await move(sets.join(", ") || "n = n", params, null, note, more);
        if (s.state === "wait" && sleep) {
          if (i.in) await set(ctx.env, ctx.fleet, { id: startTimer(project, n), kind: START, at: s.start!, input: { project } });
          // названные успели получить итог, пока правка записывалась: ждать некого
          if (!s.start && !(await d.first("SELECT 1 FROM waits WHERE n = ?", n)) && (await wake(ctx.env, w, ctx.fleet, project, n, FACTORY, now))) s = { ...s, state: "ready" };
        }
        word = i.to !== undefined ? "assign" : !sleep ? "note" : s.state === "wait" ? "defer" : was.state === "wait" ? "wake" : "note";
      }
      ctx.after(settle(ctx.env, w, ctx.fleet, project, def, was, s, word, mover_, note, ctx.trace, !!i.problems).then(() => (i.problems && holds(rule) ? told(ctx.env, w, ctx.fleet, project, def!, was, note, ctx.trace) : undefined)).finally(() => said(w, ctx.fleet, ctx.trace)));
      // заметка без другой правки: пишущий узнаёт, когда её прочтут, — молчаливого «принято» у спящего тикета нет
      const reads = word === "note" && note ? await readsOf(d, project, s) : undefined;
      return { id: i.ticket, state: s.state, ...(reads ? { reads } : {}) };
    }),

    handle(factoryApply, async (i, ctx) => {
      if ((await member(ctx, i.project)).system === "workshop") throw refuseWorkshop(i.project);
      const w = outside(ctx);
      const refused = (e: Refusal) => history(ctx.env, w, ctx.fleet, { msg: "factory", kind: "refused", who: ctx.who.addr, text: `${e.word}: ${e.why ?? ""}`, data: { project: i.project, repo: i.repo, by: ctx.who.addr } });
      let def: FactoryDef;
      let commit: string;
      try {
        // где лежит файл: репозиторий ролей — в корне; кусочек в нём — в папке кусочка
        const piece = splitPiece(i.repo);
        const from = piece ? { repo: piece.repo, path: `${piece.folder}/${FACTORY_FILE}` } : { repo: i.repo, path: FACTORY_FILE };
        if (!(await fleetRepos(ctx.env, ctx.fleet)).includes(from.repo)) throw new Refusal("bad_factory", `репозитория ${from.repo} нет в списке репозиториев флота (Флот → Профили): роли из него сессии не получат`);
        const got = await file(ctx, from.repo, from.path);
        commit = got.commit;
        def = await check(ctx, i.project, got.text);
      } catch (e) {
        if (e instanceof Refusal) ctx.after(refused(e));
        throw e;
      }
      const d = db(ctx.env, ctx.fleet, i.project);
      const before = (await applied(ctx.env, ctx.fleet, i.project))?.def ?? null;
      const now = Date.now();
      await d.run(
        "INSERT INTO def (one, repo, sha, at, by, json) VALUES (1, ?1, ?2, ?3, ?4, ?5) ON CONFLICT (one) DO UPDATE SET repo = ?1, sha = ?2, at = ?3, by = ?4, json = ?5",
        i.repo, commit, now, ctx.who.addr, JSON.stringify(def),
      );
      // сессии постов, которых в определении больше нет (пост убран или size уменьшен): их тикеты возвращаются в очередь поста —
      // из работы, свои в очереди и спящие; запись о том, кто вёл, сброшена
      const keep = new Set(Object.entries(def.posts).flatMap(([name, post]) => postSessions(name, post)));
      const gone = Object.entries(before?.posts ?? {}).flatMap(([name, post]) => postSessions(name, post)).filter((c) => !keep.has(c));
      for (const callsign of gone) {
        const back = await d.batch([
          ["UPDATE tickets SET state = 'ready', runs = '{}', target = dest, session = NULL, until = NULL, moved = ? WHERE state = 'work' AND session = ? RETURNING *", now, callsign],
          ["UPDATE tickets SET runs = '{}', target = dest WHERE state IN ('ready', 'wait') AND target = ?", callsign],
        ]);
        for (const t of back[0] as unknown as Stored[]) {
          await drop(ctx.env, ctx.fleet, { id: timer(i.project, t.n) });
          await trail(ctx.env, w, ctx.fleet, i.project, t, "resume", FACTORY, `сессии ${callsign} больше нет в определении: тикет в очереди поста`);
        }
      }
      // работы тем читают этап из нового определения: цикла или этапа больше нет — работа встаёт с причиной; у этапа другой
      // исполнитель — работа, которую сейчас не ведёт сессия, входит на свой этап заново
      for (const t of await d.all<Stored>(`SELECT ${WITH} WHERE k.n IS NOT NULL AND t.state IN ('ready', 'work', 'wait')`)) {
        const at = stageOf(def, t);
        if ("why" in at) await stop(ctx.env, w, ctx.fleet, i.project, t.n, t.state, at.why, FACTORY, def, now);
        else if (t.state !== "work" && (t.dest ?? undefined) !== at.stage.post) {
          const { s, word } = await go(ctx.env, w, ctx.fleet, i.project, def, t, { stage: at.stage, round: t.round! }, { by: FACTORY, verdict: null, note: `исполнитель этапа ${at.stage.name} в определении сменился` }, now);
          await settle(ctx.env, w, ctx.fleet, i.project, def, t, s, word, FACTORY, "", ctx.trace);
        }
      }
      // тикеты в очереди узнают цель заново: пост мог измениться или уйти
      for (const t of await d.all<Stored>("SELECT * FROM tickets WHERE state = 'ready' AND dest IS NOT NULL")) {
        const { sets, params } = planSets(plan(def, t));
        await d.run(`UPDATE tickets SET ${sets} WHERE n = ? AND state = 'ready'`, ...params, t.n);
      }
      await schedule(ctx.env, ctx.fleet, i.project, def, now);
      const have = new Set((await within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии")).map((s) => s.callsign));
      // лишние сессии останавливаются: их тикеты уже в очереди
      const closed: string[] = [];
      for (const callsign of gone) {
        if (!have.has(callsign)) continue;
        const r = await toMachine(w, ctx.fleet, ctx.trace, { type: "session.stop", to: callsign });
        if (r.ok) closed.push(callsign);
        else ctx.log.warn("сессия поста не остановлена", { module: NAME, fleet: ctx.fleet, callsign, why: r.why });
      }
      // сессии постов, которых ещё нет, открываются; не открылась — причина в ответе, сессия откроется с первым тикетом
      const opened: string[] = [];
      const failed: { post: string; why: string }[] = [];
      for (const [post, p] of Object.entries(def.posts))
        for (const callsign of postSessions(post, p)) {
          if (have.has(callsign)) continue;
          const name = sessionName(callsign);
          const r = await toMachine(w, ctx.fleet, ctx.trace, {
            type: "session.open", to: p.at, mkdir: true,
            spec: { name, cwd: p.cwd, key: p.key, model: p.model, project: i.project, ...(p.pieces ? { pieces: p.pieces } : {}), ...(p.tags ? { tags: p.tags } : {}), ...(p.memory ? { memory: true } : {}), ...(p.title ? { title: p.title } : {}) },
          });
          if (r.ok) opened.push(callsign);
          else failed.push({ post: name, why: r.why });
        }
      ctx.after(history(ctx.env, w, ctx.fleet, { msg: "factory", kind: "applied", who: ctx.who.addr, text: commit, data: { project: i.project, repo: i.repo, commit, by: ctx.who.addr } }).then(() => run(ctx.env, w, ctx.fleet, i.project, ctx.trace)).finally(() => said(w, ctx.fleet, ctx.trace)));
      return { commit, posts: Object.keys(def.posts).length, rules: def.on.length, opened, closed, failed };
    }),

    handle(factoryGet, async (i, ctx) => {
      if (!i.project && kindOf(ctx.who.addr) !== "session") {
        // человеку без названного проекта — его проекты, у которых определение применено
        const mine = (await projects(ctx, ctx.fleet)).filter((p) => ctx.who.admin || p.members.includes(ctx.who.person));
        const rows = await Promise.all(mine.map(async (p) => ({ p, a: await applied(ctx.env, ctx.fleet, p.id) })));
        return { projects: rows.flatMap(({ p, a }) => (a ? [{ project: p.id, repo: a.row.repo, commit: a.row.sha, at: a.row.at, paused: !!a.row.paused, system: p.system }] : [])) };
      }
      const { id: project, system } = await projectFor(ctx, i.project);
      const a = await applied(ctx.env, ctx.fleet, project);
      if (!a) throw new Refusal("no_factory", `у проекта ${project} определения нет: его применяет factory_apply`);
      // очереди постов: считает служба, страница и правила проекта читают готовые числа
      const now = Date.now();
      const rows = await db(ctx.env, ctx.fleet, project).all<{ dest: string; work: number; ready: number; first: number; oldest: number | null }>(
        `SELECT dest, sum(state = 'work') AS work, sum(state = 'ready') AS ready, sum(state = 'ready' AND rank < 0) AS first, min(CASE WHEN state = 'ready' THEN moved END) AS oldest
         FROM tickets WHERE state IN ('work', 'ready') AND dest IS NOT NULL GROUP BY dest`,
      );
      const by = new Map(rows.map((r) => [r.dest, r]));
      // счёт по линиям — из живых тикетов поста: линию называет разбор ключа по применённому определению, хранимого счёта нет
      const lined = Object.entries(a.def.posts ?? {}).filter(([, p]) => p.lineRoot);
      const d = db(ctx.env, ctx.fleet, project);
      const [live, found] = lined.length
        ? await Promise.all([
            d.all<{ dest: string; key: string | null; state: TicketState; session: string | null }>(
              `SELECT dest, key, state, session FROM tickets WHERE state IN ('work', 'ready', 'wait') AND dest IN (${lined.map(() => "?").join(", ")}) LIMIT ${QUEUE * 4}`, ...lined.map(([name]) => name),
            ),
            d.all<{ key: string }>("SELECT DISTINCT key FROM tickets WHERE rule IS NOT NULL AND key IS NOT NULL AND state <> 'done' LIMIT 500"),
          ])
        : [[], []];
      const triage = new Set(found.map((x) => x.key));
      const linesFor = (name: string, root: string) => {
        const lines = Object.fromEntries(linesOf(root, a.def.places).map((line) => [line, { work: [] as string[], ready: 0, wait: 0, triage: triage.has(line) }]));
        for (const t of live) {
          const at = t.dest === name ? lines[lineKey(root, a.def.places, t.key) ?? ""] : undefined;
          if (!at) continue;
          if (t.state === "work") t.session && !at.work.includes(t.session) && at.work.push(t.session);
          else at[t.state as "ready" | "wait"]++;
        }
        return lines;
      };
      const load = Object.fromEntries(Object.entries(a.def.posts ?? {}).map(([name, post]) => {
        const r = by.get(name);
        return [name, { work: r?.work ?? 0, ready: r?.ready ?? 0, first: r?.first ?? 0, ...(r?.oldest ? { oldest: now - r.oldest } : {}), ...(post.lineRoot ? { lines: linesFor(name, post.lineRoot) } : {}) }];
      }));
      // главный блокер: тикет, итога которого ждёт больше всего спящих
      const top = await d.first<{ n: number; title: string; waiting: number }>(
        "SELECT w.blocker AS n, b.title, count(*) AS waiting FROM waits w JOIN tickets s ON s.n = w.n AND s.state = 'wait' JOIN tickets b ON b.n = w.blocker GROUP BY w.blocker ORDER BY waiting DESC, w.blocker LIMIT 1",
      );
      // счёт работ по этапам — из всех открытых работ тем: цикл называет правило работы по применённому определению
      const works = await d.all<{ rule: string; stage: string; n: number }>("SELECT t.rule, k.stage, count(*) AS n FROM works k JOIN tickets t ON t.n = k.n WHERE t.state <> 'done' AND t.rule IS NOT NULL GROUP BY t.rule, k.stage");
      const stages: FactoryState["stages"] = {};
      for (const x of works) {
        const cycle = a.def.on.find((r) => r.name === x.rule)?.cycle;
        if (cycle !== undefined) (stages[cycle] ??= {})[x.stage] = (stages[cycle]![x.stage] ?? 0) + x.n;
      }
      // слово сессий и людей, которого исполнитель не читал, у тикетов не в работе, и всё, что легло во вставший тикет после остановки:
      // сколько заметок и сколько ждёт старшая
      const waiting = await d.all<{ n: number; notes: number; oldest: number }>(`SELECT t.n, count(*) AS notes, min(x.at) AS oldest FROM tickets t JOIN notes x ON x.n = t.n WHERE (t.state IN ('ready', 'wait') AND ${UNREAD}) OR (t.state = 'stop' AND ${STOPPED}) GROUP BY t.n ORDER BY oldest LIMIT 50`);
      const unread = Object.fromEntries(waiting.map((x) => [idOf(project, x.n), { notes: x.notes, oldest: now - x.oldest }]));
      const base = ruleTimers(project);
      const due = Object.fromEntries((await timers(ctx.env, ctx.fleet, base)).map((t) => [t.id.slice(base.length), t.at]));
      const state: FactoryState = { project, repo: a.row.repo, commit: a.row.sha, at: a.row.at, paused: !!a.row.paused, system, def: a.def, load, stages, unread, ...(top ? { blocker: { id: idOf(project, top.n), title: top.title, waiting: top.waiting } } : {}), next: due };
      return { factory: state };
    }),

    handle(factoryPause, async (i, ctx) => {
      const project = await projectOf(ctx, i.project);
      const got = await db(ctx.env, ctx.fleet, project).all("UPDATE def SET paused = ? WHERE one = 1 RETURNING one", i.on ? 1 : 0);
      if (!got.length) throw new Refusal("no_factory", `у проекта ${project} определения нет: его применяет factory_apply`);
      const w = outside(ctx);
      // пауза снята — очередь идёт дальше, а меры этапов-проверок, чей срок пришёл на паузе, идут сразу: у такой работы срока на часах уже нет
      const resumed = async () => {
        // у мастерской фабрика стоит и без паузы: меры и очередь ждут возврата проекта
        if (await workshop(w, ctx.fleet, project)) return;
        const def = (await applied(ctx.env, ctx.fleet, project))!.def;
        const due = new Set((await timers(ctx.env, ctx.fleet, stageTimers(project))).map((t) => t.id));
        for (const { n } of await db(ctx.env, ctx.fleet, project).all<{ n: number }>("SELECT t.n FROM tickets t JOIN works k ON k.n = t.n WHERE t.state = 'wait' AND t.dest IS NULL"))
          if (!due.has(stageTimer(project, n))) await measure(ctx.env, w, ctx.fleet, project, def, n, Date.now(), ctx.trace);
        await run(ctx.env, w, ctx.fleet, project, ctx.trace);
      };
      ctx.after(history(ctx.env, w, ctx.fleet, { msg: "factory", kind: i.on ? "paused" : "resumed", who: ctx.who.addr, data: { project, by: ctx.who.addr } }).then(() => (i.on ? undefined : resumed())).finally(() => said(w, ctx.fleet, ctx.trace)));
      return { paused: i.on };
    }),
  ],
};
