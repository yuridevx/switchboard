// Эталоны правила выбора аккаунта: лестница, давление, горячий аккаунт, запас Fable и час «закрыт до» — на настоящем правиле договора,
// тем же путём, что на флоте: служба ключей считает лестницу из окон (ladderOf), посредник машины берёт её строки под канал
// и проект сессии (ladderRungs), снимает прошедшие часы и выбирает аккаунт (chooseAccount). Часы — часы теста.
// Источник свойства — над каждым эталоном.
import { describe, expect, it } from "vitest";
import { accountLimits, channelOpen as open, channelPace as pace, channelRemainder, channelFact as fact, channelReserve as reserve, chooseAccount, ladderOf, ladderRungs, type AccountSeen as Account, type Channel } from "./index.ts";

/** Чья сессия спрашивает: её канал и пул её проекта — имена ресурсов (не назван — проекту даны все ресурсы). */
type Ask = { channel: Channel; pool?: string[] };
const PROJECT = "site";
/** Строки лестницы службы под канал и проект сессии — вход выбора. Лестница посчитана на час at (не назван — сейчас), машина читает её в час now:
 *  часы «закрыт до» и «остынет в», которые к now прошли, она снимает. */
const rungs = (all: Record<string, Account>, ask: Ask, now: number, at = now) =>
  ladderRungs(ladderOf(all, [{ project: PROJECT, ...(ask.pool ? { pools: ["main"] } : { all: true as const }) }], ask.pool ? [{ name: "main", accounts: ask.pool }] : [], at), ask.channel, PROJECT)
    .map(({ until, kept, hotUntil, ...r }) => ({ ...r, ...(until === undefined || (until > 0 && until <= now) ? {} : { until, ...(kept ? { kept } : {}) }), ...(hotUntil !== undefined && hotUntil > now ? { hotUntil } : {}) }));
const choose = (all: Record<string, Account>, ask: Ask, warm: Record<string, number>, now: number) => chooseAccount(rungs(all, ask, now), warm);

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 11, 1, 12, 0, 0);
const A = "a@example.com", B = "b@example.com", C = "c@example.com";
type Mode = "off" | "auto" | "first";
/** Запись аккаунта на часах T0: неделя потрачена на week, до сброса hours часов; five — пятичасовое окно; fable — окно Fable;
 *  fiveIn — через сколько часов оно сбросится (не названо — через два); keep — метка «беречь Fable». */
type Preset = { week?: number; hours?: number; fable?: number; five?: number; fiveIn?: number; mode?: Mode; fableMode?: Mode; keep?: boolean };
const record = (p: Preset): Account => ({
  ok: true, channels: { fable: { mode: p.fableMode ?? p.mode ?? "auto" }, other: { mode: p.mode ?? "auto" } }, ...(p.keep ? { keep: true } : {}),
  limits: {
    ...(p.week !== undefined ? { seven_day: { used: p.week, resets: T0 + (p.hours ?? 84) * HOUR, at: T0 } } : {}),
    ...(p.fable !== undefined ? { seven_day_overage_included: { used: p.fable, resets: T0 + (p.hours ?? 84) * HOUR, at: T0 } } : {}),
    ...(p.five !== undefined ? { five_hour: { used: p.five, resets: T0 + (p.fiveIn ?? 2) * HOUR, at: T0 } } : {}),
  },
});
const book = (all: Record<string, Preset>) => Object.fromEntries(Object.entries(all).map(([n, p]) => [n, record(p)]));
const OTHER: Ask = { channel: "other" }, FABLE: Ask = { channel: "fable" };
const pick = (all: Record<string, Preset>, ask: Ask = OTHER, warm: Record<string, number> = {}) => choose(book(all), ask, warm, T0).account;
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
    expect([0.2, 0.7].map((used) => used < pace(record(all[A]), "other", T0))).toEqual([true, false]);
    expect(pick(all)).toBe(A);
  });

  // чьё: дизайн «Ресурсы и план», цикл «платёж и сразу кенсел» — за концом оплаты лимита нет: недельный остаток тратят к нему
  it("подписка кончается раньше сброса недели — срок траты её конец: такой аккаунт берётся первым; кончилась — не берётся", () => {
    const at = (paid: number) => ({ [A]: { ...record({ week: 0.4 }), paid: T0 + paid * HOUR }, [B]: record({ week: 0.3 }) });
    const run = (paid: number) => choose(at(paid), OTHER, {}, T0);
    expect(run(20).account).toBe(A);
    expect(run(20).candidates.find((c) => c.account === A)!.pressure).toBeCloseTo((0.6 * 168) / 20, 5);
    // оплачен дольше недели — срок прежний, час её сброса
    expect(run(200).account).toBe(B);
    expect(run(-1).candidates.map((c) => c.account)).toEqual([B]);
  });

  // решение совета «Ресурсы и план» (пункт 4): кандидаты сессии — ресурсы пулов её проекта
  it("проекту дан пул из B и C — выбор только между ними; сессия проекта со всеми ресурсами берёт любой", () => {
    const all = { [A]: { week: 0.05 }, [B]: { week: 0.4 }, [C]: { week: 0.6 } };
    expect(pick(all, { channel: "other", pool: [B, C] })).toBe(B);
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

  // чьё: код — давление считается от часа сброса недели
  it("до сброса недели 20 часов, потрачено 30 % — давление 0,7 × 168 ÷ 20 = 5,88", () => {
    const r = choose(book({ [A]: { week: 0.3, hours: 20 } }), OTHER, {}, T0).candidates[0]!;
    expect(r.pressure).toBeCloseTo(5.88);
  });

  // чьё: код — сессии, открытые разом, расходятся по аккаунтам сами
  it("давление двух аккаунтов 1,6 и 1,2, на первом уже сидит тёплая сессия — новая берёт второй", () => {
    expect(pick({ [A]: { week: 0.2 }, [B]: { week: 0.4 } }, OTHER, { [A]: 1 })).toBe(B);
  });
});

// слово владельца 29 дек.: аккаунт с близким сбросом тратится раньше дальнего; нажатие «все сюда» — о неделе, в которую нажали (дизайн «Сначала то, что скоро сгорит»)
describe("тёплая сессия и близкий сброс", () => {
  it("свой сбрасывается через 131 ч, соседний — через 12 ч при 23 % потраченного: переходит; соседний горяч или срок у них близкий — остаётся", () => {
    const own = record({ week: 0.11, hours: 131 }), go = (b: Account) => chooseAccount(rungs({ [A]: own, [B]: b }, OTHER, T0), {}, undefined, A).account;
    expect(go(record({ week: 0.23, hours: 12 }))).toBe(B);
    expect(go(record({ week: 0.23, hours: 12, five: 0.6, fiveIn: 3 }))).toBe(A);
    expect(go(record({ week: 0.11, hours: 100 }))).toBe(A);
  });

  it("«все сюда» нажали 10 ч назад: до сброса недели час нажатия в лестнице есть, после сброса — нет", () => {
    const at = (hours: number) => fact({ ...record({ week: 0.2, hours }), channels: { other: { mode: "auto", pull: T0 - 10 * HOUR } } }, "other", T0).pull;
    expect([at(12), at(165)]).toEqual([T0 - 10 * HOUR, undefined]);
    // нетронутая неделя Gemini идёт с первого вызова, а он пришёл через минуту после нажатия: нажали об этой неделе
    expect(at(158 + 1 / 60)).toBe(T0 - 10 * HOUR);
  });

  // чьё: совет 29 дек. (w1567) — месяц Kimi календарный: в месяце из 31 дня нажатие первых суток пропадало
  it("«все сюда» у Kimi: нажатие первого часа месяца из 31 дня в лестнице есть, а прошлого месяца — нет", () => {
    const start = Date.UTC(2027, 0, 3), reset = Date.UTC(2027, 1, 3);
    const at = (pull: number) => fact({ ok: true, kind: "kimi", channels: { kimi: { mode: "auto", pull } }, limits: { "kimi-month": { used: 0.1, resets: reset, at: start } } }, "kimi", start + 2 * HOUR).pull;
    expect([at(start + HOUR), at(start - HOUR)]).toEqual([start + HOUR, undefined]);
  });
});

describe("давление: эталоны выбора", () => {
  // эталон 1 · слово пользователя 1 дек.: длина окна не переворачивает порядок
  it("неделя с остатком 40 % на 18 ч и аккаунт под стратегией с остатком 90 % на 36 ч — давление 3,73 и 4,2: берётся второй", () => {
    const all = { [A]: { week: 0.6, hours: 18 }, [B]: { week: 0.1, hours: 36 } };
    expect(cands(all, "pressure")).toEqual([[A, 3.73], [B, 4.2]]);
    expect(pick(all)).toBe(B);
  });

  // эталон 2 · чьё: код — короткий остаток недели
  it("нетронутый аккаунт под стратегией со сбросом через 27 ч и неделя с остатком 60 % на 60 ч — давление 6,22 против 1,68: берётся первый", () => {
    const all = { [A]: { week: 0, hours: 27 }, [B]: { week: 0.4, hours: 60 } };
    expect(cands(all, "pressure")).toEqual([[A, 6.22], [B, 1.68]]);
    expect(pick(all)).toBe(A);
  });

  // эталон 3 · слово пользователя 1 дек.: дожжённое окно не держит флот
  it("под стратегией потрачено 92 % за 12 ч до срока, неделя потрачена на 15 % за 36 ч до сброса — новая сессия берёт неделю", () => {
    const all = { [A]: { week: 0.92, hours: 12 }, [B]: { week: 0.15, hours: 36 } };
    expect(pick(all)).toBe(B);
  });

  // эталон 4 · чьё: код — остаток перед самым сбросом не сгорает
  it("остаток 40 % на 4 ч и остаток 100 % на 150 ч — давление 16,8 и 1,12: берётся первый", () => {
    const all = { [A]: { week: 0.6, hours: 4 }, [B]: { week: 0, hours: 150 } };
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
});

describe("запас Fable: остаток обычных моделей на аккаунте с меткой", () => {
  // решение совета «Ресурсы и план» (пункт 5): запас = min(остаток недели, доля потолка × остаток окна Fable, доля потолка × доля оставшегося времени недели)
  it("половина недели впереди, Fable не тронут: запас — четверть недели, обычным остаётся 0,55 из 0,8; без метки — 0,8; остаток Fable запас не меняет", () => {
    const kept = record({ week: 0.2, fable: 0, keep: true }), free = record({ week: 0.2, fable: 0 });
    expect(reserve(kept, "other", T0)).toBeCloseTo(0.25);
    expect([channelRemainder(kept, "other", T0), channelRemainder(free, "other", T0)].map((x) => Math.round(x * 100) / 100)).toEqual([0.55, 0.8]);
    expect([channelRemainder(kept, "fable", T0), reserve(kept, "fable", T0), reserve(free, "other", T0)]).toEqual([0.5, 0, 0]);
  });

  it("запас не больше того, что Fable ещё может взять: окно Fable выбрано на 90 % — запас 0,05; выбрано целиком — запаса нет", () => {
    expect(reserve(record({ week: 0.5, fable: 0.9, keep: true }), "other", T0)).toBeCloseTo(0.05);
    expect(reserve(record({ week: 0.5, fable: 1, keep: true }), "other", T0)).toBe(0);
  });

  // решение совета (Astra, Fable): час «закрыт до» у запаса — когда сжимающийся запас станет меньше остатка: срок − остаток недели × 336 ч
  it("остаток недели 10 % целиком под запасом: обычным аккаунт закрыт до часа «срок − 33,6 ч», причина — запас, не сброс недели; Fable открыт", () => {
    const a = record({ week: 0.9, fable: 0.5, keep: true }), opens = T0 + 84 * HOUR - 0.1 * 336 * HOUR;
    expect(fact(a, "other", T0)).toMatchObject({ until: opens, kept: true });
    expect(fact(a, "fable", T0).until).toBeUndefined();
    expect(open(a, "fable", T0)).toBe(true);
    // выбрана сама неделя — закрыт до её сброса, и запас тут ни при чём
    expect(fact(record({ week: 1, fable: 0.5, keep: true }), "other", T0)).toEqual({ mode: "auto", pressure: 0, until: T0 + 84 * HOUR });
  });

  it("без новых ответов провайдера: в названный час аккаунт из-под запаса достаётся холодной сессии — и по прежней лестнице, и по посчитанной заново", () => {
    const all = book({ [A]: { week: 0.9, fable: 0.5, keep: true } }), opens = T0 + 84 * HOUR - 0.1 * 336 * HOUR;
    expect(choose(all, OTHER, {}, T0)).toEqual({ candidates: [], wait: opens, why: "kept" });
    expect(chooseAccount(rungs(all, OTHER, opens - 1, T0)).account).toBeUndefined();
    expect(chooseAccount(rungs(all, OTHER, opens, T0)).account).toBe(A);
    expect(choose(all, OTHER, {}, opens + 60_000).account).toBe(A);
  });
});

// чьё: слово владельца 22 дек. («после ресета резерв фейбл неправильно считается») — провайдер обнулил неделю за 48 ч до срока, час сброса прежний
describe("запас Fable после сброса недели посреди цикла", () => {
  /** Неделя на часах T0: потрачено week, до срока 48 ч; последний раз нетронутой её видели ago часов назад. */
  const again = (week: number, ago: number, fable = 0) => {
    const a = record({ week, hours: 48, fable, keep: true });
    a.limits.seven_day!.zero = T0 - ago * HOUR;
    return a;
  };
  it("неделя обнулена только что — запас целого окна Fable половина недели; через сутки — четверть; к сроку — ноль", () => {
    const a = again(0, 0);
    expect(reserve(a, "other", T0)).toBeCloseTo(0.5);
    expect(channelRemainder(a, "other", T0)).toBeCloseTo(0.5);
    expect(reserve(a, "other", T0 + 24 * HOUR)).toBeCloseTo(0.25);
    expect(reserve(a, "other", T0 + 48 * HOUR - 1)).toBeCloseTo(0);
  });

  it("час нуля прошлой недели длину не меняет: запас тот же, что без него", () => {
    expect(reserve(again(0.2, 140), "other", T0)).toBeCloseTo(reserve(record({ week: 0.2, hours: 48, fable: 0, keep: true }), "other", T0));
  });

  it("остаток недели целиком под запасом: час «закрыт до» — по той же длине траты, и в этот час аккаунт открыт", () => {
    // неделя обнулена сутки назад, длина траты 72 ч, остаток 20 %: запас станет им за 72 × 0,2 ÷ 0,5 = 28,8 ч до срока
    const a = again(0.8, 24), opens = T0 + (48 - 28.8) * HOUR;
    expect(fact(a, "other", T0)).toMatchObject({ kept: true, until: expect.closeTo(opens, -1) });
    expect([open(a, "other", opens - 60_000), open(a, "other", opens + 60_000)]).toEqual([false, true]);
  });
});

describe("горячий аккаунт: пять часов идут быстрее времени", () => {
  // решение совета «Ресурсы и план» (пункт 5): час «остынет в» = начало окна + потрачено × длина черты
  it("от окна прошло два часа из пяти: потрачено 60 % — горяч ещё час; потрачено 30 % — остыл, поля нет", () => {
    expect(fact(record({ week: 0.2, five: 0.6, fiveIn: 3 }), "other", T0).hotUntil).toBe(T0 + HOUR);
    expect(fact(record({ week: 0.2, five: 0.3, fiveIn: 3 }), "other", T0)).toEqual({ mode: "auto", pressure: expect.any(Number) });
  });

  it("черта идёт до срока аккаунта, если он раньше конца окна: неделя сбросится через час — те же 50 % за два часа уже не горячи; конец пяти часов неизвестен — не горяч", () => {
    expect(fact(record({ week: 0.2, five: 0.5, fiveIn: 3 }), "other", T0).hotUntil).toBe(T0 + 0.5 * HOUR);
    expect(fact(record({ week: 0.2, hours: 1, five: 0.5, fiveIn: 3 }), "other", T0).hotUntil).toBeUndefined();
    const blind = record({ week: 0.2 });
    blind.limits.five_hour = { used: 0.9, resets: 0, at: T0 };
    expect(fact(blind, "other", T0).hotUntil).toBeUndefined();
  });

  it("горячий аккаунт не получает новую сессию при не горячем, хотя его давление выше; остынет — берётся он", () => {
    const all = book({ [A]: { week: 0.1, five: 0.6, fiveIn: 3 }, [B]: { week: 0.7 } });
    expect(choose(all, OTHER, {}, T0).account).toBe(B);
    expect(choose(all, OTHER, {}, T0 + HOUR).account).toBe(A);
  });

  // чьё: слово владельца 16 дек. — единственный открытый аккаунт в начале окна горяч от малого расхода и «очень сильно тормозит работу»
  it("единственный аккаунт горяч, на нём тёплая сессия машины: холодная берёт его сразу, отказа и ожидания нет", () => {
    const all = book({ [A]: { week: 0.1, five: 0.6, fiveIn: 3 } });
    expect(choose(all, OTHER, { [A]: 1 }, T0)).toMatchObject({ account: A });
    expect(choose(all, OTHER, { [A]: 1 }, T0).wait).toBeUndefined();
    // одинокий горячий без тёплых сессий берётся сразу
    expect(choose(all, OTHER, {}, T0).account).toBe(A);
  });
});

describe("окна аккаунта для страницы", () => {
  // дизайн «Ресурсы и план», пункт 9: число запаса отдаёт служба ключей, страница не считает; горячий аккаунт страница помечает часом службы
  it("у недели — запас Fable и час «остынет в» тем же правилом, что в лестнице; запаса нет и аккаунт остыл — полей нет", () => {
    const kept = record({ week: 0.2, fable: 0.5, keep: true, five: 0.6, fiveIn: 3 });
    const week = (a: Account) => accountLimits(a, T0).find((l) => l.name === "seven_day")!;
    expect(week(kept).reserve).toBe(reserve(kept, "other", T0));
    expect(week(kept).reserve).toBeCloseTo(0.25);
    expect(week(kept).hotUntil).toBe(fact(kept, "other", T0).hotUntil);
    expect(week(kept).hotUntil).toBe(T0 + HOUR);
    const plain = week(record({ week: 0.2, fable: 0.5, five: 0.3, fiveIn: 3 }));
    expect("reserve" in plain || "hotUntil" in plain).toBe(false);
    // окно своего потолка и пять часов этих полей не несут
    for (const l of accountLimits(kept, T0).filter((x) => x.name !== "seven_day")) expect("reserve" in l || "hotUntil" in l).toBe(false);
  });
  // чьё: 🔒 «заливка — сколько потрачено, красное — окно выбрано» (дизайн «Ресурсы и план»): причину, которой по окну не видно, служба говорит словом
  it("что закрыто: выбранное окно — full и час его сброса; не оплачен и запас Fable — слово у полосы канала; то же правило, что в лестнице", () => {
    const of = (a: Account) => Object.fromEntries(accountLimits(a, T0).map((l) => [l.name, [l.full, l.shut, l.opens]]));
    expect(of(record({ week: 1, fable: 0.5, five: 1, fiveIn: 3 }))).toEqual({ seven_day: [true, undefined, T0 + 84 * HOUR], seven_day_overage_included: [undefined, undefined, undefined], five_hour: [true, undefined, T0 + 3 * HOUR] });
    // подписка кончилась: окна живы, а каналы закрыты — оба; часа открытия нет: его даёт платёж
    expect(of({ ...record({ week: 0.4, fable: 0.5, five: 0.1 }), paid: T0 - HOUR })).toEqual({ seven_day: [undefined, "не оплачен", undefined], seven_day_overage_included: [undefined, "не оплачен", undefined], five_hour: [undefined, undefined, undefined] });
    // остаток недели целиком в запасе: обычным моделям закрыт до часа из лестницы, окно Fable открыто
    const kept = record({ week: 0.8, fable: 0, keep: true });
    expect(fact(kept, "other", T0).kept).toBe(true);
    expect(of(kept)).toEqual({ seven_day: [undefined, "запас Fable", fact(kept, "other", T0).until], seven_day_overage_included: [undefined, undefined, undefined] });
    // ответил сверх окна — окно выбрано, но не закрывает
    const over = record({ week: 1 });
    over.limits.seven_day!.over = true;
    expect(of(over)).toEqual({ seven_day: [undefined, undefined, undefined] });
  });
});

// чьё: решение дизайна «Ресурсы и план» 7 дек. по стопу совета — канал с окном over открыт, его остаток и давление — 0: кредиты к сбросу недели
// не сгорают, аккаунт с живой подпиской идёт выше; пять часов over аккаунт горячим не делают
describe("окно over: аккаунт отвечает сверх окна", () => {
  const CODEX: Ask = { channel: "codex" };
  const gpt = (week: number, over?: true, five?: { used: number; over?: true }): Account => ({
    ok: true, kind: "chatgpt", channels: {},
    limits: {
      "codex-weekly": { used: week, resets: T0 + 84 * HOUR, at: T0, ...(over ? { over } : {}) },
      ...(five ? { "codex-5h": { used: five.used, resets: T0 + 2 * HOUR, at: T0, ...(five.over ? { over: five.over } : {}) } } : {}),
    },
  });
  it("два ChatGPT: неделя over и неделя 50 % — первым идёт аккаунт с остатком подписки; у over давление 0", () => {
    const got = choose({ [A]: gpt(1, true), [B]: gpt(0.5) }, CODEX, {}, T0);
    expect(got.account).toBe(B);
    expect(got.candidates.map((c) => [c.account, c.pressure > 0])).toEqual([[A, false], [B, true]]);
  });
  it("один ChatGPT с неделей over — открыт и выдаётся сессии; та же неделя без over (отказ 429) — закрыт до сброса", () => {
    expect(open(gpt(1, true), "codex", T0)).toBe(true);
    expect(choose({ [A]: gpt(1, true) }, CODEX, {}, T0).account).toBe(A);
    expect(fact(gpt(1, true), "codex", T0).until).toBeUndefined();
    expect(open(gpt(1), "codex", T0)).toBe(false);
    expect(fact(gpt(1), "codex", T0).until).toBe(T0 + 84 * HOUR);
  });
  // чьё: решение дизайна «Ресурсы и план» 7 дек. по несогласию совета — ответ сверх пяти часов тоже кредиты: остаток канала 0 при любом окне over
  it("два ChatGPT: неделя 30 % с пятью часами over и неделя 50 % — первым идёт второй; у первого давление 0, он открыт", () => {
    const a = gpt(0.3, undefined, { used: 1, over: true });
    const got = choose({ [A]: a, [B]: gpt(0.5) }, CODEX, {}, T0);
    expect(got.account).toBe(B);
    expect(got.candidates.find((c) => c.account === A)).toMatchObject({ pressure: 0, score: 0 });
    expect(open(a, "codex", T0)).toBe(true);
  });
  // чьё: замечание совета 7 дек. — при used > 1 давление отрицательное, а квадрат в счёте поднимает аккаунт наверх
  it("провайдер назвал 120 %: остаток не ниже нуля — счёт 0 и с over, и у закрытого окна", () => {
    expect(choose({ [A]: gpt(1.2, true), [B]: gpt(0.9) }, CODEX, {}, T0).candidates.find((c) => c.account === A)).toMatchObject({ pressure: 0, score: 0 });
    expect(channelRemainder(gpt(1.2), "codex", T0)).toBe(0);
    expect(fact(gpt(1.2), "codex", T0).pressure).toBe(0);
  });
  it("пять часов over: аккаунт не горяч и открыт; пять часов 100 % без over — закрыт", () => {
    const a = gpt(0.3, undefined, { used: 1, over: true });
    expect(fact(a, "codex", T0).hotUntil).toBeUndefined();
    expect(choose({ [A]: a }, CODEX, { [A]: 1 }, T0).account).toBe(A);
    expect(open(gpt(0.3, undefined, { used: 1 }), "codex", T0)).toBe(false);
  });
});

describe("окно Fable и неделя", () => {
  // решение совета (Neon): нетронутый аккаунт для Fable не выглядит наполовину пустым
  it("давление Fable считается в долях его потолка: у нетронутого аккаунта оно 1 — как у обычных моделей", () => {
    const a = record({});
    expect([fact(a, "fable", T0).pressure, fact(a, "other", T0).pressure]).toEqual([1, 1]);
    expect(fact(record({ week: 0.2, fable: 0.5 }), "fable", T0).pressure).toBeCloseTo(1);
  });

  // ошибка бэклога: после обнуления недели запись окна Fable оставалась старой и занижала остаток Fable
  it("неделя обнулилась, запись окна Fable старше и говорит «выбрано»: живой она не считается — остаток Fable равен потолку, канал открыт", () => {
    const a = record({ week: 0.02, hours: 160 });
    a.limits.seven_day_overage_included = { used: 1, resets: T0 + 100 * HOUR, at: T0 - 10 * HOUR };
    expect(channelRemainder(a, "fable", T0)).toBe(0.5);
    expect(open(a, "fable", T0)).toBe(true);
    // запись окна Fable свежее недели либо неделе не противоречит — живая: канал закрыт
    expect(open({ ...a, limits: { ...a.limits, seven_day_overage_included: { used: 1, resets: T0 + 100 * HOUR, at: T0 + 1 } } }, "fable", T0)).toBe(false);
    expect(open({ ...a, limits: { ...a.limits, seven_day: { used: 0.6, resets: T0 + 160 * HOUR, at: T0 } } }, "fable", T0)).toBe(false);
  });
});
