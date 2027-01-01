// Переезд с мастерской: прочесть открытое, закрыть прочитанное вместе с определением и часами, показать прежний тикет по номеру. Куда работа ложится, мастерская не
// знает: ей называют новые номера.
import { actingDef, bySerial, forHuman, HUMAN, newId, Serial, utcWord, WORKSHOP, type WsWhen } from "@sb/protocol";
import type { Ctx, Env } from "../../env.ts";
import type { Op } from "../../records.ts";
import { drop } from "../clock/contract.ts";
import type { Held, Leaving, Past } from "../work/contract.ts";
import { db, FREE_DUE, idOf, LINE, lineOp, MOVED, NAME, OPEN, parse, paused, placeIn, redefined, saved, type Stored, tookLine } from "./base.ts";
import { crew } from "./hands.ts";
import { HOME } from "./wake.ts";

type Row = Stored & { due: number | null; word: string | null; cond: string | null; gave: string | null; passes: number | null; asked: string | null };
const READ = `SELECT t.*, x.at AS due, x.text AS word, c.json AS cond, e.asker AS gave, e.passes, q.asker AS asked FROM tickets t LEFT JOIN terms x ON x.n = t.n LEFT JOIN conds c ON c.n = t.n LEFT JOIN errands e ON e.n = t.n LEFT JOIN questions q ON q.n = t.n`;
/** Метка открытого: сменилась — с чтения что-то завели, поправили или закрыли. */
const SEAL = `SELECT coalesce(group_concat(rev), '') || '|' || (SELECT count(*) FROM pending WHERE key LIKE '%:%') AS seal FROM (SELECT rev FROM tickets WHERE ${OPEN} ORDER BY n)`;
type Told = { n: number; at: number; by: string; text: string; sys: number };
const pastOf = (project: string, t: Row, lines: Told[], human: boolean): Past => ({
  from: idOf(project, t.n), title: t.title, gist: t.gist, ready: t.ready, machine: t.machine, links: JSON.parse(t.links) as string[], board: t.board, by: t.by, since: t.since, moved: t.moved, ...(t.outcome ? { end: t.outcome } : {}),
  ...(t.holder ? { holder: t.holder } : {}), ...(t.gave ?? (human && t.asked) ? { asker: (t.gave ?? t.asked)! } : {}), ...(t.passes ? { passes: t.passes } : {}), ...(human ? { human } : {}), ...(t.asked ? { question: true } : {}), ...(t.urgent ? { urgent: true } : {}), ...(t.key ? { key: t.key } : {}),
  ...(t.due === null ? {} : { term: { at: t.due, or: t.word ?? "", ...(t.cond ? { when: JSON.parse(t.cond) as WsWhen } : {}) } }), lines: lines.filter((l) => l.n === t.n).map((l) => ({ at: l.at, by: l.by, text: l.text, ...(l.sys === LINE.words ? {} : { sys: true }) })),
});

/** Чего держательница ещё не слышала: строки её тикета после последней побудки, взятия и передачи. */
const NEWS = `SELECT l.n, l.by, l.text FROM lines l JOIN tickets t ON t.n = l.n WHERE t.state = 'taken' AND l.sys <> ${LINE.told} AND l.rowid > coalesce((SELECT line FROM seen WHERE who = t.holder), 0)
  AND l.rowid > coalesce((SELECT max(x.rowid) FROM lines x WHERE x.n = l.n AND (${tookLine("x.sys")} OR x.sys = ${LINE.passed})), 0) ORDER BY l.rowid`;
/** Открытое проекта разом; держатель ушёл — тикет уже свободен. */
export async function leaving(ctx: Ctx, project: string): Promise<Leaving> {
  const own = await saved(ctx.env, ctx.fleet, project), p = placeIn(ctx, project), sessions = await crew(p, actingDef(project, own?.def));
  const [[seal], rows, held, gone, news, [pause]] = await p.d.batch([[SEAL], [`${READ} WHERE t.${OPEN} ORDER BY t.n`], [`SELECT ${HOME} AS box, key, text FROM pending WHERE key LIKE '%:%' ORDER BY rowid`], ["SELECT DISTINCT n FROM lines WHERE substr(text, 1, ?) = ?", MOVED.length, MOVED], [NEWS], ["SELECT at, text, who FROM pauseterm"]]) as unknown as [{ seal: string }[], Row[], { box: string; key: string; text: string }[], { n: number }[], Told[], { at: number; text: string; who: string }[]];
  const boards = own?.def.boards ?? {}, serial = (s: string) => Serial.safeParse(s).success, alive = (s: string) => !serial(s) || !!bySerial(sessions, s);
  const open = rows.map((t): Past => {
    const x = pastOf(project, t, [], forHuman({ owner: boards[t.board]?.owner ?? (own ? "" : HUMAN) }, t)), me = bySerial(sessions, t.holder)?.callsign, unheard = news.filter((l) => l.n === t.n && l.by !== me).map((l) => `${l.by}: ${l.text}`).join("\n");
    return { ...x, ...(x.asker && !alive(x.asker) ? { asker: undefined } : {}), ...(unheard ? { news: unheard } : {}) };
  });
  const boxes = held.flatMap(({ box, key, text }): Held[] => (serial(box) ? [{ key, text, to: box }] : key.startsWith("event:") && !text.startsWith(FREE_DUE) ? [{ key, text, role: box }] : []));
  if (pause) boxes.push({ key: "pause:term", text: `— мастерская стояла на паузе до ${utcWord(pause.at)}: ${pause.text}. Проект переехал на Верфь, паузы больше нет`, to: serial(pause.who) ? pause.who : "" });
  return { open, held: boxes, gone: gone.map((x) => idOf(project, x.n)), paused: !!(await paused(p.d)), seal: seal!.seal };
}
/** Закрыть прочитанное: тикеты — «снято» с новым номером, определение мастерской стёрто, часы сняты. Одной пачкой и только если с чтения ничего не сменилось.
 *  Побудок нет: закрытие по одному разбудило бы каждую держащую и каждую, чей тикет на него ссылался. */
export async function close(ctx: Ctx, project: string, seal: string, moved: ReadonlyMap<string, string>): Promise<boolean> {
  const p = placeIn(ctx, project), now = Date.now(), r = await p.d.batchUnless([`SELECT 1 FROM (${SEAL}) WHERE seal <> ?`, seal], [
    ...[...moved].flatMap(([from, to]): Op[] => { const { n } = parse(from); return [["UPDATE tickets SET state = 'closed', holder = NULL, outcome = 'dropped', moved = ?, rev = ? WHERE n = ?", now, newId("w"), n], lineOp({ text: `${MOVED}${to}`, sys: LINE.service }, WORKSHOP, now, ["n = ?", n])]; }),
    ...["terms", "conds", "errands", "questions", "pending", "paused", "pauseterm", "persist", "def"].map((t): Op => [`DELETE FROM ${t}`]),
  ]);
  if ("stopped" in r) return false;
  await drop(ctx.env, ctx.fleet, { prefix: `${NAME}/${project}/` });
  await redefined(p);
  return true;
}
/** Прежний тикет целиком, без строки о переезде: номера нет — undefined. */
export async function past(env: Env, fleet: string, project: string, id: string): Promise<Past | undefined> {
  const { project: of, n } = parse(id);
  if (of !== project) return undefined;
  const [rows, lines] = await db(env, fleet, project).batch([[`${READ} WHERE t.n = ?`, n], ["SELECT * FROM lines WHERE n = ? AND substr(text, 1, ?) <> ? ORDER BY rowid", n, MOVED.length, MOVED]]) as unknown as [Row[], Told[]];
  return rows[0] && pastOf(project, rows[0], lines, false);
}

