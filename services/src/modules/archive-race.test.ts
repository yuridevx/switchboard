// Запись точки и стирание её блока — разом. Свойство: у каждой точки архива все её блоки лежат в хранилище; запись, которой блока не хватило,
// отказывает, а не ссылается на пустое место.
// чьё: находка совета прода 66 (Gemini Neon), 23 дек. 2026 — точка ссылалась на стёртый блок, и следующие точки считали его лежащим.
import { expect, it } from "vitest";
import { sha256hex } from "@sb/protocol";
import { blockKey } from "./archive/archive.ts";
import { records } from "../records.ts";
import { type Stand, stand } from "../../test/stand.ts";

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
