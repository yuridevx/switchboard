// Список проекта — чистые правила: какие строки дерева видно и чьи тикеты в руках. Само дерево — protocol/src/place.test.ts.
// Источник: слово владельца 23 дек. 2026 — «папки и вложенность»; «держат тикеты, свободны и так далее — это визуал поверх сессии, а не группировка».
import { HUMAN, type SessionRow, treeOf, type WsBoard, type WsRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { branchId, folded, handsOf, seenOf, toggled } from "./worklist.ts";

const ME = "~me@x.y";
const row = (name: string, o: Partial<SessionRow> = {}): SessionRow => ({ callsign: `${name}@m`, state: "idle", by: "pult" + ME, since: 1, last: 1, spec: { name, cwd: "~" }, ...o });
const ask = { id: "q", kind: "question" as const, text: "?", at: 1, to: ME };
const ticket = (id: string, holder?: string, o: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: id, state: holder ? "taken" : "free", since: 1, moved: 1, ...(holder ? { holder: holder + "@m" } : {}), ...o });
const board = (tickets: WsRow[], owner = "lead"): WsBoard => ({ name: "work", title: "", about: "", owner, tickets, closed: {} });
const byCall = (rows: SessionRow[]) => Object.fromEntries(rows.map((s) => [s.callsign, s]));

describe("тикеты в руках", () => {
  it("стоит тот тикет, который назвала стоящим служба, пока держатель не взялся; остальные взятые — просто в руках; взятый на доске человека — тоже, а вопрос человеку не в счёт", () => {
    const old = { stands: 5 }, rows = [row("idle"), row("busy", { state: "busy" }), row("asks", { state: "waiting", ask }), row("limit", { state: "busy", wait: 9 }), row("runs", { background: true }), row("calm")];
    const hands = handsOf([board([ticket("a", "idle", old), ticket("b", "busy", old), ticket("c", "asks", old), ticket("d", "limit", old), ticket("e", "runs", old), ticket("f", "calm"), ticket("g", undefined, old), ticket("h", "gone", old), ticket("i", "calm", { waits: ["x#1"] })]), board([ticket("j", "idle", old), ticket("k", undefined, old)], HUMAN)], byCall(rows));
    expect([...hands].map(([c, h]) => [c.slice(0, -2), h.stuck.map((t) => t.id).join(), h.holds.map((t) => t.id).join()])).toEqual([["idle", "a,j", ""], ["busy", "", "b"], ["asks", "c", ""], ["limit", "d", ""], ["runs", "", "e"], ["calm", "", "f,i"], ["gone", "h", ""]]);
  });
});

describe("что видно из дерева", () => {
  const at = (n: string, i: number, under?: string) => row(n, { serial: `s-${n}`, since: i, ...(under ? { spec: { name: n, cwd: "~", under: `s-${under}` } } : {}) });
  const rows = [at("top", 1), at("mid", 2, "top"), at("leaf", 3, "mid"), at("side", 4, "top"), at("solo", 5)];
  const seen = (closed: string[], open?: string) => seenOf(treeOf(rows), closed, open && open + "@m").map((s) => s.spec.name);
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("ветка сама свёрнута, раскрытое помнится; внутри раскрытой своя ветка — снова свёрнута", () => {
    expect(seen([])).toEqual(["top", "solo"]);
    expect(seen(["+s-top"])).toEqual(["top", "mid", "side", "solo"]);
    expect(seen(["+s-top", "+s-mid"])).toEqual(["top", "mid", "leaf", "side", "solo"]);
    // раскрыта нижняя, а верхняя свёрнута: видна одна верхняя
    expect(seen(["+s-mid"])).toEqual(["top", "solo"]);
  });
  it("открытая сейчас видна и под свёрнутой — одной строкой, из любой глубины; в раскрытой — один раз, на своём месте", () => {
    expect(seen([], "leaf")).toEqual(["top", "leaf", "solo"]);
    expect(seen(["+s-top"], "leaf")).toEqual(["top", "mid", "leaf", "side", "solo"]);
    expect(seen(["+s-top", "+s-mid"], "leaf")).toEqual(seen(["+s-top", "+s-mid"]));
  });
  it("кто ни под кем не стоит и над кем не стоят, не сворачивается: сворачивать нечего", () => {
    const [top, solo] = treeOf(rows);
    expect([folded([], top), folded(["+s-top"], top), folded([], solo), folded(["s-solo"], solo)]).toEqual([true, false, false, false]);
  });
  it("свёрнутое помнится по постоянному номеру: сессия переехала и сменила позывной — ветка раскрыта", () => {
    const moved = rows.map((s) => (s.spec.name === "top" ? { ...s, callsign: "top@other" } : s));
    expect(seenOf(treeOf(moved), ["+s-top"]).map((s) => s.callsign)).toEqual(["top@other", "mid@m", "side@m", "solo@m"]);
    expect(branchId(moved[0])).toBe("s-top");
  });
  it("занятость, вопрос и непрочитанное строку не двигают", () => {
    const states: Array<Partial<SessionRow>> = [{ state: "busy" }, { state: "waiting", ask }, { state: "failed" }, { unread: [ME] }, { background: true }, { rest: { until: 9, text: "x" } }, { last: 99 }];
    const all = ["+s-top", "+s-mid"];
    for (const o of states) for (const c of ["solo", "mid", "leaf"]) expect(seenOf(treeOf(rows.map((s) => (s.spec.name === c ? { ...s, ...o } : s))), all).map((s) => s.spec.name)).toEqual(seen(all));
  });
  it("свёрнутое помнится одним списком: само свёрнутое — раскрытым, раскрытое — свёрнутым, повторное нажатие запись убирает", () => {
    expect(toggled([], "a")).toEqual(["a"]);
    expect(toggled(["a", "b"], "a")).toEqual(["b"]);
    expect(toggled([], "a", true)).toEqual(["+a"]);
    expect(toggled(["+a"], "a", true)).toEqual([]);
  });
});
