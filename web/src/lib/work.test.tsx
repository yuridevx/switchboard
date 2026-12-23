// «Работа»: отбор, группы, порядок и дерево списка.
import { MantineProvider } from "@mantine/core";
import type { MachineRow } from "@sb/protocol";
import { type Frame, type SessionRow } from "@sb/protocol";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { heldMark, rowMark, SessionLine } from "../common.tsx";
import { createMock } from "../mock/fleet.ts";
import { applyFrame, emptyPicture, type Picture } from "../store/fleet.ts";
import { nudge, Sortable } from "./Sortable.tsx";
import { BUILTIN, dropTarget, groupsOf, holderOf, homeOf, litOf, matches, reorder, rowsOf, treeOf, whyMine } from "./work.ts";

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
    const child: SessionRow = { ...p.sessions["wing@laptop"], spec: { ...p.sessions["wing@laptop"].spec, project: undefined, parent: "site@laptop" }, by: "site@laptop" };
    expect(p.sessions["site@laptop"].spec.project).toBe("site");
    expect(groupsOf([p.sessions["site@laptop"], child], [], { site: "Сайт" }).map((g) => [g.name, g.rows.map((s) => s.callsign)])).toEqual([["Сайт", ["site@laptop"]], ["Без проекта", ["wing@laptop"]]]);
    expect(matches(p, child, { id: "f", name: "", who: "all", projects: ["site"] }, [])).toBe(false);
  });
  it("«Мои» — свои и закреплённые чужие; свой фильтр — по состоянию, проекту и машине", async () => {
    const p = await snap();
    const foreign = p.sessions["landing@anya-pc"];
    expect(matches(p, foreign, mine, [])).toBe(false);
    expect(matches(p, foreign, mine, ["landing@anya-pc"])).toBe(true);
    expect(matches(p, foreign, all, [])).toBe(true);
    const f = { id: "f1", name: "Инфра ждёт", who: "all" as const, states: ["wait"], projects: ["infra"], machines: ["server"] };
    expect(rowsOf(p, f, [], []).map((s) => s.callsign).sort()).toEqual(["api@server", "audit@server", "deploy@server"]);
  });
  it("группы по проектам — в порядке человека, «Без проекта» последней; закреплённые выше", async () => {
    const p = await snap();
    const rows = rowsOf(p, all, ["migrate@server"], []);
    // у проектов «Бот» и Switchboard — по рабочей сессии: с ней человек говорит на экране «Правда»
    const names = { site: "Сайт", infra: "Инфра", research: "Исследования", bot: "Бот", sb: "Switchboard" };
    expect(groupsOf(rows, ["research", "site"], names).map((g) => g.name)).toEqual(["Исследования", "Сайт", "Бот", "Инфра", "Switchboard"]);
    expect(groupsOf(rows, [], names).find((g) => g.project === "infra")!.rows[0].callsign).toBe("migrate@server");
    const loose = { ...p, sessions: { ...p.sessions, "z@laptop": { ...p.sessions["docs@laptop"], callsign: "z@laptop", spec: { ...p.sessions["docs@laptop"].spec, project: undefined } } } };
    expect(groupsOf(rowsOf(loose, all, [], []), [], names).at(-1)!.name).toBe("Без проекта");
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
});

describe("«Работа»: дерево", () => {
  const ME = "~yuri@example.com";
  const row = (callsign: string, r: Partial<SessionRow> & { parent?: string } = {}): SessionRow => {
    const { parent, ...rest } = r;
    // как на машине: сессию, открытую сессией, ядро записывает её дочерью
    const up = parent ?? (rest.by?.includes("~") === false ? rest.by : undefined);
    return { callsign, state: "idle", by: "pult" + ME, since: 1, last: 1, spec: { name: callsign.split("@")[0], cwd: "~/p", ...(up ? { parent: up } : {}) }, ...rest };
  };
  const machine = (name: string, online = true): MachineRow => ({ name, online, owner: ME, since: 1 });
  const picture = (rows: SessionRow[], machines: MachineRow[] = [machine("laptop"), machine("server")]): Picture => ({
    you: { addr: "pult" + ME, person: ME, admin: true },
    machines: Object.fromEntries(machines.map((m) => [m.name, m])), sessions: Object.fromEntries(rows.map((s) => [s.callsign, s])),
  });
  const rows = [
    row("lead@laptop"),
    row("wing@laptop", { by: "lead@laptop", parent: "lead@laptop" }),
    row("child@laptop", { by: "lead@laptop", parent: "lead@laptop" }),
    row("grand@laptop", { by: "child@laptop" }),
    row("solo@server"),
  ];
  it("дочерние — под родителем с отступом; без «дочерние под родителем» отступов нет; дочь без родителя в списке стоит сама", () => {
    expect(treeOf(rows).map((r) => [r.s.callsign, r.depth])).toEqual([["lead@laptop", 0], ["wing@laptop", 1], ["child@laptop", 1], ["grand@laptop", 2], ["solo@server", 0]]);
    expect(treeOf(rows, false).map((r) => r.depth)).toEqual([0, 0, 0, 0, 0]);
    const only = rows.filter((s) => s.callsign !== "lead@laptop");
    expect(treeOf(only).map((r) => r.s.callsign)).toContain("wing@laptop");
  });
  it("круг «кто кого открыл» не теряет строк", () => {
    const loop = [row("a@laptop", { by: "b@laptop" }), row("b@laptop", { by: "a@laptop" })];
    expect(treeOf(loop).map((r) => r.s.callsign).sort()).toEqual(["a@laptop", "b@laptop"]);
  });
  // сессия с помощниками: site открыла shots и css, shots — diff
  const site = [
    row("site@laptop", { state: "busy" }),
    row("shots@laptop", { by: "site@laptop", state: "waiting" }),
    row("diff@laptop", { by: "shots@laptop" }),
    row("css@laptop", { by: "site@laptop", state: "busy" }),
  ];
  const calls = (list: SessionRow[] = []) => list.map((s) => s.callsign);
  const shape = (closed: string[], nested = true) => treeOf(site, nested, closed).map((r) => [r.s.callsign, r.depth, !!r.kids, r.folded && calls(r.folded)]);
  // чьё: слово пользователя — «удалять парента и просто держать в руте проекта»
  it("родителя в документе нет — сессия стоит в корне, хотя открыла её сессия", () => {
    const free = site.map((s) => (s.callsign === "shots@laptop" ? { ...s, spec: { ...s.spec, parent: undefined } } : s));
    expect(treeOf(free).map((r) => [r.s.callsign, r.depth])).toEqual([["site@laptop", 0], ["css@laptop", 1], ["shots@laptop", 0], ["diff@laptop", 1]]);
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("свёрнутый родитель прячет всех потомков в свою строку и светит теми, кто работает и ждёт", () => {
    expect(shape(["site@laptop"])).toEqual([["site@laptop", 0, true, ["shots@laptop", "diff@laptop", "css@laptop"]]]);
    const [parent] = treeOf(site, true, ["site@laptop"]);
    expect(litOf(parent.folded!).map((s) => [s.callsign, s.state])).toEqual([["shots@laptop", "waiting"], ["css@laptop", "busy"]]);
  });
  // чьё: слово пользователя — «скрывать и раскрывать вложенные сессии»
  it("раскрытый родитель: потомки стоят под ним, шеврон есть только у тех, у кого есть дочерние", () => {
    expect(shape([])).toEqual([["site@laptop", 0, true, undefined], ["shots@laptop", 1, true, undefined], ["diff@laptop", 2, false, undefined], ["css@laptop", 1, false, undefined]]);
  });
  // чьё: код — у свёрнутого проекта светятся только те, кто работает, ждёт или упал
  it("свёрнута середина дерева: спрятан только её потомок; свободный потомок не светится", () => {
    expect(shape(["shots@laptop"])).toEqual([["site@laptop", 0, true, undefined], ["shots@laptop", 1, true, ["diff@laptop"]], ["css@laptop", 1, false, undefined]]);
    expect(litOf([site[2]])).toEqual([]);
  });
  it("строка открытой сессии: своя; у спрятанной — строка свёрнутого родителя", () => {
    const folded = treeOf(site, true, ["site@laptop"]);
    expect(holderOf(folded, "diff@laptop")).toBe("site@laptop");
    expect(holderOf(folded, "site@laptop")).toBe("site@laptop");
    expect(holderOf(folded, "nobody@laptop")).toBeUndefined();
  });
  // чьё: код — без дерева все сессии стоят своими строками
  it("дерево выключено: свёрнутый родитель никого не прячет, шевронов нет", () => {
    expect(shape(["site@laptop"], false)).toEqual([["site@laptop", 0, false, undefined], ["shots@laptop", 0, false, undefined], ["diff@laptop", 0, false, undefined], ["css@laptop", 0, false, undefined]]);
  });
  it("«почему моё»: открыл я, открыла моя сессия, закрепил; чужая без закрепления — пусто", () => {
    const p = picture([...rows, row("alien@server", { by: "pult~anya@example.com" })]);
    expect(whyMine(p, p.sessions["solo@server"], [])).toBe("вы открыли");
    expect(whyMine(p, p.sessions["child@laptop"], [])).toBe("открыла ваша сессия lead@laptop");
    expect(whyMine(p, p.sessions["alien@server"], ["alien@server"])).toBe("вы закрепили");
    expect(whyMine(p, p.sessions["alien@server"], [])).toBe("");
  });
  // чьё: слово владельца 23 дек. — занятость есть визуал поверх сессии, а не её место
  it("порядок строк: закреплённые, свой порядок, остальные по позывному — числа по величине; занятость и время ничего не двигают", () => {
    const calls = ["job-10@m", "job-2@m", "zeta@m", "alfa@m", "mine@m"], all = BUILTIN[1];
    const at = (o: Partial<SessionRow> = {}) => rowsOf(picture(calls.map((c, i) => row(c, { last: i, ...(c === "zeta@m" || c === "job-10@m" ? o : {}) }))), all, ["zeta@m"], ["mine@m"]).map((s) => s.callsign);
    expect(at()).toEqual(["zeta@m", "mine@m", "alfa@m", "job-2@m", "job-10@m"]);
    for (const o of [{ state: "busy" }, { state: "failed" }, { state: "waiting", ask: { id: "q", kind: "question", text: "?", at: 1, to: ME } }, { unread: [ME], last: 99 }] as Array<Partial<SessionRow>>) expect(at(o)).toEqual(at());
  });
  it("свёрнутое светит восемью: ждущая ответа и упавшая — первыми, сколько бы ни работало; за ними работающие по порядку", () => {
    const busy = Array.from({ length: 9 }, (_, i) => row(`run-${i}@m`, { state: "busy" })), ask = { id: "q", kind: "question" as const, text: "?", at: 1, to: ME };
    expect(calls(litOf([...busy, row("calm@m"), row("asks@m", { state: "waiting", ask }), row("fell@m", { state: "failed" })]))).toEqual(["asks@m", "fell@m", ...calls(busy).slice(0, 6)]);
  });
  it("знак свёрнутого — самый важный из тех, кто под ним: «?», затем точка; чужие вопрос и непрочитанное — не в счёт", () => {
    const ask = (to: string) => ({ ask: { id: "q", kind: "question" as const, text: "?", at: 1, to } }), fresh = row("b@m", { unread: [ME] });
    expect([[row("a@m", ask(ME)), fresh], [fresh, row("a@m")], [row("a@m", ask("lead@m")), row("c@m", { unread: ["~anya@example.com"] })], []].map((x) => heldMark(x, ME))).toEqual(["ask", "new", null, null]);
  });
  it("знак строки: «?» у ждущей ответа, точка у непрочитанной, у прочитанной — ничего", () => {
    expect(rowMark(row("a@laptop", { ask: { id: "q", kind: "question", text: "?", at: 1, to: "pult" + ME }, unread: [ME] }), ME)).toBe("ask");
    // чьё: слово из договора — ask.to: кому вопрос адресован; вопрос родителю или другому человеку этого человека не ждёт
    for (const to of ["lead@laptop", "~anya@example.com", undefined]) expect(rowMark(row("a@laptop", { ask: { id: "q", kind: "question", text: "?", at: 1, ...(to ? { to } : {}) } }), ME)).toBeNull();
    expect(rowMark(row("a@laptop", { unread: [ME] }), ME)).toBe("new");
    expect(rowMark(row("a@laptop", { unread: ["~anya@example.com"] }), ME)).toBeNull();
  });
});

describe("состав строки списка", () => {
  afterEach(cleanup);
  const row = (callsign: string, spec: Partial<SessionRow["spec"]> = {}, o: Partial<SessionRow> = {}): SessionRow => ({ callsign, state: "idle", spec: { name: callsign.split("@")[0], cwd: "~/p", ...spec }, by: "~a@b.c", since: 0, ...o });
  it("«Вид списка» убирает из строки позывной и время; заголовок остаётся", () => {
    const s = row("site@laptop", {}, { title: "Шапка сайта", doing: "правит Header.tsx", last: Date.now() - 120_000 });
    const qc = new QueryClient();
    const wrap = (el: React.ReactNode) => <QueryClientProvider client={qc}><MantineProvider>{el}</MantineProvider></QueryClientProvider>;
    const { rerender } = render(wrap(<SessionLine s={s} onPick={() => {}} />));
    expect(screen.getByText("site@laptop")).toBeTruthy();
    expect(screen.getByText(/правит Header\.tsx/)).toBeTruthy();
    expect(document.querySelector(".ago")!.textContent).toBe("2 мин");
    rerender(wrap(<SessionLine s={s} onPick={() => {}} parts={{ call: false, doing: false, when: false }} />));
    expect(screen.queryByText("site@laptop")).toBeNull();
    expect(screen.queryByText(/правит Header\.tsx/)).toBeNull();
    expect(document.querySelector(".ago")).toBeNull();
    expect(screen.getByText("Шапка сайта")).toBeTruthy();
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
