// Эталоны дизайна «Связь сессий и знание о флоте»: ход дочери, проект сессии, разрешения сессии, открытой сессией.
import { fail, ok, type Frame, type Reply, Refusal } from "@sb/protocol";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { serialOf, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const BOSS = "boss@laptop", KID = "kid@laptop";
const got = (s: Stand, cs: string) => s.proc(cs).inputs.map((i) => String(i.message.content));
const BG = { type: "system", subtype: "task_started", task_id: "b1", description: "проверка", is_backgrounded: true };
const BG_DONE = { type: "system", subtype: "task_notification", task_id: "b1", status: "completed" };

/** Родитель boss и его дочь kid с задачей во вводе. */
async function family(): Promise<Stand> {
  const s = await stand({ modules: [chat()] });
  await s.open("boss");
  await s.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: s.dir }, prompt: "проверь трафик" }, BOSS);
  await until(() => s.proc(KID).inputs.length === 1, "задача у дочери");
  return s;
}

describe("родитель и дочь: ход дочери — её дело", () => {
  // чьё: слово владельца 22 дек. — «надо удалить фичу — отправку результата сообщения ребёнка сессии паренту»
  it("дочь ответила на задачу, упала, её откатили, она ждёт человека — родителю от неё ничего не пришло; ответ виден в её строке", async () => {
    st = await family();
    await st.turn(KID, [BG], "запустила проверку в фоне, жду");
    await st.turn(KID, [BG_DONE], "трафик чист");
    expect(st.link.rows(KID).at(-1)!.row).toMatchObject({ result: "трафик чист" });
    expect((await st.request("session.rewind", { to: KID }, PULT)).ok).toBe(true);
    expect((await st.request("session.update", { to: KID, patch: { mode: "ask" } }, PULT)).ok).toBe(true);
    void st.proc(KID).ask("Bash", { command: "git push" }, "toolu_p0");
    const kid = st.kernel.sessions.get(KID)!;
    await until(() => !!(st!.link.rows(KID).at(-1)!.row as { ask?: unknown }).ask, "вопрос о разрешении");
    st.holders.failInitNext = 1;
    st.proc(KID).exit(1, "упал");
    await until(() => st!.holders.procs.get(KID)?.failInit, "неготовый процесс");
    st.holders.procs.get(KID)!.exit(1, "не поднялся");
    await until(() => kid.state === "failed", "сбой дочери");
    await st.settle(BOSS);
    expect(got(st, BOSS)).toEqual([]);
  });
});

describe("проект сессии", () => {
  const PROJECTS = { people: [], projects: [{ id: "pmwhtprlq", name: "p1-phoenix", members: [] }, { id: "q7k2", name: "site", members: [] }] };

  // чьё: слово пользователя 15 нояб. — «ллм просто фантазировали проект»
  it("session.open с проектом, которого у флота нет, — отказ no_project со списком «номер — имя»; сессия не открыта; с номером — открыта", async () => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["people.list"] = () => PROJECTS;
    const bad = await st.request("session.open", { to: "@laptop", spec: { name: "a", cwd: st.dir, project: "phoenix" } }, PULT);
    expect(bad).toMatchObject({ ok: false, error: "no_project" });
    expect(bad.why).toContain("pmwhtprlq — p1-phoenix");
    expect(st.kernel.sessions.has("a@laptop")).toBe(false);
    // имя проекта — не номер: у одного понятия одно имя
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "a", cwd: st.dir, project: "p1-phoenix" } }, PULT)).toMatchObject({ ok: false, error: "no_project" });
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "a", cwd: st.dir, project: "pmwhtprlq" } }, PULT)).ok).toBe(true);
    expect((await st.request("session.update", { to: "a@laptop", patch: { project: "нет" } }, PULT))).toMatchObject({ ok: false, error: "no_project" });
  });

  // чьё: код — так же отказывает сверка модели с каталогом; устав — запрос не прошёл: отказ словом
  it("флот на список проектов не ответил — отказ словом; сессия не открыта", async () => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["people.list"] = () => { throw Object.assign(new Error("нет связи"), { word: "offline", why: "службы не ответили" }); };
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "a", cwd: st.dir, project: "pmwhtprlq" } }, PULT)).toMatchObject({ ok: false, error: "offline" });
    expect(st.kernel.sessions.has("a@laptop")).toBe(false);
  });

  // чьё: слово пользователя 16 нояб. — «да» на проект родителя; повод — выдуманные проекты
  it("сессия открывает дочь и проект не называет — дочь в проекте родителя; человек без проекта открывает без проекта", async () => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["people.list"] = () => PROJECTS;
    await st.open("boss", { project: "pmwhtprlq" });
    await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir } }, BOSS);
    expect(st.kernel.sessions.get(KID)!.rec.spec.project).toBe("pmwhtprlq");
    await st.request("session.open", { to: "@laptop", spec: { name: "solo", cwd: st.dir } }, PULT);
    expect(st.kernel.sessions.get("solo@laptop")!.rec.spec.project).toBeUndefined();
    // открывшая на другой машине — проект и номер верхней из её полной строки в картине флота
    const LEAD = { callsign: "lead@server", serial: serialOf("lead@server"), state: "idle", spec: { name: "lead", cwd: "~", project: "q7k2" }, by: PULT, since: 1 };
    st.services.handlers["fleet.list"] = (f) => ({ machines: [], people: [], sessions: (f as { q?: string }).q === LEAD.callsign ? [LEAD] : [] });
    await st.request("session.open", { to: "@laptop", spec: { name: "far", cwd: st.dir } }, "lead@server");
    expect(st.kernel.sessions.get("far@laptop")!.rec.spec).toMatchObject({ project: "q7k2", under: LEAD.serial });
  });

  // чьё: слово пользователя 8 дек. — «опен сессии можно делать без парента»
  it("сессия открывает сессию с under: null — она в корне, проект открывшей, задача пришла сообщением; under: \"\" — отказ", async () => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["people.list"] = () => PROJECTS;
    await st.open("boss", { project: "pmwhtprlq" });
    const empty = await st.request("session.open", { to: "@laptop", spec: { name: "solo", cwd: st.dir }, place: { under: "" } }, BOSS);
    expect(empty).toMatchObject({ ok: false, error: "bad_input" });
    expect((await st.request("session.open", { to: "@laptop", spec: { name: "solo", cwd: st.dir }, place: { under: null }, prompt: "веди дизайн" }, BOSS)).ok).toBe(true);
    const spec = st.kernel.sessions.get("solo@laptop")!.rec.spec;
    expect("under" in spec).toBe(false);
    expect(spec.project).toBe("pmwhtprlq");
    await until(() => st!.proc("solo@laptop").inputs.length === 1, "задача у сессии");
    expect(got(st, "solo@laptop")[0]).toMatch(/^<fleet from="boss@laptop" kind="message">/);
  });
});

describe("дочь открывают сразу с поручением", () => {
  const PROJECTS = { people: [], projects: [{ id: "site", name: "Сайт", members: [] }, { id: "docs", name: "Документы", members: [] }] };
  const opened = async (post: () => unknown = () => ({ id: "site-w7", state: "taken", board: "code" })) => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["people.list"] = () => PROJECTS;
    st.services.handlers["board.do"] = post;
    await st.open("boss", { project: "site" });
  };
  const open = (spec: Record<string, unknown>, from = BOSS, prompt = "Проверь трафик\nи логи", place?: { under: null }) => st!.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st!.dir, ...spec }, prompt, ...(place ? { place } : {}) }, from);

  // чьё: договор поручения, раздел «Дочь»
  it("дочь в проекте открывшей: задача — тикет сразу у неё, номер в ответе; сообщением она не приходит", async () => {
    await opened();
    expect(await open({})).toMatchObject({ ok: true, result: { callsign: KID, ticket: "site-w7" } });
    expect(st!.services.of("board.do")).toMatchObject([{ do: "post", project: "site", to: KID, asker: BOSS, title: "Проверь трафик", ready: "ответ на задачу", machine: "Проверь трафик\nи логи" }]);
    await st!.settle(KID);
    expect(got(st!, KID)).toEqual([]);
  });

  // чьё: тикет pmx6r0757-w1428 — из 66 просьб владельца за четыре дня его словами в тикет легла 21, у поручения дочери места для них не было
  it("слово человека, названное при открытии, — в поручении; истории оно не нашлось — сессия есть, причина в ответе", async () => {
    const word = { text: "проверь трафик" };
    await opened();
    const ask = (name: string) => st!.request("session.open", { to: "@laptop", spec: { name, cwd: st!.dir }, prompt: "Проверь", word }, BOSS);
    expect(await ask("kid")).toMatchObject({ ok: true, result: { ticket: "site-w7" } });
    expect(st!.services.of("board.do")).toMatchObject([{ do: "post", to: KID, asker: BOSS, word }]);
    st!.services.handlers["board.do"] = () => { throw new Refusal("no_word", "среди последних слов человека нет «проверь трафик»"); };
    expect(await ask("kid2")).toMatchObject({ ok: true, result: { callsign: "kid2@laptop", failed: expect.stringContaining("среди последних слов человека нет") } });
  });

  it("у документа дочери есть имя — оно и заголовок поручения", async () => {
    await opened();
    expect((await open({ title: "Трафик за сутки" })).ok).toBe(true);
    expect(st!.services.of("board.do")).toMatchObject([{ title: "Трафик за сутки" }]);
  });

  it.each([
    ["в корень проекта", { place: { under: null } }, BOSS],
    ["в чужой проект", { project: "docs" }, BOSS],
    ["вне проектов", { project: null }, BOSS],
    ["открыл человек", { project: "site" }, PULT],
  ] as const)("%s — задача приходит сообщением, поручения и номера в ответе нет", async (_what, spec, from) => {
    await opened();
    const { project, place } = spec as { project?: string | null; place?: { under: null } };
    if (project === null) await st!.request("session.update", { to: BOSS, patch: { project: null } }, PULT);
    const r = await open(project ? { project } : {}, from, undefined, place);
    expect(r).toMatchObject({ ok: true, result: { callsign: KID } });
    expect(r.result).not.toHaveProperty("ticket");
    await until(() => got(st!, KID).length === 1, "задача у сессии");
    expect(got(st!, KID)[0]).toBe(from === PULT ? "Проверь трафик\nи логи" : `<fleet from="${BOSS}" kind="message">\nПроверь трафик\nи логи\n</fleet>`);
    expect(st!.services.of("board.do")).toEqual([]);
  });

  // чьё: факт — дев-флот, 23 дек. 2026, 00:18 UTC: четыре раза «такой сессии нет», службы спросили картину раньше, чем строка дочери легла
  it("строка дочери ещё не легла в картину: поручение ждёт её, а не время; легла — тикет у дочери", async () => {
    await opened();
    let lay = (_: Reply) => {};
    const asked = new Promise<Frame>((seen) => (st!.link.answers["session.state"] = (f) => (seen(f), new Promise<Reply>((r) => (lay = r)))));
    const answer = open({}), line = await asked;
    expect([line.callsign, (line.row as { spec: { project?: string } }).spec.project]).toEqual([KID, "site"]);
    await st!.settle(KID);
    expect(st!.services.of("board.do")).toEqual([]);
    lay(ok(line.id!));
    expect(await answer).toMatchObject({ ok: true, result: { callsign: KID, ticket: "site-w7" } });
    expect(st!.services.of("board.do")).toHaveLength(1);
  });

  // устав: «у всех операций должен быть лимит», «ошибки — словами»; повторов нет
  it.each([
    ["платформа молчит — отказ по пределу", undefined, /задача не доставлена: .*строка сессии kid@laptop во флот не легла: .*нет ответа за 10 с/],
    ["объект флота не ответил — его слова", "объект флота перезапущен", /задача не доставлена: .*объект флота перезапущен/],
  ])("%s: дочь открыта, ответ называет причину, поручение не заводится", async (_what, why, words) => {
    await opened();
    let asked = 0;
    st!.link.answers["session.state"] = (f) => (asked++, why ? fail(f.id!, "module_failed", why) : undefined);
    const answer = open({});
    await until(() => asked === 1, "строка ушла");
    if (!why) await st!.clock.due(10_000);
    expect(await answer).toMatchObject({ ok: true, result: { callsign: KID, failed: expect.stringMatching(words) } });
    expect([asked, st!.services.of("board.do")]).toEqual([1, []]);
  });

  it("службы поручение не приняли — дочь открыта, ответ называет причину", async () => {
    await opened(() => { throw { word: "not_given", why: "kid@laptop поручение не получила: сессия остановлена" }; });
    const r = await open({});
    expect(r).toMatchObject({ ok: true, result: { callsign: KID, failed: expect.stringMatching(/задача не доставлена: .*не получила/) } });
    expect(r.result).not.toHaveProperty("ticket");
  });
});

describe("разрешение сессии, открытой сессией", () => {
  // чьё: устав — вопросы человеку наружу; факт описи — такой вопрос не уходил никому
  it("дочь в режиме «спрашивать» просит разрешение — вопрос у владельца машины", async () => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["fleet.list"] = () => ({ machines: [{ name: "laptop", owner: "~yuri@example.com", online: true, since: 1 }], sessions: [], people: [] });
    await st.open("boss");
    await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir, mode: "ask" }, prompt: "выложи" }, BOSS);
    await until(() => st!.kernel.sessions.get(KID)?.state === "idle", "дочь готова");
    void st.proc(KID).ask("Bash", { command: "git push origin main" }, "toolu_p1");
    const sent = await until(() => st!.services.of("reach.send")[0], "зов человека");
    expect(sent).toMatchObject({ to: "~yuri@example.com", kind: "ask", ask: "toolu_p1", callsign: KID });
    expect(st.link.rows(KID).at(-1)!.row).toMatchObject({ ask: { id: "toolu_p1", to: "~yuri@example.com" } });
    // сессия такое решить не может — только человек
    expect(await st.request("answer", { to: KID, ask: "toolu_p1", answer: "allow" }, BOSS)).toMatchObject({ ok: false, error: "not_client" });
  });
});
