// Эталоны контроллера аккаунтов: лестница выбора, перенос тёплой сессии и модель флота, в которой решения принимает настоящее правило
// договора — тем же путём, что на флоте: служба ключей считает лестницу из окон (ladderOf), посредник машины берёт её строки под канал
// и проект сессии (ladderRungs) и сравнивает аккаунты (chooseAccount, steerAccount). Модель: две машины, сорок сессий, семь аккаунтов по расписанию плана подписок, четырнадцать дней;
// сессия то работает, то молчит; счётчик аккаунта правило видит так же, как в ответе Claude, — с шагом в процент. Часы — часы модели.
// Источник свойства — над каждым эталоном; сравнение идёт с тем же правилом без переноса («липкие» сессии) и с переносом всех на верхний аккаунт.
import { describe, expect, it } from "vitest";
import { channelOpen as open, channelPace as pace, channelRemainder, chooseAccount, ladderOf, ladderRungs, STEER_GAP as GAP, steerAccount, type AccountSeen as Account, type Channel, type ProjectRoute } from "./index.ts";

/** Чья сессия спрашивает: её канал, прежнее подключение её проекта (не названо — проекту даны все ресурсы) и ручной порядок аккаунтов вне плана. */
type Ask = { channel: Channel; route?: Omit<ProjectRoute, "project">; order?: string[] };
const PROJECT = "site";
/** Строки лестницы службы под канал и проект сессии — вход сравнения аккаунтов. */
const rungs = (all: Record<string, Account>, ask: Ask, now: number) => ladderRungs(ladderOf(all, ask.order, [{ project: PROJECT, ...(ask.route ?? { accounts: [], all: true as const }) }], [], now), ask.channel, PROJECT);
const choose = (all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number) => chooseAccount(rungs(all, ask, now), warm);
const steer = (all: Record<string, Account>, ask: Ask, bound: string, warm: Record<string, number>, now: number) => steerAccount(rungs(all, ask, now), bound, warm);

const HOUR = 3_600_000, DAY = 24 * HOUR, WEEK = 7 * DAY;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const A = "a@example.com", B = "b@example.com", C = "c@example.com";
type Mode = "off" | "auto" | "first";
/** Запись аккаунта на часах T0: неделя потрачена на week, до сброса hours часов; five — пятичасовое окно; fable — окно Fable;
 *  led — аккаунт в плане подписок. */
type Preset = { week?: number; hours?: number; fable?: number; five?: number; mode?: Mode; fableMode?: Mode; led?: boolean };
const record = (p: Preset): Account => ({
  ok: true, channels: { fable: { mode: p.fableMode ?? p.mode ?? "auto" }, other: { mode: p.mode ?? "auto" } }, ...(p.led ? { strategy: true } : {}),
  limits: {
    ...(p.week !== undefined ? { seven_day: { used: p.week, resets: T0 + (p.hours ?? 84) * HOUR, at: T0 } } : {}),
    ...(p.fable !== undefined ? { seven_day_overage_included: { used: p.fable, resets: T0 + (p.hours ?? 84) * HOUR, at: T0 } } : {}),
    ...(p.five !== undefined ? { five_hour: { used: p.five, resets: T0 + 2 * HOUR, at: T0 } } : {}),
  },
});
const book = (all: Record<string, Preset>) => Object.fromEntries(Object.entries(all).map(([n, p]) => [n, record(p)]));
const OTHER: Ask = { channel: "other" }, FABLE: Ask = { channel: "fable" };
const pick = (all: Record<string, Preset>, ask: Ask = OTHER, warm: Record<string, number> = {}) => choose(book(all), ask, warm, T0).account;
const move = (all: Record<string, Preset>, bound: string, ask: Ask = OTHER, warm: Record<string, number> = {}) => steer(book(all), ask, bound, warm, T0)?.account;
/** Кандидаты выбора: имя и поле field, округлённое до сотых. */
const cands = (all: Record<string, Preset>, field: "pressure" | "score", ask: Ask = OTHER, warm: Record<string, number> = {}) =>
  choose(book(all), ask, warm, T0).candidates.map((c) => [c.account, Math.round(c[field] * 100) / 100]);

describe("лестница выбора аккаунта", () => {
  // слово пользователя 30 нояб.: у канала режимы — выключен, по счёту, первым
  it("«первым» и «по счёту» с давлением выше — берётся «первым»; он закрыт — «по счёту»", () => {
    const all = { [A]: { week: 0.9, mode: "first" }, [B]: { week: 0.1 } } satisfies Record<string, Preset>;
    expect(pick(all)).toBe(A);
    expect(pick({ ...all, [A]: { week: 1, mode: "first" } })).toBe(B);
  });

  // слово пользователя 1 дек.: контроллер саморегулирующийся — отстающий от темпа раньше идущего по темпу
  it("половина недели прошла: у A потрачено 20 %, у B — 70 % — берётся A; к этому часу должно быть потрачено 62 %: недобирает A, B — нет", () => {
    const all = { [A]: { week: 0.2 }, [B]: { week: 0.7 } };
    expect(pace(record(all[A]), "other", T0)).toBeCloseTo(0.615, 2);
    expect(choose(book(all), OTHER, {}, T0).candidates.map((c) => [c.account, !!c.behind])).toEqual([[A, true], [B, false]]);
    expect(pick(all)).toBe(A);
  });

  // эталон 8 · слово пользователя 1 дек.: и аккаунты плана, и обычные — в порядке приоритета
  it("давление и тёплые сессии равны, один под стратегией — сессия проекта со всеми ресурсами берёт его", () => {
    const all = { [A]: { week: 0.2 }, [B]: { week: 0.2, led: true } };
    expect(cands(all, "pressure")).toEqual([[A, 1.6], [B, 1.6]]);
    expect(pick(all)).toBe(B);
  });

  // слово пользователя 30 нояб.: сортировка — ручная либо по стратегии
  it("ручной порядок C, A, B — берётся C, хотя давление у него ниже всех; C закрыт — A", () => {
    const all = { [A]: { week: 0.3 }, [B]: { week: 0.1 }, [C]: { week: 0.6 } };
    const ask: Ask = { channel: "other", order: [C, A, B] };
    expect(pick(all, ask)).toBe(C);
    expect(pick({ ...all, [C]: { week: 1 } }, ask)).toBe(A);
  });

  // слово пользователя 1 дек.: проект подключается к плану целиком или к аккаунтам вне плана
  it("проект подключён к стратегии — аккаунт без неё не берётся, даже когда плановый закрыт: открытых нет, ждать сброса планового", () => {
    const all = { [A]: { week: 0.1 }, [B]: { week: 1, hours: 5, led: true } } satisfies Record<string, Preset>;
    const r = choose(book(all), { channel: "other", route: { strategy: true, accounts: [] } }, {}, T0);
    expect(r.account).toBeUndefined();
    expect(r.wait).toBe(T0 + 5 * HOUR);
  });

  it("проект подключён к B и C — выбор только между ними; сессия проекта со всеми ресурсами берёт любой", () => {
    const all = { [A]: { week: 0.05 }, [B]: { week: 0.4 }, [C]: { week: 0.6 } };
    expect(pick(all, { channel: "other", route: { accounts: [B, C] } })).toBe(B);
    expect(pick(all)).toBe(A);
  });

  // слово пользователя 30 нояб.: включать и выключать на аккаунте использование Opus или Fable
  it("канал Fable выключен, обычные включены — сессия Fable аккаунт не берёт, сессия Opus берёт", () => {
    const all = { [A]: { week: 0.1, fableMode: "off" }, [B]: { week: 0.6 } } satisfies Record<string, Preset>;
    expect(pick(all, FABLE)).toBe(B);
    expect(pick(all, OTHER)).toBe(A);
  });

  // факт: окно Fable — половина недели (заголовок Claude); чьё: код
  it("окно Fable выбрано, неделя свободна — сессии Fable закрыт, остальным открыт", () => {
    const a = record({ week: 0.5, fable: 1 });
    expect([open(a, "fable", T0), open(a, "other", T0)]).toEqual([false, true]);
  });

  // слово пользователя 1 дек.: пятичасовой лимит есть не у всех аккаунтов
  it("пять часов выбраны — аккаунт закрыт обоим каналам до сброса окна; у аккаунта без такого окна ограничения нет", () => {
    expect(open(record({ week: 0.2, five: 1 }), "other", T0)).toBe(false);
    expect(open(record({ week: 0.2 }), "other", T0)).toBe(true);
  });

  // чьё: код — давление считается от часа сброса недели и у аккаунта в плане
  it("аккаунт в плане, до сброса недели 20 часов, потрачено 30 % — давление 0,7 × 168 ÷ 20 = 5,88: аккаунт недобирает", () => {
    const r = choose(book({ [A]: { week: 0.3, hours: 20, led: true } }), OTHER, {}, T0).candidates[0]!;
    expect(r.pressure).toBeCloseTo(5.88);
    expect(r.behind).toBe(true);
  });

  // чьё: код — сессии, открытые разом, расходятся по аккаунтам сами
  it("давление двух аккаунтов 1,6 и 1,2, на первом уже сидит тёплая сессия — новая берёт второй", () => {
    expect(pick({ [A]: { week: 0.2 }, [B]: { week: 0.4 } }, OTHER, { [A]: 1 })).toBe(B);
  });
});

describe("давление: эталоны выбора", () => {
  // эталон 1 · слово пользователя 1 дек.: длина окна не переворачивает порядок
  it("неделя с остатком 40 % на 18 ч и аккаунт под стратегией с остатком 90 % на 36 ч — давление 3,73 и 4,2: берётся второй", () => {
    const all = { [A]: { week: 0.6, hours: 18 }, [B]: { week: 0.1, hours: 36, led: true } };
    expect(cands(all, "pressure")).toEqual([[A, 3.73], [B, 4.2]]);
    expect(pick(all)).toBe(B);
  });

  // эталон 2 · чьё: код — короткий остаток недели
  it("нетронутый аккаунт под стратегией со сбросом через 27 ч и неделя с остатком 60 % на 60 ч — давление 6,22 против 1,68: берётся первый", () => {
    const all = { [A]: { week: 0, hours: 27, led: true }, [B]: { week: 0.4, hours: 60 } };
    expect(cands(all, "pressure")).toEqual([[A, 6.22], [B, 1.68]]);
    expect(pick(all)).toBe(A);
  });

  // эталон 3 · слово пользователя 1 дек.: дожжённое окно не держит флот
  it("под стратегией потрачено 92 % за 12 ч до срока, неделя потрачена на 15 % за 36 ч до сброса — новая сессия берёт неделю; тёплая с первого уходит на неделю, с недели на первый — нет", () => {
    const all = { [A]: { week: 0.92, hours: 12, led: true }, [B]: { week: 0.15, hours: 36 } };
    expect(pick(all)).toBe(B);
    expect(steer(book(all), OTHER, A, {}, T0)).toEqual({ account: B, why: "давление выше" });
    expect(move(all, B)).toBeUndefined();
  });

  // эталон 4 · чьё: код — остаток перед самым сбросом не сгорает
  it("остаток 40 % на 4 ч и остаток 100 % на 150 ч — давление 16,8 и 1,12: берётся первый", () => {
    const all = { [A]: { week: 0.6, hours: 4, led: true }, [B]: { week: 0, hours: 150 } };
    expect(cands(all, "pressure")).toEqual([[A, 16.8], [B, 1.12]]);
    expect(pick(all)).toBe(A);
  });

  // эталон 5 · слово пользователя 1 дек.: перегруз
  it("остаток 45 % на 19 ч с шестью тёплыми сессиями и остаток 50 % на 36 ч без тёплых — счёт 2,26 против 5,44: берётся второй", () => {
    const all = { [A]: { week: 0.55, hours: 19 }, [B]: { week: 0.5, hours: 36 } };
    expect(cands(all, "score", OTHER, { [A]: 6 })).toEqual([[A, 2.26], [B, 5.44]]);
    expect(pick(all, OTHER, { [A]: 6 })).toBe(B);
  });

  // эталон 6 · слово пользователя 1 дек.: канал Fable считается по своему остатку
  it("сессия Fable: у A неделя потрачена на 20 %, окно Fable на 96 %; у B неделя на 65 %, Fable не тронут; срок один — берётся B; обычной модели — A", () => {
    const all = { [A]: { week: 0.2, fable: 0.96 }, [B]: { week: 0.65, fable: 0 } };
    expect(choose(book(all), FABLE, {}, T0).candidates.map((c) => [c.account, Math.round(channelRemainder(book(all)[c.account]!, "fable", T0) * 100) / 100])).toEqual([[A, 0.02], [B, 0.35]]);
    expect(pick(all, FABLE)).toBe(B);
    expect(pick(all, OTHER)).toBe(A);
  });

  // эталон 7 · чьё: код — сессия стоит в ручном порядке, аккаунт вне порядка ниже неё
  it("тёплая сессия на аккаунте из ручного порядка не уходит на аккаунт вне порядка, даже если его давление в сотни раз выше", () => {
    const all = { [A]: { week: 0.95 }, [B]: { week: 0, hours: 2 }, [C]: { week: 0, hours: 2, led: true } };
    expect(move(all, A, { channel: "other", order: [A] })).toBeUndefined();
  });
});

describe("контроллер: перенос тёплой сессии", () => {
  // слово пользователя 1 дек.: контроллер сам переводит сессии и действует агрессивно
  it("сессия на аккаунте «по счёту», другому поставили «первым» — уходит на него; причина — «режим «первым»»", () => {
    expect(steer(book({ [A]: { week: 0.2 }, [B]: { week: 0.9, mode: "first" } }), OTHER, A, {}, T0)).toEqual({ account: B, why: "режим «первым»" });
  });

  it("сессия на аккаунте, идущем по темпу; давление другого втрое выше — уходит; причина — «давление выше»", () => {
    expect(steer(book({ [A]: { week: 0.7 }, [B]: { week: 0.1 } }), OTHER, A, {}, T0)).toEqual({ account: B, why: "давление выше" });
  });

  // решение агента 1 дек.: порог в полтора раза — без него сессии качаются; проверено моделью ниже
  it(`давление другого выше меньше чем в ${GAP} раза — сессия остаётся`, () => {
    expect(move({ [A]: { week: 0.5 }, [B]: { week: 0.3 } }, A)).toBeUndefined();
  });

  // эталон 8 · решение агента 1 дек.: перенос стоит перезаписи кэша, а лимит аккаунта, идущего по темпу, не сгорит и так
  it("давление другого аккаунта ниже черты темпа — на него не переводят, хотя оно вдвое выше, чем у аккаунта сессии", () => {
    expect(move({ [A]: { week: 0.85 }, [B]: { week: 0.7 } }, A)).toBeUndefined();
  });

  // решение агента 1 дек.: счёт переноса тот же, что у выбора, — толпой на один аккаунт сессии не уходят
  it("недобирающий уже занят тремя тёплыми сессиями машины — четвёртая на него не уходит; свободен — уходит", () => {
    const all = { [A]: { week: 0.5 }, [B]: { week: 0.1 } };
    expect(move(all, A, OTHER, { [B]: 3 })).toBeUndefined();
    expect(move(all, A, OTHER, { [B]: 0 })).toBe(B);
  });

  it("вниз по лестнице сессия не уходит: её аккаунт «первым», у другого «по счёту» давление в девятнадцать раз выше", () => {
    expect(move({ [A]: { week: 0.95, mode: "first" }, [B]: { week: 0.05 } }, A)).toBeUndefined();
  });

  it("ручной порядок B, A: сессия на A уходит на B; сессия на B остаётся", () => {
    const all = { [A]: { week: 0.1 }, [B]: { week: 0.6 } };
    const ask: Ask = { channel: "other", order: [B, A] };
    expect(move(all, A, ask)).toBe(B);
    expect(move(all, B, ask)).toBeUndefined();
  });

  it("аккаунт выше по лестнице закрыт каналу сессии или её проекту — перенос на него не идёт", () => {
    const all = { [A]: { week: 0.7 }, [B]: { week: 0.1, fableMode: "off" } } satisfies Record<string, Preset>;
    expect(move(all, A, FABLE)).toBeUndefined();
    expect(move({ [A]: { week: 0.7 }, [B]: { week: 0.1 } }, A, { channel: "other", route: { accounts: [A] } })).toBeUndefined();
  });
});

/* ===== Модель флота ===== */

/** sticky — тёплая сессия аккаунт не меняет; control — меняет по правилу контроллера; naive — каждый вызов идёт на верхний аккаунт лестницы. */
type Policy = "sticky" | "control" | "naive";
/** Аккаунт модели. size — единиц в его окне; cap — сколько единиц можно потратить за пять часов (Infinity — лимита нет);
 *  led — аккаунт в плане подписок; outside — расход вне флота, единиц в час, на отрезке часов модели. */
type Acc = { name: string; size: number; left: number; from: number; due: number; cap: number; win: number; five: number; led: boolean; outside?: { rate: number; from: number; to: number } };
type Run = { work: number; lost: number; lostCap: number; moves: number; waste: number; starved: number; wanted: number; supply: number; bad: number; on: Record<string, number[]>; /** куда ушла каждая перенесённая сессия */ movesTo: string[] };
const TICK = HOUR / 6;
const AUTO = { fable: { mode: "auto" as const }, other: { mode: "auto" as const } };
function rng(seed: number) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }

/** Семь аккаунтов по расписанию плана: короткие окна 10x, четыре дня на 5x, обычные недели; у четырёх — пятичасовой лимит (неделя за шесть окон). */
const FLEET = (): Acc[] => ([
  ["w40", 10, 10, 40, 40, 10 / 6, true], ["w32", 10, 10, 32, 32, Infinity, true], ["x5", 5, 5, 96, 96, 5 / 6, true], ["w60", 10, 7, 168, 60, Infinity, false],
  ["w120", 10, 10, 168, 120, 10 / 6, false], ["w150", 10, 10, 168, 150, Infinity, false], ["w20", 10, 4, 40, 20, 10 / 6, true],
] as Array<[string, number, number, number, number, number, boolean]>).map(([name, size, left, len, due, cap, led]) => ({ name: `${name}@example.com`, size, left, from: (due - len) * HOUR, due: due * HOUR, cap, win: -Infinity, five: 0, led }));

/** Запись аккаунта, как её видит машина: счётчик недели с шагом в процент, пятичасовое окно — пока идёт. */
const seen = (a: Acc, t: number): Account => ({
  ok: true, channels: AUTO, ...(a.led ? { strategy: true } : {}),
  limits: {
    seven_day: { used: a.left <= 1e-9 ? 1 : Math.floor(((a.size - a.left) / a.size) * 100) / 100, resets: T0 + a.due, at: T0 + t },
    ...(a.cap < Infinity && t - a.win < 5 * HOUR ? { five_hour: { used: a.five >= a.cap - 1e-9 ? 1 : a.five / a.cap, resets: T0 + a.win + 5 * HOUR, at: T0 + t } } : {}),
  },
});

/** Прогон модели. load — работа флота в долях его лимитов; busyH и idleH — сколько сессия работает и молчит, часов; move — цена переноса тёплой сессии, единиц;
 *  days — длина; start — все сессии с начала работают на этом аккаунте; fleet — аккаунты; shift — событие посреди прогона. */
function simulate(policy: Policy, o: { seed?: number; load?: number; busyH?: number; idleH?: number; move?: number; days?: number; sessions?: number; start?: string; fleet?: () => Acc[]; shift?: (acc: Acc[], t: number) => void } = {}): Run {
  const { seed = 1, load = 0.9, busyH = 2 / 3, idleH = 4 / 3, move = 0.01, days = 14, sessions = 40 } = o;
  const rand = rng(seed), acc = (o.fleet ?? FLEET)(), end = days * DAY;
  const supply = acc.reduce((s, a) => s + a.left, 0) + acc.reduce((s, a) => s + Math.max(0, (end - a.due) / WEEK) * 10, 0);
  const demand = (load * supply) / (end / HOUR), rate = demand / ((sessions * busyH) / (busyH + idleH)), need = rate * (TICK / HOUR);
  const ses = Array.from({ length: sessions }, (_, i) => ({ on: rand() < busyH / (busyH + idleH), at: o.start ?? "", last: o.start ? 0 : -Infinity, machine: i % 2 }));
  const r: Run = { work: 0, lost: 0, lostCap: 0, moves: 0, waste: 0, starved: 0, wanted: 0, supply, bad: 0, on: Object.fromEntries(acc.map((a) => [a.name, []])), movesTo: [] };
  const by = (name: string) => acc.find((a) => a.name === name)!;
  const room = (a: Acc, t: number) => Math.min(a.left, a.cap === Infinity ? Infinity : t - a.win >= 5 * HOUR ? a.cap : a.cap - a.five);
  const spend = (a: Acc, x: number, t: number) => { if (a.cap < Infinity && t - a.win >= 5 * HOUR) { a.win = t; a.five = 0; } a.five += x; a.left -= x; };
  for (let t = 0; t < end; t += TICK) {
    o.shift?.(acc, t);
    for (const a of acc) if (t >= a.due) { r.lost += a.left; if (a.cap < Infinity) r.lostCap += a.left; a.left = 10; a.size = 10; a.from = a.due; a.due += WEEK; a.led = false; if (a.cap < Infinity) a.cap = 10 / 6; }
    // расход вне флота: тот же аккаунт тратит кто-то ещё
    for (const a of acc) if (a.outside && t >= a.outside.from * HOUR && t < a.outside.to * HOUR) spend(a, Math.max(0, Math.min(a.outside.rate * (TICK / HOUR), room(a, t))), t);
    for (const s of ses) if (rand() < (s.on ? TICK / HOUR / busyH : TICK / HOUR / idleH)) s.on = !s.on;
    const busy = ses.filter((s) => s.on);
    for (const a of acc) r.on[a.name]!.push(busy.filter((s) => s.at === a.name).length);
    // записи аккаунтов — раз в шаг; потраченный аккаунт переписывается сразу
    const all = Object.fromEntries(acc.map((a) => [a.name, seen(a, t)]));
    for (const s of busy) {
      r.wanted += need;
      const now = T0 + t;
      const warm = s.at !== "" && t - s.last < HOUR;
      const warmBy: Record<string, number> = {};
      for (const x of ses) if (x !== s && x.machine === s.machine && x.at && t - x.last < HOUR) warmBy[x.at] = (warmBy[x.at] ?? 0) + 1;
      let to: string | undefined;
      if (warm && policy !== "naive" && open(all[s.at], "other", now)) to = (policy === "control" ? steer(all, OTHER, s.at, warmBy, now)?.account : undefined) ?? s.at;
      else to = choose(all, OTHER, warmBy, now).account;
      if (!to) { r.starved += need; continue; }
      const a = by(to);
      if (room(a, t) <= 1e-9) { r.bad++; r.starved += need; continue; }
      if (to !== s.at) {
        if (warm) { r.moves++; r.movesTo.push(to); const w = Math.min(move, room(a, t)); spend(a, w, t); r.waste += w; }
        s.at = to;
      }
      const x = Math.min(need, room(a, t));
      spend(a, x, t); r.work += x; r.starved += need - x; s.last = t;
      all[a.name] = seen(a, t);
    }
  }
  return r;
}

const SEEDS = [1, 2, 3, 4];
const sum = (rs: Run[], k: "work" | "lost" | "lostCap" | "moves" | "waste" | "starved" | "wanted" | "supply" | "bad") => rs.reduce((s, x) => s + x[k], 0);
const many = (policy: Policy, o: Parameters<typeof simulate>[1] = {}) => SEEDS.map((seed) => simulate(policy, { ...o, seed }));
/** Сессии, что работают часами и не остывают: липкая сессия сама аккаунт не сменит. */
const LONG = { busyH: 3, idleH: 1 / 3 };
const X = "w150@example.com";
/** Вторые и третьи сутки аккаунт X тратят вне флота: его темп — 0,067 единицы в час, чужой расход — 0,15. */
const SHARED = () => FLEET().map((a) => (a.name === X ? { ...a, outside: { rate: 0.15, from: 24, to: 72 } } : a));
/** Сколько сессий флота работало на аккаунте X в часы модели от и до, сессие-шагов. */
const presence = (rs: Run[], fromH: number, toH: number) => rs.reduce((x, r) => x + r.on[X]!.slice(fromH * 6, toH * 6).reduce((p, q) => p + q, 0), 0);

// модель считает четырнадцать дней флота на каждом зерне: предел эталона — как у тестов частей машины
describe("контроллер: модель флота на настоящем правиле", { timeout: 20_000 }, () => {
  // слово пользователя 1 дек.: саморегулирующийся
  it("аккаунт отстаёт, десять сессий работают на идущем по темпу — контроллер переводит часть и останавливается: переносов не больше, чем сессий, и ни одного обратно", () => {
    const fleet = (): Acc[] => [
      { name: A, size: 10, left: 9.5, from: -100 * HOUR, due: 68 * HOUR, cap: Infinity, win: -Infinity, five: 0, led: false },
      { name: B, size: 10, left: 1.5, from: -100 * HOUR, due: 68 * HOUR, cap: Infinity, win: -Infinity, five: 0, led: false },
    ];
    const r = simulate("control", { fleet, sessions: 10, busyH: 1e6, idleH: 1e-6, load: 0.3, days: 0.5, start: B, seed: 3 });
    expect(r.moves).toBeGreaterThan(0);
    expect(r.moves).toBeLessThanOrEqual(10);
    expect(r.movesTo.every((to) => to === A)).toBe(true);
  });

  // слово пользователя 1 дек.: пятичасовые окна и лимиты на день должны использоваться максимально
  it("сессии работают часами, у аккаунтов пятичасовой лимит и близкий срок — на таких аккаунтах сгорает меньше, чем у липких сессий; полезной работы не меньше; ни одного вызова на аккаунт с выбранным окном", () => {
    const sticky = many("sticky", LONG), control = many("control", LONG);
    expect(sum(control, "lostCap")).toBeLessThan(sum(sticky, "lostCap"));
    expect(sum(control, "work")).toBeGreaterThanOrEqual(sum(sticky, "work") * 0.99);
    expect(sum(control, "bad") + sum(sticky, "bad")).toBe(0);
  });

  it("работы в полтора раза больше лимитов — полезной работы не меньше, чем у липких сессий: контроллер не тратит лимиты на переносы", () => {
    const o = { ...LONG, load: 1.5 };
    const sticky = many("sticky", o), control = many("control", o);
    expect(sum(control, "work")).toBeGreaterThanOrEqual(sum(sticky, "work") * 0.99);
    expect(sum(control, "bad")).toBe(0);
  });

  // решение агента: перенос стоит перезаписи кэша — контроллер не должен качать сессии
  it("работы меньше лимитов, отстают все — переносов у контроллера втрое меньше, чем при переносе всех на верхний аккаунт", () => {
    const o = { load: 0.6 };
    expect(sum(many("control", o), "moves")).toBeLessThan(sum(many("naive", o), "moves") / 3);
  });

  // слово пользователя 1 дек.: аккаунты используются и вне флота
  it("аккаунт вне флота тратят вдвое быстрее темпа — флот уходит с него: его сессий на аккаунте вдвое меньше, чем без чужого расхода; полезной работы флота не меньше", () => {
    const alone = many("control", LONG), shared = many("control", { ...LONG, fleet: SHARED });
    expect(presence(shared, 48, 72)).toBeLessThan(presence(alone, 48, 72) / 2);
    expect(sum(shared, "work")).toBeGreaterThanOrEqual(sum(alone, "work") * 0.99);
    expect(sum(shared, "bad")).toBe(0);
  });

  // чьё: код — срок аккаунта посреди прогона стал ближе (сброс недели через сутки)
  it("аккаунту посреди прогона осталось до сброса сутки — контроллер переводит на него сессии: к сроку сгорает меньше, чем у липких", () => {
    const shift = (acc: Acc[], t: number) => { if (t === 30 * HOUR) { const a = acc.find((x) => x.name === X)!; a.led = true; a.from = 30 * HOUR; a.due = 54 * HOUR; } };
    const o = { ...LONG, shift, days: 3 };
    expect(sum(many("control", o), "lost")).toBeLessThan(sum(many("sticky", o), "lost"));
  });
});

// Таблица модели — для страницы дизайна: SB2_MODEL=1 npx vitest run test/controller.test.ts -t таблица --testTimeout 300000
describe.runIf(process.env.SB2_MODEL)("модель: таблица", () => {
  it("таблица", () => {
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    const out: string[] = [];
    for (const [word, shape] of [["часто остывают", {}], ["работают часами", LONG]] as const) for (const load of [0.6, 0.9, 1.5]) {
      const base = sum(many("sticky", { ...shape, load }), "work");
      for (const p of ["sticky", "naive", "control"] as Policy[]) {
        const r = many(p, { ...shape, load });
        out.push(`${word} · ${pct(load)} · ${p.padEnd(7)} работа ${pct(sum(r, "work") / base - 1).padStart(7)} · сгорело ${pct(sum(r, "lost") / sum(r, "supply")).padStart(6)} (с 5ч-лимитом ${pct(sum(r, "lostCap") / sum(r, "supply")).padStart(5)}) · без аккаунта ${pct(sum(r, "starved") / sum(r, "wanted")).padStart(6)} · переносов/сутки ${(sum(r, "moves") / SEEDS.length / 14).toFixed(0).padStart(4)} · кэш ${pct(sum(r, "waste") / sum(r, "supply")).padStart(5)}`);
      }
    }
    const alone = many("control", LONG), shared = many("control", { ...LONG, fleet: SHARED });
    out.push(`вне флота: сессий на аккаунте 48–72 ч ${presence(alone, 48, 72)} → ${presence(shared, 48, 72)} · работа ${sum(alone, "work").toFixed(0)} → ${sum(shared, "work").toFixed(0)} · сгорело ${sum(alone, "lost").toFixed(1)} → ${sum(shared, "lost").toFixed(1)}`);
    process.stdout.write(`\n${out.join("\n")}\n`);
  });
});
