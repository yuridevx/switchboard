// «Работа»: отбор, группы, порядок строк и куда падает строка.
import { MantineProvider } from "@mantine/core";
import { type Frame, type SessionRow } from "@sb/protocol";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMock } from "../mock/fleet.ts";
import { applyFrame, emptyPicture, type Picture } from "../store/fleet.ts";
import { nudge, Sortable } from "./Sortable.tsx";
import { BUILTIN, dropTarget, groupsOf, homeOf, isFolder, matches, reorder, rowsOf } from "./work.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("«Работа»", () => {
  const T = 1_800_000_000_000;
  const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
  const snap = async (m = quiet()): Promise<Picture> => {
    let got: Frame | null = null;
    const l = m.transport.open("page", { onFrame: (f) => (l.close(), (got = f)) });
    // первый кадр мока — по часам теста
    await vi.runAllTimersAsync();
    return applyFrame(emptyPicture, got!).picture;
  };
  const mine = BUILTIN[0], all = BUILTIN[1];
  // чьё: факт — проект сессии для флота тот, что в её документе: по нему ей дают аккаунт (services/src/project.ts); тикет pmx6r0757-w525
  it("сессия без проекта в документе стоит в «Без проекта», а не в проекте родителя или того, кто её открыл", async () => {
    const p = await snap();
    const child: SessionRow = { ...p.sessions["wing@laptop"], spec: { ...p.sessions["wing@laptop"].spec, project: undefined, under: p.sessions["site@laptop"].serial }, by: "site@laptop" };
    expect(p.sessions["site@laptop"].spec.project).toBe("site");
    expect(groupsOf([p.sessions["site@laptop"], child], [], { site: "Сайт" }).map((g) => [g.name, g.rows.map((s) => s.callsign)])).toEqual([["Сайт", ["site@laptop"]], ["Без проекта", ["wing@laptop"]]]);
    expect(matches(p, child, { id: "f", name: "", who: "all", projects: ["site"] })).toBe(false);
  });
  it("«Мои» — свои, «Все» — и чужие; свой фильтр — по состоянию, проекту и машине", async () => {
    const p = await snap();
    const foreign = p.sessions["landing@anya-pc"];
    expect(matches(p, foreign, mine)).toBe(false);
    expect(matches(p, foreign, all)).toBe(true);
    const f = { id: "f1", name: "Инфра ждёт", who: "all" as const, states: ["wait"], projects: ["infra"], machines: ["server"] };
    expect(rowsOf(p, f).map((s) => s.callsign).sort()).toEqual(["api@server", "audit@server", "deploy@server"]);
  });
  it("группы по проектам — в порядке человека, «Без проекта» последней", async () => {
    const p = await snap();
    const rows = rowsOf(p, all);
    // у проектов «Бот» и Switchboard — по рабочей сессии: с ней человек говорит на экране «Правда»
    const names = { site: "Сайт", infra: "Инфра", research: "Исследования", bot: "Бот", sb: "Switchboard" };
    expect(groupsOf(rows, ["research", "site"], names).map((g) => g.name)).toEqual(["Исследования", "Сайт", "Бот", "Инфра", "Switchboard"]);
    const loose = { ...p, sessions: { ...p.sessions, "z@laptop": { ...p.sessions["docs@laptop"], callsign: "z@laptop", spec: { ...p.sessions["docs@laptop"].spec, project: undefined } } } };
    expect(groupsOf(rowsOf(loose, all), [], names).at(-1)!.name).toBe("Без проекта");
  });
  // чьё: слова окна удаления — «сессии останутся и встанут в «Без проекта»»; документ сессии удаление не правит (находка w785)
  it("проекта во флоте уже нет — сессия в «Без проекта», одной группой с остальными без проекта; список проектов не прочитан — группы не сливаются", async () => {
    const p = await snap(), one = (project?: string): SessionRow => ({ ...p.sessions["docs@laptop"], callsign: `${project ?? "none"}@laptop`, spec: { ...p.sessions["docs@laptop"].spec, project } });
    const rows = [one("site"), one("gone"), one()];
    expect(groupsOf(rows, ["gone"], { site: "Сайт" }).map((g) => [g.project, g.name, g.rows.map((s) => s.callsign)])).toEqual([["site", "Сайт", ["site@laptop"]], ["", "Без проекта", ["gone@laptop", "none@laptop"]]]);
    expect(groupsOf(rows, []).map((g) => g.project)).toEqual(["gone", "site", ""]);
    expect([homeOf(one("gone"), { site: "Сайт" }), homeOf(one("gone"))]).toEqual(["", "gone"]);
  });
  it("перестановка: перед строкой, в конец", () => {
    expect(reorder(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(reorder(["a", "b", "c"], "a", null)).toEqual(["b", "c", "a"]);
  });
  it("куда упала строка: над строкой под указателем, в конец группы, в чужую группу", () => {
    const rows = [{ id: "a", group: "site", top: 40, bottom: 80 }, { id: "b", group: "site", top: 80, bottom: 120 }, { id: "c", group: "infra", top: 160, bottom: 200 }];
    const groups = [{ group: "site", top: 10, bottom: 120 }, { group: "infra", top: 130, bottom: 200 }];
    expect(dropTarget(rows, groups, 50)).toEqual({ before: "a", group: "site", lineY: 40 });
    expect(dropTarget(rows, groups, 110)).toEqual({ before: null, group: "site", lineY: 120 });
    expect(dropTarget(rows, groups, 140)).toEqual({ before: "c", group: "infra", lineY: 160 });
    expect(dropTarget(rows, groups, 900)).toMatchObject({ before: null, group: "infra" });
    expect(dropTarget([], [], 5)).toBeNull();
  });
  // чьё: слово владельца 23 дек. — «дра енд дроп»: на строку — под неё, между строк — рядом
  it("список с вложением: середина строки кладёт под неё, верхняя и нижняя четверти — между строк; без вложения середины нет", () => {
    const rows = [{ id: "a", group: "site", top: 40, bottom: 80 }, { id: "b", group: "site", top: 80, bottom: 120 }], groups = [{ group: "site", top: 10, bottom: 120 }], at = (y: number, nest = true) => { const t = dropTarget(rows, groups, y, nest)!; return t.into ? `в ${t.into}` : `перед ${t.before}`; };
    expect([42, 60, 75, 82, 100, 118].map((y) => at(y))).toEqual(["перед a", "в a", "перед b", "перед b", "в b", "перед null"]);
    expect([59, 61].map((y) => at(y, false))).toEqual(["перед a", "перед b"]);
    // пустая группа и заголовок проекта: в конец, а не внутрь
    expect([dropTarget([], groups, 60, true)?.into, at(12)]).toEqual([undefined, "перед a"]);
  });
});

describe("порядок строк", () => {
  const ME = "~yuri@example.com", row = (n: string, since: number, o: Partial<SessionRow> = {}, spec: Partial<SessionRow["spec"]> = {}): SessionRow => ({ callsign: `${n}@m`, serial: `s-${n}`, state: "idle", by: "pult" + ME, since, last: 1, spec: { name: n, cwd: "~/p", ...spec }, ...o });
  const order = (rows: SessionRow[]) => rowsOf({ machines: {}, you: { addr: "pult" + ME, person: ME, admin: true }, sessions: Object.fromEntries(rows.map((s) => [s.callsign, s])) }, BUILTIN[1]).map((s) => s.spec.name);
  // чьё: слово владельца 23 дек. — занятость есть визуал поверх сессии, а не её место; место — часть документа сессии
  it("по месту из документа, не названо — по часу открытия; занятость и время работы ничего не двигают", () => {
    const rows = (o: Partial<SessionRow> = {}) => [row("new", 30, o), row("old", 10), row("put", 40, o, { at: 20 })];
    expect(order(rows())).toEqual(["old", "put", "new"]);
    for (const o of [{ state: "busy" }, { state: "failed" }, { state: "waiting", ask: { id: "q", kind: "question", text: "?", at: 1, to: ME } }, { unread: [ME], last: 99 }] as Array<Partial<SessionRow>>) expect(order(rows(o))).toEqual(["old", "put", "new"]);
  });
  // чьё: 🔒 «Папка — сессия, которую не запускали»: остановленная рабочая папкой не становится — и та, чей первый ход прервали
  it("папка — сессия, у которой процесса не было: так говорит машина; прерванная на первом ходе, упавшая и запущенная — не папки", () => {
    const fresh = { last: undefined, fresh: true as const };
    expect([row("a", 1, { state: "stopped", ...fresh }), row("b", 1, { state: "stopped", last: undefined }), row("c", 1, { state: "failed", ...fresh }), row("d", 1, { state: "starting", ...fresh })].map(isFolder)).toEqual([true, false, false, false]);
  });
});

describe("порядок перетаскиванием — один жест", () => {
  afterEach(cleanup);
  it("с клавиатуры строка сдвигается на одно место; у края порядок тот же", () => {
    expect(nudge(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(nudge(["a", "b", "c"], "b", 1)).toEqual(["a", "c", "b"]);
    const ids = ["a", "b"];
    expect(nudge(ids, "a", -1)).toBe(ids);
    expect(nudge(ids, "x", 1)).toBe(ids);
  });
  it("ручка в фокусе: Alt+↓ меняет порядок, стрелка без Alt — нет", () => {
    const onOrder = vi.fn();
    render(<MantineProvider><Sortable ids={["a", "b", "c"]} label={(id) => id.toUpperCase()} onOrder={onOrder} row={(id) => <span>{id}</span>} /></MantineProvider>);
    const grip = screen.getByRole("button", { name: "Порядок: A" });
    fireEvent.keyDown(grip, { key: "ArrowDown" });
    expect(onOrder).not.toHaveBeenCalled();
    fireEvent.keyDown(grip, { key: "ArrowDown", altKey: true });
    expect(onOrder).toHaveBeenCalledWith(["b", "a", "c"]);
  });
});
