// Побудка «Мастерской»: событие сперва ложится в записи — строкой тикета или, если тикета у него нет, в ящик адресата (роли или сессии), —
// и только потом зовут: rouse — роль, toHolder — держателя тикета, tick — такт, resumed — снятие паузы. Все зовут одну wake: она берёт
// новое для работника с его прошлой побудки и везёт его машине одним запросом. Пауза, остановленный работник, «все с человеком» значат
// одно: не отправили — записи лежат и ждут следующей побудки.
// Взять новое — одна пачка: отметка работника сдвинута, строки его ящиков помечены этой отправкой, — поэтому из двух побудок рядом строку
// несёт одна. Машина приняла — помеченные строки сняты; отказала — вернулись в свои ящики, и отметка тоже. Worker умер, не дождавшись
// ответа, — строки возвращает первая побудка после предела отправки.
// Сводку работник получает новым ходом: занятому её строки копит очередь ввода его машины, ход не прерывается. Будят одного свободного
// работника; событие тикета с держателем — держателя: и сессию проекта вне ролей — по документу её строки картины флота, без нового на
// досках; «разбуди меня» в срок есть у любой сессии проекта. Тикет сам никого не будит. Такт идёт без модели и тих без повода: повод —
// новое на досках, ждущее событие либо свободный работник держит тикет, который ничего не ждёт.
import { CALL_MS, checkLink, latestModels, machineOf, type Model, modelFamily, modelFits, modelVersion, newId, openSpec, Refusal, type RoleDef, roleOf, roleSessions, say, sessionName, type SessionRow, WORKSHOP } from "@sb/protocol";
import type { Env, Outside } from "../../env.ts";
import { ask } from "../../machine.ts";
import type { Op } from "../../records.ts";
import { bySerial, cut, history, idOf, LINE, NAME, ours, parse, paused, type Shop, taken, tookLine, waiting } from "./base.ts";

/** Сколько строк одного рода несёт сводка: остальное работник прочтёт на досках. */
const NEWS_MAX = 20;

/* ===== Чем открыть работника: точное имя модели роли ===== */

/** Каталог моделей провайдера даёт хозяин ключей флота: key — имя ключа или вид аккаунтов. Он зовёт «Мастерскую» сам (события ключей
 *  идут проекту через неё), поэтому каталог — его слово ей, а не её импорт. Не назвал — у мастерской каталога нет: отказ словом. */
export type Catalog = (env: Env, w: Outside, fleet: string, key: string) => Promise<Model[]>;
let CATALOG: Catalog = async () => { throw new Refusal("catalog_failed", "каталога моделей у служб нет"); };
export const catalogBy = (run: Catalog): void => void (CATALOG = run);
/** Точное имя модели роли — оно встаёт в документ работника. Имя с числами версии — точное: роль держит эту версию, каталог не нужен.
 *  Слова без чисел — семейство: его последняя модель по каталогу провайдера роли, правилом договора. why — точного имени нет: каталог не
 *  ответил; bad — каталог ответил, а слова негодны: им не подошла ни одна модель или подошли модели разных семейств. */
type Exact = { model: string } | { why: string; bad?: true };
export async function exact(sh: Shop, r: Pick<RoleDef, "key" | "model">): Promise<Exact> {
  if (modelVersion(r.model).length) return { model: r.model };
  let list: Model[];
  try {
    list = await (sh.models.get(r.key) ?? sh.models.set(r.key, CATALOG(sh.env, sh.w, sh.fleet, r.key)).get(r.key)!);
  } catch (e) {
    // любой сбой каталога — отказ словом или обрыв ответа провайдера: побудка, которая уже взяла строки работника, из-за него не теряется
    return { why: `каталог ${r.key} не ответил — ${say(e)}` };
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

/* ===== Кого будят ===== */

/** Кого будят: нет row — сессии сейчас нет. У работника роли (role) машина откроет его или поднимет по документу роли r; taken — его
 *  позывной занят чужой сессией: работника нет и открыть его нельзя. Сессию проекта вне ролей открыл не проект, остановил и убрал
 *  человек — побудка её не открывает и не поднимает. */
type Worker = { callsign: string; role?: string; r?: RoleDef; row?: SessionRow; taken?: string };
export const workersOf = (project: string, role: string, r: RoleDef, sessions: SessionRow[]): Worker[] =>
  roleSessions(role, r).map((callsign) => {
    const row = sessions.find((s) => s.callsign === callsign), why = taken(project, sessions, callsign);
    return { callsign, role, r, ...(row && ours(project, row) ? { row } : {}), ...(why ? { taken: why } : {}) };
  });
/** Сессия проекта, которую будят по имени, — работник своей роли либо сессия вне ролей; чужая сессия и сессия без проекта — undefined. */
function workerOf(sh: Shop, row: SessionRow | undefined): Worker | undefined {
  if (!row || !ours(sh.project, row)) return undefined;
  const role = roleOf(sh.def.roles, row.callsign);
  return { callsign: row.callsign, row, ...(role ? { role, r: sh.def.roles[role]! } : {}) };
}
/** С работником говорит человек (отметка записи сессии): он занят, пока человек не скажет «дальше сама», — побудки роли (новое на
 *  досках, стук роли, событие на её адрес) идут мимо него. Строки своих тикетов держатель получает и с отметкой: они его, а не роли. */
const withHuman = (x: Worker) => !!x.row?.spec?.human;
/** Свободен — ход не идёт и человек с ним не работает: такого будят первым. */
const free = (x: Worker) => x.row?.state === "idle" && !withHuman(x);
/** Работника остановили: запускает его только просьба по имени. События роли и его тикетов его не будят — ждут его запуска. */
const stopped = (x: Worker) => x.row?.state === "stopped";
const alive = (x: Worker) => !!x.row && x.row.state !== "failed" && x.row.state !== "stopped";
/** Работники роли от держащего меньше тикетов: побудку получает менее занятый; при равенстве порядок прежний — по именам. */
async function byLoad(sh: Shop, role: string): Promise<Worker[]> {
  const held = new Map((await sh.d.all<{ holder: string; c: number }>("SELECT holder, count(*) AS c FROM tickets WHERE state = 'taken' GROUP BY holder")).map((x) => [x.holder, x.c]));
  const load = (x: Worker) => held.get(x.row?.serial ?? "") ?? 0;
  return workersOf(sh.project, role, sh.def.roles[role]!, await sh.sessions()).sort((a, b) => load(a) - load(b));
}
/** Кого будить событием роли: свободного; все заняты — первого живого без человека: побудка дождётся конца его хода; все живые с
 *  человеком — роль ждёт его слова; сессий нет — первого, чей позывной не занят чужой сессией: машина его откроет. */
const pick = (workers: Worker[]): Worker => workers.find(free) ?? workers.find((x) => alive(x) && !withHuman(x)) ?? workers.find(alive) ?? workers.find((x) => !x.taken) ?? workers[0]!;

/** Кому из роли отдать поручение: свободному, иначе менее занятому живому, кроме but; с кем работает человек, тех не берут, и сессию под
 *  поручение не открывают — держать его под именем роли некому. */
export async function handsIn(sh: Shop, role: string, but: string | null): Promise<SessionRow | undefined> {
  const able = (await byLoad(sh, role)).filter((x) => alive(x) && x.row!.state !== "stopping" && !withHuman(x) && x.row!.serial !== but);
  return (able.find(free) ?? able[0])?.row;
}

/* ===== Ящик ===== */

/** Ключ строки о событии: он у каждого события свой. Ключ числа вне цели — его имя: новая строка числа заменяет прежнюю. */
const EVENT = "event:";
/** Вид номера сессии: под ним — ящик сессии; роль с именем на «s-» под этот вид не подходит. */
const SERIAL_GLOB = "s-????????-????-????-????-????????????";
/** Ящик работника: у сессии — её номер, коллеге по роли чужое не приходит; сессии нет — роли. */
const boxOf = (me: Worker): string => me.row?.serial ?? me.role!;
/** Положить строку в ящик box: имя роли или номер сессии. Ответ — ключ строки. */
export async function put(sh: Shop, box: string, text: string, key = EVENT + newId()): Promise<string> {
  await sh.d.run("INSERT INTO pending (role, key, text) VALUES (?1, ?2, ?3) ON CONFLICT (role, key) DO UPDATE SET text = ?3", box, key, text);
  return key;
}
/** Строка в пути: «ящик метка-отправки», метка начинается часом отправки. В имени роли и номере сессии пробела нет. */
const SENT = "substr(role, instr(role, ' ') + 1)", HOME = "substr(role, 1, instr(role || ' ', ' ') - 1)";
/** Дольше этого отправка не живёт: каталог моделей и машина ждут не дольше CALL_MS каждый. Строка в пути старше — её Worker умер. */
const SEND_MS = 3 * CALL_MS;
/** Вернуть строки в пути в их ящики; у числа там уже новая строка — прежняя не нужна. */
const back = (which: string, param: string | number): Op[] => [
  [`UPDATE OR IGNORE pending SET role = ${HOME} WHERE instr(role, ' ') > 0 AND ${which}`, param],
  [`DELETE FROM pending WHERE instr(role, ' ') > 0 AND ${which}`, param],
];
/** Ящики после применения определения. Строки чисел — копия состояния книги по прежнему определению: число вне цели положит свою на
 *  следующем проходе. События — принятые стуки и события на адрес — не копия: они остаются и будут сказаны; роль убрана — сняты и её. */
export const boxesFor = (roles: string[]): Op => [`DELETE FROM pending WHERE key NOT LIKE '${EVENT}%' OR (${HOME} NOT GLOB '${SERIAL_GLOB}' AND ${HOME} NOT IN (SELECT value FROM json_each(?)))`, JSON.stringify(roles)];

/* ===== Сводка ===== */

/** Новое для работника: waits — строки ящиков, held — сколько среди них событий; own — строки его тикетов; board — новое на досках,
 *  fresh — сколько там новых тикетов; heard — до какой строки хронологии ему уже сказано. Взятое: done — машина приняла, undo — отказала. */
type News = { waits: string[]; held: number; own: string[]; board: string[]; fresh: number; heard: number; done: Op[]; undo: Op[] };
/** Что нового с прошлой побудки работника: строки его ящика и тикетов, которые он держит, а с boards — ящик его роли и её доски. Своё
 *  ему не пересказывается. Строки поручения — после последней передачи: с нею оно пришло своим вводом. Строки свободного тикета — с его последнего взятия: прежние писались, пока его держали; из повторов — последний.
 *  Без досок отметка о тикетах стоит на месте: новые он услышит побудкой с досками. take — взять: иначе только посмотреть. */
async function news(sh: Shop, me: Worker, boards: boolean, take: boolean): Promise<News> {
  const who = me.callsign, serial = me.row?.serial ?? "", now = Date.now(), sent = `${now}-${newId()}`;
  const boxes = JSON.stringify([serial, ...(boards && me.role ? [me.role] : [])]), on = JSON.stringify((boards && me.r?.boards) || []);
  const line = "coalesce((SELECT line FROM seen WHERE who = ?1), 0)", ticket = "coalesce((SELECT ticket FROM seen WHERE who = ?1), 0)";
  const free = "t.state = 'free' AND t.board IN (SELECT value FROM json_each(?2))", text = "SELECT l.n, l.by, l.text, t.title FROM lines l JOIN tickets t ON t.n = l.n";
  const [, , was, box, own, made, lines, top] = await sh.d.batch([
    ...back(`CAST(${SENT} AS INTEGER) < ?`, now - SEND_MS),
    ["SELECT line, ticket FROM seen WHERE who = ?", who],
    take
      ? ["UPDATE pending SET role = role || ' ' || ?1 WHERE role IN (SELECT value FROM json_each(?2)) RETURNING rowid AS at, key, text", sent, boxes]
      : ["SELECT rowid AS at, key, text FROM pending WHERE role IN (SELECT value FROM json_each(?))", boxes],
    [`${text} WHERE t.state = 'taken' AND t.holder = ?2 AND l.rowid > ${line} AND l.by <> ?1
        AND l.rowid > coalesce((SELECT max(x.rowid) FROM lines x WHERE x.n = l.n AND x.sys = ${LINE.passed}), 0) ORDER BY l.rowid LIMIT ${NEWS_MAX + 1}`, who, serial],
    [`SELECT n, board, title, by, urgent FROM tickets t WHERE ${free} AND n > ${ticket} AND by <> ?1 ORDER BY urgent DESC, n LIMIT ${NEWS_MAX + 1}`, who, on],
    [`${text} WHERE ${free} AND t.n <= ${ticket} AND l.rowid > ${line} AND l.by <> ?1
        AND l.rowid > coalesce((SELECT max(x.rowid) FROM lines x WHERE x.n = l.n AND ${tookLine("x.sys")}), 0)
        AND NOT (l.sys = ${LINE.again} AND EXISTS (SELECT 1 FROM lines y WHERE y.n = l.n AND y.sys = ${LINE.again} AND y.rowid > l.rowid)) ORDER BY l.rowid LIMIT ${NEWS_MAX + 1}`, who, on],
    ...(take ? [[`INSERT INTO seen (who, line, ticket) SELECT ?1, (SELECT coalesce(max(rowid), 0) FROM lines), ${boards ? "(SELECT coalesce(max(n), 0) FROM tickets)" : ticket} WHERE true
        ON CONFLICT (who) DO UPDATE SET line = excluded.line, ticket = excluded.ticket RETURNING line, ticket`, who] as Op] : []),
  ]);
  const waits = (box as { at: number; key: string; text: string }[]).sort((a, b) => a.at - b.at);
  const more = (rows: string[]) => (rows.length > NEWS_MAX ? [...rows.slice(0, NEWS_MAX), "— и ещё: доски — board_get"] : rows);
  const told = (word: string, rows: unknown) => more((rows as { n: number; by: string; text: string; title: string }[]).map((l) => `— ${word} ${idOf(sh.project, l.n)} «${l.title}»: ${l.by} — ${cut(l.text)}`));
  const at = was![0] ?? { line: 0, ticket: 0 }, mark = top?.[0];
  return {
    waits: waits.map((x) => x.text), held: waits.filter((x) => x.key.startsWith(EVENT)).length, own: told("твой", own), fresh: made!.length, heard: at.line as number,
    board: [
      ...more((made as { n: number; board: string; title: string; by: string; urgent: number }[]).map((t) => `— новый на доске «${sh.def.boards[t.board]?.title ?? t.board}»: ${idOf(sh.project, t.n)} «${t.title}»${t.urgent ? " · срочный" : ""} — от ${t.by}`)),
      ...told("свободный", lines),
    ],
    done: [[`DELETE FROM pending WHERE ${SENT} = ?`, sent]],
    // отметку с тех пор сдвинула соседняя побудка — она стоит, где та её поставила
    undo: mark ? [["UPDATE seen SET line = ?, ticket = ? WHERE who = ? AND line = ? AND ticket = ?", at.line!, at.ticket!, who, mark.line!, mark.ticket!], ...back(`${SENT} = ?`, sent)] : [],
  };
}

/** Предел ожидания тикета: ждёт ссылку и не менялся дольше — такт называет его держателю. Сутки: запрос на слияние и событие проекта
 *  приходят за часы; дольше — ожидание пора проверить. */
const WAIT_MS = 24 * 3_600_000;
/** Тикеты, которые работник держит и которые ничего не ждут. Свободному работнику с таким тикетом такт напоминает о нём. */
async function stalled({ d, project, def }: Shop, serial: string): Promise<Aside> {
  const held = await d.all<{ n: number; title: string; links: string; moved: number }>(
    "SELECT n, title, links, moved FROM tickets t WHERE state = 'taken' AND holder = ? AND NOT EXISTS (SELECT 1 FROM reminded r WHERE r.n = t.n AND r.moved = t.moved)", serial);
  const open = await waiting(d, project, def, held), now = Date.now(), asked = (l: string) => l.startsWith(checkLink(""));
  // срок придёт сам; ожидание без предела держало бы тикет молча: тикет, который ждёт и не менялся дольше предела, такт называет держателю.
  // Проверку, чей ответ «рано», спрашивает система, сколько бы ни шло: срок ожидания к ней не применяется
  const due = held.filter((t) => { const { waits, term } = open.get(t.n)!; return !term && (!waits.length || (!waits.some(asked) && now - t.moved > WAIT_MS)); });
  const tell = (t: (typeof held)[number]) => { const { waits } = open.get(t.n)!; return waits.length
    ? `— держишь ${idOf(project, t.n)} «${t.title}», он ждёт ${waits.join(", ")} дольше ${WAIT_MS / 3_600_000} ч: проверь, придёт ли это; не придёт — сними ссылку (unlink) или отдай на доску (give)`
    : `— держишь ${idOf(project, t.n)} «${t.title}», и он ничего не ждёт: продолжи, отдай на доску (give) или назови срок (in и or)`; };
  // одно напоминание до нового события в тикете: отметка ложится вместе с побудкой
  return { marks: due.map((t): Op => ["INSERT INTO reminded (n, moved) VALUES (?1, ?2) ON CONFLICT (n) DO UPDATE SET moved = ?2", t.n, t.moved]), lines: due.map(tell) };
}

/* ===== Побудка ===== */

/** Строки мимо ящика и отметки, которые лягут, когда побудка с ними уйдёт. heard — что было сказано работнику, когда их собрали: с тех пор
 *  соседняя побудка сказала ещё — строки устарели и не идут. */
type Aside = { lines: string[]; marks: Op[]; heard?: number };
const NONE: Aside = { lines: [], marks: [] };
/** Кого выбрали, ушла ли ему побудка и причина отказа машины. Не ушла и без причины — сказать нечего либо записи ждут следующей побудки. */
type Woken = { to: string; sent?: true; failed?: string };
/** Побудка работника и сессии вне ролей: новое для него — одним запросом его машине, в истории флота — строка «wake». aside — строки
 *  мимо ящика. Позывной занят чужой сессией — запроса машине нет: она адресует побудку по
 *  имени и отдала бы текст чужой сессии. */
async function wake(sh: Shop, me: Worker, source: string, boards: boolean, aside = NONE): Promise<Woken> {
  const to = me.callsign, at = { module: NAME, fleet: sh.fleet, project: sh.project, role: me.role, callsign: to };
  if ((me.role && stopped(me)) || (await paused(sh.d))) return { to };
  const n = await news(sh, me, boards, true), o = aside.heard === undefined || aside.heard === n.heard ? aside : NONE;
  const lines = [...o.lines, ...n.waits, ...n.own, ...n.board], text = lines.join("\n");
  if (!lines.length) return { to };
  // документ роли — с точным именем её модели: по нему машина откроет работника, а живого переведёт на эту модель. Точного имени нет —
  // побудка уходит без документа: живой работник будится как есть, причина — в журнале
  const name = sessionName(to), x = me.r && !me.taken ? await exact(sh, me.r) : undefined;
  if (x && "why" in x) sh.w.log.warn("побудка без документа роли: точного имени её модели нет", { ...at, why: x.why });
  const spec = x && "model" in x ? { spec: openSpec(name, sh.project, { ...me.r!, model: x.model }) } : {};
  const r = me.taken ? { ok: false as const, why: me.taken } : await ask(sh.w, sh.fleet, sh.trace, WORKSHOP, { type: "role.wake", to: `@${machineOf(to)}`, name, ...spec, text });
  await sh.d.batch(r.ok ? [...n.done, ...o.marks] : n.undo);
  if (!r.ok) sh.w.log.warn("сессия не разбужена", { ...at, why: r.why });
  await history(sh, { msg: "wake", kind: r.ok ? source : "failed", who: to, text: r.ok ? text : r.why, data: { ...(me.role ? { role: me.role } : {}), worker: to, source, lines: lines.length, ...(r.ok && (r.result as { queued?: boolean } | undefined)?.queued ? { queued: true } : {}) } });
  return r.ok ? { to, sent: true } : { to, failed: r.why };
}
/** Названному по имени — держателю тикета, просившей разбудить: занятому — только его ящик и строки его тикетов: новое на досках остаётся
 *  свободному работнику роли. Сессии нет — её откроет машина, и ждавшее роль придёт ей. */
const poke = (sh: Shop, me: Worker, source: string): Promise<Woken> => wake(sh, me, source, free(me) || !me.row);
/** Событие роли: text — строка, которой нет в тикете, — ложится в её ящик, и будят одного работника: свободного, из свободных — держащего
 *  меньше тикетов. Живые все с человеком — ящик ждёт их слова «дальше сама». */
export async function rouse(sh: Shop, role: string, source: string, text?: string): Promise<Woken> {
  if (text !== undefined) await put(sh, role, text);
  const me = pick(await byLoad(sh, role));
  return withHuman(me) ? { to: me.callsign } : wake(sh, me, source, true);
}
/** Строка службы в тикете будит его держателя — правило одно, здесь: держатель — сессия своего проекта, работник роли или вне ролей;
 *  строка придёт ему сводкой как новая строка его тикета, text — то, чего в тикете уже не прочесть (тикет закрыт). Событие запроса
 *  на слияние (pr) работника будит, только если его роль назвала этот будильник; у сессии вне ролей выбора нет — её будит. Человека,
 *  чужую сессию и ушедшую не будят. Ответ — держателю сказано: событие его, роли о нём не говорят. */
export async function toHolder(sh: Shop, holder: string | null | undefined, source: string, o: { text?: string; pr?: boolean } = {}): Promise<boolean> {
  const me = workerOf(sh, bySerial(await sh.sessions(), holder));
  if (!me) return false;
  if (o.text !== undefined) await put(sh, boxOf(me), o.text);
  if (!(o.pr && me.r && !me.r.wake?.pr)) await poke(sh, me, source);
  return true;
}
/** Такт роли, без модели. Каждому свободному работнику — тикеты, которые он держит и которые ничего не ждут. Новое на досках роли — по
 *  работнику на новый свободный тикет, от менее занятого: очередного будят, пока новых тикетов в его списке больше, чем уже разбужено
 *  ради досок; каждому — весь список. Кого доски не разбудили, отметку о тикетах не двигает: кусок остался свободным — услышит следующим
 *  тактом. Ждущее событие будит и без нового на досках; число вне цели само такт не будит. Сказать нечего — такт тихий: ни запроса
 *  машине, ни хода модели. heldOnly — роль без такта на снятии паузы: ей говорят ждавшее, а новое на досках без стука — нет. */
export async function tick(sh: Shop, role: string, heldOnly = false): Promise<void> {
  // сессию убрали — события, ждавшие её по имени, сняты: адресата нет
  await sh.d.run(`DELETE FROM pending WHERE role GLOB '${SERIAL_GLOB}' AND role NOT IN (SELECT value FROM json_each(?))`, JSON.stringify((await sh.sessions()).flatMap((x) => x.serial ?? [])));
  let told = 0;
  for (const me of (await byLoad(sh, role)).filter(free)) {
    const all = await news(sh, me, true, false), boards = !told || all.fresh > told || all.held > 0;
    if (heldOnly && !all.held) continue;
    const idle = me.row?.serial ? await stalled(sh, me.row.serial) : NONE;
    if (!idle.lines.length && !all.held && !(boards && all.board.length)) continue;
    if ((await wake(sh, me, "tick", boards, { ...idle, heard: all.heard })).sent && boards && all.board.length) told++;
  }
}
/** Пауза снята: накопленное сказано. Такт каждой роли раздаёт новое на досках и ждавшие события свободным работникам; потом каждой
 *  неостановленной сессии проекта — новые строки её тикетов и события, ждавшие её по имени. Числа и проверки идут со своего срока. */
export async function resumed(sh: Shop): Promise<void> {
  for (const [role, r] of Object.entries(sh.def.roles)) await tick(sh, role, !r.wake?.every);
  for (const row of await sh.sessions()) {
    const me = workerOf(sh, row);
    if (me && alive(me)) await wake(sh, me, "resume", false);
  }
}

/** Стук: кто, кому и о чём. to — позывной сессии, которой он назван: стук себе; без role — себе от сессии вне ролей. */
export type Knock = { project: string; role?: string; by: string; text: string; ticket?: string; to?: string };
/** Стук дошёл: названному, держателю названного тикета из этой роли либо роли. Роли или сессии больше нет — отказ словом. Машина отказала —
 *  тоже отказ, и стук не ждёт: просивший знает, что его не услышали. */
export async function knocked(sh: Shop, k: Knock): Promise<string> {
  const { roles } = sh.def, sessions = await sh.sessions();
  if (k.role && !roles[k.role]) throw new Refusal("no_role", `роли ${k.role} нет в определении мастерской проекта ${k.project}; есть: ${Object.keys(roles).join(", ") || "ролей нет"}`);
  const holder = !k.to && k.ticket ? (await sh.d.first<{ holder: string }>("SELECT holder FROM tickets WHERE n = ? AND state = 'taken'", parse(k.ticket).n))?.holder : undefined;
  const held = bySerial(sessions, holder);
  const me = k.role ? workersOf(sh.project, k.role, roles[k.role]!, sessions).find((x) => (k.to ? x.callsign === k.to : !!x.row && x.row === held)) : workerOf(sh, sessions.find((s) => s.callsign === k.to));
  if (!me && !k.role) throw new Refusal("not_woken", `сессия ${k.to} не разбужена: сессии ${k.to} в проекте ${k.project} нет`);
  const key = await put(sh, me ? boxOf(me) : k.role!, k.to === k.by ? `— ты просила разбудить: ${k.text}` : `— стук от ${k.by}${k.ticket ? ` о ${k.ticket}` : ""}: ${k.text}`);
  const r = me ? await poke(sh, me, "knock") : await rouse(sh, k.role!, "knock");
  if (!r.failed) return r.to;
  await sh.d.run("DELETE FROM pending WHERE key = ?", key);
  throw new Refusal("not_woken", `${k.role ? `работник роли ${k.role} не разбужен` : `сессия ${k.to} не разбужена`}: ${r.failed}`);
}
