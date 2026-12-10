// Мастерская: доски и тикеты проекта. Работа лежит на досках, работники берут её сами: назначения, очереди, срока, сна и вердикта нет.
// Определение — файл workshop.json в папке проекта репозитория ролей (рядом с factory.json), применяется явным вызовом; битое не
// применяется, действует прежнее. Записи — объект на проект: определение, тикеты и строки хронологии.
// Тикет — запись из двух частей: людям — заголовок, суть, условие готовности и хронология (строка на событие); машинам — свободный
// текст и ссылки. Состояния: свободен, взят, закрыт. Держатель один и записан постоянным номером сессии (у человека — его адресом):
// переименование и перенос сессии тикет не освобождают; кто это сейчас, читается из картины флота в момент вопроса.
// Правка тикета — одна пачка записей, всё или ничего: она проходит, только если тикет не менялся с чтения, поэтому из двух
// одновременных «взять» проходит одно. Строки «взял», «отдал», «перенёс», «слил», «закрыл» пишет служба.
// «Сделано» принимается только с фактом: тикет закрывает человек, а тикет со ссылкой на число книги метрик — книга, когда число в цели.
// Модуль работает только у проекта-мастерской: какая система ведёт проект, говорит запись проекта у объекта флота; с фабрикой модуль не связан.
// Соседям по службам (contract.ts): определение проекта, слово перед его применением, пост по ключу, закрытие по ссылке с фактом и
// открытые тикеты по ссылке. О соседях модуль не знает: книга метрик зовёт его, он её — нет.
// Дубль ловится на входе: ответ на пост называет похожие открытые тикеты; пост с ключом (служба, сторож) при открытом тикете этого ключа —
// строка со счётчиком в нём, а не новый тикет. Часть для людей читает человек: длинному и служебному в ней — замечание, запись проходит.
// Каждое действие с тикетом — строка истории флота: по ним считаются числа мастерской.
import {
  boardDo, boardGet, CALL_MS, errFields, HUMAN, kindOf, LINE_MAX, type Logger, machineOf, newId, type Note, Refusal, roleOf, roleWorkers, RULE_CHECK_MS, type SessionRow, splitPiece, termMs, within, wordsIn, WORKSHOP_FILE,
  workshopApply, WorkshopDef, workshopGet, WS_GIST_LINES, WS_TITLE_MAX, type WsBoard, type WsLine, type WsOutcome, type WsRow, type WsState, type WsTicket,
} from "@sb/protocol";
import { type Ctx, type Env, type Module, type Outside, changed, handle } from "../../env.ts";
import { projectFor } from "../../project.ts";
import { type Db, type Op, records } from "../../records.ts";
import { line as historyLine } from "../analytics/contract.ts";
import { file, fleetRepos } from "../github/contract.ts";
import { SERVICE } from "../page/contract.ts";

const NAME = "workshop";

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
  "CREATE INDEX IF NOT EXISTS lines_n ON lines (n)",
];
const db = (env: Env, fleet: string, project: string) => records(env, fleet, NAME, SCHEMA, project);

type Stored = {
  n: number; board: string; title: string; gist: string; ready: string; machine: string; links: string; state: WsState; holder: string | null;
  outcome: WsOutcome | null; fact: string | null; urgent: number; by: string; since: number; moved: number; rev: string; key: string | null; count: number;
};
/** Строка доски и мера похожести читают это: части для машин (machine, links) в чтении многих тикетов нет — она без предела длины. */
const ROW = "n, board, title, gist, state, holder, outcome, urgent, since, moved, key, count";
type Row = Pick<Stored, "n" | "board" | "title" | "gist" | "state" | "holder" | "outcome" | "urgent" | "since" | "moved" | "key" | "count">;
type Applied = { repo: string; sha: string; at: number; json: string };

const OUTCOME: Record<WsOutcome, string> = { done: "сделано", dropped: "снято", dup: "дубль", false: "ложная тревога" };

// Буква w отличает номер тикета мастерской от номера тикета фабрики (проект-число): оба живут в истории флота, документах и PR,
// и после переноса проекта один номер не должен значить два тикета.
const idOf = (project: string, n: number) => `${project}-w${n}`;
/** Номер тикета → проект и число: poe2-w41. */
function parse(id: string): { project: string; n: number } {
  const m = /^(.+)-(w?)([1-9]\d*)$/.exec(id);
  if (!m) throw new Refusal("no_ticket", `тикета ${id} нет: номер тикета мастерской — проект-wчисло`);
  if (!m[2]) throw new Refusal("no_ticket", `тикета мастерской ${id} нет: проект-число — тикет фабрики: ticket_list; номер тикета мастерской — проект-wчисло`);
  return { project: m[1]!, n: Number(m[3]) };
}

/** Проект запроса, и ведёт его мастерская: у проекта-фабрики модуль не работает. */
async function shop(ctx: Ctx, named?: string): Promise<string> {
  const p = await projectFor(ctx, named);
  if (p.system !== "workshop") throw new Refusal("factory", `проект ${p.id} — фабрика: мастерская его не ведёт; переключить — project_set {project, system: "workshop"}`);
  return p.id;
}

/** Применённое определение проекта; не применено — отказ. */
async function applied(env: Env, fleet: string, project: string): Promise<{ def: WorkshopDef; row: Applied }> {
  const row = await db(env, fleet, project).first<Applied>("SELECT repo, sha, at, json FROM def WHERE one = 1");
  if (!row) throw new Refusal("no_workshop", `у проекта ${project} определение мастерской не применено: workshop_apply {project, repo}`);
  return { def: JSON.parse(row.json) as WorkshopDef, row };
}

/** Определение проекта — соседу по службам, в момент вопроса: что применено, откуда и с какого коммита. Не применено — null. */
export async function definition(env: Env, fleet: string, project: string): Promise<{ def: WorkshopDef; repo: string; commit: string } | null> {
  const row = await db(env, fleet, project).first<Applied>("SELECT repo, sha, at, json FROM def WHERE one = 1");
  return row ? { def: JSON.parse(row.json) as WorkshopDef, repo: row.repo, commit: row.sha } : null;
}

/** Слово соседа перед применением определения: файл проверен, запись ещё не сделана. from — репозиторий, папка определения в нём
 *  (в корне — пустая) и коммит. Сосед заводит своё по новому определению; его отказ — определение не принято, действует прежнее. */
export type Applying = (ctx: Ctx, project: string, def: WorkshopDef, from: { repo: string; folder: string; commit: string }) => Promise<void>;
const APPLYING: Applying[] = [];
export const onApply = (run: Applying): void => void APPLYING.push(run);

/** Проверка определения целиком: каждая ошибка — с путём к месту. open — открытые тикеты по доскам: доску с ними убрать нельзя. */
export function check(text: string, project: string, open: Record<string, number>): WorkshopDef {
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
  const workers = new Map<string, string>();
  for (const [name, role] of Object.entries(def.roles)) {
    if (name === HUMAN) errors.push(`roles.${name}: имя ${HUMAN} занято человеком`);
    // имя работника роли не должно быть занято другой ролью
    for (const w of roleWorkers(name, role.size)) {
      if (workers.has(w)) errors.push(`roles.${name}.size: имя работника ${w} занято ролью ${workers.get(w)}`);
      workers.set(w, name);
    }
    for (const b of role.boards) if (!def.boards[b]) errors.push(`roles.${name}.boards: доски ${b} нет в boards`);
    for (const t of role.tags ?? []) if (!def.tags.some((x) => x.name === t)) errors.push(`roles.${name}.tags: тега ${t} нет в словаре tags`);
    for (const x of role.wake?.numbers ?? []) if (!def.numbers[x]) errors.push(`roles.${name}.wake.numbers: числа ${x} нет в numbers`);
  }
  for (const [name, board] of Object.entries(def.boards)) if (board.owner !== HUMAN && !def.roles[board.owner]) errors.push(`boards.${name}.owner: роли ${board.owner} нет в roles; у доски человека хозяин — ${HUMAN}`);
  for (const [name, x] of Object.entries(def.numbers)) {
    if (!def.roles[x.owner]) errors.push(`numbers.${name}.owner: роли ${x.owner} нет в roles`);
    if ((x.check === undefined) === (x.query === undefined)) errors.push(`numbers.${name}: у числа одна мера — query (запрос к подключению from) или check (команда на машине)`);
    if (x.check && termMs(x.check.for) > RULE_CHECK_MS) errors.push(`numbers.${name}.check.for: предел команды меры — не больше ${RULE_CHECK_MS / 1000}s`);
    if ((x.query === undefined) !== (x.from === undefined)) errors.push(`numbers.${name}.from: подключение называют вместе с query`);
    if (x.from !== undefined && !def.connections[x.from]) errors.push(`numbers.${name}.from: подключения ${x.from} нет в connections`);
    if (x.board !== undefined && !def.boards[x.board]) errors.push(`numbers.${name}.board: доски ${x.board} нет в boards`);
  }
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

/** Строка истории флота о действии с тикетом: проект, доска, держатель (постоянный номер) и исход. who — кто действовал: сессия,
 *  человек или служба. Не записалась — строка журнала службы. */
function trailLine(c: { env: Env; fetch: typeof fetch; log: Logger }, fleet: string, project: string, who: { addr: string; human: boolean }, kind: string,
  t: { n: number; board: string; state: WsState; holder?: string | null; outcome?: WsOutcome | null }, text: string, more: Record<string, unknown> = {}): Promise<void> {
  return historyLine(c.env, c.fetch, fleet, {
    file: NAME, msg: "ticket", kind, machine: machineOf(who.addr) ?? "", session: who.human || kindOf(who.addr) !== "session" ? "" : who.addr, text: text.slice(0, 500),
    data: { ticket: idOf(project, t.n), project, board: t.board, state: t.state, by: who.addr, ...(t.holder ? { holder: t.holder } : {}), ...(t.outcome ? { outcome: t.outcome } : {}), ...more },
  }).catch((e: unknown) => c.log.warn("строка истории мастерской не записалась", { module: NAME, fleet, ...errFields(e) }));
}

type Keyed = { board: string; key: string; title: string; gist?: string; ready?: string; line?: string; machine?: string; links?: string[]; urgent?: boolean };
/** Пост по ключу: открытый тикет ключа получает счёт и строку «повтор N», нового тикета нет; открытого нет — тикет заводится. Одна пачка.
 *  again — событие легло в открытый тикет. */
async function keyed(d: Db, by: string, now: number, i: Keyed): Promise<{ t: Stored; again: boolean }> {
  const open = "key = ? AND state <> 'closed'", more = i.machine ?? "", links = JSON.stringify(i.links ?? []);
  const [again, made] = await d.batch([
    [`UPDATE tickets SET count = count + 1, machine = CASE WHEN ? = '' THEN machine WHEN machine = '' THEN ? ELSE machine || char(10) || ? END,
        links = CASE WHEN ? = '[]' THEN links ELSE (SELECT json_group_array(value) FROM (SELECT value FROM json_each(tickets.links) UNION SELECT value FROM json_each(?))) END,
        moved = ?, rev = ? WHERE ${open} RETURNING *`, more, more, more, links, links, now, newId("w"), i.key],
    [`INSERT INTO tickets (board, title, gist, ready, machine, links, state, urgent, by, since, moved, rev, key) SELECT ?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM tickets WHERE ${open}) RETURNING *`, i.board, i.title, i.gist ?? "", i.ready ?? "", more, links, i.urgent ? 1 : 0, by, now, now, newId("w"), i.key, i.key],
    [`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, 'повтор ' || count || ' — ' || ?, 1 FROM tickets WHERE ${open} AND count > 1`, now, by, i.line ?? i.title, i.key],
    ...(i.line ? [[`INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 0 FROM tickets WHERE ${open} AND count = 1`, now, by, i.line, i.key] as Op] : []),
  ]);
  return { t: (again![0] ?? made![0]) as unknown as Stored, again: again!.length > 0 };
}

/** Пост службы по ключу — соседу по службам: тикет на доску от её адреса; пока тикет ключа открыт, событие — строка «повтор N» в нём.
 *  Ответ — номер тикета и счёт событий ключа. Доски нет в определении — отказ no_board. */
export async function post(env: Env, w: Outside, fleet: string, project: string, by: string, i: Keyed): Promise<{ id: string; count: number }> {
  const { def } = await applied(env, fleet, project);
  if (!def.boards[i.board]) throw new Refusal("no_board", `доски ${i.board} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
  const { t, again } = await keyed(db(env, fleet, project), by, Date.now(), i);
  await changed({ platform: w.platform, fleet }, NAME);
  await trailLine({ env, fetch: w.fetch, log: w.log }, fleet, project, { addr: by, human: false }, again ? "repeat" : "post", t, i.line ?? i.title, { key: i.key, count: t.count });
  return { id: idOf(project, t.n), count: t.count };
}

/** Закрыть «сделано» с фактом открытые тикеты, которые несут ссылку link, — соседу по службам: факт называет он (число книги в цели).
 *  line — строка хронологии: что случилось. Ответ — номера закрытых; таких тикетов нет — пусто, записи нет. */
export async function settle(env: Env, w: Outside, fleet: string, project: string, by: string, o: { link: string; line: string; fact: string }): Promise<string[]> {
  const now = Date.now(), rev = newId("w");
  const [closed] = await db(env, fleet, project).batch([
    [`UPDATE tickets SET state = 'closed', holder = NULL, outcome = 'done', fact = ?, moved = ?, rev = ?
        WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE value = ?) RETURNING n, board`, o.fact, now, rev, o.link],
    ["INSERT INTO lines (n, at, by, text, sys) SELECT n, ?, ?, ?, 1 FROM tickets WHERE rev = ?", now, by, `закрыл: ${OUTCOME.done} — ${o.line}`, rev],
  ]);
  const rows = closed as unknown as { n: number; board: string }[];
  if (!rows.length) return [];
  await changed({ platform: w.platform, fleet }, NAME);
  for (const t of rows) await trailLine({ env, fetch: w.fetch, log: w.log }, fleet, project, { addr: by, human: false }, "close", { ...t, state: "closed", outcome: "done" }, o.line, { fact: o.fact });
  return rows.map((t) => idOf(project, t.n));
}

/** Открытые тикеты, чья ссылка начинается с prefix, — соседу по службам, в момент вопроса: номер, кто держит сейчас и сами ссылки. */
export async function linked(env: Env, w: Pick<Outside, "platform">, fleet: string, project: string, prefix: string): Promise<{ id: string; holder?: string; links: string[] }[]> {
  const rows = await db(env, fleet, project).all<{ n: number; holder: string | null; links: string }>(
    "SELECT n, holder, links FROM tickets WHERE state <> 'closed' AND EXISTS (SELECT 1 FROM json_each(tickets.links) WHERE substr(value, 1, length(?1)) = ?1) ORDER BY n", prefix);
  if (!rows.length) return [];
  const sessions = await within(w.platform.sessions(fleet), CALL_MS, "платформа не назвала сессии");
  return rows.map((r) => ({ id: idOf(project, r.n), ...(r.holder ? { holder: holderName(r.holder, sessions) } : {}), links: JSON.parse(r.links) as string[] }));
}

const sessionsOf = (ctx: Ctx): Promise<SessionRow[]> => within(ctx.platform.sessions(ctx.fleet), CALL_MS, "платформа не назвала сессии");

export const workshop: Module = {
  name: NAME,
  handlers: [
    handle(workshopApply, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      // где лежит файл: репозиторий ролей — в корне; папка проекта в нём — в этой папке
      const piece = splitPiece(i.repo);
      const from = piece ? { repo: piece.repo, path: `${piece.folder}/${WORKSHOP_FILE}` } : { repo: i.repo, path: WORKSHOP_FILE };
      if (!(await fleetRepos(ctx.env, ctx.fleet)).includes(from.repo)) throw new Refusal("bad_workshop", `репозитория ${from.repo} нет в списке репозиториев флота (Флот → Профили)`);
      const got = await file(ctx, from.repo, from.path);
      const d = db(ctx.env, ctx.fleet, project);
      const open = Object.fromEntries((await d.all<{ board: string; c: number }>("SELECT board, count(*) AS c FROM tickets WHERE state <> 'closed' GROUP BY board")).map((r) => [r.board, r.c]));
      const def = check(got.text, project, open);
      for (const run of APPLYING) await run(ctx, project, def, { repo: from.repo, folder: piece?.folder ?? "", commit: got.commit });
      await d.run(
        "INSERT INTO def (one, repo, sha, at, by, json) VALUES (1, ?1, ?2, ?3, ?4, ?5) ON CONFLICT (one) DO UPDATE SET repo = ?1, sha = ?2, at = ?3, by = ?4, json = ?5",
        i.repo, got.commit, Date.now(), ctx.who.addr, JSON.stringify(def),
      );
      ctx.log.info("определение мастерской применено", { module: NAME, project, repo: i.repo, commit: got.commit, by: ctx.who.addr });
      ctx.after(changed(ctx, NAME));
      return { commit: got.commit, roles: Object.keys(def.roles).length, boards: Object.keys(def.boards).length };
    }),

    handle(workshopGet, async (i, ctx) => {
      const project = await shop(ctx, i.project);
      const { def, row } = await applied(ctx.env, ctx.fleet, project);
      return { project, repo: row.repo, commit: row.sha, at: row.at, def };
    }),

    handle(boardGet, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const d = db(ctx.env, ctx.fleet, project);
      const sessions = await sessionsOf(ctx);
      if (i.ticket !== undefined) {
        const { n } = parse(i.ticket);
        const [found, lines] = await d.batch([["SELECT * FROM tickets WHERE n = ?", n], ["SELECT at, by, text, sys FROM lines WHERE n = ? ORDER BY at, rowid", n]]);
        const s = found![0] as unknown as Stored | undefined;
        if (!s) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
        const ticket: WsTicket = {
          ...rowOf(project, s, sessions), by: s.by, gist: s.gist, ready: s.ready, ...(s.fact ? { fact: s.fact } : {}), machine: s.machine, links: JSON.parse(s.links) as string[],
          lines: (lines as unknown as (Omit<WsLine, "sys"> & { sys: number })[]).map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys ? { sys: true } : {}) })),
        };
        return { ticket };
      }
      const { def } = await applied(ctx.env, ctx.fleet, project);
      if (i.board !== undefined && !def.boards[i.board]) throw new Refusal("no_board", `доски ${i.board} нет; есть: ${Object.keys(def.boards).join(", ") || "досок нет"}`);
      const [open, closed] = await d.batch([
        [`SELECT ${ROW} FROM tickets WHERE state <> 'closed' ORDER BY urgent DESC, since, n`],
        ["SELECT board, outcome, count(*) AS c FROM tickets WHERE state = 'closed' GROUP BY board, outcome"],
      ]);
      const boards: WsBoard[] = Object.entries(def.boards).filter(([name]) => i.board === undefined || name === i.board).map(([name, b]) => ({
        name, title: b.title, about: b.about, owner: b.owner,
        tickets: (open as unknown as Row[]).filter((s) => s.board === name).map((s) => rowOf(project, s, sessions)),
        closed: Object.fromEntries((closed as unknown as { board: string; outcome: WsOutcome; c: number }[]).filter((c) => c.board === name).map((c) => [c.outcome, c.c])),
      }));
      return { boards };
    }),

    handle(boardDo, async (i, ctx) => {
      const project = await shop(ctx, i.project ?? (i.ticket !== undefined ? parse(i.ticket).project : undefined));
      const { def } = await applied(ctx.env, ctx.fleet, project);
      const d = db(ctx.env, ctx.fleet, project);
      const sessions = await sessionsOf(ctx);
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
      const said = () => ctx.after(changed(ctx, NAME));
      /** строка истории флота о действии с тикетом — после ответа */
      const trail = (kind: string, t: { n: number; board: string; state: WsState; holder?: string | null; outcome?: WsOutcome | null }, text: string, more: Record<string, unknown> = {}) =>
        ctx.after(trailLine(ctx, ctx.fleet, project, me, kind, t, text, more));
      const noted = (notes: Note[]) => (notes.length ? { notes } : {});

      if (i.do === "post") {
        const to = board(need(i.board, "новому тикету нужна доска: board"));
        const title = need(i.title, "новому тикету нужен заголовок: title");
        const notes = noted(notesOf(i));
        if (i.key !== undefined) {
          const { t, again } = await keyed(d, me.addr, now, { ...i, board: to, title, key: i.key });
          said();
          trail(again ? "repeat" : "post", t, i.line ?? title, { key: i.key, count: t.count });
          return { id: idOf(project, t.n), state: t.state, board: t.board, count: t.count, ...notes };
        }
        const open = await d.all<Row>(`SELECT ${ROW} FROM tickets WHERE state <> 'closed'`);
        const [made] = await d.batch([
          ["INSERT INTO tickets (board, title, gist, ready, machine, links, state, urgent, by, since, moved, rev) VALUES (?, ?, ?, ?, ?, ?, 'free', ?, ?, ?, ?, ?) RETURNING n",
            to, title, i.gist ?? "", i.ready ?? "", i.machine ?? "", JSON.stringify(i.links ?? []), i.urgent ? 1 : 0, me.addr, now, now, newId("w")],
          ...(i.line ? [["INSERT INTO lines (n, at, by, text, sys) VALUES (last_insert_rowid(), ?, ?, ?, 0)", now, me.addr, i.line] as Op] : []),
        ]);
        const n = (made![0] as { n: number }).n, like = similar(title, i.gist ?? "", open).map((s) => rowOf(project, s, sessions));
        said();
        trail("post", { n, board: to, state: "free" }, title);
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
      // чужой взятый тикет возвращают на доску, переписывают и закрывают человек и роль-хозяин доски
      const over = () => {
        if (was.state === "taken" && !mine && !me.human && roleOf(def.roles, me.addr) !== def.boards[was.board]?.owner)
          throw new Refusal("not_yours", `тикет ${id} держит ${holderName(was.holder!, sessions)}: вернуть на доску, переписать и закрыть чужой тикет может человек и роль-хозяин доски (${def.boards[was.board]?.owner})`);
      };
      const why = (act: string) => need(i.line, `${act} — со строкой line: кто решил и почему`);

      /** метка этой правки и условие «правка прошла»: по нему идут её строки и записи другого тикета */
      const rev = newId("w");
      const passed: Op = ["(SELECT rev FROM tickets WHERE n = ?) = ?", was.n, rev];
      /** что меняется у тикета и строки хронологии этой правки: sys — строка службы */
      const sets: Record<string, string | number | null> = {};
      const lines: { text: string; sys: boolean }[] = [];
      const sys = (word: string) => lines.push({ text: i.line ? `${word} — ${i.line}` : word, sys: true });
      /** записи другого тикета той же пачкой (слияние): идут, только если правка этого прошла */
      const also: Op[] = [];
      /** условие пачки на другой тикет: он не менялся с чтения */
      let guard: Op = [""];

      switch (i.do) {
        case "add":
          if (i.line === undefined && i.machine === undefined && i.links === undefined) throw new Refusal("bad_input", "дописать нечего: line, machine или links");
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
          sys("взял");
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
          Object.assign(sets, { state: "closed", holder: null, outcome: "dup" });
          guard = [" AND (SELECT rev FROM tickets WHERE n = ?) = ?", target.n, target.rev];
          const [done, ...mark] = passed;
          // строки переезжают в тикет, с которым слили; часть для машин и ссылки — и тикета, и данные самим действием — дописываются туда же
          also.push(
            [`UPDATE lines SET n = ? WHERE n = ? AND ${done}`, target.n, was.n, ...mark],
            [`UPDATE tickets SET machine = ?, links = ?, moved = ?, rev = ? WHERE n = ? AND ${done}`, [target.machine, was.machine, i.machine].filter(Boolean).join("\n"),
              JSON.stringify([...new Set([...(JSON.parse(target.links) as string[]), ...(JSON.parse(was.links) as string[]), ...(i.links ?? [])])]), now, rev, target.n, ...mark],
            [`INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, 1 WHERE ${done}`, target.n, now, me.addr, `слит ${id} «${was.title}» — ${i.line}`, ...mark],
          );
          sys(`слил с ${into}`);
          break;
        }
        case "close": {
          const outcome = need(i.outcome, "чем закрыть: outcome — done, dropped или false");
          if (outcome === "dup") throw new Refusal("bad_input", `дубль закрывает слияние: board_do {do: "merge", ticket, into}`);
          over();
          // «сделано» — только с фактом: закрывает человек; тикет со ссылкой на число книги метрик закрывает она, когда число в цели
          if (outcome === "done" && !me.human) throw new Refusal("no_fact", `«сделано» принимается только с фактом: тикет закрывает человек, а тикет со ссылкой на число (links: number:имя) — книга метрик, когда число в цели. Допиши, что сделано (do: "add"), и положи вопрос на доску человека`);
          if (outcome !== "done") why(`«${OUTCOME[outcome]}»`);
          Object.assign(sets, { state: "closed", holder: null, outcome, ...(outcome === "done" ? { fact: `подтвердил человек ${me.addr}` } : {}) });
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
        if (i.links) sets.links = JSON.stringify([...new Set([...(JSON.parse(was.links) as string[]), ...i.links])]);
      }

      const keys = Object.keys(sets);
      const [changedRows] = await d.batch([
        [`UPDATE tickets SET ${keys.map((k) => `${k} = ?`).join(", ")}${keys.length ? ", " : ""}moved = ?, rev = ? WHERE n = ? AND rev = ?${guard[0]} RETURNING n`, ...keys.map((k) => sets[k]!), now, rev, was.n, was.rev, ...guard.slice(1)],
        ...also,
        ...lines.map((l): Op => [`INSERT INTO lines (n, at, by, text, sys) SELECT ?, ?, ?, ?, ? WHERE ${passed[0]}`, was.n, now, me.addr, l.text, l.sys ? 1 : 0, ...passed.slice(1)]),
      ]);
      if (!changedRows!.length) {
        // тикет сменился между чтением и записью: второму из двух «взять» — отказ с именем держателя
        const s = await d.first<Stored>("SELECT * FROM tickets WHERE n = ?", was.n);
        if (i.do === "take" && s?.state === "taken") throw new Refusal("taken", `тикет ${id} уже взят: держит ${holderName(s.holder!, sessions)}`);
        throw new Refusal("changed", `тикет ${id} изменился, пока шла правка: перечитай его — board_get {ticket} — и повтори`);
      }
      said();
      const state = (sets.state as WsState | undefined) ?? was.state, to = (sets.board as string | undefined) ?? was.board;
      trail(i.do, { n: was.n, board: to, state, holder: "holder" in sets ? (sets.holder as string | null) : was.holder, outcome: sets.outcome as WsOutcome | undefined }, lines.map((l) => l.text).join("\n"), i.do === "merge" ? { into: i.into } : {});
      return { id, state, board: to, ...noted(notesOf(i.do === "edit" ? i : { line: i.line })) };
    }),
  ],
};
