// Мастерская: доски и тикеты проекта. Работа лежит на досках, работники берут её сами: назначения, очереди, сна и вердикта нет.
// Определение — файл workshop.json в папке проекта репозитория ролей, применяется явным вызовом; битое не
// применяется, действует прежнее. Записи — объект на проект: определение, тикеты и строки хронологии.
// Тикет — запись из двух частей: людям — заголовок, суть, условие готовности и хронология (строка на событие); машинам — свободный
// текст и ссылки. Состояния: свободен, взят, закрыт. Держатель один и записан постоянным номером сессии (у человека — его адресом):
// другой позывной того же номера тикет не освобождает; кто это сейчас, читается из картины флота в момент вопроса.
// Правка тикета — одна пачка записей, всё или ничего: она проходит, только если тикет не менялся с чтения, поэтому из двух
// одновременных «взять» проходит одно. Строки «взял», «отдал», «перенёс», «слил», «закрыл» пишет служба.
// «Сделано» принимается только с фактом: слитый запрос на слияние, слово человека, а у тикета со ссылкой на число книги метрик — число
// в цели: его закрывает книга. Мастерская у проекта одна — применённое определение; не применено — отказ no_workshop. Соседям по службам — contract.ts; о книге метрик модуль не знает: она зовёт его, он её — нет.
// Дубль ловится на входе: ответ на пост называет похожие открытые тикеты; пост с ключом (служба, сторож) при открытом тикете этого ключа —
// строка со счётчиком в нём, а не новый тикет. Часть для людей читает человек: длинному и служебному в ней — замечание, запись проходит.
// Каждое действие с тикетом — строка истории флота: по ним считаются числа мастерской.
// Роль — её работники: сессии имя, имя-2… на машине роли; применение определения открывает их, у убранной роли — останавливает.
// Кого и чем будят — wake.ts; записи, картина флота и стопка тикета — base.ts.
// Ждать можно только того, кто кончит: запрос на слияние без исхода, открытый тикет, проверка, чей ответ «рано», — ссылкой; час — сроком. Исход запроса — строка службы в тикете
// с этой ссылкой и факт: «запрос слит» разрешает держателю «сделано». Закрытие и слияние тикета — строка службы в тикеты, которые на него ссылаются.
// Держатель ушёл — его сессия убрана или упала — тикет снова свободен, строка «держатель ушёл»: это факт картины флота, а не срок. Таймера
// «давно не отвечал» нет: держателей сверяет с картиной каждое чтение досок, действие, такт и панель. Остановленная сессия тикет держит;
// работник, которого остановило применение определения (роль убрана, лишний по числу), — нет: его тикеты свободны сразу.
// Панель работы — вид: работники ролей из картины флота и тикеты с досок, сложенные в момент чтения; своей таблицы у неё нет.
import { LINE_MAX, SERVICE } from "@memory/core";
import {
  boardDo, boardGet, boardTurn, CALL_MS, canReach, type CheckDef, checkLink, checkOutcome, checkRun, COMMAND_MS, type Dictionary, errFields, fill, forHuman, HUMAN, kindOf, linkOf, machineOf, MEMORY_WRITERS, newId, type Note, openSpec, type PanelRow, panelGet, pileOf, prOf, Refusal, roleKnock, roleOf, roleSessions, roleWorkers, sessionName, type SessionRow, splitPiece, termMs, utcWord, within, wordsIn, workDictionary, workFits, WORKSHOP, WORKSHOP_FILE,
  workshopApply, WorkshopDef, workshopGet, workshopPause, WS_GIST_LINES, WS_TITLE_MAX, type WsBoard, type WsLine, type WsOutcome, type WsPieces, type WsRow, type WsTerm, type WsTicket,
} from "@sb/protocol";
import { type Ctx, type Env, handle, type Module, outside, type Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor, projects } from "../../project.ts";
import type { Db, Op } from "../../records.ts";
import { cited } from "../analytics/contract.ts";
import { drop, ensure, on, set, sync } from "../clock/contract.ts";
import { file, fleetRepos, prOutcome, type PrEvent } from "../github/contract.ts";
import { sendTo } from "../reach/contract.ts";
import {
  applied, asking, checksOf, cut, db, defOf, type Edit, edit, history, holderName, holding, hot, idOf, type Line, LINE, NAME, numberOf, OUTCOME, ours, ownOf, parse, paused, peopleOf, type Place, placeOf, quietly, roleIn, ROW, type Row, running, said, saved, sessionsOf, type Shop, shopOf, type Stored, taken, waiting, type Waits,
} from "./base.ts";
import { type Actor, closes, type Errand, give, giveBack, type Passed, pass, unfit } from "./errands.ts";
import { accepts, crew, deliver, errandsOf, handed, handOf, release, turn, wasOf } from "./hands.ts";
import { MEASURES } from "./measures.ts";
import { nudge } from "./stand.ts";
import { loop, type Stand, standings } from "./standing.ts";
import { boxesFor, exact, handsIn, type Knock, knocked, put, resumed, rouse, tick, toHolder, workersOf } from "./wake.ts";

/** Вид правила часов: такт расписания роли. */
const TICK = "workshop.tick";
/** Вид правила часов: отложенный стук. Имя вида в хранилище часов прежнее: под ним стоят ждущие таймеры. */
const KNOCK = "workshop.kick";
/** Правила часов тактов проекта: по правилу на роль с расписанием. */
const tickTimers = (project: string) => `${NAME}/${project}/tick/`;
/** Проход проверки проекта с расписанием: открытые тикеты со ссылкой на неё спрашиваются её командой. */
const CHECK = "workshop.check";
const checkTimers = (project: string) => `${NAME}/${project}/check/`;
/** Проход мастерской проекта: сроки тикетов, чей час пришёл. Срок зовёт его ещё и в свой час — правилом на один раз. */
const STAND = "workshop.stand";
const standTimer = (project: string, n?: number) => `${NAME}/${project}/stand${n === undefined ? "" : `/${n}`}`;
const STAND_MS = 10 * 60_000;

/** Тикет сменился между чтением и записью. */
const stale = (id: string) => new Refusal("changed", `тикет ${id} изменился, пока шла правка: перечитай его — board_get {ticket} — и повтори`);

/** Записи проекта из запроса. */
const placeIn = (ctx: Ctx, project: string): Place => placeOf(ctx.env, outside(ctx), ctx.fleet, project, ctx.trace, (work) => ctx.after(work));

const shop = async (ctx: Ctx, named?: string): Promise<string> => (await projectFor(ctx, named)).id;

/** Проверка определения целиком: каждая ошибка — с путём к месту. open — открытые тикеты по доскам: доску с ними убрать нельзя. */
export function check(text: string, project: string, open: Record<string, number>, fleet: { repos: string[]; machines: Map<string, boolean>; members: string[] }): WorkshopDef {
  const bad = (errors: string[]) => new Refusal("bad_workshop", errors.join("; "));
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw bad([`${WORKSHOP_FILE} — не JSON: ${e instanceof Error ? e.message : e}`]);
  }
  const parsed = WorkshopDef.safeParse(raw);
  if (!parsed.success) throw bad(parsed.error.issues.map((i) => `${i.path.join(".") || "файл"}: ${i.message}`));
  const def = parsed.data;
  const errors: string[] = [];
  if (def.project !== project) errors.push(`project: в файле ${def.project}, применяется к ${project}`);
  const workers = new Map<string, string>(), hooks = new Map<string, string>();
  /** машина по картине флота: есть и пришедший до неё достаёт */
  const reach = (path: string, at: string) => {
    const m = at.slice(1);
    if (!fleet.machines.has(m)) errors.push(`${path}: машины ${m} нет во флоте`);
    else if (!fleet.machines.get(m)) errors.push(`${path}: до машины ${m} вы не достаёте`);
  };
  for (const [name, role] of Object.entries(def.roles)) {
    if (name === HUMAN) errors.push(`roles.${name}: имя ${HUMAN} занято человеком`);
    reach(`roles.${name}.at`, role.at);
    for (const p of role.pieces ?? []) if (!fleet.repos.includes(splitPiece(p)?.repo ?? "")) errors.push(`roles.${name}.pieces: роли ${p} нет в списке репозиториев флота (Флот → Профили)`);
    if (role.wake?.hook) {
      if (hooks.has(role.wake.hook)) errors.push(`roles.${name}.wake.hook: адрес ${role.wake.hook} уже у роли ${hooks.get(role.wake.hook)}`);
      hooks.set(role.wake.hook, name);
    }
    // имя работника роли не должно быть занято другой ролью
    for (const w of roleWorkers(name, role.size)) {
      if (workers.has(w)) errors.push(`roles.${name}.size: имя работника ${w} занято ролью ${workers.get(w)}`);
      workers.set(w, name);
    }
    for (const b of role.boards) if (!def.boards[b]) errors.push(`roles.${name}.boards: доски ${b} нет в boards`);
    for (const t of role.tags ?? []) if (!def.tags.some((x) => x.name === t)) errors.push(`roles.${name}.tags: тега ${t} нет в словаре tags`);
    for (const k of (role.wake?.work ?? []).flatMap((x) => x.kinds ?? [])) if (!def.kinds.some((x) => x.name === k)) errors.push(`roles.${name}.wake.work: вида ${k} нет в словаре kinds`);
    for (const x of role.wake?.numbers ?? []) if (!def.numbers[x]) errors.push(`roles.${name}.wake.numbers: числа ${x} нет в numbers`);
  }
  for (const [name, board] of Object.entries(def.boards)) if (board.owner !== HUMAN && !def.roles[board.owner]) errors.push(`boards.${name}.owner: роли ${board.owner} нет в roles; у доски человека хозяин — ${HUMAN}`);
  // главное число проекта одно: его называет владелец
  const mains = Object.entries(def.numbers).filter(([, x]) => x.main).map(([name]) => `numbers.${name}.main`);
  if (mains.length > 1) errors.push(`${mains.join(", ")}: главное число у проекта одно`);
  for (const [name, x] of Object.entries(def.numbers)) {
    if (!def.roles[x.owner]) errors.push(`numbers.${name}.owner: роли ${x.owner} нет в roles`);
    const asks = x.query !== undefined || x.measure !== undefined;
    if ([x.check, x.query, x.measure].filter((m) => m !== undefined).length !== 1) errors.push(`numbers.${name}: у числа одна мера — query (файл запроса), measure (готовая мера) или check (команда на машине)`);
    if (x.measure !== undefined && !MEASURES[x.measure]) errors.push(`numbers.${name}.measure: готовой меры ${x.measure} нет; есть: ${Object.keys(MEASURES).join(", ")}`);
    if (x.params && !asks) errors.push(`numbers.${name}.params: параметры — у меры-запроса (query или measure)`);
    if (x.check && termMs(x.check.for) > COMMAND_MS) errors.push(`numbers.${name}.check.for: предел команды меры — не больше ${COMMAND_MS / 1000}s`);
    if (x.check) reach(`numbers.${name}.check.at`, x.check.at);
    // запрос проекта идёт только по подключению проекта; готовую меру без подключения службы считают своим доступом к истории флота
    if (x.query !== undefined && x.from === undefined) errors.push(`numbers.${name}.from: запросу проекта (query) нужно подключение`);
    if (x.from !== undefined && !asks) errors.push(`numbers.${name}.from: подключение называют вместе с query или measure`);
    if (x.from !== undefined && !def.connections[x.from]) errors.push(`numbers.${name}.from: подключения ${x.from} нет в connections`);
    if (x.board !== undefined && !def.boards[x.board]) errors.push(`numbers.${name}.board: доски ${x.board} нет в boards`);
  }
  for (const [name, x] of Object.entries(def.checks)) {
    if (termMs(x.for) > COMMAND_MS) errors.push(`checks.${name}.for: предел команды проверки — не больше ${COMMAND_MS / 1000}s`);
    reach(`checks.${name}.at`, x.at);
  }
  for (const to of def.call ?? []) if (!fleet.members.includes(to)) errors.push(`call: ${to} — не участник проекта ${project}; участники: ${fleet.members.join(", ") || "участников нет"}`);
  if (def.events !== undefined && !def.boards[def.events]) errors.push(`events: доски ${def.events} нет в boards`);
  for (const [board, n] of Object.entries(open)) if (!def.boards[board]) errors.push(`boards.${board}: на доске ${n} открытых тикетов — убрать её нельзя: перенесите или закройте их`);
  if (errors.length) throw bad(errors);
  return def;
}

/** Кто пришёл: человек (с устройства или своим Claude) либо сессия. holder — чем он записан держателем: человек — адресом,
 *  сессия — постоянным номером. */
function actor(ctx: Ctx, sessions: SessionRow[]): { addr: string; human: boolean; holder: string | null } {
  const kind = kindOf(ctx.who.addr);
  if (kind === "person" || kind === "device") return { addr: ctx.who.person, human: true, holder: ctx.who.person };
  return { addr: ctx.who.addr, human: false, holder: sessions.find((s) => s.callsign === ctx.who.addr)?.serial ?? null };
}

const rowOf = (project: string, s: Row, sessions: SessionRow[], errand?: Errand): WsRow => ({
  id: idOf(project, s.n), board: s.board, title: s.title, state: s.state, ...(s.holder ? { holder: holderName(s.holder, sessions) } : {}), ...(s.urgent ? { urgent: true } : {}),
  since: s.since, moved: s.moved, ...(s.outcome ? { outcome: s.outcome } : {}), ...(s.key ? { key: s.key, count: s.count } : {}),
  ...(errand ? { asker: holderName(errand.asker, sessions), passes: errand.passes } : {}),
});

/** Ожидания в чтении досок: ссылок нет — поля нет. */
const shown = (is: Waits) => ({ ...(is.waits.length ? { waits: is.waits } : {}), ...(is.term ? { term: is.term } : {}) });
/** На чём держится тикет — в том же чтении: за ним никого — поля нет. */
const chained = (project: string, is: Stand) => ({ ...(is.root === undefined ? {} : { root: idOf(project, is.root) }), ...(is.behind.length ? { behind: is.behind.length } : {}), ...(is.stands === undefined ? {} : { stands: is.stands }) });

/** Значимые слова текста: от четырёх знаков, без повторов — предлоги и союзы сходства не дают. */
const keyWords = (text: string): string[] => [...new Set(text.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])];
/** Сколько похожих называет ответ на пост. */
const SIMILAR_MAX = 5;
/** Похожие открытые тикеты: слова заголовка одного стоят в заголовке и сути другого — не меньше двух и не меньше половины, в любую
 *  сторону; сверяет то же правило слов, что ищет сессии. Ближе — больше общих слов. */
function similar(title: string, gist: string, open: Row[]): Row[] {
  const mine = keyWords(title), text = `${title} ${gist}`;
  const common = (words: string[], hay: string) => {
    const hits = wordsIn(hay, words.join(" ")).length;
    return hits >= 2 && hits * 2 >= words.length ? hits : 0;
  };
  return open.map((s) => ({ s, hits: Math.max(common(mine, `${s.title} ${s.gist}`), common(keyWords(s.title), text)) })).filter((x) => x.hits).sort((a, b) => b.hits - a.hits).slice(0, SIMILAR_MAX).map((x) => x.s);
}

/** Замечания к части для людей — подсказка, запись прошла: человек читает заголовок, суть и строки глазами. Мера строки и шаблон
 *  служебного — те же, что у секции записи памяти, которая ждёт слова. */
function notesOf(i: { title?: string; gist?: string; ready?: string; line?: string }): Note[] {
  const notes: Note[] = [];
  const cut = (l: string) => (l.length > 60 ? `${l.slice(0, 60)}…` : l);
  if (i.title && i.title.length > WS_TITLE_MAX) notes.push({ sign: "длинно", text: `заголовок — ${i.title.length} знаков при мере ${WS_TITLE_MAX}: в заголовке — что болит, одной фразой; остальное — в суть (gist) и часть для машин (machine). Переписать — do: "edit"` });
  const gist = (i.gist ?? "").split("\n").filter((l) => l.trim());
  if (gist.length > WS_GIST_LINES) notes.push({ sign: "длинно", text: `суть — ${gist.length} строк при мере ${WS_GIST_LINES}: в сути — что и зачем; журналы, шаги и сырьё — в часть для машин (machine). Переписать — do: "edit"` });
  const people = [i.title, ...gist, i.ready, i.line].filter((l): l is string => !!l);
  const long = [...gist, i.ready, i.line].find((l) => l !== undefined && l.length > LINE_MAX);
  if (long) notes.push({ sign: "длинно", text: `«${cut(long)}» — строка в ${long.length} знаков при мере ${LINE_MAX}: строка для людей — одна фраза; подробности — в часть для машин (machine)` });
  for (const l of people) {
    const hit = SERVICE.exec(l);
    if (hit) { notes.push({ sign: "служебное", text: `«${hit[0]}» в строке «${cut(l)}» — путь, имя инструмента или номер тикета в части для людей: человек по ним не пойдёт. Назови вещь человеческим именем, а это перенеси в machine или links` }); break; }
  }
  return notes;
}

/** Новый тикет: что кладётся на доску. */
type Fresh = { board: string; title: string; gist?: string; ready?: string; machine?: string; links?: string[]; urgent?: boolean; line?: string; by: string };
const COLS = "board, title, gist, ready, machine, links, state, urgent, by, since, moved, rev";
const fresh = (f: Fresh, now: number) => [f.board, f.title, f.gist ?? "", f.ready ?? "", f.machine ?? "", JSON.stringify(f.links ?? []), f.urgent ? 1 : 0, f.by, now, now, newId("w")];

/** Тикет ключа — последний: по записи keys, а ключа без записи — по колонке тикета. Параметры — ключ дважды. */
const KEY_OWNER = "n = COALESCE((SELECT n FROM keys WHERE key = ?), (SELECT max(n) FROM tickets WHERE key = ?))";
/** Пост по ключу лёг: t — тикет ключа, again — событие легло в открытый; rings — пути колец, чьи ссылки не легли: ссылка в пути — вторая. */
type Keyed = { t: Stored; again: boolean; key: string; rings: string[][] };
/** Пост по ключу: открытый тикет ключа получает счёт и строку «повтор N», нового тикета нет; открытого нет — тикет заводится, ключ
 *  переходит к нему. Ключ помнит закрытое: новый тикет первой строкой называет прежний тикет ключа и его исход. Одна пачка.
 *  Повтор — не движение тикета: час последней правки прежний. Ссылка повтора, замыкающая кольцо ожиданий, не ложится, событие идёт.
 *  facts — исходы запросов из его ссылок.
 *  again — событие легло в открытый тикет. */
async function keyed(sh: Pick<Shop, "d" | "project" | "def">, key: string, f: Fresh, now: number, facts: Fact[] = []): Promise<Keyed> {
  const { d, project } = sh;
  const open = `${KEY_OWNER} AND state <> 'closed'`, more = f.machine ?? "";
  const prev = await d.first<Pick<Stored, "n" | "state" | "outcome" | "moved" | "count" | "links">>(`SELECT n, state, outcome, moved, count, links FROM tickets WHERE ${KEY_OWNER}`, key, key);
  const had = prev && prev.state !== "closed" ? (JSON.parse(prev.links) as string[]) : null;
  const rings: string[][] = [];
  for (const l of had ? (f.links ?? []).filter((l) => !had.includes(l)) : []) { const path = await ring(sh, prev!.n, [l]); if (path) rings.push(path); }
  const laid = (f.links ?? []).filter((l) => !rings.some((path) => path[1] === l));
  const row = fresh({ ...f, links: laid }, now), links = JSON.stringify(laid), rev = row.at(-1) as string;
  const [again, made] = await d.batch([
    [`UPDATE tickets SET count = count + 1, machine = CASE WHEN ? = '' THEN machine WHEN machine = '' THEN ? ELSE machine || char(10) || ? END,
        links = CASE WHEN ? = '[]' THEN links ELSE (SELECT json_group_array(value) FROM (SELECT value FROM json_each(tickets.links) UNION SELECT value FROM json_each(?))) END,
        rev = ? WHERE ${open} RETURNING *`, more, more, more, links, links, newId("w"), key, key],
    [`INSERT INTO tickets (${COLS}, key) SELECT ?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE ${open}) RETURNING *`, ...row, key, key, key],
    ["INSERT INTO keys (key, n) SELECT ?, n FROM tickets WHERE rev = ? ON CONFLICT (key) DO UPDATE SET n = excluded.n", key, rev],
    [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, 'повтор ' || count || ' — ' || ?, ${LINE.again} FROM tickets WHERE ${open} AND count > 1 AND rev <> ?`, now, f.by, f.line ?? f.title, key, key, rev],
    // прежний тикет ключа закрыт, а событие вернулось: кто возьмёт новый, видит, чем кончился прежний
    ...(prev?.state === "closed" ? [["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 1 FROM tickets WHERE rev = ?", now, f.by, `прежний тикет ключа ${idOf(project, prev.n)}: ${OUTCOME[prev.outcome!]}, ${utcWord(prev.moved)}; событий ключа в нём: ${prev.count}`, rev] as Op] : []),
    ...(f.line ? [["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 0 FROM tickets WHERE rev = ?", now, f.by, f.line, rev] as Op] : []),
    ...facts.map((x): Op => factOf(x, now, [open, key, key])),
  ]);
  return { t: (again![0] ?? made![0]) as unknown as Stored, again: !!again!.length, key, rings };
}

/** Тикет лёг на доску человека: людей зовут на их устройства, каждого один раз. Зовут только здесь — когда тикет заведён на такой доске или
 *  перенесён на неё: строки, повторы по ключу и правки никого не зовут. Поручение там — дело держателя (forHuman): людей зовут, когда оно
 *  станет обычным тикетом. Тому, кто положил тикет сам, не шлют. У вопроса зов несёт час и
 *  то, что сессия делает без ответа. Не ушло — строка журнала. */
async function asked(sh: Shop, t: { n: number; board: string; title: string; gist?: string; by: string; asker?: string }, term?: WsTerm): Promise<void> {
  const { env, w, fleet, project, def } = sh;
  if (!forHuman({ owner: def.boards[t.board]?.owner ?? "" }, t)) return;
  const id = idOf(project, t.n), text = [(t.gist ?? "").split("\n")[0]!.trim(), term ? `Ответа нет до ${utcWord(term.at)} — ${term.or}` : ""].filter(Boolean).join("\n");
  for (const to of (await peopleOf(sh)).filter((to) => to !== t.by)) {
    const miss = (why: Record<string, unknown>) => w.log.warn("человек не позван", { module: NAME, fleet, to, ticket: id, ...why });
    await sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to, title: t.title, text: text ? `${text} — ${id}` : id, kind: "ask", force: true })
      .then((r) => void (r.devices.length || miss({ why: "устройств нет" })), (e: unknown) => miss(errFields(e)));
  }
}

/** Пост по ключу лёг на доску (keyed): о новом вопросе человеку зовут людей, в историю флота — строка с этим текстом, страницам — «изменилось». */
async function spread(sh: Shop, p: Keyed, by: string, text: string): Promise<void> {
  for (const path of p.rings) sh.w.log.warn("ссылка поста по ключу не легла: замкнула бы кольцо ожиданий", { module: NAME, fleet: sh.fleet, ticket: path[0], key: p.key, link: path[1], ring: path.join(" → "), by });
  // первым: зов людей и история могут отказать, а запись на доске уже есть
  await said(sh);
  await watched(sh);
  if (!p.again) await asked(sh, p.t);
  await history(sh, { msg: "ticket", kind: p.again ? "repeat" : "post", who: by, text, data: { ticket: idOf(sh.project, p.t.n), board: p.t.board, state: p.t.state, by, key: p.key, count: p.t.count, ...(p.t.holder ? { holder: p.t.holder } : {}), ...hot(p.t) } });
}

/** Закрытие службой: исход, строка хронологии и слова держателю и ждущим. way — чем принято «сделано»: по этому полю считает мера. */
const closing = (outcome: Exclude<WsOutcome, "dup">, why: string, fact?: string, way?: string) => ({
  kind: "close", set: { state: "closed" as const, holder: null, outcome, ...(fact ? { fact } : {}) }, lines: [{ text: `закрыл: ${OUTCOME[outcome]} — ${why}`, sys: LINE.service }], text: why, ...(way ? { data: { way } } : {}), closed: `закрыт: ${OUTCOME[outcome]} — ${why}`,
});
/** Правка тикета и её последствия — одна на службу, проверку, книгу и board_do. Прежнего держателя будит чужая правка (mine — своя): его
 *  тикет изменился строкой или закрыт (closed — слова об этом), иначе он узнал бы о закрытии отказом на своём следующем действии. Тикетам,
 *  которые на закрытый ссылались, — строка с исходом; вопрос человеку закрыт — исход слышит и сессия, которая его положила. Ответ — прошла ли: тикет сменился с чтения — не пишется ничего. */
async function change(sh: Shop, t: Stored, c: Edit & { source: string; closed?: string; mine?: boolean }): Promise<boolean> {
  if (!(await edit(sh, t, c))) return false;
  const id = idOf(sh.project, t.n), same = c.set?.holder === undefined && !!c.lines?.length;
  if (!c.mine && (same || c.closed)) await sh.after(toHolder(sh, t.holder, c.source, c.closed ? { text: `— твой ${id} «${t.title}» ${c.closed}` } : {}));
  if (c.closed) await sh.after(linked(sh, { links: [id], text: `тикет ${id} «${cut(t.title, 60)}» ${cut(c.closed)}`, source: c.source, by: c.by, ...(sh.def.boards[t.board]?.owner === HUMAN && t.state === "free" ? { asker: t.by } : {}) }));
  return true;
}

/* ===== Соседям по службам ===== */

/** Пост службы по ключу — соседу по службам: тикет на доску от её адреса; пока тикет ключа открыт, событие — строка «повтор N» в нём.
 *  Ответ — номер тикета и счёт событий ключа. Доски нет в определении — отказ no_board. */
export async function post(env: Env, w: Outside, fleet: string, project: string, key: string, f: Fresh): Promise<{ id: string; count: number }> {
  const { def } = await applied(env, fleet, project);
  if (!def.boards[f.board]) throw new Refusal("no_board", `доски ${f.board} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
  const sh = shopOf(placeOf(env, w, fleet, project), def), p = await keyed(sh, key, f, Date.now());
  await spread(sh, p, f.by, f.line ?? f.title);
  return { id: idOf(project, p.t.n), count: p.t.count };
}

/** Закрыть с фактом открытые тикеты, которые несут ссылку link, — соседу по службам: факт называет он (число книги в цели).
 *  Тикет, в который писала роль или человек либо который завела не служба, закрыт «сделано».
 *  Тикет службы без единой их строки — взят он или нет — «ложная тревога»: число вернулось само, сигнал не подтвердился; счёт таких исходов — мера
 *  пользы сторожа.
 *  line и fact — слова о тикете id: строка хронологии и факт. Прежнего держателя — сессию проекта — будит строка о закрытии, источник побудки —
 *  source: иначе он узнал бы о закрытии отказом на своём следующем действии. Тикетам, которые ждали закрытых, — строка с исходом и побудка их
 *  держателей. Ответ — номера закрытых; таких тикетов нет — пусто, записи нет. */
export async function settle(env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: (id: string) => string; fact: (id: string) => string; source: string; /** ссылки, которые тикет ещё держат: с любой из них он не закрывается */ held?: string[] }): Promise<string[]> {
  const p = placeOf(env, w, fleet, project), tied = await p.d.all<Stored>("SELECT * FROM tickets WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) ORDER BY n", o.link);
  if (!tied.length) return [];
  const { def } = await applied(env, fleet, project), sh = shopOf(p, def), waits = await waiting(p.d, project, def, tied), closed: string[] = [];
  // тронут — слова роли или человека в хронологии: своя строка либо пояснение к действию («взял — смотрю арену», «отдал — …»).
  // Держатель и голая строка «взял» работой не считаются
  const touched = new Set((await p.d.all<{ n: number }>(`SELECT DISTINCT n FROM lines WHERE n IN (SELECT value FROM json_each(?)) AND by NOT LIKE '.%' AND sys <> ${LINE.took}`, JSON.stringify(tied.map((t) => t.n)))).map((l) => l.n));
  for (const t of tied) {
    // дело закрыто, когда у каждого куска исход: тикет, который ждёт открытого тикета, запроса или проверки, факт соседа не
    // закрывает; правило ожидания то же, что у доски. Срок закрыть не мешает
    if (waits.get(t.n)!.waits.length || (JSON.parse(t.links) as string[]).some((l) => o.held?.includes(l))) continue;
    const id = idOf(project, t.n), done = !t.by.startsWith(".") || touched.has(t.n);
    const how = done ? closing("done", o.line(id), o.fact(id), "number") : closing("false", `число вернулось само, в тикете нет ни одной строки — ${o.line(id)}`);
    // тикет сменился, пока шёл проход: закроет следующий
    if (await change(sh, t, { ...how, by, source: o.source })) closed.push(id);
  }
  return closed;
}

/** Число книги — ролям, которые назвали его условием побудки (wake.numbers), — соседу по службам. line — строка сводки о числе вне цели:
 *  ждёт ближайшей побудки роли, одна на число — новая заменяет прежнюю; wake — число только что ушло от цели: роль будят сейчас, строка
 *  уходит этой побудкой. Без line — число в цели: ждущая строка снята. Ответ — кого разбудили. Число никто не назвал — ничего не происходит. */
export async function numberSaid(env: Env, w: Outside, fleet: string, project: string, number: string, o: { line?: string; wake?: boolean }): Promise<string[]> {
  const { def } = await applied(env, fleet, project), sh = shopOf(placeOf(env, w, fleet, project), def), { line } = o;
  const roles = Object.entries(def.roles).filter(([, r]) => r.wake?.numbers?.includes(number)).map(([role]) => role), woken: string[] = [];
  if (line === undefined) await sh.d.run("DELETE FROM pending WHERE key = ?", number);
  else for (const role of roles) await put(sh, role, line, number);
  if (line === undefined || !o.wake) return woken;
  for (const role of roles) {
    const r = await rouse(sh, role, "number");
    if (!r.failed) woken.push(r.to);
  }
  return woken;
}

/** Строка службы в открытые тикеты со ссылкой link — соседу по службам: что случилось с тем, на что тикет ссылается (у числа сменили
 *  цель). Держателя не будит: строка придёт ему со следующей сводкой. Ответ — номера тикетов. */
export async function lined(env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: string }): Promise<string[]> {
  const { def } = await applied(env, fleet, project);
  return linked(shopOf(placeOf(env, w, fleet, project), def), { links: [o.link], text: o.line, by });
}

/** Открытые тикеты, чья ссылка начинается с prefix, — соседу по службам, в момент вопроса: номер, кто держит сейчас и сами ссылки. */
export async function byLink(env: Env, w: Pick<Outside, "platform">, fleet: string, project: string, prefix: string): Promise<{ id: string; holder?: string; links: string[] }[]> {
  const rows = await db(env, fleet, project).all<{ n: number; holder: string | null; links: string }>(
    "SELECT n, holder, links FROM tickets WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE substr(value, 1, length(?1)) = ?1) ORDER BY n", prefix);
  if (!rows.length) return [];
  const sessions = await sessionsOf(w, fleet);
  return rows.map((r) => ({ id: idOf(project, r.n), ...(r.holder ? { holder: holderName(r.holder, sessions) } : {}), links: JSON.parse(r.links) as string[] }));
}


/** Круг тикета: сколько раз его проверки с расписанием ответили «нет» после «рано» — правка не удержала число. Счёт лежит у ответов
 *  проверок; кругов нет — тикета в ответе нет. */
async function roundsOf(d: Db, ns: number[]): Promise<Map<number, number>> {
  const rows = await d.all<{ n: number; r: number }>("SELECT n, sum(rounds) AS r FROM answers WHERE rounds > 0 AND n IN (SELECT value FROM json_each(?)) GROUP BY n", JSON.stringify(ns));
  return new Map(rows.map((a) => [a.n, a.r]));
}

/** Счёт кусков дела — тикетов этого проекта из его ссылок: закрытые по исходам, открытые по стопкам (pileOf — то же правило, что у доски),
 *  round — открытые куски на повторном круге. Читается у самих кусков в момент вопроса; ссылок на тикеты нет — счёта нет. */
async function piecesOf(env: Env, fleet: string, d: Db, project: string, links: string[]): Promise<WsPieces | undefined> {
  const ns = links.flatMap((l) => ownOf(project, l) ?? []);
  if (!ns.length) return undefined;
  const rows = await d.all<Pick<Stored, "n" | "state" | "outcome" | "links">>("SELECT n, state, outcome, links FROM tickets WHERE n IN (SELECT value FROM json_each(?)) ORDER BY n", JSON.stringify(ns));
  const open = rows.filter((t) => t.state !== "closed");
  const waits = await waiting(d, project, (await applied(env, fleet, project)).def, open), rounds = await roundsOf(d, open.map((t) => t.n));
  const count: WsPieces = {};
  for (const t of rows) {
    const k = t.state === "closed" ? t.outcome! : pileOf({ state: t.state, ...waits.get(t.n) });
    count[k] = (count[k] ?? 0) + 1;
  }
  const round = open.filter((t) => rounds.get(t.n)).map((t) => idOf(project, t.n));
  return { ...count, ...(round.length ? { round } : {}) };
}

/** Запуск проверки проекта о тикете: команда определения на своей машине, с номером тикета и позывным держателя. Один запуск и «сделано»
 *  держателя, и проходу по расписанию. Ответ — итог запуска и непустые строки вывода; машина не ответила — why. */
async function ran(w: Pick<Outside, "platform">, fleet: string, trace: string, project: string, c: CheckDef, n: number, holder: string): Promise<{ why: string } | { got: { state: string; code?: number }; word: "pass" | "early" | "fail"; out: string[] }> {
  const cmd = { ...c, run: fill(c.run, { id: idOf(project, n), holder }) };
  const r = await ask(w, fleet, trace, WORKSHOP, { type: "shell.run", ...checkRun(cmd) });
  if (!r.ok) return { why: r.why };
  const got = r.result as { state: string; code?: number; out?: string };
  return { got, word: checkOutcome(cmd, got).word, out: (got.out ?? "").trim().split("\n").map((l) => l.trim()).filter(Boolean) };
}

/** Кольцо ожиданий, которое замкнула бы ссылка тикета self: путь по ссылкам открытых тикетов от него и обратно; кольца нет — null. Ссылка
 *  на себя — тоже кольцо. gone — тикет, который этим же действием закрывается (дубль при слиянии): через него путь не идёт. holds — тикет этим
 *  действием начинает держать: вопрос человеку взяли или унесли с его доски. */
async function ring({ d, project, def }: Pick<Shop, "d" | "project" | "def">, self: number, links: string[], { gone, holds }: { gone?: number; holds?: boolean } = {}): Promise<string[] | null> {
  if (!links.length) return null;
  const me = idOf(project, self);
  // вопрос человеку никого не держит: через него путь не идёт
  const open = await holding(d, project, def);
  if (gone !== undefined) open.delete(idOf(project, gone));
  if (!open.has(me) && !holds) return null;
  return loop(open, me, links);
}
/** Ссылка, замыкающая кольцо, — отказ: тикеты ждали бы друг друга вечно. Он называет путь и оба выхода. */
async function ringless(sh: Pick<Shop, "d" | "project" | "def">, self: number, links: string[], gone?: number): Promise<void> {
  const path = await ring(sh, self, links, { gone });
  if (path) throw new Refusal("bad_input", `ссылка ${path[1]} замыкает кольцо ожиданий: ${path.join(" → ")} — тикеты ждали бы друг друга вечно. Справку о тикете пиши в часть для машин (machine), а не в ссылки; нужно именно это ожидание — сними встречную ссылку: do "add", ticket "${path[path.length - 2]}", unlink ["${path[0]}"]`);
}

/** Исход запроса на слияние из ссылки тикета: он ложится фактом, и тикет запроса больше не ждёт. */
type Fact = { link: string; word: "merged" | "closed" };
/** Запись исхода открытым тикетам, которых называет условие which. */
const factOf = (f: Fact, now: number, [which, ...params]: Op): Op =>
  [`INSERT INTO facts (n, link, word, at) SELECT n, ?, ?, ? FROM tickets WHERE ${which} ON CONFLICT (n, link) DO UPDATE SET word = excluded.word, at = excluded.at`, f.link, f.word, now, ...params];

/** Ссылки при записи: тикет проекта и запрос на слияние должны существовать; кольца ожиданий ссылка не замыкает. Запрос читается у GitHub в
 *  момент записи; у слитого и закрытого исход — ответом: события о нём уже не будет, и тикет ждал бы вечно. GitHub не ответил о репозитории —
 *  ссылка принята: это видно в отказе «сделано». */
async function vetted(ctx: Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "trace">, sh: Pick<Shop, "d" | "project" | "def">, self: number | null, links: string[], gone?: number): Promise<Fact[]> {
  const bad = (why: string) => new Refusal("bad_input", why), facts: Fact[] = [], { d, project } = sh;
  for (const l of links) {
    if (l.startsWith("wait:")) throw bad(`ссылка ${l}: такое событие никто не пришлёт. Срок — in и or; чужая работа — её тикет в links; условие снаружи — check:имя с расписанием; слово человека — вопрос на его доску`);
    const n = ownOf(project, l), link = prOf(l), pr = link?.split("#");
    if (n !== undefined && !(await d.first("SELECT n FROM tickets WHERE n = ?", n))) throw bad(`тикета ${l} нет`);
    const word = pr && (await prOutcome(ctx, pr[0]!, Number(pr[1])).catch((e: unknown) => { if (!(e instanceof Refusal)) throw e; if (e.word === "no_pr") throw bad(`ссылка ${l}: ${e.why}`); return null; }));
    if (word) facts.push({ link: link!, word });
  }
  if (self !== null) await ringless(sh, self, links, gone);
  return facts;
}

/** Факт, с которым сессия закрывает тикет «сделано», — только держателю: слитый запрос на слияние из ссылок либо закрытые тикеты из
 *  ссылок, хотя бы один — «сделано»; исход читается у самих тикетов, копии его нет. Пока тикет чего-то ждёт (waiting — запроса без исхода,
 *  открытого тикета), факта нет — и при слитом запросе. Слово сессии фактом не бывает: не держателю — отказ при любой роли. Тикет числа
 *  закрывает книга, слитый запрос его не закрывает. Запрос из ссылок без исхода спрашивается у GitHub в момент вопроса: событие о слиянии
 *  приходит только тикетам, у которых ссылка уже была, — слитый до ссылки ложится фактом здесь.
 *  Тикет со ссылками на проверки проекта (check:имя) закрывает только «да» каждой: команда определения идёт на своей машине в момент
 *  вопроса, когда тикет больше ничего не ждёт; код 0 — факт, иначе отказ с её выводом. Слитый запрос и закрытые тикеты из ссылок такой
 *  тикет без «да» проверки не закрывают: проверка — названное условие. Повторов команды нет.
 *  Факта нет — отказ называет, чего не хватило, и все пути. */
async function proof(ctx: Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "trace">, d: Db, project: string, def: WorkshopDef, t: Stored, mine: boolean, holder: string): Promise<{ fact: string; way: string }> {
  const no = (why: string) => new Refusal("no_fact", `${why}. «Сделано» принимается только с фактом: слитый запрос на слияние из links (строку «слит» напишет система) — когда тикет больше ничего не ждёт и не несёт числа; закрытые тикеты из links — все закрыты и хотя бы один «сделано»; число книги в цели (links: number:имя — закроет книга метрик); проверка проекта ответила «да» (links: check:имя из определения); человек. Свяжи тикет с запросом, тикетом, числом книги или проверкой (links)`);
  const links = JSON.parse(t.links) as string[];
  const number = numberOf(def, links);
  const book = () => no(`тикет числа ${number} закрывает книга метрик, когда число в цели`);
  if (!mine) throw number ? book() : no(`тикет ${idOf(project, t.n)} ты не держишь: «сделано» от сессии — только его держателю`);
  if (number) throw book();
  const waits: string[] = [];
  // ответа проверки «сделано» не ждёт: держатель спрашивает её сам, этим же действием
  for (const l of (await waiting(d, project, def, [t])).get(t.n)!.waits.filter((l) => linkOf(l).kind !== "check")) {
    const pr = prOf(l), at = pr?.split("#");
    // GitHub не ответил о запросе (приложение не допущено к репозиторию, запроса нет) — тикет ждёт его дальше, причина — в отказе
    const is = at ? await prOutcome(ctx, at[0]!, Number(at[1])).catch((e: unknown) => { if (e instanceof Refusal) return { why: e.why ?? e.word }; throw e; }) : null;
    if (typeof is === "string") await d.batch([factOf({ link: pr!, word: is }, Date.now(), ["n = ?", t.n])]);
    else waits.push(is ? `${l} (${is.why})` : l);
  }
  if (waits.length) throw no(`тикет ждёт ${waits.join(", ")}: запрос на слияние без исхода и открытый тикет «сделано» держат`);
  // каждая проверка из ссылок — названное условие: идут по порядку ссылок, первое «нет» — отказ
  const passed: string[] = [];
  for (const check of new Set(checksOf(links))) {
    const c = def.checks[check];
    if (!c) throw no(`проверки ${check} в определении мастерской нет${Object.keys(def.checks).length ? `: есть ${Object.keys(def.checks).join(", ")}` : ""}`);
    const r = await ran(ctx, ctx.fleet, ctx.trace, project, c, t.n, holder);
    if ("why" in r) throw no(`проверка «${c.title}» не запущена: ${r.why}`);
    const { got, word, out } = r;
    if (word !== "pass")
      throw no(`проверка «${c.title}» ответила ${word === "early" ? "«рано»" : `«нет» — ${got.state === "timeout" ? `не уложилась в ${c.for}` : got.state === "failed" || got.state === "done" ? `код ${got.code}` : got.state}`}${out.length ? `: ${out.slice(0, CHECK_LINES).map((l) => cut(l)).join(" · ")}` : ""}`);
    passed.push(`проверка «${c.title}» прошла${out.length ? `: ${cut(out[0]!)}` : ""}`);
  }
  if (passed.length) return { fact: passed.join("; "), way: "check" };
  const pr = await d.first<{ link: string }>("SELECT link FROM facts WHERE n = ? AND word = 'merged' ORDER BY at DESC", t.n);
  if (pr) return { fact: `запрос ${pr.link} слит`, way: "pr" };
  const ns = [...new Set(links.flatMap((l) => ownOf(project, l) ?? []))].filter((n) => n !== t.n);
  // открытым среди них бывает только вопрос человеку: он не держит и куском не считается
  const refs = ns.length ? await d.all<Pick<Stored, "n" | "outcome">>("SELECT n, outcome FROM tickets WHERE n IN (SELECT value FROM json_each(?)) AND state = 'closed' ORDER BY n", JSON.stringify(ns)) : [];
  if (refs.some((r) => r.outcome === "done")) return { fact: `тикеты из ссылок закрыты: ${refs.map((r) => `${idOf(project, r.n)} — ${OUTCOME[r.outcome!]}`).join(", ")}`, way: "tickets" };
  throw no(refs.length ? `среди тикетов из ссылок (${refs.map((r) => idOf(project, r.n)).join(", ")}) нет закрытого «сделано»` : "факта у тикета нет");
}
/** Сколько первых строк вывода проверки, ответившей «нет», идёт в отказ. */
const CHECK_LINES = 5;

/** Слово соседа перед применением определения: файл проверен, запись ещё не сделана. from — репозиторий, папка определения в нём
 *  (в корне — пустая) и коммит. Сосед заводит своё по новому определению; его отказ — определение не принято, действует прежнее. */
export type Applying = (ctx: Ctx, project: string, def: WorkshopDef, from: { repo: string; folder: string; commit: string }) => Promise<void>;
/** Текст файла, который называет определение, — от его папки; at — место в определении: файла нет — определение не принято. */
export async function named(ctx: Ctx, from: { repo: string; folder: string }, at: string, name: string): Promise<string> {
  const path = [from.folder, name].filter(Boolean).join("/");
  try {
    return (await file(ctx, from.repo, path)).text;
  } catch (e) {
    throw e instanceof Refusal && e.word === "no_file" ? new Refusal("bad_workshop", `${at}: в ${from.repo} нет файла ${path}`) : e;
  }
}
const APPLYING: Applying[] = [];
export const onApply = (run: Applying): void => void APPLYING.push(run);


on(TICK, async (env, fleet, input, w) => {
  const { project, role } = input as { project: string; role: string };
  const def = (await running(env, w, fleet, project, "такт роли не прошёл", { role }))?.def;
  if (!def) return;
  if (!def.roles[role]) return w.log.warn("роли такта нет в определении мастерской", { module: NAME, fleet, project, role });
  const p = placeOf(env, w, fleet, project);
  await tick(shopOf(p, def, await crew(p)), role);
});

/** Строка хронологии о сроке. */
const termLine = (t: WsTerm) => `срок ${utcWord(t.at)}: ${t.or}`;
/** Проход мастерской идёт раз в десять минут — с применения определения либо с первого нового тикета. */
const watched = (p: Place) => ensure(p.env, p.fleet, { id: standTimer(p.project), kind: STAND, every: STAND_MS, input: { project: p.project } });
/** Срок тикета n зовёт проход в свой час; час сорвался — срок увидит ближайший. */
const onTime = (p: Place, n: number, at: number) => set(p.env, p.fleet, { id: standTimer(p.project, n), kind: STAND, at, input: { project: p.project } });
// проход мастерской: сроки, чей час пришёл, потом — о стоящих. Мастерская на паузе — тишина: накопленное скажет первый проход после неё
on(STAND, async (env, fleet, input, w) => {
  const { project } = input as { project: string }, def = (await running(env, w, fleet, project, "проход мастерской не прошёл"))?.def;
  if (!def) return;
  const p = placeOf(env, w, fleet, project), due = await p.d.all<Stored & { due: string; till: number }>("SELECT t.*, x.text AS due, x.at AS till FROM terms x JOIN tickets t ON t.n = x.n WHERE x.at <= ? ORDER BY x.at", w.now);
  if (!due.length && !(await p.d.first("SELECT n FROM tickets WHERE state <> 'closed' LIMIT 1"))) return;
  // держатель ушёл — тикет свободен, срок снят вместе с ним: прочитанный до этого он не пройдёт
  const sessions = await crew(p), sh = shopOf(p, def, sessions);
  for (const t of due) {
    // час вопроса вышел: человек не возразил — так и сделано
    if (asking(def, t, true)) {
      await change(sh, t, { ...closing("dropped", `возражений нет до ${utcWord(t.till)} — так и сделано: ${t.due}`), by: WORKSHOP, source: "term" });
      continue;
    }
    // строка в тикет и побудка держателю; у свободного — роли-хозяину доски
    const text = `срок пришёл: ${t.due}`, owner = def.boards[t.board]?.owner;
    if (!(await change(sh, t, { kind: "term", by: WORKSHOP, source: "term", lines: [{ text, sys: LINE.service }], term: null }))) continue;
    if (t.state === "free" && owner && owner !== HUMAN) await rouse(sh, owner, "term", `— у свободного ${idOf(project, t.n)} «${t.title}» ${text}`);
  }
  const errands = await errandsOf(p.d), { open, waits, stand } = await standings(p, def, sessions, errands, w.now);
  await nudge(sh, open.flatMap((t) => { const { stands, limit, behind, steps } = stand.get(t.n)!; return stands === undefined ? [] : [{ t, stands, limit: limit!, waits: waits.get(t.n)!.waits, chain: behind, steps: steps!, asker: errands.get(t.n)?.asker }]; }), w.now);
});

// проход проверки с расписанием: без модели. Каждый открытый тикет со ссылкой на проверку спрашивается её командой. «Рано» — запись ответа,
// ни строки, ни побудки: ждать игру — дело системы. «Да» — тикет закрыт «сделано» с фактом проверки, если больше ничего не ждёт. «Нет» сразу
// после «рано» — круг: строка службы в тикет и одна побудка держателю; сбой запуска между ними ответом не считается; «нет» за «нет» — молча:
// момент правки знает скрипт, после неё он отвечает «рано». Чисел, порогов и отыгрыша система не хранит — их держит скрипт проекта по номеру тикета
on(CHECK, async (env, fleet, input, w) => {
  const { project, check } = input as { project: string; check: string };
  const def = (await running(env, w, fleet, project, "проход проверки не прошёл", { check }))?.def, c = def?.checks[check];
  if (!def) return;
  if (!c?.every) return w.log.warn("проверки с расписанием нет в определении мастерской", { module: NAME, fleet, project, check });
  const p = placeOf(env, w, fleet, project), { d, trace } = p, link = checkLink(check);
  const open = await d.all<Stored>("SELECT * FROM tickets WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) ORDER BY n", link);
  if (!open.length) return;
  const sessions = await crew(p), sh = shopOf(p, def, sessions);
  for (const t of open) {
    const id = idOf(project, t.n), r = await ran(w, fleet, trace, project, c, t.n, t.holder ? holderName(t.holder, sessions) : "");
    const was = await d.first<{ word: string; rounds: number }>("SELECT word, rounds FROM answers WHERE n = ? AND name = ?", t.n, check);
    // незапущенная проверка не ответила: «рано» до неё остаётся последним ответом
    const early = was?.word === "early" || was?.word === "lost";
    const word = "why" in r ? (early ? "lost" : "failed") : r.word === "pass" ? "yes" : r.word === "early" ? "early" : "no";
    const text = cut("why" in r ? r.why : r.out[0] ?? (r.got.state === "timeout" ? `не уложилась в ${c.for}` : ""));
    const round = word === "no" && early, rounds = (was?.rounds ?? 0) + (round ? 1 : 0), { now } = w;
    const answer: Op = ["INSERT INTO answers (n, name, word, text, at, rounds) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (n, name) DO UPDATE SET at = CASE WHEN word = ?3 AND text = ?4 THEN at ELSE ?5 END, word = ?3, text = ?4, rounds = ?6", t.n, check, word, text, now, rounds];
    if ("why" in r) w.log.warn("проверка тикета не запущена", { module: NAME, fleet, project, check, ticket: id, why: r.why });
    if (word === "yes") {
      // «да» закрывает, когда тикет больше ничего не ждёт; другая проверка из ссылок — названное условие: без её «да» тикет открыт
      const links = JSON.parse(t.links) as string[], others = checksOf(links).filter((x) => x !== check);
      const yes = new Set((await d.all<{ name: string }>("SELECT name FROM answers WHERE n = ? AND word = 'yes'", t.n)).map((a) => a.name));
      const holds = numberOf(def, links) !== undefined || (await waiting(d, project, def, [t])).get(t.n)!.waits.some((l) => !l.startsWith(link)) || others.some((o) => !yes.has(o));
      if (holds) { await d.batch([answer]); continue; }
      const fact = `проверка «${c.title}» прошла${text ? `: ${text}` : ""}`;
      // тикет сменился, пока шла команда: следующий проход спросит снова
      await change(sh, t, { ...closing("done", fact, fact, "check"), by: WORKSHOP, source: "check", data: { way: "check", check }, also: ([passed, ...mark]) => [[`DELETE FROM answers WHERE n = ? AND ${passed}`, t.n, ...mark]] });
      continue;
    }
    if (!round) { await d.batch([answer]); continue; }
    const line = `круг ${rounds} не держит${text ? `: ${text}` : ""}`;
    // как закрытие: строка, счёт круга и побудка — только если тикет не менялся, пока шла команда (отдан, взят другим, ссылка снята);
    // сменился — ничего не пишется, прежний ответ «рано» на месте: следующий проход спросит снова
    // круг — событие истории: по нему считается, сколько правок мера назвала «не держит»
    await change(sh, t, {
      kind: "round", by: WORKSHOP, source: "check", lines: [{ text: line, sys: LINE.service }], data: { check, round: rounds, text },
      also: ([passed, ...mark]) => [[`INSERT INTO answers (n, name, word, text, at, rounds) SELECT ?, ?, ?, ?, ?, ? WHERE ${passed} ON CONFLICT (n, name) DO UPDATE SET word = excluded.word, text = excluded.text, at = excluded.at, rounds = excluded.rounds`, t.n, check, word, text, now, rounds, ...mark]],
    });
  }
});

// отложенный стук дождался срока; роли уже нет или машина отказала — строка журнала
on(KNOCK, async (env, fleet, input, w) => {
  const k = input as Knock, def = (await quietly(env, w, fleet, k.project, "отложенный стук не дошёл", { role: k.role }))?.def;
  if (!def) return;
  const sh = shopOf(placeOf(env, w, fleet, k.project), def);
  await knocked(sh, k).catch((e: unknown) => w.log.warn("отложенный стук не дошёл", { module: NAME, fleet, project: k.project, role: k.role, ...errFields(e) }));
});

/** Событие о ссылке — запросе на слияние или тикете: строка службы в каждый открытый тикет проекта с такой ссылкой; word — исход запроса,
 *  он ложится фактом. «Слит» договаривает строку по тому же правилу, что факт «сделано» (proof): тикет больше ничего не ждёт — зовёт
 *  закрыть; ждёт другую ссылку или несёт число — называет, что его держит. Держателя тикета будит эта строка: она придёт ему сводкой.
 *  Строку о закрытом тикете пишет тот, кто его закрыл (by): держателю, который закрыл сам, она не новость и его не будит.
 *  Ответ — номера тикетов. */
async function linked(sh: Shop, o: { links: string[]; text: string; word?: "merged" | "closed"; /** чем будят держателя; не назван — держателя не будят: строка придёт ему со следующей сводкой */ source?: string; pr?: boolean; /** чьё действие дало событие: строка — от него */ by?: string; /** кто положил закрытый вопрос человеку: исход говорят и ему */ asker?: string }): Promise<string[]> {
  const { d, project, def } = sh, now = Date.now(), by = o.by ?? WORKSHOP;
  const refs = new Set(o.links.map((l) => prOf(l) ?? l));
  const hit = (await d.all<Pick<Stored, "n" | "board" | "state" | "holder" | "links" | "urgent">>("SELECT n, board, state, holder, links, urgent FROM tickets WHERE state <> 'closed' AND links <> '[]'"))
    .flatMap((t) => { const got = (JSON.parse(t.links) as string[]).map((l) => prOf(l) ?? l).filter((l) => refs.has(l)); return got.slice(0, 1).map((link) => ({ ...t, link })); });
  const row = o.asker && o.asker !== by ? (await sh.sessions()).find((s) => s.callsign === o.asker) : undefined;
  // спросившая держит ссылающийся тикет — исход придёт ей его строкой
  if (row && !hit.some((t) => t.holder === row.serial)) await toHolder(sh, row.serial, o.source ?? "ticket", { text: `— твой ${o.text}` });
  if (!hit.length) return [];
  // чего тикет ждёт помимо этой ссылки: её исход ложится ниже тем же пакетом
  const waits = o.word === "merged" ? await waiting(d, project, def, hit) : null;
  const textOf = (t: (typeof hit)[number]) => {
    if (!waits) return o.text;
    const links = JSON.parse(t.links) as string[], number = numberOf(def, links), rest = waits.get(t.n)!.waits.filter((l) => (prOf(l) ?? l) !== t.link);
    return `${o.text} — ${number ? `тикет числа ${number} закроет книга метрик, когда число в цели` : rest.length ? `тикет ещё ждёт ${rest.join(", ")}` : "тикет можно закрыть: сделано"}`;
  };
  await d.batch(hit.flatMap((t): Op[] => [
    ["INSERT INTO lines (n, at, by, text, sys) VALUES (?, ?, ?, ?, 1)", t.n, now, by, textOf(t)],
    ["UPDATE tickets SET moved = ?, rev = ? WHERE n = ?", now, newId("w"), t.n],
    ...(o.word ? [factOf({ link: t.link, word: o.word }, now, ["n = ?", t.n])] : []),
  ]));
  for (const t of hit)
    await history(sh, { msg: "ticket", kind: "fact", who: by, text: textOf(t), data: { ticket: idOf(project, t.n), board: t.board, state: t.state, by, link: t.link, ...(t.holder ? { holder: t.holder } : {}), ...(o.word ? { word: o.word } : {}), ...hot(t) } });
  // строка в тикете остаётся при любом ответе
  for (const holder of new Set(hit.map((t) => t.holder))) if (o.source) await toHolder(sh, holder, o.source, { pr: o.pr });
  await said(sh);
  return hit.map((t) => idOf(project, t.n));
}

const PR_WORD = { merged: "слит", closed: "закрыт без слияния", changes: "ревью просит правок" };
/** Событие запроса на слияние от приложения GitHub флота: строка-факт в открытые тикеты мастерских флота со ссылкой на этот запрос и
 *  побудка их держателей. «Слит» и «закрыт» — исход: тикет запроса больше не ждёт. */
export async function prEvent(env: Env, w: Outside, fleet: string, e: PrEvent, trace: string): Promise<void> {
  for (const p of await projects(w, fleet)) {
    // определение прежней формы у одного проекта событие остальным не срывает
    const def = (await quietly(env, w, fleet, p.id, "событие запроса на слияние не дошло до мастерской"))?.def;
    if (!def) continue;
    const text = `запрос ${e.pr} ${PR_WORD[e.outcome]}${e.by ? ` (${e.by})` : ""}${e.text ? `: ${cut(e.text)}` : ""}`;
    await linked(shopOf(placeOf(env, w, fleet, p.id, trace), def), { links: [e.pr], text, ...(e.outcome === "changes" ? {} : { word: e.outcome }), source: "pr", pr: true });
  }
}

/** Роль с адресом name; нет — отказ. */
function hookRole(def: WorkshopDef, project: string, name: string): string {
  const role = Object.entries(def.roles).find(([, r]) => r.wake?.hook === name)?.[0];
  if (!role) throw new Refusal("no_rule", `роли с адресом ${name} (wake.hook) у мастерской проекта ${project} нет`);
  return role;
}
/** Адрес с секретом у роли: пришедший — участник проекта, и роль с таким адресом есть. Спрашивают «Входы» перед выдачей адреса. */
export async function hookable(ctx: Ctx, named: string | undefined, name: string): Promise<string> {
  const project = await shop(ctx, named);
  hookRole((await applied(ctx.env, ctx.fleet, project)).def, project, name);
  return project;
}
/** Событие на адрес роли. Со ссылками (запрос на слияние, тикет) и без ключа — строка в открытые тикеты с такой ссылкой и побудка их
 *  держателей: так приходит исход проверок запроса из CI. Иначе событие будит роль; с ключом оно ещё и тикет по ключу на первой доске роли:
 *  повтор — строка со счётчиком в нём. Ответ — номер тикета, если событие легло в тикет. */
export async function hooked(env: Env, w: Outside, fleet: string, e: { project: string; name: string; key?: string; text: string; links?: string[]; by: string; trace: string }): Promise<{ id?: string }> {
  const def = await defOf(env, fleet, e.project);
  if (!def) throw new Refusal("no_rule", `у проекта ${e.project} мастерская не применена`);
  const role = hookRole(def, e.project, e.name), sh = shopOf(placeOf(env, w, fleet, e.project, e.trace), def);
  const first = cut(e.text.split("\n")[0]!.trim() || `событие ${e.name}`, WS_TITLE_MAX - 1);
  if (!e.key && e.links?.length) {
    const ids = await linked(sh, { links: e.links, text: first, source: "hook" });
    if (ids.length) return { id: ids[0] };
  }
  const board = def.roles[role]!.boards[0];
  if (!e.key || !board) {
    await rouse(sh, role, "hook", `— событие ${e.name}: ${cut(e.text)}`);
    return {};
  }
  return { id: (await landed(sh, { board, role, key: e.key, text: e.text, links: e.links, by: e.by, source: "hook" })).id };
}

/** Событие работы автора — положена запись памяти, выложен сайт — будит каждую роль, чей будильник work ему подходит: одна побудка
 *  свободному работнику, источник — вид события. Тикета нет и на доски ничего не ложится: проверяющий пишет строку в тикет автора или
 *  сообщение ему. Роль автора своей работой не будят. Мастерская не применена — событий нет. Событие идёт после записи работы: сбой
 *  (определение не прочлось, платформа не назвала сессии) запись не отменяет и ответом автору не становится — строка журнала; повторов нет. */
export async function worked(env: Env, w: Outside, fleet: string, e: { project: string; when: "doc" | "site"; author: string; text: string; kind?: string; asks?: boolean; trace: string }): Promise<void> {
  try {
    const def = await defOf(env, fleet, e.project);
    if (!def) return;
    const roles = Object.entries(def.roles).filter(([name, r]) => r.wake?.work?.some((f) => workFits(f, e)) && roleOf(def.roles, e.author) !== name);
    const sh = shopOf(placeOf(env, w, fleet, e.project, e.trace), def);
    for (const [role] of roles) await rouse(sh, role, e.when, `— ${e.text} Автор: ${e.author}.`);
  } catch (x) {
    w.log.warn("событие работы автора не дошло", { module: NAME, fleet, project: e.project, when: e.when, text: e.text, by: e.author, ...errFields(x) });
  }
}

/** Часть тикета для людей, которую событию даёт сама служба: заголовок, суть и условие готовности — без путей и имён секций. */
export type People = { title: string; gist: string; ready: string };

/** Событие легло на доску тикетом по ключу: заголовок — из части для людей, а без неё первая строка текста; весь текст — часть для машин; пока тикет ключа открыт,
 *  повтор — строка со счётчиком в нём. Роль role будит новое на доске; тикет ключа уже держит сессия проекта — событие идёт ей строкой её
 *  тикета. Роль доску не смотрит (хозяин без неё в boards) — новое на ней сводка сама не назовёт: его называет строка события. */
async function landed(sh: Shop, o: { board: string; role?: string; key: string; text: string; people?: People; links?: string[]; by: string; source: string }): Promise<{ id: string; again: boolean }> {
  const { project, def, d } = sh;
  const first = cut(o.people?.title ?? (o.text.split("\n")[0]!.trim() || `событие ${o.key}`), WS_TITLE_MAX - 1);
  const p = await keyed(sh, o.key, { board: o.board, title: first, gist: o.people?.gist, ready: o.people?.ready, machine: o.text, links: o.links, by: o.by }, Date.now()), { t, again } = p;
  const id = idOf(project, t.n);
  await spread(sh, p, o.by, first);
  if (!(await toHolder(sh, t.holder, o.source)) && o.role) {
    const told = def.roles[o.role]!.boards.includes(t.board) ? undefined : `— ${again ? `повтор ${t.count} на доске` : "новый на доске"} «${def.boards[t.board]?.title ?? t.board}»: ${id} «${first}» — от ${o.by}`;
    // повтор события о свободном тикете роль не будит: о тикете ей уже сказано, счётчик придёт одной строкой с ближайшей побудкой.
    // Сказано ли — знает отметка работников роли (seen): первая побудка не дошла — отметка осталась прежней, и повтор будит. У роли,
    // которая доску не смотрит, тикеты доски в отметку не идут: её повтор не будит, как прежде
    const heard = again && (told !== undefined || (await d.first(
      "SELECT 1 FROM seen WHERE ticket >= ? AND who IN (SELECT value FROM json_each(?))", t.n, JSON.stringify(roleSessions(o.role, def.roles[o.role]!)))) !== null);
    if (!heard) await rouse(sh, o.role, o.source, told);
  }
  return { id, again };
}

/** Событие службы — соседу по службам: тикет по ключу на доске событий (events определения); to — роль, которой
 *  событие названо: тогда доска — первая её доска. Хозяина-роль доски событий будит новое на ней; у доски человека побудки нет.
 *  Ответ — номер тикета; note — событие легло в открытый тикет ключа. Доски нет — определение не применено, прежней формы или events
 *  в нём не названа — отказ no_rule: сосед читает его как «события некому принять»; у применённой мастерской о таком событии говорит и строка журнала. */
export async function serviceEvent(env: Env, w: Outside, fleet: string, e: { project: string; to?: string; key: string; text: string; people?: People; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  const lost = (why?: string) => {
    w.log.warn("событие службы не легло на доску мастерской", { module: NAME, fleet, project: e.project, key: e.key, by: e.by, word: "no_rule", why });
    return new Refusal("no_rule", why);
  };
  const def = await defOf(env, fleet, e.project).catch((x: unknown) => {
    throw x instanceof Refusal ? lost(x.why) : x;
  });
  if (!def) throw new Refusal("no_rule", `у проекта ${e.project} определение мастерской не применено: workshop_apply {project}`);
  const named = e.to !== undefined && def.roles[e.to]?.boards[0] ? e.to : undefined;
  const board = named ? def.roles[named]!.boards[0]! : def.events;
  if (!board) throw lost(`доска событий служб в определении мастерской проекта ${e.project} не названа: events — имя доски в ${WORKSHOP_FILE}`);
  const owner = def.boards[board]!.owner;
  const { id, again } = await landed(shopOf(placeOf(env, w, fleet, e.project, e.trace), def), { board, ...(named ?? (owner !== HUMAN && def.roles[owner]) ? { role: named ?? owner } : {}), key: e.key, text: e.text, people: e.people, by: e.by, source: "event" });
  return { id, note: again };
}

/** Просьба службы исполнителю to: сессии — одно сообщение от службы, заголовок первой строкой, ответ — номер сообщения; роли — тикет по
 *  ключу subject на её первой доске. Сессия сообщение не приняла (её нет, остановлена) или исполнитель не назван — тикет по ключу subject
 *  на доске событий; нет и её — отказ no_author. */
export async function raise(env: Env, w: Outside, fleet: string, i: { project: string; to?: string; title: string; text: string; subject: string; by: string; trace: string }): Promise<{ id: string; note: boolean }> {
  const text = `${i.title}\n${i.text}`;
  let lost = "исполнитель не назван";
  if (kindOf(i.to) === "session") {
    const r = await ask(w, fleet, i.trace, i.by, { type: "message", to: i.to!, text });
    if (r.ok) return { id: (r.result as { uuid?: string } | undefined)?.uuid ?? i.trace, note: false };
    lost = `сессия ${i.to} сообщение не приняла (${r.why})`;
  }
  try {
    return await serviceEvent(env, w, fleet, { project: i.project, to: i.to, key: i.subject, text, by: i.by, trace: i.trace });
  } catch (x) {
    if (!(x instanceof Refusal) || x.word !== "no_rule") throw x;
    throw new Refusal("no_author", `«${i.title}»: ${lost}, и на доску событий не легло — ${x.why}`);
  }
}

/** Словарь документов проекта из применённого определения; не применено — словарь пуст. Копии нет: читается в момент вопроса. */
export async function dictionary(env: Env, fleet: string, project: string): Promise<Dictionary> {
  const def = await defOf(env, fleet, project), own = await db(env, fleet, project).first<{ text: string }>("SELECT text FROM persist");
  return { kinds: def?.kinds ?? [], places: def?.places ?? [], tags: def?.tags ?? [], asks: def?.asks ?? [], writers: def?.writers ?? MEMORY_WRITERS, ...(own ? { persist: own.text } : {}) };
}

export const workshop: Module = {
  name: NAME,
  // проект убран: определение, доски и тикеты — объект записей проекта целиком; правила часов — такты ролей, проверки и отложенные стуки
  async gone(env, _w, fleet, project) {
    await drop(env, fleet, { prefix: `${NAME}/${project}/` });
    await db(env, fleet, project).wipe();
  },
  handlers: [
    handle(workshopApply, async (i, ctx) => {
      // папка проекта в git — свойство проекта: её называет запись проекта у объекта флота, читается в момент применения
      const { id: project, repo: place, members } = await projectFor(ctx, i.project);
      if (!place) throw new Refusal("no_repo", `у проекта ${project} папка в git не названа: project_set {project, repo: "владелец/имя/папка"} — затем workshop_apply {project}`);
      // где лежит файл: репозиторий ролей — в корне; папка проекта в нём — в этой папке
      const piece = splitPiece(place);
      const from = piece ? { repo: piece.repo, path: `${piece.folder}/${WORKSHOP_FILE}` } : { repo: place, path: WORKSHOP_FILE };
      const repos = await fleetRepos(ctx.env, ctx.fleet);
      if (!repos.includes(from.repo)) throw new Refusal("bad_workshop", `репозитория ${from.repo} нет в списке репозиториев флота (Флот → Профили)`);
      const got = await file(ctx, from.repo, from.path);
      const p = placeIn(ctx, project), { d } = p;
      const open = Object.fromEntries((await d.all<{ board: string; c: number }>("SELECT board, count(*) AS c FROM tickets WHERE state <> 'closed' GROUP BY board")).map((r) => [r.board, r.c]));
      const machines = new Map((await within(ctx.platform.machines(ctx.fleet), CALL_MS, "платформа не назвала машины")).map((m) => [m.name, canReach(ctx.who, m.name)]));
      const def = check(got.text, project, open, { repos, machines, members });
      // модель роли словами семейства — в точное имя по каталогу её провайдера: каталог спрашивается раз. Слова негодны — определение
      // не принято; каталог не ответил — определение принято, работника откроет его первая побудка
      const sh = shopOf(p, def);
      const exacts = new Map(await Promise.all(Object.entries(def.roles).map(async ([name, r]) => [name, await exact(sh, r)] as const)));
      const bad = [...exacts].flatMap(([name, x]) => ("bad" in x ? [`roles.${name}.model: ${x.why}`] : []));
      if (bad.length) throw new Refusal("bad_workshop", bad.join("; "));
      const home = { repo: from.repo, folder: piece?.folder ?? "", commit: got.commit };
      const persist = def.persist === undefined ? undefined : await named(ctx, home, "persist", def.persist);
      for (const run of APPLYING) await run(ctx, project, def, home);
      // прежнее определение прежней формы считается отсутствующим: останавливать по нему некого
      const was = await saved(ctx.env, ctx.fleet, project).catch((e: unknown) => {
        if (!(e instanceof Refusal) || e.word !== "old_workshop") throw e;
        ctx.log.warn("прежнее определение мастерской — прежней формы: применяется как первое", { module: NAME, fleet: ctx.fleet, project, why: e.why });
        return null;
      });
      const now = Date.now();
      await d.run(
        "INSERT INTO def (one, repo, sha, at, by, json) VALUES (1, ?1, ?2, ?3, ?4, ?5) ON CONFLICT (one) DO UPDATE SET repo = ?1, sha = ?2, at = ?3, by = ?4, json = ?5",
        place, got.commit, now, ctx.who.addr, JSON.stringify(def),
      );
      await d.batch([boxesFor(Object.keys(def.roles)), persist === undefined ? ["DELETE FROM persist"] : ["INSERT INTO persist (one, text) VALUES (1, ?1) ON CONFLICT (one) DO UPDATE SET text = ?1", persist]]);
      // правила часов по определению: такт на роль с расписанием, проход на проверку с расписанием
      const terms = <T extends { every?: string }>(of: [string, T | undefined][], input: (name: string) => object) => new Map(of.flatMap(([name, x]) => (x?.every ? [[name, { every: termMs(x.every), input: { project, ...input(name) } }] as const] : [])));
      await sync(ctx.env, ctx.fleet, TICK, tickTimers(project), terms(Object.entries(def.roles).map(([role, r]) => [role, r.wake]), (role) => ({ role })), now);
      await sync(ctx.env, ctx.fleet, CHECK, checkTimers(project), terms(Object.entries(def.checks), (check) => ({ check })), now);
      await watched(p);
      // работники ролей: кого нет — открываются; сессии ролей, убранных из определения, и лишние по числу — останавливаются, их тикеты
      // снова свободны: остановленного работника без роли никто не разбудит. Не открылась — причина в ответе: работника откроет его первая побудка.
      // Позывной занят сессией другого проекта — её не трогаем и работника не открываем: причина в ответе, остальные роли применяются
      const all = (x: WorkshopDef) => Object.entries(x.roles).flatMap(([role, r]) => roleSessions(role, r).map((callsign) => ({ callsign, role, r })));
      const sessions = await sh.sessions();
      const want = all(def), have = new Map(sessions.filter((s) => ours(project, s)).map((s) => [s.callsign, s.serial]));
      const toMachine = (frame: Record<string, unknown> & { type: string; to: string }) => ask(ctx, ctx.fleet, ctx.trace, WORKSHOP, frame);
      const closed: string[] = [], opened: string[] = [], failed: { worker: string; why: string }[] = [];
      const left = new Map<string, string>();
      for (const { callsign, role } of was ? all(was.def) : []) {
        if (!have.has(callsign) || want.some((x) => x.callsign === callsign)) continue;
        left.set(have.get(callsign)!, def.roles[role] ? "держатель ушёл: работник лишний по числу роли" : "держатель ушёл: роль убрана из определения");
        const r = await toMachine({ type: "session.stop", to: callsign });
        if (r.ok) closed.push(callsign);
        else ctx.log.warn("работник убранной роли не остановлен", { module: NAME, fleet: ctx.fleet, callsign, why: r.why });
      }
      if (left.size)
        await release(shopOf(p, def, sessions), left);
      for (const { callsign, role, r } of want) {
        if (have.has(callsign)) continue;
        const why = taken(project, sessions, callsign);
        if (why) { failed.push({ worker: callsign, why }); continue; }
        const x = exacts.get(role)!;
        if (!("model" in x)) { failed.push({ worker: callsign, why: x.why }); continue; }
        const got = await toMachine({ type: "session.open", to: r.at, mkdir: true, spec: openSpec(sessionName(callsign), project, { ...r, model: x.model }) });
        if (got.ok) opened.push(callsign);
        else failed.push({ worker: callsign, why: got.why });
      }
      ctx.log.info("определение мастерской применено", { module: NAME, project, repo: place, commit: got.commit, by: ctx.who.addr });
      ctx.after(said(p));
      return { commit: got.commit, roles: Object.keys(def.roles).length, boards: Object.keys(def.boards).length, opened, closed, failed };
    }),

    handle(workshopGet, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      const { def, row } = await applied(ctx.env, ctx.fleet, project);
      return { project, repo: row.repo, commit: row.sha, at: row.at, paused: await paused(db(ctx.env, ctx.fleet, project)), def };
    }),

    handle(workDictionary, async (i, ctx) => dictionary(ctx.env, ctx.fleet, await shop(ctx, i.project))),

    handle(workshopPause, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      const { def } = await applied(ctx.env, ctx.fleet, project), p = placeIn(ctx, project);
      const changed = i.on
        ? await p.d.all("INSERT INTO paused (one, at, by) VALUES (1, ?, ?) ON CONFLICT DO NOTHING RETURNING one", Date.now(), ctx.who.addr)
        : await p.d.all("DELETE FROM paused RETURNING one");
      // повтор того же слова ничего не меняет: ни строки истории, ни второй раздачи накопленного
      if (changed.length)
        ctx.after(history(p, { msg: "workshop", kind: i.on ? "paused" : "resumed", who: ctx.who.addr, text: "", data: { by: ctx.who.addr } })
          .then(async () => (i.on ? undefined : resumed(shopOf(p, def, await crew(p))))).finally(() => said(p)));
      return { paused: i.on };
    }),

    handle(boardGet, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const p = placeIn(ctx, project), { d } = p, sessions = await crew(p);
      if (i.ticket !== undefined) {
        const { n } = parse(i.ticket);
        const [found, lines] = await d.batch([["SELECT * FROM tickets WHERE n = ?", n], ["SELECT at, by, text, sys FROM lines WHERE n = ? ORDER BY at, rowid", n]]);
        const s = found![0] as unknown as Stored | undefined;
        if (!s) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
        // чего ждёт открытый тикет — тем же правилом, что доска и панель: и ответ «рано» проверки с расписанием
        const errands = await errandsOf(d), all = s.state === "closed" ? undefined : await standings(p, (await applied(ctx.env, ctx.fleet, project)).def, sessions, errands);
        const open = all?.waits.get(s.n), stand = all?.stand.get(s.n);
        const round = (await roundsOf(d, [s.n])).get(s.n);
        const pieces = await piecesOf(ctx.env, ctx.fleet, d, project, JSON.parse(s.links) as string[]);
        const ticket: WsTicket = {
          ...rowOf(project, s, sessions, errands.get(s.n)), ...(open ? shown(open) : {}), ...(stand ? chained(project, stand) : {}), ...(round ? { round } : {}), ...(pieces ? { pieces } : {}), by: s.by, gist: s.gist, ready: s.ready, ...(s.fact ? { fact: s.fact } : {}), machine: s.machine, links: JSON.parse(s.links) as string[],
          lines: (lines as unknown as (Omit<WsLine, "sys"> & { sys: number })[]).map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys ? { sys: true } : {}) })),
        };
        return { ticket };
      }
      const { def } = await applied(ctx.env, ctx.fleet, project);
      if (i.board !== undefined && !def.boards[i.board]) throw new Refusal("no_board", `доски ${i.board} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
      const closed = await d.all<{ board: string; outcome: WsOutcome; c: number }>("SELECT board, outcome, count(*) AS c FROM tickets WHERE state = 'closed' GROUP BY board, outcome");
      // цепочка идёт через доски: чего ждёт и на чём держится тикет, считается по всем открытым, какую бы доску ни спросили
      const errands = await errandsOf(d), { open, waits, stand } = await standings(p, def, sessions, errands), rows = open.filter((s) => i.board === undefined || s.board === i.board);
      const rounds = await roundsOf(d, rows.map((s) => s.n));
      const boards: WsBoard[] = Object.entries(def.boards).filter(([name]) => i.board === undefined || name === i.board).map(([name, b]) => ({
        name, title: b.title, about: b.about, owner: b.owner,
        tickets: rows.filter((s) => s.board === name).map((s) => ({ ...rowOf(project, s, sessions, errands.get(s.n)), ...shown(waits.get(s.n)!), ...chained(project, stand.get(s.n)!), ...(rounds.get(s.n) ? { round: rounds.get(s.n)! } : {}) })),
        closed: Object.fromEntries(closed.filter((c) => c.board === name).map((c) => [c.outcome, c.c])),
      }));
      return { boards };
    }),

    handle(boardDo, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const { def } = await applied(ctx.env, ctx.fleet, project);
      const p = placeIn(ctx, project), { d } = p, sessions = await crew(p), sh = shopOf(p, def, sessions);
      // asker — запрос шлёт машина от имени открывшей сессии: та бывает и на другой машине
      if (i.asker !== undefined && kindOf(ctx.who.addr) !== "machine") throw new Refusal("bad_input", "asker называет только машина: поручение — от того, кто зовёт board_do");
      const from = i.asker === undefined ? undefined : sessions.find((s) => s.callsign === i.asker);
      if (i.asker !== undefined && !from?.serial) throw new Refusal("not_given", `сессии ${i.asker} в картине нет: поручать не от кого`);
      const me = from?.serial ? { addr: from.callsign, human: false, holder: from.serial } : actor(ctx, sessions);
      const now = Date.now();
      const need = <T>(v: T | undefined, why: string): T => {
        if (v === undefined) throw new Refusal("bad_input", why);
        return v;
      };
      const board = (name: string) => {
        if (!def.boards[name]) throw new Refusal("no_board", `доски ${name} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
        return name;
      };
      const noted = (notes: Note[]) => (notes.length ? { notes } : {});

      // слово человека: кто и что сказал — из записи истории флота по ссылке на сообщение, а не из вызова; строка встаёт от его имени
      const quoted = i.word ? await cited(ctx, sessions, project, i.word, "Строку от имени человека в тикет пишет только его сообщение: перечитай номер в разговоре либо допиши пересказ своей строкой (line)") : null;
      const spoke = quoted ? { by: quoted.who, text: `${quoted.words} (сообщение ${i.word!.id} в разговоре ${i.word!.session})` } : null;

      if ((i.in === undefined) !== (i.or === undefined)) throw new Refusal("bad_input", "срок — час и что будет сделано, когда он придёт: in и or вместе");
      if (i.or && i.or.length > LINE_MAX) throw new Refusal("bad_input", `or — ${i.or.length} знаков при мере ${LINE_MAX}: одной фразой, что будет сделано в этот час`);
      const term = i.in !== undefined ? { at: now + termMs(i.in), or: i.or! } : undefined;
      /** Срок называет тот, на ком тикет после действия: держатель — своему, роль-хозяин доски — свободному; человек — любому. Свободному
       *  на доске человека — тот, кто его туда кладёт. Слова человека не ждут: свободным на его доску сессия кладёт либо вопрос со сроком, либо
       *  то, что он сам просил показать, — с его словом */
      const mayTerm = (t: Pick<Stored, "state" | "holder" | "board" | "by">) => {
        if (t.state === "free" && def.boards[t.board]?.owner === HUMAN && !me.human && ["post", "move", "give"].includes(i.do) && !term && !spoke)
          throw new Refusal("bad_input", "слова человека не ждут: делай по рекомендации, а вопрос положи с in и or — до какого часа он открыт и что ты делаешь без ответа; просил показать сам — word с его сообщением");
        if (!term) return;
        if (t.state === "closed") throw new Refusal("bad_input", "закрытому тикету срок не нужен");
        const owner = def.boards[t.board]?.owner;
        if (me.human || (t.state === "taken" ? t.holder === me.holder : owner === HUMAN ? i.do !== "add" || t.by === me.addr : roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) === owner)) return;
        throw new Refusal("not_yours", `срок тикету называет его держатель, а свободному — роль-хозяин доски (${owner}) и человек`);
      };

      /** Кому отдают: сессия проекта по позывному или живой работник роли. asker — номер поручившей: вернуть ей можно и тогда, когда с ней человек. */
      const taker = async (to: string, asker?: string): Promise<SessionRow & { serial: string }> => {
        const role = kindOf(to) !== "session" && def.roles[to] ? to : undefined;
        const s = role ? await handsIn(sh, role, me.human ? null : me.holder) : sessions.find((x) => x.callsign === to), why = role ? undefined : unfit(s, project, !!asker && s?.serial === asker);
        if (role && !s) throw new Refusal("not_given", `у роли ${role} некому: нужен живой работник, с которым не говорит человек`);
        if (why || !s?.serial) throw new Refusal("not_given", `${to}: ${why ?? "у сессии нет постоянного номера"}`);
        return { ...s, serial: s.serial };
      };
      const actorOn = (on: string): Actor => ({ serial: me.human ? null : me.holder, human: me.human, owner: roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) === def.boards[on]?.owner });
      /** Не дошло до держателя — вызвавшему отказ с причиной; тикет уже там, где был. */
      const missed = (to: string, why: string | undefined) => { if (why) throw new Refusal("not_given", `${to} поручение не получила: ${why}`); };

      if (i.do === "post") {
        if (i.key !== undefined && (spoke || term)) throw new Refusal("bad_input", "слово человека (word) и срок (in, or) — не посту службы по ключу");
        const taking = i.to === undefined ? undefined : await taker(i.to), given = taking && give(actorOn(""), taking.serial);
        if (given && (i.key !== undefined || term)) throw new Refusal("bad_input", "поручению (to) ни ключ (key), ни срок (in, or) не нужны: срок назовёт тот, у кого оно");
        if (given) need(i.ready?.trim() || undefined, "поручению нужно условие готовности: ready — по нему ты его и примешь");
        const mineRole = given && roleIn(def, project, sessions.find((s) => s.callsign === me.addr));
        const to = board(need(i.board ?? (given ? def.roles[mineRole ?? ""]?.boards[0] ?? def.events ?? Object.keys(def.boards)[0] : undefined), "новому тикету нужна доска: board"));
        const title = need(i.title, "новому тикету нужен заголовок: title");
        const notes = noted(notesOf(i));
        const facts = await vetted(ctx, sh, null, i.links ?? []);
        const f: Fresh = { board: to, title, gist: i.gist, ready: i.ready, machine: i.machine, links: i.links, urgent: i.urgent, line: i.line, by: me.addr };
        if (i.key === undefined) mayTerm({ state: given ? "taken" : "free", holder: null, ...f });
        if (i.key !== undefined) {
          const p = await keyed(sh, i.key, f, now, facts), { t } = p;
          ctx.after(spread(sh, p, me.addr, i.line ?? title));
          return { id: idOf(project, t.n), state: t.state, board: t.board, count: t.count, ...notes };
        }
        const open = await d.all<Row>(`SELECT ${ROW} FROM tickets WHERE state <> 'closed'`);
        const [made] = await d.batch([
          [`INSERT INTO tickets (${COLS}, holder) VALUES (?, ?, ?, ?, ?, ?, '${given ? "taken" : "free"}', ?, ?, ?, ?, ?, ?) RETURNING n`, ...fresh(f, now), taking?.serial ?? null],
          ...(i.line ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 0)", now, me.addr, i.line] as Op] : []),
          ...(spoke ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 0)", now, spoke.by, spoke.text] as Op] : []),
          ...(term ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 1)", now, me.addr, termLine(term)], ["INSERT INTO terms (n, at, text) VALUES ((SELECT max(n) FROM tickets), ?, ?)", term.at, term.or]] as Op[] : []),
          ...(taking ? [["INSERT INTO errands (n, asker, passes, told) VALUES ((SELECT max(n) FROM tickets), ?, 1, 0)", me.holder!], [`INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, ${LINE.passed})`, now, me.addr, `поручил ${taking.callsign}`]] as Op[] : []),
          ...facts.map((x): Op => factOf(x, now, ["n = (SELECT max(n) FROM tickets)"])),
        ]);
        const n = (made![0] as { n: number }).n, like = similar(title, i.gist ?? "", open).map((s) => rowOf(project, s, sessions));
        await watched(sh);
        if (term) await onTime(sh, n, term.at);
        if (taking && given && given.kind !== "board") {
          const why = await deliver(sh, { n, title, gist: i.gist ?? "", ready: i.ready ?? "", machine: i.machine ?? "" }, given, { from: me.addr, line: i.line });
          // не дошло — тикета не было: держать его некому, а поручившая зовёт другую
          if (why) await d.batch(["tickets", "lines", "errands", "facts"].map((x): Op => [`DELETE FROM ${x} WHERE n = ?`, n]));
          missed(taking.callsign, why);
        }
        ctx.after(said(sh));
        ctx.after(history(sh, { msg: "ticket", kind: "post", who: me.addr, text: title, data: { ticket: idOf(project, n), board: to, state: given ? "taken" : "free", by: me.addr, ...(taking ? { holder: taking.serial, to: taking.callsign } : {}), ...hot(f) } }));
        ctx.after(asked(sh, { n, ...f, ...(given ? { asker: me.addr } : {}) }, term));
        return { id: idOf(project, n), state: given ? "taken" as const : "free" as const, board: to, ...(like.length ? { similar: like } : {}), ...notes };
      }

      const id = need(i.ticket, "назовите тикет: ticket");
      const load = async (n: number, name: string): Promise<Stored> => {
        const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", n);
        if (!s) throw new Refusal("no_ticket", `тикета ${name} нет`);
        if (s.state === "closed") throw new Refusal("closed", `тикет ${name} закрыт (${OUTCOME[s.outcome!]}): заведите новый — board_do {do: "post"}`);
        return s;
      };
      const was = await load(parse(id).n, id);
      const mine = was.holder !== null && was.holder === me.holder, errand = (await errandsOf(d)).get(was.n), hand = handOf(project, was, errand), acting = actorOn(was.board);
      /** куда поручение уходит этим действием: новому держателю или на доску */
      let passed: Passed | undefined, next = "";
      // чужой взятый тикет возвращают на доску, переписывают и закрывают («снято», «ложная тревога») человек и роль-хозяин доски
      const over = () => {
        if (errand) return closes(hand, acting);
        if (was.state === "taken" && !mine && !me.human && roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) !== def.boards[was.board]?.owner)
          throw new Refusal("not_yours", `тикет ${id} держит ${holderName(was.holder!, sessions)}: вернуть на доску, переписать и закрыть чужой тикет может человек и роль-хозяин доски (${def.boards[was.board]?.owner})`);
      };
      const why = (act: string) => need(i.line, `${act} — со строкой line: кто решил и почему`);

      /** что меняется у тикета, строки хронологии этой правки и данные её строки истории */
      const sets: NonNullable<Edit["set"]> = {}, data: Record<string, unknown> = {};
      const lines: Line[] = spoke ? [{ ...spoke, sys: LINE.words }] : [];
      const sys = (word: string, kind: number = LINE.service) => lines.push({ text: i.line ? `${word} — ${i.line}` : word, sys: kind });
      /** записи другого тикета той же пачкой (слияние): идут, только если правка этого прошла; guard — другой тикет не менялся с чтения */
      const also: ((passed: Op) => Op[])[] = [];
      let guard: Op | undefined, closed: string | undefined;
      /** держатель тикета, в который слили этот: строка о слиянии — ему побудкой */
      let fellow: string | null = null;

      switch (i.do) {
        case "add":
          if (i.line === undefined && i.machine === undefined && i.links === undefined && i.unlink === undefined && !spoke && !term) throw new Refusal("bad_input", "дописать нечего: line, machine, links, unlink, срок (in и or) или word");
          if (i.line) lines.push({ text: i.line, sys: LINE.words });
          break;
        case "edit": {
          const parts = ([["заголовок", "title"], ["суть", "gist"], ["условие", "ready"]] as const).filter(([, k]) => i[k] !== undefined && i[k] !== was[k]);
          if (!parts.length) throw new Refusal("bad_input", "переписать нечего: title, gist или ready");
          over();
          for (const [, k] of parts) sets[k] = i[k]!;
          // прежний заголовок уходит в строку: хронология не теряет, что было
          sys(`переписал: ${parts.map(([word]) => word).join(" / ")}${sets.title !== undefined ? ` — было «${was.title}»` : ""}`);
          break;
        }
        case "take":
          if (!me.holder) throw new Refusal("bad_input", "взять тикет может сессия флота или человек");
          if (was.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(was.holder!, sessions)}`);
          Object.assign(sets, { state: "taken", holder: me.holder });
          sys("взял", i.line ? LINE.tookWhy : LINE.took);
          break;
        case "give":
          if (was.state !== "taken") throw new Refusal("bad_input", `тикет ${id} никто не держит: он свободен`);
          why("отдать");
          if (i.to !== undefined) passed = pass(hand, acting, errand ? (await taker(i.to, errand.asker)).serial : i.to);
          else if (errand) passed = giveBack({ ...hand, errand }, acting, accepts(project, sessions, errand));
          else over();
          if (passed && passed.kind !== "board") {
            next = holderName(passed.holder, sessions);
            Object.assign(sets, { state: "taken", holder: passed.holder });
            sys(`${passed.kind === "back" ? "вернул" : "передал"} ${next}`, LINE.passed);
            data.to = next;
            break;
          }
          Object.assign(sets, { state: "free", holder: null });
          sys(mine ? "отдал" : `вернул на доску от ${holderName(was.holder!, sessions)}`);
          break;
        case "move": {
          const to = board(need(i.board, "куда перенести: board"));
          if (to === was.board) throw new Refusal("bad_input", `тикет ${id} уже на доске ${to}`);
          sets.board = to;
          sys(`перенёс: ${def.boards[was.board]?.title ?? was.board} → ${def.boards[to]!.title}`);
          break;
        }
        case "merge": {
          const into = need(i.into, "с каким тикетом слить: into");
          const t = parse(into);
          if (t.project !== project || t.n === was.n) throw new Refusal("bad_input", `слить можно с другим тикетом проекта ${project}`);
          const target = await load(t.n, into);
          over();
          why("слить");
          // ссылки, данные самим слиянием, ложатся в основной тикет — та же проверка, что при записи; ссылка дубля на основной в него не идёт
          const had = JSON.parse(target.links) as string[], carried = (JSON.parse(was.links) as string[]).filter((l) => l !== into);
          const facts = await vetted(ctx, sh, target.n, (i.links ?? []).filter((l) => !had.includes(l) && !carried.includes(l)), was.n);
          // ссылки дубля переезжают в основной тикет: кольца они замкнуть не должны; сам дубль закрывается — через него путь не идёт
          await ringless(sh, target.n, carried.filter((l) => !had.includes(l)), was.n);
          if (target.state === "taken" && target.holder !== me.holder) fellow = target.holder;
          Object.assign(sets, { state: "closed", holder: null, outcome: "dup" });
          guard = [" AND (SELECT rev FROM tickets WHERE n = ?) = ?", target.n, target.rev];
          closed = `слит с ${into} — ${i.line}`;
          data.into = into;
          // строки переезжают в тикет, с которым слили; часть для машин, ссылки — и тикета, и данные самим действием — и факты ссылок дописываются туда же
          also.push(([done, ...mark]) => [
            [`UPDATE lines SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            [`UPDATE tickets SET machine = ?, links = ?, moved = ?, rev = ? WHERE n = ? AND ${done}`, [target.machine, was.machine, i.machine].filter(Boolean).join("\n"),
              JSON.stringify([...new Set([...had, ...carried, ...(i.links ?? [])])]), now, newId("w"), target.n, ...mark],
            [`INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, ${LINE.service} WHERE ${done}`, target.n, now, me.addr, `слит ${id} «${was.title}» — ${i.line}`, ...mark],
            // факты ссылок дубля — исход запроса — переезжают со ссылками: иначе тикет ждал бы уже слитый запрос. Факт, который у основного тикета по этой ссылке уже есть, остаётся его
            [`INSERT OR IGNORE INTO facts (n, link, word, at) SELECT ?, link, word, at FROM facts WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            ...facts.map((x): Op => factOf(x, now, [`n = ? AND ${done}`, target.n, ...mark])),
            // ключи дубля переходят к основному тикету: следующее событие ключа — строка «повтор» в нём, а не новый тикет
            [`UPDATE keys SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            [`INSERT INTO keys (key, n) SELECT key, ? FROM tickets WHERE n = ? AND key IS NOT NULL AND ${done} ON CONFLICT (key) DO NOTHING`, target.n, was.n, ...mark],
          ]);
          sys(`слил с ${into}`);
          break;
        }
        case "close": {
          const outcome = need(i.outcome, "чем закрыть: outcome — done, dropped или false");
          if (outcome === "dup") throw new Refusal("bad_input", `дубль закрывает слияние: board_do {do: "merge", ticket, into}`);
          over();
          // «сделано» — только с фактом: человек закрывает сам, сессии факт называет proof
          const by = outcome !== "done" ? undefined : me.human ? { fact: `подтвердил человек ${me.addr}`, way: "human" }
            // условие назвала поручившая: её слово и есть приёмка
            : errand ? { fact: `принял поручивший ${me.addr}: ${why("принять поручение")}`, way: "asker" } : await proof(ctx, d, project, def, was, mine, me.addr);
          if (!by) why(`«${OUTCOME[outcome]}»`);
          Object.assign(sets, { state: "closed", holder: null, outcome, ...(by ? { fact: by.fact } : {}) });
          if (by) data.way = by.way;
          closed = `закрыт: ${OUTCOME[outcome]} — ${by?.fact ?? i.line}`;
          sys(`закрыл: ${OUTCOME[outcome]}`);
          break;
        }
        case "urgent":
          sets.urgent = i.urgent === false ? 0 : 1;
          sys(i.urgent === false ? "снял срочность" : "пометил срочным");
          break;
      }
      if (i.do !== "merge") {
        if (i.machine) sets.machine = [was.machine, i.machine].filter(Boolean).join("\n");
        const had = JSON.parse(was.links) as string[], gone = (i.unlink ?? []).filter((l) => had.includes(l));
        const facts = await vetted(ctx, sh, was.n, (i.links ?? []).filter((l) => !had.includes(l)));
        if (facts.length) also.push(([done, ...mark]) => facts.map((x): Op => factOf(x, now, [`n = ? AND ${done}`, was.n, ...mark])));
        if (i.links || gone.length) sets.links = JSON.stringify([...new Set([...had, ...(i.links ?? [])])].filter((l) => !gone.includes(l)));
        // снятая ссылка больше не держит и не служит основанием: её факт уходит с ней
        if (gone.length) {
          lines.push({ text: `снял ссылки: ${gone.join(", ")}`, sys: LINE.service });
          // только если правка прошла: при отказе «изменился» ссылка остаётся — и её факт с ней
          also.push(([done, ...mark]) => [
            [`DELETE FROM facts WHERE n = ? AND link IN (SELECT value FROM json_each(?)) AND ${done}`, was.n, JSON.stringify(gone.map((l) => prOf(l) ?? l)), ...mark],
            [`DELETE FROM answers WHERE n = ? AND name IN (SELECT value FROM json_each(?)) AND ${done}`, was.n, JSON.stringify(checksOf(gone)), ...mark],
          ]);
        }
      }

      // вопрос человеку никого не держал; взяли его или унесли с доски — держит, и его ссылка, замыкающая кольцо, уходит
      if ((i.do === "take" || i.do === "move") && def.boards[was.board]?.owner === HUMAN && was.state === "free" && (sets.state === "taken" || def.boards[sets.board ?? was.board]?.owner !== HUMAN)) {
        const links = JSON.parse(sets.links ?? was.links) as string[], bad: string[] = [];
        for (const l of links) if (await ring(sh, was.n, [l], { holds: true })) bad.push(l);
        if (bad.length) {
          sets.links = JSON.stringify(links.filter((l) => !bad.includes(l)));
          lines.push({ text: `снял ссылки: ${bad.join(", ")} — замкнули бы кольцо ожиданий`, sys: LINE.service });
        }
      }
      // строка человека в вопросе на его доске — сама или словом сессии — и есть ответ: вопрос закрыт. Назвал заодно новый час — вопрос открыт
      const answer = i.do !== "add" ? undefined : spoke ?? (me.human && i.line ? { by: me.addr, text: i.line } : undefined);
      const open = answer && !term && asking(def, was, !!(await d.first("SELECT n FROM terms WHERE n = ?", was.n)));
      const { closed: ended, ...reply } = open ? closing("done", `ответил человек ${answer.by}: ${cut(answer.text)}`, `ответил человек ${answer.by}`, "human") : { closed };
      if ("set" in reply) { Object.assign(sets, reply.set); Object.assign(data, reply.data); lines.push(...reply.lines); }
      mayTerm({ ...was, ...sets });
      if (term) lines.push({ text: termLine(term), sys: LINE.service });
      const before = passed && passed.kind !== "board" ? await wasOf(sh, was, errand) : undefined;
      if (!(await change(sh, was, { kind: open ? "close" : passed && passed.kind !== "board" ? passed.kind : i.do, by: me.addr, source: "ticket", set: sets, lines, data, term, ...(passed && passed.kind !== "board" ? { errand: passed.errand } : {}), also: (passed) => also.flatMap((x) => x(passed)), guard, closed: ended, mine }))) {
        // тикет сменился между чтением и записью: второму из двух «взять» — отказ с именем держателя
        const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", was.n);
        if (i.do === "take" && s?.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(s.holder!, sessions)}`);
        throw stale(id);
      }
      if (term) await onTime(sh, was.n, term.at);
      const { state, board: to } = { ...was, ...sets };
      if (before && passed && passed.kind !== "board") missed(next, await handed(sh, before, passed, { from: me.addr, line: i.line, machine: i.machine }));
      if (errand) {
        // решила одно — остальные поручения в её руках назовут снова, а не вернут: она идёт по списку
        if (me.holder && (["give", "close", "merge"].includes(i.do) || (i.do === "add" && (term || i.links)))) await d.run("UPDATE errands SET told = 0 WHERE told = 1 AND n IN (SELECT n FROM tickets WHERE holder = ?)", me.holder);
        // ушло из рук не своим действием: иначе прежняя держательница доделывает снятое. О закрытом скажет сама правка
        if (passed && !mine) ctx.after(toHolder(sh, was.holder, "ticket", { text: `— ${id} «${was.title}» больше не у тебя: ${lines.at(-1)!.text}` }));
      }
      // стал вопросом человеку — перенесён с доски роли или больше не поручение: зовут людей из call
      if (!forHuman({ owner: def.boards[was.board]?.owner ?? "" }, { asker: errand?.asker })) ctx.after(asked(sh, { ...was, board: to, by: me.addr, asker: passed?.kind === "board" ? undefined : errand?.asker }, term));
      if (fellow) ctx.after(toHolder(sh, fellow, "ticket"));
      return { id, state, board: to, ...noted(notesOf(i.do === "edit" ? i : { line: i.line })) };
    }),

    handle(boardTurn, async (i, ctx) => turn(placeIn(ctx, i.project), i, machineOf(ctx.who.addr) ?? "")),

    handle(panelGet, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      const { def } = await applied(ctx.env, ctx.fleet, project);
      const p = placeIn(ctx, project), { d } = p, sessions = await crew(p);
      const held = await d.all<Row & { links: string }>(`SELECT ${ROW}, links FROM tickets WHERE state = 'taken' ORDER BY urgent DESC, since, n`);
      const waits = await waiting(d, project, def, held), errands = await errandsOf(d);
      const row = (s: SessionRow, role?: string): PanelRow => ({
        ...(role ? { role } : {}), callsign: s.callsign, state: s.state, ...(s.doing ? { doing: s.doing } : {}), ...(s.now ? { now: s.now } : {}), ...(s.last ? { last: s.last } : {}), ...(s.spec?.human ? { human: s.spec.human } : {}),
        tickets: held.filter((t) => t.holder === s.serial).map((t) => ({ ...rowOf(project, t, sessions, errands.get(t.n)), ...waits.get(t.n)! })),
      });
      // строка на работника роли; у роли без единой сессии — строка «сессии нет»: одна роль, без позывного
      const workers = Object.entries(def.roles).flatMap(([role, r]): PanelRow[] => {
        const have = workersOf(project, role, r, sessions).flatMap((x) => (x.row ? [row(x.row, role)] : []));
        return have.length ? have : [{ role, tickets: [] }];
      });
      // сессия вне ролей видна, когда держит тикет или с ней работает человек: кто что делает, а не список сессий проекта
      const others = sessions.filter((s) => !roleIn(def, project, s) && ((ours(project, s) && s.spec?.human) || held.some((t) => t.holder === s.serial))).map((s) => row(s));
      return { project, workers: [...workers, ...others] };
    }),

    handle(roleKnock, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const def = await defOf(ctx.env, ctx.fleet, project);
      if (!def) throw new Refusal("no_workshop", `у проекта ${project} мастерской нет: ни ролей, ни отложенного стука — таймера у его сессий тоже нет. Сессии пиши message; завести мастерскую — workshop_apply {project}`);
      const me = kindOf(ctx.who.addr) === "session" ? ctx.who.addr : ctx.who.person, sh = shopOf(placeIn(ctx, project), def), { d } = sh;
      // без названной роли стук идёт себе: работнику роли — через его роль; сессии проекта вне ролей — только отложенный: «разбуди меня»
      const role = i.role ?? roleOf(def.roles, me);
      if (!role && (i.in === undefined || !ours(project, (await sh.sessions()).find((s) => s.callsign === me))))
        throw new Refusal("bad_input", "назовите роль: role; без неё стук идёт себе: работнику роли — сразу или в срок, сессии проекта вне ролей — только в срок (in)");
      if (role && !def.roles[role]) throw new Refusal("no_role", `роли ${role} нет в определении мастерской; есть: ${Object.keys(def.roles).join(", ") || "ролей нет"}`);
      if (i.ticket !== undefined) {
        const t = parse(i.ticket);
        if (t.project !== project || !(await d.first("SELECT n FROM tickets WHERE n = ?", t.n))) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
      }
      const knock: Knock = { project, ...(role ? { role } : {}), by: me, text: i.text, ...(i.ticket ? { ticket: i.ticket } : {}), ...(i.role === undefined ? { to: me } : {}) };
      if (i.in !== undefined) {
        if (i.ticket !== undefined && i.role === undefined) throw new Refusal("bad_input", `срок тикета — в самом тикете: board_do {do: "add", ticket: "${i.ticket}", in, or}`);
        const at = Date.now() + termMs(i.in), k = newId("k");
        await set(ctx.env, ctx.fleet, { id: `${NAME}/${project}/knock/${k}`, kind: KNOCK, at, input: knock });
        return { at };
      }
      return { to: await knocked(sh, knock) };
    }),
  ],
};
