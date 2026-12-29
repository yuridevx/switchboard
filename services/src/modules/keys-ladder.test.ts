// Эталоны лестницы аккаунтов: её считает служба ключей — одним ответом по всем аккаунтам, каналам и проектам.
// Источник: дизайн «Посредник и ключи» (шаг «служба: лестница»), согласован советом 9/9/9; условия совета — у каждого эталона.
import { afterEach, describe, expect, it, vi } from "vitest";
import { channelRungs, chooseAccount, ladderRungs, type Ladder, type LadderAccount, keysFresh, keysList, type Reply, utcWord } from "@sb/protocol";
import type { Outside } from "../env.ts";
import { fire, type Stand, stand } from "../../test/stand.ts";
import { list as timers } from "./clock/clock.ts";
import { appliedShop, board, ticket } from "../../test/workshop.ts";

afterEach(() => vi.useRealTimers());

const HOUR = 3_600_000;
const A = "claude/owl@example.com", B = "claude/fox@example.com";
/** Часы теста: час, на который считается лестница. */
const T = Math.floor(Date.now() / HOUR) * HOUR + 48 * HOUR;
const clock = (t = T) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(t); };
const good = (r: Reply): Ladder => { expect(r).toMatchObject({ ok: true }); return r.result as Ladder; };
async function accounts(s: Stand, names = [A, B]) {
  for (const n of names) expect(await s.ask("keys.set", { name: n, protocol: "claude", value: `sk-ant-oat01-${n}-aaaa` })).toMatchObject({ ok: true });
}
type Win = { name: string; used: number; resets?: number; at: number };
const limits = (s: Stand, name: string, list: Win[], more: Record<string, unknown> = {}) => s.ask("keys.limits", { name, limits: list, ...more }, "klaptop");
const ladder = async (s: Stand) => good(await s.ask("keys.ladder", {}, "klaptop"));
const of = (l: Ladder, name: string): LadderAccount => l.accounts.find((a) => a.name === name)!;

describe("лестница аккаунтов — служба ключей", () => {
  // чьё: совет, условие Neon — seenAt и pull в лестнице, одним ответом по всем каналам и проектам
  it("1 · лестница — только машине; аккаунт без окон: флот ответа не видел (seenAt 0), каналы его вида открыты, давление нетронутой недели и нетронутого потолка Fable — 1", async () => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    await s.ask("keys.set", { name: "router", protocol: "anthropic", value: "sk-router", base: "https://api.example.com" });
    expect(await s.ask("keys.ladder", {}, "kyura1")).toMatchObject({ ok: false });
    expect(await ladder(s)).toEqual({ at: T, routes: [], pools: [], accounts: [{ name: A, kind: "claude", tail: "aaaa", ok: true, seenAt: 0, channels: { fable: { mode: "auto", pressure: 1 }, other: { mode: "auto", pressure: 1 } } }] });
  });

  it("2 · канал закрыт до часа сброса — until равен этому часу; окно без часа сброса — until 0; seenAt — когда флот последний раз видел ответ аккаунта", async () => {
    clock();
    const s = stand();
    await accounts(s);
    await limits(s, A, [{ name: "seven_day", used: 0.4, resets: T + 90 * HOUR, at: T - 60_000 }, { name: "five_hour", used: 1, resets: T + 3 * HOUR, at: T - 30_000 }]);
    const l = good(await limits(s, B, [{ name: "seven_day", used: 1, at: T - 10_000 }]));
    expect(of(l, A)).toMatchObject({ seenAt: T - 30_000, channels: { fable: { until: T + 3 * HOUR }, other: { until: T + 3 * HOUR } } });
    expect(of(l, B)).toMatchObject({ seenAt: T - 10_000, channels: { fable: { until: 0, pressure: 0 }, other: { until: 0, pressure: 0 } } });
    // час сброса прошёл — канал снова открыт: лестница считается на час вопроса
    vi.setSystemTime(T + 3 * HOUR + 1);
    expect(of(await ladder(s), A).channels.other!.until).toBeUndefined();
  });

  // чьё: совет, условие Astra — лестница не называет открытым аккаунт, чей вход умер на текущей версии tail; на новой версии — снова открыт
  it("3 · вход умер на версии A: аккаунт закрыт каналам и машинам уходит «ключи изменились»; значение сменили на B — ok снова true; отказ прежней версии новую не закрывает", async () => {
    clock();
    const s = stand();
    await accounts(s);
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    const base = told();
    const dead = of(good(await limits(s, A, [], { dead: { tail: "aaaa" } })), A);
    expect(dead).toMatchObject({ ok: false, why: "вход не принят", tail: "aaaa", channels: { fable: { until: 0 }, other: { until: 0 } } });
    expect(told()).toBe(base + 1);
    expect(chooseAccount(channelRungs(await ladder(s), "other")).account).toBe(B);
    // второе сообщение о той же версии ничего не меняет
    await limits(s, A, [], { dead: { tail: "aaaa" } });
    expect(told()).toBe(base + 1);
    await s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new-bbbb" });
    expect(of(await ladder(s), A)).toMatchObject({ ok: true, tail: "bbbb" });
    expect(of(await ladder(s), A).channels.other!.until).toBeUndefined();
    // опоздавший отказ прежней версии
    expect(of(good(await limits(s, A, [], { dead: { tail: "aaaa" } })), A).ok).toBe(true);
  });

  // чьё: совет, условие Neon — keys.limits несёт project при «вход умер»
  it("4 · «вход умер» с проектом — событие проекту: тикет по ключу аккаунта на доске событий; повтор о той же версии второго события не даёт", async () => {
    const { s } = await appliedShop();
    await accounts(s, [A]);
    good(await limits(s, A, [], { dead: { tail: "aaaa", project: "site" } }));
    good(await limits(s, A, [], { dead: { tail: "aaaa", project: "site" } }));
    const open = await board(s);
    expect(open).toMatchObject([{ key: `account/${A}`, count: 1 }]);
    expect((await ticket(s, open[0]!.id)).machine).toBe(`${A}: провайдер не принял вход аккаунта — аккаунт выбыл из выбора; замените токен во «Флоте»`);
  });

  it("«вход умер» от машины участника: событие — только проекту, где её владелец участник", async () => {
    const { s } = await appliedShop();
    s.state.projects = [...s.state.projects, { id: "app", name: "Приложение", members: ["~oleg@example.com"] }];
    await accounts(s, [A]);
    expect(await s.ask("keys.route", { project: "app", all: true })).toMatchObject({ ok: true });
    good(await s.ask("keys.limits", { name: A, limits: [], dead: { tail: "aaaa", project: "site" } }, "kolegm"));
    expect(await board(s)).toEqual([]);
  });

  // чьё: факт — прод, 5 дек.: Anthropic отказывает аккаунту с кончившейся подпиской 403 «OAuth authentication is currently not allowed for this organization.»;
  // совет «замените токен» для него неверен (тикет «причина словами провайдера», дизайн «Ресурсы и план»)
  it("4а · «вход умер» со словами провайдера: why ресурса — эти слова и в лестнице, и в keys.list; событие называет их и совета «замените токен» не даёт; новый вход снимает причину вместе с отметкой", async () => {
    const WORDS = "OAuth authentication is currently not allowed for this organization.";
    const { s } = await appliedShop();
    await accounts(s, [A]);
    const listed = async () => (good(await s.ask("keys.list", {})) as unknown as { keys: Array<{ name: string; ok: boolean; why?: string }> }).keys.find((a) => a.name === A)!;
    expect(of(good(await limits(s, A, [], { dead: { tail: "aaaa", project: "site", why: WORDS } })), A)).toMatchObject({ ok: false, why: WORDS });
    expect(await listed()).toMatchObject({ ok: false, why: WORDS });
    const open = await board(s);
    expect(open).toHaveLength(1);
    const text = (await ticket(s, open[0]!.id)).machine;
    expect(text).toContain(WORDS);
    expect(text).not.toContain("замените");
    await s.ask("keys.set", { name: A, protocol: "claude", value: "sk-ant-oat01-new-bbbb" });
    const fresh = await listed();
    expect(fresh.ok).toBe(true);
    expect(fresh.why).toBeUndefined();
  });

  // чьё: факт прода 28 дек. 2026 — Google закрыл аккаунт до подтверждения владельца (w1553); токен доступа Google живёт час, и новый токен аккаунта не открывает
  it("4в · провайдер закрыл сам аккаунт Gemini: обмена входа нет, отметка переживает новый токен, событие проекту одно; ответ возвращает аккаунт", async () => {
    clock();
    const { s } = await appliedShop(), G = "gemini/owl@example.com", why = "Verify your account to continue.";
    let n = 0;
    s.state.net = () => Response.json({ access_token: `at-${++n}aaa${n}`, expires_in: 3600 });
    expect(await s.ask("keys.set", { name: G, protocol: "gemini", value: JSON.stringify({ refresh_token: "rt", client_id: "c", client_secret: "x" }) })).toMatchObject({ ok: true });
    const tail = async () => of(await ladder(s), G).tail, was = await tail(), swaps = n;
    expect(of(good(await limits(s, G, [], { dead: { tail: was, project: "site", why } })), G)).toMatchObject({ ok: false, why, refusedAt: T });
    expect([n, (await board(s)).length]).toEqual([swaps, 1]);
    // срок токена прошёл: машина взяла новый, а аккаунт всё ещё закрыт
    vi.setSystemTime(T + HOUR);
    expect(await s.ask("keys.value", { name: G }, "klaptop")).toMatchObject({ ok: true });
    expect(await tail()).not.toBe(was);
    expect(of(await ladder(s), G)).toMatchObject({ ok: false, why });
    expect(of(good(await limits(s, G, [], { dead: { tail: await tail(), project: "site", why } })), G)).toMatchObject({ ok: false, refusedAt: T + HOUR });
    expect([n, (await board(s)).length]).toEqual([swaps + 1, 1]);
    // выключить и включить закрытый аккаунт — обмена не назначает: он бы записал в журнал «у аккаунта новый вход, он в выборе» (w1559)
    for (const mode of ["off", "auto"]) expect(await s.ask("keys.set", { name: G, protocol: "gemini", channels: { gemini: { mode }, "3p": { mode } } })).toMatchObject({ ok: true });
    expect(await timers(s.env, s.fleet, "keys.cure")).toEqual([]);
    // ответы на запросы, посланные до отказа: служебный — без окон, квота — с часом, когда её спросили (w1557)
    expect(of(good(await limits(s, G, [], { ok: true })), G).ok).toBe(false);
    expect(of(good(await limits(s, G, [{ name: "gemini-weekly", used: 0.4, at: T + HOUR - 500 }], { ok: true })), G).ok).toBe(false);
    expect(of(good(await limits(s, G, [{ name: "gemini-weekly", used: 0.4, at: T + HOUR + 1 }], { ok: true })), G).ok).toBe(true);
  });

  // чьё: факт прода 28 дек. 2026 (w1553) — аккаунт закрыл Google; 401 об истёкшем токене доступа закрытого не открывает
  it("4д · закрытому провайдером пришёл отказ другими словами: обмена нет, аккаунт закрыт с прежней причиной", async () => {
    clock();
    const s = stand(), G = "gemini/owl@example.com", why = "Verify your account to continue.";
    let n = 0;
    s.state.net = () => Response.json({ access_token: `at-${++n}aaa${n}`, expires_in: 3600 });
    expect(await s.ask("keys.set", { name: G, protocol: "gemini", value: JSON.stringify({ refresh_token: "rt", client_id: "c", client_secret: "x" }) })).toMatchObject({ ok: true });
    const tail = of(await ladder(s), G).tail, swaps = n;
    expect(of(good(await limits(s, G, [], { dead: { tail, why } })), G)).toMatchObject({ ok: false, why });
    vi.setSystemTime(T + HOUR);
    expect(of(good(await limits(s, G, [], { dead: { tail, why: "Request had invalid authentication credentials." } })), G)).toMatchObject({ ok: false, why, refusedAt: T + HOUR });
    expect([n, await timers(s.env, s.fleet, "keys.cure")]).toEqual([swaps, []]);
  });

  // чьё: совет 28 дек. 2026 (w1557) — пробы у ChatGPT нет: отметка «закрыт провайдером» держала бы его вне выбора до новой записи входа
  it("4г · ChatGPT с теми же словами отказа идёт прежним путём: служба меняет вход обменом, и аккаунт в выборе", async () => {
    clock();
    const s = stand(), G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    let n = 0;
    s.state.net = () => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.aaa${++n}`, refresh_token: `rt-${n}` });
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    expect(of(good(await limits(s, G, [], { dead: { tail: "aaa1", why: "Verify your account to continue." } })), G)).toMatchObject({ ok: true, tail: "aaa2" });
  });

  // чьё: факт — прод, 6 дек.: аккаунт, выбывший по 403, после оплаты отвечал тем же токеном, а отметка «вход умер» держала его вне выбора
  // (тикет «выбывший по 403 аккаунт не возвращается сам»)
  it("4б · выбывший возвращается без смены токена: повтор отказа той же версии двигает только час отказа; успешный ответ (ok) снимает отметку — ok снова true, машинам «ключи изменились»; запись того же значения снимает её тоже", async () => {
    clock();
    const s = stand();
    await accounts(s);
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
    const WORDS = "OAuth authentication is currently not allowed for this organization.";
    expect(of(good(await limits(s, A, [], { dead: { tail: "aaaa", why: WORDS } })), A)).toMatchObject({ ok: false, why: WORDS, refusedAt: T });
    const base = told();
    vi.setSystemTime(T + HOUR);
    expect(of(good(await limits(s, A, [], { dead: { tail: "aaaa", why: WORDS } })), A)).toMatchObject({ ok: false, refusedAt: T + HOUR });
    expect(told()).toBe(base);
    // ok от отвечающего аккаунта ничего не снимает и никому не рассылается
    await limits(s, B, [{ name: "seven_day", used: 0.1, at: T + HOUR }], { ok: true });
    expect(told()).toBe(base);
    const back = of(good(await limits(s, A, [{ name: "seven_day", used: 0.4, at: T + HOUR + 1 }], { ok: true })), A);
    expect(back).toMatchObject({ ok: true, tail: "aaaa", seenAt: T + HOUR + 1 });
    expect([back.why, back.refusedAt]).toEqual([undefined, undefined]);
    expect(told()).toBe(base + 1);
    expect(good(await s.ask("keys.list", {})) as unknown as { keys: Array<{ name: string; ok: boolean }> }).toMatchObject({ keys: expect.arrayContaining([{ name: A, ok: true }].map((a) => expect.objectContaining(a))) });
    // снова выбыл; запись того же значения ключа снимает выбытие
    expect(of(good(await limits(s, A, [], { dead: { tail: "aaaa", why: WORDS } })), A).ok).toBe(false);
    expect(await s.ask("keys.set", { name: A, protocol: "claude", value: `sk-ant-oat01-${A}-aaaa` })).toMatchObject({ ok: true });
    expect(of(await ladder(s), A)).toMatchObject({ ok: true, tail: "aaaa" });
  });

  // чьё: слово пользователя 3 дек. (живой случай: пробы обновляли неделю, пяти часов не называли) — правило перенесено из машины в службу
  it("5 · успешный ответ (ok) без five_hour — выбор пяти часов снят; без ok запись «выбрано» остаётся", async () => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    await limits(s, A, [{ name: "seven_day", used: 0.4, resets: T + 90 * HOUR, at: T - 60_000 }, { name: "five_hour", used: 1, resets: T + 3 * HOUR, at: T - 60_000 }]);
    const kept = good(await limits(s, A, [{ name: "seven_day", used: 0.41, resets: T + 90 * HOUR, at: T - 30_000 }]));
    expect(of(kept, A).channels.other!.until).toBe(T + 3 * HOUR);
    const open = good(await limits(s, A, [{ name: "seven_day", used: 0.42, resets: T + 90 * HOUR, at: T - 10_000 }], { ok: true }));
    expect(of(open, A).channels.other!.until).toBeUndefined();
    const five = ((await s.ask("keys.list")).result as { keys: Array<{ limits?: Win[] }> }).keys[0]!.limits!.find((w) => w.name === "five_hour");
    expect(five).toEqual({ name: "five_hour", used: 0, resets: T + 3 * HOUR, at: T - 10_000 });
  });

  it("6 · «все сюда» и режим — в канале, где их поставили: соседний канал аккаунта и другой аккаунт их не несут", async () => {
    clock();
    const s = stand();
    await accounts(s);
    await s.ask("keys.set", { name: B, protocol: "claude", channels: { fable: { mode: "first", pull: true } } });
    const l = await ladder(s);
    expect(of(l, B).channels).toEqual({ fable: { mode: "first", pressure: 1, pull: T }, other: { mode: "auto", pressure: 1 } });
    expect(of(l, A).channels).toEqual({ fable: { mode: "auto", pressure: 1 }, other: { mode: "auto", pressure: 1 } });
  });

  // слово владельца (дизайн «Ресурсы и план»): ресурс только через проект — прежний маршрут (названные аккаунты, план целиком) ресурса не даёт
  it("7 · запись проекта с прежними полями — accounts или strategy — не записывается: проект без записи и сессия без проекта ресурса не получают", async () => {
    clock();
    const s = stand();
    await accounts(s);
    await s.ask("keys.route", { project: "site", accounts: [B] });
    await s.ask("keys.route", { project: "plan", accounts: [], strategy: true });
    await s.ask("keys.route", { project: "lab", all: true });
    const l = await ladder(s);
    expect(l.routes).toEqual([{ project: "lab", all: true }]);
    const names = (project?: string) => ladderRungs(l, "other", project).map((r) => r.account);
    expect([names("site"), names("plan"), names(), names("lab").sort()]).toEqual([[], [], [], [A, B].sort()]);
    // канала чужого вида у аккаунтов Claude нет
    expect(channelRungs(l, "gemini")).toEqual([]);
  });

  it("8 · ответ keys.limits равен ответу keys.ladder на тот же час", async () => {
    clock();
    const s = stand();
    await accounts(s);
    await s.ask("keys.route", { project: "site", all: true });
    const said = good(await limits(s, A, [{ name: "seven_day", used: 0.7, resets: T + 20 * HOUR, at: T - 1000 }, { name: "seven_day_overage_included", used: 1, resets: T + 20 * HOUR, at: T - 1000 }]));
    expect(said).toEqual(await ladder(s));
    expect(of(said, A).channels).toMatchObject({ fable: { until: T + 20 * HOUR }, other: { mode: "auto" } });
    expect(of(said, A).channels.other!.until).toBeUndefined();
  });

  // решение совета «Ресурсы и план» (пункт 5): запас Fable, час «остынет в» и починка окна Fable — факты лестницы, их считает хозяин окон
  it("9 · метка «беречь Fable»: остаток недели под запасом — обычным аккаунт закрыт до названного часа с пометкой kept, Fable открыт; метку сняли — открыт", async () => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    await s.ask("keys.set", { name: A, protocol: "claude", keep: true });
    const l = good(await limits(s, A, [{ name: "seven_day", used: 0.9, resets: T + 84 * HOUR, at: T - 1 }, { name: "seven_day_overage_included", used: 0.5, resets: T + 84 * HOUR, at: T - 1 }]));
    expect(of(l, A).channels.other).toMatchObject({ until: T + 84 * HOUR - 0.1 * 336 * HOUR, kept: true });
    expect(of(l, A).channels.fable!.until).toBeUndefined();
    await s.ask("keys.set", { name: A, protocol: "claude", keep: false });
    expect(of(await ladder(s), A).channels.other!.until).toBeUndefined();
  });

  it("10 · пять часов идут быстрее времени — в лестнице час «остынет в»; час прошёл — поля нет; неделя обнулилась — старая запись окна Fable канал не закрывает", async () => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    await limits(s, A, [{ name: "seven_day_overage_included", used: 1, resets: T + 100 * HOUR, at: T - 10 * HOUR }]);
    const l = good(await limits(s, A, [{ name: "seven_day", used: 0.02, resets: T + 160 * HOUR, at: T - 1 }, { name: "five_hour", used: 0.6, resets: T + 3 * HOUR, at: T - 1 }]));
    expect(of(l, A).channels).toMatchObject({ fable: { hotUntil: T + HOUR, pressure: expect.closeTo(1.05, 2) }, other: { hotUntil: T + HOUR } });
    expect(of(l, A).channels.fable!.until).toBeUndefined();
    vi.setSystemTime(T + HOUR);
    expect(of(await ladder(s), A).channels.other!.hotUntil).toBeUndefined();
  });
});

// чьё: слово владельца 22 дек. — «после ресета резерв фейбл неправильно считается»; числа — живой сброс 22 дек.: неделя 93 % → 0 при прежнем часе сброса
describe("запас Fable после сброса недели посреди цикла — служба ключей", () => {
  it("неделя названа нулём за 48 ч до срока — запас половина недели и тает к сроку; дрожание числа на процент вниз сбросом не считается", async () => {
    clock();
    const s = stand(), due = T + 48 * HOUR;
    await accounts(s, [A]);
    await s.ask("keys.set", { name: A, protocol: "claude", keep: true });
    const said = async (week: number, at: number) => {
      vi.setSystemTime(at);
      good(await limits(s, A, [{ name: "seven_day", used: week, resets: due, at }, { name: "seven_day_overage_included", used: 0, resets: due, at }]));
      return reserve();
    };
    const reserve = async () => {
      const r = await s.ask("keys.list", {});
      expect(r).toMatchObject({ ok: true });
      return (r.result as { keys: Array<{ limits: Array<{ name: string; reserve?: number }> }> }).keys[0]!.limits.find((l) => l.name === "seven_day")!.reserve;
    };
    // сброса ещё не было: 49 часов из 168 — ровная трата обычной недели
    expect(await said(0.3, T - HOUR)).toBeCloseTo((0.5 * 49) / 168);
    expect(await said(0.29, T - HOUR / 2)).toBeCloseTo((0.5 * 48.5) / 168);
    expect(await said(0, T)).toBeCloseTo(0.5);
    // простаивает на нуле — запас тает так же
    expect(await said(0, T + 6 * HOUR)).toBeCloseTo(0.4375);
    expect(await said(0.1, T + 12 * HOUR)).toBeCloseTo(0.375);
    expect(await said(0.09, T + 24 * HOUR)).toBeCloseTo(0.25);
    // запись переехала на новое имя — час нуля с ней
    expect(await s.ask("keys.set", { name: A, protocol: "claude", rename: "claude/lynx@example.com" })).toMatchObject({ ok: true });
    expect(await reserve()).toBeCloseTo(0.25);
  });

  // чьё: совет prod65 — счётчик недели у каждого тарифа свой, а час нуля оставался от прежнего
  it("тариф сменён посреди недели: запас тратится от часа смены, назвал ли провайдер новый счётчик нулём или начатым", async () => {
    clock();
    const s = stand(), due = T + 48 * HOUR;
    await accounts(s, [A]);
    await s.ask("keys.set", { name: A, protocol: "claude", keep: true, tier: "5x" });
    const said = async (week: number, at: number) => {
      vi.setSystemTime(at);
      const l = good(await limits(s, A, [{ name: "seven_day", used: week, resets: due, at }, { name: "seven_day_overage_included", used: 0, resets: due, at }]));
      return 1 - week - (of(l, A).channels.other!.pressure * Math.max(1, (due - at) / HOUR)) / 168;
    };
    // неделя прежнего тарифа обнулена провайдером за 48 ч до срока
    await said(0.6, T - HOUR);
    expect(await said(0, T)).toBeCloseTo(0.5);
    vi.setSystemTime(T + 12 * HOUR);
    expect(await s.ask("keys.set", { name: A, protocol: "claude", tier: "10x" })).toMatchObject({ ok: true });
    expect(await said(0, T + 12 * HOUR + 1)).toBeCloseTo(0.5);
    expect(await said(0.31, T + 30 * HOUR)).toBeCloseTo(0.25);
  });
});

// чьё: дизайн «Страница узнаёт об изменении» (тикет pmx6r0757-140) — процент окна меняется почти с каждым вызовом модели: это измерение
describe("окна аккаунта и кадр страницам", () => {
  it("сменился только процент окна — кадра нет; сменился срок сброса — кадр страницам, машинам нет; закрытое окно открылось раньше срока — кадр и машинам", async () => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    await limits(s, A, [{ name: "five_hour", used: 0.2, resets: T + HOUR, at: T }]);
    s.pages();
    await limits(s, A, [{ name: "five_hour", used: 0.6, resets: T + HOUR, at: T + 1 }]);
    expect(s.pages()).toEqual([]);
    await limits(s, A, [{ name: "five_hour", used: 1, resets: T + 2 * HOUR, at: T + 2 }]);
    expect(s.sent("host")).toHaveLength(0);
    expect(s.pages()).toEqual([{ type: "changed", from: ".keys" }]);
    await limits(s, A, [{ name: "five_hour", used: 0, resets: T + 2 * HOUR, at: T + 3 }]);
    expect(s.sent("host")).toHaveLength(1);
    expect(s.pages()).toEqual([{ type: "changed", from: ".keys" }]);
  });

  // чьё: факт — прод, 16–23 дек. 2026: 14 303 кадра «изменилось» за неделю, 14 146 из них — дрожь часа у ChatGPT и нетронутые пять часов Gemini;
  // по каждому открытая страница перечитывала ключи и каталоги всех провайдеров
  it.each([
    ["ChatGPT называет тот же час с разницей в секунды", "codex-weekly", 0.64, (n: number) => T + 90 * HOUR + [0, 3000, 1000][n]!],
    ["нетронутое окно: час сброса — всегда «сейчас и ещё пять часов»", "gemini-5h", 0, (n: number) => T + 5 * HOUR + n * 600_000],
  ])("%s — кадра нет; срок другой — кадр один", async (_what, name, used, resets) => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    const say = (n: number, more = {}) => limits(s, A, [{ name, used, resets: resets(n), at: T + n * 600_000, ...more }]);
    await say(0);
    s.pages();
    await say(1);
    await say(2);
    expect(s.pages()).toEqual([]);
    // из окна начали тратить или его час прошёл — срок другой: кадр
    await limits(s, A, [{ name, used: 0.7, resets: T + 200 * HOUR, at: T + HOUR }]);
    expect(s.pages()).toHaveLength(1);
    await limits(s, A, [{ name, used: 0, resets: T + 400 * HOUR, at: T + 201 * HOUR }]);
    await limits(s, A, [{ name, used: 0, resets: T + 600 * HOUR, at: T + 401 * HOUR }]);
    expect(s.pages()).toHaveLength(2);
  });
});

// чьё: дизайн «посредник — часть машины», шаг «Host без ключей», п. 9: список аккаунтов и «обновить лимиты» — запросы службы ключей
describe("аккаунты флота для страницы — служба ключей", () => {
  type Row = { name: string; kind?: string; ok: boolean; why?: string; limits: Array<{ name: string; used: number; resets?: number; at?: number; due?: number; pace?: number; full?: true }> };
  const list = async (s: Stand, fields: Record<string, unknown> = {}) => {
    if (fields.fresh) good(await s.ask("keys.fresh", {}));
    const r = await s.ask("keys.list", {});
    expect(r).toMatchObject({ ok: true });
    return (r.result as { keys: Row[] }).keys;
  };

  it("порядок — порядок траты новой сессии: тот же, что chooseAccount берёт первым над лестницей; у недели срок и темп; машинного поля full нет", async () => {
    clock();
    const s = stand();
    await accounts(s);
    // B недобирает сильнее: потрачено меньше при том же сроке — его возьмут первым
    await limits(s, A, [{ name: "seven_day", used: 0.7, resets: T + 84 * HOUR, at: T - 1000 }]);
    await limits(s, B, [{ name: "seven_day", used: 0.2, resets: T + 84 * HOUR, at: T - 1000 }]);
    const got = await list(s);
    expect(got.map((a) => a.name)).toEqual([B, A]);
    expect(got[0]!.name).toBe(chooseAccount(channelRungs(await ladder(s), "other"), {}).account);
    const week = got[0]!.limits.find((l) => l.name === "seven_day")!;
    expect(week).toMatchObject({ used: 0.2, resets: T + 84 * HOUR, due: T + 84 * HOUR });
    expect(week.pace).toBeCloseTo(0.615, 2);
    expect(got.every((a) => !("full" in a))).toBe(true);
  });

  it("вход аккаунта умер — ok: false с причиной, строка в конце; аккаунт без окон отдаёт неделю нетронутой со сроком в 168 часов", async () => {
    clock();
    const s = stand();
    await accounts(s);
    await limits(s, A, [], { dead: { tail: "aaaa" } });
    const got = await list(s);
    expect(got.map((a) => [a.name, a.ok])).toEqual([[B, true], [A, false]]);
    expect(got[1]!.why).toBeTruthy();
    expect(got[0]!.limits.find((l) => l.name === "seven_day")).toMatchObject({ used: 0, due: T + 168 * HOUR });
  });

  it("fresh: true — машинам уходит «изменилось: limits» с часом; без fresh — кадров нет", async () => {
    clock();
    const s = stand();
    await accounts(s, [A]);
    s.seen.broadcasts.length = 0;
    await list(s);
    expect(s.seen.broadcasts).toEqual([]);
    await list(s, { fresh: true });
    expect(s.sent("host").map((b) => b.frame)).toMatchObject([{ type: "changed", from: ".keys", what: "limits", at: T }]);
  });

  // чьё: факт прода 7 дек. — запись «неделя выбрана» у ChatGPT снять было нечем: пробы у вида нет, вызовы закрытому аккаунту не идут;
  // слово тикета: «обновить лимиты» у аккаунта вида без пробы снимает записи выбранных окон; у Claude запись остаётся — его пробует посредник
  it("fresh: true — у ChatGPT запись выбранного окна снята, аккаунт открыт в лестнице; невыбранное окно и запись Claude остаются", async () => {
    clock();
    const s = stand(), G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    s.state.net = () => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.a1`, refresh_token: "rt-1" });
    await accounts(s, [A]);
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    await limits(s, G, [{ name: "codex-weekly", used: 1, resets: T + 80 * HOUR, at: T - 1000 }, { name: "codex-5h", used: 0.12, resets: T + HOUR, at: T - 1000 }]);
    await limits(s, A, [{ name: "seven_day", used: 1, resets: T + 80 * HOUR, at: T - 1000 }]);
    expect(of(await ladder(s), G).channels.codex!.until).toBe(T + 80 * HOUR);
    const got = await list(s, { fresh: true });
    const l = await ladder(s);
    expect(of(l, G).channels.codex!.until).toBeUndefined();
    expect(of(l, A).channels.other!.until).toBe(T + 80 * HOUR);
    expect(got.find((a) => a.name === G)!.limits.find((x) => x.name === "codex-5h")).toMatchObject({ used: 0.12 });
    expect(got.find((a) => a.name === G)!.limits.find((x) => x.name === "codex-weekly")?.used ?? 0).toBe(0);
  });

  // чьё: факт прода 7 дек. — выбывший ChatGPT вернул только чужой идущий вызов: пробы у вида нет; слово тикета: «чем возвращается выбывший
  // аккаунт вида без пробы, если идущего вызова нет» — решение: слово «обновить лимиты», вход проверяет служба обменом refresh-токена
  it("fresh: true — выбывшему ChatGPT служба меняет вход обменом: принят — аккаунт в выборе с новым входом; отказан — выбывшим остаётся; выбывший Claude не тронут", async () => {
    clock();
    const s = stand(), G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const login = (n: string) => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.${n}`, refresh_token: `rt-${n}` });
    s.state.net = () => login("aaa1");
    await accounts(s, [A]);
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    await limits(s, G, [], { dead: { tail: of(await ladder(s), G).tail } });
    await limits(s, A, [], { dead: { tail: "aaaa" } });
    expect(of(await ladder(s), G).ok).toBe(false);
    // сервер входа отказал обмену — вход умер: аккаунт выбывшим и остался
    s.state.net = () => Response.json({ error: "invalid_grant" }, { status: 400 });
    expect((await list(s, { fresh: true })).find((a) => a.name === G)!.ok).toBe(false);
    s.state.net = () => login("bbb2");
    const got = await list(s, { fresh: true });
    expect(Object.fromEntries(got.map((a) => [a.name, a.ok]))).toEqual({ [G]: true, [A]: false });
    expect(of(await ladder(s), G)).toMatchObject({ ok: true, tail: "bbb2" });
  });

  // чьё: факт прода 17–18 и 20 дек. 2026 — ChatGPT отказал токену доступа (401 «token has expired», «invalidated oauth token»), аккаунт стоял выбывшим
  // 13,6 и 10,6 ч, а обмен по слову «обновить лимиты» оба раза прошёл с первого раза
  it("провайдер не принял токен доступа ChatGPT: служба сразу меняет вход обменом — аккаунт в выборе с новым входом, события «выбыл» проекту нет; новый вход не принят в тот же час — вход умер, второго обмена нет", async () => {
    clock();
    const { s } = await appliedShop();
    const G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    let n = 0;
    s.state.net = () => (n++, Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.tok${n}`, refresh_token: `rt-${n}` }));
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    const dead = (tail: string) => limits(s, G, [], { dead: { tail, project: "site", why: "Your authentication token has expired." } });
    const told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length, base = told();
    expect(of(good(await dead("tok1")), G)).toMatchObject({ ok: true, tail: "tok2" });
    expect([n, told() - base, await board(s)]).toEqual([2, 1, []]);
    // опоздавший отказ прежней версии нового обмена не просит
    expect(of(good(await dead("tok1")), G)).toMatchObject({ ok: true, tail: "tok2" });
    expect(n).toBe(2);
    expect(of(good(await dead("tok2")), G)).toMatchObject({ ok: false, tail: "tok2", why: "Your authentication token has expired." });
    expect([n, (await board(s)).length]).toEqual([2, 1]);
  });

  describe("вход ChatGPT меняется обменом: долгий токен одноразовый", () => {
    const G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const token = (n: number, exp = 864_000) => ({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + exp }))}.tok${n}`, refresh_token: `rt-${n}` });
    const outside = (s: Stand): Outside => ({ platform: s.platform, fetch: s.deps.fetch!, log: { info() {}, warn() {}, error() {}, with() { return this; } } });
    const dead = (s: Stand, tail: string) => limits(s, G, [], { dead: { tail, project: "site", why: "Your authentication token has expired." } });
    /** Долгие токены, которыми служба просила обмен, и ответ сервера входа. exp — сколько служит первый токен доступа, с. */
    async function fleet(exp?: number) {
      clock();
      const { s } = await appliedShop(), spent: string[] = [], server = { answer: (): Response | Promise<Response> => Response.json(token(spent.length)) };
      s.state.net = (_url, init) => (spent.push((JSON.parse(String(init!.body)) as { refresh_token: string }).refresh_token), spent.length === 1 ? Response.json(token(1, exp)) : server.answer());
      expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
      return { s, spent, server };
    }

    // чьё: слово code-chief 24 дек. — «две машины, которые просят обмен разом: обмен одноразовый, второй убил бы вход»
    it.each([
      ["обе услышали отказ", undefined, (s: Stand) => dead(s, "tok1"), (r: Reply) => of(good(r), G)],
      ["вторая пришла за токеном у его срока", 3_600, (s: Stand) => s.ask("keys.value", { name: G }, "klaptop"), (r: Reply) => ({ ok: r.ok, tail: (r.result as { value: string }).value.slice(-4) })],
    ])("две машины разом: %s — обмен один, и обе получают новый вход", async (_name, exp, second, read) => {
      const { s, spent, server } = await fleet(exp);
      let answer!: () => void, came!: () => void;
      const held = new Promise<void>((r) => (answer = r)), arrived = new Promise<void>((r) => (came = r));
      server.answer = async () => (came(), await held, Response.json(token(spent.length)));
      const one = dead(s, "tok1");
      await arrived;
      // второй запрос дошёл до записей и ждёт чужого обмена: обмен всё ещё один
      const waits = new Promise<void>((r) => onRecords(s, async (ops) => { if (ops.includes("FROM swaps")) r(); }));
      const two = second(s);
      await waits;
      expect(spent).toEqual(["rt-0", "rt-1"]);
      answer();
      expect([of(good(await one), G), read(await two)]).toMatchObject([{ ok: true, tail: "tok2" }, { ok: true, tail: "tok2" }]);
      expect(spent).toEqual(["rt-0", "rt-1"]);
    });

    /** Перед каждым обращением к записям — hook с текстом обращения. */
    function onRecords(s: Stand, hook: (ops: string) => Promise<void>): void {
      const real = s.env.RECORDS, over = (o: object, k: PropertyKey) => (Reflect.get(o, k) as (...a: unknown[]) => unknown).bind(o);
      s.env.RECORDS = new Proxy(real, { get: (o, k) => (k !== "get" ? over(o, k) : (id: DurableObjectId) => { const stub = o.get(id) as object; return new Proxy(stub, { get: (_t, m) => async (...a: unknown[]) => (await hook(JSON.stringify(a)), (stub as Record<PropertyKey, (...x: unknown[]) => unknown>)[m]!(...a)) }); }) });
    }

    // чьё: совет prod72 (Astra), воспроизведено на стенде 24 дек. — новый вход получен, а записать его некуда или поздно: долгий токен уже потрачен
    it.each([
      ["вход отвергнут", undefined, (s: Stand) => dead(s, "tok1")],
      ["плановый обмен у срока токена", 3_600, (s: Stand) => s.ask("keys.value", { name: G }, "klaptop")],
    ])("%s, и ключ переименовывают между ответом сервера входа и записью: отказ словами, новый вход цел; обмен кончился — переименование проходит", async (_name, exp, swap) => {
      const { s, spent } = await fleet(exp), to = "chatgpt/fox@example.com", rename = () => s.ask("keys.set", { name: G, protocol: "chatgpt", rename: to });
      let said: Reply | undefined;
      onRecords(s, async (ops) => { if (ops.includes("UPDATE keys SET value") && !said) said = await rename(); });
      expect(await swap(s)).toMatchObject({ ok: true });
      expect(of(await ladder(s), G)).toMatchObject({ ok: true, tail: "tok2" });
      expect(said).toMatchObject({ ok: false, error: "busy", why: expect.stringContaining("идёт обмен входа") });
      expect(await rename()).toMatchObject({ ok: true });
      expect([of(await ladder(s), to), spent]).toMatchObject([{ ok: true, tail: "tok2" }, ["rt-0", "rt-1"]]);
    });

    it("запись нового входа задержалась на сорок секунд, и в этот миг машина пришла за токеном: второго обмена нет, она получает новый вход", async () => {
      const { s, spent } = await fleet(3_600);
      let late: Promise<Reply> | undefined, waits!: () => void;
      const waiting = new Promise<void>((r) => (waits = r));
      onRecords(s, async (ops) => {
        if (late && ops.includes("SELECT at, until, tries FROM swaps")) waits();
        if (late || !ops.includes("UPDATE keys SET value")) return;
        vi.setSystemTime(Date.now() + 40_000);
        late = s.ask("keys.value", { name: G }, "klaptop");
        await waiting;
      });
      expect(of(good(await dead(s, "tok1")), G)).toMatchObject({ ok: true, tail: "tok2" });
      expect([((await late!).result as { value: string }).value.slice(-4), spent]).toEqual(["tok2", ["rt-0", "rt-1"]]);
    });

    // чьё: совет prod72 (Opus), воспроизведено 4 раза из 8 — ключ без значения ронял лестницу и список ключей всем машинам и странице
    it("ключ удалили посреди правки его канала: правка получает отказ, ключа без значения не остаётся — лестница и список отвечают", async () => {
      const { s } = await fleet();
      let gone: Reply | undefined;
      onRecords(s, async (ops) => { if (ops.includes("SET provider") && !gone) gone = await s.ask("keys.remove", { name: G }); });
      expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: "first" } } })).toMatchObject({ ok: false, error: "not_found" });
      expect([gone!.ok, (await s.ask("keys.list", {})).ok, (await ladder(s)).accounts.map((a) => a.name)]).toEqual([true, true, []]);
    });

    /** Часы флота идут до часа to: каждая назначенная попытка срабатывает в свой срок. Ответ — минуты попыток от T. */
    async function hours(s: Stand, to: number): Promise<number[]> {
      const at: number[] = [];
      for (;;) {
        const [next] = await timers(s.env, s.fleet, "keys.cure");
        if (!next || next.at > to) return vi.setSystemTime(to), at;
        vi.setSystemTime(next.at);
        await fire(s.env, s.fleet, outside(s));
        at.push((next.at - T) / 60_000);
      }
    }
    const silent = () => new Response("", { status: 503 });

    // чьё: тикет pmx6r0757-w1210 — «вход умер, только если отказал и сервер входа»; факт прода 17–20 дек. — аккаунт ждал слова человека десять часов
    it("сервер входа не ответил: вход не умер, события нет — служба пробует сама, и машины узнают о новом входе; отказал — событие и конец попыткам", async () => {
      const { s, spent, server } = await fleet(), told = () => s.seen.broadcasts.filter((b) => b.frame.what === "keys").length;
      server.answer = silent;
      expect(of(good(await dead(s, "tok1")), G)).toMatchObject({ ok: false, tail: "tok1" });
      expect([await hours(s, T + 2 * 60_000), await board(s)]).toEqual([[1], []]);
      server.answer = () => Response.json(token(spent.length));
      const base = told();
      expect([await hours(s, T + 4 * 60_000), of(await ladder(s), G), told() - base]).toMatchObject([[3], { ok: true, tail: "tok4" }, 1]);
      expect(spent).toEqual(["rt-0", "rt-1", "rt-1", "rt-1"]);

      // новый вход отвергнут позже часа, и сервер входа сперва молчит, а потом отказывает
      vi.setSystemTime(T + 3 * HOUR);
      server.answer = silent;
      await dead(s, "tok4");
      server.answer = () => Response.json({ error: { code: "refresh_token_expired", message: "expired" } }, { status: 401 });
      expect([await hours(s, T + 40 * HOUR), (await board(s)).length, of(await ladder(s), G).ok]).toEqual([[181], 1, false]);
    });

    // чьё: слово code-chief 24 дек. — «что скажет сервер входа на такой ритм в его часовом сбое, и есть ли предел»; совет (Opus): попытки не кончать, а
    // замедлить — «полная остановка вернула бы ту же беду»
    it("сервер входа молчит: шесть попыток за первый час, дальше раз в час без конца; через час — одно событие; причина у аккаунта говорит, что входить заново не нужно; ожил — аккаунт в выборе без человека", async () => {
      const { s, spent, server } = await fleet(), why = async () => of(await ladder(s), G).why;
      server.answer = silent;
      await dead(s, "tok1");
      const said = `сервер входа OpenAI не отвечает с ${utcWord(T)}. Аккаунт пока не в выборе, вход цел, служба пробует`;
      expect(await why()).toBe(`${said} сама. Входить заново не нужно`);
      expect([await hours(s, T + 62 * 60_000), spent.length - 1, await board(s)]).toEqual([[1, 3, 7, 15, 31], 6 + 0, []]);
      // машина, которой нужен токен, паузы не обходит: отдан прежний
      expect([(await s.ask("keys.value", { name: G }, "klaptop")).ok, spent.length - 1]).toEqual([true, 6]);
      expect([await hours(s, T + 64 * 60_000), await why(), (await board(s)).length]).toEqual([[63], `${said} раз в час. Входить заново не нужно`, 1]);
      // часов хватает трёх: каждый стоит под нагрузкой секунду, а случай, не успевший в предел, доживает в соседних и крутит им часы
      expect(await hours(s, T + 5 * HOUR)).toEqual([123, 183, 243]);
      expect((await board(s)).length).toBe(1);
      server.answer = () => Response.json(token(spent.length));
      expect([(await hours(s, T + 6 * HOUR)).length, of(await ladder(s), G)]).toMatchObject([1, { ok: true }]);
      expect(await timers(s.env, s.fleet, "keys.cure")).toEqual([]);
    });

    // чьё: совет prod72 (Astra, Opus), воспроизведено на стенде 24 дек. — попытка назначена имени: переименованный аккаунт её терял, а новый ключ на
    // прежнем имени забирал; слово code-dev — «аккаунт, чей вход сейчас отвергнут, не переименовывается, пока он включён»
    it.each([
      ["сервер входа молчит", ["tok1"], [1]],
      ["новый вход отвергнут в тот же час", ["tok1", "tok2"], [60]],
    ])("%s: переименование отвергнутого аккаунта — отказ словами; попытка вернула его без человека — имя меняется", async (_name, refused, at) => {
      const { s, spent, server } = await fleet(), to = "chatgpt/fox@example.com", rename = () => s.ask("keys.set", { name: G, protocol: "chatgpt", rename: to });
      if (refused.length === 1) server.answer = silent;
      for (const tail of refused) await dead(s, tail);
      server.answer = () => Response.json(token(spent.length));
      expect(await rename()).toMatchObject({ ok: false, error: "busy", why: expect.stringContaining("вход аккаунта отвергнут, служба его меняет") });
      expect([await hours(s, T + 3 * HOUR), of(await ladder(s), G)]).toMatchObject([at, { ok: true, tail: "tok3" }]);
      expect(await rename()).toMatchObject({ ok: true });
      expect([of(await ladder(s), to), await timers(s.env, s.fleet, "keys.cure")]).toMatchObject([{ ok: true, tail: "tok3" }, []]);
    });

    it("вход отвергли, пока шло переименование: отметка успела раньше — отказ, и попытка находит аккаунт под прежним именем", async () => {
      const { s, server } = await fleet();
      server.answer = silent;
      let heard: Promise<Reply> | undefined;
      onRecords(s, async (ops) => { if (ops.includes("UPDATE keys SET name") && !heard) await (heard = dead(s, "tok1")); });
      expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", rename: "chatgpt/fox@example.com" })).toMatchObject({ ok: false, error: "busy" });
      server.answer = () => Response.json(token(3));
      expect([await hours(s, T + HOUR), of(await ladder(s), G)]).toMatchObject([[1], { ok: true, tail: "tok3" }]);
    });

    // чьё: совет prod75 (Astra, Neon) — переименование судило по записи, прочитанной раньше
    it.each([
      ["канал включили", (s: Stand) => s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: "auto" } } }), { error: "busy", why: expect.stringContaining("запись только что сменилась") }],
      ["ключ удалили", (s: Stand) => s.ask("keys.remove", { name: G }), { error: "not_found" }],
    ])("посреди переименования %s: отказ называет причину", async (_name, act, refusal) => {
      const { s } = await fleet();
      await s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: "off" } } });
      let done: Reply | undefined;
      onRecords(s, async (ops) => { if (ops.includes("UPDATE keys SET name") && !done) done = await act(s); });
      expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", rename: "chatgpt/fox@example.com" })).toMatchObject({ ok: false, ...refusal });
      expect(done).toMatchObject({ ok: true });
    });

    it("сервер входа отказал и сам: переименование говорит, что вход умер; вход заменили — имя меняется", async () => {
      const { s, spent, server } = await fleet(), rename = () => s.ask("keys.set", { name: G, protocol: "chatgpt", rename: "chatgpt/fox@example.com" });
      server.answer = () => Response.json({ error: { code: "refresh_token_expired", message: "expired" } }, { status: 401 });
      await dead(s, "tok1");
      expect(await rename()).toMatchObject({ ok: false, error: "busy", why: expect.stringContaining("вход аккаунта умер — сначала замените вход или выключите аккаунт") });
      server.answer = () => Response.json(token(spent.length));
      expect([(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-human" })).ok, (await rename()).ok]).toEqual([true, true]);
    });

    // чьё: совет prod74 (Opus), воспроизведено на стенде 24 дек. — «сервер входа ожил, а аккаунт возвращается через 56 минут; e9fe42f53 — сразу»
    it.each([
      ["через минуту", async () => void vi.setSystemTime(Date.now() + 60_001)],
      ["сразу по слову «обновить лимиты»", async (s: Stand) => void (await s.ask("keys.fresh", {}))],
    ])("сервер входа молчал 25 часов 8 минут, и токен истёк, а отвергнут он не был; сервер ожил — новый вход %s", async (_name, wait) => {
      const { s, spent, server } = await fleet(86_400), value = () => s.ask("keys.value", { name: G }, "klaptop");
      server.answer = silent;
      for (const h of [0, 6, 12, 18, 23, 24, 25]) {
        vi.setSystemTime(T + h * HOUR);
        expect((await value()).ok).toBe(h < 24);
      }
      vi.setSystemTime(T + 25 * HOUR + 8 * 60_000);
      expect(await value()).toMatchObject({ ok: false, error: "upstream" });
      server.answer = () => Response.json(token(spent.length));
      await wait(s);
      expect(((await value()).result as { value: string }).value).toMatch(/\.tok\d+$/);
    });

    // чьё: совет prod73 и prod74 (Opus, Neon), воспроизведено на стенде — отметка есть, часа попытки нет: за одиннадцать часов обменов 0
    it.each([
      ["служба умерла сразу после отметки «вход отвергнут»", "INSERT INTO refused", [1]],
      ["часы не записали попытку", "INTO timers", []],
    ])("%s: аккаунт возвращается без человека", async (_name, last, at) => {
      const { s, spent } = await fleet();
      let down = false, up = false;
      onRecords(s, async (ops) => { if (up) return; if (down) throw new Error("записи молчат"); down = ops.includes(last); if (down && last === "INTO timers") throw new Error("записи молчат"); });
      expect((await dead(s, "tok1")).ok).toBe(false);
      up = true;
      // отметки нет — о том же отказе машина скажет снова, и он снова первый
      if (!at.length) expect(of(good(await dead(s, "tok1")), G)).toMatchObject({ ok: true });
      expect([await hours(s, T + 2 * HOUR), of(await ladder(s), G), spent]).toMatchObject([at, { ok: true, tail: "tok2" }, ["rt-0", "rt-1"]]);
    });

    it("канал отвергнутого аккаунта выключили и через часы включили: служба пробует снова, аккаунт возвращается без человека", async () => {
      const { s, spent, server } = await fleet(), mode = (m: string) => s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: m } } });
      server.answer = silent;
      await dead(s, "tok1");
      expect(await mode("off")).toMatchObject({ ok: true });
      expect(await hours(s, T + 3 * HOUR)).toEqual([]);
      server.answer = () => Response.json(token(spent.length));
      expect(await mode("auto")).toMatchObject({ ok: true });
      expect([await hours(s, T + 3 * HOUR), of(await ladder(s), G)]).toMatchObject([[180], { ok: true }]);
      // у здорового аккаунта включение канала попыток не заводит
      for (const m of ["off", "auto"]) await mode(m);
      expect(await timers(s.env, s.fleet, "keys.cure")).toEqual([]);
    });

    // чьё: слово code-dev 24 дек. — «попытки кончают выключенный канал, удалённый ключ и новый вход, записанный человеком посреди серии»
    it.each([
      ["канал выключен", { name: G, protocol: "chatgpt", channels: { codex: { mode: "off" } } }, []],
      ["ключ удалён", undefined, []],
      ["человек записал новый вход", { name: G, protocol: "chatgpt", value: "rt-human" }, [7]],
    ])("сервер входа молчит, и посреди серии %s: попыток больше нет, события нет", async (_name, patch, last) => {
      const { s, spent, server } = await fleet();
      server.answer = silent;
      await dead(s, "tok1");
      expect(await hours(s, T + 4 * 60_000)).toEqual([1, 3]);
      server.answer = () => Response.json(token(spent.length));
      expect(await s.ask(patch ? "keys.set" : "keys.remove", patch ?? { name: G })).toMatchObject({ ok: true });
      server.answer = silent;
      const n = spent.length;
      // серия кончена — имя свободно: попытки прежнему имени больше не нужны
      if (patch) for (const [name, rename] of [[G, "chatgpt/fox@example.com"], ["chatgpt/fox@example.com", G]]) expect(await s.ask("keys.set", { name, protocol: "chatgpt", rename })).toMatchObject({ ok: true });
      // у выключенного и удалённого попытка снята; при новом входе назначенная раньше срабатывает последней и к серверу входа не идёт
      expect([await hours(s, T + 9 * HOUR), spent.length - n, await timers(s.env, s.fleet, "keys.cure"), await board(s)]).toEqual([last, 0, [], []]);
      if (patch && "value" in patch) expect(of(await ladder(s), G)).toMatchObject({ ok: true, tail: "tok5" });
    });

    it("«обновить лимиты» паузы не ждёт, и счёт попыток идёт заново; выключенный аккаунт служба не пробует", async () => {
      const { s, spent, server } = await fleet();
      server.answer = silent;
      await dead(s, "tok1");
      await hours(s, T + 2 * HOUR);
      const n = spent.length;
      expect(await s.ask("keys.fresh", {}, "kolegm")).toMatchObject({ ok: false, error: "forbidden" });
      expect((await s.ask("keys.fresh", {})).ok).toBe(true);
      expect([spent.length - n, (await timers(s.env, s.fleet, "keys.cure")).map((x) => (x.at - Date.now()) / 60_000)]).toEqual([1, [1]]);
      expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: "off" } } })).toMatchObject({ ok: true });
      await hours(s, T + 9 * HOUR);
      expect([spent.length - n, await timers(s.env, s.fleet, "keys.cure"), (await board(s)).length]).toEqual([1, [], 1]);
    });

    it("новый вход отвергнут в тот же час: второго обмена сразу нет, событие есть; через час служба пробует снова сама", async () => {
      const { s, spent } = await fleet();
      await dead(s, "tok1");
      vi.setSystemTime(T + 10 * 60_000);
      expect(of(good(await dead(s, "tok2")), G)).toMatchObject({ ok: false, tail: "tok2" });
      expect([spent.length, (await board(s)).length]).toEqual([2, 1]);
      vi.setSystemTime(T + HOUR);
      await fire(s.env, s.fleet, outside(s));
      expect([spent.length, of(await ladder(s), G)]).toMatchObject([3, { ok: true, tail: "tok3" }]);
    });
  });

  // чьё: факт прода 7 дек. 09:10 UTC — список аккаунтов: codex-weekly used 0 при заголовке провайдера 100 % и ответах 200 на кредитах; слово тикета:
  // «список аккаунтов показывает неделю 100 %, а аккаунт в лестнице остаётся открыт; отказ 429 по-прежнему закрывает»
  it("ChatGPT: неделя 100 % с пометкой over — число на экране настоящее, аккаунт в лестнице открыт; отказ 429 (без over) закрывает; ответ после отказа открывает снова; слово fresh запись over не снимает", async () => {
    clock();
    const s = stand(), G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    s.state.net = () => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.a1`, refresh_token: "rt-1" });
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    const week = (at: number, over?: true) => [{ name: "codex-weekly", used: 1, resets: T + 80 * HOUR, at, ...(over ? { over } : {}) }];
    const shown = async (more = {}) => (await list(s, more)).find((a) => a.name === G)!.limits.find((x) => x.name === "codex-weekly");
    await limits(s, G, week(T - 3000, true), { ok: true });
    expect([(await shown())!.used, (await shown())!.full]).toEqual([1, undefined]);
    expect(of(await ladder(s), G).channels.codex!.until).toBeUndefined();
    await limits(s, G, week(T - 2000));
    expect((await shown())!.full).toBe(true);
    expect(of(await ladder(s), G).channels.codex!.until).toBe(T + 80 * HOUR);
    s.seen.broadcasts.length = 0;
    await limits(s, G, week(T - 1000, true), { ok: true });
    expect(of(await ladder(s), G).channels.codex!.until).toBeUndefined();
    expect(s.sent("host").map((b) => b.frame)).toMatchObject([{ type: "changed", from: ".keys" }]);
    expect([(await shown({ fresh: true }))!.used, (await shown())!.full]).toEqual([1, undefined]);
  });

  // чьё: стоп совета 7 дек. — «последовательность 429 → 500 (или 401) открывает исчерпанный аккаунт»: over — слово успешного ответа
  it("ChatGPT закрыт отказом 429: окно over без ok (отказ не-429) не записывается — аккаунт закрыт, машинам ничего; то же окно с ok — открыт", async () => {
    clock();
    const s = stand(), G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    s.state.net = () => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.a1`, refresh_token: "rt-1" });
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    const week = (at: number, over?: true) => [{ name: "codex-weekly", used: 1, resets: T + 80 * HOUR, at, ...(over ? { over } : {}) }];
    const shown = async () => (await list(s)).find((a) => a.name === G)!.limits.find((x) => x.name === "codex-weekly");
    await limits(s, G, week(T - 3000));
    s.seen.broadcasts.length = 0;
    await limits(s, G, week(T - 2000, true));
    await limits(s, G, week(T - 1500, true), { dead: { tail: "other" } });
    expect((await shown())!.full).toBe(true);
    expect(of(await ladder(s), G).channels.codex!.until).toBe(T + 80 * HOUR);
    expect(s.sent("host")).toEqual([]);
    await limits(s, G, week(T - 1000, true), { ok: true });
    expect([(await shown())!.used, (await shown())!.full]).toEqual([1, undefined]);
    expect(of(await ladder(s), G).channels.codex!.until).toBeUndefined();
  });

  // чьё: замечания совета 7 дек. к выкладке прода — «выключенный всё равно идёт на обмен у OpenAI»; «DELETE FROM refused без tail при гонке
  // со сменой ключа снимет свежую отметку»; «список аккаунтов объявлен reads: true, а с fresh меняет записи» — записи меняет свой запрос, keys.fresh
  it("fresh: true — выключенный выбывший ChatGPT на обмен не идёт; отметка другой версии входа обменом не снимается; запрос не объявлен «только читает»", async () => {
    clock();
    const s = stand(), G = "chatgpt/owl@example.com", b64u = (x: string) => btoa(x).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const login = (n: string) => Response.json({ access_token: `h.${b64u(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 864_000 }))}.${n}`, refresh_token: `rt-${n}` });
    s.state.net = () => login("aaa1");
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-0" })).toMatchObject({ ok: true });
    await limits(s, G, [], { dead: { tail: "aaa1" } });
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: "off" } } })).toMatchObject({ ok: true });
    const before = s.seen.net.length;
    expect((await list(s, { fresh: true })).find((a) => a.name === G)!.ok).toBe(false);
    expect(s.seen.net.length).toBe(before);
    expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", channels: { codex: { mode: "auto" } } })).toMatchObject({ ok: true });
    // пока идёт обмен по слову, вход сменили записью ключа, и новый вход провайдер уже не принял: отметка — новой версии
    let raced = false;
    s.state.net = async () => {
      if (raced) return login("ccc3");
      raced = true;
      expect(await s.ask("keys.set", { name: G, protocol: "chatgpt", value: "rt-9" })).toMatchObject({ ok: true });
      await limits(s, G, [], { dead: { tail: "ccc3" } });
      return login("bbb2");
    };
    expect((await list(s, { fresh: true })).find((a) => a.name === G)!.ok).toBe(false);
    expect(of(await ladder(s), G)).toMatchObject({ ok: false, tail: "ccc3" });
    expect([keysList.reads, (keysFresh as { reads?: boolean }).reads]).toEqual([true, undefined]);
  });
});
