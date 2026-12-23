// Список проекта — чистые правила: папки по словам позывного, порядок строк, чем сессия занята и куда встаёт перетащенная строка.
// Источник: слово владельца 23 дек. 2026 — «папки и вложенность»; «держат тикеты, свободны и так далее — это визуал поверх сессии, а не группировка».
import { HUMAN, type SessionRow, type WsBoard, type WsRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { emptyPicture } from "../store/fleet.ts";
import { type Cell, cellOf, type Hands, handsOf, layoutOf, toggled, within } from "./worklist.ts";

const ME = "~me@x.y";
const row = (name: string, o: Partial<SessionRow> & { parent?: string } = {}): SessionRow => {
  const { parent, ...rest } = o;
  return { callsign: `${name}@m`, state: "idle", by: "pult" + ME, since: 1, last: 1, spec: { name, cwd: "~", ...(parent ? { parent: parent + "@m" } : {}) }, ...rest };
};
const ask = { id: "q", kind: "question" as const, text: "?", at: 1, to: ME };
const ticket = (id: string, holder?: string, o: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: id, state: holder ? "taken" : "free", since: 1, moved: 1, ...(holder ? { holder: holder + "@m" } : {}), ...o });
const board = (tickets: WsRow[], owner = "lead"): WsBoard => ({ name: "work", title: "", about: "", owner, tickets, closed: {} });
const byCall = (rows: SessionRow[]) => Object.fromEntries(rows.map((s) => [s.callsign, s]));

describe("чем сессия занята: клетка карты и число счёта", () => {
  it("стоит тот тикет, который назвала стоящим служба, пока держатель не взялся; остальные взятые — просто в руках; взятый на доске человека — тоже, а вопрос человеку не в счёт", () => {
    const old = { stands: 5 }, rows = [row("idle"), row("busy", { state: "busy" }), row("asks", { state: "waiting", ask }), row("limit", { state: "busy", wait: 9 }), row("runs", { background: true }), row("calm")];
    const hands = handsOf([board([ticket("a", "idle", old), ticket("b", "busy", old), ticket("c", "asks", old), ticket("d", "limit", old), ticket("e", "runs", old), ticket("f", "calm"), ticket("g", undefined, old), ticket("h", "gone", old), ticket("i", "calm", { waits: ["x#1"] })]), board([ticket("j", "idle", old), ticket("k", undefined, old)], HUMAN)], byCall(rows));
    expect([...hands].map(([c, h]) => [c.slice(0, -2), h.stuck.map((t) => t.id).join(), h.holds.map((t) => t.id).join()])).toEqual([["idle", "a,j", ""], ["busy", "", "b"], ["asks", "c", ""], ["limit", "d", ""], ["runs", "", "e"], ["calm", "", "f,i"], ["gone", "h", ""]]);
  });
  it("порядок внимания: вопрос и сбой, ход, непрочитанное, вставшее, держит тикет, свободна; ждёт лимита дольше предела — стоит, хотя ход открыт", () => {
    const stuck: Hands = { stuck: [ticket("a", "s")], holds: [] }, holds: Hands = { stuck: [], holds: [ticket("a", "s")] };
    const cells: Array<[SessionRow, Hands | undefined, Cell]> = [[row("s", { state: "waiting", ask }), undefined, "ask"], [row("s", { state: "failed" }), stuck, "ask"], [row("s", { state: "busy", unread: [ME] }), holds, "run"], [row("s", { state: "busy", wait: 9 }), stuck, "stuck"], [row("s", { background: true }), undefined, "run"],
      [row("s", { unread: [ME] }), stuck, "new"], [row("s"), stuck, "stuck"], [row("s"), holds, "holds"], [row("s"), undefined, "free"], [row("s", { unread: ["~other@x.y"] }), undefined, "free"]];
    for (const [s, h, want] of cells) expect(cellOf(s, ME, h)).toBe(want);
  });
});

describe("раскладка проекта", () => {
  // порядок строк — уже порядок человека: раскладка внутри куска его не меняет
  const rows = [row("p-pin"), row("p-arch"), row("p-head"), row("p-kid", { parent: "p-head" }), row("p-job-1"), row("p-job-2"), row("p-job-old-1"), row("p-job-old-2"), row("p-solo")];
  const lay = (o: { closed?: string[]; open?: string; nested?: boolean; rows?: SessionRow[] } = {}) =>
    layoutOf(o.rows ?? rows, { id: "p", picture: { ...emptyPicture, sessions: byCall(o.rows ?? rows) }, pins: ["p-pin@m"], closed: o.closed ?? [], open: o.open && o.open + "@m", nested: o.nested ?? true });
  /** Список строками: папки в скобках, дочерняя — со стрелкой. */
  const text = (l: ReturnType<typeof lay>) => l.secs.flatMap((x) => [...(x.head ? [`[${x.head.word} ${x.head.held.length}${x.head.shut ? " ›" : ""}]`] : []), ...x.rows.map((r) => ">".repeat(r.depth) + r.s.spec.name.slice(2))]);
  it("закреплённая — сверху, под ней папки, под папками остальные; папка сама свёрнута и считает всех вложенных", () => {
    expect(text(lay())).toEqual(["pin", "[job 4 ›]", "arch", "head", ">kid", "solo"]);
    expect(lay().start).toBe("p-");
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»: закреплённый родитель своих дочерних не теряет
  it("закреплённый родитель стоит сверху вместе со своей веткой, а не без неё; закреплённая дочерняя — сама", () => {
    const with2 = [row("p-pin"), ...rows.slice(1), row("p-job-3", { parent: "p-pin" }), row("p-job-4", { parent: "p-job-3" })];
    expect(text(lay({ rows: with2 }))).toEqual(["pin", ">job-3", ">>job-4", "[job 4 ›]", "arch", "head", ">kid", "solo"]);
    expect(text(lay({ rows: [row("p-pin", { parent: "p-head" }), ...rows.slice(1)] }))).toEqual(text(lay()));
  });
  it("раскрытая папка: сначала подпапки — свёрнутые, пока их не раскрыли, — потом свои строки", () => {
    expect(text(lay({ closed: ["+p/p-job"] }))).toEqual(["pin", "[job 4]", "[old 2 ›]", "job-1", "job-2", "arch", "head", ">kid", "solo"]);
    expect(text(lay({ closed: ["+p/p-job", "+p/p-job-old"] })).slice(1, 7)).toEqual(["[job 4]", "[old 2]", "job-old-1", "job-old-2", "job-1", "job-2"]);
  });
  it("занятость, вопрос и непрочитанное строку не двигают: раскладка та же", () => {
    const states: Array<Partial<SessionRow>> = [{ state: "busy" }, { state: "waiting", ask }, { state: "failed" }, { unread: [ME] }, { background: true }, { rest: { until: 9, text: "x" } }, { last: 99 }];
    for (const o of states) for (const c of ["p-solo", "p-job-2", "p-kid"]) expect(text(lay({ rows: rows.map((s) => (s.spec.name === c ? { ...s, ...o } : s)) }))).toEqual(text(lay()));
  });
  it("открытая сессия видна и в свёрнутой папке — одной строкой под её заголовком; в раскрытой стоит на своём месте, один раз", () => {
    expect(text(lay({ open: "p-job-2" }))).toEqual(["pin", "[job 4 ›]", "job-2", "arch", "head", ">kid", "solo"]);
    // из подпапки — под той папкой, что свёрнута на виду
    expect(text(lay({ open: "p-job-old-1" })).slice(1, 3)).toEqual(["[job 4 ›]", "job-old-1"]);
    expect(text(lay({ open: "p-job-old-1", closed: ["+p/p-job"] })).slice(1, 6)).toEqual(["[job 4]", "[old 2 ›]", "job-old-1", "job-1", "job-2"]);
    expect(text(lay({ open: "p-job-2", closed: ["+p/p-job"] }))).toEqual(text(lay({ closed: ["+p/p-job"] })));
  });
  it("без «дочерних под родителем» дочерняя стоит своей строкой без отступа", () => {
    expect(text(lay({ nested: false }))).toEqual(["pin", "[job 4 ›]", "arch", "head", "kid", "solo"]);
  });
  it("брошенная строка встаёт только внутри своего куска: перед соседкой или в его конец; в чужой — нет", () => {
    const secs = ["ask1 ask2", "run1 run2 run3"].map((x) => ({ level: 0, rows: x.split(" ").map((c) => ({ s: row(c), depth: 0 })) })), c = (n: string) => n + "@m";
    const order = ["ask1", "run1", "ask2", "run2", "free", "run3"].map(c), to = (id: string, before: string | null) => within(secs, order, c(id), before && c(before));
    expect(to("run3", "run1")).toBe(c("run1"));
    // под последней своей: следующая строка — чужая, место — сразу за своей
    expect(to("ask1", "run1")).toBe(c("run2"));
    expect(to("run1", null)).toBeNull();
    // единственная в своём куске: вставать некуда, порядок не меняется
    const lone = [{ level: 0, rows: [{ s: row("one"), depth: 0 }] }, ...secs];
    expect([within(lone, order, c("one"), c("ask1")), within([...secs, lone[0]], order, c("one"), null)]).toEqual([undefined, undefined]);
    expect([to("run2", "ask2"), to("ask1", "run2"), to("ask1", null)]).toEqual([undefined, undefined, undefined]);
  });
  it("свёрнутое помнится одним списком: само свёрнутое — раскрытым, раскрытое — свёрнутым, повторное нажатие запись убирает", () => {
    expect(toggled([], "a")).toEqual(["a"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
    expect(toggled([], "a", true)).toEqual(["+a"]);
    expect(toggled(["+a"], "a", true)).toEqual([]);
  });
});
