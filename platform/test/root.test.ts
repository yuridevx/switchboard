// Эталоны корневой сессии проекта: кто ею становится, кого назначают и когда её нет. Записана она у проекта, постоянным номером.
import { afterEach, describe, expect, it } from "vitest";
import type { SessionRow } from "@sb/protocol";
import { api, ask, type Conn, hangUp, host, page, row, trio, YURI } from "./kit.ts";

afterEach(hangUp);

const S = (n: number) => `s-00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** Сессия проекта site с номером n. */
const one = (callsign: string, n: number, extra: Partial<SessionRow> = {}, project: string | undefined = "site"): SessionRow => {
  const r = row(callsign, { serial: S(n), since: n, ...extra });
  return { ...r, spec: { ...r.spec, ...(project ? { project } : {}) } };
};

/** Флот с двумя машинами. hello — машина назвала все свои сессии, put и gone — строка одной легла и ушла; все ждут, пока флот это принял. */
async function fleet() {
  const t = await trio(), hosts: Record<string, Conn> = { laptop: await host(t.fleet, "laptop", t.laptop), server: await host(t.fleet, "server", t.server) }, py = await page(t.fleet, t.yuri);
  let n = 0;
  /** Кадр с номером: ответ приходит, когда строка легла в картину. */
  const lay = async (callsign: string, r: SessionRow | null) => {
    const h = hosts[callsign.split("@")[1]!]!, id = `r${++n}`;
    h.send({ type: "session.state", id, callsign, row: r });
    expect(await h.next((f) => f.type === "reply" && f.id === id)).toMatchObject({ ok: true });
  };
  const put = (s: SessionRow) => lay(s.callsign, s), gone = (callsign: string) => lay(callsign, null);
  const hello = async (m: string, ...sessions: SessionRow[]) => (hosts[m]!.send({ type: "machine.hello", build: 1, sessions }), lay(`mark@${m}`, row(`mark@${m}`)));
  const marked = async () => ((await ask(t.fleet, t.yuri, { type: "fleet.list", project: "site" })).result as { sessions: Array<{ callsign: string; root?: true }> }).sessions.filter((s) => s.root).map((s) => s.callsign);
  const root = async (project = "site") => ((await ask(t.fleet, t.yuri, { type: "people.list" })).result as { projects: Array<{ id: string; root?: string }> }).projects.find((p) => p.id === project)?.root;
  const set = (callsign: string, extra: object = {}, key = t.yuri) => ask(t.fleet, key, { type: "project.set", project: "site", root: callsign, ...extra });
  return { ...t, py, hello, put, gone, root, marked, set };
}

// чьё: слова владельца 23 дек. («у проекта должна всегда быть 1 постоянная живая рутовая сессия») и договор page/d-project-root, часть Б
describe("корневая становится сама", () => {
  it("единственная сессия проекта — корневая: номер у проекта, строка помечена, страницы узнают; вторая ничего не меняет", async () => {
    const f = await fleet();
    f.py.frames.length = 0;
    await f.put(one("lead@laptop", 1));
    expect(await f.root()).toBe(S(1));
    expect((await api.projects(f.fleet)).find((p) => p.id === "site")!.root).toBe(S(1));
    await f.py.next((x) => x.type === "changed" && x.from === ".fleet");
    await f.put(one("two@server", 2));
    expect(await f.root()).toBe(S(1));
    expect(await f.marked()).toEqual(["lead@laptop"]);
  });

  // источник: тикет w1300 — строку пишет сама машина, а проекту в ней верят корневая, сайты, сейф и память
  it("машина назвала проект, где её владелец не участник: в картину он не ложится, корневой у проекта нет; свой проект — ложится", async () => {
    const f = await fleet(), his = await host(f.fleet, "oleg-mac", f.omac), at = async () => (await api.sessions(f.fleet)).filter((s) => s.callsign.endsWith("@oleg-mac")).map((s) => [s.callsign, s.spec.project]);
    const said = async (id: string, frame: object) => (his.send({ ...frame, id } as never), expect(await his.next((x) => x.type === "reply" && x.id === id)).toMatchObject({ ok: true }));
    his.send({ type: "machine.hello", build: 1, sessions: [one("a@oleg-mac", 1), one("b@oleg-mac", 2, {}, "infra")] });
    await said("r1", { type: "session.state", callsign: "c@oleg-mac", row: one("c@oleg-mac", 3) });
    expect(await at()).toEqual([["a@oleg-mac", undefined], ["b@oleg-mac", "infra"], ["c@oleg-mac", undefined]]);
    expect([await f.root(), await f.root("infra")]).toEqual([undefined, S(2)]);
  });

  it("папка в счёт не идёт и корневой не становится; её запустили — стала", async () => {
    const f = await fleet();
    await f.put(one("folder@laptop", 1, { state: "stopped", fresh: true }));
    expect(await f.root()).toBeUndefined();
    await f.put(one("folder@laptop", 1, { state: "idle" }));
    expect(await f.root()).toBe(S(1));
    // рядом с папкой сессия всё равно одна
    await f.put(one("shelf@laptop", 5, { state: "stopped", fresh: true }, "infra"));
    await f.put(one("job@laptop", 6, {}, "infra"));
    expect(await f.root("infra")).toBe(S(6));
  });

  // чьё: договор, согласовано с автором дизайна 23 дек.
  it.each(["stopped", "failed"] as const)("единственная %s ждёт запуска; запустили — корневая", async (state) => {
    const f = await fleet();
    await f.put(one("lead@laptop", 1, { state }));
    expect(await f.root()).toBeUndefined();
    await f.put(one("lead@laptop", 1, { state: "starting" }));
    expect(await f.root()).toBe(S(1));
  });

  it("сессий несколько — сама не назначается; осталась последней или пришла в пустой проект — назначается", async () => {
    const f = await fleet();
    await f.hello("laptop", one("a@laptop", 1), one("b@laptop", 2));
    expect(await f.root()).toBeUndefined();
    await f.gone("a@laptop");
    expect(await f.root()).toBe(S(2));
    await f.put(one("c@laptop", 3));
    await f.put(one("c@laptop", 3, {}, "infra"));
    expect([await f.root(), await f.root("infra")]).toEqual([S(2), S(3)]);
  });
});

describe("корневую назначают", () => {
  it("project.set {root}: админ — позывным, хранится номер; назначили другую — прежняя обычная; имя и участники целы", async () => {
    const f = await fleet();
    await f.hello("laptop", one("a@laptop", 1), one("b@laptop", 2));
    expect((await f.set("b@laptop")).ok).toBe(true);
    expect(await f.root()).toBe(S(2));
    expect((await f.set("a@laptop", { name: "Сайт" })).ok).toBe(true);
    expect((await api.projects(f.fleet)).find((p) => p.id === "site")).toMatchObject({ name: "Сайт", root: S(1), members: expect.arrayContaining([YURI]) });
    expect(await f.set("b@laptop", {}, f.anya)).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("отказы словами, и ничего не записано: не этого проекта, не запущена, папка, без номера", async () => {
    const f = await fleet();
    const { serial: _serial, ...old } = one("old@laptop", 9);
    await f.hello("laptop", one("a@laptop", 1), one("alien@laptop", 2, {}, "infra"), one("off@laptop", 3, { state: "stopped" }), one("bad@laptop", 4, { state: "failed" }), one("dir@laptop", 5, { state: "stopped", fresh: true }), old);
    for (const [callsign, error, why] of [["alien@laptop", "not_found", "проекте site нет"], ["nobody@laptop", "not_found", "проекте site нет"], ["old@laptop", "not_found", "старая сборка"], ["off@laptop", "stopped", "остановлена"], ["bad@laptop", "stopped", "упала"], ["dir@laptop", "stopped", "папка"]])
      expect(await f.set(callsign!, { name: "Другое" })).toMatchObject({ ok: false, error, why: expect.stringContaining(why!) });
    const site = (await api.projects(f.fleet)).find((p) => p.id === "site")!;
    expect([site.name, site.root]).toEqual(["site", undefined]);
  });
});

describe("корневая есть, пока её строка стоит в проекте", () => {
  it("упала, остановлена, машина без связи — остаётся; переехала — та же, по номеру, и пока строк две", async () => {
    const f = await fleet();
    await f.hello("laptop", one("a@laptop", 1), one("b@laptop", 2));
    await f.set("a@laptop");
    for (const state of ["failed", "stopped"] as const) {
      await f.put(one("a@laptop", 1, { state }));
      expect(await f.root()).toBe(S(1));
    }
    // перенос: прежняя остановлена, новая живая — помечена новая
    await f.put(one("a@server", 1));
    expect([await f.root(), await f.marked()]).toEqual([S(1), ["a@server"]]);
    await f.gone("a@laptop");
    expect([await f.root(), await f.marked()]).toEqual([S(1), ["a@server"]]);
  });

  // чьё: замечание code-triage 23 дек. — снимок стирает строки машины и кладёт заново
  it("машина переподключилась и назвала сессии заново — корневая та же, в каком бы порядке строки ни пришли", async () => {
    const f = await fleet(), a = one("a@laptop", 1), b = one("b@laptop", 2);
    await f.hello("laptop", a, b);
    await f.set("b@laptop");
    for (const order of [[a, b], [b, a]]) {
      await f.hello("laptop", ...order);
      expect([await f.root(), await f.marked()]).toEqual([S(2), ["b@laptop"]]);
    }
    // без назначения переподключение никого корневой не делает
    await f.hello("laptop", one("c@laptop", 3, {}, "infra"), one("d@laptop", 4, {}, "infra"), a, b);
    expect(await f.root("infra")).toBeUndefined();
  });

  it("единственную переносят, а корневой не было: две строки с одним номером — одна сессия", async () => {
    const f = await fleet();
    await f.put(one("a@laptop", 1, { state: "stopped" }));
    await f.put(one("a@server", 1));
    expect(await f.root()).toBe(S(1));
  });

  it("машину убрали — корневой нет; осталась одна — она и стала, несколько — назначает человек", async () => {
    const f = await fleet();
    const drop = async (addr: string) => {
      const { passes } = (await ask(f.fleet, f.yuri, { type: "passes", kind: "machine" })).result as { passes: Array<{ kid: string; addr: string }> };
      expect((await ask(f.fleet, f.yuri, { type: "revoke", kid: passes.find((p) => p.addr === addr)!.kid })).ok).toBe(true);
    };
    await f.hello("laptop", one("a@laptop", 1), one("x@laptop", 7, {}, "infra"));
    await f.hello("server", one("b@server", 2), one("y@server", 8, {}, "infra"), one("z@server", 9, {}, "infra"));
    await f.set("a@laptop");
    expect((await ask(f.fleet, f.yuri, { type: "project.set", project: "infra", root: "x@laptop" })).ok).toBe(true);
    await drop("@laptop");
    expect([await f.root(), await f.root("infra")]).toEqual([S(2), undefined]);
  });

  it("проект убрали и завели снова — корневую он не наследует", async () => {
    const f = await fleet();
    await f.hello("laptop", one("a@laptop", 1), one("b@laptop", 2));
    await f.set("a@laptop");
    expect((await ask(f.fleet, f.yuri, { type: "project.remove", project: "site" })).ok).toBe(true);
    expect((await ask(f.fleet, f.yuri, { type: "project.set", project: "site", name: "Сайт" })).ok).toBe(true);
    expect(await f.root()).toBeUndefined();
  });
});
