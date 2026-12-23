// Чтение досок и панели работы: своих записей у них нет — всё складывается в момент вопроса.
import { boardGet, panelGet, type PanelRow, Refusal, type SessionRow, type WsBoard, type WsLine, type WsOutcome, type WsRow, type WsTicket } from "@sb/protocol";
import { type Bound, handle } from "../../env.ts";
import type { Db } from "../../records.ts";
import { applied, boardIn, full, holderName, idOf, ours, ownOf, parse, placeIn, roleIn, type Row, ROW, shop, shopOfTicket, type Stored, waiting, type Waits } from "./base.ts";
import type { Errand } from "./errands.ts";
import { crew, errandsOf } from "./hands.ts";
import { type Deed, deedsOf, type Stand, standings } from "./standing.ts";
import { workersOf } from "./wake.ts";

export const rowOf = (project: string, s: Row, sessions: SessionRow[], errand?: Errand): WsRow => ({
  id: idOf(project, s.n), board: s.board, title: s.title, state: s.state, ...(s.holder ? { holder: holderName(s.holder, sessions) } : {}), ...(s.urgent ? { urgent: true } : {}),
  since: s.since, moved: s.moved, ...(s.outcome ? { outcome: s.outcome } : {}), ...(s.key ? { key: s.key, count: s.count } : {}),
  ...(errand ? { asker: holderName(errand.asker, sessions), passes: errand.passes } : {}),
});

/** Ожидания в чтении досок: ссылок нет — поля нет. */
const shown = (is: Waits) => ({ ...(is.waits.length ? { waits: is.waits } : {}), ...(is.term ? { term: is.term } : {}) });
/** На чём держится тикет — в том же чтении: за ним никого — поля нет. */
const chained = (project: string, is: Stand) => ({ ...(is.root === undefined ? {} : { root: idOf(project, is.root) }), ...(is.behind.length ? { behind: is.behind.length } : {}), ...(is.stands === undefined ? {} : { stands: is.stands }) });

/** Куски и дорога дела — в том же чтении. */
const parted = (project: string, is?: Deed) => (is ? { pieces: is.pieces, ...(is.road ? { road: { ...is.road, ...(is.road.on === undefined ? {} : { on: idOf(project, is.road.on) }) } } : {}) } : {});

/** Круг тикета: сколько раз его проверки с расписанием ответили «нет» после «рано» — правка не удержала число. Счёт лежит у ответов
 *  проверок; кругов нет — тикета в ответе нет. */
async function roundsOf(d: Db, ns: number[]): Promise<Map<number, number>> {
  const rows = await d.all<{ n: number; r: number }>("SELECT n, sum(rounds) AS r FROM answers WHERE rounds > 0 AND n IN (SELECT value FROM json_each(?)) GROUP BY n", JSON.stringify(ns));
  return new Map(rows.map((a) => [a.n, a.r]));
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
      const open = all?.waits.get(s.n), stand = all?.stand.get(s.n), round = rounds.get(s.n), deed = all && (await deedsOf(p, def, [s], all, rounds)).get(s.n);
      const ticket: WsTicket = {
        ...rowOf(project, s, sessions, errands.get(s.n)), ...(open ? shown(open) : {}), ...(stand ? chained(project, stand) : {}), ...(round ? { round } : {}), ...parted(project, deed), by: s.by, gist: s.gist, ready: s.ready, ...(s.fact ? { fact: s.fact } : {}), machine: s.machine, links: JSON.parse(s.links) as string[],
        lines: (lines as unknown as (Omit<WsLine, "sys"> & { sys: number })[]).map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys ? { sys: true } : {}) })),
      };
      return { ticket };
    }
    const { def } = await applied(ctx.env, ctx.fleet, project);
    if (i.board !== undefined) boardIn({ def }, i.board);
    const closed = await d.all<{ board: string; outcome: WsOutcome; c: number }>("SELECT board, outcome, count(*) AS c FROM tickets WHERE state = 'closed' GROUP BY board, outcome");
    // цепочка идёт через доски: чего ждёт и на чём держится тикет, считается по всем открытым, какую бы доску ни спросили
    const errands = await errandsOf(d), all = await standings(p, def, sessions, errands), { open, waits, stand } = all, rows = open.filter((s) => i.board === undefined || s.board === i.board);
    const rounds = await roundsOf(d, open.map((s) => s.n)), deeds = await deedsOf(p, def, rows, all, rounds);
    const boards: WsBoard[] = Object.entries(def.boards).filter(([name]) => i.board === undefined || name === i.board).map(([name, b]) => ({
      name, title: b.title, about: b.about, owner: b.owner,
      tickets: rows.filter((s) => s.board === name).map((s) => ({ ...rowOf(project, s, sessions, errands.get(s.n)), ...shown(waits.get(s.n)!), ...chained(project, stand.get(s.n)!), ...(rounds.get(s.n) ? { round: rounds.get(s.n)! } : {}), ...parted(project, deeds.get(s.n)) })),
      closed: Object.fromEntries(closed.filter((c) => c.board === name).map((c) => [c.outcome, c.c])),
    }));
    return { boards };
  }),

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
];
