// Поручение — тикет, который одна сессия дала другой по имени и сама принимает. Здесь только правила, чистыми функциями: кто может передать,
// вернуть и закрыть, у кого тикет окажется, чем кончается ход сессии с поручениями в руках и что с ними, когда сессия ушла. Записи и побудки —
// у доски (workshop.ts). Договор — page/d-errand, раздел «Правила мастерской»; тупиков у этих правил нет: их перебирает
// workshop-errands.test.ts, все состояния нескольких сессий.
import { Refusal, type SessionRow } from "@sb/protocol";
import { loop } from "../work/contract.ts";

/** Запись поручения: asker — постоянный номер поручившей; passes — сколько было передач, возврат — тоже передача, а 0 — тикет себе; told —
 *  держателю уже сказано, что ход кончается без решения. Записи нет — тикет обычный. */
export type Errand = { asker: string; passes: number; told: boolean };
/** Тикет себе — ожидание: сессия положила его сама и никому не передавала. Решения в конце хода от него не ждут, а закрывает его её слово. */
export const own = (e: Pick<Errand, "passes"> | undefined): boolean => e?.passes === 0;
/** Тикет глазами правил: у кого он и чьё это поручение. */
export type Hand = { id: string; holder: string | null; errand?: Errand };
/** Кто действует: номер сессии (у человека его нет), человек ли это и хозяйка ли доски тикета. */
export type Actor = { serial: string | null; human: boolean; owner: boolean };
/** Где тикет после передачи: у сессии holder поручением либо на доске обычным тикетом. */
export type Handing = { kind: "pass" | "back"; holder: string; errand: Errand };
export type Passed = Handing | { kind: "board" };

/** Сколько передач — повод сказать хозяйке доски: предела у передач нет, но на каждой десятой решает она. */
const MANY = 10;
export const oftenPassed = (passes: number): boolean => passes % MANY === 0;

/** Почему сессии поручение не отдать; можно — undefined. back — возврат поручившей: с ней может работать и человек. */
export function unfit(row: SessionRow | undefined, project: string, back = false): string | undefined {
  if (!row) return "такой сессии нет";
  if (row.spec.project !== project) return row.spec.project ? `она в другом проекте — ${row.spec.project}` : "она без проекта";
  if (row.state === "stopped" || row.state === "stopping") return "она остановлена: запускает её session_start";
  if (row.state === "failed") return "она упала";
  if (!back && row.spec.human) return `с ней работает человек ${row.spec.human}`;
}

/** Поручить: первая передача; себе — тикет себе, передачи нет. Поручает только сессия — человек пишет сессии сам. */
export function give(me: Actor, to: string): Handing {
  if (me.human || !me.serial) throw new Refusal("bad_input", "поручает сессия сессии: человек пишет сессии сам — message");
  return { kind: "pass", holder: to, errand: { asker: me.serial, passes: to === me.serial ? 0 : 1, told: false } };
}
const handed = (e: Errand, to: string): Handing => ({ kind: to === e.asker ? "back" : "pass", holder: to, errand: { ...e, passes: e.passes + 1, told: false } });
/** Передать дальше — держатель, поручившая и человек, и только поручение: обычный тикет берут сами. Самой поручившей — это возврат. */
export function pass(t: Hand, me: Actor, to: string): Handing {
  if (!t.errand) throw new Refusal("bad_input", `тикет ${t.id} — не поручение: его берут сами. Отдай на доску — give без to — либо поручи новым: do "post" с to`);
  if (!me.human && me.serial !== t.holder && me.serial !== t.errand.asker) throw new Refusal("not_yours", `поручение ${t.id} передаёт тот, у кого оно, поручившая и человек`);
  if (to === t.holder) throw new Refusal("bad_input", `поручение ${t.id} уже у неё`);
  return handed(t.errand, to);
}
/** Отдать без адреса: держатель и хозяйка доски возвращают поручившей, поручившая и человек кладут на доску. asker — может ли поручившая
 *  принять (unfit с back); не может — поручение уходит на доску обычным тикетом. */
export function giveBack(t: Hand & { errand: Errand }, me: Actor, asker: boolean): Passed {
  const mine = me.human || me.serial === t.errand.asker;
  if (!mine && me.serial !== t.holder && !me.owner) throw new Refusal("not_yours", `поручение ${t.id} возвращает тот, у кого оно, поручившая, хозяйка доски и человек`);
  return mine ? { kind: "board" } : returned(t, asker);
}
/** Поручение возвращается: поручившей, если она может принять и оно не у неё, иначе на доску. */
export const returned = (t: Hand & { errand: Errand }, asker: boolean): Passed => (asker && t.errand.asker !== t.holder ? handed(t.errand, t.errand.asker) : { kind: "board" });

/** Закрыть, слить и переписать поручение — поручившая и человек: условие она назвала сама, и держатель под себя его не правит. */
export function closes(t: Hand, me: Actor): void {
  if (!t.errand || me.human || me.serial === t.errand.asker) return;
  throw new Refusal("not_yours", `поручение ${t.id} закрывает и переписывает поручившая: сделано — верни ей, board_do {do: "give", ticket: "${t.id}", line}: что вышло`);
}

/** Сессия ушла: её поручения возвращаются, а те, что она дала, остаются у держателей обычными тикетами. Ушедшая — и держатель, и поручившая —
 *  тикет на доску. undefined — тикета её уход не касается. */
export function left(t: Hand & { errand: Errand }, serial: string, asker: boolean): Passed | { kind: "plain" } | undefined {
  if (t.holder === serial) return returned(t, asker && t.errand.asker !== serial);
  return t.errand.asker === serial ? { kind: "plain" } : undefined;
}

/** Поручение в руках сессии, чей ход кончается. decided — чего-то ждёт: срок, запрос, тикет, проверка. */
export type Mine = { id: string; title: string; asker: string; told: boolean; decided: boolean };
/** Чем кончился ход: link — ссылка на своё поручение другому легла, дело ждёт его; calm — отметка «сказано» снята; say — сказать, что решения
 *  нет; back — сказано уже было, возвращается само; ring — почему ссылка не легла. */
export type Ended = { link: Map<string, string[]>; calm: string[]; say: string[]; back: string[]; ring: Map<string, string[]> };
/** Конец хода. mine — поручения в руках сессии; given — открытые, что она дала другим; open — ссылки открытых тикетов. Поручила другим и ждёт
 *  их — ссылки кладутся сами; замкнули бы кольцо — не кладутся, и решения нет: две сессии, поручившие друг другу, обе встать не могут. */
export function turnEnd(mine: readonly Mine[], given: readonly string[], open: ReadonlyMap<string, readonly string[]>): Ended {
  const r: Ended = { link: new Map(), calm: [], say: [], back: [], ring: new Map() }, graph = new Map(open);
  for (const t of mine) {
    const links = t.decided ? [] : given.filter((g) => {
      const path = loop(graph, t.id, [g]);
      if (path) r.ring.set(t.id, path);
      else graph.set(t.id, [...(graph.get(t.id) ?? []), g]);
      return !path;
    });
    if (links.length) r.link.set(t.id, links);
    if (t.decided || links.length) { if (t.told) r.calm.push(t.id); } else (t.told ? r.back : r.say).push(t.id);
  }
  return r;
}
/** Слова сессии, чей ход кончается без решения: каждое поручение, выходы и кольцо, если дело в нём. */
export function turnWords(mine: readonly Mine[], r: Pick<Ended, "say" | "ring">): string | undefined {
  if (!r.say.length) return undefined;
  const lines = r.say.map((id) => {
    const t = mine.find((x) => x.id === id)!, ring = r.ring.get(id);
    return `— ${id} «${t.title}» от ${t.asker}${ring ? `. Ждать своё поручение нельзя: вышло бы кольцо ${ring.join(" → ")}` : ""}`;
  });
  return [
    r.say.length > 1 ? "Ход не кончен: у тебя поручения без решения." : "Ход не кончен: у тебя поручение без решения.", ...lines,
    "Реши каждое через board_do: сделано или не выходит — верни, do \"give\" и line, что вышло; дело для другой — передай, \"give\" и to; ждёшь — назови срок, do \"add\", in и or, или положи в links то, чего ждёшь.",
    "Кончишь ход так же — вернётся поручившей само.",
  ].join("\n");
}
