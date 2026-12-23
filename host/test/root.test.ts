// Эталоны корневой сессии проекта на машине: её не останавливают, не убирают и не уводят в другой проект, а упавшую Host поднимает снова.
import { afterEach, describe, expect, it, vi } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as points } from "../src/modules/points/points.ts";
import { crashed, stand, until, type Stand } from "../stand/index.ts";

const stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const PULT = "pult~yuri@example.com", CS = "lead@laptop", MIN = 60_000, HOUR = 60 * MIN;
const MODULES = () => [chat(), points()];
/** Проект site с корневой root — его запись у флота; ask — сколько раз Host его спросил. */
const projects = (st: Stand, root?: string) => void (st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], ...(root ? { root } : {}) }, { id: "docs", name: "Документы", members: [] }] }));
const asked = (st: Stand) => st.services.of("people.list").length;
async function up(): Promise<{ st: Stand; s: Awaited<ReturnType<Stand["open"]>>["s"] }> {
  const st = await stand({ modules: MODULES() });
  stands.push(st);
  projects(st);
  const { s } = await st.open("lead", { project: "site" });
  projects(st, s.rec.serial);
  return { st, s };
}

// чьё: слово владельца 23 дек. («всегда быть 1 постоянная живая рутовая сессия») и договор page/d-project-root, часть Б
describe("корневую не снять", () => {
  const SNAP = { type: "points.save", stop: true };
  it.each([
    ["остановить", { type: "session.stop" }], ["остановить точкой архива", SNAP], ["убрать", { type: "session.remove" }],
    ["убрать после хода", { type: "session.remove", after_turn: true }], ["увести в другой проект", { type: "session.update", patch: { project: "docs" } }], ["увести из проекта", { type: "session.update", patch: { project: null } }],
  ])("%s — отказ root словами, процесс и запись те же; корневой назначили другую — можно", async (_what, { type, ...ask }) => {
    const { st, s } = await up(), n = st.holders.spawns.length;
    const go = () => st.request(type, { to: CS, ...ask }, PULT);
    expect(await go()).toMatchObject({ ok: false, error: "root", why: expect.stringContaining("корневая сессия проекта «Сайт»") });
    expect([s.state, s.rec.spec.project, st.kernel.sessions.has(CS), s.rec.after, st.holders.spawns.length]).toEqual(["idle", "site", true, undefined, n]);
    projects(st, "s-00000000-0000-4000-8000-000000000009");
    st.services.handlers["points.put"] = () => ({ upload: {}, done: true });
    expect(await go()).toMatchObject({ ok: true });
  });

  it("имя, модель и остановка чужой — как всегда; флот не ответил — отказ, сессия стоит", async () => {
    const { st, s } = await up();
    await st.open("near", { project: "site" });
    expect(await st.request("session.update", { to: CS, patch: { title: "Главная" } }, PULT)).toMatchObject({ ok: true });
    expect(await st.request("session.stop", { to: "near@laptop" }, PULT)).toMatchObject({ ok: true });
    st.services.handlers["people.list"] = () => { throw { word: "offline", message: "платформа не ответила" }; };
    expect(await st.request("session.stop", { to: CS }, PULT)).toMatchObject({ ok: false, error: "offline" });
    expect(s.state).toBe("idle");
  });

  it("перенос на другую машину не держит: её отпускают и прежнюю строку убирают", async () => {
    const { st } = await up();
    st.services.handlers["points.put"] = () => ({ upload: {}, done: true });
    expect(await st.request("points.save", { to: CS, move: true }, "lead@server")).toMatchObject({ ok: true });
    expect(await st.request("session.remove", { to: CS }, "lead@server")).toMatchObject({ ok: true });
    expect(st.kernel.sessions.has(CS)).toBe(false);
  });
});

describe("корневая упала — поднимается снова", () => {
  /** Процесс умер, и новый не дошёл до готовности: второй сбой подряд. */
  async function fall(st: Stand): Promise<void> {
    const s = st.kernel.sessions.get(CS)!;
    st.holders.failInitNext = 1;
    st.holders.procs.get(CS)!.exit(1, "упал");
    await again(st);
    expect(s.state).toBe("failed");
  }
  /** Ни один поднимаемый процесс не доходит до готовности, пока сессия не упала. */
  async function again(st: Stand): Promise<void> {
    const s = st.kernel.sessions.get(CS)!, dud = () => { const p = st.holders.procs.get(CS); return p?.failInit && p.alive ? p : undefined; };
    while (s.state !== "failed") {
      await until(() => s.state === "failed" || !!dud(), "неготовый процесс или сбой");
      dud()?.exit(1, "не поднялся");
    }
  }
  const tries = (st: Stand) => (st.journal() as any[]).filter((l) => l.msg === "root_raise");
  const launches = (st: Stand) => (st.journal() as any[]).filter((l) => l.msg === "launch" && l.callsign === CS);

  it("через минуту — новый запуск без хода: died, by: root; снова упала — через час от прошлого раза, попытка вторая", async () => {
    const { st, s } = await up();
    await fall(st);
    const n = st.holders.spawns.length;
    st.clock.advance(MIN - 1000);
    expect([s.state, st.holders.spawns.length]).toEqual(["failed", n]);
    // поднимаемый процесс не встал, и его один resume тоже
    st.holders.failInitNext = 2;
    st.clock.advance(1000);
    await until(() => st.holders.spawns.length === n + 1, "запуск через минуту");
    expect(launches(st).at(-1)).toMatchObject({ start: "resume", why: "died", by: "root" });
    expect(tries(st)).toMatchObject([{ level: "warn", n: 1, why: expect.stringContaining("попытка 1") }]);
    await again(st);
    const m = st.holders.spawns.length;
    st.clock.advance(HOUR - 2 * MIN);
    await st.request("machine.info", { to: "@laptop" }, PULT);
    expect(st.holders.spawns.length).toBe(m);
    st.clock.advance(2 * MIN);
    await until(() => s.state === "idle", "поднята");
    expect(tries(st).map((l) => l.n)).toEqual([1, 2]);
    // подъём хода не начинает
    expect(st.proc(CS).inputs).toEqual([]);
  });

  it("обычная сессия проекта со сбоем стоит: флот спрошен один раз, запусков нет", async () => {
    const { st, s } = await up();
    projects(st, "s-00000000-0000-4000-8000-000000000009");
    await fall(st);
    const n = st.holders.spawns.length, was = asked(st);
    st.clock.advance(MIN);
    await until(() => asked(st) === was + 1, "флот спрошен");
    st.clock.advance(3 * HOUR);
    await st.request("machine.info", { to: "@laptop" }, PULT);
    expect([s.state, st.holders.spawns.length, asked(st)]).toEqual(["failed", n, was + 1]);
  });

  it("флот не ответил — спросит через час и поднимет; процесс жив у чужого держателя — не запускает", async () => {
    const { st, s } = await up(), root = s.rec.serial;
    await fall(st);
    const n = st.holders.spawns.length;
    st.services.handlers["people.list"] = () => { throw { word: "offline", message: "платформа не ответила" }; };
    st.clock.advance(MIN);
    await until(() => tries(st).length === 1, "причина в журнале");
    projects(st, root);
    const real = st.kernel.holders.records.bind(st.kernel.holders);
    const held = vi.spyOn(st.kernel.holders, "records").mockImplementation(() => [...real(), { id: root, off: { word: "foreign", why: "запись держателя протокола 9" } }]);
    st.clock.advance(HOUR);
    await until(() => tries(st).length === 2, "чужой держатель назван");
    expect([s.state, st.holders.spawns.length]).toEqual(["failed", n]);
    held.mockRestore();
    st.clock.advance(HOUR);
    await until(() => s.state === "idle", "поднята");
    expect(st.holders.spawns.length).toBe(n + 1);
  });

  it("упала до старта Host — новый Host поднимает её через минуту; человек запустил сам раньше — второго запуска нет", async () => {
    const { st, s } = await up(), root = s.rec.serial;
    await fall(st);
    const next = await crashed(st, { modules: MODULES() });
    stands.push(next);
    projects(next, root);
    const now = next.kernel.sessions.get(CS)!;
    expect(now.state).toBe("failed");
    next.clock.advance(MIN);
    await until(() => now.state === "idle", "поднята");
    await fall(next);
    expect(await next.request("session.start", { to: CS }, PULT)).toMatchObject({ ok: true });
    const n = next.holders.spawns.length;
    next.clock.advance(2 * HOUR);
    await next.request("machine.info", { to: "@laptop" }, PULT);
    expect(next.holders.spawns.length).toBe(n);
  });
});
