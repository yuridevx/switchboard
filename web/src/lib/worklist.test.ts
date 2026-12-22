// Список большого проекта — чистые правила: что на виду, что под складкой, в каком порядке и когда строка вправе сдвинуться.
// Источник: дизайн «большой проект на экране „Работа“» (принят владельцем 22 дек. 2026) и правило места, принятое хозяйкой доски в тот же день.
import { HUMAN, type SessionRow, type WsBoard, type WsRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { emptyPicture } from "../store/fleet.ts";
import { type Cell, cellOf, type Hands, handsOf, holding, layoutOf, type Pose, posed, toggled, within } from "./worklist.ts";

const ME = "~me@x.y";
const row = (name: string, o: Partial<SessionRow> & { parent?: string } = {}): SessionRow => {
  const { parent, ...rest } = o;
  return { callsign: `${name}@m`, state: "idle", by: "pult" + ME, since: 1, last: 1, spec: { name, cwd: "~", ...(parent ? { parent: parent + "@m" } : {}) }, ...rest };
};
const ask = { id: "q", kind: "question" as const, text: "?", at: 1, to: ME };
const ticket = (id: string, holder?: string, o: Partial<WsRow> = {}): WsRow => ({ id, board: "work", title: id, state: holder ? "taken" : "free", since: 1, moved: 1, ...(holder ? { holder: holder + "@m" } : {}), ...o });
const board = (tickets: WsRow[], owner = "lead"): WsBoard => ({ name: "work", title: "", about: "", owner, tickets, closed: {} });
const byCall = (rows: SessionRow[]) => Object.fromEntries(rows.map((s) => [s.callsign, s]));

describe("чем сессия стоит в списке", () => {
  it("вставшее — тикет взят, ничего не ждёт, а держатель не движется; ход, вопрос и фоновая работа — движение; доска человека не в счёт", () => {
    const rows = [row("idle"), row("busy", { state: "busy" }), row("asks", { state: "waiting", ask }), row("runs", { background: true }), row("waits")];
    const hands = handsOf([board([ticket("a", "idle"), ticket("b", "busy"), ticket("c", "asks"), ticket("d", "runs"), ticket("e", "waits", { waits: ["x#1"] }), ticket("f"), ticket("g", "gone")]), board([ticket("h", "idle")], HUMAN)], byCall(rows));
    expect([...hands].map(([c, h]) => [c, h.stuck.map((t) => t.id), h.waits.map((t) => t.id)])).toEqual([["idle@m", ["a"], []], ["waits@m", [], ["e"]], ["gone@m", ["g"], []]]);
  });
  it("порядок внимания: вопрос и сбой, ход, непрочитанное, вставшее, ждущее, свободна", () => {
    const stuck: Hands = { stuck: [ticket("a", "s")], waits: [] }, waits: Hands = { stuck: [], waits: [ticket("a", "s", { waits: ["x"] })] };
    const cells: Array<[SessionRow, Hands | undefined, Cell]> = [[row("s", { state: "waiting", ask }), undefined, "ask"], [row("s", { state: "failed" }), stuck, "ask"], [row("s", { state: "busy", unread: [ME] }), stuck, "run"], [row("s", { background: true }), undefined, "run"],
      [row("s", { unread: [ME] }), stuck, "new"], [row("s"), stuck, "stuck"], [row("s"), waits, "waits"], [row("s"), undefined, "free"], [row("s", { unread: ["~other@x.y"] }), undefined, "free"]];
    for (const [s, h, want] of cells) expect(cellOf(s, ME, h)).toBe(want);
  });
});

describe("строку двигает то, что случилось с сессией, а не то, что вы её открыли", () => {
  const pose = (s: SessionRow, hands?: Hands): Pose => ({ s, hands });
  /** Держит ли место сессия, открытая в виде was, когда теперь она now, а открыта open. */
  const holds = (was: Pose, now: Pose, open?: string) => holding(new Map([["s@m", was]]), () => now, open, ME).has("s@m");
  const fresh = row("s", { unread: [ME] });
  it("открытая сейчас стоит на месте, что бы с ней ни было", () => {
    for (const now of [row("s"), row("s", { state: "busy" }), row("s", { state: "waiting", ask }), row("s", { last: 9 })]) expect(holds(pose(fresh), pose(now), "s@m")).toBe(true);
  });
  it("прочитанная стоит и после ухода с неё; новый ход, его конец, вопрос или другой тикет — встаёт по новому состоянию", () => {
    expect(holds(pose(fresh), pose(row("s")), "other@m")).toBe(true);
    for (const now of [row("s", { state: "busy" }), row("s", { last: 9 }), row("s", { state: "waiting", ask }), row("s", { background: true })]) expect(holds(pose(fresh), pose(now), "other@m")).toBe(false);
    expect(holds(pose(row("s"), { stuck: [ticket("a", "s")], waits: [] }), pose(row("s")), "other@m")).toBe(false);
  });
  it("отдых кончился или снят — тоже случилось: отдыхающая места не держит", () => {
    const rests = row("s", { rest: { until: 9, text: "x" } });
    expect(holds(pose(rests), pose(rests), "other@m")).toBe(true);
    expect(holds(pose(rests), pose(row("s")), "other@m")).toBe(false);
  });
  it("открытая из складки после ухода возвращается в складку", () => {
    expect(holds(pose(row("s")), pose(row("s")), "s@m")).toBe(true);
    expect(holds(pose(row("s")), pose(row("s")), "other@m")).toBe(false);
  });
  it("удержанная стоит в картине прежней, остальное у неё — нынешнее; ушедшая из флота места не держит", () => {
    const p = { ...emptyPicture, sessions: byCall([row("s", { title: "новое имя", last: 9 })]) };
    expect(posed(p, new Map([["s@m", pose(fresh)]])).sessions["s@m"]).toMatchObject({ title: "новое имя", last: 1, unread: [ME] });
    expect(holding(new Map([["s@m", pose(fresh)]]), () => undefined, "s@m", ME).size).toBe(0);
  });
});

describe("раскладка проекта", () => {
  const rows = [row("p-ask", { state: "waiting", ask }), row("p-old", { state: "busy" }), row("p-kid", { state: "busy", parent: "p-head" }), row("p-read", { unread: [ME] }), row("p-head"), row("p-pin"), row("p-job-1"), row("p-job-2"), row("p-solo"), row("p-wait")];
  const hands = new Map<string, Hands>([["p-wait@m", { stuck: [], waits: [ticket("a", "p-wait", { waits: ["x"] })] }]]);
  const lay = (o: { closed?: string[]; open?: string; nested?: boolean; spaced?: boolean; rows?: SessionRow[] } = {}) =>
    layoutOf(o.rows ?? rows, { id: "p", picture: { ...emptyPicture, sessions: byCall(rows) }, cell: (s) => cellOf(s, ME, hands.get(s.callsign)), pins: ["p-pin@m"], closed: o.closed ?? [], open: o.open, nested: o.nested ?? true, spaced: o.spaced ?? true });
  /** Список строками: заголовки в скобках, дочерняя — со стрелкой. */
  const text = (l: ReturnType<typeof lay>) => l.secs.flatMap((x) => [...(x.head ? [`[${x.head.word} ${x.head.held.length}${x.head.shut ? " ›" : ""}]`] : []), ...x.rows.map((r) => ">".repeat(r.depth) + r.s.spec.name.slice(2))]);
  it("закреплённая — сверху; на виду — по порядку внимания, занятая дочерняя держит на виду свою голову; ждущее и свободное — под складками", () => {
    expect(text(lay())).toEqual(["pin", "ask", "read", "old", "head", ">kid", "[Держат тикет и ждут 1 ›]", "[Свободны 3 ›]"]);
    expect(lay().start).toBe("p-");
  });
  it("«Свободны» раскрыты — папками по словам позывного, папки закрыты; раскрытая папка показывает своих", () => {
    expect(text(lay({ closed: ["+p/~free"] })).slice(-3)).toEqual(["[Свободны 3]", "[job 2 ›]", "solo"]);
    expect(text(lay({ closed: ["+p/~free", "+p/p-job"] })).slice(-5)).toEqual(["[Свободны 3]", "[job 2]", "job-1", "job-2", "solo"]);
    expect(text(lay({ closed: ["+p/~free"], spaced: false })).slice(-4)).toEqual(["[Свободны 3]", "job-1", "job-2", "solo"]);
  });
  it("открытая сессия на виду, когда её складка свёрнута; раскрыта — стоит в ней", () => {
    expect(text(lay({ open: "p-solo@m" }))).toContain("solo");
    expect(text(lay({ open: "p-solo@m", closed: ["+p/~free"] })).filter((x) => x === "solo")).toHaveLength(1);
    expect(text(lay({ open: "p-solo@m", closed: ["+p/~free"] })).at(-1)).toBe("solo");
  });
  it("открытая видна и тогда, когда складка раскрыта, а папка закрыта; в спокойном проекте порядок остальных тот же", () => {
    const inFolder = text(lay({ open: "p-job-1@m", closed: ["+p/~free"] }));
    expect(inFolder.filter((x) => x === "job-1")).toHaveLength(1);
    expect(inFolder.indexOf("job-1")).toBeLessThan(inFolder.indexOf("[Свободны 2]"));
    const calm = { rows: rows.filter((s) => /job|solo/.test(s.callsign)), closed: ["p/p-job"] };
    expect(text(lay(calm))).toEqual(["[job 2 ›]", "solo"]);
    expect(text(lay({ ...calm, open: "p-job-1@m" }))).toContain("job-1");
  });
  it("все свободные — из одной папки: папка есть, хотя слово у них общее", () => {
    const some = rows.filter((s) => /ask|job/.test(s.callsign));
    expect(text(lay({ rows: some, closed: ["+p/~free"] }))).toEqual(["ask", "[Свободны 2]", "[job 2 ›]"]);
    expect(text(lay({ rows: some, closed: ["+p/~free", "+p/p-job"] })).slice(-3)).toEqual(["[job 2]", "job-1", "job-2"]);
  });
  it("без «дочерних под родителем» голова ветки не поднимается", () => {
    expect(text(lay({ nested: false }))).toEqual(["pin", "ask", "read", "old", "kid", "[Держат тикет и ждут 1 ›]", "[Свободны 4 ›]"]);
  });
  it("никто не занят и не зовёт — складок нет, папки раскрыты: список стоит как есть", () => {
    const quiet = lay({ rows: rows.filter((s) => /job|solo/.test(s.callsign)) });
    expect(quiet.quiet).toBe(true);
    expect(text(quiet)).toEqual(["[job 2]", "job-1", "job-2", "solo"]);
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
