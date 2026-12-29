// Эталоны корневой сессии проекта на машине: её не останавливают, не убирают и не уводят в другой проект, а упавшую Host поднимает снова.
import { afterEach, describe, expect, it, vi } from "vitest";
import { HIDDEN } from "../src/core/broken.ts";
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
  it.each([
    ["остановить", { type: "session.stop" }], ["убрать", { type: "session.remove" }],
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

// чьё: совет о сборке prod77 (24 дек. 2026, pmx6r0757-w1267) — отложенное удаление не глядело, что изменилось за время хода
describe("убрать просили раньше, чем назначили корневой", () => {
  /** Идёт ход, и сессию попросили убрать после него; кто просил — by. */
  async function leaving(by: string) {
    const { st, s } = await up();
    st.services.handlers["points.put"] = () => ({ upload: {}, done: true });
    projects(st);
    const proc = st.proc(CS), told = async (text: string) => {
      expect(await st.request("message", { to: CS, text }, PULT)).toMatchObject({ ok: true });
      await until(() => JSON.stringify(proc.inputs).includes(text), `«${text}» у процесса`);
      proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
      await until(() => s.state === "busy", "ход идёт");
    };
    await told("дело");
    expect(await st.request("session.remove", { to: CS, after_turn: true }, by)).toMatchObject({ ok: true, result: { after_turn: true } });
    return { st, s, told };
  }
  const refused = (st: Stand) => st.journal().filter((l) => l.msg === "remove_after");

  it("за ход её назначили корневой — остаётся: причина в журнале, просившей сессии — весть, следующее сообщение берёт, просьбы больше нет", async () => {
    const { st, s, told } = await leaving("near@server");
    projects(st, s.rec.serial);
    const news = () => st.services.of("notice").filter((f) => f.to === "near@server");
    await st.turn(CS, []);
    await until(() => refused(st).length === 1, "отказ в журнале");
    expect(refused(st)[0]).toMatchObject({ callsign: CS, word: "root", why: expect.stringContaining("корневая сессия проекта «Сайт»") });
    await until(() => news().length === 1, "весть просившей");
    expect(news()[0]).toMatchObject({ kind: "news", text: expect.stringContaining("убрать после хода не вышло") });
    expect([st.kernel.sessions.has(CS), s.state, s.rec.after]).toEqual([true, "idle", undefined]);
    await told("ещё дело");
    await st.turn(CS, []);
    expect([st.kernel.sessions.has(CS), s.state, refused(st).length]).toEqual([true, "idle", 1]);
  });

  it("корневая другая — уходит с концом хода", async () => {
    const { st } = await leaving(PULT);
    projects(st, "s-00000000-0000-4000-8000-000000000009");
    st.proc(CS).send({ type: "result", subtype: "success", result: "", session_id: "s" });
    st.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => !st.kernel.sessions.has(CS), "сессия убрана");
    expect(refused(st)).toEqual([]);
  });

  it("пока флот отвечает, корневая ли она, ей написали: уходит сама — сперва прочитает", async () => {
    const { st, s } = await leaving(CS);
    let answer = () => {};
    const was = st.services.handlers["people.list"]!, wait = new Promise<void>((r) => (answer = r));
    st.services.handlers["people.list"] = async (f) => (await wait, was(f));
    const n = asked(st);
    await st.turn(CS, []);
    await until(() => asked(st) > n, "флот спрошен");
    expect(await st.request("message", { to: CS, text: "постой" }, PULT)).toMatchObject({ ok: true });
    answer();
    await until(() => JSON.stringify(st.proc(CS).inputs).includes("постой"), "сообщение у процесса");
    expect([st.kernel.sessions.has(CS), s.rec.after?.remove?.by]).toEqual([true, CS]);
  });

  // чьё: разбор ядра 29 дек. (pmx6r0757-w1602) — уход и правка держали ввод под одним именем, и конец любой правки отпускал чужое
  it("пока флот отвечает, корневая ли она, правят заголовок — письма придержаны; осталась — берёт их", async () => {
    const { st, s } = await leaving(PULT);
    projects(st, s.rec.serial);
    let answer = () => {};
    const was = st.services.handlers["people.list"]!, wait = new Promise<void>((r) => (answer = r));
    st.services.handlers["people.list"] = async (f) => (await wait, was(f));
    const n = asked(st);
    await st.turn(CS, []);
    await until(() => asked(st) > n, "флот спрошен");
    const { uuid } = (await st.request("message", { to: CS, text: "ещё дело" }, PULT)).result as { uuid: string };
    expect(await st.request("session.update", { to: CS, patch: { title: "Главная" } }, PULT)).toMatchObject({ ok: true });
    expect(s["inputs"].ours(uuid)).toBe(true);
    answer();
    await until(() => JSON.stringify(st.proc(CS).inputs).includes("ещё дело"), "сообщение у процесса");
    expect([st.kernel.sessions.has(CS), refused(st).length]).toEqual([true, 1]);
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

  it("флот не ответил — спросит через час и поднимет; процесс жив, а записи о нём нет — второй рядом не встал, через час снова", async () => {
    const { st, s } = await up(), root = s.rec.serial;
    await fall(st);
    const n = st.holders.spawns.length;
    st.services.handlers["people.list"] = () => { throw { word: "offline", message: "платформа не ответила" }; };
    st.clock.advance(MIN);
    await until(() => tries(st).length === 1, "причина в журнале");
    projects(st, root);
    const held = vi.spyOn(st.holders, "spawn").mockRejectedValue(Object.assign(new Error("держатель вышел с кодом 1: hold: locked"), { word: "locked" }));
    st.clock.advance(HOUR);
    await until(() => held.mock.calls.length === 1 && s.state === "failed", "держатель отказал");
    expect([s.rec.error, st.holders.spawns.length]).toEqual([HIDDEN, n]);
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

  // чьё: договор «рядом с живым процессом второй не поднимается»; находка совета о сборке прода 129 (pmx6r0757-w1626)
  it("прежний процесс не снялся, и сессия упала — подъём через минуту сперва снимает его", async () => {
    const { st, s } = await up(), proc = st.proc(CS);
    await proc.settle();
    proc.noKill = true;
    proc.wire.acked = proc.wire.last = proc.wire.last + 5;
    proc.sock!.destroy();
    await until(() => st.journal().some((l) => l.msg === "orphan_kill"), "прежний снимается");
    await st.clock.due(30_000);
    await until(() => s.state === "failed", "сессия стоит");
    proc.noKill = false;
    const beside: boolean[] = [], spawn = st.holders.spawn.bind(st.holders);
    st.holders.spawn = (x) => (beside.push(proc.alive), spawn(x));
    st.clock.advance(MIN);
    await until(() => beside.length > 0 && s.state === "idle", "корневая поднята");
    expect(beside).toEqual([false]);
  });

  // чьё: находка совета о сборке прода 130 (pmx6r0757-w1636) — письма, придержанные на время остановки, отпускал только запуск рукой
  it("остановка сорвалась, и сессию назначили корневой — поднялась сама и читает письма", async () => {
    const { st, s } = await up(), proc = st.proc(CS), root = s.rec.serial;
    await proc.settle();
    projects(st);
    proc.noKill = true;
    const stopped = st.request("session.stop", { to: CS }, PULT);
    for (let i = 0; i < 8 && s.state !== "failed"; i++) await st.clock.due(30_000);
    expect(await stopped).toMatchObject({ ok: false });
    expect(s.state).toBe("failed");
    proc.noKill = false;
    projects(st, root);
    st.clock.advance(MIN);
    await until(() => s.state === "idle", "корневая поднята");
    expect(await st.request("message", { to: CS, text: "ты читаешь?" }, PULT)).toMatchObject({ ok: true });
    await until(() => JSON.stringify(st.proc(CS).inputs).includes("ты читаешь?"), "письмо у процесса");
  });
});
