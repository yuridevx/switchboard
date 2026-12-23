// Эталоны картины флота деревом: порядок строк, верхняя позывным, свёртка до верхнего уровня, ветка. Дерево считает одна функция протокола.
import { afterEach, describe, expect, it } from "vitest";
import type { SessionRow } from "@sb/protocol";
import { ask, hangUp, host, page, row, trio } from "./kit.ts";

afterEach(hangUp);

type Brief = { callsign: string; under?: string; at?: number; spec?: { under?: string }; below?: { sessions: number; busy: number; waiting: number } };
const S = (n: number) => `s-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Строка сессии с номером и местом: under — номер верхней. */
const placed = (callsign: string, n: number, place: { under?: number; at?: number } = {}, extra: Partial<SessionRow> = {}): SessionRow => {
  const r = row(callsign, { serial: S(n), since: n, ...extra });
  return { ...r, spec: { ...r.spec, project: "site", ...(place.under !== undefined ? { under: S(place.under) } : {}), ...(place.at !== undefined ? { at: place.at } : {}) } };
};

/** Флот с двумя машинами; list — картина глазами Юры, say — машина назвала свои сессии. */
async function fleet(laptop: SessionRow[], server: SessionRow[] = []) {
  const t = await trio();
  const hosts = { laptop: await host(t.fleet, "laptop", t.laptop), server: await host(t.fleet, "server", t.server) };
  const py = await page(t.fleet, t.yuri);
  let n = 0;
  // строка-метка вне проекта: дошла она — флот принял и остальные строки этого приветствия, даже если ничего не прибавилось
  const say = async (m: "laptop" | "server", sessions: SessionRow[]) => {
    const mark = `mark-${++n}@${m}`;
    hosts[m].send({ type: "machine.hello", build: 1, sessions: [...sessions, row(mark)] });
    await py.next((f) => (f.type === "roster" || f.type === "roster.delta") && JSON.stringify(f).includes(mark));
  };
  await say("laptop", laptop);
  if (server.length) await say("server", server);
  const list = async (f: Record<string, unknown> = {}, key = t.yuri) => ((await ask(t.fleet, key, { type: "fleet.list", project: "site", ...f })).result as { sessions: Brief[] }).sessions;
  return { t, list, say };
}
const names = (rows: Brief[]) => rows.map((r) => r.callsign.split("@")[0]);

// чьё: договор page/d-session-tree, раздел «Договор»; слова владельца 23 дек.
describe("картина флота деревом", () => {
  // открыты по номерам: 1 lead, 2 solo; под lead — 3 a и 4 b, место b — перед a; под a — 5 deep
  const TREE = () => [placed("solo@laptop", 2), placed("deep@laptop", 5, { under: 3 }, { state: "busy" }), placed("a@laptop", 3, { under: 1 }), placed("b@laptop", 4, { under: 1, at: 2.5 }, { state: "waiting" }), placed("lead@laptop", 1)];

  it("строки идут в порядке дерева: верхняя, за ней её ветка; места нет — час открытия; under — позывной верхней, числа места в короткой строке нет", async () => {
    const { list } = await fleet(TREE());
    const rows = await list();
    expect(names(rows)).toEqual(["lead", "b", "a", "deep", "solo"]);
    expect(rows.map((r) => r.under)).toEqual([undefined, "lead@laptop", "lead@laptop", "a@laptop", undefined]);
    for (const r of rows) (expect(r).not.toHaveProperty("at"), expect(r).not.toHaveProperty("parent"));
  });

  it("fold — только верхний уровень, у строки счёт всей ветки; у сессии без ветки счёта нет; неймспейсов в ответе нет", async () => {
    const { t, list } = await fleet(TREE());
    const rows = await list({ fold: true });
    expect(names(rows)).toEqual(["lead", "solo"]);
    expect(rows[0]!.below).toEqual({ sessions: 3, busy: 1, waiting: 1 });
    expect(rows[1]).not.toHaveProperty("below");
    expect((await ask(t.fleet, t.yuri, { type: "fleet.list", fold: true })).result).not.toHaveProperty("spaces");
  });

  it("fold с отбором: верхняя остаётся, когда подошла не она, а кто-то под ней, — счёт только подошедших; не подошёл никто — её нет", async () => {
    const { list } = await fleet(TREE(), [placed("far@server", 6, { under: 1 })]);
    expect(await list({ fold: true, state: "waiting" })).toMatchObject([{ callsign: "lead@laptop", below: { sessions: 1, busy: 0, waiting: 1 } }]);
    expect(await list({ fold: true, q: "deep" })).toMatchObject([{ callsign: "lead@laptop", below: { sessions: 1, busy: 1, waiting: 0 } }]);
    expect(names(await list({ fold: true, machine: "server" }))).toEqual(["lead"]);
    expect(await list({ fold: true, q: "нет такой" })).toEqual([]);
  });

  it("under: позывной — её ветка на любую глубину; сессии с таким позывным нет — отказ словом", async () => {
    const { t, list } = await fleet(TREE());
    expect(names(await list({ under: "lead@laptop" }))).toEqual(["b", "a", "deep"]);
    expect(names(await list({ under: "a@laptop" }))).toEqual(["deep"]);
    expect(await list({ under: "solo@laptop" })).toEqual([]);
    expect(await ask(t.fleet, t.yuri, { type: "fleet.list", under: "ghost@laptop" })).toMatchObject({ ok: false, error: "not_found" });
  });

  it("верхняя на другой машине и её переезд: ветка на месте, в строке — новый позывной", async () => {
    const kids = [placed("a@laptop", 3, { under: 1 }), placed("solo@laptop", 2)];
    const { list, say } = await fleet(kids, [placed("lead@server", 1)]);
    expect((await list()).map((r) => [r.callsign, r.under])).toEqual([["lead@server", undefined], ["a@laptop", "lead@server"], ["solo@laptop", undefined]]);
    // переехала: номер тот же, машина и позывной другие
    await say("server", []);
    await say("laptop", [...kids, placed("chief@laptop", 1)]);
    expect((await list()).map((r) => [r.callsign, r.under])).toEqual([["chief@laptop", undefined], ["a@laptop", "chief@laptop"], ["solo@laptop", undefined]]);
  });

  it("верхнюю убрали — нижние в корне на своих местах, under в строке нет; остановлена — ветка на месте", async () => {
    const { list, say } = await fleet(TREE().map((s) => (s.callsign === "lead@laptop" ? { ...s, state: "stopped" as const } : s)));
    expect(names(await list({ under: "lead@laptop" }))).toEqual(["b", "a", "deep"]);
    await say("laptop", TREE().filter((s) => s.callsign !== "lead@laptop"));
    const rows = await list();
    expect(names(rows)).toEqual(["solo", "b", "a", "deep"]);
    expect(rows.map((r) => r.under)).toEqual([undefined, undefined, undefined, "a@laptop"]);
  });

  it("кольцо из двух правок разом: каждая сессия показана один раз, ни одна не потеряна; свёрнутый список их тоже держит", async () => {
    const ring = [placed("a@laptop", 1, { under: 2 }), placed("b@laptop", 2, { under: 1 }), placed("under@laptop", 3, { under: 2 }), placed("solo@laptop", 4)];
    const { list } = await fleet(ring);
    // кольцо висит на первой по месту и идёт после корневых
    expect(names(await list())).toEqual(["solo", "a", "b", "under"]);
    const folded = await list({ fold: true });
    expect(names(folded)).toEqual(["solo", "a"]);
    expect(folded[1]!.below).toMatchObject({ sessions: 2 });
  });

  it("одинаковое место у соседей: порядок один и тот же, в каком бы порядке машина их ни назвала", async () => {
    const same = [placed("x@laptop", 1, { at: 5 }), placed("y@laptop", 2, { at: 5 }), placed("z@laptop", 3, { at: 5 })];
    const { list, say } = await fleet(same);
    const was = names(await list());
    await say("laptop", same.toReversed());
    expect(names(await list())).toEqual(was);
  });

  it("отбор по состоянию и по словам: найденное — в порядке дерева, under называет верхнюю, даже если сама она в отбор не попала", async () => {
    const { list } = await fleet(TREE());
    expect((await list({ state: "busy" })).map((r) => [r.callsign, r.under])).toEqual([["deep@laptop", "a@laptop"]]);
    expect(names(await list({ q: "a@" }))).toEqual(["a"]);
  });

  it("верхняя на машине, до которой человек не достаёт: сессия стоит в корне, чужой позывной не выдан", async () => {
    const { t, list } = await fleet([]);
    const his = await host(t.fleet, "oleg-mac", t.omac), hers = await host(t.fleet, "anya-pc", t.apc);
    const all = await page(t.fleet, t.yuri);
    his.send({ type: "machine.hello", build: 1, sessions: [placed("lead@oleg-mac", 1)] });
    hers.send({ type: "machine.hello", build: 1, sessions: [placed("kid@anya-pc", 2, { under: 1 })] });
    // машины здороваются разом: чей кадр придёт первым, неизвестно
    const wait = new Set(["lead@oleg-mac", "kid@anya-pc"]);
    await all.next((x) => {
      if (x.type === "roster" || x.type === "roster.delta") for (const c of wait) if (JSON.stringify(x).includes(c)) wait.delete(c);
      return !wait.size;
    });
    expect((await list()).map((r) => [r.callsign, r.under])).toEqual([["lead@oleg-mac", undefined], ["kid@anya-pc", "lead@oleg-mac"]]);
    const mine = await list({}, t.anya);
    expect(mine.map((r) => r.callsign)).toEqual(["kid@anya-pc"]);
    expect(mine[0]).not.toHaveProperty("under");
  });
});
