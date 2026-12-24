// Эталоны платформы: одно свойство на зафиксированном входе. Источник — дизайн «Switchboard с нуля», если не названо иное.
import { evictDurableObject, runInDurableObject, SELF } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Frame, MachineRow, SessionRow } from "@sb/protocol";
import { fleetStub, machineStub } from "../src/env.ts";
import { ANYA, api, ask, boot, connect, E, hangUp, host, newFleet, OLEG, page, pass, redeem, row, trio, watcher, YURI } from "./kit.ts";

afterEach(async () => {
  await hangUp();
  vi.useRealTimers();
});

/** Пределы объектов — на часах теста: таймер предела входа на настоящих часах держит объект от усыпления до своего срока. */
const testClock = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

const names = (f: Frame) => ((f.machines as MachineRow[] | undefined) ?? []).map((m) => m.name).sort();
const calls = (f: Frame) => ((f.sessions as Array<{ callsign: string }> | undefined) ?? []).map((s) => s.callsign).sort();

describe("картина флота", () => {
  it("снимок Host заменяет строки его машины", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const p = await page(fleet, yuri);
    expect(names(await p.next((f) => f.type === "roster"))).toEqual(["laptop"]);
    const h1 = await host(fleet, "laptop", laptop);
    h1.send({ type: "machine.hello", build: 412, sdk: "0.3.321", os: "windows", sessions: [row("a@laptop"), row("b@laptop")] });
    const d1 = await p.next((f) => f.type === "roster.delta" && !!f.sessions);
    expect(calls(d1)).toEqual(["a@laptop", "b@laptop"]);
    expect((d1.machines as MachineRow[])[0]).toMatchObject({ name: "laptop", online: true, build: 412, os: "windows" });
    // Host переподключился с другим набором: прежнее соединение вытеснено, строки заменены
    const h2 = await host(fleet, "laptop", laptop);
    h2.send({ type: "machine.hello", build: 413, sessions: [row("b@laptop"), row("c@laptop")] });
    const d2 = await p.next((f) => f.type === "roster.delta" && !!f.sessions);
    expect(d2.sessions).toContainEqual({ callsign: "a@laptop", row: null });
    expect(calls(d2)).toEqual(["a@laptop", "b@laptop", "c@laptop"]);
    expect((await h1.closed).reason).toBe("replaced");
    const fresh = await page(fleet, yuri);
    const r = await fresh.next((f) => f.type === "roster");
    expect(calls(r)).toEqual(["b@laptop", "c@laptop"]);
    expect((r.machines as MachineRow[])[0]).toMatchObject({ online: true, build: 413 });
  });

  it("негодный снимок Host (нет sessions) оставляет прежние строки машины; годный пустой — очищает", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const p = await page(fleet, yuri);
    const h = await host(fleet, "laptop", laptop);
    const warn = vi.spyOn(console, "warn"), queued = vi.spyOn(E.LOG, "send");
    h.send({ type: "machine.hello", build: 1, sessions: [row("a@laptop"), row("b@laptop")] });
    h.send({ type: "machine.hello", build: 2 });
    // годная строка следом — сигнал, что негодный снимок объект машины уже разобрал
    h.send({ type: "session.state", callsign: "mark@laptop", row: row("mark@laptop") });
    await p.next((f) => f.type === "roster.delta" && calls(f).includes("mark@laptop"));
    const r1 = await (await page(fleet, yuri)).next((f) => f.type === "roster");
    expect(calls(r1)).toEqual(["a@laptop", "b@laptop", "mark@laptop"]);
    expect((r1.machines as MachineRow[])[0]).toMatchObject({ build: 1 });
    expect(warn.mock.calls.map((c) => JSON.parse(c[0] as string))).toContainEqual(expect.objectContaining({ machine: "laptop", type: "machine.hello", word: "bad_frame", why: expect.stringContaining("sessions") }));
    // строка warn с именем флота идёт и в очередь журнала флота — строкой журнала как есть; info в очередь не идёт
    expect(queued.mock.calls.map((c) => c[0])).toContainEqual(expect.objectContaining({ part: "platform", level: "warn", fleet, machine: "laptop", type: "machine.hello", word: "bad_frame" }));
    expect(queued.mock.calls.filter((c) => (c[0] as { level: string }).level === "info")).toEqual([]);
    warn.mockRestore();
    queued.mockRestore();
    h.send({ type: "machine.hello", build: 3, sessions: [] });
    await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.build === 3);
    const r2 = await (await page(fleet, yuri)).next((f) => f.type === "roster");
    expect(calls(r2)).toEqual([]);
  });

  it("строка сессии без state в картину не попадает: прежняя строка остаётся", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const p = await page(fleet, yuri);
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const { state: _, ...stateless } = row("site@laptop", { title: "негодная" });
    h.send({ type: "session.state", callsign: "site@laptop", row: stateless });
    h.send({ type: "session.state", callsign: "new@laptop", row: stateless });
    h.send({ type: "session.state", callsign: "mark@laptop", row: row("mark@laptop") });
    await p.next((f) => f.type === "roster.delta" && calls(f).includes("mark@laptop"));
    const r = await (await page(fleet, yuri)).next((f) => f.type === "roster");
    expect((r.sessions as SessionRow[]).sort((x, y) => x.callsign.localeCompare(y.callsign))).toEqual([row("mark@laptop"), row("site@laptop")]);
  });

  it("изменение строки доходит странице как roster.delta и заменяет строку целиком", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster" || (f.type === "roster.delta" && !!f.sessions));
    const ask1 = { id: "q-9", kind: "question", text: "Какую ветку?", at: 5 };
    h.send({ type: "session.state", callsign: "site@laptop", row: { ...row("site@laptop"), state: "waiting", ask: ask1 } });
    const d = await p.next((f) => f.type === "roster.delta" && calls(f).includes("site@laptop") && (f.sessions as any)[0].row?.state === "waiting");
    expect(d.sessions).toEqual([{ callsign: "site@laptop", row: { ...row("site@laptop"), state: "waiting", ask: ask1 } }]);
    h.send({ type: "session.state", callsign: "site@laptop", row: { ...row("site@laptop"), state: "busy", ask: null } });
    await p.next((f) => f.type === "roster.delta" && (f.sessions as any)?.[0]?.row?.state === "busy");
    const r = await (await page(fleet, yuri)).next((f) => f.type === "roster");
    // строка идёт целиком: в картине — последняя присланная
    expect((r.sessions as SessionRow[])[0]).toMatchObject({ callsign: "site@laptop", state: "busy", ask: null, spec: { name: "site", cwd: "~/p" } });
    // сессии больше нет
    h.send({ type: "session.state", callsign: "site@laptop", row: null });
    expect((await p.next((f) => f.type === "roster.delta" && (f.sessions as any)?.[0]?.row === null)).sessions).toEqual([{ callsign: "site@laptop", row: null }]);
  });

  it("машина ушла со связи — её сессии видны, машина с пометкой «нет связи»", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const p = await page(fleet, yuri);
    await p.next((f) => (f.type === "roster" && calls(f).length === 1) || (f.type === "roster.delta" && !!f.sessions));
    h.ws.close(1000, "bye");
    const d = await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.online === false);
    expect(d.sessions).toBeUndefined();
    const r = await (await page(fleet, yuri)).next((f) => f.type === "roster");
    expect((r.machines as MachineRow[])[0]).toMatchObject({ name: "laptop", online: false });
    expect(calls(r)).toEqual(["site@laptop"]);
  });

  it("300 сессий в снимке доходят странице целиком", async () => {
    // факт: в прежней системе картина жила в карточке соединения с пределом 16 КБ
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const sessions = Array.from({ length: 300 }, (_, i) => row("s" + i + "@laptop", { title: "Сессия с длинным заголовком номер " + i, doing: "читает файлы проекта и готовит правку" }));
    const h = await host(fleet, "laptop", laptop);
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster");
    h.send({ type: "machine.hello", build: 1, sessions });
    expect(calls(await p.next((f) => f.type === "roster.delta" && !!f.sessions))).toHaveLength(300);
    expect(calls(await (await page(fleet, yuri)).next((f) => f.type === "roster"))).toHaveLength(300);
  });

  it("картина переживает усыпление объекта флота: страница получает изменения и после него", async () => {
    testClock();
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster");
    await evictDurableObject(fleetStub(E, fleet));
    h.send({ type: "machine.hello", build: 7, sessions: [row("site@laptop")] });
    expect(calls(await p.next((f) => f.type === "roster.delta" && !!f.sessions))).toEqual(["site@laptop"]);
  });
});

describe("кто пришёл и что может", () => {
  it("человек видит в картине только свои машины и машины тех, с кем общий проект", async () => {
    const t = await trio();
    const seen = async (key: string) => names(await (await page(t.fleet, key)).next((f) => f.type === "roster"));
    expect(await seen(t.anya)).toEqual(["anya-pc", "laptop", "server"]);
    expect(await seen(t.oleg)).toEqual(["laptop", "oleg-mac", "server"]);
    expect(await seen(t.yuri)).toEqual(["anya-pc", "laptop", "oleg-mac", "server"]);
    // и изменения чужой машины до человека не доходят
    const a = await page(t.fleet, t.anya);
    await a.next((f) => f.type === "roster");
    const ho = await host(t.fleet, "oleg-mac", t.omac), hl = await host(t.fleet, "laptop", t.laptop);
    ho.send({ type: "machine.hello", build: 1, sessions: [row("x@oleg-mac")] });
    hl.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    expect(calls(await a.next((f) => f.type === "roster.delta" && !!f.sessions))).toEqual(["site@laptop"]);
    expect(a.frames.some((f) => calls(f).includes("x@oleg-mac"))).toBe(false);
  });

  it("не админ достаёт до чужих машин только через общий проект", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const anya = await pass(fleet, yuri, "pult" + ANYA), oleg = await pass(fleet, yuri, "pult" + OLEG);
    await pass(fleet, anya, "@anya-pc");
    await pass(fleet, oleg, "@oleg-mac");
    const reach = async (key: string) => ((await api.who(key)) as { machines: string[] }).machines.sort();
    expect(await reach(anya)).toEqual(["anya-pc"]);
    expect((await ask(fleet, yuri, { type: "project.set", project: "duo", name: "Дуэт", members: [ANYA, OLEG] })).ok).toBe(true);
    expect(await reach(anya)).toEqual(["anya-pc", "oleg-mac"]);
    expect(await reach(oleg)).toEqual(["anya-pc", "oleg-mac"]);
    expect((await ask(fleet, yuri, { type: "project.remove", project: "duo" })).ok).toBe(true);
    expect(await reach(oleg)).toEqual(["oleg-mac"]);
  });

  // чьё: слово владельца 10 дек. (папка проекта — свойство проекта)
  it("папка проекта в git — поле записи проекта: project.set {repo} пишет, картина людей и службы отдают; не названа — поля нет; негодная форма — bad_input", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const list = async () => ((await ask(fleet, yuri, { type: "people.list" })).result as { projects: unknown[] }).projects;
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", name: "Сайт", members: [YURI] })).ok).toBe(true);
    expect((await ask(fleet, yuri, { type: "project.set", project: "shop", name: "Лавка" })).ok).toBe(true);
    // без папки: поля нет
    expect(await list()).toEqual([{ id: "shop", name: "Лавка", members: [] }, { id: "site", name: "Сайт", members: [YURI] }]);
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", repo: "team/roles/site" })).ok).toBe(true);
    const site = { id: "site", name: "Сайт", members: [YURI], repo: "team/roles/site" };
    expect(await list()).toEqual([{ id: "shop", name: "Лавка", members: [] }, site]);
    expect((await api.projects(fleet)).find((p) => p.id === "site")).toEqual(site);
    // негодная форма — отказ словом, прежняя папка на месте
    for (const repo of ["roles", "team/roles/../x", "team//site", ""]) expect(await ask(fleet, yuri, { type: "project.set", project: "site", repo })).toMatchObject({ ok: false, error: "bad_input" });
    // папку меняют на другую; имя меняется без слова о папке — она остаётся
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", repo: "team/site", name: "Сайт 2" })).ok).toBe(true);
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", name: "Сайт 3" })).ok).toBe(true);
    expect((await api.projects(fleet)).find((p) => p.id === "site")).toMatchObject({ name: "Сайт 3", repo: "team/site" });
    // проект убран — папка с ним: новый проект с тем же номером её не наследует
    expect((await ask(fleet, yuri, { type: "project.remove", project: "site" })).ok).toBe(true);
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", name: "Сайт" })).ok).toBe(true);
    expect((await api.projects(fleet)).find((p) => p.id === "site")).toEqual({ id: "site", name: "Сайт", members: [] });
  });

  it("подключение зрителя к чужой машине — forbidden; к своей — принято", async () => {
    const t = await trio();
    const no = await watcher(t.fleet, "site@oleg-mac", t.anya);
    expect((await no.closed).reason).toBe("forbidden");
    const yes = await watcher(t.fleet, "site@laptop", t.anya);
    expect(await yes.sync()).toBe("pong");
  });

  it("машина говорит за свою сессию, за чужую — отказ", async () => {
    const t = await trio();
    expect(await api.who(t.laptop)).toMatchObject({ addr: "@laptop", person: YURI });
    expect(await api.who(t.laptop, "site@laptop")).toMatchObject({ addr: "site@laptop", person: YURI });
    expect(await api.who(t.laptop, "docs@server")).toMatchObject({ error: "forbidden" });
    // устройство за сессию не говорит
    expect(await api.who(t.anya, "site@laptop")).toMatchObject({ error: "forbidden" });
    expect(await api.who("нет")).toMatchObject({ error: "bad_key" });
    expect(await api.who(t.fleet + ":abcdef1234:0123456789abcdef0123")).toMatchObject({ error: "bad_key" });
  });

  // чьё: код — службы спрашивали проект пришедшей сессии вторым запросом, строками всех сессий флота
  it("кто пришёл: у сессии — её проект из картины; вне проекта, у машины и у сессии без строки поля нет", async () => {
    const t = await trio(), h = await host(t.fleet, "laptop", t.laptop), site = row("site@laptop");
    h.send({ type: "machine.hello", build: 1, sessions: [{ ...site, spec: { ...site.spec, project: "site" } }, row("free@laptop")] });
    expect(await h.sync()).toBe("pong");
    await vi.waitFor(async () => expect(await api.who(t.laptop, "site@laptop")).toMatchObject({ addr: "site@laptop", project: "site" }));
    for (const as of ["free@laptop", "new@laptop", undefined]) expect(await api.who(t.laptop, as)).not.toHaveProperty("project");
  });

  it("Host и Keeper входят только пропуском своей машины", async () => {
    const t = await trio();
    expect((await (await host(t.fleet, "laptop", t.server)).closed).reason).toBe("forbidden");
    expect((await (await host(t.fleet, "laptop", t.yuri)).closed).reason).toBe("forbidden");
    expect((await (await page(t.fleet, t.laptop)).closed).reason).toBe("forbidden");
  });

  it("приглашение принимается один раз и не старше суток", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    const inv = ((await ask(fleet, yuri, { type: "invite", addr: "phone" + YURI })).result as { invite: string; kid: string });
    // приглашение — ещё не пропуск
    expect(await api.who(inv.invite)).toMatchObject({ error: "bad_key" });
    const key = await redeem(inv.invite);
    expect(await api.who(key)).toMatchObject({ addr: "phone" + YURI });
    expect(await api.fleetCall("", null, { type: "redeem", id: "r", invite: inv.invite })).toMatchObject({ ok: false, error: "bad_invite" });
    const old = ((await ask(fleet, yuri, { type: "invite", addr: "tablet" + YURI })).result as { invite: string; kid: string });
    await runInDurableObject(fleetStub(E, fleet), (_o, state) => {
      state.storage.sql.exec("UPDATE passes SET at = at - ? WHERE kid = ?", 25 * 60 * 60 * 1000, old.kid);
    });
    expect(await api.fleetCall("", null, { type: "redeem", id: "r", invite: old.invite })).toMatchObject({ ok: false, error: "bad_invite" });
    // у адреса с живым пропуском второго не бывает
    expect(await ask(fleet, yuri, { type: "invite", addr: "phone" + YURI })).toMatchObject({ ok: false, error: "name_taken" });
  });

  it("своё приглашает любой, чужое и нового человека — админ", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), anya = await pass(fleet, yuri, "pult" + ANYA);
    expect((await ask(fleet, anya, { type: "invite", addr: "phone" + ANYA })).ok).toBe(true);
    expect((await ask(fleet, anya, { type: "invite", addr: "@anya-pc" })).ok).toBe(true);
    expect(await ask(fleet, anya, { type: "invite", addr: "pult" + OLEG })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await ask(fleet, anya, { type: "invite", addr: "@x", owner: YURI })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await ask(fleet, anya, { type: "invite", addr: "site@laptop" })).toMatchObject({ ok: false, error: "bad_input" });
    // пропуска: свои; у админа — все
    const mine = ((await ask(fleet, anya, { type: "passes" })).result as { passes: Array<{ person: string }> }).passes;
    expect(mine.length).toBe(3);
    expect(mine.every((p) => p.person === ANYA)).toBe(true);
    expect(((await ask(fleet, yuri, { type: "passes" })).result as { passes: unknown[] }).passes.length).toBe(4);
  });

  it("не админ на people.set — forbidden; админ меняет людей и проекты", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), anya = await pass(fleet, yuri, "pult" + ANYA);
    expect(await ask(fleet, anya, { type: "people.set", person: ANYA, admin: true })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await ask(fleet, anya, { type: "project.set", project: "site", name: "Сайт" })).toMatchObject({ ok: false, error: "forbidden" });
    expect((await ask(fleet, yuri, { type: "project.set", project: "site", name: "Сайт", members: [YURI] })).ok).toBe(true);
    expect((await ask(fleet, yuri, { type: "people.set", person: ANYA, name: "Аня", projects: ["site"] })).ok).toBe(true);
    expect(await ask(fleet, yuri, { type: "people.set", person: ANYA, projects: ["нет"] })).toMatchObject({ ok: false, error: "not_found" });
    const list = (await ask(fleet, anya, { type: "people.list" })).result as { people: Array<{ person: string; name?: string; admin: boolean; projects: string[] }>; projects: Array<{ id: string; members: string[] }> };
    expect(list.people.find((p) => p.person === ANYA)).toMatchObject({ name: "Аня", admin: false, projects: ["site"] });
    expect(list.projects).toHaveLength(1);
    expect(list.projects[0]).toMatchObject({ id: "site", name: "Сайт" });
    expect([...list.projects[0]!.members].sort()).toEqual([ANYA, YURI]);
    expect(await ask(fleet, anya, { type: "whoami" })).toMatchObject({ ok: true, result: { addr: "pult" + ANYA, person: ANYA, admin: false } });
    expect(await ask(fleet, yuri, { type: "session.open" })).toMatchObject({ ok: false, error: "unknown_request" });
    expect(await ask(fleet, yuri, { type: "revoke" })).toMatchObject({ ok: false, error: "bad_input" });
  });

  // чьё: слово пользователя — правило «достаёт»: свои машины и машины тех, с кем общий проект; админ — до всех. Чужую машину строка не называет
  it("строка человека называет машины, до которых он достаёт, — из тех, что видит спросивший", async () => {
    const { fleet, yuri, anya } = await trio();
    const reach = async (key: string) => Object.fromEntries(((await ask(fleet, key, { type: "people.list" })).result as { people: Array<{ person: string; machines: string[] }> }).people.map((p) => [p.person, [...p.machines].sort()]));
    const all = await reach(yuri);
    const seen = await reach(anya);
    expect(all[YURI]).toEqual((await ask(fleet, yuri, { type: "whoami" }) as { result: { machines: string[] } }).result.machines.sort());
    for (const person of [YURI, ANYA]) expect(seen[person]).toEqual(all[person]!.filter((m) => seen[ANYA]!.includes(m)));
    expect(all[ANYA]!.length).toBeLessThan(all[YURI]!.length);
  });

  // чьё: приёмка 24 дек. — человеку видны его проекты и люди в них
  it("список людей и проектов: админу и его машине — весь; участнику и его машине — его проекты и люди в них; вне проектов — он сам", async () => {
    const t = await trio(), IVAN = "~ivan@example.com", ivan = await pass(t.fleet, t.yuri, "pult" + IVAN);
    const list = async (key: string) => { const r = (await ask(t.fleet, key, { type: "people.list" })).result as { people: Array<{ person: string; projects: string[] }>; projects: Array<{ id: string }> }; return [r.projects.map((p) => p.id), Object.fromEntries(r.people.map((p) => [p.person, p.projects]))]; };
    const all = [["infra", "site"], { [YURI]: ["infra", "site"], [ANYA]: ["site"], [OLEG]: ["infra"], [IVAN]: [] }], anya = [["site"], { [YURI]: ["site"], [ANYA]: ["site"] }];
    expect([await list(t.yuri), await list(t.laptop)]).toEqual([all, all]);
    expect([await list(t.anya), await list(t.apc)]).toEqual([anya, anya]);
    expect(await list(ivan)).toEqual([[], { [IVAN]: [] }]);
  });

  it("отзыв пропуска закрывает его соединения", async () => {
    const t = await trio();
    const h = await host(t.fleet, "laptop", t.laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [row("site@laptop")] });
    const p = await page(t.fleet, t.anya), w = await watcher(t.fleet, "site@laptop", t.anya);
    await p.next((f) => f.type === "roster");
    await w.sync();
    const kid = t.anya.split(":")[1]!;
    // чужой пропуск отзывает только админ
    expect(await ask(t.fleet, t.oleg, { type: "revoke", kid })).toMatchObject({ ok: false, error: "forbidden" });
    expect((await ask(t.fleet, t.yuri, { type: "revoke", kid })).ok).toBe(true);
    expect((await p.closed).reason).toBe("revoked");
    expect((await w.closed).reason).toBe("revoked");
    expect(await api.who(t.anya)).toMatchObject({ error: "bad_key" });
    // отзыв пропуска машины: Host отключён, машины нет в картине
    const y = await page(t.fleet, t.yuri);
    await y.next((f) => f.type === "roster");
    expect((await ask(t.fleet, t.yuri, { type: "revoke", kid: t.laptop.split(":")[1]! })).ok).toBe(true);
    expect((await h.closed).reason).toBe("revoked");
    expect((await y.next((f) => f.type === "roster.delta" && !!f.gone)).gone).toEqual(["laptop"]);
    expect(names(await (await page(t.fleet, t.yuri)).next((f) => f.type === "roster"))).not.toContain("laptop");
  });

  it("смена проектов переподключает затронутых: новая картина — по новому доступу", async () => {
    const t = await trio();
    const a = await page(t.fleet, t.anya), w = await watcher(t.fleet, "site@laptop", t.anya);
    await a.next((f) => f.type === "roster");
    expect((await ask(t.fleet, t.yuri, { type: "people.set", person: ANYA, projects: [] })).ok).toBe(true);
    expect((await a.closed).reason).toBe("access");
    expect((await w.closed).reason).toBe("access");
    expect(names(await (await page(t.fleet, t.anya)).next((f) => f.type === "roster"))).toEqual(["anya-pc"]);
    expect((await (await watcher(t.fleet, "site@laptop", t.anya)).closed).reason).toBe("forbidden");
  });

  // источник: замечание совета о выкладке журнала платформы (5 дек.): журнал не роняет того, кто в него пишет
  it("очередь журнала отказала сразу, не обещанием: отказ во входе всё равно закрывает соединение своим словом, в консоли — строка об очереди", async () => {
    const fleet = newFleet(), yuri = await boot(fleet, ANYA);
    await pass(fleet, yuri, "@laptop");
    const warn = vi.spyOn(console, "warn"), queued = vi.spyOn(E.LOG, "send").mockImplementation(() => { throw new Error("очередь не привязана"); });
    expect((await (await host(fleet, "laptop", yuri)).closed).reason).toBe("forbidden");
    expect(warn.mock.calls.map((c) => JSON.parse(c[0] as string))).toContainEqual(expect.objectContaining({ msg: "строка журнала не ушла в очередь", why: "очередь не привязана" }));
    warn.mockRestore();
    queued.mockRestore();
  });

  it("два флота не видят друг друга", async () => {
    const a = newFleet(), b = newFleet();
    const ka = await boot(a), kb = await boot(b, ANYA);
    await pass(a, ka, "@laptop");
    await pass(b, kb, "@laptop");
    await pass(a, ka, "@server");
    const hb = await host(b, "laptop", kb);
    expect((await hb.closed).reason).toBe("forbidden");
    // пропуск одного флота в другом не принят; отказ во входе страницы идёт в журнал флота, в который она стучалась
    const queued = vi.spyOn(E.LOG, "send");
    expect((await (await page(b, ka)).closed).reason).toBe("bad_key");
    expect(queued.mock.calls.map((c) => c[0])).toContainEqual(expect.objectContaining({ part: "platform", level: "warn", msg: "страница не вошла", fleet: b, word: "bad_key" }));
    queued.mockRestore();
    expect(names(await (await page(a, ka)).next((f) => f.type === "roster"))).toEqual(["laptop", "server"]);
    expect(names(await (await page(b, kb)).next((f) => f.type === "roster"))).toEqual(["laptop"]);
    expect((await api.machines(b)).map((m) => m.owner)).toEqual([ANYA]);
  });

  it("флот заводится с секретом: ответ несёт приглашение первого админа, оно становится его пропуском; /health отвечает", async () => {
    const fleet = newFleet();
    const res = await SELF.fetch("https://p.test/boot", { method: "POST", headers: { authorization: "Bearer boot-secret" }, body: JSON.stringify({ fleet, person: YURI }) });
    expect(res.status).toBe(200);
    const made = await res.json<{ ok: boolean; invite: string }>();
    expect(made.ok).toBe(true);
    expect(await api.who(await redeem(made.invite))).toMatchObject({ person: YURI, admin: true });
    expect(await (await SELF.fetch("https://p.test/health")).json()).toEqual({ ok: true, part: "platform", digest: "d1" });
  });

  // чьё: факт — выкладка прода 10 дек. (прогон 48571398210): Worker называл новый отпечаток, а объект флота ещё 5,5 мин отвечал прежним кодом
  it("объект флота и объект машины называют отпечаток своего кода по своему адресу; машины нет во флоте — 404", async () => {
    const fleet = newFleet();
    const admin = await boot(fleet);
    await pass(fleet, admin, "@laptop");
    const said = { ok: true, part: "platform", digest: "d1" };
    expect(await (await SELF.fetch(`https://p.test/f/${fleet}`)).json()).toEqual(said);
    expect(await (await SELF.fetch(`https://p.test/m/${fleet}/laptop`)).json()).toEqual(said);
    expect((await SELF.fetch(`https://p.test/m/${fleet}/ghost`)).status).toBe(404);
  });
});

describe("доставка", () => {
  it("deliver сессии возвращает ответ Host и отрезок в spans", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const seen: Frame[] = [];
    await host(fleet, "laptop", laptop, (f) => (seen.push(f), { result: { queued: true } }));
    const r = await api.deliver(fleet, { type: "message", id: "m-41", to: "site@laptop", from: "pult" + YURI, text: "Собери отчёт", trace: "t1" });
    expect(r).toMatchObject({ type: "reply", id: "m-41", ok: true, result: { queued: true }, trace: "t1" });
    expect(r!.spans!.map((s) => s.part)).toEqual(["host", "platform"]);
    expect(seen[0]).toMatchObject({ type: "message", to: "site@laptop", from: "pult" + YURI, text: "Собери отчёт", trace: "t1" });
    // отказ Host доходит словом
    await host(fleet, "laptop", laptop, () => ({ ok: false, error: "already_answered", result: undefined }));
    expect(await api.deliver(fleet, { type: "answer", id: "a-1", to: "site@laptop" })).toMatchObject({ ok: false, error: "already_answered" });
  });

  it("машина не на связи — offline", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    await pass(fleet, yuri, "@laptop");
    expect(await api.deliver(fleet, { type: "message", id: "m-1", to: "site@laptop", text: "x" })).toMatchObject({ ok: false, error: "offline" });
    // кадр не ушёл — повторить его можно: отметки sent нет
    expect(await api.deliver(fleet, { type: "message", id: "m-2", to: "site@laptop", text: "x" })).not.toHaveProperty("sent");
    expect(await api.deliver(fleet, { type: "plan.changed", to: ".keeper@laptop" })).toBeNull();
    expect(await api.deliver(fleet, { type: "message", id: "m-2", to: "~a@b.c" })).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("Host ушёл посреди запроса — ждущий получает offline, и слова говорят, что исход неизвестен", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    // эта подделка Host на запросы не отвечает
    const silent = await connect("/m/" + fleet + "/laptop", laptop, "host");
    const waiting = api.deliver(fleet, { type: "message", id: "m-9", to: "site@laptop", text: "x" });
    await silent.next((f) => f.type === "message");
    silent.ws.close(1000, "bye");
    expect(await waiting).toMatchObject({ ok: false, error: "offline", sent: true, why: "Host машины laptop ушёл со связи: дошла ли просьба, неизвестно" });
  });

  // чьё: факт 24 дек. 2026 — две меры книги спросили одну машину под одним номером, и одна получила ответ другой
  it("два запроса с одним номером к одной машине получают каждый свой ответ — и при уходе Host тоже", async () => {
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await connect("/m/" + fleet + "/laptop", laptop, "host");
    const both = () => ["memory.book", "memory.log"].map((type) => api.deliver(fleet, { type, id: "r-1", to: "@laptop" }));
    const asked = async () => [await h.next((f) => f.type === "memory.book"), await h.next((f) => f.type === "memory.log")];
    const calm = both(), got = await asked();
    for (const f of got.reverse()) h.send({ type: "reply", id: f.id!, ok: true, result: { got: f.type } });
    expect(await Promise.all(calm)).toMatchObject(["memory.book", "memory.log"].map((type) => ({ id: "r-1", ok: true, result: { got: type } })));
    const cut = both();
    await asked();
    h.ws.close(1000, "bye");
    expect(await Promise.all(cut)).toMatchObject([1, 2].map(() => ({ id: "r-1", ok: false, error: "offline", sent: true })));
  });

  it("соединение Host переживает усыпление объекта машины: доставка и ответ работают", async () => {
    // опыт: объект усыплён с открытым соединением, карточка соединения восстановлена, ответ возвращён
    testClock();
    const fleet = newFleet(), yuri = await boot(fleet), laptop = await pass(fleet, yuri, "@laptop");
    const h = await host(fleet, "laptop", laptop);
    h.send({ type: "machine.hello", build: 1, sessions: [] });
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster" && (f.machines as MachineRow[])[0]?.online === true || (f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.online === true));
    await evictDurableObject(machineStub(E, fleet, "laptop"));
    expect(await api.deliver(fleet, { type: "session.stop", id: "s-1", to: "site@laptop" })).toMatchObject({ ok: true, result: { got: "session.stop" } });
    // и уход Host после усыпления замечен
    h.ws.close(1000, "bye");
    await p.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.online === false);
  });

  // чьё: дизайн «Машины и места», «Дорога к машине одна» — запросы машина шлёт входом служб, права считаются там
  it("запрос соединением Host — отказ словом: ни чужой машине, ни Keeper он не доставлен", async () => {
    const t = await trio(), got: Frame[] = [];
    await host(t.fleet, "server", t.server, (f) => (got.push(f), { result: {} }));
    const hl = await host(t.fleet, "laptop", t.laptop);
    hl.send({ type: "message", id: "m-7", to: "docs@server", from: "site@laptop", text: "Обнови раздел" });
    expect(await hl.next((f) => f.type === "reply" && f.id === "m-7")).toMatchObject({ ok: false, error: "unknown_request" });
    expect(await hl.sync()).toBe("pong");
    expect(got).toEqual([]);
  });

  it("лента идёт зрителям по адресам, запросов с их соединения нет; зритель ушёл — Host узнаёт", async () => {
    const t = await trio();
    const asked: Frame[] = [];
    const h = await host(t.fleet, "laptop", t.laptop, (f) => (asked.push(f), { result: { seq: 118 } }));
    const wa = await watcher(t.fleet, "site@laptop", t.anya), wy = await watcher(t.fleet, "site@laptop", t.yuri);
    // подписка идёт входом служб; своим соединением зритель только слушает — запрос с него до Host не доходит
    wa.send({ type: "session.watch", id: "w1", to: "site@laptop" });
    expect([await wa.sync(), await wy.sync(), await h.sync()]).toEqual(["pong", "pong", "pong"]);
    expect(asked).toEqual([]);
    h.send({ type: "session.events", to: ["pult" + ANYA], callsign: "site@laptop", seq: 119, events: [{ type: "assistant" }] });
    expect(await wa.next((f) => f.type === "session.events")).toMatchObject({ callsign: "site@laptop", seq: 119 });
    h.send({ type: "session.events", to: ["pult" + YURI], callsign: "site@laptop", seq: 120, events: [] });
    await wy.next((f) => f.type === "session.events" && f.seq === 120);
    expect(wa.frames.some((f) => f.seq === 120)).toBe(false);
    wa.ws.close(1000, "bye");
    expect(await h.next((f) => f.type === "watcher.gone")).toMatchObject({ from: "pult" + ANYA });
  });

  // чьё: рабочий флот, 10–24 дек. 2026 — человек ушёл с разговора, пока Host был без связи: 22 раза его устройство осталось у машины зрителем, 14 ходов
  // кончились без «есть новое» у него
  it("зритель ушёл, пока Host был без связи: Host узнаёт на первом же кадре ленты", async () => {
    const t = await trio();
    const h = await host(t.fleet, "laptop", t.laptop), w = await watcher(t.fleet, "site@laptop", t.anya);
    h.ws.close(1000, "bye");
    await h.closed;
    w.ws.close(1000, "bye");
    await w.closed;
    const back = await host(t.fleet, "laptop", t.laptop);
    // то же устройство смотрит другую сессию этой машины — зрителем прежней оно от этого не считается
    const other = await watcher(t.fleet, "docs@laptop", t.anya);
    back.send({ type: "session.events", to: ["pult" + ANYA], callsign: "site@laptop", seq: 1, events: [] });
    expect(await back.next((f) => f.type === "watcher.gone")).toMatchObject({ from: "pult" + ANYA, to: "site@laptop" });
    expect(await other.sync()).toBe("pong");
    expect(other.frames).toEqual([]);
  });

  // чьё: w1211, 24 дек. 2026 — зритель у машины один на устройство, а вкладок у него несколько
  it("две вкладки устройства: ушёл с одного разговора — Host узнаёт о нём; тот же разговор открыт ещё раз — смотрит дальше", async () => {
    const t = await trio(), h = await host(t.fleet, "laptop", t.laptop);
    const [a, twin, b] = [await watcher(t.fleet, "site@laptop", t.anya), await watcher(t.fleet, "site@laptop", t.anya), await watcher(t.fleet, "docs@laptop", t.anya)];
    a.ws.close(1000, "bye");
    await a.closed;
    b.ws.close(1000, "bye");
    expect(await h.next((f) => f.type === "watcher.gone")).toMatchObject({ from: "pult" + ANYA, to: "docs@laptop" });
    h.send({ type: "session.events", to: ["pult" + ANYA], callsign: "site@laptop", seq: 1, events: [] });
    await twin.next((f) => f.type === "session.events");
    expect(await h.sync()).toBe("pong");
    expect(h.frames.filter((f) => f.type === "watcher.gone")).toEqual([]);
  });

  it("рассылка доходит каждой машине на связи: Host или Keeper", async () => {
    const t = await trio();
    const hl = await host(t.fleet, "laptop", t.laptop), hs = await host(t.fleet, "server", t.server);
    const kl = await connect("/m/" + t.fleet + "/laptop", t.laptop, "keeper");
    const y = await page(t.fleet, t.yuri);
    await y.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.keeper === true || (f.type === "roster" && (f.machines as MachineRow[]).some((m) => m.keeper === true)));
    expect(await api.broadcast(t.fleet, { type: "changed", what: "pref/proxy.rules", trace: "tb" }, ["host"])).toEqual(["laptop", "server"]);
    expect(await hl.next((f) => f.type === "changed")).toMatchObject({ what: "pref/proxy.rules", to: "@laptop", trace: "tb" });
    expect(await hs.next((f) => f.type === "changed")).toMatchObject({ to: "@server" });
    expect(await api.broadcast(t.fleet, { type: "plan.changed" }, ["keeper"])).toEqual(["laptop"]);
    expect(await kl.next((f) => f.type === "plan.changed")).toMatchObject({ to: ".keeper@laptop" });
    // запрос keeper идёт его соединением, а не Host
    const waiting = api.deliver(t.fleet, { type: "keeper.state", id: "k-1", to: ".keeper@laptop" });
    const q = await kl.next((f) => f.type === "keeper.state");
    kl.send({ type: "reply", id: q.id!, ok: true, result: { build: 412 } });
    expect(await waiting).toMatchObject({ ok: true, result: { build: 412 } });
    // Keeper ушёл — пометка в строке машины снята
    kl.ws.close(1000, "bye");
    expect((await y.next((f) => f.type === "roster.delta" && (f.machines as MachineRow[] | undefined)?.[0]?.keeper === false)).machines).toMatchObject([{ name: "laptop", keeper: false }]);
  });

  it("на связи ли человек — по открытой странице", async () => {
    const fleet = newFleet(), yuri = await boot(fleet);
    expect(await api.online(fleet, YURI)).toBe(false);
    const p = await page(fleet, yuri);
    await p.next((f) => f.type === "roster");
    expect(await api.online(fleet, YURI)).toBe(true);
    expect(await api.online(fleet, ANYA)).toBe(false);
  });
});
