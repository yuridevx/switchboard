// Архив: точки в ленте, проверка папки, подъём, поиск, сводка.
import { createApi, pointsDelete, pointsList, pointsStats, sessionHistory, sessionOpen, sessionStop, talkFind, type ArchSession, type SessionRow } from "@sb/protocol";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fold } from "../../chat/fold.ts";
import { DeleteTyped } from "../../lib/DeleteTyped.tsx";
import { createMock, type Mock } from "../../mock/fleet.ts";
import { placed } from "../../session/talk.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { bareOf, branches, cutByPoints, modelCalls, runsOfRecord, statsLines } from "../Archive.tsx";
import { fireInput, fireList, fireRun } from "./Fire.tsx";
import { checkWord, nearFirst, raiseInput, stepsOf } from "./Raise.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("точки, папка, подъём", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  const s: ArchSession = { sid: "s1", machine: "laptop", callsign: "site@laptop", cwd: "~/projects/site", points: 6, last: T };
  // чьё: дизайн «Gemini во флоте: один разговор, любые харнесы» — точка архива — место в разговоре флота: в ленте она стоит по месту seq
  it("точки в ленте — по их месту в разговоре: точка стоит за последней строкой записи с местом не дальше её места", () => {
    const rows = ["11:0", "12:0", "12:1", "l1", "14:0", "15:0", "16:0"].map((key) => ({ key }));
    const cut = (points: Array<{ point: string; seq?: number }>) => cutByPoints(rows, points).map((p) => [p.rows.map((r) => r.key).join(" "), p.point]);
    expect(cut([{ point: "p2", seq: 15 }, { point: "p1", seq: 12 }])).toEqual([["11:0 12:0 12:1 l1", "p1"], ["14:0 15:0", "p2"], ["16:0", undefined]]);
    // запись на месте 13 своей строки не дала (результат инструмента лежит в строке вызова): точка на ней стоит за строками места 12
    expect(cut([{ point: "p1", seq: 13 }])[0]).toEqual(["11:0 12:0 12:1 l1", "p1"]);
    // точка раньше прочитанного отрезка и точка без места в ленту не встают; точка на последней записи — в конце ленты
    expect(cut([{ point: "p0", seq: 4 }, { point: "old" }, { point: "p9", seq: 16 }])).toEqual([["11:0 12:0 12:1 l1 14:0 15:0 16:0", "p9"]]);
    // чьё: код — у двух точек на одном месте в ленте стоит последняя
    expect(cut([{ point: "a", seq: 12 }, { point: "b", seq: 12 }]).map(([, point]) => point)).toEqual(["b", undefined]);
  });
  it("проверка папки словами: клон, ветка точки, правки, чужие сессии, другой репозиторий — отказ", () => {
    const c = (folder: any, o = {}) => ({ folder, dir: "~/p", files: 0, branch: "sb/point", sessions: [] as string[], ...o });
    expect(checkWord(c("empty"), "point")).toEqual({ word: "~/p: папки нет — будет клон репозитория на ветке sb/point.", bad: false });
    expect(checkWord(c("same"), "point").word).toMatch(/встанет ветка точки sb\/point/);
    expect(checkWord(c("same"), "keep").word).toMatch(/Файлы папки не трогаются/);
    expect(checkWord(c("dirty", { files: 3 }), "point").word).toMatch(/несохранённые правки \(3 файла\)/);
    expect(checkWord(c("shared", { sessions: ["docs@laptop"] }), "point").word).toMatch(/работают docs@laptop/);
    expect(checkWord(c("other"), "point").bad).toBe(true);
  });
  it("ввод подъёма по виду: перенос — без точки и с move; копия — с именем; откат — на своей машине", () => {
    // чьё: слово пользователя 2 дек. — session.open с source — единственный вход копии, переноса и подъёма: источник и точка в source, отличия новой сессии в spec
    const f = { machine: "server", name: "site-copy", cwd: "~/projects/site", files: "point" as const, point: "p3" };
    const source = { session: "site@laptop" };
    expect(raiseInput("move", s, f)).toEqual({ to: "@server", spec: {}, source: { ...source, move: true, files: "point" } });
    // аккаунта в подъёме нет: провайдер и модель — из документа точки, аккаунт выбирает машина
    expect(raiseInput("copy", s, { ...f, cwd: "~/else" })).toEqual({ to: "@server", spec: { name: "site-copy", cwd: "~/else" }, source: { ...source, point: "p3", files: "point" } });
    expect(raiseInput("rollback", s, { ...f, files: "keep" })).toEqual({ to: "@laptop", spec: {}, source: { ...source, point: "p3", files: "keep" } });
    expect(raiseInput("raise", s, { ...f, name: "site", point: undefined })).toEqual({ to: "@server", spec: {}, source: { ...source, move: true, files: "point" } });
    // архив знает разговор флота сессии — её называют им, а не позывным
    expect(raiseInput("raise", { ...s, talk: "t-1" }, { ...f, name: "site" }).source).toEqual({ talk: "t-1", move: true, point: "p3", files: "point" });
    // в spec — только то, чем новая сессия отличается от источника: та же модель не называется, другая — с провайдером
    const doc = { ...s, key: "claude", model: "claude-fable-5-2" };
    expect(raiseInput("copy", doc, { ...f, key: "claude", model: "claude-fable-5-2" }).spec).toEqual({ name: "site-copy" });
    expect(raiseInput("copy", doc, { ...f, key: "claude", model: "claude-opus-5-5" }).spec).toEqual({ name: "site-copy", key: "claude", model: "claude-opus-5-5" });
    expect(stepsOf("rollback", s, "laptop", true)[0]).toBe("Остановить site@laptop");
    expect(stepsOf("rollback", s, "laptop", false).length).toBe(2);
    expect(stepsOf("move", s, "server", true).length).toBe(3);
  });
  it("подъём: проба только проверяет; откат идущей сессии — отказ, остановленной — на месте; перенос отпускает прежнюю машину", async () => {
    const m = quiet(), api = ask(m);
    // сессию архива называют разговором флота: его находит каталог разговоров, точки и их места отдаёт архив
    const { talk } = (await api.call(talkFind, { q: "шапка", session: "site@laptop" })).talks[0];
    const { sessions: [arch], points } = await api.call(pointsList, { talk });
    const source = { talk: arch.talk! }, p2 = points!.find((p) => p.point === "p2")!;
    expect(p2).toMatchObject({ talk: source.talk, seq: expect.any(Number) });
    const dry = await api.call(sessionOpen, { to: "@server", spec: {}, source, dry: true });
    expect(dry).toEqual({ check: { folder: "same", dir: "~/projects/site", files: 0, branch: "sb/point", sessions: [] } });
    expect(m.state.sessions["site@server"]).toBeUndefined();
    await expect(api.call(sessionOpen, { to: "@laptop", spec: {}, source: { ...source, point: "p2" } })).rejects.toMatchObject({ word: "running" });
    await api.call(sessionStop, { to: "site@laptop" });
    const before = (await api.call(sessionHistory, { to: "site@laptop", limit: 200 })).records;
    await expect(api.call(sessionOpen, { to: "@laptop", spec: {}, source: { ...source, point: "p2" } })).resolves.toEqual({ callsign: "site@laptop" });
    expect(m.state.sessions["site@laptop"].state).toBe("idle");
    // откат — отметка в том же разговоре: записи после места точки скрыты ею, сама отметка — последняя запись
    const after = (await api.call(sessionHistory, { to: "site@laptop", limit: 200 })).records;
    expect(after.at(-1)).toMatchObject({ kind: "mark", what: "open", way: "memory", upto: p2.seq, talk: source.talk });
    expect(after.slice(0, -1).map((r) => r.seq)).toEqual(before.filter((r) => r.seq <= p2.seq!).map((r) => r.seq));
    expect(after.length).toBeLessThan(before.length);
    // перенос: тот же разговор продолжается на новой машине с того же места, прежняя сессию отпускает
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { ...source, move: true } })).resolves.toEqual({ callsign: "site@server" });
    expect(m.state.sessions["site@laptop"]).toBeUndefined();
    const there = await api.call(sessionHistory, { to: "site@server", limit: 200 });
    expect(there.talk).toBe(source.talk);
    expect(there.records.at(-1)).toMatchObject({ kind: "mark", what: "open", way: "memory", seq: after.at(-1)!.seq + 1, session: "site@server" });
    // сессия уже на этой машине — переносить некуда; памяти разговора нет — отказ словом
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { ...source, move: true } })).rejects.toMatchObject({ word: "bad_input" });
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { session: "ghost@laptop" } })).rejects.toMatchObject({ word: "no_memory" });
    // запросов прежнего входа мок не знает
    await expect(api.call({ ...sessionOpen, name: "points.raise" }, { to: "@server", spec: {} })).rejects.toMatchObject({ word: "unknown_request" });
    await expect(api.call({ ...sessionOpen, name: "machine.conversations" }, { to: "@server", spec: {} })).rejects.toMatchObject({ word: "unknown_request" });
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: точка разговора не хранит, разговор сессии архива читается из истории флота
  it("разговор архива — из истории флота страницами с конца; вызовы модели — записи ответа со счётом токенов; удаление сверяет последнюю точку", async () => {
    const api = ask(quiet());
    const { talk } = (await api.call(talkFind, { q: "шапка", session: "site@laptop" })).talks[0];
    const last = await api.call(sessionHistory, { talk, limit: 3 });
    expect(last.records.length).toBe(3);
    expect(last.cut).toBe(true);
    const first = last.records[0].seq;
    const prev = await api.call(sessionHistory, { talk, limit: 3, before: first });
    expect(prev.records.map((r) => r.seq)).toEqual([first - 3, first - 2, first - 1]);
    // вызовы модели до точки — записи ответа не дальше её места; у каждой — модель и токены входа, выхода, из кэша и в кэш
    const { sessions: [arch], points } = await api.call(pointsList, { talk });
    const all = (await api.call(sessionHistory, { talk, limit: 200 })).records;
    const p2 = points!.find((p) => p.point === "p2")!;
    const calls = modelCalls(all, p2.seq);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThan(modelCalls(all).length);
    expect(calls.every((c) => c.seq <= p2.seq!)).toBe(true);
    expect(calls[0]).toMatchObject({ kind: "out", model: "claude-fable-5-2", usage: { in: expect.any(Number), out: expect.any(Number), cached: expect.any(Number), written: expect.any(Number) } });
    // запросов прежнего архива мок не знает
    for (const gone of ["points.history", "points.calls", "points.call"]) await expect(api.call({ ...pointsList, name: gone }, { sid: arch.sid })).rejects.toMatchObject({ word: "unknown_request" });
    await expect(api.call(pointsDelete, { sid: arch.sid, expect: "p1" })).rejects.toMatchObject({ word: "changed" });
    await expect(api.call(pointsDelete, { sid: arch.sid, expect: "p6" })).resolves.toEqual({});
  });
  it("«пожар»: поднимаются сессии, стоявшие на машине; сбой одной не останавливает остальные", async () => {
    const m = quiet(), api = ask(m);
    const arch = (await api.call(pointsList, { machine: "base2" })).sessions;
    const { serial } = arch.find((x) => x.callsign === "crawler@base2")!;
    // чьё: тикет pmx6r0757-w519 — вторая запись той же сессии второй раз её не поднимает; запись чужой с тем же позывным — не её
    const mine = { ...arch.find((x) => x.serial === serial)!, sid: "прежняя", last: 1 }, other = { ...mine, sid: "чужая", serial: "s-00000000-0000-4000-8000-0000000000ff", last: Date.now() + 1 };
    const list = fireList([other, mine, ...arch], [{ serial }, { serial: "s-00000000-0000-4000-8000-0000000000fe" }, {}]);
    expect(list.map((x) => [x.callsign, x.sid === mine.sid || x.sid === other.sid])).toEqual([["crawler@base2", false]]);
    const two = [...list, { ...list[0], sid: "нет", callsign: "ghost@base2", talk: "talk-ghost@base2" }];
    const seen: string[][] = [];
    // сессия ушедшей машины — перенос с последней точки архива: реестр точек называет её разговор флота — им её и называют
    expect(fireInput(list[0], "server")).toEqual({ to: "@server", spec: {}, source: { talk: "talk-crawler@base2", move: true } });
    const rows = await fireRun(two.reverse(), async (x) => (await api.call(sessionOpen, fireInput(x, "server"))).callsign ?? "", (r) => seen.push(r.map((x) => x.state)));
    expect(rows.map((r) => [r.s.callsign, r.state])).toEqual([["ghost@base2", "failed"], ["crawler@base2", "done"]]);
    expect(rows[1].word).toBe("crawler@server");
    expect(m.state.sessions["crawler@server"]).toBeDefined();
    // чьё: код — машина без связи сессию не отпускает: она остаётся на ней, а поднятая ведёт свой разговор от последней точки
    expect(m.state.sessions["crawler@base2"]).toBeDefined();
    const raised = await api.call(sessionHistory, { to: "crawler@server" });
    expect(raised.talk).not.toBe((await api.call(sessionHistory, { to: "crawler@base2" })).talk);
    expect(raised.records[0]).toMatchObject({ kind: "mark", what: "open", way: "memory", seq: 1, from: "talk-crawler@base2" });
    expect(seen[0]).toEqual(["run", "wait"]);
  });
});

describe("линия точек", () => {
  const row = (callsign: string, backup?: boolean) => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0], cwd: "~/p", ...(backup ? { backup } : {}) }, by: "~a@b.c", since: 0 }) as SessionRow;
  it("сводка: какие живые сессии точек не сохраняют", () => {
    expect(bareOf([row("z@l"), row("a@l", true), row("b@l")])).toEqual(["b@l", "z@l"]);
  });
  it("ветки линии точек: точка с основой не из предыдущей — ветка с отступом; продолжение ветки держит отступ", () => {
    const t = branches([{ point: "p1" }, { point: "p2", base: "p1" }, { point: "p3", base: "p2" }, { point: "p4", base: "p1" }, { point: "p5", base: "p4" }]);
    expect(t.p2).toEqual({ depth: 0 });
    expect(t.p4).toEqual({ depth: 1, from: "p1" });
    expect(t.p5).toEqual({ depth: 1 });
  });
});

describe("архив: найденная запись и сводка", () => {
  afterEach(cleanup);
  const T = 1_800_000_000_000;
  const quiet = () => createApi(createMock({ now: () => T, live: false, latency: 0 }).transport);
  it("строки найденной записи идут отдельным куском; без записи лента — один кусок", () => {
    // строки записей на местах 2 и 3 — найденный кусок
    const rows = [{ key: "1:0" }, { key: "2:0" }, { key: "2:1" }, { key: "3:0" }, { key: "4:0" }, { key: "l7" }];
    expect(runsOfRecord(rows, [2, 3]).map((r) => [r.hit, r.rows.map((x) => x.key)])).toEqual([[false, ["1:0"]], [true, ["2:0", "2:1", "3:0"]], [false, ["4:0", "l7"]]]);
    expect(runsOfRecord(rows).map((r) => r.hit)).toEqual([false]);
    // место другой записи с тем же началом не цепляется
    expect(runsOfRecord([{ key: "22:0" }], [2])[0].hit).toBe(false);
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: каталог разговоров и поиск слов по ним — запрос истории talk.find
  it("мок: поиск называет место записи с найденным словом и строку вокруг него; по месту лента находит строки этой записи", async () => {
    const api = quiet();
    const all = await api.call(talkFind, {});
    const word = "шапк";
    const found = await api.call(talkFind, { q: word });
    expect(found.talks.length).toBeGreaterThan(0);
    expect(found.talks.length).toBeLessThan(all.talks.length);
    for (const t of found.talks) expect(t.hit!.text.toLowerCase()).toContain(word);
    // записи найденного разговора — те же, что читает лента живой сессии: по месту найденной записи лента находит её строки
    const t = found.talks.find((x) => x.session === "site@laptop")!;
    const r = await api.call(sessionHistory, { talk: t.talk, limit: 200 });
    const hit = runsOfRecord(fold(placed(r.records, r.troubles)).rows, [t.hit!.seq]).filter((x) => x.hit);
    expect(hit).toHaveLength(1);
    expect(JSON.stringify(hit[0].rows).toLowerCase()).toContain(word);
  });
  it("сводка архива: всего и по машинам, пустые машины не показаны, большие первыми", async () => {
    const st = await quiet().call(pointsStats, {});
    expect(st.machines.reduce((n, m) => n + m.sessions, 0)).toBe(st.sessions);
    const lines = statsLines({ sessions: 3, points: 12, blocks: 30, bytes: 3 * 1024 * 1024, machines: [{ machine: "a", sessions: 1, points: 2, blocks: 4, bytes: 1024 }, { machine: "b", sessions: 2, points: 10, blocks: 26, bytes: 2 * 1024 * 1024 }, { machine: "c", sessions: 0, points: 0, blocks: 0, bytes: 0 }] });
    expect(lines.total).toMatch(/^3 сесси.* · 12 точ.* · /);
    expect(lines.machines.map((m) => m.machine)).toEqual(["b", "a"]);
    expect(lines.machines[0].line.startsWith("b: 2 сесси")).toBe(true);
  });
});

describe("подъём из архива", () => {
  afterEach(cleanup);
  const T = 1_800_000_000_000;
  const row = (callsign: string, spec: Partial<SessionRow["spec"]> = {}, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0], cwd: "~/p", ...spec }, by: "~a@b.c", since: 0, ...o });
  it("машины, где уже идут сессии проекта, стоят первыми и названы ближними", () => {
    const sessions = [row("a@server", { project: "site" }), row("b@laptop", { project: "infra" }), row("c@wsl", { project: "site" })];
    expect(nearFirst(["laptop", "server", "wsl", "base2"], "site", sessions)).toEqual({ order: ["server", "wsl", "base2", "laptop"], near: ["server", "wsl"] });
    expect(nearFirst(["laptop", "server"], undefined, sessions)).toEqual({ order: ["laptop", "server"], near: [] });
  });
  it("перенос живой сессии идёт с move и без точки: прежняя машина снимает свежую", () => {
    const s = { sid: "s1", machine: "laptop", callsign: "site@laptop", points: 3, last: T, cwd: "~/p" };
    expect(raiseInput("move", s, { machine: "server", name: "site", cwd: "~/p", files: "point", point: "p2" })).toEqual({ to: "@server", spec: {}, source: { session: "site@laptop", move: true, files: "point" } });
  });
});

describe("удаление сессии архива", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  it("удаление сессии архива: кнопка ждёт ввода имени", () => {
    const onDelete = vi.fn();
    page(<DeleteTyped name="site" body="6 точек будут удалены." onDelete={onDelete} />);
    const btn = screen.getByRole<HTMLButtonElement>("button", { name: "Удалить из архива" });
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "site" } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
