// Мастерская: доски и тикеты проекта. Работа лежит на досках, работники берут её сами: назначения, очереди, срока, сна и вердикта нет.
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
// Работника будят четыре источника — такт расписания роли, адрес с секретом, событие запроса на слияние и стук — одним запросом машине:
// строки сводки. Сводку работник получает новым ходом: занятому её строки копит очередь ввода его машины, ход не прерывается.
// В сводке — событие, новое на досках роли с прошлой побудки роли и новые строки тикетов, которые работник держит; что уже сказано,
// помнят две отметки — роли и работника. Будят одного свободного работника; событие тикета с держателем — держателя: и сессию проекта
// вне ролей — по документу её строки картины флота, без нового на досках; «разбуди меня» в срок есть у любой сессии проекта. Тикет сам никого
// не будит. Такт идёт без модели и тих без повода: повод — новое на досках либо свободный работник держит тикет, который ничего не ждёт.
// Чего тикет ждёт, говорит его открытая ссылка: запрос на слияние без исхода или открытый тикет. Исход запроса — строка службы в тикете
// с этой ссылкой и факт: «запрос слит» разрешает держателю «сделано». Закрытие и слияние тикета — строка службы в тикеты, которые на него ссылаются.
// Держатель ушёл — его сессия убрана или упала — тикет снова свободен, строка «держатель ушёл»: это факт картины флота, а не срок. Таймера
// «давно не отвечал» нет: держателей сверяет с картиной каждое чтение досок, действие, такт и панель. Остановленная сессия тикет держит;
// работник, которого остановило применение определения (роль убрана, лишний по числу), — нет: его тикеты свободны сразу.
// Панель работы — вид: работники ролей из картины флота и тикеты с досок, сложенные в момент чтения; своей таблицы у неё нет.
// Схему существующих таблиц (def, tickets, lines, facts, came, seen, pending) не меняем: CREATE TABLE IF NOT EXISTS живую таблицу не правит, кодовых
// миграций нет — новая колонка положила бы доски проекта с прежними записями. Новое состояние — новой таблицей.
import {
  boardDo, boardGet, CALL_MS, canReach, CHECK_EARLY, type CheckDef, checkLink, checkRun, COMMAND_MS, type Dictionary, errFields, fill, HUMAN, kindOf, latestModels, LINE_MAX, machineOf, MEMORY_WRITERS, type Model, modelFamily, modelFits, modelVersion, newId, type Note, numberLink, openSpec, type PanelRow, panelGet, pileOf, prOf, Refusal, type RoleDef, roleKnock, roleOf, roleSessions, roleWorkers, Serial, sessionName, type SessionRow, type Spec, splitPiece, termMs, waitLink, within, wordsIn, workDictionary, workFits, WORKSHOP, WORKSHOP_FILE,
  workshopApply, WorkshopDef, workshopGet, workshopPause, WS_GIST_LINES, WS_TITLE_MAX, type WsBoard, type WsLine, type WsOutcome, type WsPieces, type WsRow, type WsState, type WsTicket,
} from "@sb/protocol";
import { type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { ask } from "../../machine.ts";
import { projectFor, projects } from "../../project.ts";
import { type Db, type Op, records } from "../../records.ts";
import { cited, line as historyLine } from "../analytics/contract.ts";
import { drop, list as timers, on, set } from "../clock/contract.ts";
import { file, fleetRepos, merged, type PrEvent } from "../github/contract.ts";
import { SERVICE } from "../page/contract.ts";
import { sendTo } from "../reach/contract.ts";
import { MEASURES } from "./measures.ts";

const NAME = "workshop";
/** Вид правила часов: такт расписания роли. */
const TICK = "workshop.tick";
/** Вид правила часов: отложенный стук. Имя вида в хранилище часов прежнее: под ним стоят ждущие таймеры. */
const KNOCK = "workshop.kick";
/** Правила часов тактов проекта: по правилу на роль с расписанием. */
const tickTimers = (project: string) => `${NAME}/${project}/tick/`;
/** Проход проверки проекта с расписанием: открытые тикеты со ссылкой на неё спрашиваются её командой. */
const CHECK = "workshop.check";
const checkTimers = (project: string) => `${NAME}/${project}/check/`;
/** Сколько строк одного рода несёт сводка: остальное работник прочтёт на досках. */
const NEWS_MAX = 20;
/** Сколько знаков чужой строки идёт в сводку. */
const SAID = 200;

const SCHEMA = [
  // применённое определение: откуда и с какого коммита
  "CREATE TABLE IF NOT EXISTS def (one INTEGER PRIMARY KEY CHECK (one = 1), repo TEXT NOT NULL, sha TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, json TEXT NOT NULL)",
  // holder — постоянный номер сессии или адрес человека; rev — метка последней правки, у каждой правки своя: правка проходит, только если
  // метка не сменилась с чтения, а её строки хронологии ложатся, только если метка тикета — её. key — ключ машинного поста: открытый тикет
  // с ключом один; count — сколько раз пришло его событие
  `CREATE TABLE IF NOT EXISTS tickets (n INTEGER PRIMARY KEY AUTOINCREMENT, board TEXT NOT NULL, title TEXT NOT NULL, gist TEXT NOT NULL, ready TEXT NOT NULL,
    machine TEXT NOT NULL, links TEXT NOT NULL, state TEXT NOT NULL, holder TEXT, outcome TEXT, fact TEXT, urgent INTEGER NOT NULL, by TEXT NOT NULL,
    since INTEGER NOT NULL, moved INTEGER NOT NULL, rev TEXT NOT NULL, key TEXT, count INTEGER NOT NULL DEFAULT 1)`,
  "CREATE INDEX IF NOT EXISTS tickets_board ON tickets (state, board)",
  "CREATE INDEX IF NOT EXISTS tickets_key ON tickets (key) WHERE key IS NOT NULL",
  "CREATE TABLE IF NOT EXISTS lines (n INTEGER NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, text TEXT NOT NULL, sys INTEGER NOT NULL)",
  // ключ машинного поста → его последний тикет: слияние переводит ключ на тикет, с которым слили. Ключа здесь нет — его держит колонка
  // tickets.key последнего тикета с ним: так живут ключи, заведённые до этой таблицы
  "CREATE TABLE IF NOT EXISTS keys (key TEXT PRIMARY KEY, n INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS lines_n ON lines (n)",
  // исход запроса на слияние из ссылки тикета: merged — слит, closed — закрыт без слияния. Запрос с исходом тикет больше не ждёт
  "CREATE TABLE IF NOT EXISTS facts (n INTEGER NOT NULL, link TEXT NOT NULL, word TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (n, link))",
  // пришедшие события ссылок-ожиданий (wait:метка) — у проекта, а не у тикета: ссылку на уже пришедшее событие тикет не ждёт
  "CREATE TABLE IF NOT EXISTS came (link TEXT PRIMARY KEY, at INTEGER NOT NULL)",
  // что уже сказано побудкой: who — роль (новое на её досках) или позывной работника (строки его тикетов); line и ticket — номер последней
  // строки хронологии и последнего тикета, вошедших в сводку
  "CREATE TABLE IF NOT EXISTS seen (who TEXT PRIMARY KEY, line INTEGER NOT NULL, ticket INTEGER NOT NULL)",
  // строка, которая ждёт ближайшей побудки роли: число её условий вне цели. Одна на роль и ключ — новая заменяет прежнюю; сама не будит
  "CREATE TABLE IF NOT EXISTS pending (role TEXT NOT NULL, key TEXT NOT NULL, text TEXT NOT NULL, PRIMARY KEY (role, key))",
  // о стоящем тикете держателю уже сказано: moved — каким тикет был тогда; тикет с тех пор менялся — напоминание можно повторить
  "CREATE TABLE IF NOT EXISTS reminded (n INTEGER PRIMARY KEY, moved INTEGER NOT NULL)",
  // последний ответ проверки с расписанием о тикете: yes — «да» (тикет ещё держит другое ожидание), early — «рано», no — «нет»,
  // failed — команда не запустилась; lost — тоже, а последний её ответ — «рано»; rounds — сколько раз «нет» пришло за «рано»: круги правки
  "CREATE TABLE IF NOT EXISTS answers (n INTEGER NOT NULL, name TEXT NOT NULL, word TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, rounds INTEGER NOT NULL, PRIMARY KEY (n, name))",
  // пауза мастерской проекта: строка есть — пауза; кто и когда поставил
  "CREATE TABLE IF NOT EXISTS paused (one INTEGER PRIMARY KEY CHECK (one = 1), at INTEGER NOT NULL, by TEXT NOT NULL)",
];
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);
/** Мастерская проекта на паузе: никого не будят, такты, проходы чисел и проверок не идут — и соседу по службам (книге метрик). */
export const paused = async (env: Env, fleet: string, project: string): Promise<boolean> => !!(await db(env, fleet, project).first("SELECT one FROM paused"));

type Stored = {
  n: number; board: string; title: string; gist: string; ready: string; machine: string; links: string; state: WsState; holder: string | null;
  outcome: WsOutcome | null; fact: string | null; urgent: number; by: string; since: number; moved: number; rev: string; key: string | null; count: number;
};
/** Строка доски и мера похожести читают это: части для машин (machine, links) в чтении многих тикетов нет — она без предела длины. */
const ROW = "n, board, title, gist, state, holder, outcome, urgent, since, moved, key, count";
type Row = Pick<Stored, "n" | "board" | "title" | "gist" | "state" | "holder" | "outcome" | "urgent" | "since" | "moved" | "key" | "count">;
type Applied = { repo: string; sha: string; at: number; json: string };

const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };

// Буква w отличает номер тикета от прочих «слово-число»: номера стоят в истории флота, документах и PR.
const idOf = (project: string, n: number) => `${project}-w${n}`;
/** Номер тикета → проект и число: poe2-w41. */
function parse(id: string): { project: string; n: number } {
  const m = /^(.+)-w([1-9]\d*)$/.exec(id);
  if (!m) throw new Refusal("no_ticket", `тикета ${id} нет: номер тикета мастерской — проект-wчисло`);
  return { project: m[1]!, n: Number(m[2]) };
}

const shop = async (ctx: Ctx, named?: string): Promise<string> => (await projectFor(ctx, named)).id;

/** Сохранённое определение проекта — единственное место, где его читают; нет — null. Форма определения меняется вместе с кодом, а
 *  кодовых миграций нет: запись прежней формы — отказ словом, проект переводят повторным применением. */
async function saved(env: Env, fleet: string, project: string): Promise<{ def: WorkshopDef; row: Applied } | null> {
  const row = await db(env, fleet, project).first<Applied>("SELECT repo, sha, at, json FROM def WHERE one = 1");
  if (!row) return null;
  const parsed = WorkshopDef.safeParse(JSON.parse(row.json));
  if (parsed.success) return { def: parsed.data, row };
  const at = parsed.error.issues[0]!;
  throw new Refusal("old_workshop", `сохранённое определение проекта ${project} — прежней формы (${at.path.join(".") || "определение"}: ${at.message}): примените заново — workshop_apply {project}`);
}
/** Применённое определение проекта; не применено — отказ. */
async function applied(env: Env, fleet: string, project: string): Promise<{ def: WorkshopDef; row: Applied }> {
  const got = await saved(env, fleet, project);
  if (!got) throw new Refusal("no_workshop", `у проекта ${project} определение мастерской не применено: workshop_apply {project}`);
  return got;
}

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
/** Держатель словами: позывной сессии с этим номером сейчас; сессии нет в картине — её номер. */
const holderName = (holder: string, sessions: SessionRow[]): string => sessions.find((s) => s.serial === holder)?.callsign ?? holder;

const rowOf = (project: string, s: Row, sessions: SessionRow[]): WsRow => ({
  id: idOf(project, s.n), board: s.board, title: s.title, state: s.state, ...(s.holder ? { holder: holderName(s.holder, sessions) } : {}), ...(s.urgent ? { urgent: true } : {}),
  since: s.since, moved: s.moved, ...(s.outcome ? { outcome: s.outcome } : {}), ...(s.key ? { key: s.key, count: s.count } : {}),
});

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
 *  служебного — те же, что у секции документа, которая ждёт слова. */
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

const sessionsOf = (w: Pick<Outside, "platform">, fleet: string): Promise<SessionRow[]> => within(w.platform.sessions(fleet), CALL_MS, "платформа не назвала сессии");
/** Чья сессия: работник роли — сессия с позывным работника И проектом этой мастерской. Сессия с тем же позывным в другом проекте или без
 *  проекта работником не бывает: её не останавливают, не будят и строкой роли не показывают. Правило одно — здесь; через него идут применение,
 *  побудка, панель и «держатель — работник роли». */
const ours = (project: string, s: SessionRow | undefined): boolean => s?.spec.project === project;
/** Роль сессии в мастерской проекта; чужая сессия и сессия вне ролей — undefined. */
const roleIn = (def: WorkshopDef, project: string, s: SessionRow | undefined): string | undefined => (s && ours(project, s) ? roleOf(def.roles, s.callsign) : undefined);
/** Позывной работника занят чужой сессией — причина словами; свободен или у своей — undefined. */
function taken(project: string, sessions: SessionRow[], callsign: string): string | undefined {
  const s = sessions.find((x) => x.callsign === callsign);
  return !s || ours(project, s) ? undefined : `позывной занят сессией ${s.spec.project ? `проекта ${s.spec.project}` : "без проекта"}: смените имя роли`;
}
const outside = (ctx: Ctx): Outside => ({ platform: ctx.platform, fetch: ctx.fetch, log: ctx.log });
const said = (w: Pick<Outside, "platform">, fleet: string, trace?: string) => changed({ platform: w.platform, fleet, trace }, NAME);
const cut = (text: string, max = SAID) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** Картина флота для досок проекта — и сверка держателей с ней: сессии держателя в картине нет (убрана) или она упала (failed) — её тикеты
 *  снова свободны, в хронологии строка службы «держатель ушёл». Остановленная сессия и человек тикеты держат; переименованную и перенесённую
 *  находит постоянный номер. Из двух одновременных сверок проходит одна: правка идёт по метке тикета. */
async function crew(env: Env, w: Outside, fleet: string, project: string, trace?: string): Promise<SessionRow[]> {
  const sessions = await sessionsOf(w, fleet);
  const gone = (await db(env, fleet, project).all<Omit<Gone, "text">>("SELECT n, board, holder, rev, urgent FROM tickets WHERE state = 'taken'")).flatMap((t): Gone[] => {
    if (!Serial.safeParse(t.holder).success) return [];
    const row = sessions.find((s) => s.serial === t.holder);
    return row && row.state !== "failed" ? [] : [{ ...t, text: row ? `держатель ушёл: сессия ${row.callsign} упала` : "держатель ушёл: сессия убрана" }];
  });
  await release(env, w, fleet, project, gone, trace);
  return sessions;
}

/** Держатель ушёл: его тикеты снова свободны, в каждом строка службы text. Из двух одновременных освобождений проходит одно — правка идёт
 *  по метке тикета, строка ложится только с ней. */
type Gone = Pick<Stored, "n" | "board" | "holder" | "rev" | "urgent"> & { text: string };
/** Срочность тикета в строке истории флота: событие срочного тикета несёт urgent — так «срочные свободные» читаются из истории. */
const hot = (t: { urgent?: number | boolean | null }) => (t.urgent ? { urgent: true } : {});
async function release(env: Env, w: Outside, fleet: string, project: string, gone: Gone[], trace?: string): Promise<void> {
  if (!gone.length) return;
  const now = Date.now(), next = gone.map(() => newId("w"));
  const done = await db(env, fleet, project).batch(gone.flatMap((t, i): Op[] => [
    ["UPDATE tickets SET state = 'free', holder = NULL, moved = ?, rev = ? WHERE n = ? AND rev = ? RETURNING n", now, next[i]!, t.n, t.rev],
    ["INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, 1 WHERE (SELECT rev FROM tickets WHERE n = ?) = ?", t.n, now, WORKSHOP, t.text, t.n, next[i]!],
  ]));
  const freed = gone.filter((_, i) => done[i * 2]!.length);
  for (const t of freed) await history(env, w, fleet, { msg: "ticket", kind: "gone", who: WORKSHOP, text: t.text, data: { ticket: idOf(project, t.n), project, board: t.board, state: "free", by: WORKSHOP, was: t.holder, ...hot(t) } });
  if (freed.length) await said(w, fleet, trace);
}

/** Строка истории флота от мастерской. Не записалась — строка журнала службы. */
/** Стопка тикета в событии истории: waits — сколько у открытого тикета открытых ожиданий после события, тем же правилом, что доска
 *  и панель (waiting). По нему меры отличают «ждёт» от «можно брать»; ничего не ждёт или закрыт — поля нет. */
async function pile(env: Env, fleet: string, data: Record<string, unknown>): Promise<{ waits?: number }> {
  if (data.state === "closed") return {};
  const project = String(data.project), d = db(env, fleet, project), n = parse(String(data.ticket)).n;
  const t = await d.first<{ n: number; links: string }>("SELECT n, links FROM tickets WHERE n = ? AND state <> 'closed' AND links <> '[]'", n);
  const waits = t ? (await waiting(d, project, (await applied(env, fleet, project)).def, [t])).get(n)!.length : 0;
  return waits ? { waits } : {};
}
const history = (env: Env, w: Outside, fleet: string, l: { msg: string; kind: string; who: string; text: string; data: Record<string, unknown> }): Promise<void> =>
  (l.msg === "ticket" ? pile(env, fleet, l.data) : Promise.resolve({}))
    .then((more) => historyLine(env, w.fetch, fleet, { file: NAME, msg: l.msg, kind: l.kind, machine: machineOf(l.who) ?? "", session: kindOf(l.who) === "session" ? l.who : "", text: l.text.slice(0, 500), data: { ...l.data, ...more } }))
    .catch((e: unknown) => w.log.warn("строка истории мастерской не записалась", { module: NAME, fleet, ...errFields(e) }));

/** Новый тикет: что кладётся на доску. */
type Fresh = { board: string; title: string; gist?: string; ready?: string; machine?: string; links?: string[]; urgent?: boolean; line?: string; by: string };
const COLS = "board, title, gist, ready, machine, links, state, urgent, by, since, moved, rev";
const fresh = (f: Fresh, now: number) => [f.board, f.title, f.gist ?? "", f.ready ?? "", f.machine ?? "", JSON.stringify(f.links ?? []), f.urgent ? 1 : 0, f.by, now, now, newId("w")];

/** Тикет ключа — последний: по записи keys, а ключа без записи — по колонке тикета. Параметры — ключ дважды. */
const KEY_OWNER = "n = COALESCE((SELECT n FROM keys WHERE key = ?), (SELECT max(n) FROM tickets WHERE key = ?))";
const day = (at: number) => `${new Date(at).toISOString().slice(0, 16).replace("T", " ")} UTC`;
/** Пост по ключу: открытый тикет ключа получает счёт и строку «повтор N», нового тикета нет; открытого нет — тикет заводится, ключ
 *  переходит к нему. Ключ помнит закрытое: новый тикет первой строкой называет прежний тикет ключа и его исход. Одна пачка.
 *  Ссылка повтора, замыкающая кольцо ожиданий, — тот же отказ, что у ссылки, дописанной руками: событие в тикет не ложится.
 *  again — событие легло в открытый тикет. */
async function keyed(d: Db, project: string, key: string, f: Fresh, now: number): Promise<{ t: Stored; again: boolean }> {
  const open = `${KEY_OWNER} AND state <> 'closed'`, more = f.machine ?? "", links = JSON.stringify(f.links ?? []);
  const prev = await d.first<Pick<Stored, "n" | "state" | "outcome" | "moved" | "count" | "links">>(`SELECT n, state, outcome, moved, count, links FROM tickets WHERE ${KEY_OWNER}`, key, key);
  if (prev && prev.state !== "closed" && f.links) {
    const had = JSON.parse(prev.links) as string[];
    await ringless(d, project, prev.n, f.links.filter((l) => !had.includes(l)));
  }
  const row = fresh(f, now), rev = row.at(-1) as string;
  const [again, made] = await d.batch([
    [`UPDATE tickets SET count = count + 1, machine = CASE WHEN ? = '' THEN machine WHEN machine = '' THEN ? ELSE machine || char(10) || ? END,
        links = CASE WHEN ? = '[]' THEN links ELSE (SELECT json_group_array(value) FROM (SELECT value FROM json_each(tickets.links) UNION SELECT value FROM json_each(?))) END,
        moved = ?, rev = ? WHERE ${open} RETURNING *`, more, more, more, links, links, now, newId("w"), key, key],
    [`INSERT INTO tickets (${COLS}, key) SELECT ?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE ${open}) RETURNING *`, ...row, key, key, key],
    ["INSERT INTO keys (key, n) SELECT ?, n FROM tickets WHERE rev = ? ON CONFLICT (key) DO UPDATE SET n = excluded.n", key, rev],
    [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, 'повтор ' || count || ' — ' || ?, 1 FROM tickets WHERE ${open} AND count > 1 AND rev <> ?`, now, f.by, f.line ?? f.title, key, key, rev],
    // прежний тикет ключа закрыт, а событие вернулось: кто возьмёт новый, видит, чем кончился прежний
    ...(prev?.state === "closed" ? [["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 1 FROM tickets WHERE rev = ?", now, f.by, `прежний тикет ключа ${idOf(project, prev.n)}: ${OUTCOME[prev.outcome!]}, ${day(prev.moved)}; событий ключа в нём: ${prev.count}`, rev] as Op] : []),
    ...(f.line ? [["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 0 FROM tickets WHERE rev = ?", now, f.by, f.line, rev] as Op] : []),
  ]);
  return { t: (again![0] ?? made![0]) as unknown as Stored, again: !!again!.length };
}

/** Тикет стал вопросом человеку — лёг на доску человека: людей из call определения зовут на их устройства, каждого один раз. Зовут только
 *  здесь — когда тикет заведён на такой доске или перенесён на неё: строки, повторы по ключу и правки никого не зовут. Тому, кто положил
 *  тикет сам, не шлют. Участников проекта называет его запись в момент зова: кто из call проект покинул — того не зовут. Не ушло — строка журнала. */
async function asked(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, t: { n: number; board: string; title: string; gist?: string; by: string }): Promise<void> {
  if (def.boards[t.board]?.owner !== HUMAN) return;
  const id = idOf(project, t.n), first = (t.gist ?? "").split("\n")[0]!.trim();
  const call = (def.call ?? []).filter((to) => to !== t.by);
  if (!call.length) return;
  const members = (await projects(w, fleet)).find((p) => p.id === project)?.members ?? [];
  for (const to of call) {
    const miss = (why: Record<string, unknown>) => w.log.warn("человек не позван", { module: NAME, fleet, to, ticket: id, ...why });
    if (!members.includes(to)) { miss({ why: "не участник проекта" }); continue; }
    await sendTo({ env, fleet, platform: w.platform, fetch: w.fetch, log: w.log }, { to, title: t.title, text: first ? `${first} — ${id}` : id, kind: "ask", force: true })
      .then((r) => void (r.devices.length || miss({ why: "устройств нет" })), (e: unknown) => miss(errFields(e)));
  }
}

/* ===== Соседям по службам ===== */

/** Пост службы по ключу — соседу по службам: тикет на доску от её адреса; пока тикет ключа открыт, событие — строка «повтор N» в нём.
 *  Ответ — номер тикета и счёт событий ключа. Доски нет в определении — отказ no_board. */
export async function post(env: Env, w: Outside, fleet: string, project: string, key: string, f: Fresh): Promise<{ id: string; count: number }> {
  const { def } = await applied(env, fleet, project);
  if (!def.boards[f.board]) throw new Refusal("no_board", `доски ${f.board} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
  const { t, again } = await keyed(db(env, fleet, project), project, key, f, Date.now());
  const id = idOf(project, t.n);
  await said(w, fleet);
  if (!again) await asked(env, w, fleet, project, def, t);
  await history(env, w, fleet, { msg: "ticket", kind: again ? "repeat" : "post", who: f.by, text: f.line ?? f.title, data: { ticket: id, project, board: t.board, state: t.state, by: f.by, key, count: t.count, ...(t.holder ? { holder: t.holder } : {}), ...hot(t) } });
  return { id, count: t.count };
}

/** Закрыть с фактом открытые тикеты, которые несут ссылку link, — соседу по службам: факт называет он (число книги в цели).
 *  Тикет, в который писала роль или человек либо который завела не служба, закрыт «сделано».
 *  Тикет службы без единой их строки — взят он или нет — «ложная тревога»: число вернулось само, сигнал не подтвердился; счёт таких исходов — мера
 *  пользы сторожа.
 *  line и fact — слова о тикете id: строка хронологии и факт. Прежнего держателя — сессию проекта — будит строка о закрытии, источник побудки —
 *  source: иначе он узнал бы о закрытии отказом на своём следующем действии. Тикетам, которые ждали закрытых, — строка с исходом и побудка их
 *  держателей. Ответ — номера закрытых; таких тикетов нет — пусто, записи нет. */
export async function settle(env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: (id: string) => string; fact: (id: string) => string; source: string; /** ссылки, которые тикет ещё держат: с любой из них он не закрывается */ held?: string[] }): Promise<string[]> {
  const d = db(env, fleet, project), tie = "state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?)";
  // дело закрыто, когда у каждого куска исход: тикет, который ждёт чего-то кроме чисел — открытого тикета, запроса, события, проверки, —
  // факт соседа не закрывает; правило ожидания то же, что у доски и проверки по расписанию
  const tied = await d.all<{ n: number; links: string }>(`SELECT n, links FROM tickets WHERE ${tie}`, o.link);
  if (!tied.length) return [];
  const { def } = await applied(env, fleet, project), waits = await waiting(d, project, def, tied);
  const alone = (id: string) => `число вернулось само, в тикете нет ни одной строки — ${o.line(id)}`;
  // слова у каждого тикета свои: закрываются только прочитанные сейчас и свободные от других ожиданий
  const texts = JSON.stringify(tied.filter((t) => waits.get(t.n)!.every((l) => l.startsWith(numberLink("")))).map((t) => { const id = idOf(project, t.n); return { n: t.n, fact: o.fact(id), done: `закрыл: ${OUTCOME.done} — ${o.line(id)}`, false: `закрыл: ${OUTCOME.false} — ${alone(id)}` }; }));
  const word = (k: "fact" | "done" | "false") => `(SELECT json_extract(value, '$.${k}') FROM json_each(?) WHERE json_extract(value, '$.n') = tickets.n)`;
  const now = Date.now(), rev = newId("w"), idle = newId("w"), holds = JSON.stringify(o.held ?? []);
  const open = `${tie} AND NOT EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value IN (SELECT value FROM json_each(?))) AND n IN (SELECT json_extract(value, '$.n') FROM json_each(?))`;
  // тронут — слова роли или человека в хронологии: своя строка либо пояснение к действию («взял — смотрю арену», «отдал — …»).
  // Держатель и голая строка «взял» работой не считаются
  const touched = `(tickets.by NOT LIKE '.%' OR EXISTS (SELECT 1 FROM lines WHERE lines.n = tickets.n AND by NOT LIKE '.%' AND NOT (sys = 1 AND text = '${TOOK}')))`;
  const [held, done, fake] = await d.batch([
    [`SELECT n, holder FROM tickets WHERE holder IS NOT NULL AND ${open}`, o.link, holds, texts],
    [`UPDATE tickets SET state = 'closed', holder = NULL, outcome = 'done', fact = ${word("fact")}, moved = ?, rev = ? WHERE ${open} AND ${touched} RETURNING n, board, title, outcome`, texts, now, rev, o.link, holds, texts],
    [`UPDATE tickets SET state = 'closed', holder = NULL, outcome = 'false', moved = ?, rev = ? WHERE ${open} RETURNING n, board, title, outcome`, now, idle, o.link, holds, texts],
    [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ${word("done")}, 1 FROM tickets WHERE rev = ?`, now, by, texts, rev],
    [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ${word("false")}, 1 FROM tickets WHERE rev = ?`, now, by, texts, idle],
  ]);
  const rows = ([...done!, ...fake!] as unknown as { n: number; board: string; title: string; outcome: "done" | "false" }[]).map((t) => { const id = idOf(project, t.n); return { ...t, id, text: t.outcome === "done" ? o.line(id) : alone(id) }; });
  if (!rows.length) return [];
  await said(w, fleet);
  for (const t of rows)
    await history(env, w, fleet, { msg: "ticket", kind: "close", who: by, text: t.text, data: { ticket: t.id, project, board: t.board, state: "closed", by, outcome: t.outcome, ...(t.outcome === "done" ? { fact: o.fact(t.id) } : {}) } });
  const holders = new Map((held as unknown as { n: number; holder: string }[]).map((t) => [t.n, t.holder])), sessions = holders.size ? await sessionsOf(w, fleet) : [], trace = newId("t");
  for (const t of rows) {
    const how = `закрыт: ${OUTCOME[t.outcome]} — `, holder = holders.get(t.n);
    if (holder) await toHolder(env, w, fleet, project, def, { holder, source: o.source, events: [`— твой ${t.id} «${t.title}» ${how}${t.text}`], sessions, trace });
    await linked(env, w, fleet, project, def, { links: [t.id], text: `тикет ${t.id} «${cut(t.title, 60)}» ${how}${cut(t.text)}`, source: o.source, by, trace });
  }
  return rows.map((t) => t.id);
}

/** Число книги — ролям, которые назвали его условием побудки (wake.numbers), — соседу по службам. line — строка сводки о числе вне цели:
 *  ждёт ближайшей побудки роли, одна на число — новая заменяет прежнюю; wake — число только что ушло от цели: роль будят сейчас, строка
 *  уходит этой побудкой. Без line — число в цели: ждущая строка снята. Ответ — кого разбудили. Число никто не назвал — ничего не происходит. */
export async function numberSaid(env: Env, w: Outside, fleet: string, project: string, number: string, o: { line?: string; wake?: boolean }): Promise<string[]> {
  const { def } = await applied(env, fleet, project), d = db(env, fleet, project);
  const roles = Object.entries(def.roles).filter(([, r]) => r.wake?.numbers?.includes(number)).map(([role]) => role);
  if (o.line === undefined) await d.run("DELETE FROM pending WHERE key = ?", number);
  if (o.line === undefined || !roles.length) return [];
  await d.batch(roles.map((role): Op => ["INSERT INTO pending (role, key, text) VALUES (?1, ?2, ?3) ON CONFLICT (role, key) DO UPDATE SET text = ?3", role, number, o.line!]));
  if (!o.wake) return [];
  const sessions = await sessionsOf(w, fleet), trace = newId("t"), woken: string[] = [];
  for (const role of roles) {
    const r = await rouse(env, w, fleet, project, def, role, { source: "number", events: [], sessions, trace });
    if (r.to) woken.push(r.to);
  }
  return woken;
}

/** Строка службы в открытые тикеты со ссылкой link — соседу по службам: что случилось с тем, на что тикет ссылается (у числа сменили
 *  цель). Держателя не будит: строка придёт ему со следующей сводкой. Ответ — номера тикетов. */
export async function lined(env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: string }): Promise<string[]> {
  const now = Date.now(), rev = newId("w");
  const [rows] = await db(env, fleet, project).batch([
    ["UPDATE tickets SET moved = ?, rev = ? WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) RETURNING n", now, rev, o.link],
    ["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 1 FROM tickets WHERE rev = ?", now, by, o.line, rev],
  ]);
  if (rows!.length) await said(w, fleet);
  return (rows as unknown as { n: number }[]).map((t) => idOf(project, t.n));
}

/** Открытые тикеты, чья ссылка начинается с prefix, — соседу по службам, в момент вопроса: номер, кто держит сейчас и сами ссылки. */
export async function byLink(env: Env, w: Pick<Outside, "platform">, fleet: string, project: string, prefix: string): Promise<{ id: string; holder?: string; links: string[] }[]> {
  const rows = await db(env, fleet, project).all<{ n: number; holder: string | null; links: string }>(
    "SELECT n, holder, links FROM tickets WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE substr(value, 1, length(?1)) = ?1) ORDER BY n", prefix);
  if (!rows.length) return [];
  const sessions = await sessionsOf(w, fleet);
  return rows.map((r) => ({ id: idOf(project, r.n), ...(r.holder ? { holder: holderName(r.holder, sessions) } : {}), links: JSON.parse(r.links) as string[] }));
}

/* ===== Будильники роли ===== */

/** Кого будят: имя, позывной и строка сессии в картине флота — нет строки, значит сессии сейчас нет; at — её машина. Работник роли (role)
 *  несёт spec — документ роли: по нему машина откроет его или поднимет; taken — его позывной занят чужой сессией: работника нет и открыть
 *  его нельзя. У сессии проекта вне ролей spec нет: открыл её не проект, остановил и убрал человек — побудка её не открывает и не поднимает. */
type Worker = { name: string; callsign: string; role?: string; at: string; open?: Opening; row?: SessionRow; taken?: string };
/** Чем открыть работников роли: её определение и точное имя её модели — оно спрашивается у каталога раз на проход, общее у работников роли. */
type Opening = { r: RoleDef; model?: Promise<Exact> };
const workersOf = (project: string, role: string, r: RoleDef, sessions: SessionRow[]): Worker[] => {
  const open: Opening = { r };
  return roleSessions(role, r).map((callsign) => {
    const row = sessions.find((s) => s.callsign === callsign), why = taken(project, sessions, callsign), name = sessionName(callsign);
    return { name, callsign, role, at: r.at, open, ...(row && ours(project, row) ? { row } : {}), ...(why ? { taken: why } : {}) };
  });
};
/** Каталог моделей провайдера даёт хозяин ключей флота: key — имя ключа или вид аккаунтов. Он зовёт «Мастерскую» сам (события ключей
 *  идут проекту через неё), поэтому каталог — его слово ей, а не её импорт. Не назвал — у мастерской каталога нет: отказ словом. */
export type Catalog = (env: Env, w: Outside, fleet: string, key: string) => Promise<Model[]>;
let CATALOG: Catalog = async () => { throw new Refusal("catalog_failed", "каталога моделей у служб нет"); };
export const catalogBy = (run: Catalog): void => void (CATALOG = run);
/** Каталоги провайдеров на один проход: каждый спрашивается раз. */
type Catalogs = (key: string) => Promise<Model[]>;
const catalogs = (env: Env, w: Outside, fleet: string): Catalogs => {
  const got = new Map<string, Promise<Model[]>>();
  return (key) => got.get(key) ?? got.set(key, CATALOG(env, w, fleet, key)).get(key)!;
};
/** Точное имя модели роли — оно встаёт в документ работника. Имя с числами версии — точное: роль держит эту версию, каталог не нужен.
 *  Слова без чисел — семейство: его последняя модель по каталогу провайдера роли, правилом договора. why — точного имени нет: каталог не
 *  ответил; bad — каталог ответил, а слова негодны: им не подошла ни одна модель или подошли модели разных семейств. */
type Exact = { model: string } | { why: string; bad?: true };
async function exact(r: Pick<RoleDef, "key" | "model">, catalog: Catalogs): Promise<Exact> {
  if (modelVersion(r.model).length) return { model: r.model };
  let list: Model[];
  try {
    list = await catalog(r.key);
  } catch (e) {
    // любой сбой каталога — отказ словом или обрыв ответа провайдера: побудка, которая уже взяла строки работника, из-за него не теряется
    return { why: `каталог ${r.key} не ответил — ${(e as Refusal).why ?? (e as Error).message}` };
  }
  // имя модели без чисел версии называют целиком: оно выигрывает у слов
  const named = list.filter((m) => m.id === r.model);
  const found = latestModels((named.length ? named : list.filter((m) => modelFits(r.model, m.id))).map((m) => ({ key: r.key, model: m.id })));
  // одна версия семейства записана в каталоге дважды (имя и оно же с датой выпуска) — это одна модель: берётся короткое имя,
  // а из имён равной длины — с поздней датой
  if (found.length && new Set(found.map((o) => modelFamily(o.model))).size === 1) return { model: found.map((o) => o.model).sort((a, b) => a.length - b.length || (b < a ? -1 : b > a ? 1 : 0))[0]! };
  if (!found.length) return { why: `словам «${r.model}» в каталоге ${r.key} не подошла ни одна модель`, bad: true };
  return { why: `словам «${r.model}» в каталоге ${r.key} подошли модели разных семейств: ${found.map((o) => o.model).join(", ")} — уточните слова`, bad: true };
}
/** Сессия проекта, которую будят по имени, — держатель тикета или просившая разбудить: работник своей роли либо сессия вне ролей.
 *  Различие между ними — чем открыть и что в сводке — живёт здесь и в сводке; чужая сессия и сессия без проекта — undefined. */
function workerOf(project: string, def: WorkshopDef, sessions: SessionRow[], row: SessionRow | undefined): Worker | undefined {
  if (!row || !ours(project, row)) return undefined;
  const role = roleOf(def.roles, row.callsign);
  return role ? workersOf(project, role, def.roles[role]!, sessions).find((x) => x.callsign === row.callsign) : { name: sessionName(row.callsign), callsign: row.callsign, at: `@${machineOf(row.callsign)}`, row };
}
/** Ключ ждущей строки роли о событии: событие пришло, пока все работники роли были с человеком, и ждёт её ближайшей побудки. */
const EVENT = "event:";
/** Вид номера сессии в ждущих строках: под ним ждёт событие работника, названного по имени. */
const SERIAL_GLOB = "s-????????-????-????-????-????????????";
/** С работником говорит человек (отметка записи сессии): он занят, пока человек не скажет «дальше сама», — побудки роли (новое на
 *  досках, стук роли, событие на её адрес) идут мимо него. Строки своих тикетов держатель получает и с отметкой: они его, а не роли. */
const withHuman = (x: Worker) => !!x.row?.spec?.human;
/** Свободен — ход не идёт и человек с ним не работает: такого будят первым. */
const free = (x: Worker) => x.row?.state === "idle" && !withHuman(x);
/** Работника остановили: запускает его только просьба по имени. События роли и его тикетов его не будят — ждут его запуска. */
const stopped = (x: Worker) => x.row?.state === "stopped";
const alive = (x: Worker) => !!x.row && x.row.state !== "failed" && x.row.state !== "stopped";
/** Кого будить событием роли: свободного; все заняты — первого живого без человека: побудка дождётся конца его хода; все живые с
 *  человеком — роль ждёт его слова; сессий нет — первого, чей позывной не занят чужой сессией: машина его откроет. */
const pick = (workers: Worker[]): Worker => workers.find(free) ?? workers.find((x) => alive(x) && !withHuman(x)) ?? workers.find(alive) ?? workers.find((x) => !x.taken) ?? workers[0]!;
/** Работники роли от держащего меньше тикетов: побудку получает менее занятый; при равенстве порядок прежний — по именам. */
async function byLoad(d: Db, workers: Worker[]): Promise<Worker[]> {
  const held = new Map((await d.all<{ holder: string; c: number }>("SELECT holder, count(*) AS c FROM tickets WHERE state = 'taken' GROUP BY holder")).map((x) => [x.holder, x.c]));
  const load = (x: Worker) => held.get(x.row?.serial ?? "") ?? 0;
  return workers.map((x, n) => ({ x, n })).sort((a, b) => load(a.x) - load(b.x) || a.n - b.n).map((y) => y.x);
}

type Seen = { line: number; ticket: number };
/** Заявка побудки на строки работника: отметка «сказано» двигается с was на now до отправки и только если она всё ещё was. Две побудки
 *  одному работнику, собранные разом (закрытие тикета и событие запроса идут рядом), читают одну отметку — заявку берёт одна, вторая
 *  собирает сводку заново и уже сказанного не несёт. */
type Claim = { who: string; was: Seen; now: Seen };
/** Строка системы о взятии тикета: по ней сводка отличает строки нынешней свободы тикета от прежних. */
const TOOK = "взял";
/** Строка службы «взял» в хронологии — условием запроса: взятие с пояснением пишет «взял — …». */
const tookLine = (col: string) => `(${col} = '${TOOK}' OR ${col} LIKE '${TOOK} — %')`;
type Digest = { board: string[]; own: string[]; numbers: string[]; marks: Op[]; claim: Claim; /** ждущих событий роли: пришли, пока все её работники были с человеком */ held: number; /** новых свободных тикетов на досках роли */ fresh: number };
/** Что сказать работнику сверх события: новое на досках его роли — новое для него, с его прошлой побудки с досками, — ждущие строки
 *  роли (числа её условий вне цели; boards — то и другое; у сессии вне ролей их нет) и новые строки тикетов, которые он держит. Своё
 *  работнику не пересказывается. Строки свободного тикета — только с его последнего взятия: прежние писались, пока его держали. Без досок отметка работника о тикетах стоит на месте: новые он услышит побудкой с досками.
 *  marks — отметки «сказано», которые лягут, когда побудка уйдёт: ждущая строка снимается, если с тех пор не сменилась. */
async function digest(d: Db, project: string, def: WorkshopDef, me: Worker, boards: boolean): Promise<Digest> {
  const role = me.role ?? "", r = def.roles[role];
  boards &&= !!r;
  const [seen, top] = await d.batch([["SELECT line, ticket FROM seen WHERE who = ?", me.callsign], ["SELECT (SELECT coalesce(max(rowid), 0) FROM lines) AS line, (SELECT coalesce(max(n), 0) FROM tickets) AS ticket"]]);
  const now = top![0] as unknown as Seen;
  const more = (rows: string[]) => (rows.length > NEWS_MAX ? [...rows.slice(0, NEWS_MAX), `— и ещё: доски — board_get`] : rows);
  const serial = me.row?.serial;
  const mine = (seen![0] as unknown as Seen | undefined) ?? { line: 0, ticket: 0 };
  const own = serial
    ? (await d.all<{ n: number; by: string; text: string; title: string }>(
        "SELECT l.n, l.by, l.text, t.title FROM lines l JOIN tickets t ON t.n = l.n WHERE t.state = 'taken' AND t.holder = ? AND l.rowid > ? AND l.rowid <= ? AND l.by <> ? ORDER BY l.rowid LIMIT ?",
        serial, mine.line, now.line, me.callsign, NEWS_MAX + 1,
      )).map((l) => `— твой ${idOf(project, l.n)} «${l.title}»: ${l.by} — ${cut(l.text)}`)
    : [];
  // ждущие строки роли — с досками; ждущие события самого работника (пришли по имени, пока он был остановлен) — любой его побудке
  const waits = await d.all<{ role: string; key: string; text: string }>("SELECT role, key, text FROM pending WHERE role = ? OR role = ? ORDER BY key", boards ? role : "", serial ?? "");
  const numbers = waits.map((p) => p.text), held = waits.filter((p) => p.key.startsWith(EVENT)).length;
  const marks = waits.map((p): Op => ["DELETE FROM pending WHERE role = ? AND key = ? AND text = ?", p.role, p.key, p.text]);
  if (!boards || !r?.boards.length) return { board: [], own: more(own), numbers, marks, held, claim: { who: me.callsign, was: mine, now: { line: now.line, ticket: boards ? now.ticket : mine.ticket } }, fresh: 0 };
  const claim: Claim = { who: me.callsign, was: mine, now };
  // список — одним параметром: у базы предел связанных параметров на запрос
  const was = mine, qs = "SELECT value FROM json_each(?)", mineBoards = JSON.stringify(r.boards);
  const [made, lines] = await d.batch([
    [`SELECT n, board, title, by, urgent FROM tickets WHERE state = 'free' AND board IN (${qs}) AND n > ? AND n <= ? AND by <> ? ORDER BY urgent DESC, n LIMIT ?`, mineBoards, was.ticket, now.ticket, me.callsign, NEWS_MAX + 1],
    [`SELECT l.n, l.by, l.text, t.title FROM lines l JOIN tickets t ON t.n = l.n WHERE t.state = 'free' AND t.board IN (${qs}) AND t.n <= ? AND l.rowid > ? AND l.rowid <= ? AND l.by <> ?
        AND l.rowid > coalesce((SELECT max(x.rowid) FROM lines x WHERE x.n = l.n AND x.sys = 1 AND ${tookLine("x.text")}), 0)
        AND NOT (l.sys = 1 AND l.text LIKE 'повтор %' AND EXISTS (SELECT 1 FROM lines y WHERE y.n = l.n AND y.sys = 1 AND y.text LIKE 'повтор %' AND y.rowid > l.rowid AND y.rowid <= ?)) ORDER BY l.rowid LIMIT ?`,
      mineBoards, was.ticket, was.line, now.line, me.callsign, now.line, NEWS_MAX + 1],
  ]);
  const board = [
    ...more((made as unknown as { n: number; board: string; title: string; by: string; urgent: number }[]).map((t) => `— новый на доске «${def.boards[t.board]?.title ?? t.board}»: ${idOf(project, t.n)} «${t.title}»${t.urgent ? " · срочный" : ""} — от ${t.by}`)),
    ...more((lines as unknown as { n: number; by: string; text: string; title: string }[]).map((l) => `— свободный ${idOf(project, l.n)} «${l.title}»: ${l.by} — ${cut(l.text)}`)),
  ];
  return { board, own: more(own), numbers, marks, held, claim, fresh: made!.length };
}

/** Чего ждёт каждый из взятых тикетов: его открытые ссылки — запрос на слияние без исхода, ссылка-ожидание (wait:метка), событие с которой
 *  ещё не пришло, открытый тикет и число книги: тикет числа закрывает книга, когда число в цели, — пока он открыт, он ждёт её снимка. Одно правило и такту
 *  («держишь, и он ничего не ждёт»), и панели («чего ждёт»). Ответ — ссылки по номеру тикета. */
async function waiting(d: Db, project: string, def: WorkshopDef, held: { n: number; links: string }[]): Promise<Map<number, string[]>> {
  if (!held.length) return new Map();
  const [facts, open, events, answers] = await d.batch([
    ["SELECT n, link FROM facts WHERE n IN (SELECT value FROM json_each(?))", JSON.stringify(held.map((t) => t.n))],
    ["SELECT n FROM tickets WHERE state <> 'closed'"],
    // событие, пришедшее раньше ссылки: его не получил ни один тикет — ссылку, положенную позже, оно закрывает. Событие, которое тикеты
    // получили (факт у каждого), израсходовано: новая ссылка с той же меткой ждёт следующего
    ["SELECT link FROM came c WHERE NOT EXISTS (SELECT 1 FROM facts f WHERE f.link = c.link AND f.at >= c.at)"],
    ["SELECT n, name, word, text FROM answers WHERE n IN (SELECT value FROM json_each(?))", JSON.stringify(held.map((t) => t.n))],
  ]);
  const lastOf = new Map((answers as unknown as { n: number; name: string; word: string; text: string }[]).map((a) => [`${a.n} ${a.name}`, a]));
  const came = new Set((events as unknown as { link: string }[]).map((e) => e.link));
  const decided = new Set((facts as unknown as { n: number; link: string }[]).map((f) => `${f.n} ${f.link}`));
  // открытый тикет из ссылок — ожидание, кто бы на кого ни ссылался: кольцо ожиданий не пускает запись ссылки (ringless)
  const alive = new Set((open as unknown as { n: number }[]).map((t) => idOf(project, t.n)));
  return new Map(held.map((t) => [t.n, (JSON.parse(t.links) as string[]).flatMap((l) => {
    // проверка с расписанием: тикет ждёт её ответа, пока она не спрошена или отвечает «рано»; «нет» и сбой запуска — не ожидание: дело за держателем
    if (l.startsWith(checkLink(""))) {
      const name = l.slice(checkLink("").length), a = lastOf.get(`${t.n} ${name}`);
      return !def.checks[name]?.every || (a && a.word !== "early") ? [] : [a ? `${l} — рано${a.text ? `: ${a.text}` : ""}` : l];
    }
    return holds(t, l) ? [l] : [];
  })]));
  function holds(t: { n: number }, l: string): boolean {
    const pr = prOf(l);
    if (pr) return !decided.has(`${t.n} ${pr}`);
    if (l.startsWith(waitLink(""))) return !decided.has(`${t.n} ${l}`) && !came.has(l);
    // число, убранное из определения, книга уже не снимет: ссылка на него не держит
    if (l.startsWith(numberLink(""))) return !!def.numbers[l.slice(numberLink("").length)];
    return alive.has(l);
  }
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
  const head = idOf(project, 0).slice(0, -1), ns = links.filter((l) => l.startsWith(head) && /^[1-9]\d*$/.test(l.slice(head.length))).map((l) => Number(l.slice(head.length)));
  if (!ns.length) return undefined;
  const rows = await d.all<Pick<Stored, "n" | "state" | "outcome" | "links">>("SELECT n, state, outcome, links FROM tickets WHERE n IN (SELECT value FROM json_each(?)) ORDER BY n", JSON.stringify(ns));
  const open = rows.filter((t) => t.state !== "closed");
  const waits = await waiting(d, project, (await applied(env, fleet, project)).def, open), rounds = await roundsOf(d, open.map((t) => t.n));
  const count: WsPieces = {};
  for (const t of rows) {
    const k = t.state === "closed" ? t.outcome! : pileOf({ state: t.state, waits: waits.get(t.n) });
    count[k] = (count[k] ?? 0) + 1;
  }
  const round = open.filter((t) => rounds.get(t.n)).map((t) => idOf(project, t.n));
  return { ...count, ...(round.length ? { round } : {}) };
}

/** Запуск проверки проекта о тикете: команда определения на своей машине, с номером тикета и позывным держателя. Один запуск и «сделано»
 *  держателя, и проходу по расписанию. Ответ — итог запуска и непустые строки вывода; машина не ответила — why. */
async function ran(w: Pick<Outside, "platform">, fleet: string, trace: string, project: string, c: CheckDef, n: number, holder: string): Promise<{ why: string } | { got: { state: string; code?: number }; out: string[] }> {
  const cmd = { ...c, run: fill(c.run, { id: idOf(project, n), holder }) };
  const r = await ask(w, fleet, trace, WORKSHOP, { type: "shell.run", ...checkRun(cmd) });
  if (!r.ok) return { why: r.why };
  const got = r.result as { state: string; code?: number; out?: string };
  return { got, out: (got.out ?? "").trim().split("\n").map((l) => l.trim()).filter(Boolean) };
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
/** Ссылка, замыкающая кольцо ожиданий, — отказ: тикеты кольца ждали бы друг друга вечно. Путь идёт по ссылкам открытых тикетов от новой
 *  ссылки; вернулся в сам тикет — кольцо, и ссылка на себя тоже. Отказ называет путь и оба выхода. gone — тикет, который этим же действием
 *  закрывается (дубль при слиянии): через него путь не идёт. */
async function ringless(d: Db, project: string, self: number, links: string[], gone?: number): Promise<void> {
  const me = idOf(project, self);
  const open = new Map((await d.all<{ n: number; links: string }>("SELECT n, links FROM tickets WHERE state <> 'closed'")).filter((t) => t.n !== gone).map((t) => [idOf(project, t.n), JSON.parse(t.links) as string[]]));
  for (const first of links) {
    const seen = new Set<string>();
    const walk = (at: string, path: string[]): string[] | null => {
      if (at === me) return path;
      if (seen.has(at)) return null;
      seen.add(at);
      for (const next of open.get(at) ?? []) {
        const found = walk(next, [...path, next]);
        if (found) return found;
      }
      return null;
    };
    const path = walk(first, [me, first]);
    if (path) throw new Refusal("bad_input", `ссылка ${first} замыкает кольцо ожиданий: ${path.join(" → ")} — тикеты ждали бы друг друга вечно. Справку о тикете пиши в часть для машин (machine), а не в ссылки; нужно именно это ожидание — сними встречную ссылку: do "add", ticket "${path[path.length - 2]}", unlink ["${me}"]`);
  }
}

/** Ссылки при записи: тикет проекта и запрос на слияние должны существовать; кольца ожиданий ссылка не замыкает.
 *  Запрос читается у GitHub в момент записи; GitHub не ответил о репозитории — ссылка принята: это видно в отказе «сделано». */
async function vetted(ctx: Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "trace">, d: Db, project: string, self: number | null, links: string[], gone?: number): Promise<void> {
  const bad = (why: string) => new Refusal("bad_input", why);
  for (const l of links) {
    const m = /^(.+)-w([1-9]\d*)$/.exec(l), pr = prOf(l)?.split("#");
    if (m && m[1] === project) {
      if (!(await d.first("SELECT n FROM tickets WHERE n = ?", Number(m[2])))) throw bad(`тикета ${l} нет`);
    }
    if (pr) await merged(ctx, pr[0]!, Number(pr[1])).catch((e: unknown) => { if (!(e instanceof Refusal)) throw e; if (e.word === "no_pr") throw bad(`ссылка ${l}: ${e.why}`); });
  }
  if (self !== null) await ringless(d, project, self, links, gone);
}

async function proof(ctx: Pick<Ctx, "env" | "fleet" | "fetch" | "platform" | "trace">, d: Db, project: string, def: WorkshopDef, t: Stored, mine: boolean, holder: string): Promise<string> {
  const no = (why: string) => new Refusal("no_fact", `${why}. «Сделано» принимается только с фактом: слитый запрос на слияние из links (строку «слит» напишет система) — когда тикет больше ничего не ждёт и не несёт числа; закрытые тикеты из links — все закрыты и хотя бы один «сделано»; число книги в цели (links: number:имя — закроет книга метрик); проверка проекта ответила «да» (links: check:имя из определения); человек. Допиши, что сделано (do: "add"), и перенеси тикет на доску человека (do: "move") либо свяжи его с тикетом или числом книги (links)`);
  const links = JSON.parse(t.links) as string[];
  const number = links.find((l) => l.startsWith(numberLink("")) && def.numbers[l.slice(numberLink("").length)]);
  const book = () => no(`тикет числа ${number} закрывает книга метрик, когда число в цели`);
  if (!mine) throw number ? book() : no(`тикет ${idOf(project, t.n)} ты не держишь: «сделано» от сессии — только его держателю`);
  if (number) throw book();
  const waits: string[] = [];
  // ответа проверки «сделано» не ждёт: держатель спрашивает её сам, этим же действием
  for (const l of (await waiting(d, project, def, [t])).get(t.n)!.filter((l) => !l.startsWith(checkLink("")))) {
    const pr = prOf(l), at = pr?.split("#");
    // GitHub не ответил о запросе (приложение не допущено к репозиторию, запроса нет) — тикет ждёт его дальше, причина — в отказе
    const is = at ? await merged(ctx, at[0]!, Number(at[1])).catch((e: unknown) => { if (e instanceof Refusal) return e.why ?? e.word; throw e; }) : false;
    if (is === true) await d.batch([["INSERT INTO facts (n, link, word, at) VALUES (?1, ?2, 'merged', ?3) ON CONFLICT (n, link) DO UPDATE SET word = 'merged', at = ?3", t.n, pr!, Date.now()]]);
    else waits.push(is ? `${l} (${is})` : l);
  }
  if (waits.length) throw no(`тикет ждёт ${waits.join(", ")}: запрос на слияние без исхода, ожидание события и открытый тикет «сделано» держат`);
  // каждая проверка из ссылок — названное условие: идут по порядку ссылок, первое «нет» — отказ
  const passed: string[] = [];
  for (const check of [...new Set(links.filter((l) => l.startsWith(checkLink(""))).map((l) => l.slice(checkLink("").length)))]) {
    const c = def.checks[check];
    if (!c) throw no(`проверки ${check} в определении мастерской нет${Object.keys(def.checks).length ? `: есть ${Object.keys(def.checks).join(", ")}` : ""}`);
    const r = await ran(ctx, ctx.fleet, ctx.trace, project, c, t.n, holder);
    if ("why" in r) throw no(`проверка «${c.title}» не запущена: ${r.why}`);
    const { got, out } = r;
    if (got.state !== "done" || got.code !== 0)
      throw no(`проверка «${c.title}» ответила «нет» — ${got.state === "timeout" ? `не уложилась в ${c.for}` : got.state === "failed" || got.state === "done" ? `код ${got.code}` : got.state}${out.length ? `: ${out.slice(0, CHECK_LINES).map((l) => cut(l)).join(" · ")}` : ""}`);
    passed.push(`проверка «${c.title}» прошла${out.length ? `: ${cut(out[0]!)}` : ""}`);
  }
  if (passed.length) return passed.join("; ");
  const pr = await d.first<{ link: string }>("SELECT link FROM facts WHERE n = ? AND word = 'merged' ORDER BY at DESC", t.n);
  if (pr) return `запрос ${pr.link} слит`;
  const ns = [...new Set(links.flatMap((l) => { const m = /^(.+)-w([1-9]\d*)$/.exec(l); return m && m[1] === project && Number(m[2]) !== t.n ? [Number(m[2])] : []; }))];
  const refs = ns.length ? await d.all<Pick<Stored, "n" | "outcome">>("SELECT n, outcome FROM tickets WHERE n IN (SELECT value FROM json_each(?)) ORDER BY n", JSON.stringify(ns)) : [];
  if (refs.some((r) => r.outcome === "done")) return `тикеты из ссылок закрыты: ${refs.map((r) => `${idOf(project, r.n)} — ${OUTCOME[r.outcome!]}`).join(", ")}`;
  throw no(refs.length ? `среди тикетов из ссылок (${refs.map((r) => idOf(project, r.n)).join(", ")}) нет закрытого «сделано»` : "факта у тикета нет");
}
/** Сколько первых строк вывода проверки, ответившей «нет», идёт в отказ. */
const CHECK_LINES = 5;
/** Предел ожидания тикета: ждёт ссылку и не менялся дольше — такт называет его держателю. Сутки: запрос на слияние и событие проекта
 *  приходят за часы; дольше — ожидание пора проверить. */
const WAIT_MS = 24 * 3_600_000;
/** Тикеты, которые работник держит и которые ничего не ждут. Свободному работнику с таким тикетом такт напоминает о нём. */
async function stalled(d: Db, project: string, def: WorkshopDef, serial: string): Promise<{ lines: string[]; marks: Op[] }> {
  const held = await d.all<{ n: number; title: string; links: string; moved: number }>(
    "SELECT n, title, links, moved FROM tickets t WHERE state = 'taken' AND holder = ? AND NOT EXISTS (SELECT 1 FROM reminded r WHERE r.n = t.n AND r.moved = t.moved)", serial);
  const waits = await waiting(d, project, def, held), now = Date.now();
  // ожидание без предела держало бы тикет молча: тикет, который ждёт и не менялся дольше предела, такт называет держателю
  // тикет, чья проверка по расписанию отвечает «рано», ждёт её, сколько бы ни шло: её спрашивает система, срок ожидания к нему не применяется
  const asked = (t: { n: number }) => waits.get(t.n)!.some((l) => l.startsWith(checkLink("")));
  const idle = held.filter((t) => !waits.get(t.n)!.length), long = held.filter((t) => waits.get(t.n)!.length && !asked(t) && now - t.moved > WAIT_MS);
  // одно напоминание до нового события в тикете: отметка ложится вместе с побудкой
  const tell = (t: (typeof held)[number]) => waits.get(t.n)!.length
    ? `— держишь ${idOf(project, t.n)} «${t.title}», он ждёт ${waits.get(t.n)!.join(", ")} дольше ${WAIT_MS / 3_600_000} ч: проверь, придёт ли это; не придёт — сними ссылку (unlink) или отдай на доску (give)`
    : `— держишь ${idOf(project, t.n)} «${t.title}», и он ничего не ждёт: продолжи, отдай на доску (give) или допиши в links, чего ждёшь`;
  return { marks: [...idle, ...long].map((t): Op => ["INSERT INTO reminded (n, moved) VALUES (?1, ?2) ON CONFLICT (n) DO UPDATE SET moved = ?2", t.n, t.moved]), lines: [...idle, ...long].map(tell) };
}

/** Заявка на строки работника: отметка его «сказано» — с was на now, если она всё ещё was. Ответ — взята ли. */
async function claimed(d: Db, c: Claim): Promise<boolean> {
  const [got] = await d.batch([[
    "INSERT INTO seen (who, line, ticket) VALUES (?1, ?2, ?3) ON CONFLICT (who) DO UPDATE SET line = ?2, ticket = ?3 WHERE seen.line = ?4 AND seen.ticket = ?5 RETURNING who",
    c.who, c.now.line, c.now.ticket, c.was.line, c.was.ticket,
  ]]);
  // отметка уже не was — её сдвинула соседняя побудка: строка не вернулась, заявка не взята
  return got!.length > 0;
}
/** Сколько раз побудка собирает сводку заново, проиграв заявку: соперник — другая побудка тому же работнику в тот же миг. */
const CLAIM_TRIES = 3;

/** Побудка работника и сессии вне ролей: строки сводки — одним запросом его машине. Отметка работника «сказано» взята заявкой до
 *  отправки (claim); ушла — ложатся остальные отметки, в историю флота — строка «wake». Машина отказала — заявка возвращается: новое
 *  останется новым для следующей побудки. Позывной занят чужой сессией — запроса машине нет: она адресует побудку по имени и отдала бы
 *  текст чужой сессии. Ответ — причина отказа или ничего. */
async function wake(env: Env, w: Outside, fleet: string, project: string, me: Worker, lines: string[], marks: Op[], claim: Claim, source: string, trace: string): Promise<string | undefined> {
  const data = { project, ...(me.role ? { role: me.role } : {}), worker: me.callsign, source, lines: lines.length };
  const back: Op = ["UPDATE seen SET line = ?, ticket = ? WHERE who = ? AND line = ? AND ticket = ?", claim.was.line, claim.was.ticket, claim.who, claim.now.line, claim.now.ticket];
  // пауза сверяется у самой отправки: такт, раздача после снятия и проход, начатые до паузы, побудок на паузе не доделывают — заявка
  // возвращается, ждущие строки остаются ждать, новое остаётся новым
  if (await paused(env, fleet, project)) return void (await db(env, fleet, project).batch([back])), PAUSED;
  // документ роли — с точным именем её модели: по нему машина откроет работника, а живого переведёт на эту модель. Точного имени нет —
  // побудка уходит без документа: живой работник будится как есть, причина — в журнале
  let spec: Spec | undefined;
  if (me.open && !me.taken) {
    const x = await (me.open.model ??= exact(me.open.r, catalogs(env, w, fleet)));
    if ("model" in x) spec = openSpec(me.name, project, { ...me.open.r, model: x.model });
    else w.log.warn("побудка без документа роли: точного имени её модели нет", { module: NAME, fleet, project, role: me.role, callsign: me.callsign, why: x.why });
  }
  const r = me.taken ? { ok: false as const, why: me.taken } : await ask(w, fleet, trace, WORKSHOP, { type: "role.wake", to: me.at, name: me.name, ...(spec ? { spec } : {}), text: lines.join("\n") });
  if (!r.ok) {
    await db(env, fleet, project).batch([back]);
    w.log.warn("сессия не разбужена", { module: NAME, fleet, project, role: me.role, callsign: me.callsign, why: r.why });
    await history(env, w, fleet, { msg: "wake", kind: "failed", who: me.callsign, text: r.why, data });
    return r.why;
  }
  if (marks.length) await db(env, fleet, project).batch(marks);
  await history(env, w, fleet, { msg: "wake", kind: source, who: me.callsign, text: lines.join("\n"), data: { ...data, ...((r.result as { queued?: boolean } | undefined)?.queued ? { queued: true } : {}) } });
  return undefined;
}

/** Причина, по которой побудка не ушла: мастерская на паузе. Событие такой побудки кладёт ждать тот, кто её просил. */
const PAUSED = "мастерская на паузе";
type Roused = { to?: string; failed?: string };
/** Сводка одному: событие, числа условий роли вне цели и новое на досках роли (boards) и новые строки его тикетов. Сказать нечего —
 *  побудки нет. Ответ — кого разбудили. */
async function tell(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, me: Worker, o: { source: string; events: string[]; boards: boolean; trace: string }): Promise<Roused> {
  const d = db(env, fleet, project);
  for (let n = 0; n < CLAIM_TRIES; n++) {
    const news = await digest(d, project, def, me, o.boards);
    const lines = [...o.events, ...news.numbers, ...news.own, ...news.board];
    if (!lines.length) return {};
    // заявку взяла соседняя побудка — её сводка эти строки уже несёт: собрать заново то, чего она не несёт
    if (!(await claimed(d, news.claim))) continue;
    const failed = await wake(env, w, fleet, project, me, lines, news.marks, news.claim, o.source, o.trace);
    return failed ? { failed } : { to: me.callsign };
  }
  w.log.warn("сессия не разбужена: заявку на её строки трижды взяла соседняя побудка", { module: NAME, fleet, project, role: me.role, callsign: me.callsign, source: o.source });
  return { failed: "заявка занята" };
}
/** Событие ждёт: whose — роль (строкой до её ближайшей побудки с досками) либо номер сессии работника, названного по имени (до его
 *  ближайшей побудки: коллеге по роли чужой стук не приходит); отправки машине нет. */
const hold = async (d: Db, whose: string, events: string[]): Promise<void> =>
  void (events.length && (await d.batch(events.map((text): Op => ["INSERT INTO pending (role, key, text) VALUES (?, ?, ?)", whose, EVENT + newId("e"), text]))));
/** Названному по имени — держателю тикета, просившей разбудить: занятому — только событие и строки его тикетов: новое на досках
 *  остаётся свободному работнику роли, отметка роли не двигается. Остановленному работнику роли машине ничего не уходит: событие ждёт
 *  его самого, строки его тикетов остаются для него новыми — их скажет первая побудка после его запуска. */
async function named(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, me: Worker, o: { source: string; events: string[]; trace: string }): Promise<Roused> {
  // пауза мастерской — так же: машине ничего не уходит, событие ждёт названного, отметки сказанного не двигаются.
  // У работника роли без сессии (убрана) номера нет: его событие ждёт под ролью — на паузе машина не открывает и его
  const d = db(env, fleet, project), whose = me.row?.serial ?? me.role;
  const wait = async (): Promise<Roused> => (await hold(d, whose!, o.events), { to: me.callsign });
  if (whose && ((me.role && stopped(me)) || (await paused(env, fleet, project)))) return wait();
  const r = await tell(env, w, fleet, project, def, me, { ...o, boards: free(me) });
  // пауза встала, пока собиралась сводка: событие ждёт так же
  return r.failed === PAUSED && whose ? wait() : r;
}
/** Событие будит роль: работник — названный (стук себе) либо один свободный, из свободных — держащий меньше тикетов. */
async function rouse(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, role: string, o: { source: string; events: string[]; to?: string; sessions: SessionRow[]; trace: string }): Promise<Roused> {
  const workers = workersOf(project, role, def.roles[role]!, o.sessions);
  const me = workers.find((x) => x.callsign === o.to);
  if (me) return named(env, w, fleet, project, def, me, o);
  const to = pick(await byLoad(db(env, fleet, project), workers));
  // все живые работники роли с человеком: побудки роли ждут его слова «дальше сама» — событие копится. Названного по имени — держателя тикета — это не касается
  // выбран остановленный — живых работников у роли нет: событие ждёт запуска так же
  // пауза мастерской — так же: событие ждёт роль до снятия
  if (withHuman(to) || stopped(to) || (await paused(env, fleet, project))) {
    // заняты все — событие ждёт, как ждёт конца хода: строкой роли до её ближайшей побудки после слов «дальше сама»; отправки машине нет
    await hold(db(env, fleet, project), role, o.events);
    return { to: to.callsign };
  }
  const r = await tell(env, w, fleet, project, def, to, { ...o, boards: true });
  // пауза встала, пока собиралась сводка: событие ждёт роль
  if (r.failed === PAUSED) await hold(db(env, fleet, project), role, o.events);
  return r.failed === PAUSED ? { to: to.callsign } : r;
}
/** Строка службы в тикете будит его держателя — правило одно, здесь: держатель — сессия своего проекта, работник роли или вне ролей;
 *  строка придёт ему сводкой как новая строка его тикета, events — то, чего в тикете уже не прочесть (тикет закрыт). Событие запроса
 *  на слияние (pr) работника будит, только если его роль назвала этот будильник; у сессии вне ролей выбора нет — её будит. Человека,
 *  чужую сессию и ушедшую не будят. Ответ — держателю сказано: событие его, роли о нём не говорят. */
async function toHolder(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, o: { holder: string | null | undefined; source: string; events: string[]; pr?: boolean; sessions: SessionRow[]; trace: string }): Promise<boolean> {
  const me = workerOf(project, def, o.sessions, o.holder ? o.sessions.find((s) => s.serial === o.holder) : undefined);
  if (!me) return false;
  if (!(o.pr && me.role && !def.roles[me.role]!.wake?.pr)) await named(env, w, fleet, project, def, me, o);
  return true;
}

/** Определение проекта — и соседу по службам, в момент вопроса: что применено, откуда и с какого коммита. Не применено — null;
 *  прежней формы — отказ old_workshop. */
export async function definition(env: Env, fleet: string, project: string): Promise<{ def: WorkshopDef; repo: string; commit: string } | null> {
  const got = await saved(env, fleet, project);
  return got ? { def: got.def, repo: got.row.repo, commit: got.row.sha } : null;
}
/** Применённое определение проекта; не применено — null. */
const defOf = async (env: Env, fleet: string, project: string): Promise<WorkshopDef | null> => (await saved(env, fleet, project))?.def ?? null;

/** Слово соседа перед применением определения: файл проверен, запись ещё не сделана. from — репозиторий, папка определения в нём
 *  (в корне — пустая) и коммит. Сосед заводит своё по новому определению; его отказ — определение не принято, действует прежнее. */
export type Applying = (ctx: Ctx, project: string, def: WorkshopDef, from: { repo: string; folder: string; commit: string }) => Promise<void>;
const APPLYING: Applying[] = [];
export const onApply = (run: Applying): void => void APPLYING.push(run);

// такт роли: без модели. Каждому свободному работнику — тикеты, которые он держит и которые ничего не ждут. Новое на досках роли — по
// работнику на новый свободный тикет, от менее занятого: очередного будят, пока новых тикетов в его списке больше, чем уже разбужено
// ради досок; каждому — весь список. Кого доски не разбудили, отметку о тикетах не двигает: кусок остался свободным — услышит следующим
// тактом. Ждущие строки чисел роли — первому. Сказать нечего — такт тихий: ни запроса машине, ни хода модели; число вне цели само такт не будит
on(TICK, async (env, fleet, input, w) => {
  const { project, role } = input as { project: string; role: string };
  let def: WorkshopDef | null;
  try {
    def = await defOf(env, fleet, project);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return w.log.warn("такт роли не прошёл", { module: NAME, fleet, project, role, ...errFields(e) });
  }
  if (!def?.roles[role]) return w.log.warn("роли такта нет в определении мастерской", { module: NAME, fleet, project, role });
  if (await paused(env, fleet, project)) return;
  await tick(env, w, fleet, project, def, role, newId("t"));
});
async function tick(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, role: string, trace: string, o: { heldOnly?: boolean } = {}): Promise<void> {
  const d = db(env, fleet, project);
  let told = 0;
  const sessions = await crew(env, w, fleet, project, trace);
  // сессию убрали — события, ждавшие её по имени, сняты: адресата нет
  // под номером сессии ждёт только названный по имени: номер — «s-» и UUID, роль с именем на «s-» под этот вид не подходит
  await d.run(`DELETE FROM pending WHERE role GLOB '${SERIAL_GLOB}' AND role NOT IN (SELECT value FROM json_each(?))`, JSON.stringify(sessions.flatMap((x) => (x.serial ? [x.serial] : []))));
  for (const me of (await byLoad(d, workersOf(project, role, def.roles[role]!, sessions))).filter(free)) {
    const all = await digest(d, project, def, me, true);
    // роль без такта будят только её события: на снятии паузы ей говорят ждавшее, а новое на досках без стука — нет
    if (o.heldOnly && !all.held) continue;
    const news = !told || all.fresh > told || all.held ? all : await digest(d, project, def, me, false);
    const idle = me.row?.serial ? await stalled(d, project, def, me.row.serial) : { lines: [], marks: [] };
    // ждущее событие роли будит и без нового на досках: оно ждало, пока работники были с человеком
    if (!idle.lines.length && !news.board.length && !news.held) continue;
    // заявку на строки работника взяла соседняя побудка: такт его не будит — следующий скажет, что останется
    if (!(await claimed(d, news.claim))) continue;
    if (!(await wake(env, w, fleet, project, me, [...idle.lines, ...news.numbers, ...news.own, ...news.board], [...news.marks, ...idle.marks], news.claim, "tick", trace)) && news.board.length) told++;
  }
}
/** Пауза снята: накопленное сказано. Такт каждой роли раздаёт новое на досках и ждавшие события свободным работникам; потом каждой
 *  неостановленной сессии проекта — новые строки её тикетов и события, ждавшие её по имени. Числа и проверки идут со своего срока. */
async function resumed(env: Env, w: Outside, fleet: string, project: string, trace: string): Promise<void> {
  const def = await defOf(env, fleet, project);
  if (!def) return;
  for (const [role, r] of Object.entries(def.roles)) await tick(env, w, fleet, project, def, role, trace, { heldOnly: !r.wake?.every });
  const sessions = await sessionsOf(w, fleet);
  for (const row of sessions) {
    const me = workerOf(project, def, sessions, row);
    if (me && alive(me)) await tell(env, w, fleet, project, def, me, { source: "resume", events: [], boards: false, trace });
  }
}

// проход проверки с расписанием: без модели. Каждый открытый тикет со ссылкой на проверку спрашивается её командой. «Рано» — запись ответа,
// ни строки, ни побудки: ждать игру — дело системы. «Да» — тикет закрыт «сделано» с фактом проверки, если больше ничего не ждёт. «Нет» сразу
// после «рано» — круг: строка службы в тикет и одна побудка держателю; сбой запуска между ними ответом не считается; «нет» за «нет» — молча:
// момент правки знает скрипт, после неё он отвечает «рано». Чисел, порогов и отыгрыша система не хранит — их держит скрипт проекта по номеру тикета
on(CHECK, async (env, fleet, input, w) => {
  const { project, check } = input as { project: string; check: string };
  let def: WorkshopDef | null;
  try {
    def = await defOf(env, fleet, project);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return w.log.warn("проход проверки не прошёл", { module: NAME, fleet, project, check, ...errFields(e) });
  }
  const c = def?.checks[check];
  if (def && (await paused(env, fleet, project))) return;
  if (!def || !c?.every) return w.log.warn("проверки с расписанием нет в определении мастерской", { module: NAME, fleet, project, check });
  const d = db(env, fleet, project), link = checkLink(check), trace = newId("t");
  const open = await d.all<Stored>("SELECT * FROM tickets WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) ORDER BY n", link);
  if (!open.length) return;
  const sessions = await crew(env, w, fleet, project, trace);
  for (const t of open) {
    const id = idOf(project, t.n), r = await ran(w, fleet, trace, project, c, t.n, t.holder ? holderName(t.holder, sessions) : "");
    const was = await d.first<{ word: string; rounds: number }>("SELECT word, rounds FROM answers WHERE n = ? AND name = ?", t.n, check);
    // незапущенная проверка не ответила: «рано» до неё остаётся последним ответом
    const early = was?.word === "early" || was?.word === "lost";
    const word = "why" in r ? (early ? "lost" : "failed") : r.got.state === "done" && r.got.code === 0 ? "yes" : r.got.code === CHECK_EARLY ? "early" : "no";
    const text = cut("why" in r ? r.why : r.out[0] ?? (r.got.state === "timeout" ? `не уложилась в ${c.for}` : ""));
    const round = word === "no" && early, rounds = (was?.rounds ?? 0) + (round ? 1 : 0), now = Date.now(), rev = newId("w");
    const answer: Op = ["INSERT INTO answers (n, name, word, text, at, rounds) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT (n, name) DO UPDATE SET word = ?3, text = ?4, at = ?5, rounds = ?6", t.n, check, word, text, now, rounds];
    if ("why" in r) w.log.warn("проверка тикета не запущена", { module: NAME, fleet, project, check, ticket: id, why: r.why });
    if (word === "yes") {
      // «да» закрывает, когда тикет больше ничего не ждёт; другая проверка из ссылок — названное условие: без её «да» тикет открыт
      const others = (JSON.parse(t.links) as string[]).filter((l) => l.startsWith(checkLink("")) && l !== link).map((l) => l.slice(checkLink("").length));
      const yes = new Set((await d.all<{ name: string }>("SELECT name FROM answers WHERE n = ? AND word = 'yes'", t.n)).map((a) => a.name));
      const number = (JSON.parse(t.links) as string[]).some((l) => l.startsWith(numberLink("")) && def.numbers[l.slice(numberLink("").length)]);
      const holds = number || (await waiting(d, project, def, [t])).get(t.n)!.some((l) => !l.startsWith(link)) || others.some((o) => !yes.has(o));
      if (holds) { await d.batch([answer]); continue; }
      const fact = `проверка «${c.title}» прошла${text ? `: ${text}` : ""}`;
      const [done] = await d.batch([
        ["UPDATE tickets SET state = 'closed', holder = NULL, outcome = 'done', fact = ?, moved = ?, rev = ? WHERE n = ? AND rev = ? RETURNING n", fact, now, rev, t.n, t.rev],
        ["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 1 FROM tickets WHERE rev = ?", now, WORKSHOP, `закрыл: ${OUTCOME.done} — ${fact}`, rev],
        ["DELETE FROM answers WHERE n = ? AND EXISTS (SELECT 1 FROM tickets WHERE rev = ?)", t.n, rev],
      ]);
      // тикет сменился, пока шла команда: следующий проход спросит снова
      if (!done!.length) continue;
      await said(w, fleet, trace);
      await history(env, w, fleet, { msg: "ticket", kind: "close", who: WORKSHOP, text: fact, data: { ticket: id, project, board: t.board, state: "closed", by: WORKSHOP, outcome: "done", fact, check } });
      await toHolder(env, w, fleet, project, def, { holder: t.holder, source: "check", events: [`— твой ${id} «${t.title}» закрыт: ${OUTCOME.done} — ${fact}`], sessions, trace });
      await linked(env, w, fleet, project, def, { links: [id], text: `тикет ${id} «${cut(t.title, 60)}» закрыт: ${OUTCOME.done} — ${cut(fact)}`, source: "check", by: WORKSHOP, trace });
      continue;
    }
    if (!round) { await d.batch([answer]); continue; }
    const line = `круг ${rounds} не держит${text ? `: ${text}` : ""}`;
    // как закрытие: строка, счёт круга и побудка — только если тикет не менялся, пока шла команда (отдан, взят другим, ссылка снята);
    // сменился — ничего не пишется, прежний ответ «рано» на месте: следующий проход спросит снова
    const [moved] = await d.batch([
      ["UPDATE tickets SET moved = ?, rev = ? WHERE n = ? AND rev = ? RETURNING n", now, rev, t.n, t.rev],
      ["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 1 FROM tickets WHERE rev = ?", now, WORKSHOP, line, rev],
      ["INSERT INTO answers (n, name, word, text, at, rounds) SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM tickets WHERE rev = ?7) ON CONFLICT (n, name) DO UPDATE SET word = ?3, text = ?4, at = ?5, rounds = ?6", t.n, check, word, text, now, rounds, rev],
    ]);
    if (!moved!.length) continue;
    await said(w, fleet, trace);
    // круг — событие истории: по нему считается, сколько правок мера назвала «не держит»
    await history(env, w, fleet, { msg: "ticket", kind: "round", who: WORKSHOP, text: line, data: { ticket: id, project, board: t.board, state: t.state, by: WORKSHOP, check, round: rounds, text, ...(t.holder ? { holder: t.holder } : {}), ...hot(t) } });
    await toHolder(env, w, fleet, project, def, { holder: t.holder, source: "check", events: [], sessions, trace });
  }
});

/** Стук: кто, кому и о чём. to — позывной сессии, которой он назван: стук себе; без role — себе от сессии вне ролей. */
/** mark — ссылка-ожидание срока в тикете того, кто стучит себе: в срок стук — её событие, а не побудка мимо тикета */
type Knock = { project: string; role?: string; by: string; text: string; ticket?: string; to?: string; mark?: string };
/** Стук дошёл до роли: работник — названный, держатель названного тикета из этой роли либо свободный. Роли больше нет — отказ словом. */
async function knocked(env: Env, w: Outside, fleet: string, k: Knock, trace: string): Promise<string> {
  const def = await defOf(env, fleet, k.project);
  const line = k.to === k.by ? `— ты просила разбудить: ${k.text}` : `— стук от ${k.by}${k.ticket ? ` о ${k.ticket}` : ""}: ${k.text}`;
  if (def && !k.role) {
    // «разбуди меня» сессии вне ролей: её будят по имени; сессии уже нет в проекте — отказ словом
    const sessions = await sessionsOf(w, fleet), me = workerOf(k.project, def, sessions, sessions.find((s) => s.callsign === k.to));
    const r: Roused = me ? await named(env, w, fleet, k.project, def, me, { source: "knock", events: [line], trace }) : { failed: `сессии ${k.to} в проекте ${k.project} нет` };
    if (!r.to) throw new Refusal("not_woken", `сессия ${k.to} не разбужена: ${r.failed}`);
    return r.to;
  }
  if (!k.role || !def?.roles[k.role]) throw new Refusal("no_role", `роли ${k.role} нет в определении мастерской проекта ${k.project}${def ? `; есть: ${Object.keys(def.roles).join(", ") || "ролей нет"}` : ""}`);
  const sessions = await sessionsOf(w, fleet);
  let to = k.to;
  if (!to && k.ticket) {
    const holder = (await db(env, fleet, k.project).first<{ holder: string | null }>("SELECT holder FROM tickets WHERE n = ? AND state = 'taken'", parse(k.ticket).n))?.holder;
    const row = sessions.find((s) => s.serial === holder);
    if (roleIn(def, k.project, row) === k.role) to = row!.callsign;
  }
  const r = await rouse(env, w, fleet, k.project, def, k.role, { source: "knock", events: [line], to, sessions, trace });
  if (!r.to) throw new Refusal("not_woken", `работник роли ${k.role} не разбужен: ${r.failed}`);
  return r.to;
}
// отложенный стук дождался срока; роли уже нет или машина отказала — строка журнала
on(KNOCK, async (env, fleet, input, w) => {
  const k = input as Knock;
  if (k.mark) {
    // ожидание срока: строка в тикет со ссылкой и побудка его держателя; ссылку сняли или тикет закрыт — событие ложится в никуда
    const def = await defOf(env, fleet, k.project);
    if (def) await linked(env, w, fleet, k.project, def, { links: [k.mark], text: `срок пришёл: ${k.text}`, source: "knock", trace: newId("t") });
    return;
  }
  await knocked(env, w, fleet, k, newId("t")).catch((e: unknown) => w.log.warn("отложенный стук не дошёл", { module: NAME, fleet, project: k.project, role: k.role, ...errFields(e) }));
});

/** Событие о ссылке — запросе на слияние или тикете: строка службы в каждый открытый тикет проекта с такой ссылкой; word — исход запроса,
 *  он ложится фактом. «Слит» договаривает строку по тому же правилу, что факт «сделано» (proof): тикет больше ничего не ждёт — зовёт
 *  закрыть; ждёт другую ссылку или несёт число — называет, что его держит. Держателя тикета будит эта строка: она придёт ему сводкой.
 *  Строку о закрытом тикете пишет тот, кто его закрыл (by): держателю, который закрыл сам, она не новость и его не будит.
 *  Ответ — номера тикетов. */
async function linked(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, o: { links: string[]; text: string; word?: "merged" | "closed"; source: string; pr?: boolean; /** чьё действие дало событие: строка — от него */ by?: string; trace: string }): Promise<string[]> {
  const d = db(env, fleet, project), now = Date.now(), by = o.by ?? WORKSHOP;
  const refs = new Set(o.links.map((l) => prOf(l) ?? l));
  const hit = (await d.all<Pick<Stored, "n" | "board" | "state" | "holder" | "links" | "urgent">>("SELECT n, board, state, holder, links, urgent FROM tickets WHERE state <> 'closed' AND links <> '[]'"))
    .flatMap((t) => { const got = (JSON.parse(t.links) as string[]).map((l) => prOf(l) ?? l).filter((l) => refs.has(l)); return got.slice(0, 1).map((link) => ({ ...t, link })); });
  // событие со ссылкой-ожиданием — её исход: тикет с ней больше не ждёт, и тот, куда её положат позже, тоже — второго события не будет.
  // Основанием «сделано» оно не служит
  const marks = [...refs].filter((l) => l.startsWith(waitLink("")));
  if (marks.length) await d.batch(marks.map((l): Op => ["INSERT INTO came (link, at) VALUES (?1, ?2) ON CONFLICT (link) DO UPDATE SET at = ?2", l, now]));
  if (!hit.length) return [];
  // чего тикет ждёт помимо этой ссылки: её исход ложится ниже тем же пакетом
  const waits = o.word === "merged" ? await waiting(d, project, def, hit) : null;
  const textOf = (t: (typeof hit)[number]) => {
    if (!waits) return o.text;
    const links = JSON.parse(t.links) as string[], number = links.find((l) => l.startsWith(numberLink("")) && def.numbers[l.slice(numberLink("").length)]), rest = waits.get(t.n)!.filter((l) => (prOf(l) ?? l) !== t.link);
    return `${o.text} — ${number ? `тикет числа ${number} закроет книга метрик, когда число в цели` : rest.length ? `тикет ещё ждёт ${rest.join(", ")}` : "тикет можно закрыть: сделано"}`;
  };
  await d.batch(hit.flatMap((t): Op[] => [
    ["INSERT INTO lines (n, at, by, text, sys) VALUES (?, ?, ?, ?, 1)", t.n, now, by, textOf(t)],
    ["UPDATE tickets SET moved = ?, rev = ? WHERE n = ?", now, newId("w"), t.n],
    ...(o.word ?? (t.link.startsWith(waitLink("")) ? "came" : undefined) ? [["INSERT INTO facts (n, link, word, at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (n, link) DO UPDATE SET word = ?3, at = ?4", t.n, t.link, o.word ?? "came", now] as Op] : []),
  ]));
  for (const t of hit)
    await history(env, w, fleet, { msg: "ticket", kind: "fact", who: by, text: textOf(t), data: { ticket: idOf(project, t.n), project, board: t.board, state: t.state, by, link: t.link, ...(t.holder ? { holder: t.holder } : {}), ...(o.word ? { word: o.word } : {}), ...hot(t) } });
  const sessions = await sessionsOf(w, fleet);
  // строка в тикете остаётся при любом ответе
  for (const holder of new Set(hit.map((t) => t.holder))) await toHolder(env, w, fleet, project, def, { holder, source: o.source, events: [], pr: o.pr, sessions, trace: o.trace });
  await said(w, fleet, o.trace);
  return hit.map((t) => idOf(project, t.n));
}

const PR_WORD = { merged: "слит", closed: "закрыт без слияния", changes: "ревью просит правок" };
/** Событие запроса на слияние от приложения GitHub флота: строка-факт в открытые тикеты мастерских флота со ссылкой на этот запрос и
 *  побудка их держателей. «Слит» и «закрыт» — исход: тикет запроса больше не ждёт. */
export async function prEvent(env: Env, w: Outside, fleet: string, e: PrEvent, trace: string): Promise<void> {
  for (const p of await projects(w, fleet)) {
    // определение прежней формы у одного проекта событие остальным не срывает
    const def = await defOf(env, fleet, p.id).catch((x: unknown) => {
      if (!(x instanceof Refusal)) throw x;
      w.log.warn("событие запроса на слияние не дошло до мастерской", { module: NAME, fleet, project: p.id, ...errFields(x) });
      return null;
    });
    if (!def) continue;
    const text = `запрос ${e.pr} ${PR_WORD[e.outcome]}${e.by ? ` (${e.by})` : ""}${e.text ? `: ${cut(e.text)}` : ""}`;
    await linked(env, w, fleet, p.id, def, { links: [e.pr], text, ...(e.outcome === "changes" ? {} : { word: e.outcome }), source: "pr", pr: true, trace });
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
  const role = hookRole(def, e.project, e.name);
  const first = cut(e.text.split("\n")[0]!.trim() || `событие ${e.name}`, WS_TITLE_MAX - 1);
  if (!e.key && e.links?.length) {
    const ids = await linked(env, w, fleet, e.project, def, { links: e.links, text: first, source: "hook", trace: e.trace });
    if (ids.length) return { id: ids[0] };
  }
  const board = def.roles[role]!.boards[0];
  if (!e.key || !board) {
    await rouse(env, w, fleet, e.project, def, role, { source: "hook", events: [`— событие ${e.name}: ${cut(e.text)}`], sessions: await sessionsOf(w, fleet), trace: e.trace });
    return {};
  }
  return { id: (await landed(env, w, fleet, e.project, def, { board, role, key: e.key, text: e.text, links: e.links, by: e.by, source: "hook", trace: e.trace })).id };
}

/** Событие работы автора — положена версия документа, выложен сайт — будит каждую роль, чей будильник work ему подходит: одна побудка
 *  свободному работнику, источник — вид события. Тикета нет и на доски ничего не ложится: проверяющий пишет строку в тикет автора или
 *  сообщение ему. Роль автора своей работой не будят. Мастерская не применена — событий нет. Событие идёт после записи работы: сбой
 *  (определение не прочлось, платформа не назвала сессии) запись не отменяет и ответом автору не становится — строка журнала; повторов нет. */
export async function worked(env: Env, w: Outside, fleet: string, e: { project: string; when: "doc" | "site"; author: string; text: string; kind?: string; asks?: boolean; trace: string }): Promise<void> {
  try {
    const def = await defOf(env, fleet, e.project);
    if (!def) return;
    const roles = Object.entries(def.roles).filter(([name, r]) => r.wake?.work?.some((f) => workFits(f, e)) && roleOf(def.roles, e.author) !== name);
    if (!roles.length) return;
    const sessions = await sessionsOf(w, fleet);
    for (const [role] of roles) await rouse(env, w, fleet, e.project, def, role, { source: e.when, events: [`— ${e.text} Автор: ${e.author}.`], sessions, trace: e.trace });
  } catch (x) {
    w.log.warn("событие работы автора не дошло", { module: NAME, fleet, project: e.project, when: e.when, text: e.text, by: e.author, ...errFields(x) });
  }
}

/** Часть тикета для людей, которую событию даёт сама служба: заголовок, суть и условие готовности — без путей и имён секций. */
export type People = { title: string; gist: string; ready: string };

/** Событие легло на доску тикетом по ключу: заголовок — из части для людей, а без неё первая строка текста; весь текст — часть для машин; пока тикет ключа открыт,
 *  повтор — строка со счётчиком в нём. Роль role будит новое на доске; тикет ключа уже держит сессия проекта — событие идёт ей строкой её
 *  тикета. Роль доску не смотрит (хозяин без неё в boards) — новое на ней сводка сама не назовёт: его называет строка события. */
async function landed(env: Env, w: Outside, fleet: string, project: string, def: WorkshopDef, o: { board: string; role?: string; key: string; text: string; people?: People; links?: string[]; by: string; source: string; trace: string }): Promise<{ id: string; again: boolean }> {
  const first = cut(o.people?.title ?? (o.text.split("\n")[0]!.trim() || `событие ${o.key}`), WS_TITLE_MAX - 1);
  const { t, again } = await keyed(db(env, fleet, project), project, o.key, { board: o.board, title: first, gist: o.people?.gist, ready: o.people?.ready, machine: o.text, links: o.links, by: o.by }, Date.now());
  const id = idOf(project, t.n);
  if (!again) await asked(env, w, fleet, project, def, t);
  await history(env, w, fleet, { msg: "ticket", kind: again ? "repeat" : "post", who: o.by, text: first, data: { ticket: id, project, board: t.board, state: t.state, by: o.by, key: o.key, count: t.count, ...(t.holder ? { holder: t.holder } : {}), ...hot(t) } });
  const sessions = await sessionsOf(w, fleet);
  if (!(await toHolder(env, w, fleet, project, def, { holder: t.holder, source: o.source, events: [], sessions, trace: o.trace })) && o.role) {
    const told = def.roles[o.role]!.boards.includes(t.board) ? [] : [`— ${again ? `повтор ${t.count} на доске` : "новый на доске"} «${def.boards[t.board]?.title ?? t.board}»: ${id} «${first}» — от ${o.by}`];
    // повтор события о свободном тикете роль не будит: о тикете ей уже сказано, счётчик придёт одной строкой с ближайшей побудкой.
    // Сказано ли — знает отметка работников роли (seen): первая побудка не дошла — отметка осталась прежней, и повтор будит. У роли,
    // которая доску не смотрит, тикеты доски в отметку не идут: её повтор не будит, как прежде
    const heard = again && (told.length > 0 || (await db(env, fleet, project).first(
      "SELECT 1 FROM seen WHERE ticket >= ? AND who IN (SELECT value FROM json_each(?))", t.n, JSON.stringify(workersOf(project, o.role, def.roles[o.role]!, sessions).map((x) => x.callsign)))) !== null);
    if (!heard) await rouse(env, w, fleet, project, def, o.role, { source: o.source, events: told, sessions, trace: o.trace });
  }
  await said(w, fleet, o.trace);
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
  const { id, again } = await landed(env, w, fleet, e.project, def, { board, ...(named ?? (owner !== HUMAN && def.roles[owner]) ? { role: named ?? owner } : {}), key: e.key, text: e.text, people: e.people, by: e.by, source: "event", trace: e.trace });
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
  const def = await defOf(env, fleet, project);
  return { kinds: def?.kinds ?? [], places: def?.places ?? [], tags: def?.tags ?? [], asks: def?.asks ?? [], writers: def?.writers ?? MEMORY_WRITERS };
}

/** Правила часов тактов — по ролям определения: новое и изменённое ставится, снятое убирается; такт с прежним сроком идёт как шёл. */
async function schedule(env: Env, fleet: string, project: string, def: WorkshopDef, now: number): Promise<void> {
  const base = tickTimers(project);
  const have = new Map((await timers(env, fleet, base)).map((t) => [t.id.slice(base.length), t]));
  for (const [role, r] of Object.entries(def.roles)) {
    if (!r.wake?.every) continue;
    const every = termMs(r.wake.every), old = have.get(role);
    have.delete(role);
    if (old?.every !== every) await set(env, fleet, { id: base + role, kind: TICK, input: { project, role }, every }, now);
  }
  for (const gone of have.keys()) await drop(env, fleet, { id: base + gone });  // проверки с расписанием — тем же порядком: проход на проверку
  const checks = checkTimers(project);
  const asks = new Map((await timers(env, fleet, checks)).map((t) => [t.id.slice(checks.length), t]));
  for (const [name, c] of Object.entries(def.checks)) {
    if (!c.every) continue;
    const every = termMs(c.every), old = asks.get(name);
    asks.delete(name);
    if (old?.every !== every) await set(env, fleet, { id: checks + name, kind: CHECK, input: { project, check: name }, every }, now);
  }
  for (const gone of asks.keys()) await drop(env, fleet, { id: checks + gone });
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
      const d = db(ctx.env, ctx.fleet, project);
      const open = Object.fromEntries((await d.all<{ board: string; c: number }>("SELECT board, count(*) AS c FROM tickets WHERE state <> 'closed' GROUP BY board")).map((r) => [r.board, r.c]));
      const machines = new Map((await within(ctx.platform.machines(ctx.fleet), CALL_MS, "платформа не назвала машины")).map((m) => [m.name, canReach(ctx.who, m.name)]));
      const def = check(got.text, project, open, { repos, machines, members });
      // модель роли словами семейства — в точное имя по каталогу её провайдера: каталог спрашивается раз. Слова негодны — определение
      // не принято; каталог не ответил — определение принято, работника откроет его первая побудка
      const catalog = catalogs(ctx.env, outside(ctx), ctx.fleet);
      const exacts = new Map(await Promise.all(Object.entries(def.roles).map(async ([name, r]) => [name, await exact(r, catalog)] as const)));
      const bad = [...exacts].flatMap(([name, x]) => ("bad" in x ? [`roles.${name}.model: ${x.why}`] : []));
      if (bad.length) throw new Refusal("bad_workshop", bad.join("; "));
      for (const run of APPLYING) await run(ctx, project, def, { repo: from.repo, folder: piece?.folder ?? "", commit: got.commit });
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
      // ждущие строки чисел — копия состояния книги по прежнему определению: число убрано или роль его больше не называет — строки
      // нет; число вне цели положит свою на следующем проходе. Ждущие события — принятые стуки и события на адрес — не копия: они остаются
      // и будут сказаны; роль убрана из определения — её события снимает эта же правка
      await d.run("DELETE FROM pending WHERE key NOT LIKE ? OR (role NOT GLOB ? AND role NOT IN (SELECT value FROM json_each(?)))", EVENT + "%", SERIAL_GLOB, JSON.stringify(Object.keys(def.roles)));
      await schedule(ctx.env, ctx.fleet, project, def, now);
      // работники ролей: кого нет — открываются; сессии ролей, убранных из определения, и лишние по числу — останавливаются, их тикеты
      // снова свободны: остановленного работника без роли никто не разбудит. Не открылась — причина в ответе: работника откроет его первая побудка.
      // Позывной занят сессией другого проекта — её не трогаем и работника не открываем: причина в ответе, остальные роли применяются
      const all = (x: WorkshopDef) => Object.entries(x.roles).flatMap(([role, r]) => roleSessions(role, r).map((callsign) => ({ callsign, role, r })));
      const sessions = await sessionsOf(ctx, ctx.fleet);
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
        await release(ctx.env, outside(ctx), ctx.fleet, project, (await d.all<Omit<Gone, "text">>("SELECT n, board, holder, rev, urgent FROM tickets WHERE state = 'taken'")).flatMap((t) => (left.has(t.holder!) ? [{ ...t, text: left.get(t.holder!)! }] : [])), ctx.trace);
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
      ctx.after(changed(ctx, NAME));
      return { commit: got.commit, roles: Object.keys(def.roles).length, boards: Object.keys(def.boards).length, opened, closed, failed };
    }),

    handle(workshopGet, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      const { def, row } = await applied(ctx.env, ctx.fleet, project);
      return { project, repo: row.repo, commit: row.sha, at: row.at, paused: await paused(ctx.env, ctx.fleet, project), def };
    }),

    handle(workDictionary, async (i, ctx) => dictionary(ctx.env, ctx.fleet, await shop(ctx, i.project))),

    handle(workshopPause, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      await applied(ctx.env, ctx.fleet, project);
      const d = db(ctx.env, ctx.fleet, project), w = outside(ctx);
      const changed = i.on
        ? await d.all("INSERT INTO paused (one, at, by) VALUES (1, ?, ?) ON CONFLICT DO NOTHING RETURNING one", Date.now(), ctx.who.addr)
        : await d.all("DELETE FROM paused RETURNING one");
      // повтор того же слова ничего не меняет: ни строки истории, ни второй раздачи накопленного
      if (changed.length)
        ctx.after(history(ctx.env, w, ctx.fleet, { msg: "workshop", kind: i.on ? "paused" : "resumed", who: ctx.who.addr, text: "", data: { project, by: ctx.who.addr } })
          .then(() => (i.on ? undefined : resumed(ctx.env, w, ctx.fleet, project, ctx.trace))).finally(() => said(w, ctx.fleet, ctx.trace)));
      return { paused: i.on };
    }),

    handle(boardGet, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const d = db(ctx.env, ctx.fleet, project);
      const sessions = await crew(ctx.env, outside(ctx), ctx.fleet, project, ctx.trace);
      if (i.ticket !== undefined) {
        const { n } = parse(i.ticket);
        const [found, lines] = await d.batch([["SELECT * FROM tickets WHERE n = ?", n], ["SELECT at, by, text, sys FROM lines WHERE n = ? ORDER BY at, rowid", n]]);
        const s = found![0] as unknown as Stored | undefined;
        if (!s) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
        // чего ждёт открытый тикет — тем же правилом, что доска и панель: и ответ «рано» проверки с расписанием
        const waits = s.state === "closed" ? [] : (await waiting(d, project, (await applied(ctx.env, ctx.fleet, project)).def, [s])).get(s.n)!;
        const round = (await roundsOf(d, [s.n])).get(s.n);
        const pieces = await piecesOf(ctx.env, ctx.fleet, d, project, JSON.parse(s.links) as string[]);
        const ticket: WsTicket = {
          ...rowOf(project, s, sessions), ...(waits.length ? { waits } : {}), ...(round ? { round } : {}), ...(pieces ? { pieces } : {}), by: s.by, gist: s.gist, ready: s.ready, ...(s.fact ? { fact: s.fact } : {}), machine: s.machine, links: JSON.parse(s.links) as string[],
          lines: (lines as unknown as (Omit<WsLine, "sys"> & { sys: number })[]).map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys ? { sys: true } : {}) })),
        };
        return { ticket };
      }
      const { def } = await applied(ctx.env, ctx.fleet, project);
      if (i.board !== undefined && !def.boards[i.board]) throw new Refusal("no_board", `доски ${i.board} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
      const [open, closed] = await d.batch([
        [`SELECT ${ROW}, links FROM tickets WHERE state <> 'closed' ORDER BY urgent DESC, since, n`],
        ["SELECT board, outcome, count(*) AS c FROM tickets WHERE state = 'closed' GROUP BY board, outcome"],
      ]);
      // чего ждёт каждый открытый тикет — взятый и свободный: одним чтением на все доски, тем же правилом, что у панели и такта
      const shown = (open as unknown as (Row & { links: string })[]).filter((s) => i.board === undefined || s.board === i.board);
      const waits = await waiting(d, project, def, shown), rounds = await roundsOf(d, shown.map((s) => s.n));
      const boards: WsBoard[] = Object.entries(def.boards).filter(([name]) => i.board === undefined || name === i.board).map(([name, b]) => ({
        name, title: b.title, about: b.about, owner: b.owner,
        tickets: shown.filter((s) => s.board === name).map((s) => ({ ...rowOf(project, s, sessions), ...(waits.get(s.n)!.length ? { waits: waits.get(s.n)! } : {}), ...(rounds.get(s.n) ? { round: rounds.get(s.n)! } : {}) })),
        closed: Object.fromEntries((closed as unknown as { board: string; outcome: WsOutcome; c: number }[]).filter((c) => c.board === name).map((c) => [c.outcome, c.c])),
      }));
      return { boards };
    }),

    handle(boardDo, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const { def } = await applied(ctx.env, ctx.fleet, project);
      const d = db(ctx.env, ctx.fleet, project);
      const sessions = await crew(ctx.env, outside(ctx), ctx.fleet, project, ctx.trace);
      const me = actor(ctx, sessions);
      const now = Date.now();
      const need = <T>(v: T | undefined, why: string): T => {
        if (v === undefined) throw new Refusal("bad_input", why);
        return v;
      };
      const board = (name: string) => {
        if (!def.boards[name]) throw new Refusal("no_board", `доски ${name} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
        return name;
      };
      const told = () => ctx.after(changed(ctx, NAME));
      /** строка истории флота о действии с тикетом: проект, доска, держатель (постоянный номер) и исход. Не записалась — строка журнала службы */
      const trail = (kind: string, t: { n: number; board: string; state: WsState; holder?: string | null; outcome?: WsOutcome | null; urgent?: number | boolean | null }, text: string, more: Record<string, unknown> = {}) => {
        const data = { ticket: idOf(project, t.n), project, board: t.board, state: t.state, by: me.addr, ...(t.holder ? { holder: t.holder } : {}), ...(t.outcome ? { outcome: t.outcome } : {}), ...hot(t), ...more };
        return ctx.after(pile(ctx.env, ctx.fleet, data).then((waits) => historyLine(ctx.env, ctx.fetch, ctx.fleet, {
          file: NAME, msg: "ticket", kind, machine: machineOf(me.addr) ?? "", session: me.human ? "" : me.addr, text: text.slice(0, 500), data: { ...data, ...waits },
        })).catch((e: unknown) => ctx.log.warn("строка истории мастерской не записалась", { module: NAME, fleet: ctx.fleet, ...errFields(e) })));
      };
      const noted = (notes: Note[]) => (notes.length ? { notes } : {});

      // слово человека: кто и что сказал — из записи истории флота по ссылке на сообщение, а не из вызова; строка встаёт от его имени
      const said = i.word ? await cited(ctx, sessions, project, i.word, "Строку от имени человека в тикет пишет только его сообщение: перечитай номер в разговоре либо допиши пересказ своей строкой (line)") : null;
      const spoke = said ? { by: said.who, text: `${said.words} (сообщение ${i.word!.id} в разговоре ${i.word!.session})` } : null;

      if (i.do === "post") {
        if (spoke && i.key !== undefined) throw new Refusal("bad_input", "слово человека (word) — не посту службы по ключу");
        const to = board(need(i.board, "новому тикету нужна доска: board"));
        const title = need(i.title, "новому тикету нужен заголовок: title");
        const notes = noted(notesOf(i));
        if (i.links) await vetted(ctx, d, project, null, i.links);
        const f: Fresh = { board: to, title, gist: i.gist, ready: i.ready, machine: i.machine, links: i.links, urgent: i.urgent, line: i.line, by: me.addr };
        if (i.key !== undefined) {
          const { t, again } = await keyed(d, project, i.key, f, now);
          told();
          trail(again ? "repeat" : "post", t, i.line ?? title, { key: i.key, count: t.count });
          if (!again) ctx.after(asked(ctx.env, outside(ctx), ctx.fleet, project, def, t));
          return { id: idOf(project, t.n), state: t.state, board: t.board, count: t.count, ...notes };
        }
        const open = await d.all<Row>(`SELECT ${ROW} FROM tickets WHERE state <> 'closed'`);
        const [made] = await d.batch([
          [`INSERT INTO tickets (${COLS}) VALUES (?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?, ?) RETURNING n`, ...fresh(f, now)],
          ...(i.line ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 0)", now, me.addr, i.line] as Op] : []),
          ...(spoke ? [["INSERT INTO lines (n, at, by, text, sys) VALUES ((SELECT max(n) FROM tickets), ?, ?, ?, 0)", now, spoke.by, spoke.text] as Op] : []),
        ]);
        const n = (made![0] as { n: number }).n, like = similar(title, i.gist ?? "", open).map((s) => rowOf(project, s, sessions));
        told();
        trail("post", { n, board: to, state: "free", urgent: i.urgent }, title);
        ctx.after(asked(ctx.env, outside(ctx), ctx.fleet, project, def, { n, ...f }));
        return { id: idOf(project, n), state: "free" as const, board: to, ...(like.length ? { similar: like } : {}), ...notes };
      }

      const id = need(i.ticket, "назовите тикет: ticket");
      const load = async (n: number, name: string): Promise<Stored> => {
        const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", n);
        if (!s) throw new Refusal("no_ticket", `тикета ${name} нет`);
        if (s.state === "closed") throw new Refusal("closed", `тикет ${name} закрыт (${OUTCOME[s.outcome!]}): заведите новый — board_do {do: "post"}`);
        return s;
      };
      const was = await load(parse(id).n, id);
      const mine = was.holder !== null && was.holder === me.holder;
      // чужой взятый тикет возвращают на доску, переписывают и закрывают («снято», «ложная тревога») человек и роль-хозяин доски
      const over = () => {
        if (was.state === "taken" && !mine && !me.human && roleIn(def, project, sessions.find((s) => s.callsign === me.addr)) !== def.boards[was.board]?.owner)
          throw new Refusal("not_yours", `тикет ${id} держит ${holderName(was.holder!, sessions)}: вернуть на доску, переписать и закрыть чужой тикет может человек и роль-хозяин доски (${def.boards[was.board]?.owner})`);
      };
      const why = (act: string) => need(i.line, `${act} — со строкой line: кто решил и почему`);

      /** метка этой правки и условие «правка прошла»: по нему идут её строки и записи другого тикета */
      const rev = newId("w");
      const passed: Op = ["(SELECT rev FROM tickets WHERE n = ?) = ?", was.n, rev];
      /** что меняется у тикета и строки хронологии этой правки: sys — строка службы */
      const sets: Record<string, string | number | null> = {};
      const lines: { text: string; sys: boolean; by?: string }[] = spoke ? [{ ...spoke, sys: false }] : [];
      const sys = (word: string) => lines.push({ text: i.line ? `${word} — ${i.line}` : word, sys: true });
      /** записи другого тикета той же пачкой (слияние): идут, только если правка этого прошла */
      const also: Op[] = [];
      /** условие пачки на другой тикет: он не менялся с чтения */
      let guard: Op = [""];
      /** держатель тикета, в который слили этот: строка о слиянии — ему побудкой */
      let fellow: string | null = null;

      switch (i.do) {
        case "add":
          if (i.line === undefined && i.machine === undefined && i.links === undefined && i.unlink === undefined && !spoke) throw new Refusal("bad_input", "дописать нечего: line, machine, links, unlink или word");
          if (i.line) lines.push({ text: i.line, sys: false });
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
          sys(TOOK);
          break;
        case "give":
          if (was.state !== "taken") throw new Refusal("bad_input", `тикет ${id} никто не держит: он свободен`);
          over();
          why("отдать");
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
          if (i.links) await vetted(ctx, d, project, target.n, i.links.filter((l) => !had.includes(l) && !carried.includes(l)), was.n);
          // ссылки дубля переезжают в основной тикет: кольца они замкнуть не должны; сам дубль закрывается — через него путь не идёт
          await ringless(d, project, target.n, carried.filter((l) => !had.includes(l)), was.n);
          if (target.state === "taken" && target.holder !== me.holder) fellow = target.holder;
          Object.assign(sets, { state: "closed", holder: null, outcome: "dup" });
          guard = [" AND (SELECT rev FROM tickets WHERE n = ?) = ?", target.n, target.rev];
          const [done, ...mark] = passed;
          // строки переезжают в тикет, с которым слили; часть для машин, ссылки — и тикета, и данные самим действием — и факты ссылок дописываются туда же
          also.push(
            [`UPDATE lines SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            [`UPDATE tickets SET machine = ?, links = ?, moved = ?, rev = ? WHERE n = ? AND ${done}`, [target.machine, was.machine, i.machine].filter(Boolean).join("\n"),
              JSON.stringify([...new Set([...had, ...carried, ...(i.links ?? [])])]), now, rev, target.n, ...mark],
            [`INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, 1 WHERE ${done}`, target.n, now, me.addr, `слит ${id} «${was.title}» — ${i.line}`, ...mark],
            // факты ссылок дубля — исход запроса — переезжают со ссылками: иначе тикет ждал бы уже слитый запрос. Факт, который у основного тикета по этой ссылке уже есть, остаётся его
            [`INSERT OR IGNORE INTO facts (n, link, word, at) SELECT ?, link, word, at FROM facts WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            // ключи дубля переходят к основному тикету: следующее событие ключа — строка «повтор» в нём, а не новый тикет
            [`UPDATE keys SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            [`INSERT INTO keys (key, n) SELECT key, ? FROM tickets WHERE n = ? AND key IS NOT NULL AND ${done} ON CONFLICT (key) DO NOTHING`, target.n, was.n, ...mark],
          );
          sys(`слил с ${into}`);
          break;
        }
        case "close": {
          const outcome = need(i.outcome, "чем закрыть: outcome — done, dropped или false");
          if (outcome === "dup") throw new Refusal("bad_input", `дубль закрывает слияние: board_do {do: "merge", ticket, into}`);
          over();
          // «сделано» — только с фактом: человек закрывает сам, сессии факт называет proof
          const fact = outcome !== "done" || me.human ? `подтвердил человек ${me.addr}`
            : await proof(ctx, d, project, def, was, mine, me.addr);
          if (outcome !== "done") why(`«${OUTCOME[outcome]}»`);
          Object.assign(sets, { state: "closed", holder: null, outcome, ...(outcome === "done" ? { fact } : {}) });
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
        if (i.links) await vetted(ctx, d, project, was.n, i.links.filter((l) => !had.includes(l)));
        if (i.links || gone.length) sets.links = JSON.stringify([...new Set([...had, ...(i.links ?? [])])].filter((l) => !gone.includes(l)));
        // снятая ссылка больше не держит и не служит основанием: её факт уходит с ней
        if (gone.length) {
          lines.push({ text: `снял ссылки: ${gone.join(", ")}`, sys: true });
          // только если правка прошла: при отказе «изменился» ссылка остаётся — и её факт с ней
          also.push([`DELETE FROM facts WHERE n = ? AND link IN (SELECT value FROM json_each(?)) AND ${passed[0]}`, was.n, JSON.stringify(gone.map((l) => prOf(l) ?? l)), ...passed.slice(1)]);
          also.push([`DELETE FROM answers WHERE n = ? AND name IN (SELECT value FROM json_each(?)) AND ${passed[0]}`, was.n, JSON.stringify(gone.filter((l) => l.startsWith(checkLink(""))).map((l) => l.slice(checkLink("").length))), ...passed.slice(1)]);
        }
      }

      const keys = Object.keys(sets);
      const [changedRows] = await d.batch([
        [`UPDATE tickets SET ${keys.map((k) => `${k} = ?`).join(", ")}${keys.length ? ", " : ""}moved = ?, rev = ? WHERE n = ? AND rev = ?${guard[0]} RETURNING n`, ...keys.map((k) => sets[k]!), now, rev, was.n, was.rev, ...guard.slice(1)],
        ...also,
        ...lines.map((l): Op => [`INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, ? WHERE ${passed[0]}`, was.n, now, l.by ?? me.addr, l.text, l.sys ? 1 : 0, ...passed.slice(1)]),
      ]);
      if (!changedRows!.length) {
        // тикет сменился между чтением и записью: второму из двух «взять» — отказ с именем держателя
        const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", was.n);
        if (i.do === "take" && s?.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(s.holder!, sessions)}`);
        throw new Refusal("changed", `тикет ${id} изменился, пока шла правка: перечитай его — board_get {ticket} — и повтори`);
      }
      told();
      const state = (sets.state as WsState | undefined) ?? was.state, to = (sets.board as string | undefined) ?? was.board;
      trail(i.do, { n: was.n, board: to, state, holder: "holder" in sets ? (sets.holder as string | null) : was.holder, outcome: sets.outcome as WsOutcome | undefined, urgent: "urgent" in sets ? (sets.urgent as number) : was.urgent }, lines.map((l) => l.text).join("\n"), { ...(i.do === "merge" ? { into: i.into } : {}), ...(sets.fact ? { fact: sets.fact } : {}) });
      // тикет закрыт или слит — тикеты, которые на него ссылаются, больше его не ждут: строка службы с исходом в каждый и побудка их держателей
      // перенесён на доску человека с доски роли — вопрос человеку: зовут людей из call
      if (i.do === "move" && def.boards[was.board]?.owner !== HUMAN) ctx.after(asked(ctx.env, outside(ctx), ctx.fleet, project, def, { ...was, board: to, by: me.addr }));
      // чужая строка во взятый тикет — держателю побудкой: иначе он узнает о ней только с чужим событием
      if (lines.length && state === "taken" && was.holder && !mine && !("holder" in sets))
        ctx.after(toHolder(ctx.env, outside(ctx), ctx.fleet, project, def, { holder: was.holder, source: "ticket", events: [], sessions, trace: ctx.trace }).then(() => {}));
      if (fellow) ctx.after(toHolder(ctx.env, outside(ctx), ctx.fleet, project, def, { holder: fellow, source: "ticket", events: [], sessions, trace: ctx.trace }).then(() => {}));
      if (state === "closed") {
        const how = i.do === "merge" ? `слит с ${i.into}` : `закрыт: ${OUTCOME[sets.outcome as WsOutcome]}`;
        const text = `тикет ${id} «${cut(was.title, 60)}» ${how} — ${cut((sets.fact as string | undefined) ?? i.line!)}`;
        // строка — от того, кто закрыл: своё действие сводка держателю не пересказывает — он сам закрыл тикет, которого ждал его другой
        ctx.after(linked(ctx.env, outside(ctx), ctx.fleet, project, def, { links: [id], text, source: "ticket", by: me.addr, trace: ctx.trace }).then(() => {}));
      }
      return { id, state, board: to, ...noted(notesOf(i.do === "edit" ? i : { line: i.line })) };
    }),

    handle(panelGet, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      const { def } = await applied(ctx.env, ctx.fleet, project);
      const sessions = await crew(ctx.env, outside(ctx), ctx.fleet, project, ctx.trace);
      const d = db(ctx.env, ctx.fleet, project);
      const held = await d.all<Row & { links: string }>(`SELECT ${ROW}, links FROM tickets WHERE state = 'taken' ORDER BY urgent DESC, since, n`);
      const waits = await waiting(d, project, def, held);
      const row = (s: SessionRow, role?: string): PanelRow => ({
        ...(role ? { role } : {}), callsign: s.callsign, state: s.state, ...(s.doing ? { doing: s.doing } : {}), ...(s.now ? { now: s.now } : {}), ...(s.last ? { last: s.last } : {}), ...(s.spec?.human ? { human: s.spec.human } : {}),
        tickets: held.filter((t) => t.holder === s.serial).map((t) => ({ ...rowOf(project, t, sessions), waits: waits.get(t.n)! })),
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
      const me = kindOf(ctx.who.addr) === "session" ? ctx.who.addr : ctx.who.person;
      // без названной роли стук идёт себе: работнику роли — через его роль; сессии проекта вне ролей — только отложенный: «разбуди меня»
      const role = i.role ?? roleOf(def.roles, me);
      if (!role && (i.in === undefined || !ours(project, (await sessionsOf(ctx, ctx.fleet)).find((s) => s.callsign === me))))
        throw new Refusal("bad_input", "назовите роль: role; без неё стук идёт себе: работнику роли — сразу или в срок, сессии проекта вне ролей — только в срок (in)");
      if (role && !def.roles[role]) throw new Refusal("no_role", `роли ${role} нет в определении мастерской; есть: ${Object.keys(def.roles).join(", ") || "ролей нет"}`);
      if (i.ticket !== undefined) {
        const t = parse(i.ticket);
        if (t.project !== project || !(await db(ctx.env, ctx.fleet, project).first("SELECT n FROM tickets WHERE n = ?", t.n))) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
      }
      const knock: Knock = { project, ...(role ? { role } : {}), by: me, text: i.text, ...(i.ticket ? { ticket: i.ticket } : {}), ...(i.role === undefined ? { to: me } : {}) };
      if (i.in !== undefined) {
        const at = Date.now() + termMs(i.in), k = newId("k"), term = `${new Date(at).toISOString().slice(0, 16)}Z`;
        // стук себе в срок о своём тикете: тикет ждёт срока — ссылка-ожидание, видная на доске; её событие — сам стук
        if (i.ticket !== undefined && i.role === undefined) {
          const d = db(ctx.env, ctx.fleet, project), n = parse(i.ticket).n;
          const t = await d.first<{ holder: string | null; links: string }>("SELECT holder, links FROM tickets WHERE n = ? AND state = 'taken'", n);
          if (t && t.holder === actor(ctx, await sessionsOf(ctx, ctx.fleet)).holder) {
            // номер стука в метке: у двух тикетов с одним сроком ссылки разные — событие одного не ложится в другой
            knock.mark = waitLink(`срок-${term}-${k}`);
            const now = Date.now();
            await d.batch([
              ["UPDATE tickets SET links = ?, moved = ?, rev = ? WHERE n = ?", JSON.stringify([...new Set([...(JSON.parse(t.links) as string[]), knock.mark])]), now, newId("w"), n],
              ["INSERT INTO lines (n, at, by, text, sys) VALUES (?, ?, ?, ?, 1)", n, now, me, `ждёт срока ${term}: ${cut(i.text)}`],
            ]);
          }
        }
        await set(ctx.env, ctx.fleet, { id: `${NAME}/${project}/knock/${k}`, kind: KNOCK, at, input: knock });
        return { at };
      }
      return { to: await knocked(ctx.env, outside(ctx), ctx.fleet, knock, ctx.trace) };
    }),
  ],
};
