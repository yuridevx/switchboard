// Чтение досок и панели работы: своих записей у них нет — всё складывается в момент вопроса.
import { boardGet, panelGet, type PanelRow, pileOf, Refusal, type SessionRow, type WsBoard, type WsLine, type WsOutcome, type WsPieces, type WsRow, type WsTicket } from "@sb/protocol";
import { type Bound, type Env, handle } from "../../env.ts";
import type { Db } from "../../records.ts";
import { applied, holderName, idOf, ours, ownOf, parse, placeIn, roleIn, type Row, ROW, shop, type Stored, waiting, type Waits } from "./base.ts";
import type { Errand } from "./errands.ts";
import { crew, errandsOf } from "./hands.ts";
import { type Stand, standings } from "./standing.ts";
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

export const readHandlers: Bound[] = [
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
