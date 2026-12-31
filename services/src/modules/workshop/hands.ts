// Чьи руки: у кого тикет и что с ним, когда он переходит. Здесь записи поручений и их доставка — ввод сессии от имени того, кто дал или вернул, —
// сверка держателей с картиной флота и конец хода сессии. Кому что можно и куда тикет уходит, решают правила (errands.ts); правка тикета —
// одна на всех, edit основы. Доставка — сразу за записью: машина отказала — тикет возвращается туда, где был. Пауза мастерской поручения не
// держит: поручает сессия, а не мастерская.
import { bySerial, HUMAN, Serial, type SessionRow, WORKSHOP, type WorkshopDef } from "@sb/protocol";
import type { Ctx } from "../../env.ts";
import { ask } from "../../machine.ts";
import { sessionsOf } from "../../project.ts";
import type { Db } from "../../records.ts";
import { sameMachine } from "../work/contract.ts";
import { applied, cut, edit, history, holding, idOf, LINE, OPEN, type Place, placeIn, roleIn, type Shop, shopOf, type Stored, type Term, termOf, waiting } from "./base.ts";
import { type Errand, type Hand, type Handing, left, type Mine, oftenPassed, own, returned, turnEnd, turnWords, unfit } from "./errands.ts";
import { change, closing } from "./ticket.ts";
import { rouse, toHolder } from "./wake.ts";

type Row = { n: number; asker: string; passes: number; told: number };
const errandIn = (x: Omit<Row, "n">): Errand => ({ asker: x.asker, passes: x.passes, told: !!x.told });
/** Поручения открытых тикетов: номер → запись. */
export const errandsOf = async (d: Db): Promise<Map<number, Errand>> => new Map((await d.all<Row>(`SELECT n, asker, passes, told FROM errands WHERE n IN (SELECT n FROM tickets WHERE ${OPEN})`)).map((x) => [x.n, errandIn(x)]));
export const handOf = (project: string, t: Pick<Stored, "n" | "holder">, errand?: Errand): Hand => ({ id: idOf(project, t.n), holder: t.holder, ...(errand ? { errand } : {}) });
/** Может ли поручившая принять тикет назад: с ней вправе работать и человек. */
export const accepts = (project: string, sessions: SessionRow[], e: Errand): boolean => !unfit(bySerial(sessions, e.asker), project, true);
const nameOf = (sessions: SessionRow[], serial: string | null): string => bySerial(sessions, serial)?.callsign ?? serial ?? "доска";

/* ===== Доставка ===== */

/** С чем тикет едет: from — от чьего имени; line и machine — слова и данные этого действия. */
export type Parcel = { from: string; line?: string; machine?: string };
type Body = Pick<Stored, "n" | "title" | "gist" | "ready" | "machine">;
/** Текст ввода: дали — тикет целиком, вернули — ответ целиком. Предела длины нет, как нет его у сообщения. */
const letter = (id: string, t: Body, kind: "pass" | "back", o: Parcel): string => (kind === "back"
  ? [`${id} «${t.title}» — вернулось тебе: ${o.line ?? ""}`, o.machine, `Принимаешь — закрой: board_do {do: "close", ticket: "${id}", outcome: "done", line}. Не готово — передай назад: do "give", to, line.`]
  : [`${id} «${t.title}»`, t.gist, t.ready && `Готово, когда: ${t.ready}`, o.line, t.machine, `Сделано или не выходит — верни: board_do {do: "give", ticket: "${id}", line}, длинный ответ — в machine. Дело для другой сессии — передай: "give" и to.`]
).filter(Boolean).join("\n\n");
/** Отвезти поручение новому держателю — запросом его машине, мимо сводки: каждое поручение — свой ввод. Не взяла — причина словами. */
export async function deliver(sh: Shop, t: Body, p: Handing, o: Parcel): Promise<string | undefined> {
  const to = bySerial(await sh.sessions(), p.holder), id = idOf(sh.project, t.n);
  if (!to) return "сессии нет";
  const r = await ask(sh.w, sh.fleet, sh.trace, o.from, { type: "notice", to: to.callsign, kind: p.kind === "back" ? "result" : "task", ticket: id, text: letter(id, t, p.kind, o) });
  return r.ok ? undefined : r.why;
}

/** Что было у тикета до передачи: сюда он вернётся, если новому держателю поручение не дошло. */
export type Was = { t: Stored; errand?: Errand; term?: Term };
export async function wasOf({ d }: Pick<Place, "d">, t: Stored, errand?: Errand): Promise<Was> {
  const term = await termOf(d, t.n);
  return { t, ...(errand ? { errand } : {}), ...(term ? { term } : {}) };
}
/** Передача записана — отвезти. Не дошло — тикет снова там, где был, со строкой почему; ответ — причина. С тех пор тикет изменили — не
 *  трогается: ответ машины мог потеряться, а она уже за работой. На каждой десятой передаче зовут хозяйку доски: предела у передач нет, решает она. */
export async function handed(sh: Shop, was: Was, p: Handing, o: Parcel): Promise<string | undefined> {
  const read = () => sh.d.first<Stored>("SELECT * FROM tickets WHERE n = ?", was.t.n), now = (await read())!, sessions = await sh.sessions(), to = nameOf(sessions, p.holder);
  const why = await deliver(sh, now, p, o);
  if (why) {
    if ((await read())!.rev === now.rev)
      await edit(sh, now, { kind: "undelivered", by: WORKSHOP, set: { state: was.t.state, holder: was.t.holder }, errand: was.errand ?? null, term: was.term ?? null, lines: [{ text: `не дошло до ${to}: ${why}`, sys: LINE.service }], data: was.t.holder ? { to: nameOf(sessions, was.t.holder) } : {} });
    return why;
  }
  const owner = sh.def.boards[now.board]?.owner;
  if (oftenPassed(p.errand.passes) && owner && owner !== HUMAN)
    await sh.after(rouse(sh, owner, "passes", `— ${idOf(sh.project, now.n)} «${now.title}» передан ${p.errand.passes} раз: ${nameOf(sessions, was.t.holder)} ↔ ${to}. Предела нет, решаешь ты: дай идти дальше или останови — board_do {do: "give", ticket, line} ${p.errand.asker === p.holder ? "положит его на доску" : "вернёт его поручившей"}`));
  return undefined;
}

/** Поручение возвращает система: держатель ушёл или дважды кончил ход без решения. Поручившая принять не может либо ввод до неё не дошёл, а
 *  держателя уже нет — тикет на доске, обычный. gone — держателя нет. */
async function sendBack(sh: Shop, t: Stored, errand: Errand, o: { kind: "gone" | "auto"; line: string }): Promise<void> {
  const sessions = await sh.sessions(), hand = handOf(sh.project, t, errand), p = returned({ ...hand, errand }, accepts(sh.project, sessions, errand)), data = { was: t.holder };
  const toBoard = (x: Stored, text: string) => edit(sh, x, { kind: o.kind, by: WORKSHOP, set: { state: "free", holder: null }, lines: [{ text, sys: LINE.service }], data });
  if (p.kind === "board") return void (await toBoard(t, o.line));
  const was = await wasOf(sh, t, errand);
  if (!(await edit(sh, t, { kind: o.kind, by: WORKSHOP, set: { state: "taken", holder: p.holder }, errand: p.errand, lines: [{ text: `вернулось ${nameOf(sessions, p.holder)} — ${o.line}`, sys: LINE.passed }], data: { ...data, to: nameOf(sessions, p.holder) } }))) return;
  // запись уже верна; дорога к машине чтение досок не держит
  await sh.after((async () => {
    const why = await handed(sh, was, p, { from: WORKSHOP, line: o.line });
    if (!why || o.kind !== "gone") return;
    const now = await sh.d.first<Stored>("SELECT * FROM tickets WHERE n = ?", t.n);
    if (now?.state === "taken" && now.holder === t.holder) await toBoard(now, `${o.line}; поручившей не дошло: ${why}`);
  })());
}

/* ===== Кто ушёл ===== */

/** Держатель ушёл: его тикет — text, почему. */
export type Gone = { serial: string; text: string };
const TAKEN = "SELECT t.*, e.asker, e.passes, e.told FROM tickets t LEFT JOIN errands e ON e.n = t.n WHERE t.state = 'taken'";
type Taken = Stored & { asker: string | null; passes: number; told: number };
/** Сессии ушли: их ожидания сняты, прочие тикеты свободны, поручения — у поручивших; данные ими поручения остаются у держателей обычными тикетами, держателю — строка. */
async function depart(sh: Shop, taken: Taken[], gone: Map<string, string>): Promise<void> {
  const sessions = await sh.sessions();
  for (const { asker, passes, told, ...t } of taken) {
    const text = gone.get(t.holder!);
    if (asker === null) {
      if (text !== undefined) await edit(sh, t, { kind: "gone", by: WORKSHOP, set: { state: "free", holder: null }, lines: [{ text, sys: LINE.service }], data: { was: t.holder } });
      continue;
    }
    const errand = errandIn({ asker, passes, told });
    // ждала сама ушедшая: другому это ожидание не нужно
    if (own(errand)) { if (text !== undefined) await change(sh, t, { ...closing("dropped", "сессия ушла"), by: WORKSHOP, source: "ticket" }); continue; }
    if (text !== undefined) { await sendBack(sh, t, errand, { kind: "gone", line: text }); continue; }
    if (!gone.has(asker)) continue;
    const plain = left({ ...handOf(sh.project, t, errand), errand }, asker, false);
    if (plain?.kind === "plain" && (await edit(sh, t, { kind: "gone", by: WORKSHOP, errand: null, lines: [{ text: `поручившая ушла (${nameOf(sessions, asker)}): тикет теперь обычный, закрывает его держатель`, sys: LINE.service }], data: { was: asker } }))) await sh.after(toHolder(sh, t.holder, "ticket"));
  }
}
/** Работников остановило применение определения: их тикеты держать некому. */
export const release = async (sh: Shop, gone: Map<string, string>): Promise<void> => depart(sh, await sh.d.all<Taken>(TAKEN), gone);

/** Картина флота для досок проекта — и сверка держателей и поручивших с ней: сессии в картине нет (убрана) или она упала (failed) — ушла.
 *  Остановленная сессия и человек тикеты держат; переименованную и перенесённую находит постоянный номер. Из двух одновременных сверок
 *  проходит одна: правка идёт по метке тикета. def — определение проекта, который уже переезжает: действующего у него нет. */
export async function crew(p: Place, def?: WorkshopDef): Promise<SessionRow[]> {
  const sessions = await sessionsOf(p.w, p.fleet), taken = await p.d.all<Taken>(TAKEN), gone = new Map<string, string>();
  for (const serial of new Set(taken.flatMap((t) => [t.holder!, ...(t.asker ? [t.asker] : [])]))) {
    if (!Serial.safeParse(serial).success) continue;
    const row = bySerial(sessions, serial);
    if (!row || row.state === "failed") gone.set(serial, row ? `держатель ушёл: сессия ${row.callsign} упала` : "держатель ушёл: сессия убрана");
  }
  if (gone.size) await depart(shopOf(p, def ?? (await applied(p.env, p.fleet, p.project)).def, sessions), taken, gone);
  return sessions;
}

/* ===== Конец хода ===== */

/** Машина сессии говорит: ход кончается или сессия ушла (gone — почему). Поручений у неё нет — ответ сразу, картина флота и определение не
 *  читаются. Ушла — её поручения возвращаются, данные ею становятся обычными. Кончается ход: поручения без решения названы словами, и машина
 *  возвращает ход; названы уже были — тикет возвращается поручившей сам. С сессией говорит человек — слов нет. */
export async function turn(ctx: Ctx, i: { project: string; serial: string; gone?: string }): Promise<{ words?: string }> {
  const p = placeIn(ctx, i.project);
  const all = (await p.d.all<Taken>(`${TAKEN} AND e.asker IS NOT NULL AND (t.holder = ?1 OR e.asker = ?1) ORDER BY t.n`, i.serial)), held = all.filter((t) => t.holder === i.serial && !own(t));
  if (!(i.gone === undefined ? held : all).length) return {};
  const { def } = await applied(p.env, p.fleet, p.project), sessions = await sessionsOf(p.w, p.fleet), sh = shopOf(p, def, sessions), me = bySerial(sessions, i.serial);
  sameMachine(ctx, me?.callsign);
  if (i.gone !== undefined) { await depart(sh, all, new Map([[i.serial, `держатель ушёл: ${i.gone}`]])); return {}; }
  if (me?.spec.human) return {};
  const waits = await waiting(p.d, p.project, def, held), of = new Map(held.map((t) => [idOf(p.project, t.n), t]));
  const mine = held.map((t): Mine => { const w = waits.get(t.n)!; return { id: idOf(p.project, t.n), title: cut(t.title, 80), asker: nameOf(sessions, t.asker), told: !!t.told, decided: !!w.term || w.waits.length > 0 }; });
  const given = all.filter((t) => t.asker === i.serial && t.holder !== i.serial).map((t) => idOf(p.project, t.n));
  const r = turnEnd(mine, given, given.length ? await holding(p.d, p.project, def) : new Map());
  const who = me?.callsign ?? WORKSHOP, told = (ids: string[], to: 0 | 1) => (ids.length ? p.d.run("UPDATE errands SET told = ? WHERE n IN (SELECT value FROM json_each(?))", to, JSON.stringify(ids.map((id) => of.get(id)!.n))) : undefined);
  for (const [id, links] of r.link) {
    const { asker, passes, told: _told, ...t } = of.get(id)!;
    await edit(sh, t, { kind: "add", by: who, set: { links: JSON.stringify([...new Set([...(JSON.parse(t.links) as string[]), ...links])]) }, errand: { asker: asker!, passes, told: false }, lines: [{ text: `ждёт поручённое другим: ${links.join(", ")}`, sys: LINE.service }] });
  }
  await told(r.calm, 0);
  await told(r.say, 1);
  for (const id of r.back) { const { asker, passes, told: _told, ...t } = of.get(id)!; await sendBack(sh, t, { asker: asker!, passes, told: true }, { kind: "auto", line: "ход дважды кончился без решения" }); }
  const words = turnWords(mine, r);
  if (!words) return {};
  p.after(Promise.all(r.say.map((id) => history(p, { msg: "ticket", kind: "bounce", who, text: "ход кончался без решения по поручению — возвращён", data: { ticket: id, board: of.get(id)!.board, state: "taken", by: who, holder: i.serial } }))));
  return { words };
}
/** Что числится за сессией, которая убирает себя: взятые тикеты. Работник роли сдавать их не должен: держит дело роль. */
export async function owes(p: Place, serial: string): Promise<{ staff?: boolean; held: { id: string; title: string; how: string }[] }> {
  const sessions = await crew(p), { def } = await applied(p.env, p.fleet, p.project);
  if (roleIn(def, p.project, bySerial(sessions, serial))) return { staff: true, held: [] };
  return { held: (await p.d.all<{ n: number; title: string }>("SELECT n, title FROM tickets WHERE state = 'taken' AND holder = ? ORDER BY urgent DESC, since, n", serial)).map((t) => ({ id: idOf(p.project, t.n), title: t.title, how: "отдай со строкой, что сделано и что мешает: board_do give" })) };
}
