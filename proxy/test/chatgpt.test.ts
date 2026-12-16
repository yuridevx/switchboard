// Аккаунт ChatGPT — ресурс с окнами: окна лимита из заголовков ответа бэкенда подписки, строка «выбрано», закрытие по отказу 429 и
// «вход умер». Вызовы идут дверью Codex проходом (перевода вызовов подписки для Claude Code нет): сессия — харнеса Codex.
// Источник свойств — над каждым эталоном.
import { describe, expect, it } from "vitest";
import { CODEX, CODEX_ENTRY, codexStub, proxySecret } from "@sb/protocol";
import { T0, until } from "../stand/index.ts";
import { read } from "../src/limits.ts";
import { ROUND_MS } from "../src/probe.ts";
import { ALL, ask, asked, by, frames, model, reply, rung, S1, sent, session } from "./kit.ts";

const DOWN = '{"error":{"message":"upstream is down"}}';
/** Вызов модели сессии Codex дверью посредника: у процесса — заглушка входа с секретом общего входа. */
async function door(made: Awaited<ReturnType<typeof model>>, name: string) {
  const stub = codexStub((await made.host.call(proxySecret, { who: CODEX_ENTRY })).secret, { exp: 4_000_000_000 });
  return () => fetch(`${made.s.proxy.door}/codex/${S1}/codex/responses`, { method: "POST", headers: { authorization: `Bearer ${stub}`, "content-type": "application/json" }, body: JSON.stringify({ model: name, input: [{ type: "message", role: "user", content: [{ type: "input_text", text: "привет" }] }], stream: true }) });
}

describe("аккаунт ChatGPT — ресурс с окнами", () => {
  const G = "chatgpt/owl@fleet.test", MODEL = "gpt-6.2-astra";
  const RESET_5H = 1_796_540_000, RESET_WEEK = 1_797_000_000;
  /** Ответ бэкенда: первое место — неделя, второе — пять часов. */
  const HEADERS = {
    "x-codex-primary-used-percent": "58.5", "x-codex-primary-window-minutes": "10080", "x-codex-primary-reset-at": String(RESET_WEEK),
    "x-codex-secondary-used-percent": "12", "x-codex-secondary-window-minutes": "300", "x-codex-secondary-reset-at": String(RESET_5H),
  };

  // пункт 1 решения «Ресурсы и план»: «имя окна — по его длине из заголовка, а не по порядку»; пустое второе окно — окна нет
  it("окна читаются из заголовков ответа: имя окна — по его длине в минутах, а не по месту; пустое место и ответ без заголовков окон не дают", () => {
    expect(read("chatgpt", HEADERS, 7)).toEqual({ "codex-weekly": { used: 0.585, resets: RESET_WEEK * 1000, at: 7 }, "codex-5h": { used: 0.12, resets: RESET_5H * 1000, at: 7 } });
    // места поменялись — имена окон те же
    const swapped = Object.fromEntries(Object.entries(HEADERS).map(([k, v]) => [k.includes("primary") ? k.replace("primary", "secondary") : k.replace("secondary", "primary"), v]));
    expect(read("chatgpt", swapped, 7)).toEqual(read("chatgpt", HEADERS, 7));
    expect(read("chatgpt", { ...HEADERS, "x-codex-secondary-used-percent": "", "x-codex-secondary-window-minutes": "" }, 7)).toEqual({ "codex-weekly": { used: 0.585, resets: RESET_WEEK * 1000, at: 7 } });
    expect(read("chatgpt", { "content-type": "text/event-stream" }, 7)).toEqual({});
    // заголовки Claude у аккаунта ChatGPT окон не дают, и наоборот
    expect(read("claude", HEADERS, 7)).toEqual({});
  });

  // пункт 1 решения: «прокси читает окна ChatGPT из заголовков ответа … и шлёт существующим keys.limits»
  it("вызов сессии вида chatgpt идёт аккаунтом лестницы: место — кадром, токен аккаунта — бэкенду, окна из заголовков ответа — службе; итог называет аккаунт", async () => {
    const made = await model([rung(G, {}, { kind: "chatgpt" })], [session(S1, "gpt@laptop", { harness: CODEX, pair: { key: "chatgpt", model: MODEL, protocol: "chatgpt", window: 272_000 } })]);
    const { s, host } = made, talk = await door(made, MODEL);
    s.fleet.values[G] = { value: "at-owl", protocol: "chatgpt", base: `${s.provider.base}/backend-api/codex` };
    const res = talk();
    const q = await sent(s, 0);
    q.res.writeHead(503, { "content-type": "application/json", ...HEADERS }).end(DOWN);
    // дверь ведёт вызов проходом: отказ бэкенда доходит Codex как есть
    expect((await res).status).toBe(503);
    expect([q.req.url, q.req.headers.authorization, (JSON.parse(q.body) as { model: string }).model]).toEqual(["/backend-api/codex/responses", "Bearer at-owl", MODEL]);
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(asked(s, "keys.limits")[0]!.input).toEqual({ name: G, limits: [{ name: "codex-weekly", used: 0.585, resets: RESET_WEEK * 1000, at: T0 }, { name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] });
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: G, why: "новая сессия" }]);
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: G, status: 503, model: MODEL }]);
    expect(s.journal.filter((l) => l.msg === "call").at(-1)).toMatchObject({ callsign: "gpt@laptop", account: G, model: MODEL, status: 503 });
  });

  // чьё: дизайн «Паритет харнесов», решение 2 — перевода вызовов подписки ChatGPT для Claude Code нет: сессию ведёт Codex
  it("вызов процесса Claude Code у сессии на аккаунте ChatGPT — отказ словами «ведёт Codex», бэкенду подписки не ушло ничего", async () => {
    const { s, secret } = await model([rung(G, {}, { kind: "chatgpt" })], [session(S1, "gpt@laptop", { pair: { key: "chatgpt", model: MODEL, protocol: "chatgpt" } })]);
    s.fleet.values[G] = { value: "at-owl", protocol: "chatgpt", base: `${s.provider.base}/backend-api/codex` };
    const res = await ask(s, secret, { body: JSON.stringify({ model: MODEL, max_tokens: 100, messages: [{ role: "user", content: "привет" }] }) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toContain("ведёт Codex");
    expect(s.provider.seen).toHaveLength(0);
  });

  // пункт 4 тикета: «заголовков в ответе нет — аккаунт идёт по существующей ветке „окна не видели“»; пункт 1 решения: «своей пробы у ChatGPT нет»
  it("ответ без заголовков окон службе ничего не сообщает; обход проб аккаунт ChatGPT пропускает — ни кадра пробы, ни своего запроса", async () => {
    const made = await model([rung(G, {}, { kind: "chatgpt", seenAt: 0 })], [session(S1, "gpt@laptop", { harness: CODEX, pair: { key: "chatgpt", model: MODEL, protocol: "chatgpt" } })]);
    const { s, host } = made, talk = await door(made, MODEL);
    s.fleet.values[G] = { value: "at-owl", protocol: "chatgpt", base: `${s.provider.base}/backend-api/codex` };
    const res = talk();
    (await sent(s, 0)).res.writeHead(503, { "content-type": "application/json" }).end(DOWN);
    await res;
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    // обход: лестница перечитана, аккаунт флот не видел (seenAt 0) — пробовать его нечем
    const reads = s.journal.filter((l) => l.msg === "ladder.read").length;
    s.clock.advance(ROUND_MS);
    await until(() => s.journal.filter((l) => l.msg === "ladder.read").length > reads, "обход перечитал лестницу");
    expect([asked(s, "keys.limits"), frames(host, "proxy.probe"), s.provider.seen.length]).toEqual([[], [], 1]);
  });

  // чьё: факт пробы на дев-флоте 6 дек. — бэкенд подписки ответил 200 и в том же ответе назвал неделю выбранной на 100 %; слово тикета:
  // «200 + полное окно → строка есть, 200 + неполное → строки нет»
  it("ответ 200 с полным окном — строка account.spent с заголовками лимитов этого ответа; ответ 200 с неполным окном строки не даёт", async () => {
    const made = await model([rung(G, {}, { kind: "chatgpt" })], [session(S1, "gpt@laptop", { harness: CODEX, pair: { key: "chatgpt", model: MODEL, protocol: "chatgpt", window: 272_000 } })]);
    const { s, host } = made, talk = await door(made, MODEL);
    s.fleet.values[G] = { value: "at-owl", protocol: "chatgpt", base: `${s.provider.base}/backend-api/codex` };
    const spent = () => s.journal.filter((l) => l.msg === "account.spent");
    const call = async (n: number, headers: Record<string, string>) => {
      const res = talk();
      (await sent(s, n)).res.writeHead(200, { "content-type": "text/event-stream", ...headers }).end();
      await res;
      await until(() => frames(host, "proxy.called").length === n + 1, "итог вызова");
    };
    await call(0, HEADERS);
    expect(spent()).toEqual([]);
    const FULL = { ...HEADERS, "x-codex-primary-used-percent": "100", "x-codex-credits-has-credits": "true", "x-codex-credits-balance": "12.5" };
    await call(1, FULL);
    expect(spent()).toMatchObject([{ level: "warn", account: G, callsign: "gpt@laptop", windows: ["codex-weekly"], headers: FULL }]);
    expect(spent()[0]!.headers).toEqual(FULL);
  });

  // чьё: слово тикета «писать на перемену»; факт прода 6 дек. — 17 строк warn за 80 с от двух сессий, по строке на вызов, при неделе 100 %;
  // остаток кредитов (x-codex-credits-balance 49909 → 49886 за те же 80 с) — «числом ресурса, а не строкой журнала на каждый вызов»
  it("серия ответов 200 с неделей 100 % — строка account.spent одна; окно открылось и выбрано снова — вторая; остаток кредитов идёт службе числом вместе с окнами", async () => {
    const { s, call } = await resource();
    const spent = () => s.journal.filter((l) => l.msg === "account.spent");
    const full = (balance: string, five = "12") => ({ ...WEEK_FULL, "x-codex-secondary-used-percent": five, "x-codex-credits-balance": balance });
    await call(0, full("49909"));
    await call(1, full("49900"));
    await call(2, full("49886", "13"));
    expect(spent().length).toBe(1);
    // кредиты сами сообщения не вызывают: второй ответ с прежними окнами службе не шёл, третий — с новым числом пяти часов и своим остатком
    await until(() => asked(s, "keys.limits").length === 2, "окна и кредиты сообщены службе");
    expect(limits(s).map((i) => i.credits)).toEqual([49909, 49886]);
    // неделя сброшена — состояние сменилось молча; выбрана снова — новая строка
    await call(3, HEADERS);
    expect(spent().length).toBe(1);
    await call(4, full("49000"));
    await call(5, full("48990"));
    expect(spent().length).toBe(2);
  });

  /** Сессия вида chatgpt на аккаунтах лестницы; вызов номер n бэкенд закрывает этим статусом и заголовками. */
  async function resource(accounts = [rung(G, {}, { kind: "chatgpt" })]) {
    const made = await model(accounts, [session(S1, "gpt@laptop", { harness: CODEX, pair: { key: "chatgpt", model: MODEL, protocol: "chatgpt", window: 272_000 } })]);
    for (const a of accounts) made.s.fleet.values[a.name] = { value: `tok:${a.name}:${a.tail}`, protocol: "chatgpt", base: `${made.s.provider.base}/backend-api/codex` };
    const talk = await door(made, MODEL);
    const call = async (n: number, headers: Record<string, string>) => {
      const res = talk();
      const q = await sent(made.s, n);
      q.res.writeHead(200, { "content-type": "text/event-stream", ...headers }).end();
      await res;
      await until(() => frames(made.host, "proxy.called").length === n + 1, "итог вызова");
      return by(q);
    };
    return { ...made, call, talk };
  }
  const WEEK_FULL = { ...HEADERS, "x-codex-primary-used-percent": "100" };
  const limits = (s: Awaited<ReturnType<typeof resource>>["s"]) => asked(s, "keys.limits").map((a) => a.input);

  // чьё: слово тикета «успешный ответ ChatGPT не закрывает аккаунт» — решение сессии дизайна «Ресурсы и план», то же основание, что у
  // закреплённого «Ответивший аккаунт не закрыт»; факт дев-флота 6 дек.: ответ 200 с неделей 100 % закрыл аккаунт до 10 дек.
  // слово тикета «у ChatGPT неделя на экране 0 %, а провайдер называет 100 %»: число идёт службе с пометкой over — измерение, а не закрытие
  it("ответ 200 с неделей 100 %: окно идёт службе с пометкой over — следующий вызов сессии идёт тем же аккаунтом", async () => {
    const { s, host, call } = await resource();
    expect(await call(0, { "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "10080", "x-codex-primary-reset-at": String(RESET_WEEK) })).toBe(G);
    expect(await call(1, WEEK_FULL)).toBe(G);
    // второй ответ назвал ещё и пять часов — новое сообщение
    await until(() => asked(s, "keys.limits").length === 2, "окна сообщены службе");
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-weekly", used: 1, resets: RESET_WEEK * 1000, at: T0, over: true }], ok: true }, { name: G, limits: [{ name: "codex-weekly", used: 1, resets: RESET_WEEK * 1000, at: T0, over: true }, { name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }], ok: true }]);
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: G, why: "новая сессия" }]);
  });

  it("ответ 200 с неделей 100 % и пятью часами 40 %: пять часов сообщены как есть, неделя — с пометкой over", async () => {
    const { s, call } = await resource();
    await call(0, { ...WEEK_FULL, "x-codex-secondary-used-percent": "40" });
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-weekly", used: 1, resets: RESET_WEEK * 1000, at: T0, over: true }, { name: "codex-5h", used: 0.4, resets: RESET_5H * 1000, at: T0 }], ok: true }]);
  });

  it("отказ 429 с неделей 100 %: окно сообщено службе, аккаунт закрыт до часа сброса — тот же вызов идёт следующим аккаунтом", async () => {
    const G2 = "chatgpt/fox@fleet.test", first = rung(G, { pressure: 2 }, { kind: "chatgpt" }), second = rung(G2, {}, { kind: "chatgpt" });
    const { s, host, talk } = await resource([first, second]);
    // час сброса недели — впереди часов стенда
    const resets = T0 + 3_600_000, REFUSED = { ...WEEK_FULL, "x-codex-primary-reset-at": String(resets / 1000) };
    // служба отвечает на сообщение об отказе свежей лестницей: аккаунт закрыт до сброса недели
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [rung(G, { pressure: 2, until: resets }, { kind: "chatgpt" }), second], routes: ALL });
    // вызов идёт проходом: отказ лимита до Codex не доходит — тот же вызов посредник ведёт следующим аккаунтом
    const res = talk();
    expect(by(await reply(s, 0, 429, REFUSED, '{"error":{"type":"usage_limit_reached"}}'))).toBe(G);
    expect(by(await reply(s, 1, 200, { "content-type": "text/event-stream" }, ""))).toBe(G2);
    expect((await res).status).toBe(200);
    await until(() => frames(host, "proxy.called").length === 1, "итог вызова");
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-weekly", used: 1, resets, at: T0 }, { name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] }]);
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: G, why: "новая сессия" }, { serial: S1, account: G2, why: "лимит" }]);
  });

  // чьё: факт прода 7 дек. 03:07 UTC — ответ 401 с заголовком недели 100 % записал «неделя выбрана» и закрыл единственный аккаунт ChatGPT до 10 дек.;
  // слово тикета: «окно, названное выбранным, идёт службе только из отказа 429»; обычный 401 — «вход умер», как раньше
  // стоп совета 7 дек.: отказ не-429 о лимите не говорит — выбранное окно из него службе не идёт ни закрытием, ни пометкой over (429 → 401 открывал аккаунт)
  it("отказ 401 с неделей 100 %: службе уходит «вход умер», неделя не сообщается — ни закрытием, ни с пометкой over", async () => {
    const { s, host, talk } = await resource();
    const res = talk();
    await reply(s, 0, 401, WEEK_FULL, '{"error":{"message":"Provided authentication token is expired"}}');
    // статуса 401 Codex от двери не получает (по нему он пошёл бы обновлять заглушку входа): годных аккаунтов больше нет — отказ лимита подписки
    expect((await res).status).toBe(429);
    await until(() => frames(host, "proxy.called").length === 1, "итог отказа");
    await until(() => asked(s, "keys.limits").length === 1, "отказ сообщён службе");
    expect(limits(s)).toMatchObject([{ name: G, limits: [{ name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }], dead: { tail: expect.any(String) } }]);
    expect(limits(s)[0]!.limits).toHaveLength(1);
  });

  // чьё: факт прода 7 дек. 03:07:34 UTC — 401 со словами сбоя сервера входа OpenAI помечен bad_token, через 40 с тот же вход ответил 200;
  // слово тикета: «не „вход умер“ — нет account.token bad_token и нет dead»
  it("отказ 401 со словами «authentication failed (status=503)»: сбой сервера входа провайдера — не «вход умер»: Codex — временный отказ 503, аккаунт в выборе", async () => {
    const { s, host, call, talk } = await resource();
    const res = talk();
    await reply(s, 0, 401, HEADERS, '{"error":{"message":"authentication failed (status=503): {\\"error\\":\\"Too many concurrent requests\\"}"}}');
    expect((await res).status).toBe(503);
    await until(() => frames(host, "proxy.called").length === 1, "итог отказа");
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-weekly", used: 0.585, resets: RESET_WEEK * 1000, at: T0 }, { name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] }]);
    expect(s.journal.filter((l) => l.msg === "account.token")).toEqual([]);
    expect(await call(1, HEADERS)).toBe(G);
  });

  // стоп совета 7 дек.: последовательность 429 → 500 открывала исчерпанный аккаунт — из отказа не-429 выбранное окно не идёт
  it("отказ 500 с неделей 100 %: неделя службе не сообщается — ни закрытием, ни с пометкой over; следующий вызов сессии идёт тем же аккаунтом", async () => {
    const { s, host, call, talk } = await resource();
    const res = talk();
    await reply(s, 0, 500, WEEK_FULL, DOWN);
    await res;
    await until(() => frames(host, "proxy.called").length === 1, "итог отказа");
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] }]);
    expect(await call(1, HEADERS)).toBe(G);
  });

  // чьё: замечание совета 7 дек. — слова «authentication failed (status=5xx)» принадлежат OpenAI: у аккаунта другого вида 401 с ними — обычный отказ входа
  it("Claude: отказ 401 со словами «authentication failed (status=503)» — «вход умер», как любой 401", async () => {
    const C = "c@fleet.test";
    const { s, host, secret } = await model([rung(C)]);
    const res = ask(s, secret);
    await reply(s, 0, 401, {}, '{"type":"error","error":{"type":"authentication_error","message":"authentication failed (status=503): upstream"}}');
    await res;
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    await until(() => asked(s, "keys.limits").length === 1, "отказ сообщён службе");
    expect(limits(s)).toMatchObject([{ name: C, dead: { tail: expect.any(String) } }]);
    expect(s.journal.filter((l) => l.msg === "account.token")).toMatchObject([{ account: C, word: "bad_token" }]);
  });

  // чьё: код — поведение Claude прежнее: число в успешном ответе закрывает его аккаунт
  it("Claude: ответ 200 с неделей 100 % — окно сообщено службе, как раньше", async () => {
    const C = "c@fleet.test", resets = T0 + 3_600_000;
    const { s, host, secret } = await model([rung(C)]);
    const res = ask(s, secret);
    await reply(s, 0, 200, { "anthropic-ratelimit-unified-7d-utilization": "1", "anthropic-ratelimit-unified-7d-reset": String(resets / 1000) });
    expect((await res).status).toBe(200);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(limits(s)).toEqual([{ name: C, limits: [{ name: "seven_day", used: 1, resets, at: T0 }], ok: true }]);
  });
});
