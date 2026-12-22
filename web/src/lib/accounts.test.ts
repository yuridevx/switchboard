// Аккаунты и провайдеры: столбец из ключа и чисел машины, форма провайдера.
import { CLAUDE, type Account, type KeyRow } from "@sb/protocol";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keyInput, pairsText, parsePairs } from "../screens/fleet/Accounts.tsx";
import { barRows, columns } from "./accounts.ts";
import { leftWord, limitName, resetWord } from "./time.ts";

vi.hoisted(() => {
  (globalThis as any).window?.happyDOM?.setURL("http://localhost/?still");
  if (!(document as any).fonts) Object.defineProperty(document, "fonts", { value: { addEventListener() {}, removeEventListener() {} } });
});

describe("аккаунты и провайдеры", () => {
  const acc = (name: string, o: Partial<Account> = {}): Account => ({ name, ok: true, limits: [], ...o });
  const key = (name: string, o: Partial<KeyRow> = {}): KeyRow => ({ name, protocol: CLAUDE, at: 1, tail: "…", ...o });
  it("аккаунт — один столбец с числами флота; негодный токен виден", () => {
    const cols = columns([key("a@x.io"), key("b@x.io")], [acc("a@x.io", { limits: [{ name: "seven_day", used: 0.6, resets: 5 }] }), acc("b@x.io", { ok: false, why: "токен отозван" })]);
    expect(cols.map((c) => c.name)).toEqual(["a@x.io", "b@x.io"]);
    expect(cols[0].limits).toEqual([{ name: "seven_day", used: 0.6, resets: 5 }]);
    expect(cols[1]).toMatchObject({ ok: false, why: "токен отозван" });
  });
  it("страница берёт полосы Claude — окно Fable и неделю с её пятью часами; окна нет — пусто; остаток до сброса коротко", () => {
    const limits = [{ name: "five_hour", used: 0.4 }, { name: "seven_day", used: 0.47, resets: 9 }, { name: "seven_day_overage_included", used: 0.74, resets: 9 }];
    const rows = (l: typeof limits) => barRows({ kind: CLAUDE, limits: l }).map((b) => [b.word, b.row, b.fiveRow]);
    expect(rows(limits)).toEqual([["Fable", limits[2], undefined], ["Неделя", limits[1], limits[0]]]);
    expect(rows([{ name: "five_hour", used: 1 }])).toEqual([["Fable", undefined, undefined], ["Неделя", undefined, { name: "five_hour", used: 1 }]]);
    expect(rows(limits.slice(1))[1][2]).toBeUndefined();
    const now = new Date(2026, 0, 1, 8, 0).getTime();
    expect([3 * 86_400_000 + 4 * 3_600_000, 7 * 3_600_000 + 12 * 60_000, 12 * 60_000].map((d) => leftWord(now + d, now))).toEqual(["3д 4ч", "7ч 12м", "12м"]);
  });
  it("имя окна — из одной таблицы; сброс не сегодня — с днём недели", () => {
    const now = new Date(2026, 0, 1, 8, 0).getTime();
    expect(resetWord(new Date(2026, 0, 3, 14, 0).getTime(), now)).toBe("сб 14:00");
    expect(resetWord(new Date(2026, 0, 20, 14, 0).getTime(), now)).toBe("20 янв.");
    expect(["five_hour", "seven_day", "seven_day_overage_included", "seven_day_opus"].map(limitName)).toEqual(["5 ч", "неделя", "неделя Fable", "неделя opus"]);
  });
  it("форма провайдера: пары «a = b», настройки — объект JSON, новый ключ без значения не записать, старый — можно; имя claude занято", () => {
    expect(parsePairs("a = b\n\nплохо\n c=d = e ")).toEqual({ a: "b", c: "d = e" });
    expect(pairsText({ a: "b", c: "d" })).toBe("a = b\nc = d");
    const f = { name: "orca", protocol: "anthropic", value: "", base: "https://api.orca.example", settings: "", env: "A = 1", cache: "", isNew: true };
    expect(keyInput(f)).toEqual({ ok: false, why: "Нужно значение ключа" });
    expect(keyInput({ ...f, isNew: false })).toEqual({ ok: true, input: { name: "orca", protocol: "anthropic", cache: 0, base: "https://api.orca.example", env: { A: "1" } } });
    // срок кэша провайдера — минуты; у нового ключа пустое поле в запрос не идёт
    expect(keyInput({ ...f, value: "sk-1", cache: "30" })).toMatchObject({ ok: true, input: { cache: 30 } });
    expect(keyInput({ ...f, value: "sk-1" })).toEqual({ ok: true, input: { name: "orca", protocol: "anthropic", value: "sk-1", base: "https://api.orca.example", env: { A: "1" } } });
    expect(keyInput({ ...f, value: "sk-1", cache: "много" })).toEqual({ ok: false, why: "Срок кэша — число минут" });
    expect(keyInput({ ...f, value: "sk-1", settings: "[1]" })).toEqual({ ok: false, why: "Настройки сессии — объект JSON" });
    expect(keyInput({ ...f, value: "sk-1", settings: "{oops" })).toEqual({ ok: false, why: "Настройки сессии — не JSON" });
    expect(keyInput({ ...f, name: "claude", value: "sk-1" })).toEqual({ ok: false, why: "Имя claude занято аккаунтами Claude" });
  });
});

describe("порядок и ключи", () => {
  const T = 1_800_000_000_000;
  const acc = (name: string, o: Partial<Account> = {}): Account => ({ name, ok: true, limits: [], ...o });
  const key = (name: string, o: Partial<KeyRow> = {}): KeyRow => ({ name, protocol: CLAUDE, at: T, tail: "…", ...o });
  it("строки стоят в порядке ответа машины, а не ключей; ключ без ответа — за ними; негодный токен — в конце", () => {
    // источник: слово пользователя 30 нояб. — сверху вниз в порядке траты; порядок считает машина
    const week = (resets: number) => [{ name: "seven_day", used: 0.3, resets }];
    const cols = columns([key("a@b.c"), key("b@b.c"), key("c@b.c"), key("d@b.c")], [acc("c@b.c", { ok: false, why: "Claude не принял токен", limits: week(T + 10) }), acc("b@b.c", { limits: week(T + 5000) }), acc("a@b.c", { limits: week(T + 1000) })]);
    expect(cols.map((c) => c.name)).toEqual(["b@b.c", "a@b.c", "d@b.c", "c@b.c"]);
  });
  it("аккаунт — ключ флота: в строки идут только ключи с протоколом claude; режимы каналов — из ключа, канал не назван — по счёту; срок, темп и «полон» — от машины", () => {
    // чьё: код — строки экрана собирает columns из ключей и ответа машины
    // срок и темп машина называет у окна недели аккаунта
    const limits = [{ name: "five_hour", used: 0.1 }, { name: "seven_day", used: 0.3, due: T + 5000, pace: 0.4 }];
    const cols = columns([key("a@b.c", { channels: { fable: { mode: "off" } } }), { name: "orca", protocol: "anthropic", at: T, tail: "…" }], [acc("a@b.c", { limits }), acc("gone@b.c")]);
    expect(cols).toEqual([{ name: "a@b.c", kind: "claude", ok: true, channels: { fable: { mode: "off" }, other: { mode: "auto" } }, keep: false, limits }]);
    // метка «беречь Fable» и тариф — из записи ключа
    expect(columns([key("p@b.c", { keep: true, tier: "5x" })], [acc("p@b.c")])[0]).toMatchObject({ keep: true, tier: "5x" });
  });
});

describe("аккаунты: время замера и срок токена", () => {
  afterEach(cleanup);
  const T = 1_800_000_000_000;
  const acc = (limits: Account["limits"]): Account => ({ name: "a@b.c", ok: true, limits });
  it("числа аккаунта — от машины, которую спросил экран; срок токена — от ключа флота", () => {
    const key = { name: "a@b.c", protocol: CLAUDE, at: T, tail: "…", expires: T + 1 } as const;
    const [c] = columns([key], [acc([{ name: "seven_day", used: 0.2, at: T }])]);
    expect(c.limits).toEqual([{ name: "seven_day", used: 0.2, at: T }]);
    expect(c.expires).toBe(T + 1);
  });
});
