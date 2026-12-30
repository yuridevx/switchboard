// Чтение досок и панели работы: своих записей у них нет — всё складывается в момент вопроса.
import { SERVICE } from "@memory/core";
import { boardGet, crewOf, forHuman, hasWords, HUMAN, kindOf, panelGet, type PanelRow, pileOf, prOf, Refusal, type SessionRow, type WorkshopDef, type WsBoard, type WsBrief, type WsLine, type WsOutcome, type WsRow, type WsTicket } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import type { Db } from "../../records.ts";
import { applied, AWAITS, bare, boardIn, CLOSED_OF, full, holderName, idOf, LINE, ownOf, parse, paused, type Place, placeIn, type Row, ROW, shop, shopOfTicket, type Stored, waiting, type Waits } from "./base.ts";
import { type Errand, own } from "./errands.ts";
import { crew, errandsOf } from "./hands.ts";
import { type Deed, deeds as splitIn, deedsOf, linking, type Stand, standings, usualOf } from "./standing.ts";

export const rowOf = (project: string, s: Row, sessions: SessionRow[], errand?: Errand): WsRow => ({
  id: idOf(project, s.n), board: s.board, title: s.title, state: s.state, ...(s.holder ? { holder: holderName(s.holder, sessions) } : {}), ...(s.urgent ? { urgent: true } : {}),
  since: s.since, moved: s.moved, ...(s.outcome ? { outcome: s.outcome } : {}), ...(s.key ? { key: s.key, count: s.count } : {}),
  ...(errand && !own(errand) ? { asker: holderName(errand.asker, sessions), passes: errand.passes } : {}),
});

/** Ожидания в чтении досок: ссылок нет — поля нет. Странице (page) час проверки идёт числом — в due тикета, — и в словах его нет. */
const shown = (is: Waits, page?: boolean) => ({ ...(is.waits.length ? { waits: page ? is.waits.map(bare) : is.waits } : {}), ...(is.term ? { term: is.term } : {}) });
/** На чём держится тикет — в том же чтении: за ним никого — поля нет. */
const chained = (project: string, is: Stand) => ({ ...(is.root === undefined ? {} : { root: idOf(project, is.root) }), ...(is.behind.length ? { behind: is.behind.length } : {}), ...(is.stands === undefined ? {} : { stands: is.stands }) });

/** Куски дела — в том же чтении; их номера — странице. */
const parted = (project: string, is?: Deed, page?: boolean) => (is ? { pieces: { ...is.pieces, ...(page && is.all ? { all: is.all.map((n) => idOf(project, n)) } : {}) } } : {});

/** Круг тикета: сколько раз его проверки с расписанием ответили «нет» после «рано» — правка не удержала число. Счёт лежит у ответов
 *  проверок; кругов нет — тикета в ответе нет. */
async function roundsOf(d: Db, ns: number[]): Promise<Map<number, number>> {
  const rows = await d.all<{ n: number; r: number }>("SELECT n, sum(rounds) AS r FROM answers WHERE rounds > 0 AND n IN (SELECT value FROM json_each(?)) GROUP BY n", JSON.stringify(ns));
  return new Map(rows.map((a) => [a.n, a.r]));
}

/** Сколько закрытых видит страница — за двое суток; сколько подошедших отдаёт поиск — самых свежих. */
const DAY = 86_400_000, ENDED_MS = 2 * DAY, FOUND_MAX = 60, /** по каким делам судят об обычном сроке */ USUAL_MS = 30 * DAY;
type Linked = Row & { links: string };

/** Имя в части для машин: запись (page/имя), файл путём — с любым расширением — либо одним именем, когда расширение у него кода: одно имя с точкой
 *  бывает и вызовом (keys.set). Адрес сайта и путь на диске — не имена проекта. Держит ли файл кто-то, решает страница (holds). */
const NAME = /(?<![\w/.:~@-])(?:page\/[\w-]+|(?:[\w.-]+\/)+[\w.-]*\w\.[a-z]\w{0,4}|[\w-][\w.-]*\.(?:[cm]?[jt]sx?|css|html|vue|go|rs|py|sql|cs|kts?|java|swift|cpp|hpp|rb|php|lua|sh|ps1))(?![\w/-])/g;
/** Что названо в тикете: каждое имя один раз, по порядку. К какому месту проекта это ложится, служба не знает — карту складывает страница. */
const namesIn = (machine: string): string[] => [...new Set(machine.match(NAME))];
/** Страницы, которые тикет назвал там же: сайты этого флота адресом до пути. */
const sitesIn = (machine: string, host?: string): string[] => (host ? [...new Set(machine.match(/https:\/\/[\w-]+(?:\.[\w-]+)+/g))].filter((u) => u.endsWith(host)) : []);

/** Что странице нужно сверх строки: у того, что ждёт человека, — о чём, кто завёл, кто спросил и что сказано последним после постановки; у закрытого — когда слит запрос из его ссылок, а у дела и у снятого с доски человека — и чем кончилось. */
async function pageOf({ d, env }: Place, def: WorkshopDef, rows: Linked[], sessions: SessionRow[], deeds?: ReadonlyMap<number, Deed>): Promise<(s: Linked) => Partial<WsRow>> {
  const prs = (s: Linked) => (JSON.parse(s.links) as string[]).flatMap((l) => prOf(l) ?? []), human = rows.filter((s) => forHuman({ owner: def.boards[s.board]?.owner ?? "" }, s));
  const ns = (l: Linked[]) => JSON.stringify(l.map((s) => s.n)), mine = human.filter((s) => s.state !== "closed");
  const [asks, facts, words, machines, wishes] = await d.batch([
    ["SELECT t.n, t.by, q.asker FROM tickets t LEFT JOIN questions q ON q.n = t.n WHERE t.n IN (SELECT value FROM json_each(?))", ns(mine)],
    ["SELECT link, min(at) AS at FROM facts WHERE word = 'merged' AND link IN (SELECT value FROM json_each(?)) GROUP BY link", JSON.stringify(rows.filter((s) => s.state === "closed").flatMap(prs))],
    // у закрытого — только сказанное вместе с закрытием: закрыла служба — слов нет, и прежняя рабочая строка была бы неправдой
    [`SELECT n, at, by, text FROM lines WHERE rowid IN (SELECT max(l.rowid) FROM lines l JOIN tickets t ON t.n = l.n WHERE l.n IN (SELECT value FROM json_each(?)) AND l.sys = ${LINE.words} AND l.by NOT LIKE '.%' AND CASE t.state WHEN 'closed' THEN l.at = t.moved ELSE l.at > t.since END GROUP BY l.n)`, ns([...human, ...rows.filter((s) => s.state === "closed" && deeds?.has(s.n))])],
    ["SELECT n, machine FROM tickets WHERE n IN (SELECT value FROM json_each(?))", ns(rows)],
    // словами человека тикет начался — он это просил; сказанное позже — ответ, а не просьба. tail — чем закрыли: ответ на его вопрос стоит там
    [`SELECT l.n, min(l.at) AS at, l.by, CASE t.state WHEN 'closed' THEN (SELECT json_object('at', e.at, 'by', e.by, 'text', e.text) FROM lines e WHERE e.n = l.n AND e.at = t.moved AND e.sys = ${LINE.words} AND e.by NOT LIKE '.%' ORDER BY e.rowid DESC LIMIT 1) END AS tail
      FROM lines l JOIN tickets t ON t.n = l.n WHERE l.n IN (SELECT value FROM json_each(?)) AND l.sys = ${LINE.words} AND l.by LIKE '~%' AND l.at < t.since + 60000 GROUP BY l.n`, ns(rows)],
  ]) as unknown as [{ n: number; by: string; asker: string | null }[], { link: string; at: number }[], (WsLine & { n: number })[], { n: number; machine: string }[], { n: number; at: number; by: string; tail: string | null }[]];
  const inner = new Set([...deeds?.values() ?? []].flatMap((x) => x.all ?? [])), wishOf = new Map(wishes.filter((x) => !inner.has(x.n)).map(({ n, tail: _, ...said }) => [n, said]));
  const refsOf = new Map(machines.map((m) => [m.n, [...namesIn(m.machine), ...sitesIn(m.machine, env.SITES_HOST)]]));
  const askOf = new Map(asks.map((a) => [a.n, a])), mergedAt = new Map(facts.map((x) => [x.link, x.at])), saidOf = new Map([...words, ...wishes.flatMap(({ n, tail }) => (tail ? { n, ...(JSON.parse(tail) as WsLine) } : []))].map(({ n, ...said }) => [n, askOf.has(n) || !SERVICE.test(said.text) ? said : { ...said, text: "" }]));
  return (s) => {
    const a = askOf.get(s.n), refs = refsOf.get(s.n) ?? [], at = s.state === "closed" ? prs(s).flatMap((l) => mergedAt.get(l) ?? []) : [];
    return { ...(a ? { by: a.by, ...(s.gist ? { gist: s.gist } : {}), ...(a.asker ? { asker: holderName(a.asker, sessions) } : {}) } : {}), ...(saidOf.has(s.n) ? { said: saidOf.get(s.n)! } : {}), ...(at.length ? { merged: Math.max(...at) } : {}), ...(refs.length ? { refs } : {}), ...(wishOf.has(s.n) ? { asked: wishOf.get(s.n)! } : {}) };
  };
}

/** Строка тикета в чтении досок и у самого тикета — одна. all — открытые тикеты проекта; у закрытого без кусков их не спрашивают; more — что прибавлено странице. */
const lineOf = (project: string, sessions: SessionRow[], errands: ReadonlyMap<number, Errand>, all: Awaited<ReturnType<typeof standings>> | undefined, rounds: ReadonlyMap<number, number>, deeds: ReadonlyMap<number, Deed> | undefined, more?: (s: Linked) => Partial<WsRow>) => (s: Linked): WsRow => {
  const is = all?.waits.get(s.n), stand = all?.stand.get(s.n), round = rounds.get(s.n);
  return {
    ...rowOf(project, s, sessions, errands.get(s.n)), ...(is ? shown(is, !!more) : {}), ...(stand ? chained(project, stand) : {}), ...(more && stand?.due !== undefined ? { due: stand.due } : {}),
    ...(round ? { round } : {}), ...parted(project, deeds?.get(s.n), !!more), ...more?.(s),
  };
};

/** Доски сессии одним списком: сначала то, что можно брать, потом свободные, которые чего-то ждут, потом взятые, за ними закрытые; срочные — впереди
 *  своих, прочий порядок прежний. Тикет на доске человека без срока ждёт его. named — спрошена не одна доска. */
export function briefOf(rows: WsRow[], boards: WorkshopDef["boards"], named: boolean): WsBrief[] {
  const rank = (t: WsRow) => (t.state === "closed" ? 3 : t.state === "taken" ? 2 : pileOf(t) === "ready" && boards[t.board]?.owner !== HUMAN ? 0 : 1) - (t.urgent ? 0.5 : 0);
  return [...rows].sort((a, b) => rank(a) - rank(b)).map(({ id, title, holder, urgent, waits, behind, stands, asker, outcome, term, board }) => ({ id, title, holder, urgent, waits, term: term?.at, behind, stands, asker, outcome, ...(named ? { board } : {}) }));
}

export const readHandlers: Bound[] = [
  handle(boardGet, async (said, ctx) => {
    const project = await shopOfTicket(ctx, said.project, said.ticket), i = { ...said, ...(said.ticket !== undefined ? { ticket: full(project, said.ticket) } : {}) };
    const p = placeIn(ctx, project), { d } = p, sessions = await crew(p);
    if (i.ticket !== undefined) {
      const { n } = parse(i.ticket);
      const [found, lines] = await d.batch([["SELECT * FROM tickets WHERE n = ?", n], ["SELECT at, by, text, sys FROM lines WHERE n = ? ORDER BY at, rowid", n]]);
      const s = found![0] as unknown as Stored | undefined;
      if (!s) throw new Refusal("no_ticket", `тикета ${i.ticket} нет`);
      // чего ждёт открытый тикет — тем же правилом, что доска и панель: и ответ «рано» проверки с расписанием
      // закрытый без кусков открывается, не читая определения
      const errands = await errandsOf(d), alone = s.state === "closed" && !(JSON.parse(s.links) as string[]).some((l) => ownOf(project, l) !== undefined), def = alone ? undefined : (await applied(ctx.env, ctx.fleet, project)).def;
      const all = def && await standings(p, def, sessions, errands), rounds = await roundsOf(d, [s.n, ...(all?.open ?? []).map((t) => t.n)]);
      const deeds = all && await deedsOf(p, [s], all, rounds), more = i.full ? await pageOf(p, def ?? (await applied(ctx.env, ctx.fleet, project)).def, [s], sessions, deeds) : undefined;
      const ticket: WsTicket = {
        ...lineOf(project, sessions, errands, all, rounds, deeds, more)(s), by: s.by, gist: s.gist, ready: s.ready, ...(s.fact ? { fact: s.fact } : {}), machine: s.machine, links: JSON.parse(s.links) as string[],
        lines: (lines as unknown as (Omit<WsLine, "sys"> & { sys: number })[]).map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys ? { sys: true } : {}) })),
      };
      return { ticket };
    }
    const { def } = await applied(ctx.env, ctx.fleet, project);
    if (i.board !== undefined) boardIn({ def }, i.board);
    // цепочка идёт через доски: чего ждёт и на чём держится тикет, считается по всем открытым, какую бы доску ни спросили
    const errands = await errandsOf(d), all = await standings(p, def, sessions, errands), { open } = all, me = sessions.find((x) => x.callsign === ctx.who.addr)?.serial;
    // чужое ожидание — не дело спросившей: по номеру оно читается, а в списке его видит страница
    const here = (s: Row) => (i.board === undefined || s.board === i.board) && (!!i.full || !own(errands.get(s.n)) || s.holder === me);
    const live = open.filter(here);
    // поиск: слова сверяет правило договора, а не база — кириллицу без регистра она не сравнит; номер — и коротким, и полным
    const q = i.find?.replaceAll(`${project}-`, ""), found = q === undefined ? undefined : (await d.all<Linked>(`SELECT ${ROW}, links FROM tickets WHERE state <> 'closed' OR NOT ${AWAITS} ORDER BY moved DESC`)).filter((s) => here(s) && hasWords(`${s.title} ${s.gist} w${s.n}`, q)).slice(0, FOUND_MAX);
    if (kindOf(ctx.who.addr) === "session" && !i.full) {
      const rest = await paused(d);
      return { tickets: briefOf((found ?? live).map(lineOf(project, sessions, errands, all, new Map(), undefined)), def.boards, i.board === undefined), ...(rest ? { paused: rest } : {}) };
    }
    // странице — и закрытое: за двое суток и куски открытых дел, сколько бы им ни было; списку проектов — только чем оно кончилось: дела за сутки и час последнего.
    // Номера недавних называет тот же счёт: второй проход по закрытым удвоил бы цену чтения
    const page = i.full && i.find === undefined, whole = (kindOf(ctx.who.addr) === "device" || i.full) && i.board === undefined && i.find === undefined, now = Date.now();
    const closed = await d.all<{ board: string; outcome: WsOutcome; c: number; late: string; past: string | null; self: string | null }>(
      // тикеты себе вычитаются своим счётом: условие у каждого закрытого удорожило бы чтение доски в полтора раза
      `SELECT board, outcome, sum(c) AS c, max(late) AS late, max(past) AS past, max(self) AS self FROM (SELECT board, outcome, count(*) AS c, json_group_array(n) FILTER (WHERE moved > ?) AS late,
          ${page && whole ? `json_group_array(json_array(n, moved, iif(outcome = 'done' AND key IS NULL AND moved > ${now - USUAL_MS}, links, '[]')))` : "NULL"} AS past, NULL AS self FROM tickets WHERE state = 'closed' GROUP BY board, outcome
        UNION ALL SELECT board, outcome, -count(*), NULL, NULL, json_group_array(n) FROM tickets WHERE +state = 'closed' AND ${AWAITS} GROUP BY board, outcome) GROUP BY board, outcome HAVING sum(c) > 0`, now - ENDED_MS);
    const rounds = await roundsOf(d, open.map((s) => s.n));
    const kin = page ? [...(await deedsOf(p, open, all, rounds)).values()].flatMap((x) => x.all ?? []) : [];
    const ended = whole || page ? (await d.all<Linked>(`SELECT ${ROW}, links FROM tickets WHERE ${CLOSED_OF} AND NOT ${AWAITS} ORDER BY moved DESC`, JSON.stringify([...kin, ...closed.flatMap((c) => JSON.parse(c.late) as number[])]))).filter(here) : [];
    const rows = found ?? live, deeds = await deedsOf(p, [...rows, ...ended], all, rounds), more = i.full ? await pageOf(p, def, [...rows, ...ended], sessions, deeds) : undefined;
    const line = lineOf(project, sessions, errands, all, rounds, deeds, more);
    const boards: WsBoard[] = Object.entries(def.boards).filter(([name]) => i.board === undefined || name === i.board).map(([name, b]) => ({
      name, title: b.title, about: b.about, owner: b.owner,
      tickets: rows.filter((s) => s.board === name).map(line),
      closed: Object.fromEntries(closed.filter((c) => c.board === name).map((c) => [c.outcome, c.c])),
      ...(page ? { ended: ended.filter((s) => s.board === name).map(line) } : {}),
    }));
    /** Обычный срок конца дела — по делам месяца и по тем, что идут: новых чтений нет, закрытые пришли со своим счётом. */
    const usual = () => {
      const self = new Set([...closed.flatMap((c) => JSON.parse(c.self ?? "[]") as number[]), ...[...errands].flatMap(([n, e]) => (own(e) ? n : []))]);
      const past = closed.flatMap((c) => (JSON.parse(c.past ?? "[]") as [number, number, string][]).flatMap(([n, moved, links]) => (self.has(n) ? [] : { n, moved, links: JSON.parse(links) as string[], outcome: c.outcome }))), mine = linking(all, self);
      return usualOf(splitIn([...past, ...mine], mine, { ended: past, rounds }, project), new Map(past.map((t) => [t.n, t.moved])), now);
    };
    const size = (s: Row) => deeds.get(s.n)?.all?.length ?? 0, over = whole ? ended.filter((s) => s.outcome === "done" && s.moved > now - DAY && size(s)).sort((a, b) => size(b) - size(a) || b.moved - a.moved).map((s) => ({ id: idOf(project, s.n), at: s.moved })) : undefined;
    const rest = await paused(d), made = ended.find((s) => s.outcome === "done" && s.moved > now - ENDED_MS && def.boards[s.board]?.owner !== HUMAN)?.moved;
    return { boards, ...(rest ? { paused: rest } : {}), ...(over ? { over, ...(made ? { made } : {}) } : {}), ...(page && whole ? { usual: usual() } : {}) };
  }),

  handle(panelGet, async (i, ctx) => {
    const project = await shop(ctx, i.project);
    const { def } = await applied(ctx.env, ctx.fleet, project);
    const p = placeIn(ctx, project), { d } = p, sessions = await crew(p);
    const held = await d.all<Row & { links: string }>(`SELECT ${ROW}, links FROM tickets WHERE state = 'taken' ORDER BY urgent DESC, since, n`);
    const waits = await waiting(d, project, def, held);
    const row = (s: SessionRow, role?: string): PanelRow => ({
      ...(role ? { role } : {}), callsign: s.callsign, state: s.state, ...(s.doing ? { doing: s.doing } : {}), ...(s.now ? { now: s.now } : {}), ...(s.last ? { last: s.last } : {}), ...(s.spec?.human ? { human: s.spec.human } : {}),
      tickets: held.filter((t) => t.holder === s.serial).map((t) => ({ id: idOf(project, t.n), title: t.title, ...(t.urgent ? { urgent: true } : {}), waits: waits.get(t.n)!.waits, ...(waits.get(t.n)!.term ? { term: waits.get(t.n)!.term!.at } : {}) })),
    });
    // кто на панели — правило договора, то же у страницы; у роли без единой сессии — строка «сессии нет»: одна роль, без позывного
    return { project, workers: crewOf(project, def.roles, sessions, (s) => held.some((t) => t.holder === s.serial)).map(({ role, s }) => (s ? row(s, role) : { role, tickets: [] })) };
  }),
];
