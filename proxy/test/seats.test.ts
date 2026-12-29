// Рассадка сессий по аккаунтам флота. Источник свойств — дизайн «Посредник и ключи» (блок «Кто что держит»: местом владеет посредник,
// каждая перемена — кадр, будит только он) и условие совета 3 дек. (Astra: место из снимка не затирает свежий перевод).
import { describe, expect, it } from "vitest";
import { proxySessions } from "@sb/protocol";
import { FakeHost, T0, until, type Stand } from "../stand/index.ts";
import { A, ALL, ask, asked, B, by, changed, fleetOf, frames, model, pair, reply, rung, S1, S2, sent, session, up } from "./kit.ts";

const HOUR = 3_600_000;
/** Вызов сессии от двери до ответа: каким аккаунтом он пришёл к провайдеру. */
async function call(s: Stand, secret: string): Promise<string> {
  const n = s.provider.seen.length, res = ask(s, secret);
  const q = await reply(s, n);
  expect((await res).status).toBe(200);
  return by(q);
}

describe("рассадка", () => {
  // чьё: факт прода 14 дек. — роль ждала сброса, на машине открыли другую сессию: снимок назвал ждущей её прежний аккаунт, Host написал
  // «Продолжай» за 10 минут до сброса, после сброса ход не начался — сессия молчала 36 часов
  it("ждущая сброса сессия в ответе на снимок названа часом ожидания, без прежнего аккаунта; в час сброса посредник сажает её кадром", async () => {
    const opens = T0 + HOUR;
    const { s, host, secret } = await model([rung(A)]);
    expect(await call(s, secret)).toBe(A);
    fleetOf(s, [rung(A, { until: opens })]);
    await changed(s, host, "keys");
    expect((await ask(s, secret)).status).toBe(429);
    await until(() => frames(host, "proxy.seat").some((f) => f.wait === opens), "место «ждёт»");
    // Host шлёт снимок при любой перемене своих сессий — с местом, которое помнит сам
    const again = await host.call(proxySessions, { sessions: [session(S1, "site@laptop", { seat: { account: A, at: T0 } })] });
    expect(again.seats).toEqual([{ serial: S1, wait: opens }]);
    const was = frames(host, "proxy.seat").length;
    s.clock.advance(HOUR);
    await until(() => frames(host, "proxy.seat").length > was, "место после ожидания");
    expect(frames(host, "proxy.seat").at(-1)).toMatchObject({ serial: S1, account: A });
  });

  // чьё: код — карточка сессии называет час, до которого она ждёт; находка чтением 23 дек.: сдвинутый час до неё не доходил
  it("час сброса сдвинулся, пока сессия ждёт: Host получает новый час один раз и без причины; будит сессию он же", async () => {
    const [opens, later] = [T0 + HOUR, T0 + 2 * HOUR];
    const { s, host, secret } = await model([rung(A, { until: opens })]);
    expect((await ask(s, secret)).status).toBe(429);
    await until(() => frames(host, "proxy.seat").length === 1, "место «ждёт»");
    fleetOf(s, [rung(A, { until: later })]);
    await changed(s, host, "keys");
    await until(() => frames(host, "proxy.seat").length === 2, "новый час");
    // та же лестница ещё раз — кадра нет: следующим приходит уже место
    await changed(s, host, "keys");
    s.clock.advance(2 * HOUR);
    await until(() => frames(host, "proxy.seat").length === 3, "место после ожидания");
    expect(frames(host, "proxy.seat").slice(1)).toEqual([{ serial: S1, wait: later }, { serial: S1, account: A, why: "аккаунт открылся" }]);
  });

  // чьё: стоп совета о сборке 105 (16 дек.) — ожидание сброса не переживало перезапуск посредника: он получал прежний аккаунт без
  // признака ожидания и возвращал его действующим — Host писал «Продолжай» раньше сброса
  it("посредник перезапущен посреди ожидания сброса: по снимку Host сессия ждёт у нового экземпляра до того же часа — в ответе час, а не аккаунт; в час сброса он сажает её кадром", async () => {
    const opens = T0 + HOUR;
    const { s, host, secret } = await model([rung(A)]);
    expect(await call(s, secret)).toBe(A);
    fleetOf(s, [rung(A, { until: opens })]);
    await changed(s, host, "keys");
    expect((await ask(s, secret)).status).toBe(429);
    await until(() => frames(host, "proxy.seat").some((f) => f.wait === opens), "место «ждёт»");
    await s.restart();
    const again = await FakeHost.open(s.data);
    // Host помнит и место, и час ожидания
    expect((await again.call(proxySessions, { sessions: [session(S1, "site@laptop", { seat: { account: A, at: T0 }, wait: opens })] })).seats).toEqual([{ serial: S1, wait: opens }]);
    s.clock.advance(HOUR);
    await until(() => frames(again, "proxy.seat").length > 0, "место после ожидания");
    expect(frames(again, "proxy.seat").at(-1)).toMatchObject({ serial: S1, account: A });
  });

  it("сессия без прежнего аккаунта ждала сброса: новый экземпляр посредника по снимку Host ставит её ждать так же", async () => {
    const opens = T0 + HOUR;
    const s = await up();
    fleetOf(s, [rung(A, { until: opens })]);
    const host = await FakeHost.open(s.data);
    expect((await host.call(proxySessions, { sessions: [session(S1, "site@laptop", { wait: opens })] })).seats).toEqual([{ serial: S1, wait: opens }]);
    s.clock.advance(HOUR);
    await until(() => frames(host, "proxy.seat").length > 0, "место после ожидания");
    expect(frames(host, "proxy.seat").at(-1)).toMatchObject({ serial: S1, account: A });
  });

  it("новая сессия берёт верх лестницы: место уходит Host кадром, итог вызова называет аккаунт", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    expect(await call(s, secret)).toBe(B);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }]);
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: B, status: 200, model: pair.model }]);
  });

  /** Место тёплой сессии, посаженной давно: ответ — минуту назад. */
  const old = (account: string) => ({ seat: { account, at: T0 - 3 * HOUR, touched: T0 - 60_000 } });
  // слово владельца 29 дек.: лимит, который скоро сбросится, тратится первым — и тёплыми сессиями; порог и час — дизайн «Сначала то, что скоро сгорит»
  it("тёплая сессия переходит между вызовами, когда счёт другого аккаунта больше её собственного вдвое, и на «первым» — не чаще раза в час; меньше либо он горяч — остаётся", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })], [session(S1, "site@laptop", old(B))]);
    const next = async (a: Parameters<typeof rung>[1], b: Parameters<typeof rung>[1]) => (fleetOf(s, [rung(A, a), rung(B, b)]), await changed(s, host, "keys"), await call(s, secret));
    expect(await next({ pressure: 2.8 }, { pressure: 2 })).toBe(B);
    expect(await next({ pressure: 18, hotUntil: T0 + 9 * HOUR }, { pressure: 2 })).toBe(B);
    expect(await next({ pressure: 2.9 }, { pressure: 2 })).toBe(A);
    expect(await next({ pressure: 2.9 }, { mode: "first" })).toBe(A);
    s.clock.advance(HOUR / 2);
    expect(await call(s, secret)).toBe(A);
    s.clock.advance(HOUR / 2);
    expect(await call(s, secret)).toBe(B);
    await until(() => frames(host, "proxy.called").length === 6, "итоги шести вызовов");
    expect(frames(host, "proxy.seat")).toEqual([A, B].map((account) => ({ serial: S1, account, why: "там лимит сгорит раньше" })));
  });

  // чьё: дизайн «Сначала то, что скоро сгорит» — стадного переноса 6 дек. (14 сессий за 12 минут на один аккаунт) нет: счёт делится на тёплых
  it("десять тёплых сессий, рядом аккаунт в полтора раза теснее: переходят пять, остальные остаются", async () => {
    const { s, secrets } = await model([rung(A), rung(B, { pressure: 1.5 })], Array.from({ length: 10 }, (_, i) => session(`s-0a1b2c3d-0000-4000-8000-00000000001${i}`, `many${i}@laptop`, old(A))));
    const went: string[] = [];
    for (const x of [...secrets, ...secrets]) went.push(await call(s, x));
    expect([went.slice(0, 10), went.slice(10)].map((r) => r.filter((n) => n === B).length)).toEqual([5, 5]);
  });

  it("«все сюда» держит сессию на аккаунте и через час от нажатия, хотя другой далеко выше", async () => {
    const { s, secret } = await model([rung(A, { pull: T0 - 2 * HOUR }), rung(B, { pressure: 9 })], [session(S1, "site@laptop", { seat: { account: A, at: T0 - 2 * HOUR, touched: T0 - 60_000 } })]);
    expect(await call(s, secret)).toBe(A);
  });

  // чьё: совет 29 дек. (w1567) — решение о переходе ждёт значение ключа, и за это время место или лестница меняются
  describe("пока читается значение ключа нового аккаунта", () => {
    const C = "c@fleet.test";
    /** Тёплая сессия решила перейти на B, и чтение его ключа держит служба; free — служба ответила на все чтения. */
    const held = async (more: ReturnType<typeof rung>[] = [], calls = 1) => {
      const made = await model([rung(A), rung(B, { pressure: 2.5 }), ...more], [session(S1, "site@laptop", old(A))]), { s, secret } = made;
      s.fleet.hold.add("keys.value");
      const res = Array.from({ length: calls }, () => ask(s, secret));
      const reads = (name: string) => asked(s, "keys.value").filter((q) => q.input.name === name);
      await until(() => reads(B).length > 0, "чтение ключа B");
      return { ...made, res, reads, free: () => (s.fleet.hold.delete("keys.value"), asked(s, "keys.value").forEach((q) => q.reply())) };
    };

    it("нажали «все сюда» на третьем: сессия там, куда нажали, и вызов ушёл туда же", async () => {
      const { s, host, res, free } = await held([rung(C)]);
      fleetOf(s, [rung(A), rung(B, { pressure: 2.5 }), rung(C, { pull: T0 })]);
      await changed(s, host, "keys");
      free();
      expect(by(await reply(s))).toBe(C);
      await res[0];
      await until(() => frames(host, "proxy.called").length === 1, "итог вызова");
      expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: C, why: "все сюда" }]);
    });

    it("нажали «все сюда» на её же аккаунте: остаётся на нём", async () => {
      const { s, host, res, free } = await held();
      fleetOf(s, [rung(A, { pull: T0 }), rung(B, { pressure: 2.5 })]);
      await changed(s, host, "keys");
      free();
      expect(by(await reply(s))).toBe(A);
      await res[0];
      await until(() => frames(host, "proxy.called").length === 1, "итог вызова");
      expect(frames(host, "proxy.seat")).toEqual([]);
    });

    it("канал нового аккаунта выключили: вызов ушёл своим, перехода нет", async () => {
      const { s, host, res, free } = await held();
      fleetOf(s, [rung(A), rung(B, { mode: "off" })]);
      await changed(s, host, "keys");
      free();
      expect(by(await reply(s))).toBe(A);
      await res[0];
      await until(() => frames(host, "proxy.called").length === 1, "итог вызова");
      expect(frames(host, "proxy.seat")).toEqual([]);
    });

    it("два вызова сессии разом: переход один, второй вызов ушёл тем же аккаунтом", async () => {
      const { s, host, res, free } = await held([], 2);
      free();
      expect([by(await reply(s, 0)), by(await reply(s, 1))]).toEqual([B, B]);
      await Promise.all(res);
      await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
      expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "там лимит сгорит раньше" }]);
      expect(s.journal.filter((l) => l.msg === "account.moved" || l.msg === "account.seated")).toHaveLength(1);
    });

    it("второй вызов решил иначе — третий аккаунт остыл: переход один", async () => {
      const { s, host, secret, res, reads, free } = await held([rung(C, { pressure: 6, hotUntil: T0 + 100 })]);
      s.clock.advance(150);
      const two = ask(s, secret);
      await until(() => reads(C).length > 0, "чтение ключа C");
      free();
      expect(by(await reply(s, 0))).toBe(by(await reply(s, 1)));
      await Promise.all([...res, two]);
      await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
      expect(frames(host, "proxy.seat")).toHaveLength(1);
    });
  });

  it("горячий аккаунт не получает новую сессию при не горячем, хотя его давление выше; одинокий горячий без тёплых сессий берётся", async () => {
    const { s, host, secrets } = await model([rung(A, { pressure: 9, hotUntil: T0 + HOUR }), rung(B)], [session(S1, "site@laptop"), session(S2, "shop@laptop")]);
    expect(await call(s, secrets[0]!)).toBe(B);
    // B закрылся: остался один горячий A, тёплых сессий машины на нём нет — вторая сессия берёт его
    fleetOf(s, [rung(A, { pressure: 9, hotUntil: T0 + HOUR }), rung(B, { until: T0 + 3 * HOUR })]);
    await changed(s, host, "keys");
    expect(await call(s, secrets[1]!)).toBe(A);
  });

  // чьё: слово владельца 16 дек. — «Когда единственный аккаунт с горячим статусом… он очень сильно тормозит работу»: прод, сутки до правки —
  // 40 отказов «аккаунты проекта горячие» у девяти сессий при одном открытом аккаунте
  it("единственный открытый аккаунт горяч, и на нём тёплая сессия машины: вторая сессия получает его сразу — отказа и ожидания нет", async () => {
    const { s, host, secrets } = await model([rung(A)], [session(S1, "site@laptop"), session(S2, "shop@laptop")]);
    expect(await call(s, secrets[0]!)).toBe(A);
    fleetOf(s, [rung(A, { hotUntil: T0 + HOUR / 2 })]);
    await changed(s, host, "keys");
    expect(await call(s, secrets[1]!)).toBe(A);
    await until(() => frames(host, "proxy.seat").length === 2, "места обеих сессий");
    expect(frames(host, "proxy.seat").map((f: any) => f.wait)).toEqual([undefined, undefined]);
  });

  // чьё: совет prod41 (16 дек.), находка Fable — «горяч» сессию больше не запирает, а побудка в час «остынет» осталась: её никто не ждёт
  it("час «остынет в» посредника не будит: таймера на него нет; час «закрыт до» соседа — есть", async () => {
    const { s, host, secret } = await model([rung(A, { hotUntil: T0 + HOUR / 2 })]);
    expect(await call(s, secret)).toBe(A);
    expect(s.clock.pending()).not.toContain(HOUR / 2);
    fleetOf(s, [rung(A, { hotUntil: T0 + HOUR / 2 }), rung(B, { until: T0 + HOUR })]);
    await changed(s, host, "keys");
    expect([s.clock.pending().includes(HOUR), s.clock.pending().includes(HOUR / 2)]).toEqual([true, false]);
  });

  // чьё: факт среды — таймер дольше 24,8 суток Node кончает сразу; месяц Kimi бывает закрыт дольше: посредник перечитывал лестницу по кругу
  it("до часа «закрыт до» дальше предела таймера среды: таймер — на предел, лестница перечитана, и сессия ждёт того же часа", async () => {
    const MAX = 2 ** 31 - 1, opens = T0 + 27 * 24 * HOUR, { s, host, secret } = await model([rung(A, { until: opens })]);
    expect((await ask(s, secret)).status).toBe(429);
    expect(s.clock.pending().filter((ms) => ms >= MAX)).toEqual([MAX]);
    s.clock.advance(MAX);
    await until(() => s.clock.pending().includes(opens - T0 - MAX), "таймер на остаток");
    await host.call(proxySessions, { sessions: [session(S1, "site@laptop")] });
    expect(frames(host, "proxy.seat")).toMatchObject([{ wait: opens }]);
  });

  it("аккаунт закрыт обычным моделям только запасом Fable: сессия ждёт с причиной «остаток сохранён для Fable» и в названный час получает его — без новых ответов провайдера", async () => {
    const opens = T0 + HOUR, plain = session(S1, "site@laptop", { pair: { ...pair, model: "claude-opus-5-5" } });
    const { s, host, secret } = await model([rung(A, { until: opens, kept: true })], [plain]);
    const refused = await ask(s, secret);
    expect([refused.status, ((await refused.json()) as { error: { message: string } }).error.message]).toEqual([429, expect.stringMatching(/остаток сохранён для Fable, до \d\d:\d\d$/)]);
    await until(() => frames(host, "proxy.seat").length === 1, "место «ждёт»");
    expect(frames(host, "proxy.seat")[0]).toMatchObject({ serial: S1, wait: opens });
    s.clock.advance(HOUR);
    await until(() => frames(host, "proxy.seat").length === 2, "место после ожидания");
    expect(frames(host, "proxy.seat")[1]).toEqual({ serial: S1, account: A, why: "аккаунт открылся" });
    expect(s.provider.seen).toHaveLength(0);
  });

  // чьё: находка code-think 24 дек. (pmx6r0757-w1339) — у единственного аккаунта Kimi две паузы подряд оставляли сессию «ждать сброса», которого нет
  it("провайдер дважды просит подождать, а аккаунт один и открыт: отказ временный, сессия не ждёт — следующий вызов идёт сразу", async () => {
    const { s, host, secret } = await model([rung(A)]), no = '{"type":"error","error":{"type":"rate_limit_error","message":"too many requests"}}';
    const res = ask(s, secret);
    await reply(s, 0, 429, { "retry-after": "5" }, no);
    await until(() => s.clock.pending().includes(5000), "пауза");
    s.clock.advance(5000);
    await reply(s, 1, 429, { "retry-after": "5" }, no);
    expect((await res).status).toBe(529);
    const next = ask(s, secret);
    expect(by(await reply(s, 2))).toBe(A);
    expect((await next).status).toBe(200);
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: A, why: "новая сессия" }]);
  });

  it("«все сюда»: идущий вызов оборван, место — с пометкой broken; повтор идёт на названный аккаунт", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    expect(await call(s, secret)).toBe(B);
    const cut = ask(s, secret).then((r) => r.status, () => "оборван");
    const flying = await sent(s, 1);
    // человек нажал «все сюда» на A; B при этом далеко выше по счёту
    fleetOf(s, [rung(A, { pull: s.clock.now() + 1 }), rung(B, { pressure: 9 })]);
    await changed(s, host, "keys");
    expect(await cut).toBe("оборван");
    await until(() => flying.closed, "вызов у провайдера снят");
    expect(await call(s, secret)).toBe(A);
    await until(() => frames(host, "proxy.called").length === 3, "итоги трёх вызовов");
    expect(frames(host, "proxy.seat").slice(1)).toEqual([{ serial: S1, account: A, why: "все сюда", broken: true }]);
    expect(frames(host, "proxy.called")[1]).toMatchObject({ serial: S1, account: B, status: 499 });
  });

  it("«все сюда» на аккаунте, где сессия уже сидит: место то же — нового кадра места Host не получает, вызов идёт тем же аккаунтом", async () => {
    const { s, host, secret } = await model([rung(A, { pressure: 2 }), rung(B)]);
    expect(await call(s, secret)).toBe(A);
    fleetOf(s, [rung(A, { pull: s.clock.now() + 1 }), rung(B, { pressure: 9 })]);
    await changed(s, host, "keys");
    expect(await call(s, secret)).toBe(A);
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
    expect(frames(host, "proxy.seat")).toHaveLength(1);
  });

  it("годных аккаунтов нет: место «ждёт до часа» одним кадром; в этот час посредник сажает сессию сам — ровно один кадр места", async () => {
    const opens = T0 + HOUR;
    const { s, host, secret } = await model([rung(A, { until: opens })]);
    const refused = await ask(s, secret);
    expect([refused.status, ((await refused.json()) as { error: { type: string } }).error.type]).toEqual([429, "rate_limit_error"]);
    // программа модели повторяет отказанный вызов сама: то же место второй раз не шлётся
    expect((await ask(s, secret)).status).toBe(429);
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух отказов");
    expect(frames(host, "proxy.seat")).toMatchObject([{ serial: S1, wait: opens }]);
    expect(s.provider.seen).toHaveLength(0);
    // час пришёл: посредник перечитывает лестницу и сажает ждавшую сессию
    fleetOf(s, [rung(A)]);
    s.clock.advance(HOUR);
    await until(() => frames(host, "proxy.seat").length === 2, "место после ожидания");
    expect(frames(host, "proxy.seat")[1]).toEqual({ serial: S1, account: A, why: "аккаунт открылся" });
    expect(await call(s, secret)).toBe(A);
    await until(() => frames(host, "proxy.called").length === 3, "итог вызова после ожидания");
    expect(frames(host, "proxy.seat")).toHaveLength(2);
  });

  // чьё: секция 🔒 «Правило выбора» — тёплая остаётся на своём аккаунте; факт прода 9–23 дек.: в первые 10 минут после перезапусков посредника
  // так пересели 211 тёплых сессий
  it.each([["ответ 10 минут назад — остаётся на своём аккаунте", 10, A], ["ответ больше часа назад — кэш остыл, выбор заново", 61, B]] as const)("посредник перезапущен, сессию посадили три часа назад: %s", async (_what, minutes, to) => {
    const seat = { account: A, at: T0 - 3 * HOUR, touched: T0 - minutes * 60_000 };
    const { s, secret } = await model([rung(A), rung(B, { pressure: 1.3 })], [session(S1, "site@laptop", { seat })]);
    expect(await call(s, secret)).toBe(to);
  });

  it("место из снимка берётся только для незнакомой сессии: свежий перевод посредника оно не затирает", async () => {
    const held = session(S2, "shop@laptop", { seat: { account: A, at: T0 } });
    const { s, host, seats, secrets } = await model([rung(A), rung(B, { pressure: 9 })], [session(S1, "site@laptop"), held]);
    expect(seats).toEqual([{ serial: S1 }, { serial: S2, account: A }]);
    // место S2 — из снимка: тёплая сессия остаётся на A, хотя давление B вдевятеро выше
    expect(await call(s, secrets[1]!)).toBe(A);
    // S1 посредник посадил сам
    expect(await call(s, secrets[0]!)).toBe(B);
    // Host помнит старое место S1: место посредника свежее
    const again = await host.call(proxySessions, { sessions: [session(S1, "site@laptop", { seat: { account: A, at: T0 } }), held] });
    expect(again.seats).toEqual([{ serial: S1, account: B }, { serial: S2, account: A }]);
    expect(await call(s, secrets[0]!)).toBe(B);
    await until(() => frames(host, "proxy.called").length === 3, "итоги трёх вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }]);
  });

  // слово владельца 6 дек.: «сессия может получить ресурс аккаунт только внутри проекта»; пункт 4 решения «Ресурсы и план»: слово причины называет проект и вид
  it("сессия без проекта и сессия проекта без отметок аккаунта не получают: отказ и место «ждёт» со словом причины — проект и вид; проекту дали все ресурсы — посредник сажает сам", async () => {
    const free = session(S1, "free@laptop", { project: undefined }), bare = session(S2, "bare@laptop", { project: "bare" });
    const { s, host, secrets } = await model([rung(A)], [free, bare]);
    const why = async (secret: string) => { const r = await ask(s, secret); return [r.status, ((await r.json()) as { error: { message: string } }).error.message]; };
    expect(await why(secrets[0]!)).toEqual([429, expect.stringContaining("у сессии нет проекта: аккаунт Claude получает только сессия проекта")]);
    expect(await why(secrets[1]!)).toEqual([429, expect.stringContaining("проекту bare не дано ни одного ресурса: аккаунт Claude")]);
    await until(() => frames(host, "proxy.seat").length === 2, "места «ждёт» двух сессий");
    expect(s.provider.seen).toHaveLength(0);
    expect(frames(host, "proxy.seat").map((f) => (f as { serial: string }).serial)).toEqual([S1, S2]);
    // назначение пришло: лестница сменилась — ждавшая сессия проекта посажена без её вызова; сессия без проекта ждёт дальше
    fleetOf(s, [rung(A)], [...ALL, { project: "bare", all: true }]);
    await changed(s, host, "keys");
    await until(() => frames(host, "proxy.seat").length === 3, "место после назначения");
    expect(frames(host, "proxy.seat")[2]).toEqual({ serial: S2, account: A, why: "аккаунт открылся" });
  });

  // пункт 4 решения «Ресурсы и план»: кандидаты — ресурсы вида сессии из объединения пулов её проекта без повторов
  it("сессия выбирает из всех пулов проекта разом: аккаунт вне его пулов не берётся, хотя он теснее; в пулах нет аккаунта её вида — отказ называет проект и вид", async () => {
    const gpt = session(S2, "gpt@laptop", { pair: { key: "chatgpt", model: "gpt-6.2-astra", protocol: "chatgpt" } });
    const { s, host, secrets } = await model([rung(A), rung(B, { pressure: 9 })], [session(S1, "site@laptop"), gpt], []);
    fleetOf(s, [rung(A), rung(B, { pressure: 9 })], [{ project: "site", pools: ["main", "night"] }], [{ name: "main", accounts: [A] }, { name: "night", accounts: [A] }]);
    await changed(s, host, "keys");
    expect(await call(s, secrets[0]!)).toBe(A);
    const r = await ask(s, secrets[1]!);
    expect([r.status, ((await r.json()) as { error: { message: string } }).error.message]).toEqual([429, expect.stringContaining("у проекта site нет аккаунтов ChatGPT в его пулах")]);
  });

  // чьё: проход глазами владельца 23 дек. — «История» флота звала выбывшим аккаунт, с которого сессию увела смена модели на другого провайдера
  it("сессию перевели на модель другого провайдера — причина нового места «сменилась модель», а не «прежний аккаунт выбыл»", async () => {
    const GPT = "chatgpt/a@fleet.test", { s, host, secret } = await model([rung(A), rung(GPT, {}, { kind: "chatgpt" })]);
    expect(await call(s, secret)).toBe(A);
    await host.call(proxySessions, { sessions: [session(S1, "site@laptop", { pair: { key: "chatgpt", model: "gpt-6.2-astra", protocol: "chatgpt" } })] });
    const res = ask(s, secret, { body: JSON.stringify({ model: "gpt-6.2-astra", max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) });
    await until(() => frames(host, "proxy.seat").length === 2, "второе место");
    await reply(s, 1, 400, {}, '{"error":{"message":"хватит"}}');
    await res;
    expect(frames(host, "proxy.seat").map((f) => f.why)).toEqual(["новая сессия", "сменилась модель"]);
  });

  // решение сессии дизайна 6 дек.: запись аккаунта переезжает на имя «вид/почта» (keys.set rename) — место сессии названо именем
  it("аккаунт переименован: место на прежнем имени не переносится — следующий вызов выбирает заново, причина — «прежний аккаунт выбыл»", async () => {
    const { s, host, secret } = await model([rung(A)]);
    expect(await call(s, secret)).toBe(A);
    const renamed = "claude/a@fleet.test";
    fleetOf(s, [rung(renamed)]);
    await changed(s, host, "keys");
    expect(await call(s, secret)).toBe(renamed);
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: A, why: "новая сессия" }, { serial: S1, account: renamed, why: "прежний аккаунт выбыл" }]);
  });
});
