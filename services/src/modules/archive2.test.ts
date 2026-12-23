// Архив, вторая итерация: ветки линии точек, перенос только хозяином, место точки в разговоре флота, реестр без разговора.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sha256hex } from "@sb/protocol";
import { blockKey } from "./archive/archive.ts";
import { records } from "../records.ts";
import { type Stand, stand } from "../../test/stand.ts";

const usage = { input_tokens: 100, output_tokens: 20 };
const LINES = [
  { type: "api-request-shape", shapeHash: "h1", shape: { system: [{ text: "Ты помощник флота." }, { text: "Отвечай кратко." }] } },
  { type: "user", uuid: "u1", message: { role: "user", content: "выложи сайт" } },
  { type: "api-request", id: "req1", shapeHash: "h1" },
  { type: "assistant", uuid: "a1", requestRef: "req1", message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "Начинаю" }, { type: "tool_use", name: "Bash", input: { command: "npm run build" } }] } },
  { type: "user", uuid: "u2", message: { role: "user", content: [{ type: "tool_result", content: "готово" }] } },
  { type: "api-request", id: "req2", shapeHash: "h1" },
  { type: "assistant", uuid: "a2", requestRef: "req2", message: { id: "msg_2", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "Выложено" }] } },
];

/** Сохранить точку от имени машины: загрузить блоки и записать. */
async function save(s: Stand, sid: string, point: string, extra: Record<string, unknown> = {}, as = "klaptop") {
  const text = LINES.map((l) => JSON.stringify(l)).join("\n") + "\n";
  const hash = await sha256hex(text);
  const put = { sid, callsign: "site@laptop", serial: "s-00000000-0000-4000-8000-000000000001", point, files: [{ path: `projects/site/${sid}.jsonl`, blocks: [hash], size: text.length }], ...extra };
  const first = (await s.ask("points.put", put, as)).result as { upload: Record<string, string>; done: boolean };
  const machine = s.whos.get(s.key(as))!.addr.slice(1);
  if (first.upload[hash]) await s.env.FILES.put(blockKey(s.fleet, machine, hash), text);
  if (!first.done) expect(await s.ask("points.put", { ...put, commit: true }, as)).toMatchObject({ result: { done: true } });
}

describe("архив: ветки и хозяин", () => {
  it("точка знает, от какой продолжена: линия той же сессии и копия от чужой точки", async () => {
    const s = await stand();
    await save(s, "s1", "p1");
    await save(s, "s1", "p2", { base: "p1" });
    await save(s, "s2", "p1", { base: "s1/p2" });
    const line = (await s.ask("points.list", { sid: "s1" })).result as { points: { point: string; base?: string }[] };
    expect(line.points.map((p) => [p.point, p.base])).toEqual([["p2", "p1"], ["p1", undefined]]);
    const copy = (await s.ask("points.get", { sid: "s2" })).result as { point: { base?: string } };
    expect(copy.point.base).toBe("s1/p2");
  });

  it("перенос забирает сессию у машины: начал не владелец и не админ — not_owner; копию берёт любой, кто достаёт", async () => {
    const s = await stand();
    await save(s, "s1", "p1");
    // Аня достаёт до laptop, но владелец — Юра: перенос ей не дан, копия — дана
    expect(await s.ask("points.get", { sid: "s1", move: true, by: "pult~anya@example.com" }, "klaptop")).toMatchObject({ ok: false, error: "not_owner" });
    expect((await s.ask("points.get", { sid: "s1", by: "pult~anya@example.com" }, "klaptop")).ok).toBe(true);
    expect((await s.ask("points.get", { sid: "s1", move: true, by: "pult~yuri@example.com" }, "klaptop")).ok).toBe(true);
  });

  // чьё: тикет pmx6r0757-w690 — прошлое убранной машины остаётся за её владельцем
  it("машину убрали из флота: в каталоге у её сессий прежний хозяин, и удаляет их он, не будучи админом", async () => {
    const s = await stand();
    await save(s, "s1", "p1", { callsign: "site@oleg-mac" }, "kolegm");
    s.machines.splice(s.machines.findIndex((m) => m.name === "oleg-mac"), 1);
    s.state.gone = { "oleg-mac": "~oleg@example.com" };
    expect((await s.ask("points.list", {}, "koleg1")).result).toMatchObject({ sessions: [{ sid: "s1", owner: "~oleg@example.com" }] });
    expect(await s.ask("points.get", { sid: "s1", move: true, by: "pult~oleg@example.com" }, "kolegm")).toMatchObject({ ok: true });
    expect(await s.ask("points.delete", { sid: "s1" }, "koleg1")).toMatchObject({ ok: true });
  });
});

// Место точки в разговоре флота: по нему сессию архива называют при открытии (session.open, from.talk | from.session) и по нему копия
// начинается отметкой «из разговора T до записи N». Время записи — по часам теста: «последняя» — по нему.
describe("архив: место точки в разговоре флота", () => {
  afterEach(() => void vi.useRealTimers());
  const at = (ms: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(ms);
  };
  const T0 = Date.UTC(2026, 11, 2, 9);

  // чьё: код — points.get называет сессию архива номером, разговором флота или позывным (findBy)
  it("points.get по разговору: сессия, что вела его, и её последняя точка с местом; названная точка — с её местом; разговора нет — not_found", async () => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1", { talk: "t-a", seq: 4 });
    at(T0 + 1000);
    await save(s, "s1", "p2", { base: "p1", talk: "t-a", seq: 9 });
    await save(s, "s2", "p1", { talk: "t-b", seq: 2 });
    const last = (await s.ask("points.get", { talk: "t-a" })).result as { session: { sid: string; talk?: string }; point: { point: string; talk?: string; seq?: number } };
    expect(last.session).toMatchObject({ sid: "s1", talk: "t-a" });
    expect(last.point).toMatchObject({ point: "p2", talk: "t-a", seq: 9 });
    expect((await s.ask("points.get", { talk: "t-a", point: "p1" })).result).toMatchObject({ session: { sid: "s1" }, point: { point: "p1", talk: "t-a", seq: 4 } });
    expect((await s.ask("points.get", { talk: "t-b" })).result).toMatchObject({ session: { sid: "s2" }, point: { seq: 2 } });
    expect(await s.ask("points.get", { talk: "t-нет" })).toMatchObject({ ok: false, error: "not_found" });
  });

  // чьё: договор points.get — «позывным session — тогда берётся последняя сессия с ним»; поиск — среди машин, до которых человек достаёт
  it("points.get по позывному — последняя сессия архива с ним; человек не достаёт до машины — not_found", async () => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1");
    at(T0 + 1000);
    await save(s, "s3", "p1");
    expect((await s.ask("points.get", { session: "site@laptop" })).result).toMatchObject({ session: { sid: "s3", callsign: "site@laptop" } });
    at(T0 + 2000);
    await save(s, "s1", "p2");
    expect((await s.ask("points.get", { session: "site@laptop" })).result).toMatchObject({ session: { sid: "s1" }, point: { point: "p2" } });
    // Олег достаёт только до своей oleg-mac
    const foreign = await s.ask("points.get", { session: "site@laptop" }, "koleg1");
    expect(foreign).toMatchObject({ ok: false, error: "not_found" });
    expect(foreign.result).toBeUndefined();
  });

  // чьё: живой список 22 дек. — после отката у сессии новая память; сохранилась она — точка, снятая до отката, отвечала «памяти нет»
  it.each([["новая память ещё не сохранялась", false], ["новая память уже сохранилась", true]])("точка до отката разговора находится по разговору и по позывному: %s", async (_when, saved) => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1", { talk: "t-a", seq: 4 });
    at(T0 + 1000);
    if (saved) await save(s, "s2", "p2", { talk: "t-a", seq: 9 });
    for (const named of [{ talk: "t-a" }, { session: "site@laptop" }]) {
      expect((await s.ask("points.get", { ...named, point: "p1" })).result).toMatchObject({ session: { sid: "s1", talk: "t-a" }, point: { point: "p1", seq: 4 }, files: [{ path: "projects/site/s1.jsonl" }] });
      // без имени точки — последняя, чьей бы памятью она ни была
      expect((await s.ask("points.get", named)).result).toMatchObject({ session: { sid: saved ? "s2" : "s1" } });
      const none = await s.ask("points.get", { ...named, point: "p9" });
      expect(none).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("p9") });
    }
    expect(await s.ask("points.get", { talk: "t-нет", point: "p1" })).toMatchObject({ ok: false, error: "not_found", why: expect.stringContaining("t-нет") });
  });

  // чьё: код — points.list {sid}: разговор сессии — с последней точки, у точек — разговор и место
  it("каталог сессии: разговор сессии — тот, что она вела на последней точке; у каждой точки — её разговор и место", async () => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1", { talk: "t-a", seq: 4 });
    at(T0 + 1000);
    await save(s, "s1", "p2", { base: "p1", talk: "t-b", seq: 2 });
    const one = (await s.ask("points.list", { sid: "s1" })).result as { sessions: { talk?: string }[]; points: { point: string; talk?: string; seq?: number }[] };
    expect(one.sessions[0]!.talk).toBe("t-b");
    expect(one.points.map((p) => [p.point, p.talk, p.seq])).toEqual([["p2", "t-b", 2], ["p1", "t-a", 4]]);
  });

  // чьё: код — удаление точки убирает её место: разговор, который знала только она, больше не называет сессию
  it("удаление точки убирает её место: по её разговору сессия больше не находится, у сессии разговора нет", async () => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1");
    at(T0 + 1000);
    await save(s, "s1", "p2", { base: "p1", talk: "t-a", seq: 5 });
    expect((await s.ask("points.get", { talk: "t-a" })).ok).toBe(true);
    expect((await s.ask("points.delete", { sid: "s1", point: "p2" })).ok).toBe(true);
    expect(await s.ask("points.get", { talk: "t-a" })).toMatchObject({ ok: false, error: "not_found" });
    const one = (await s.ask("points.list", { sid: "s1" })).result as { sessions: { talk?: string }[]; points: { point: string; talk?: string }[] };
    expect(one.sessions[0]!.talk).toBeUndefined();
    expect(one.points.map((p) => [p.point, p.talk])).toEqual([["p1", undefined]]);
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — сессию архива называют разговором флота; чьё: код — points.list с talk отдаёт точки сессии (findBy)
  it("points.list по разговору флота: строка сессии, что вела его, и все её точки с местом; точек разговора нет, машина не та или до машины не достаёт — пустой ответ", async () => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1", { talk: "t-a", seq: 4 });
    at(T0 + 1000);
    await save(s, "s1", "p2", { base: "p1", talk: "t-a", seq: 9 });
    await save(s, "s2", "p1", { talk: "t-b", seq: 2 });
    const one = (await s.ask("points.list", { talk: "t-a" })).result as { sessions: { sid: string; talk?: string }[]; points: { point: string; talk?: string; seq?: number }[] };
    expect(one.sessions).toMatchObject([{ sid: "s1", talk: "t-a" }]);
    expect(one.points.map((p) => [p.point, p.talk, p.seq])).toEqual([["p2", "t-a", 9], ["p1", "t-a", 4]]);
    // у разговора сессии без архива точек нет: это ответ, а не отказ
    const none = { ok: true, result: { sessions: [], points: [], cut: false } };
    expect(await s.ask("points.list", { talk: "t-нет" })).toMatchObject(none);
    expect(await s.ask("points.list", { talk: "t-a", machine: "server" })).toMatchObject(none);
    // Олег достаёт только до своей oleg-mac
    expect(await s.ask("points.list", { talk: "t-a" }, "koleg1")).toMatchObject(none);
    // номером называют сессию архива, которая есть: нет — отказ
    expect(await s.ask("points.list", { sid: "s-нет" })).toMatchObject({ ok: false, error: "not_found" });
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — разговор сессии архива отдаёт история флота: каталог называет его, по нему читают историю.
  // чьё: код — разговор флота каждой сессии — по её последней точке
  it("каталог без sid и talk называет разговор флота каждой сессии — с её последней точки; последняя точка без места — разговора у сессии нет", async () => {
    const s = await stand();
    at(T0);
    await save(s, "s1", "p1", { talk: "t-a", seq: 4 });
    at(T0 + 1000);
    await save(s, "s1", "p2", { base: "p1", talk: "t-b", seq: 2 });
    at(T0 + 2000);
    await save(s, "s2", "p1", { talk: "t-c", seq: 1 });
    at(T0 + 3000);
    await save(s, "s3", "p1", { talk: "t-d", seq: 3 });
    at(T0 + 4000);
    await save(s, "s3", "p2", { base: "p1" });
    const all = (await s.ask("points.list", {})).result as { sessions: { sid: string; talk?: string }[] };
    expect(all.sessions.map((x) => [x.sid, x.talk])).toEqual([["s3", undefined], ["s2", "t-c"], ["s1", "t-b"]]);
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — точка: место в разговоре и память харнеса; разговор точка не хранит — его отдаёт история флота
  it("points.put заводит только реестр: сессию, точку, ссылки на блоки и место; ни текста разговора, ни таблиц поиска в записях архива нет", async () => {
    const s = await stand();
    await save(s, "s1", "p1", { talk: "t-a", seq: 4 });
    const d = records(s.env, s.fleet, "archive", [], "laptop");
    const tables = (await d.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")).map((t) => t.name);
    const rows = Object.fromEntries(await Promise.all(tables.map(async (t) => [t, (await d.first<{ n: number }>(`SELECT count(*) AS n FROM ${t}`))!.n])));
    expect(rows).toEqual({ sessions: 1, points: 1, refs: 1, ends: 0, specs: 0, bases: 0, places: 1, serials: 1 });
  });
});

// чьё: замер 22 дек. — у памяти сессии сотни блоков, а от точки к точке меняется пара; строка на блок каждой точки дала бы миллионы записей в сутки
describe("архив: блоки линии — отрезками", () => {
  it("неизменный блок пишется один раз на всю линию; вернувшийся — новым отрезком; точка убрана — уходят ссылки, которых нет ни в одной другой, а блоки на месте", async () => {
    const s = await stand();
    const text = (n: string) => `блок ${n}\n`, hash = (n: string) => sha256hex(text(n));
    const put = async (sid: string, point: string, blocks: string[]) => {
      const f = { sid, callsign: "site@laptop", serial: "s-00000000-0000-4000-8000-000000000001", point, files: [{ path: "a.jsonl", blocks: await Promise.all(blocks.map(hash)), size: 9 }] };
      const first = (await s.ask("points.put", f, "klaptop")).result as { upload: Record<string, string>; done: boolean };
      for (const b of blocks) if (first.upload[await hash(b)]) await s.env.FILES.put(blockKey(s.fleet, "laptop", await hash(b)), text(b));
      if (!first.done) expect((await s.ask("points.put", { ...f, commit: true }, "klaptop")).ok).toBe(true);
      return Object.keys(first.upload).length;
    };
    const there = async () => (await Promise.all(["А", "Б", "х1", "х2", "х3"].map(async (b) => ((await s.env.FILES.head(blockKey(s.fleet, "laptop", await hash(b)))) ? [b] : [])))).flat().join(" ");
    const refs = async () => (await records(s.env, s.fleet, "archive", [], "laptop").first<{ n: number }>("SELECT count(*) AS n FROM refs"))!.n;
    // конец памяти в каждой точке свой, начало прежнее; х1 вернулся в четвёртой: память возвращали к точке
    expect([await put("s1", "p1", ["А", "Б", "х1"]), await put("s1", "p2", ["А", "Б", "х2"]), await put("s1", "p3", ["А", "Б", "х3"]), await put("s1", "p4", ["А", "Б", "х1"])]).toEqual([3, 1, 1, 0]);
    expect(await refs()).toBe(6);
    expect(await put("s2", "p1", ["Б", "х3"])).toBe(0);
    for (const point of ["p1", "p2", "p3"]) expect((await s.ask("points.delete", { sid: "s1", point })).ok).toBe(true);
    // х2 не держит никто; х1 — в последней точке, х3 — у соседней сессии
    expect(await refs()).toBe(5);
    expect((await s.ask("points.delete", { sid: "s1" })).ok).toBe(true);
    expect((await s.ask("points.delete", { sid: "s2" })).ok).toBe(true);
    expect([await there(), await refs()]).toEqual(["А Б х1 х2 х3", 0]);
  });
});

// чьё: решение по кандидату 23 дек. 2026 (pmx6r0757-w809): стирание блока встречалось с записью точки, которая на него ссылается, и точка
// оставалась битой — на дев-флоте 3 из 7634. Архив блоков не стирает
describe("архив: блоки не стираются", () => {
  const blocksOf = async (s: Stand, sid: string) => ((await s.ask("points.get", { sid })).result as { files: { blocks: { hash: string }[] }[] }).files.flatMap((f) => f.blocks.map((b) => b.hash));
  const lying = async (s: Stand, hash: string) => (await s.env.FILES.get(blockKey(s.fleet, "laptop", hash)))?.text();

  it("убрали последнюю точку с блоком — блок на месте; новая точка на нём пишется без загрузки, и её блок читается", async () => {
    const s = await stand();
    await save(s, "s1", "p1");
    const [hash] = await blocksOf(s, "s1"), text = await lying(s, hash!);
    expect(await sha256hex(text!)).toBe(hash);
    expect((await s.ask("points.delete", { sid: "s1" })).ok).toBe(true);
    expect(await s.ask("points.get", { sid: "s1" })).toMatchObject({ ok: false, error: "not_found" });
    expect(await lying(s, hash!)).toBe(text);
    const put = { sid: "s2", callsign: "site@laptop", serial: "s-00000000-0000-4000-8000-000000000002", point: "p1", files: [{ path: "projects/site/s2.jsonl", blocks: [hash], size: text!.length }] };
    expect((await s.ask("points.put", put, "klaptop")).result).toEqual({ upload: {}, done: true });
    expect(await blocksOf(s, "s2")).toEqual([hash]);
    expect(await lying(s, hash!)).toBe(text);
  });
});
