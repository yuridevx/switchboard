// Архив: подъём, перенос и копия, поиск, сводка, удаление.
import { createApi, pointsDelete, pointsList, pointsStats, sessionHistory, sessionOpen, talkFind, type ArchSession, type SessionRow } from "@sb/protocol";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fold } from "../../chat/fold.ts";
import { DeleteTyped } from "../../lib/DeleteTyped.tsx";
import { createMock, type Mock } from "../../mock/fleet.ts";
import { placed } from "../../session/talk.ts";
import { fleetDown, fleetUp, page } from "../../test-fleet.tsx";
import { modelCalls, runsOfRecord, statsLines } from "../Archive.tsx";
import { nearFirst, raiseInput, stepsOf } from "./Raise.tsx";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

/** Запись архива: память сессии site на laptop. */
const kept = (o: Partial<ArchSession> = {}): ArchSession => ({ sid: "s1", machine: "laptop", callsign: "site@laptop", serial: "s-0a1b2c3d-0000-4000-8000-000000000001", cwd: "~/projects/site", point: "p6", last: 1_800_000_000_000, bytes: 1024, ...o });

describe("папка, подъём", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const ask = (m: Mock) => createApi(m.transport);
  const s = kept();
  it("ввод подъёма по виду: подъём и перенос — с move; копия — без него, с именем", () => {
    // чьё: слово пользователя 2 дек. — session.open с source — единственный вход копии, переноса и подъёма: источник в source, отличия новой сессии в spec
    const f = { machine: "server", name: "site-copy", cwd: "~/projects/site" };
    const source = { session: "site@laptop" };
    expect(raiseInput("move", s, f)).toEqual({ to: "@server", spec: {}, source: { ...source, move: true } });
    // аккаунта в подъёме нет: провайдер и модель — из документа сессии, аккаунт выбирает машина
    expect(raiseInput("copy", s, { ...f, cwd: "~/else" })).toEqual({ to: "@server", spec: { name: "site-copy", cwd: "~/else" }, source });
    expect(raiseInput("raise", s, { ...f, name: "site" })).toEqual({ to: "@server", spec: {}, source: { ...source, move: true } });
    // архив знает разговор флота сессии — её называют им, а не позывным
    expect(raiseInput("raise", { ...s, talk: "t-1" }, { ...f, name: "site" }).source).toEqual({ talk: "t-1", move: true });
    // в spec — только то, чем новая сессия отличается от источника: та же модель не называется, другая — с провайдером
    const doc = { ...s, key: "claude", model: "claude-fable-5-2" };
    expect(raiseInput("copy", doc, { ...f, key: "claude", model: "claude-fable-5-2" }).spec).toEqual({ name: "site-copy" });
    expect(raiseInput("copy", doc, { ...f, key: "claude", model: "claude-opus-5-5" }).spec).toEqual({ name: "site-copy", key: "claude", model: "claude-opus-5-5" });
    expect(stepsOf("move", s, "server").length).toBe(3);
  });
  it("перенос продолжает тот же разговор на новой машине и отпускает прежнюю", async () => {
    const m = quiet(), api = ask(m);
    // сессию архива называют разговором флота: его находит каталог разговоров, место точки в нём отдаёт архив
    const { talk } = (await api.call(talkFind, { q: "шапка", session: "site@laptop" })).talks[0];
    const { sessions: [arch] } = await api.call(pointsList, { talk });
    expect(arch).toMatchObject({ talk, seq: expect.any(Number) });
    const source = { talk: arch.talk! };
    const before = (await api.call(sessionHistory, { to: "site@laptop", limit: 200 })).records;
    // перенос: тот же разговор продолжается на новой машине с того же места, прежняя сессию отпускает
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { ...source, move: true } })).resolves.toEqual({ callsign: "site@server" });
    expect(m.state.sessions["site@laptop"]).toBeUndefined();
    const there = await api.call(sessionHistory, { to: "site@server", limit: 200 });
    expect(there.talk).toBe(source.talk);
    expect(there.records.at(-1)).toMatchObject({ kind: "mark", what: "open", way: "memory", seq: before.at(-1)!.seq + 1, session: "site@server" });
    // сессия уже на этой машине — переносить некуда; памяти разговора нет — отказ словом
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { ...source, move: true } })).rejects.toMatchObject({ word: "bad_input" });
    await expect(api.call(sessionOpen, { to: "@server", spec: {}, source: { session: "ghost@laptop" } })).rejects.toMatchObject({ word: "no_memory" });
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: точка разговора не хранит, разговор сессии архива читается из истории флота
  it("разговор архива — из истории флота страницами с конца; вызовы модели — записи ответа со счётом токенов; удаление сверяет точку", async () => {
    const api = ask(quiet());
    const { talk } = (await api.call(talkFind, { q: "шапка", session: "site@laptop" })).talks[0];
    const last = await api.call(sessionHistory, { talk, limit: 3 });
    expect(last.records.length).toBe(3);
    expect(last.cut).toBe(true);
    const first = last.records[0].seq;
    const prev = await api.call(sessionHistory, { talk, limit: 3, before: first });
    expect(prev.records.map((r) => r.seq)).toEqual([first - 3, first - 2, first - 1]);
    // вызовы модели — записи ответа; у каждой — модель и токены входа, выхода, из кэша и в кэш
    const { sessions: [arch] } = await api.call(pointsList, { talk });
    const all = (await api.call(sessionHistory, { talk, limit: 200 })).records;
    const calls = modelCalls(all);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThan(all.length);
    expect(calls[0]).toMatchObject({ kind: "out", model: "claude-fable-5-2", usage: { in: expect.any(Number), out: expect.any(Number), cached: expect.any(Number), written: expect.any(Number) } });
    await expect(api.call(pointsDelete, { sid: arch.sid, expect: "p1" })).rejects.toMatchObject({ word: "changed" });
    await expect(api.call(pointsDelete, { sid: arch.sid, expect: arch.point })).resolves.toEqual({});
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
    const lines = statsLines({ sessions: 3, bytes: 3 * 1024 * 1024, machines: [{ machine: "a", sessions: 1, bytes: 1024 }, { machine: "b", sessions: 2, bytes: 2 * 1024 * 1024 }, { machine: "c", sessions: 0, bytes: 0 }] });
    expect(lines.total).toMatch(/^3 сесси.* · 3,0 МБ$/);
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
});

describe("удаление сессии архива", () => {
  beforeEach(() => fleetUp());
  afterEach(fleetDown);
  it("удаление сессии архива: кнопка ждёт ввода имени", () => {
    const onDelete = vi.fn();
    page(<DeleteTyped name="site" body="Память сессии будет удалена." onDelete={onDelete} />);
    const btn = screen.getByRole<HTMLButtonElement>("button", { name: "Удалить из архива" });
    expect(btn.disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "site" } });
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
