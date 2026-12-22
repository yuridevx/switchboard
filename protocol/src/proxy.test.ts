// Договор потока «Посредник и ключи»: формы семи сообщений канала Host ↔ посредник и лестницы аккаунтов — по годному и негодному примеру;
// эталоны общего правила сравнения аккаунтов над фактами лестницы. Источник свойств — дизайн, согласованный советом 3 дек.; чьё у эталонов сравнения —
// над каждым.
import { describe, expect, it } from "vitest";
import { chooseAccount, contract, keysLadder, keysLimits, ladderRungs, Mode, modeCarry, modeOn, orderAccounts, proxyCalled, proxyChanged, proxyProbe, proxySeat, proxySecret, proxySessions, type Channel, type Ladder, type Rung } from "./index.ts";

const S = "s-0a1b2c3d-0000-4000-8000-000000000001", R = "r-0a1b2c3d-0000-4000-8000-000000000002";
const A = "a@example.com", B = "b@example.com", C = "c@example.com";
const pair = { key: "claude", model: "claude-fable-5-2", protocol: "claude", window: 1_000_000 };
const session = { serial: S, callsign: "site@laptop", project: "site", harness: "claude", pair, seat: { account: A, at: 5 } };
const takes = (schema: { safeParse(v: unknown): { success: boolean } }, v: unknown) => schema.safeParse(v).success;

describe("режимы разрешений у программ модели", () => {
  // чьё: договор смены модели — режим, которого у новой программы нет, становится «спрашивать»: прав у сессии не прибавляется
  it("режим есть либо причина словами; при смене программы свой режим остаётся, чужой становится «спрашивать»", () => {
    const has = (key?: string) => Mode.options.filter((m) => modeOn(key, m) === true);
    expect([has("claude"), has("gemini"), has("chatgpt")]).toEqual([["all", "ask", "plan", "edits", "auto"], ["all", "ask", "plan", "edits"], ["all", "ask"]]);
    // ключ провайдера и документ без ключа — Claude Code
    expect([has(undefined), has("deepseek")]).toEqual([has("claude"), has("claude")]);
    for (const key of ["claude", "gemini", "chatgpt"]) for (const m of Mode.options) {
      const can = modeOn(key, m);
      expect([key, m, modeCarry(key, m)]).toEqual([key, m, can === true ? m : "ask"]);
      if (can !== true) expect(can).toMatch(/режим/);
    }
  });
});

describe("канал Host ↔ посредник: семь сообщений", () => {
  it("имена договора: четыре запроса посреднику и три его кадра, хозяин — proxy; лестница — запрос службы ключей только машине", () => {
    const own = contract.all().filter((d) => d.owner === "proxy");
    expect(own.map((d) => [d.name, d.kind]).sort()).toEqual([
      ["proxy.called", "frame"], ["proxy.changed", "request"], ["proxy.fetch", "request"], ["proxy.probe", "frame"], ["proxy.seat", "frame"], ["proxy.secret", "request"], ["proxy.sessions", "request"],
    ]);
    for (const d of own) if (d.kind === "request") expect([d.name, d.target, d.tool]).toEqual([d.name, "proxy", undefined]);
    expect(keysLadder).toMatchObject({ owner: "keys", target: "service", machineOnly: true });
  });
  it("proxy.sessions: снимок — номер, позывной, пара модели, место от Host; ответ — места", () => {
    expect(takes(proxySessions.input, { sessions: [session, { serial: S, callsign: "b@laptop", harness: "agy", pair: { key: "gemini", model: "gemini-3-pro", protocol: "gemini" } }] })).toBe(true);
    expect(takes(proxySessions.input, { sessions: [] })).toBe(true);
    // сессия без номера, с позывным вместо номера, без пары, с парой без способа говорить
    for (const bad of [{ ...session, serial: undefined }, { ...session, serial: "site@laptop" }, { ...session, pair: undefined }, { ...session, pair: { key: "claude", model: "m" } }, { ...session, seat: { account: A } }])
      expect(takes(proxySessions.input, { sessions: [bad] })).toBe(false);
    expect(takes(proxySessions.output, { seats: [{ serial: S, account: A }, { serial: S, wait: 9, why: "годных аккаунтов нет" }, { serial: S }] })).toBe(true);
    expect(takes(proxySessions.output, { seats: [{ account: A }] })).toBe(false);
  });
  it("proxy.secret: номер сессии, общий вход и дверь событий Antigravity, имя разового запуска — и ничего другого", () => {
    for (const id of [S, "agy", "agy-hook", R]) expect(takes(proxySecret.input, { who: id })).toBe(true);
    for (const id of ["site@laptop", "host", "r-1", "", undefined]) expect(takes(proxySecret.input, { who: id })).toBe(false);
    expect(takes(proxySecret.output, { secret: `${S}.c2lnbg` })).toBe(true);
    expect(takes(proxySecret.output, { secret: "" })).toBe(false);
  });
  it("proxy.changed: ключи, правила замены, лимиты — с часом нажатия", () => {
    for (const ok of [{ what: "keys" }, { what: "rewrite" }, { what: "limits", at: 7 }]) expect(takes(proxyChanged.input, ok)).toBe(true);
    for (const bad of [{ what: "limits" }, { what: "repos" }, {}]) expect(takes(proxyChanged.input, bad)).toBe(false);
  });
  it("proxy.called: итог — сессии по номеру или запуска; аккаунтом, ключом или без имени", () => {
    expect(takes(proxyCalled.payload, { serial: S, account: A, status: 200, ms: 1200, model: "claude-fable-5-2" })).toBe(true);
    expect(takes(proxyCalled.payload, { run: R, key: "router", status: 401, ms: 80, why: "ключ не принят" })).toBe(true);
    expect(takes(proxyCalled.payload, { serial: S, status: 200, ms: 5 })).toBe(true);
    // ничей, сразу чей-то и запуска, по позывному, аккаунт и ключ разом, без статуса
    for (const bad of [{ status: 200, ms: 1 }, { serial: S, run: R, status: 200, ms: 1 }, { serial: "site@laptop", status: 200, ms: 1 }, { serial: S, account: A, key: "router", status: 200, ms: 1 }, { serial: S, ms: 1 }])
      expect(takes(proxyCalled.payload, bad)).toBe(false);
  });
  it("proxy.seat: аккаунт, час ожидания или обрыв — по номеру сессии", () => {
    for (const ok of [{ serial: S, account: A, why: "давление выше" }, { serial: S, wait: 9 }, { serial: S, account: B, broken: true }]) expect(takes(proxySeat.payload, ok)).toBe(true);
    for (const bad of [{ account: A }, { serial: S, broken: false }, { serial: S, wait: "9" }]) expect(takes(proxySeat.payload, bad)).toBe(false);
  });
  it("proxy.probe: имя запуска, секрет и аккаунт", () => {
    expect(takes(proxyProbe.payload, { run: R, secret: `${R}.c2lnbg`, account: A })).toBe(true);
    for (const bad of [{ run: R, secret: "x" }, { run: S, secret: "x", account: A }, { run: R, account: A }]) expect(takes(proxyProbe.payload, bad)).toBe(false);
  });
});

describe("лестница аккаунтов: keys.ladder и ответ keys.limits — одна схема", () => {
  const ladder = {
    at: 100, routes: [{ project: "site", pools: ["main", "night"] }, { project: "lab", all: true }], pools: [{ name: "main", accounts: [A] }, { name: "night", accounts: [A] }],
    accounts: [
      { name: A, kind: "claude", tail: "…9f3a", ok: true, seenAt: 90, channels: { fable: { mode: "first", pressure: 1.2, hotUntil: 300, pull: 80 }, other: { mode: "auto", pressure: 0.4, until: 500, kept: true } } },
      { name: B, kind: "gemini", tail: "…11aa", ok: false, why: "вход не принят", seenAt: 0, channels: { gemini: { mode: "off", pressure: 0, until: 0 } } },
    ],
  };
  it("годная лестница проходит обе схемы; ввод лестницы пуст", () => {
    expect(keysLimits.output).toBe(keysLadder.output);
    expect(takes(keysLadder.output, ladder)).toBe(true);
    expect(takes(keysLadder.input, {})).toBe(true);
  });
  // решение совета «Ресурсы и план» (пункт 4): ресурс сессия получает только через проект
  it("кандидаты сессии — ресурсы её канала из пулов её проекта, ресурс двух пулов — один раз; проекту даны все — все; проект без записи и сессия без проекта — никого", () => {
    const names = (channel: Channel, project?: string) => ladderRungs(ladder as Ladder, channel, project).map((r) => r.account);
    expect(names("fable", "site")).toEqual([A]);
    expect(names("gemini", "site")).toEqual([]);
    expect(names("gemini", "lab")).toEqual([B]);
    expect([names("fable", "bot"), names("fable")]).toEqual([[], []]);
  });
  it("негодная: без часа расчёта, без версии значения, без свежести окон, чужой вид, чужой режим, давление не числом, «закрыт запасом» не признаком, час «остынет в» не числом", () => {
    const [a] = ladder.accounts;
    const bad = [
      { ...ladder, at: undefined }, { ...ladder, routes: undefined },
      ...[{ tail: undefined }, { seenAt: undefined }, { kind: "openai" }, { channels: { fable: { mode: "last", pressure: 1 } } }, { channels: { fable: { mode: "auto", pressure: "1" } } }, { channels: { fable: { mode: "auto", pressure: 1, kept: false } } }, { channels: { fable: { mode: "auto", pressure: 1, hotUntil: "300" } } }]
        .map((patch) => ({ ...ladder, accounts: [{ ...a, ...patch }] })),
    ];
    for (const b of bad) expect(takes(keysLadder.output, b), JSON.stringify(b)).toBe(false);
  });
  it("keys.limits: «вход умер» несёт версию значения и проект; ok — только признак успешного ответа", () => {
    const limits = [{ name: "seven_day", used: 0.4, at: 5 }];
    for (const ok of [{ name: A, limits }, { name: A, limits, ok: true }, { name: A, limits: [], dead: { tail: "…9f3a", project: "site" } }, { name: A, limits: [], dead: { tail: "…9f3a" } }, { name: A, limits: [], dead: { tail: "…9f3a", why: "OAuth authentication is currently not allowed for this organization." } }])
      expect(takes(keysLimits.input, ok)).toBe(true);
    for (const bad of [{ name: A, limits, ok: false }, { name: A, limits: [], dead: {} }, { name: A, limits: [], dead: true }]) expect(takes(keysLimits.input, bad)).toBe(false);
  });
});

describe("выбор аккаунта: одно правило над фактами лестницы", () => {
  const rung = (account: string, p: Partial<Rung> = {}): Rung => ({ account, mode: "auto", pressure: 1, ...p });
  // чьё: код — счёт pressure² / (1 + тёплые)
  it("при равном автоматическом приоритете занятость меняет победителя; режим «первым» сильнее счёта", () => {
    const rungs = [rung(A, { pressure: 2 }), rung(B, { pressure: 1.5 })];
    expect(chooseAccount(rungs).account).toBe(A);
    // 2² / (1 + 1) = 2 против 1,5² = 2,25
    const busy = chooseAccount(rungs, { [A]: 1 });
    expect(busy.account).toBe(B);
    expect(busy.candidates.map((c) => [c.account, c.warm, c.score])).toEqual([[A, 1, 2], [B, 0, 2.25]]);
    expect(chooseAccount([rung(A, { pressure: 9 }), rung(B, { mode: "first", pressure: 0.1 })]).account).toBe(B);
  });
  // решение совета «Ресурсы и план» (пункт 5): горячий аккаунт новую сессию не получает; режим «первым» старше счёта, но не «горячего»
  it("горячий аккаунт не берётся при не горячем — ни с давлением выше, ни в режиме «первым»; в порядке строк горячие идут после остальных", () => {
    expect(chooseAccount([rung(A, { pressure: 9, hotUntil: 500 }), rung(B, { pressure: 0.2 })]).account).toBe(B);
    expect(chooseAccount([rung(A, { mode: "first", hotUntil: 500 }), rung(B)]).account).toBe(B);
    expect(chooseAccount([rung(A, { hotUntil: 500 }), rung(B), rung(C, { mode: "first" })]).account).toBe(C);
    expect(orderAccounts([rung(A, { pressure: 9, hotUntil: 500 }), rung(B), rung(C, { until: 900 })])).toEqual([B, A, C]);
  });
  // решение совета (замечание Neon): одинокий горячий аккаунт не запирает новый разговор; слово владельца 16 дек.: единственный открытый
  // аккаунт с горячим статусом «очень сильно тормозит работу» — «горяч» сессию не запирает и при тёплых сессиях на нём
  it("все кандидаты горячие: берётся горячий, отказа нет; равные на лестнице — тот, что остынет раньше", () => {
    const rungs = [rung(A, { hotUntil: 900 }), rung(B, { hotUntil: 500 })];
    expect(chooseAccount([rung(A, { hotUntil: 900 })]).account).toBe(A);
    expect(chooseAccount(rungs).account).toBe(B);
    expect(chooseAccount(rungs, { [B]: 1 }).account).toBe(A);
    expect(chooseAccount(rungs, { [A]: 1, [B]: 1 })).toMatchObject({ account: B });
    expect(chooseAccount(rungs, { [A]: 1, [B]: 1 }).wait).toBeUndefined();
    // единственный открытый горяч, на нём тёплые сессии: берётся он — закрытого соседа не ждут
    expect(chooseAccount([rung(A, { hotUntil: 900 }), rung(B, { until: 400 })], { [A]: 4 })).toMatchObject({ account: A });
  });
  // чьё: совет prod41 (16 дек.), находка Fable — при всех горячих порядок не знал режима «первым», давления и числа тёплых: новые сессии
  // машины с тёплыми на каждом аккаунте садились на один; порядок строк страницы расходился с выбором
  it("все кандидаты горячие: порядок — та же лестница, что у не горячих: «первым», затем счёт с тёплыми — сессии расходятся; строки страницы идут в порядке выбора", () => {
    const hot = [rung(A, { hotUntil: 500 }), rung(B, { hotUntil: 700 }), rung(C, { hotUntil: 900 })];
    // на каждом тёплая: шесть сессий подряд расходятся по двое, а не садятся на тот, что остынет раньше
    const warm: Record<string, number> = { [A]: 1, [B]: 1, [C]: 1 };
    const got: string[] = [];
    for (let i = 0; i < 6; i++) {
      const account = chooseAccount(hot, warm).account!;
      got.push(account);
      warm[account]!++;
    }
    expect(got).toEqual([A, B, C, A, B, C]);
    // режим «первым» и давление — как у не горячих
    expect(chooseAccount([rung(A, { hotUntil: 500 }), rung(B, { mode: "first", hotUntil: 900 })], { [A]: 1, [B]: 3 }).account).toBe(B);
    expect(chooseAccount([rung(A, { hotUntil: 500 }), rung(B, { pressure: 2, hotUntil: 900 })]).account).toBe(B);
    // страница: первая строка — тот, кого возьмёт новая сессия, при любых тёплых
    for (const w of [{}, { [A]: 1 }, { [A]: 1, [B]: 1 }, { [A]: 2, [B]: 1, [C]: 1 }] as Array<Record<string, number>>) {
      const rungs = [...hot, rung("d@example.com", { until: 950 })];
      expect(orderAccounts(rungs, w)[0]).toBe(chooseAccount(rungs, w).account);
    }
    expect(orderAccounts([rung(A, { hotUntil: 900 }), rung(B, { hotUntil: 500 }), rung(C, { mode: "first", hotUntil: 950 })])).toEqual([C, B, A]);
  });
  // чьё: совет о сборке 112 (16 дек.), находка Fable — сравнение счёта «разница меньше допуска» нетранзитивно: порядок зависел от входа
  it("счета трёх аккаунтов отличаются на доли допуска цепочкой: порядок и выбор одни при любом порядке входа", () => {
    const [a, b, c] = [rung(A, { pressure: 1 }), rung(B, { pressure: Math.sqrt(1 + 0.6e-9) }), rung(C, { pressure: Math.sqrt(1 + 1.2e-9) })];
    const inputs = [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]];
    expect(new Set(inputs.map((x) => orderAccounts(x).join())).size).toBe(1);
    expect(new Set(inputs.map((x) => chooseAccount(x).account)).size).toBe(1);
    // равные во всём — по имени
    expect(orderAccounts([rung(B), rung(C), rung(A)])).toEqual([A, B, C]);
  });
  it("закрытые и выключенные в выбор не идут; открытых нет — час ближайшего открытия, пропущенный вызовом ждёт вместе со всеми", () => {
    const rungs = [rung(A, { until: 900 }), rung(B, { until: 400 }), rung(C, { mode: "off", until: 0 })];
    expect(chooseAccount(rungs)).toEqual({ candidates: [], wait: 400 });
    expect(chooseAccount([rung(A, { until: 0 })])).toEqual({ candidates: [] });
    expect(chooseAccount([rung(A), rung(B, { until: 400 })], {}, (n) => n === A)).toEqual({ candidates: [], wait: 400 });
    expect(orderAccounts([rung(A, { until: 900 }), rung(B), rung(C, { pressure: 2 })])).toEqual([C, B, A]);
    // закрыт только запасом Fable — причина ожидания своя: это не сброс окна
    expect(chooseAccount([rung(A, { until: 900 }), rung(B, { until: 400, kept: true })])).toEqual({ candidates: [], wait: 400, why: "kept" });
  });
});
