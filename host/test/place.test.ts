// Эталоны места сессии в дереве: под кем стоит (under — постоянный номер верхней) и где среди соседей (at). Место меняют рука человека и сессия
// одним полем запроса: place {under, before}.
import { afterEach, describe, expect, it } from "vitest";
import { byPlace, type Place, type Seated } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import type { Module } from "../src/core/contract.ts";
import { make as points, SAVE_MS } from "../src/modules/points/points.ts";
import { make as work } from "../src/modules/work/work.ts";
import { serialOf, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined, old: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  await old?.stop();
  st = old = undefined;
});

const PULT = "pult~yuri@example.com";
const at = (name: string) => `${name}@laptop`;
const one = (name: string) => st!.kernel.sessions.get(at(name))!;
const doc = (name: string) => one(name).rec.spec as { under?: string; at?: number; project?: string; title?: string };
/** Под кем стоит: имя верхней по номеру в записи; null — в корне. */
const under = (name: string) => {
  const s = doc(name).under;
  return s === undefined ? null : ([...st!.kernel.sessions.values()].find((x) => x.rec.serial === s)?.callsign.split("@")[0] ?? s);
};
const seat = (name: string): Seated => ({ callsign: at(name), serial: one(name).rec.serial, since: one(name).rec.since, spec: doc(name) });
/** Соседи под верхней по порядку места: порядок — правило договора. */
const row = (upper: string | null, ...names: string[]) => names.filter((n) => under(n) === upper).sort((a, b) => byPlace(seat(a), seat(b)));
/** Перенос; часы идут: два переноса подряд — не один миг. */
const move = (name: string, place: Place, from = PULT) => (st!.clock.advance(1000), st!.request("session.update", { to: at(name), place }, from));
const open = (name: string, o: { place?: Place; spec?: object; prompt?: string } = {}, from = PULT) =>
  (st!.clock.advance(1000), st!.request("session.open", { to: "@laptop", spec: { name, cwd: st!.dir, ...o.spec }, ...(o.place ? { place: o.place } : {}), ...(o.prompt ? { prompt: o.prompt } : {}) }, from));
/** Стенд с корневыми сессиями: открыты по порядку, каждая на секунду позже. */
const fleet = async (...names: string[]) => {
  st = await stand({ modules: [chat(), work()] });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }, { id: "docs", name: "Документы", members: [] }] });
  away();
  for (const n of names) (await st.open(n, {}, PULT), st.clock.advance(1000));
};
/** Картина флота: сессии других машин. */
const away = (...rows: Array<{ callsign: string; serial: string; under?: string; at?: number }>) =>
  void (st!.services.handlers["fleet.list"] = () => ({ machines: [], people: [], sessions: rows.map(({ callsign, serial, ...place }) => ({ callsign, serial, state: "idle", by: PULT, since: 1, spec: { name: callsign.split("@")[0], cwd: "~", ...place } })) }));

// чьё: слова владельца 23 дек. («нативно на уровне моделей а не лейблев», «форк рядом да») и договор page/d-session-tree
describe("под кем стоит", () => {
  it("сессию открыла сессия — новая стоит под ней, последней; открыл человек — в корне; under: null — в корне, проект открывшей", async () => {
    await fleet();
    await st!.open("lead", { project: "site" }, PULT);
    for (const n of ["one", "two"]) expect((await open(n, {}, at("lead"))).ok).toBe(true);
    expect(doc("one").under).toBe(one("lead").rec.serial);
    expect(row("lead", "two", "one")).toEqual(["one", "two"]);
    await open("own");
    expect((await open("free", { place: { under: null } }, at("lead"))).ok).toBe(true);
    expect([under("own"), under("free"), doc("free").project]).toEqual([null, null, "site"]);
    // открывшая записана и номером: адрес у неё сменится, номер — нет. Человеку номера не положено
    expect(["one", "free", "own", "lead"].map((n) => one(n).row().openerSerial)).toEqual([one("lead").rec.serial, one("lead").rec.serial, undefined, undefined]);
    // прежнего поля нет ни у кого
    for (const n of ["one", "own", "free"]) expect(doc(n)).not.toHaveProperty("parent");
  });

  it("место называют позывным, хранится номер — в записи и в строке флота; under: null возвращает в корень; кто открыл, перенос не меняет", async () => {
    await fleet("lead", "kid");
    const by = one("kid").rec.by;
    // применённое называет ответ: у машины на прежней сборке слова place в нём нет
    expect(await move("kid", { under: at("lead") }, at("lead"))).toMatchObject({ ok: true, result: { now: ["place"], later: [] } });
    expect(doc("kid").under).toBe(one("lead").rec.serial);
    expect(st!.link.rows(at("kid")).at(-1)!.row).toMatchObject({ spec: { under: one("lead").rec.serial } });
    expect(one("kid").rec.by).toBe(by);
    expect(await move("kid", { under: null })).toMatchObject({ ok: true });
    expect(doc("kid")).not.toHaveProperty("under");
  });

  it("открыть сразу на названном месте: под третьей и перед соседом", async () => {
    await fleet("lead", "a", "b");
    for (const n of ["a", "b"]) await move(n, { under: at("lead") });
    expect((await open("c", { place: { before: at("b") } })).ok).toBe(true);
    expect(row("lead", "a", "b", "c")).toEqual(["a", "c", "b"]);
  });

  it("под саму себя и под ту, что стоит под ней на любой глубине, — отказ bad_input, место прежнее; сессии нет — not_found", async () => {
    await fleet("a", "b", "c");
    await move("b", { under: at("a") });
    await move("c", { under: at("b") });
    for (const upper of ["a", "b", "c"]) expect(await move("a", { under: at(upper) })).toMatchObject({ ok: false, error: "bad_input" });
    for (const place of [{ under: at("ghost") }, { under: "ghost@server" }, { before: at("ghost") }]) {
      away();
      expect(await move("c", place)).toMatchObject({ ok: false, error: "not_found" });
    }
    expect((await open("d", { place: { under: at("ghost") } })).error).toBe("not_found");
    expect(st!.kernel.sessions.has(at("d"))).toBe(false);
    expect([under("a"), under("b"), under("c")]).toEqual([null, "a", "b"]);
  });

  it("верхняя на другой машине: номер — из картины флота; кольцо через чужую машину — отказ", async () => {
    await fleet("kid");
    const lead = serialOf("lead@server"), deep = serialOf("deep@server");
    away({ callsign: "lead@server", serial: lead }, { callsign: "deep@server", serial: deep, under: one("kid").rec.serial });
    expect(await move("kid", { under: "lead@server" })).toMatchObject({ ok: true });
    expect(doc("kid").under).toBe(lead);
    expect(await move("kid", { under: "deep@server" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(doc("kid").under).toBe(lead);
  });

  it("верхняя другого проекта — отказ not_found; сменили проект — место в записи прежнее, и ветка, доехав, складывается снова; место и проект одной правкой — под верхней нового", async () => {
    await fleet();
    await st!.open("lead", { project: "site" }, PULT);
    await st!.open("chief", { project: "docs" }, PULT);
    await st!.open("kid", { project: "site" }, PULT);
    expect(await move("kid", { under: at("chief") })).toMatchObject({ ok: false, error: "not_found" });
    await move("kid", { under: at("lead") });
    expect(await st!.request("session.update", { to: at("kid"), patch: { project: "docs" } }, PULT)).toMatchObject({ ok: true });
    expect([doc("kid").project, under("kid")]).toEqual(["docs", "lead"]);
    expect(await st!.request("session.update", { to: at("kid"), patch: { project: "site" }, place: { under: at("lead") } }, PULT)).toMatchObject({ ok: true });
    expect([doc("kid").project, under("kid")]).toEqual(["site", "lead"]);
  });

  // чьё: правило договора «кольцо — отказ»; перенос оставляет прежнюю запись на старой машине, пока её не убрали
  it("прежняя запись сессии ещё стоит на другой машине: место считают от здешней, кольцо — отказ", async () => {
    await fleet("a", "b");
    away({ callsign: "a@old", serial: one("a").rec.serial });
    await move("b", { under: at("a") });
    expect(await move("a", { under: at("b") })).toMatchObject({ ok: false, error: "bad_input" });
    expect([under("a"), under("b")]).toEqual([null, "a"]);
    expect(await move("b", { under: "a@old" })).toMatchObject({ ok: false, error: "not_found" });
  });

  it("проект и место одной правкой: кольцо в новом проекте — отказ, документ прежний; с другой моделью — отказ до правки", async () => {
    await fleet();
    await st!.open("top", { project: "site" }, PULT);
    await st!.open("kid", { project: "site" }, PULT);
    await move("kid", { under: at("top") });
    expect((await st!.request("session.update", { to: at("kid"), patch: { project: "docs" } }, PULT)).ok).toBe(true);
    const change = (patch: object, place: Place) => st!.request("session.update", { to: at("top"), patch, place }, PULT), was = { ...doc("top") };
    expect(await change({ project: "docs" }, { under: at("kid") })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("кольца") });
    expect(await change({ project: "docs", model: "claude-haiku-5-5" }, { under: null })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("отдельным вызовом") });
    expect(doc("top")).toEqual(was);
    expect(await change({ project: "docs" }, { under: null })).toMatchObject({ ok: true });
    expect(under("kid")).toBe("top");
  });

  // чьё: правило ядра — строка сессии доходит до флота; место соседа читает строки, а не отправляет их
  it("пока правка одной сессии ждёт хозяина ключа, ставят другую: правка первой до картины флота доходит", async () => {
    let go!: () => void, asked = false;
    const gate = new Promise<void>((r) => (go = r));
    const slow: Module = { name: "slow", async applied(_s, keys) { if (keys.includes("title")) (asked = true), await gate; } };
    st = await stand({ modules: [chat(), work(), slow] });
    away();
    for (const n of ["a", "b", "c"]) await st.open(n, {}, PULT);
    const edit = st.request("session.update", { to: at("a"), patch: { title: "Новое имя" } }, PULT);
    await until(() => asked, "правка ждёт хозяина");
    expect(await move("b", { under: at("c") })).toMatchObject({ ok: true });
    go();
    expect(await edit).toMatchObject({ ok: true });
    await until(() => (st!.link.rows(at("a")).at(-1)?.row as { title?: string } | undefined)?.title === "Новое имя", "новое имя у флота");
  });

  it("место переживает подмену Host и остановку сессии", async () => {
    await fleet("lead", "a", "b");
    for (const n of ["a", "b"]) await move(n, { under: at("lead") });
    await move("b", { before: at("a") });
    const { home, holders } = st!, was = [doc("a"), doc("b")].map(({ under: u, at: n }) => [u, n]);
    await st!.request("session.stop", { to: at("lead") }, PULT);
    old = st;
    await st!.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [chat(), work()] });
    expect([doc("a"), doc("b")].map(({ under: u, at: n }) => [u, n])).toEqual(was);
    expect(row("lead", "a", "b")).toEqual(["b", "a"]);
  });

  it("верхнюю убрали — нижние целы, работают и места своего не переписывают", async () => {
    await fleet("lead", "kid");
    await move("kid", { under: at("lead") });
    const serial = one("lead").rec.serial;
    await st!.request("session.remove", { to: at("lead") }, PULT);
    // в корень их ставит дерево: верхней с таким номером во флоте нет
    expect([doc("kid").under, one("kid").state]).toEqual([serial, "idle"]);
    expect(await move("kid", { under: null })).toMatchObject({ ok: true });
    expect(doc("kid")).not.toHaveProperty("under");
  });
});

describe("место среди соседей", () => {
  it("before ставит перед соседом: в начало, в середину; без before — последней; остальных перенос не трогает", async () => {
    await fleet("a", "b", "c");
    const all = () => row(null, "a", "b", "c");
    const kept = () => [doc("a").at, doc("b").at];
    const was = kept();
    await move("c", { before: at("a") });
    expect(all()).toEqual(["c", "a", "b"]);
    await move("c", { before: at("b") });
    expect(all()).toEqual(["a", "c", "b"]);
    expect(kept()).toEqual(was);
    await move("a", { under: null });
    expect(all()).toEqual(["c", "b", "a"]);
  });

  it("before ведёт под верхнюю соседа; сосед из другого проекта — not_found; оба поля сразу и пустое место — bad_input; место прежнее", async () => {
    await fleet("lead", "a", "b");
    await st!.open("far", { project: "docs" }, PULT);
    await move("a", { under: at("lead") });
    const was = { ...doc("b") };
    for (const place of [{ under: null, before: at("a") }, { under: at("lead"), before: at("a") }, {}]) expect(await move("b", place)).toMatchObject({ ok: false, error: "bad_input" });
    expect(await move("b", { before: at("far") })).toMatchObject({ ok: false, error: "not_found" });
    expect(await move("b", { before: at("b") })).toMatchObject({ ok: false, error: "bad_input" });
    expect(doc("b")).toEqual(was);
    expect(await move("b", { before: at("a") })).toMatchObject({ ok: true });
    expect(row("lead", "a", "b")).toEqual(["b", "a"]);
    // под собственную нижнюю не увести и соседом
    expect(await move("lead", { before: at("a") })).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("последней — после всех соседей, даже если часы машины соседа спешат", async () => {
    await fleet("c");
    const next = { callsign: "x@server", serial: serialOf("x@server"), at: st!.clock.now() + 3_600_000 };
    away(next);
    expect(await move("c", { under: null })).toMatchObject({ ok: true });
    expect(byPlace(seat("c"), { ...next, since: 1, spec: { at: next.at } })).toBeGreaterThan(0);
  });

  it("сессию убрали, пока место ждало картину флота, — отказ not_found: и одному месту, и вместе с правкой", async () => {
    for (const patch of [undefined, { title: "шапка" }]) {
      await st?.stop();
      await fleet("lead", "kid");
      let go!: () => void, asked = false;
      const gate = new Promise<void>((r) => (go = r));
      st!.services.handlers["fleet.list"] = async () => ((asked = true), await gate, { machines: [], people: [], sessions: [] });
      const moved = st!.request("session.update", { to: at("kid"), place: { under: at("lead") }, ...(patch ? { patch } : {}) }, PULT);
      await until(() => asked, "место ждёт картину");
      expect(await st!.request("session.remove", { to: at("kid") }, PULT)).toMatchObject({ ok: true });
      go();
      expect(await moved).toMatchObject({ ok: false, error: "not_found" });
    }
  });

  // чьё: договор page/d-session-tree — «место — правка документа, как любая: от хозяев ключей о ней узнаёт архив»
  it("перенос даёт точку архива с новым местом: на новом компьютере дерево встанет таким же", async () => {
    st = await stand({ modules: [chat(), points()] });
    away();
    const puts: Array<{ callsign: string; spec: { under?: string } }> = [];
    st.services.handlers["points.put"] = (f) => (puts.push(f as never), { upload: {}, done: true });
    for (const n of ["lead", "kid"]) await st.open(n, {}, PULT);
    // первая точка — при открытии
    await until(() => puts.some((p) => p.callsign === at("kid")), "первая точка");
    const n = puts.length;
    await move("kid", { under: at("lead") });
    await st.clock.due(SAVE_MS);
    await until(() => puts.slice(n).some((p) => p.callsign === at("kid")), "точка после переноса");
    expect(puts.findLast((p) => p.callsign === at("kid"))!.spec.under).toBe(one("lead").rec.serial);
  });

  it("место и смена имени — одной правкой: ответ называет оба", async () => {
    await fleet("lead", "kid");
    expect(await st!.request("session.update", { to: at("kid"), patch: { title: "Новое" }, place: { under: at("lead") } }, PULT)).toMatchObject({ ok: true, result: { now: ["title", "place"], later: [] } });
    expect([doc("kid").title, under("kid")]).toEqual(["Новое", "lead"]);
  });

  it("место меняется посреди хода сразу: ход идёт, процесс тот же", async () => {
    await fleet("lead", "kid");
    const proc = st!.proc(at("kid"));
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => one("kid").state === "busy", "ход");
    expect(await move("kid", { under: at("lead") })).toMatchObject({ ok: true, result: { now: ["place"], later: [] } });
    expect([under("kid"), one("kid").state, st!.proc(at("kid")) === proc, st!.sdk.of(at("kid")).length]).toEqual(["lead", "busy", true, 1]);
  });

  it("двадцать раз перед одним и тем же соседом: каждая встаёт прямо перед ним", async () => {
    await fleet("top", "a", "b", "end");
    for (let i = 0; i < 20; i++) {
      const who = i % 2 ? "a" : "b";
      expect(await move(who, { before: at("end") })).toMatchObject({ ok: true });
      expect(row(null, "top", "a", "b", "end").slice(-2)).toEqual([who, "end"]);
    }
  });

  it.each(["x@server", "y@server"])("у двух соседей место одно (двигали разом): третья, поставленная перед %s, встаёт до него", async (before) => {
    await fleet("c");
    // номера соседей меньше любого настоящего: при равном месте третья встала бы после них
    const pair = [{ callsign: "x@server", serial: "s-00000000-0000-4000-8000-000000000001", at: 5 }, { callsign: "y@server", serial: "s-00000000-0000-4000-8000-000000000002", at: 5 }];
    away(...pair);
    expect(await move("c", { before })).toMatchObject({ ok: true });
    const next = pair.find((p) => p.callsign === before)!;
    expect(byPlace(seat("c"), { ...next, since: 1, spec: { at: next.at } })).toBeLessThan(0);
  });
});

// чьё: условие code-chief 23 дек. — живые сессии помнят прежнее описание инструмента: молча отброшенный parent поставил бы дочь не туда
describe("прежнее поле parent", () => {
  it.each([
    [null, "place: {under: null}"],
    ["side@laptop", 'place: {under: "side@laptop"}'],
  ])("parent: %s — отказ bad_input с готовым вызовом: сессия не открыта, документ прежний", async (parent, words) => {
    await fleet("boss", "side", "kid");
    await move("kid", { under: at("boss") });
    const was = structuredClone(one("kid").rec.spec);
    const no = { ok: false, error: "bad_input", why: expect.stringContaining(words) };
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "new", cwd: st!.dir, parent }, prompt: "проверь" }, at("boss"))).toMatchObject(no);
    expect(st!.kernel.sessions.has(at("new"))).toBe(false);
    // и вместе с годной правкой: не применено ничего
    expect(await st!.request("session.update", { to: at("kid"), patch: { title: "шапка", parent } }, at("kid"))).toMatchObject(no);
    expect(one("kid").rec.spec).toEqual(was);
  });
});

describe("копия и переезд", () => {
  it("форк встаёт рядом с исходной: под той же верхней, сразу после неё; исходная и сосед на месте", async () => {
    await fleet("lead", "a", "b");
    for (const n of ["a", "b"]) await move(n, { under: at("lead") });
    const was = [doc("a").at, doc("b").at];
    const r = await st!.request("session.open", { to: "@laptop", spec: { name: "fork" }, source: { session: at("a") } }, PULT);
    expect(r).toMatchObject({ ok: true });
    expect(row("lead", "a", "b", "fork")).toEqual(["a", "fork", "b"]);
    expect([doc("a").at, doc("b").at]).toEqual(was);
    // у корневой — так же
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "twin" }, source: { session: at("lead") } }, PULT)).ok).toBe(true);
    expect(row(null, "lead", "twin")).toEqual(["lead", "twin"]);
  });

  it("копия с названным местом: соседей ищут в проекте исходной; исходной во флоте нет — отказ просит назвать проект", async () => {
    await fleet();
    for (const n of ["lead", "a"]) await st!.open(n, { project: "site" }, PULT);
    const copy = (name: string, source: object, spec: object = {}) => st!.request("session.open", { to: "@laptop", spec: { name, ...spec }, source, place: { under: at("lead") } }, PULT);
    expect(await copy("fork", { session: at("a") })).toMatchObject({ ok: true });
    expect([doc("fork").project, under("fork")]).toEqual(["site", "lead"]);
    expect(await copy("talk", { talk: one("a").rec.talk })).toMatchObject({ ok: true });
    expect(under("talk")).toBe("lead");
    expect(await copy("gone", { session: "x@old", point: "p1" })).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("spec.project") });
  });

  it("картины флота нет: форк встаёт в корень, причина в журнале; новая в корень — без вопроса флоту; названное место — отказ, сессии нет", async () => {
    await fleet("lead", "a");
    await move("a", { under: at("lead") });
    st!.services.handlers["fleet.list"] = () => { throw { word: "forbidden", message: "до машины вы не достаёте" }; };
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "fork" }, source: { session: at("a") } }, PULT)).toMatchObject({ ok: true });
    expect(under("fork")).toBeNull();
    expect(st!.journal().filter((l) => l.msg === "place")).toMatchObject([{ level: "warn", callsign: at("a"), why: expect.stringContaining("не достаёте") }]);
    expect(await open("root", { place: { under: null } }, at("a"))).toMatchObject({ ok: true });
    expect(under("root")).toBeNull();
    expect(await open("kid", { place: { under: at("lead") } })).toMatchObject({ ok: false, error: "forbidden" });
    expect(st!.kernel.sessions.has(at("kid"))).toBe(false);
  });

  it("откат на месте с названным местом — отказ: та же сессия стоит, где стояла", async () => {
    st = await stand({ modules: [chat(), points()] });
    away();
    for (const n of ["lead", "a"]) await st.open(n, {}, PULT);
    st.services.handlers["points.get"] = () => ({ session: { sid: one("a").rec.sessionId, machine: "laptop", callsign: at("a"), cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: "p1", last: 1, spec: { name: "a", cwd: st!.dir } }, files: [] });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, place: { under: at("lead") }, source: { session: at("a"), point: "p1" } }, PULT)).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("после отката") });
    expect(under("a")).toBeNull();
  });

  it("копия, которую открыла сессия, стоит под открывшей, как любая дочь, а не рядом с исходной", async () => {
    await fleet("lead", "a", "boss");
    await move("a", { under: at("lead") });
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "fork" }, source: { session: at("a") } }, at("boss"))).ok).toBe(true);
    expect([under("fork"), one("fork").rec.by]).toEqual(["boss", at("boss")]);
  });
});

// чьё: договор page/d-session-tree — «прав и обязанностей место не даёт», «уйти мешают только свои»
describe("место прав и обязанностей не даёт", () => {
  const leave = (name: string) => st!.proc(at(name)).point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to: at(name), after_turn: true } });
  const quiet = () => {
    st!.services.handlers["panel.get"] = () => ({ project: "site", workers: [] });
    st!.services.handlers["site.list"] = () => ({ sites: [] });
    away();
  };

  it("уйти мешает та, кого открыла сама и кто ещё под ней; положенная рукой и унесённая — нет", async () => {
    await fleet("lead", "put", "side");
    quiet();
    await move("put", { under: at("lead") });
    expect((await leave("lead")).deny).toBeUndefined();
    await open("kid", {}, at("lead"));
    const no = (await leave("lead")).deny;
    expect(no).toContain(at("kid"));
    expect(no).not.toContain(at("put"));
    expect(no).not.toContain("parent");
    await move("kid", { under: at("side") });
    expect((await leave("lead")).deny).toBeUndefined();
  });

  it("задача своей — открытой и стоящей под открывшей, и копии тоже, — поручение; открытой в папку и в корень — сообщение", async () => {
    await fleet();
    st!.services.handlers["board.do"] = () => ({ id: "site-w7", state: "taken", board: "code" });
    for (const n of ["boss", "side"]) await st!.open(n, { project: "site" }, PULT);
    expect(await open("kid", { prompt: "проверь" }, at("boss"))).toMatchObject({ ok: true, result: { ticket: "site-w7" } });
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: at("side") }, prompt: "проверь" }, at("boss"))).toMatchObject({ ok: true, result: { ticket: "site-w7" } });
    expect(st!.services.of("board.do")).toMatchObject([{ to: at("kid"), asker: at("boss") }, { to: at("copy"), asker: at("boss") }]);
    for (const [name, place] of [["foldered", { under: at("side") }], ["free", { under: null }]] as const) {
      const r = await open(name, { place, prompt: "проверь" }, at("boss"));
      expect(r).toMatchObject({ ok: true });
      expect(r.result).not.toHaveProperty("ticket");
      await until(() => st!.proc(at(name)).inputs.length === 1, "задача сообщением");
    }
    expect(st!.services.of("board.do")).toHaveLength(2);
  });
});

// чьё: договор page/d-session-tree — «папку заводит один session.open с stopped: true: запись есть, процесса не было»
describe("сессия, которую не запускали", () => {
  it("открыта остановленной: запусков ноль, под неё ставят, подмену Host переживает; запустили — работает", async () => {
    await fleet("a");
    expect(await st!.request("session.open", { to: "@laptop", spec: { name: "folder", cwd: st!.dir }, stopped: true }, PULT)).toMatchObject({ ok: true, result: { callsign: at("folder") } });
    expect([one("folder").state, one("folder").row().fresh, st!.sdk.of(at("folder")).length]).toEqual(["stopped", true, 0]);
    expect(await move("a", { under: at("folder") })).toMatchObject({ ok: true });
    const { home, holders } = st!;
    old = st;
    await st!.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [chat(), work()] });
    expect([one("folder").state, one("folder").row().fresh, st.sdk.of(at("folder")).length, under("a")]).toEqual(["stopped", true, 0, "folder"]);
    expect(await st.request("session.start", { to: at("folder") }, PULT)).toMatchObject({ ok: true });
    await until(() => one("folder").state === "idle", "запущена");
    expect([one("folder").row().fresh, st.sdk.of(at("folder")).length]).toEqual([undefined, 1]);
    // остановили до первого ответа — рабочая, а не папка
    expect(await st.request("session.stop", { to: at("folder") }, PULT)).toMatchObject({ ok: true });
    expect([one("folder").state, one("folder").row().fresh]).toEqual(["stopped", undefined]);
    // копия от неё — тоже обычная: процесс у копии был
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: at("folder") } }, PULT)).toMatchObject({ ok: true });
    expect(one("copy").row().fresh).toBeUndefined();
  });

  it("с задачей или с прошлым — отказ: сессии нет", async () => {
    await fleet("a");
    for (const more of [{ prompt: "проверь" }, { source: { session: at("a") } }]) expect(await st!.request("session.open", { to: "@laptop", spec: { name: "folder", cwd: st!.dir }, stopped: true, ...more }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
    expect(st!.kernel.sessions.has(at("folder"))).toBe(false);
  });
});
