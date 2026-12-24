// Запись точки и стирание её блока — разом. Свойство: у каждой точки архива все её блоки лежат в хранилище; запись, которой блока не хватило,
// отказывает, а не ссылается на пустое место.
// чьё: находка совета прода 66 (Gemini Neon), 23 дек. 2026 — точка ссылалась на стёртый блок, и следующие точки считали его лежащим.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sha256hex } from "@sb/protocol";
import { blockKey, erasing } from "./archive/archive.ts";
import { records } from "../records.ts";
import { type Stand, stand } from "../../test/stand.ts";

beforeEach(() => void (erasing.on = true));
afterEach(() => void (erasing.on = false));

const SHARED = "общее начало разговора\n", OWN = "своё продолжение\n";
const key = async (s: Stand, text: string) => blockKey(s.fleet, "laptop", await sha256hex(text));
/** Просьба записать точку сессии sid из этих блоков. */
const ask = async (s: Stand, sid: string, texts: string[], commit = false) => {
  const blocks = await Promise.all(texts.map((t) => sha256hex(t)));
  return s.ask("points.put", { sid, callsign: `${sid}@laptop`, serial: "s-00000000-0000-4000-8000-000000000001", point: "p1", files: [{ path: `${sid}.jsonl`, blocks, size: texts.join("").length }], ...(commit ? { commit } : {}) }, "klaptop");
};
const lay = async (s: Stand, text: string) => void (await s.env.FILES.put(await key(s, text), text));
/** Точка записана целиком: недостающее загружено. */
async function save(s: Stand, sid: string, texts: string[]): Promise<void> {
  const first = await ask(s, sid, texts);
  const { upload } = first.result as { upload: Record<string, string> };
  for (const t of texts) if (upload[await sha256hex(t)]) await lay(s, t);
  if (Object.keys(upload).length) expect(await ask(s, sid, texts, true)).toMatchObject({ result: { done: true } });
}
const remove = (s: Stand, sid: string) => s.ask("points.delete", { sid });
/** Блоки, на которые ссылаются точки архива, а в хранилище их нет. */
async function broken(s: Stand, sids: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const sid of sids) {
    const got = await s.ask("points.get", { sid });
    if (!got.ok) continue;
    for (const b of (got.result as { files: { blocks: { hash: string }[] }[] }).files.flatMap((f) => f.blocks)) if (!(await s.env.FILES.head(blockKey(s.fleet, "laptop", b.hash)))) out.push(`${sid}: ${b.hash.slice(0, 8)}`);
  }
  return out;
}
/** Хранилище, у которого один раз перед (или после) вызовом name случается meanwhile. */
function meanwhile(s: Stand, name: "head" | "delete", when: "before" | "after", work: () => Promise<unknown>): void {
  const real = s.env.FILES;
  let done = false;
  s.env.FILES = new Proxy(real, {
    get(t, p) {
      const f = Reflect.get(t, p) as unknown;
      if (typeof f !== "function") return f;
      if (p !== name) return f.bind(t) as unknown;
      return async (...a: unknown[]) => {
        const now = !done;
        done = true;
        if (now && when === "before") await work();
        const r = (await (f as (...x: unknown[]) => Promise<unknown>).apply(t, a));
        if (now && when === "after") await work();
        return r;
      };
    },
  });
}

it("порядок 1: запись увидела ссылку на общий блок, и тут его последнюю точку убрали — запись отказывает; повтор догружает блок, точка цела", async () => {
  const s = await stand();
  await save(s, "one", [SHARED]);
  // свой блок уже загружен: о нём запись спрашивает хранилище, об общем — нет, на него есть ссылка
  await lay(s, OWN);
  meanwhile(s, "head", "before", () => remove(s, "one"));
  const got = await ask(s, "two", [SHARED, OWN]);
  expect(await broken(s, ["two"])).toEqual([]);
  expect(got).toMatchObject({ ok: false, error: "blocks_missing" });
  await save(s, "two", [SHARED, OWN]);
  expect([(await s.ask("points.get", { sid: "two" })).ok, await broken(s, ["two"])]).toEqual([true, []]);
});

it("порядок 2: ссылки на блок сняты, он ещё лежит и сейчас будет стёрт — запись отказывает и ссылки на загрузку не даёт; стёрли — повтор догружает, точка цела", async () => {
  const s = await stand();
  await save(s, "one", [SHARED]);
  let got: Awaited<ReturnType<typeof ask>> | undefined;
  meanwhile(s, "delete", "before", async () => (got = await ask(s, "two", [SHARED])));
  expect((await remove(s, "one")).ok).toBe(true);
  expect(await broken(s, ["two"])).toEqual([]);
  expect(got).toMatchObject({ ok: false, error: "blocks_missing" });
  await save(s, "two", [SHARED]);
  expect([(await s.ask("points.get", { sid: "two" })).ok, await broken(s, ["two"])]).toEqual([true, []]);
});

it("порядок 3: хранилище подтвердило загруженный блок, а пока точка писалась, его взяла и отпустила другая сессия: запись отказывает", async () => {
  const s = await stand();
  await lay(s, SHARED);
  meanwhile(s, "head", "after", async () => {
    expect(await ask(s, "one", [SHARED], true)).toMatchObject({ result: { done: true } });
    expect((await remove(s, "one")).ok).toBe(true);
  });
  const got = await ask(s, "two", [SHARED], true);
  expect(await broken(s, ["two"])).toEqual([]);
  expect(got).toMatchObject({ ok: false, error: "blocks_missing" });
  await save(s, "two", [SHARED]);
  expect(await broken(s, ["two"])).toEqual([]);
});

// чьё: код — стирание идёт после записей: сбой хранилища оставляет лишний блок, а не битую точку
it("хранилище отказало посреди стирания: точку на такой блок не пишут; прошло десять минут — следующее стирание доделывает его, и блок загружается заново", async () => {
  const s = await stand();
  await save(s, "one", [SHARED]);
  await save(s, "three", [OWN]);
  const real = s.env.FILES;
  meanwhile(s, "delete", "before", () => Promise.reject(new Error("хранилище ответило 503")));
  expect((await remove(s, "one")).ok).toBe(false);
  s.env.FILES = real;
  expect(await ask(s, "two", [SHARED])).toMatchObject({ ok: false, error: "blocks_missing" });
  // свежее чужое стирание не доделывают: оно может ещё идти
  await save(s, "four", ["ещё один\n"]);
  expect((await remove(s, "four")).ok).toBe(true);
  expect(await real.head(await key(s, SHARED))).not.toBeNull();
  await records(s.env, s.fleet, "archive", [], "laptop").run("UPDATE dying SET since = since - 600001 WHERE done IS NULL");
  expect((await remove(s, "three")).ok).toBe(true);
  expect(await real.head(await key(s, SHARED))).toBeNull();
  await save(s, "two", [SHARED]);
  expect(await broken(s, ["two"])).toEqual([]);
});

it("блок общий у двух сессий: одну убрали — он на месте; убрали обе — стёрт, а вернувшийся загружается и пишется как новый", async () => {
  const s = await stand();
  for (const sid of ["one", "two"]) await save(s, sid, [SHARED]);
  expect((await remove(s, "one")).ok).toBe(true);
  expect(await broken(s, ["two"])).toEqual([]);
  expect((await remove(s, "two")).ok).toBe(true);
  expect(await s.env.FILES.head(await key(s, SHARED))).toBeNull();
  await save(s, "one", [SHARED]);
  expect([(await s.ask("points.get", { sid: "one" })).ok, await broken(s, ["one"])]).toEqual([true, []]);
});

// чьё: замечание совета (GPT Astra), 23 дек. 2026 — два стирания брали один блок: первое стёрло и отметило, блок загрузили заново, второе стёрло его
// из-под новой точки
const base = (s: Stand) => records(s.env, s.fleet, "archive", [], "laptop");
afterEach(() => void vi.useRealTimers());
it.each(["начались в одну миллисекунду", "оба застали брошенное"])("два стирания разом, %s: блок берёт одно, и записанная между ними точка цела", async (how) => {
  const s = await stand();
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  await save(s, "two", [OWN]);
  await save(s, "three", ["третий\n"]);
  if (how === "оба застали брошенное") {
    await lay(s, SHARED);
    await base(s).run("INSERT INTO dying (hash, by, since) VALUES (?, 'e-gone', ?)", await sha256hex(SHARED), Date.now() - 600_001);
  } else await save(s, "one", [SHARED]);
  // первое стирание уже взяло своё и идёт в хранилище; в этот миг второе проходит целиком; взяло бы и оно — точку на том же блоке успели бы записать заново
  let lies: boolean | undefined;
  meanwhile(s, "delete", "before", async () => {
    expect((await remove(s, "three")).ok).toBe(true);
    lies = (await s.env.FILES.head(await key(s, SHARED))) !== null;
    if (!lies) await save(s, "next", [SHARED]);
  });
  expect((await remove(s, how === "оба застали брошенное" ? "two" : "one")).ok).toBe(true);
  expect([await broken(s, ["next"]), lies]).toEqual([[], true]);
  await save(s, "next", [SHARED]);
  expect(await broken(s, ["next"])).toEqual([]);
});

// чьё: случайный опыт w884, 23 дек. 2026 — часы машины ушли назад, и уборка прежней точки стёрла блоки последней
it("точка названа раньше уже записанной — отказ словом: уборка прежней не забирает блоков из-под принятой", async () => {
  const s = await stand(), hash = await sha256hex(SHARED);
  const put = (point: string) => s.ask("points.put", { sid: "one", callsign: "one@laptop", serial: "s-00000000-0000-4000-8000-000000000001", point, files: [{ path: "one.jsonl", blocks: [hash], size: 1 }] }, "klaptop");
  await lay(s, SHARED);
  expect(await put("p5")).toMatchObject({ result: { done: true } });
  expect(await put("p3")).toMatchObject({ ok: false, error: "out_of_order", why: expect.stringContaining("p5") });
  expect(await put("p6")).toMatchObject({ result: { done: true } });
  expect((await s.ask("points.delete", { sid: "one", point: "p5" })).ok).toBe(true);
  expect(await broken(s, ["one"])).toEqual([]);
});

// чьё: сомнение совета (GPT Astra) — доделка ждала следующего удаления, а до него точку на этот блок было не записать
it("стирание оборвалось, удалений больше нет: отказанная запись сама доделывает его, и повтор проходит", async () => {
  const s = await stand();
  await save(s, "other", [OWN]);
  await lay(s, SHARED);
  await base(s).run("INSERT INTO dying (hash, by, since) VALUES (?, 'e-gone', ?)", await sha256hex(SHARED), Date.now() - 600_001);
  expect(await ask(s, "one", [SHARED])).toMatchObject({ ok: false, error: "blocks_missing" });
  expect(await s.env.FILES.head(await key(s, SHARED))).toBeNull();
  await save(s, "one", [SHARED]);
  expect(await broken(s, ["one"])).toEqual([]);
});

// чьё: сверка отката прода (code-dev), 23 дек. 2026 — прежний выпуск таблицы стираемых не знает и строк в ней не ведёт
it.each([["ещё стирают, давно", -86_400_000, null], ["ещё стирают, только что", -1000, null], ["стёрт давно", -86_400_000, -86_000_000], ["стёрт минуту назад", -61_000, -60_000]] as const)("строка «%s» осталась у живого блока после отката и возврата: блок цел, пока его держит точка", async (_name, since, done) => {
  const s = await stand(), now = Date.now();
  await save(s, "live", [SHARED]);
  await save(s, "other", [OWN]);
  await base(s).run("INSERT OR REPLACE INTO dying (hash, by, since, done) VALUES (?, 'e-old', ?, ?)", await sha256hex(SHARED), now + since, done === null ? null : now + done);
  expect((await remove(s, "other")).ok).toBe(true);
  await save(s, "next", [SHARED]);
  expect(await broken(s, ["live", "next"])).toEqual([]);
  for (const sid of ["live", "next"]) expect((await remove(s, sid)).ok).toBe(true);
  expect(await s.env.FILES.head(await key(s, SHARED))).toBeNull();
});

/** База архива, у которой один раз перед пачкой со словами text случается meanwhile: между чтением и записью встал другой запрос. */
function between(s: Stand, text: string, work: () => Promise<unknown>): void {
  const real = s.env.RECORDS;
  let done = false;
  s.env.RECORDS = new Proxy(real, {
    get(t, p) {
      const f = Reflect.get(t, p) as unknown;
      if (p !== "get") return typeof f === "function" ? (f.bind(t) as unknown) : f;
      return (id: DurableObjectId) => {
        const stub = real.get(id);
        return {
          run: async (...a: Parameters<typeof stub.run>) => {
            if (!done && a[1].some((op) => String(op[0]).includes(text))) {
              done = true;
              await work();
            }
            return stub.run(...a);
          },
        };
      };
    },
  });
}
/** Точка point сессии one из одного блока. */
async function lie(s: Stand, point: string, text: string): Promise<void> {
  await lay(s, text);
  expect(await s.ask("points.put", { sid: "one", callsign: "one@laptop", serial: "s-00000000-0000-4000-8000-000000000001", point, files: [{ path: "one.jsonl", blocks: [await sha256hex(text)], size: text.length }] }, "klaptop")).toMatchObject({ result: { done: true } });
}
const names = async (s: Stand) => ((await s.ask("points.list", { sid: "one" })).result as { points: { point: string }[] }).points.map((p) => p.point);
const stored = async (s: Stand, text: string) => !!(await s.env.FILES.head(await key(s, text)));

// чьё: стоп совета прода 67 (GPT Astra), 23 дек. 2026 — точка легла между сверкой и удалением и стиралась вместе с блоками, а ответ был «удалено»
it.each([["всю запись", {}], ["одну точку", { point: "p1" }]])("удаляют %s, видев последней p1, а в тот же миг легла p2: отказ changed, обе точки и их блоки на месте", async (_what, more) => {
  const s = await stand();
  await lie(s, "p1", SHARED);
  between(s, "DELETE FROM points", () => lie(s, "p2", OWN));
  expect(await s.ask("points.delete", { sid: "one", expect: "p1", ...more })).toMatchObject({ ok: false, error: "changed", why: expect.stringContaining("p2") });
  expect([await names(s), await stored(s, SHARED), await stored(s, OWN)]).toEqual([["p2", "p1"], true, true]);
  // последняя названа верно — удаление проходит
  expect((await s.ask("points.delete", { sid: "one", expect: "p2" })).ok).toBe(true);
  expect([(await s.ask("points.get", { sid: "one" })).ok, await stored(s, SHARED), await stored(s, OWN)]).toEqual([false, false, false]);
});

// чьё: стоп совета прода 67 (GPT Astra), 23 дек. 2026 — час точке ставит служба: у прежней он впереди, и удаление с expect снимало свежую
it.each([["в одну миллисекунду", 0], ["часы службы ушли назад на 10 секунд", 10_000]])("две точки, %s: последняя — по имени, и одна и та же в списке, у подъёма, у разговора и у удаления", async (_how, back) => {
  const s = await stand();
  await lie(s, "p1", SHARED);
  await lie(s, "p2", OWN);
  await base(s).run("UPDATE points SET at = 1800000000000 - (point = 'p2') * ?", back);
  await base(s).run("INSERT INTO places (sid, point, talk, seq) VALUES ('one', 'p1', 't-1', 1), ('one', 'p2', 't-2', 2)");
  expect((await s.ask("points.list", {})).result).toMatchObject({ sessions: [{ talk: "t-2" }] });
  expect(((await s.ask("points.list", { sid: "one" })).result as { points: { until?: number }[] }).points.map((p) => p.until === undefined)).toEqual([true, false]);
  expect([await names(s), (await s.ask("points.get", { sid: "one" })).result]).toMatchObject([["p2", "p1"], { point: { point: "p2" } }]);
  expect(await s.ask("points.delete", { sid: "one", expect: "p1" })).toMatchObject({ ok: false, error: "changed" });
  expect((await s.ask("points.delete", { sid: "one", expect: "p2" })).ok).toBe(true);
});

// чьё: приёмка code-triage, 23 дек. 2026 — срок точки считан до ответа, а убирается она после: человек успевал убрать новейшие, и линия пустела
it("пока считали сроки, убрали остающиеся точки: просроченная стала последней и цела; следующая запись убирает её по сроку", async () => {
  const s = await stand();
  await lie(s, "p1", SHARED);
  await lie(s, "p2", "второе\n");
  await base(s).run("UPDATE points SET at = at - ? WHERE point = 'p1'", 400 * 86_400_000);
  between(s, "DELETE FROM points", async () => {
    for (const point of ["p2", "p3"]) expect((await s.ask("points.delete", { sid: "one", point })).ok).toBe(true);
  });
  await lie(s, "p3", OWN);
  expect([await names(s), await stored(s, SHARED)]).toEqual([["p1"], true]);
  await lie(s, "p4", OWN);
  expect([await names(s), await stored(s, SHARED)]).toEqual([["p4"], false]);
});

// чьё: решение code-chief и находка совета (Gemini Neon), 23 дек. 2026 — первая выкладка блоков не стирает; строка «стирается» без самого стирания
// отказывала бы новым точкам вечно
describe("стирание выключено", () => {
  beforeEach(() => void (erasing.on = false));
  const dying = async (s: Stand) => (await base(s).all("SELECT hash FROM dying")).length;

  it("точку, запись и просроченное убрали — ссылок нет, блоки лежат, стираемым не назван ни один; новая точка на те же блоки пишется сразу, без загрузки", async () => {
    const s = await stand();
    await lie(s, "p1", SHARED);
    await lie(s, "p2", OWN);
    expect((await s.ask("points.delete", { sid: "one", point: "p1" })).ok).toBe(true);
    expect((await s.ask("points.delete", { sid: "one", expect: "p2" })).ok).toBe(true);
    expect([(await s.ask("points.get", { sid: "one" })).ok, (await base(s).all("SELECT hash FROM refs")).length, await dying(s)]).toEqual([false, 0, 0]);
    expect([await stored(s, SHARED), await stored(s, OWN)]).toEqual([true, true]);
    expect(await ask(s, "two", [SHARED, OWN])).toMatchObject({ result: { done: true } });
    expect(await broken(s, ["two"])).toEqual([]);
  });

  it("строка «стирается» осталась от прежней сборки: свежую ещё ждут — её стирание может идти; старше десяти минут — снята, блок цел, повтор точки проходит", async () => {
    const s = await stand();
    await save(s, "other", [OWN]);
    await lay(s, SHARED);
    await base(s).run("INSERT INTO dying (hash, by, since) VALUES (?, 'e-gone', ?)", await sha256hex(SHARED), Date.now());
    for (let i = 0; i < 2; i++) expect(await ask(s, "one", [SHARED])).toMatchObject({ ok: false, error: "blocks_missing" });
    await base(s).run("UPDATE dying SET since = since - 600001");
    expect(await ask(s, "one", [SHARED])).toMatchObject({ ok: false, error: "blocks_missing" });
    expect([await dying(s), await stored(s, SHARED)]).toEqual([0, true]);
    expect(await ask(s, "one", [SHARED])).toMatchObject({ result: { done: true } });
  });
});

// чьё: pmx6r0757-w965, 23 дек. 2026 — два запроса по номеру записи молчали минуту и полторы, и какая из машин держала ответ, узнать было неоткуда
// чьё: pmx6r0757-w1143, 23 дек. 2026 — архив снятой машины дев-флота отказывал больше сорока минут, и всё это время из архива не поднималась ни одна сессия
it("архив одной машины молчит: запись по позывному отдаёт архив её машины, а по разговору и по номеру ищут по всем — отказ через десять секунд называет молчащую, ничего не удалено", async () => {
  const s = await stand();
  await lie(s, "p1", SHARED);
  let asked = 0;
  const real = s.env.RECORDS, mute = real.idFromName(`${s.fleet}/archive/server`).toString();
  s.env.RECORDS = new Proxy(real, { get: (t, p) => (p === "get" ? (id: DurableObjectId) => (id.toString() === mute ? { run: () => (asked++, new Promise(() => {})) } : t.get(id)) : (Reflect.get(t, p) as (...a: unknown[]) => unknown).bind(t)) });
  expect([(await s.ask("points.get", { session: "one@laptop" })).result, asked]).toMatchObject([{ session: { sid: "one", machine: "laptop" }, point: { point: "p1" } }, 0]);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const got = s.ask("points.delete", { sid: "one" });
  // остальные машины ответили: стоят только пределы молчащей — вопроса и самих записей — и предел всего запроса
  await vi.waitFor(() => expect([asked, vi.getTimerCount()]).toEqual([1, 3]));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await got).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("архив машины server не ответил за 10 с") });
  const left = vi.getTimerCount(), raise = s.ask("points.get", { talk: "t-one" });
  await vi.waitFor(() => expect([asked, vi.getTimerCount() - left]).toEqual([2, 3]));
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await raise).toMatchObject({ ok: false, error: "timeout", why: expect.stringContaining("архив машины server не ответил за 10 с") });
  vi.useRealTimers();
  s.env.RECORDS = real;
  expect(await names(s)).toEqual(["p1"]);
});
