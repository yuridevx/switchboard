// Картина мастерской из чтения досок — чистые правила: что с тикетом, за чем стоит работа, как стоят дела. Час, корень цепочки и «стоит» называет служба.
// чьё: page/d-shop — «Сверху — ответы на его вопросы», замер чтения 23 дек.: на проекте, который стоит целиком, причину не видел никто.
import { HUMAN, type MachineRow, type SessionRow, type WorkshopDef, type WsBoard, type WsRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { shopOf } from "./model.ts";

const NOW = Date.UTC(2026, 11, 23, 18), H = 3_600_000;
const s = (name: string, o: Partial<SessionRow> = {}, at = "far"): SessionRow => ({ callsign: `${name}@${at}`, state: "idle", by: "pult~me@x.y", since: 1, last: 1, spec: { name, cwd: "~", project: "p" }, ...o });
const t = (id: string, o: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: id, state: o.holder ? "taken" : "free", since: NOW - 48 * H, moved: NOW - 5 * H, ...o });
const def = { roles: { coder: { title: "", duties: "", boards: ["work"], at: "@far", cwd: "~", key: "k", model: "m" } }, boards: {}, checks: {}, numbers: {} } as unknown as WorkshopDef;
const board = (name: string, tickets: WsRow[], o: Partial<WsBoard> = {}): WsBoard => ({ name, title: name, about: "", owner: "coder", tickets, closed: {}, ...o });
const shop = (tickets: WsRow[], { asks = [], rows = [s("coder")], off, paused, ended }: { asks?: WsRow[]; rows?: SessionRow[]; off?: number; paused?: { at: number; by: string }; ended?: WsRow[] } = {}) =>
  shopOf([board("human", asks.map((x) => ({ ...x, board: "human" })), { owner: HUMAN }), board("work", tickets, { ended })], { sessions: Object.fromEntries(rows.map((r) => [r.callsign, r])), machines: { far: { name: "far", online: off === undefined, since: off ?? 1 } as unknown as MachineRow }, you: undefined } as unknown as Parameters<typeof shopOf>[1], NOW, { def, paused });
const says = (x: ReturnType<typeof shop>) => x.causes.map((c) => [c.hold, c.n]);

describe("что держит работу: у каждого стоящего и ждущего одна причина — та, на которой кончается его цепочка", () => {
  // чьё: слово владельца 24 дек. — вопросы не встречают его ни полосой, ни причиной: их счёт в шапке
  it("за вопросом человеку — обычные ждущие, причиной они не стоят", () => {
    const x = shop([t("a", { waits: ["q"], root: "q" }), t("b", { waits: ["a"], root: "q" })], { asks: [t("q", { by: "coder@far", behind: 2 })] });
    expect([says(x), ["a", "b", "q"].map((id) => x.items.get(id)!.fate)]).toEqual([[], ["wait", "wait", "you"]]);
  });
  it("проект на паузе — одна причина на всё, кроме вопросов и того, что в деле; час и автор — её", () => {
    const x = shop([t("free"), t("silent", { holder: "coder@far", stands: 1 }), t("waits", { waits: ["free"], root: "free" }), t("live", { holder: "busy@far" })], { rows: [s("coder"), s("busy", { state: "busy" })], asks: [t("q", { by: "coder@far" }), t("q2", { by: "coder@far", waits: ["free"], root: "free" })], paused: { at: NOW - 4 * H, by: "lead@far" } });
    expect(says(x)).toEqual([["pause", 3]]);
    expect(x.causes[0].since).toBe(NOW - 4 * H);
    expect(["free", "silent", "live", "q"].map((id) => x.items.get(id)!.fate)).toEqual(["wait", "wait", "work", "you"]);
  });
  it("машина без связи: стоят тикеты её сессий и ничьи, которые взять больше некому; сразу, не дожидаясь слова службы", () => {
    const x = shop([t("mine", { holder: "coder@far" }), t("free"), t("next", { waits: ["mine"], root: "mine" })], { off: NOW - 2 * H });
    expect(x.causes.map((c) => [c.hold, c.machine, c.since, c.n])).toEqual([["off", "far", NOW - 2 * H, 3]]);
    // строка у тикета спокойная: кричит одна причина сверху
    expect(x.open.filter((y) => y.fate === "stuck")).toEqual([]);
  });
  it("все, кто мог бы взяться, остановлены — причина в этом, а не в том, что никто не берёт", () => {
    expect(says(shop([t("free", { stands: 1 })], { rows: [s("coder", { state: "stopped" })] }))).toEqual([["stopped", 1]]);
  });
  it("никто не берёт и взяли и молчат — по слову службы «стоит»; держатель взялся — уже не стоит", () => {
    expect(says(shop([t("a", { stands: 1 }), t("b", { stands: 1 }), t("c", { stands: 1, holder: "coder@far" })]))).toEqual([["free", 2], ["silent", 1]]);
    expect(says(shop([t("c", { stands: 1, holder: "coder@far" })], { rows: [s("coder", { state: "busy" })] }))).toEqual([]);
  });
  it("один тикет — причина, когда его ждут двое и больше: он назван, остальные за ним; свой час — после очередей", () => {
    const root = t("root", { holder: "coder@far", term: { at: NOW + 20 * H, or: "сверю сутки" }, due: NOW + 20 * H, behind: 2 });
    const x = shop([root, t("a", { waits: ["root"], root: "root" }), t("b", { waits: ["root"], root: "root" }), t("c", { term: { at: NOW + H, or: "x" }, due: NOW + H }), t("d", { term: { at: NOW + 2 * H, or: "y" }, due: NOW + 2 * H }), t("e", { term: { at: NOW + 3 * H, or: "z" } })]);
    expect(x.causes.map((c) => [c.hold, c.n, c.x?.t.id])).toEqual([["ticket", 2, "root"], ["hour", 3, "c"]]);
  });
  it("сколько ждёт за тикетом во всём проекте, говорит служба: на одной доске — только её ждущие", () => {
    const x = shop([t("root", { holder: "coder@far", term: { at: NOW + H, or: "x" }, behind: 5 }), t("a", { waits: ["root"], root: "root" }), t("b", { waits: ["root"], root: "root" })]);
    expect([x.causes[0].n, x.of("work").causes[0].n]).toEqual([5, 2]);
  });
});

// чьё: снимок рабочего флота 24 дек. — срок стоит почти у каждого взятого, и «сейчас» показывало 2 тикета из 126 при девяти занятых сессиях
it("срок у взятого — ещё не ожидание: у занятой в руках то, что она назвала фразой, а не назвала — её единственный; их несколько — не гадаем; ждёт чужого — не в руках", () => {
  const term = { at: NOW + H, or: "проверить" }, own = (id: string, holder: string, o: Partial<WsRow> = {}) => t(id, { holder: `${holder}@far`, term, due: term.at, ...o }), said = (text: string) => ({ state: "busy" as const, now: { text, at: 1 } });
  const x = shop([own("p-w1", "names"), own("p-w2", "names", { moved: NOW }), own("p-w3", "quiet"), own("p-w4", "quiet", { moved: NOW }), own("p-w5", "idle", { moved: NOW }), own("p-w6", "waits", { waits: ["o/r#1"] }), t("p-w7", { holder: "both@far" }), own("p-w8", "both", { moved: NOW }), own("p-w9", "one")],
    { rows: [s("names", said("чиню w1, потом w2")), s("quiet", said("жду сборку")), s("idle", { now: { text: "w5", at: 1 } }), s("waits", said("w6")), s("both", said("пишу письмо")), s("one", said("пишу письмо"))] });
  expect([...x.items.values()].filter((y) => y.fate === "work").map((y) => y.t.id)).toEqual(["p-w1", "p-w7", "p-w9"]);
});
it("дела: чей срок ближе — выше, без срока ниже, готовые последними; части — сделанные и открытые", () => {
  const deed = (id: string, all: string[], o: Partial<WsRow> = {}) => t(id, { pieces: { all }, ...o }), done = (id: string) => t(id, { state: "closed", outcome: "done" });
  const x = shop([deed("late", ["l1", "l2"], { due: NOW + 40 * H }), deed("none", ["n1", "n2"]), deed("over", ["o1", "o2"]), deed("soon", ["s1", "s2"], { due: NOW + H }), t("l1"), t("l2"), t("n1"), t("s1")], { ended: [done("n2"), done("o1"), done("o2"), done("s2")] });
  expect(x.deeds.map((d) => [d.id, d.done.length, d.open.length])).toEqual([["soon", 1, 1], ["late", 0, 2], ["none", 1, 1], ["over", 2, 0]]);
});
it("правка не удержала число — причина начинается с круга", () => {
  const x = shop([t("a", { stands: NOW - 22 * H, round: 1 })]);
  expect(x.why(x.items.get("a")!)).toBe("круг 1: никто не берёт 22 ч");
});
