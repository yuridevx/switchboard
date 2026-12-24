// Архив: одна последняя точка у памяти харнеса. Свойства: у записи все её блоки лежат в хранилище; лишних блоков не остаётся; каталог говорит, чья это
// сессия и идёт ли она; отказ — словом, и ничего не изменилось.
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ArchSession, sha256hex } from "@sb/protocol";
import { records } from "../records.ts";
import { type Stand, stand } from "../../test/stand.ts";

const A = "s-00000000-0000-4000-8000-00000000000a", B = "s-00000000-0000-4000-8000-00000000000b";
/** Час записи задаёт тест. */
const at = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(ms);
};
afterEach(() => void vi.useRealTimers());

/** Просьба записать точку: блоки памяти — строки blocks. */
async function ask(s: Stand, sid: string, point: string, blocks: string[], more: Record<string, unknown> = {}, as = "klaptop") {
  const files = [{ path: `projects/site/${sid}.jsonl`, blocks: await Promise.all(blocks.map(sha256hex)), size: blocks.join("").length }];
  return s.ask("points.put", { sid, callsign: "site@laptop", serial: A, point, files, ...more }, as);
}
const upload = (r: Awaited<ReturnType<typeof ask>>) => (r.result as { upload: Record<string, string> }).upload;
/** Ключ хранилища из подписанной ссылки. */
const keyOf = (url: string) => decodeURIComponent(new URL(url).pathname).split("/").slice(2).join("/");
/** Загрузить по ссылкам то, что просили. */
async function lay(s: Stand, links: Record<string, string>, blocks: string[]) {
  for (const b of blocks) if (links[await sha256hex(b)]) await s.env.FILES.put(keyOf(links[await sha256hex(b)]!), b);
}
/** Точка записана целиком; ответ — сколько блоков пришлось загрузить. */
async function save(s: Stand, sid: string, point: string, blocks: string[], more: Record<string, unknown> = {}, as = "klaptop") {
  const links = upload(await ask(s, sid, point, blocks, more, as));
  await lay(s, links, blocks);
  if (Object.keys(links).length) expect(await ask(s, sid, point, blocks, { ...more, commit: true }, as)).toMatchObject({ result: { done: true, upload: {} } });
  return Object.keys(links).length;
}
const list = async (s: Stand, f: Record<string, unknown> = {}, as = "kyura1") => (await s.ask("points.list", f, as)).result as { sessions: ArchSession[]; cut: boolean };
type Got = { session: ArchSession; files: { path: string; blocks: { hash: string; url: string }[] }[]; gone?: true };
const get = async (s: Stand, f: Record<string, unknown>, as = "kyura1") => (await s.ask("points.get", f, as)).result as Got;
/** Что скачает взявший память по её ссылкам: содержимое блоков; блока нет — null. */
const read = (s: Stand, got: Got) => Promise.all(got.files.flatMap((f) => f.blocks).map(async (b) => (await (await s.env.FILES.get(keyOf(b.url)))?.text()) ?? null));
const stored = async (s: Stand) => (await Promise.all((await s.env.FILES.list({ prefix: `memory/${s.fleet}/` })).objects.map(async (o) => (await s.env.FILES.get(o.key))!.text()))).sort();
const remove = (s: Stand, f: Record<string, unknown>, as?: string) => s.ask("points.delete", f, as);

describe("архив: запись точки", () => {
  it("два шага: ссылки на недостающие блоки, затем запись; недогруженная точка не записывается; тот же блок второй раз не грузится", async () => {
    const s = stand();
    const first = await ask(s, "one", "p1", ["а", "б"]);
    expect([(first.result as { done: boolean }).done, Object.keys(upload(first)).length]).toEqual([false, 2]);
    await lay(s, upload(first), ["а"]);
    expect(await ask(s, "one", "p1", ["а", "б"], { commit: true })).toMatchObject({ ok: false, error: "blocks_missing" });
    expect((await list(s)).sessions).toEqual([]);
    await lay(s, upload(first), ["б"]);
    expect(await ask(s, "one", "p1", ["а", "б"], { commit: true })).toMatchObject({ result: { done: true } });
    expect(await save(s, "one", "p2", ["а", "б"])).toBe(0);
    expect((await list(s)).sessions).toMatchObject([{ sid: "one", point: "p2", machine: "laptop", callsign: "site@laptop" }]);
  });

  it("новая точка заменяет прежнюю: загружается только новое; выпавший блок лежит ещё одну точку — его качает взявший прежнюю, — затем стёрт", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а", "х1"]);
    const prior = await get(s, { sid: "one" });
    expect(await save(s, "one", "p2", ["а", "х2"])).toBe(1);
    expect(await read(s, prior)).toEqual(["а", "х1"]);
    expect(await save(s, "one", "p3", ["а", "х3"])).toBe(1);
    expect([await stored(s), await read(s, await get(s, { sid: "one" }))]).toEqual([["а", "х2", "х3"], ["а", "х3"]]);
    // память вернулась к прежнему месту: выпавший, но ещё не стёртый блок грузить не нужно, и он не стирается
    expect(await save(s, "one", "p4", ["а", "х2"])).toBe(0);
    expect(await save(s, "one", "p5", ["а", "х2"])).toBe(0);
    expect([await stored(s), await read(s, await get(s, { sid: "one" }))]).toEqual([["а", "х2"], ["а", "х2"]]);
  });

  // чьё: случайный опыт w884, 23 дек. 2026 — часы машины ушли назад
  it("точка названа раньше записанной — отказ словом с её именем, прежняя цела", async () => {
    const s = stand();
    await save(s, "one", "p5", ["а"]);
    expect(await ask(s, "one", "p3", ["а"])).toMatchObject({ ok: false, error: "out_of_order", why: expect.stringContaining("p5") });
    expect((await get(s, { sid: "one" })).session.point).toBe("p5");
  });

  // чьё: проба code-3 и слово code-think 23 дек. — файлов памяти на диске уже нет, а строки сессии есть: точка без памяти легла бы поверх последней
  it("в точке остались одни строки сессии, а запись хранит память: отказ, запись и её блоки прежние; память вернулась — точка пишется", async () => {
    const s = stand(), rows = async (text: string) => ({ files: [{ path: "session.json", blocks: [await sha256hex(text)], size: 1 }, { path: "host/note.json", blocks: [await sha256hex(text)], size: 1 }] });
    await save(s, "one", "p1", ["а", "б"]);
    expect(await ask(s, "one", "p2", [], await rows("строки"))).toMatchObject({ ok: false, error: "memory_broken" });
    expect((await list(s)).sessions).toMatchObject([{ sid: "one", point: "p1" }]);
    expect(await stored(s)).toEqual(["а", "б"]);
    await save(s, "one", "p3", ["а", "в"]);
    expect(await read(s, await get(s, { sid: "one" }))).toEqual(["а", "в"]);
  });

  it("пока точка писалась, запись удалили: отказ, и повтор начинает с новой папки — ни одного блока мимо", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а"]);
    const links = upload(await ask(s, "one", "p2", ["а", "б"]));
    await lay(s, links, ["б"]);
    const real = s.env.FILES;
    s.env.FILES = new Proxy(real, { get: (t, p) => (p === "head" ? async (k: string) => (await remove({ ...s, env: { ...s.env, FILES: real } }, { sid: "one" }), t.head(k)) : (Reflect.get(t, p) as () => unknown).bind(t)) });
    const got = await ask(s, "one", "p2", ["а", "б"], { commit: true });
    s.env.FILES = real;
    expect(got).toMatchObject({ ok: false });
    expect((await list(s)).sessions).toEqual([]);
    expect(await save(s, "one", "p2", ["а", "б"])).toBe(2);
    expect([await read(s, await get(s, { sid: "one" })), await stored(s)]).toEqual([["а", "б"], ["а", "б"]]);
  });

  it("хранилище отказало стирать выпавшее: точка не записана, повтор проходит", async () => {
    const s = stand();
    await save(s, "one", "p1", ["х1"]);
    await save(s, "one", "p2", ["х2"]);
    const real = s.env.FILES;
    s.env.FILES = new Proxy(real, { get: (t, p) => (p === "delete" ? () => Promise.reject(new Error("хранилище ответило 503")) : (Reflect.get(t, p) as () => unknown).bind(t)) });
    expect((await ask(s, "one", "p3", ["х2"])).ok).toBe(false);
    expect((await get(s, { sid: "one" })).session.point).toBe("p2");
    s.env.FILES = real;
    await save(s, "one", "p3", ["х2"]);
    expect(await stored(s)).toEqual(["х2"]);
  });

  it("точку сохраняет только машина, с постоянным номером сессии и блоками по хэшу", async () => {
    const s = stand();
    expect(await ask(s, "one", "p1", ["а"], {}, "kyura1")).toMatchObject({ ok: false, error: "forbidden" });
    for (const bad of [{ serial: undefined }, { serial: "site@laptop" }, { files: [{ path: "a", blocks: ["не-хэш"], size: 1 }] }]) expect(await ask(s, "one", "p1", ["а"], bad)).toMatchObject({ ok: false, error: "bad_input" });
  });

  it("записи архива — строка на память: ни текста разговора, ни строки на блок", async () => {
    const s = stand();
    for (const p of ["p1", "p2", "p3"]) await save(s, "one", p, ["а", p]);
    const d = records(s.env, s.fleet, "archive", [], "laptop");
    const tables = (await d.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")).map((t) => t.name);
    expect([tables, (await d.first<{ n: number }>("SELECT count(*) AS n FROM memory"))!.n]).toEqual([["memory"], 1]);
  });
});

describe("архив: удаление", () => {
  it("уходит запись и вся её папка — и загруженное, но не записанное; те же блоки соседней записи и другой машины целы", async () => {
    const s = stand();
    await save(s, "one", "p1", ["общий", "свой"]);
    await save(s, "two", "p1", ["общий"]);
    await save(s, "his", "p1", ["общий"], { callsign: "site@oleg-mac" }, "kolegm");
    await lay(s, upload(await ask(s, "one", "p2", ["недописанный"])), ["недописанный"]);
    expect((await remove(s, { sid: "one", expect: "p1" })).ok).toBe(true);
    expect(await stored(s)).toEqual(["общий", "общий"]);
    expect((await list(s)).sessions.map((x) => [x.sid, x.machine]).sort()).toEqual([["his", "oleg-mac"], ["two", "laptop"]]);
  });

  it("удаляет хозяин машины и админ; точка уже другая — отказ; записи нет — not_found; отказ ничего не меняет", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а"]);
    await save(s, "one", "p2", ["а"]);
    // Аня достаёт до laptop, но машина Юры
    expect(await remove(s, { sid: "one" }, "kanya1")).toMatchObject({ ok: false, error: "not_owner" });
    expect(await remove(s, { sid: "one", expect: "p1" })).toMatchObject({ ok: false, error: "changed" });
    expect(await remove(s, { sid: "нет" })).toMatchObject({ ok: false, error: "not_found" });
    // поле, которого договор не знает, не отбрасывается: просьба об одной прежней точке стёрла бы последнюю
    expect(await remove(s, { sid: "one", point: "p1" })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await read(s, await get(s, { sid: "one" }))).toEqual(["а"]);
    await save(s, "his", "p1", ["а"], { callsign: "site@oleg-mac" }, "kolegm");
    expect((await remove(s, { sid: "his" }, "koleg1")).ok).toBe(true);
  });

  // чьё: тикет pmx6r0757-w516 — у одной сессии бывает несколько памятей, у одного позывного — несколько сессий
  it("по постоянному номеру сессии: все её записи и ни одной чужой с тем же позывным; записей нет — не отказ", async () => {
    const s = stand();
    for (const [n, [sid, serial]] of ([["own1", A], ["own2", A], ["was", B]] as const).entries()) {
      at((n + 1) * 1_000_000);
      await save(s, sid, "p1", ["а"], { serial });
    }
    expect((await list(s, { serial: A })).sessions.map((x) => x.sid)).toEqual(["own2", "own1"]);
    expect((await list(s, { serial: A, machine: "oleg-mac" })).sessions).toEqual([]);
    for (const bad of [{}, { sid: "own1", serial: A }, { serial: A, expect: "p1" }]) expect(await remove(s, bad)).toMatchObject({ ok: false, error: "bad_input" });
    expect(await remove(s, { serial: A }, "kanya1")).toMatchObject({ ok: false, error: "not_owner" });
    expect((await remove(s, { serial: A })).ok).toBe(true);
    expect((await list(s)).sessions.map((x) => x.sid)).toEqual(["was"]);
    expect((await remove(s, { serial: A })).ok).toBe(true);
  });
});

describe("архив: взять память", () => {
  it("по номеру памяти, разговору флота и позывному — последняя запись с этим именем, с местом в разговоре и документом сессии; не своя — not_found с именем", async () => {
    const s = stand(), spec = { name: "site", cwd: "~/p", key: "deepseek", tags: ["base"], model: "m" };
    at(1_000_000);
    await save(s, "s1", "p1", ["а"], { talk: "t-a", seq: 4 });
    at(2_000_000);
    await save(s, "s2", "p1", ["б"], { talk: "t-a", seq: 9, spec });
    for (const f of [{ sid: "s2" }, { talk: "t-a" }, { session: "site@laptop" }]) {
      const got = await get(s, f);
      expect(got.session).toMatchObject({ sid: "s2", talk: "t-a", seq: 9, spec, serial: A });
      expect([got.files.map((x) => x.path), await read(s, got)]).toEqual([["projects/site/s2.jsonl"], ["б"]]);
      const [why] = Object.values(f);
      expect(await s.ask("points.get", f, "koleg1")).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining(why) });
    }
    at(3_000_000);
    await save(s, "s1", "p2", ["а"], { talk: "t-a", seq: 12 });
    expect((await get(s, { talk: "t-a" })).session).toMatchObject({ sid: "s1", seq: 12 });
  });

  it("перенос забирает сессию у машины: начал не владелец и не админ — not_owner; копию берёт любой, кто достаёт", async () => {
    const s = stand();
    await save(s, "s1", "p1", ["а"]);
    expect(await s.ask("points.get", { sid: "s1", move: true, by: "pult~anya@example.com" }, "klaptop")).toMatchObject({ ok: false, error: "not_owner" });
    expect((await s.ask("points.get", { sid: "s1", by: "pult~anya@example.com" }, "klaptop")).ok).toBe(true);
    // машина во флоте, пусть и без связи, — не ушедшая: её сессия ждёт её
    s.machines.find((m) => m.name === "laptop")!.online = false;
    expect("gone" in (await get(s, { sid: "s1", move: true, by: "pult~yuri@example.com" }, "klaptop"))).toBe(false);
  });

  // чьё: тикет pmx6r0757-w690 — прошлое убранной машины остаётся за её владельцем
  it("машину убрали из флота: у её сессий прежний хозяин; переносит и удаляет их он, не будучи админом", async () => {
    const s = stand();
    await save(s, "s1", "p1", ["а"], { callsign: "site@oleg-mac" }, "kolegm");
    s.machines.splice(s.machines.findIndex((m) => m.name === "oleg-mac"), 1);
    s.state.gone = { "oleg-mac": "~oleg@example.com" };
    expect((await list(s, {}, "koleg1")).sessions).toMatchObject([{ sid: "s1", machine: "oleg-mac" }]);
    expect(await get(s, { sid: "s1", move: true, by: "pult~oleg@example.com" }, "kolegm")).toMatchObject({ gone: true });
    expect((await remove(s, { sid: "s1" }, "koleg1")).ok).toBe(true);
  });
});

describe("архив: каталог", () => {
  it("машина, раньше, предел с признаком «есть ещё»; чужих машин нет, названная чужая — forbidden", async () => {
    const s = stand();
    for (const [n, [sid, as]] of ([["a", "klaptop"], ["b", "klaptop"], ["o", "kolegm"]] as const).entries()) {
      at((n + 1) * 1000);
      await save(s, sid, "p1", ["а"], {}, as);
    }
    const sids = async (f: Record<string, unknown>, as?: string) => (await list(s, f, as)).sessions.map((x) => x.sid).join("");
    expect([await sids({}), await sids({ machine: "laptop" }), await sids({ before: 2000 }), await sids({}, "kanya1")]).toEqual(["oba", "ba", "a", "ba"]);
    expect(await list(s, { limit: 1 })).toMatchObject({ sessions: [{ sid: "o" }], cut: true });
    expect(await s.ask("points.list", { machine: "oleg-mac" }, "kanya1")).toMatchObject({ ok: false, error: "forbidden", why: expect.stringContaining("oleg-mac") });
  });

  it("названная запись: памяти нет или она на другой машине — not_found с номером; разговора нет — пустой ответ", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а"], { talk: "t-a", seq: 1 });
    for (const f of [{ sid: "нет" }, { sid: "one", machine: "server" }]) expect(await s.ask("points.list", f)).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining(f.sid) });
    expect((await list(s, { talk: "t-a" })).sessions).toMatchObject([{ sid: "one", talk: "t-a", seq: 1 }]);
    expect((await list(s, { talk: "t-нет" })).sessions).toEqual([]);
  });

  // чьё: тикет svcb-archive-5 — позывной занимает и другая сессия; факт переноса 15 нояб. — у прежних точек нет документа
  it("строка: «идёт сейчас» — по постоянному номеру не остановленной сессии; провайдер и модель — из документа, нет его — их нет", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а"], { spec: { name: "site", cwd: "~", key: "orca", model: "glm-5.3" } });
    await save(s, "two", "p1", ["а"], { serial: B });
    const row = (state: string) => ({ serial: A, callsign: "site@laptop", state, spec: { name: "site", cwd: "~" }, by: "~yuri@example.com", since: 1 }) as never;
    const rows = async () => Object.fromEntries((await list(s)).sessions.map((x) => [x.sid, x]));
    s.state.sessions = [row("busy")];
    const { one, two } = await rows();
    expect([one!.live, one!.key, one!.model]).toEqual([true, "orca", "glm-5.3"]);
    expect([two!.live, two!.key]).toEqual([undefined, undefined]);
    s.state.sessions = [row("stopped")];
    expect((await rows()).one!.live).toBeUndefined();
  });

  it("обзор: сколько сессий и байт, всего и по машинам — только своим", async () => {
    const s = stand();
    await save(s, "a", "p1", ["12345"]);
    await save(s, "o", "p1", ["123"], {}, "kolegm");
    expect((await s.ask("points.stats", {})).result).toEqual({ sessions: 2, bytes: 8, machines: [{ machine: "laptop", sessions: 1, bytes: 5 }, { machine: "oleg-mac", sessions: 1, bytes: 3 }] });
    expect((await s.ask("points.stats", {}, "kanya1")).result).toMatchObject({ sessions: 1, bytes: 5 });
  });

  it("история не подключена: точка сохранена и видна, отчёт отвечает analytics_unavailable", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а"]);
    expect((await list(s)).sessions).toHaveLength(1);
    expect(await s.ask("analytics.query", { by: "day", since: "2026-11-01", until: "2026-11-10" })).toMatchObject({ ok: false, error: "analytics_unavailable" });
  });
});

// чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140)
it("кадр страницам: записанная точка и удаление — по одному; шаг загрузки, чтение и отказ — ни одного", async () => {
  const s = stand(), one = [{ type: "changed", from: ".archive" }];
  const links = upload(await ask(s, "one", "p1", ["а"]));
  expect(s.pages()).toEqual([]);
  await lay(s, links, ["а"]);
  await ask(s, "one", "p1", ["а"], { commit: true });
  expect(s.pages()).toEqual(one);
  await list(s, { sid: "one" });
  await remove(s, { sid: "нет" });
  expect(s.pages()).toEqual([]);
  await remove(s, { sid: "one" });
  expect(s.pages()).toEqual(one);
});

// чьё: pmx6r0757-w965, 23 дек. 2026 — два запроса по номеру записи молчали минуту и полторы, и какая из машин держала ответ, узнать было неоткуда
// чьё: разбор code-triage 23 дек. — архив снятой машины дев-флота отказывал больше сорока минут, и всё это время из архива не поднималась ни одна сессия
it("архив одной машины молчит: запись по позывному отдаёт архив её машины, а по номеру ищут по всем — отказ через десять секунд называет молчащую, ничего не удалено", async () => {
  const s = stand();
  await save(s, "one", "p1", ["а"]);
  let asked = 0;
  const real = s.env.RECORDS, mute = real.idFromName(`${s.fleet}/archive/server`).toString();
  s.env.RECORDS = new Proxy(real, { get: (t, p) => (p === "get" ? (id: DurableObjectId) => (id.toString() === mute ? { run: () => (asked++, new Promise(() => {})) } : t.get(id)) : (Reflect.get(t, p) as (...a: unknown[]) => unknown).bind(t)) });
  expect([(await get(s, { session: "site@laptop" })).session, asked]).toMatchObject([{ sid: "one", point: "p1" }, 0]);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const got = remove(s, { sid: "one" });
  // остальные машины ответили: стоят только пределы молчащей — вопроса и самих записей — и предел всего запроса
  await vi.waitFor(() => expect([asked, vi.getTimerCount()]).toEqual([1, 3]));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await got).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("архив машины server не ответил за 10 с") });
  vi.useRealTimers();
  s.env.RECORDS = real;
  expect((await list(s)).sessions).toMatchObject([{ sid: "one", point: "p1" }]);
});

// чьё: приёмка code-trim 23 дек. 2026 — три сорванные первые точки оставляли шесть лишних блоков, и вся память грузилась заново
describe("архив: точка загружена, но не записана", () => {
  it("первая: читатели записи не видят; Host пробует снова под новым именем — загруженное второй раз не грузится, лишнего не остаётся", async () => {
    const s = stand();
    for (const p of ["p1", "p2", "p3"]) await lay(s, upload(await ask(s, "one", p, ["а", `хвост ${p}`])), ["а", `хвост ${p}`]);
    expect([(await list(s)).sessions, (await list(s, { serial: A })).sessions, (await s.ask("points.stats", {}, "kyura1")).result]).toMatchObject([[], [], { sessions: 0, bytes: 0 }]);
    expect(await s.ask("points.get", { sid: "one" }, "kyura1")).toMatchObject({ ok: false, error: "not_found" });
    expect([await save(s, "one", "p4", ["а", "б"]), await stored(s)]).toEqual([1, ["а", "б"]]);
  });

  it("следующая: прежняя цела, а загруженное зря стирает ближайшая записанная", async () => {
    const s = stand();
    await save(s, "one", "p1", ["а", "х1"]);
    await lay(s, upload(await ask(s, "one", "p2", ["а", "зря"])), ["зря"]);
    expect(await read(s, await get(s, { sid: "one" }))).toEqual(["а", "х1"]);
    await save(s, "one", "p3", ["а", "х1"]);
    expect(await stored(s)).toEqual(["а", "х1"]);
  });

  it("сессию стёрли по её номеру, пока первая точка грузилась: загруженное ушло вместе с записью", async () => {
    const s = stand();
    await lay(s, upload(await ask(s, "one", "p1", ["а"])), ["а"]);
    expect(await remove(s, { serial: A }, "kyura1")).toMatchObject({ ok: true });
    expect(await stored(s)).toEqual([]);
  });
});
