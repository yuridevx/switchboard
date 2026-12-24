// Аккаунт ChatGPT — ресурс флота с окнами лимитов: что посредник узнаёт из ответов бэкенда подписки и как закрывает аккаунт — на вызовах Codex.
// Источник свойств — факты прода и дев-флота, названные у проверок, и нынешнее поведение кода посредника («чьё: код»).
import { describe, expect, it } from "vitest";
import { T0, until } from "../stand/index.ts";
import { read } from "../src/limits.ts";
import { ROUND_MS } from "../src/probe.ts";
import { ALL, ask, asked, codex, frames, GPT, gpt, model, reply, rung, S1, token } from "./kit.ts";

const DOWN = '{"error":{"message":"upstream is down"}}';

/** Аккаунт ChatGPT — ресурс флота: сессия называет вид (key: chatgpt), аккаунт выбирает посредник; окна — из заголовков ответа бэкенда подписки.
 *  Зафиксированный вход — заголовки, как их читает открытый Codex CLI (codex-rs: x-codex-primary/secondary-used-percent, -window-minutes, -reset-at). */
describe("аккаунт ChatGPT — ресурс с окнами", () => {
  const G = "chatgpt/owl@fleet.test";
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
    const { s, host, talk } = await codex([gpt(G)]);
    const res = talk();
    const q = await reply(s, 0, 503, HEADERS, DOWN);
    // отказ бэкенда доходит как есть
    expect([(await res).status, await (await res).text()]).toEqual([503, DOWN]);
    expect([q.req.url, q.req.headers.authorization, (JSON.parse(q.body) as { model: string }).model]).toEqual(["/backend-api/codex/responses", `Bearer ${token(`acc-${G}`)}`, GPT]);
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(asked(s, "keys.limits")[0]!.input).toEqual({ name: G, limits: [{ name: "codex-weekly", used: 0.585, resets: RESET_WEEK * 1000, at: T0 }, { name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] });
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: G, why: "новая сессия" }]);
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: G, status: 503, model: GPT }]);
    expect(s.journal.filter((l) => l.msg === "call").at(-1)).toMatchObject({ callsign: "gpt@laptop", account: G, model: GPT, status: 503 });
  });

  // пункт 4 тикета: «заголовков в ответе нет — аккаунт идёт по существующей ветке „окна не видели“»; пункт 1 решения: «своей пробы у ChatGPT нет»
  it("ответ без заголовков окон службе ничего не сообщает; обход проб аккаунт ChatGPT пропускает — ни кадра пробы, ни своего запроса", async () => {
    const { s, host, talk } = await codex([gpt(G, {}, { seenAt: 0 })]);
    const res = talk();
    await reply(s, 0, 503, {}, DOWN);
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
    const { s, call } = await resource();
    const spent = () => s.journal.filter((l) => l.msg === "account.spent");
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

  /** Вызов номер n бэкенд закрывает статусом 200 и этими заголовками; ответ — каким аккаунтом он ушёл. */
  async function resource(accounts = [gpt(G)]) {
    const made = await codex(accounts);
    const call = async (n: number, headers: Record<string, string>) => {
      const res = made.talk();
      const q = await reply(made.s, n, 200, { "content-type": "text/event-stream", ...headers }, "");
      await (await res).text();
      await until(() => frames(made.host, "proxy.called").length === n + 1, "итог вызова");
      return String(q.req.headers["chatgpt-account-id"]).replace("acc-", "");
    };
    return { ...made, call };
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
    const G2 = "chatgpt/fox@fleet.test", first = gpt(G, { pressure: 2 }), second = gpt(G2);
    const { s, host, talk } = await codex([first, second]);
    // час сброса недели — впереди часов стенда
    const resets = T0 + 3_600_000, REFUSED = { ...WEEK_FULL, "x-codex-primary-reset-at": String(resets / 1000) };
    // служба отвечает на сообщение об отказе свежей лестницей: аккаунт закрыт до сброса недели
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [gpt(G, { pressure: 2, until: resets }), second], routes: ALL });
    const res = talk();
    expect((await reply(s, 0, 429, REFUSED, '{"error":{"type":"usage_limit_reached"}}')).req.headers["chatgpt-account-id"]).toBe(`acc-${G}`);
    expect((await reply(s, 1)).req.headers["chatgpt-account-id"]).toBe(`acc-${G2}`);
    expect((await res).status).toBe(200);
    await until(() => frames(host, "proxy.called").length === 1, "итог вызова");
    expect(s.journal.filter((l) => l.msg === "account.closed")).toMatchObject([{ level: "info", account: G, kind: "codex-weekly" }]);
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-weekly", used: 1, resets, at: T0 }, { name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] }]);
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: G, why: "новая сессия" }, { serial: S1, account: G2, why: "лимит" }]);
  });

  // чьё: факт прода 7 дек. 03:07 UTC — ответ 401 с заголовком недели 100 % записал «неделя выбрана» и закрыл единственный аккаунт ChatGPT до 10 дек.;
  // слово тикета: «окно, названное выбранным, идёт службе только из отказа 429»; обычный 401 — «вход умер», как раньше
  // стоп совета 7 дек.: отказ не-429 о лимите не говорит — выбранное окно из него службе не идёт ни закрытием, ни пометкой over (429 → 401 открывал аккаунт)
  // чьё: факт дев-флота 17 дек. («Codex is at capacity», retry-after 5–6 с) и факт прода 7 дек. (аккаунт на кредитах отвечает при неделе 100 %)
  it("аккаунт отвечает на кредитах, и провайдер просит подождать: пауза и тот же аккаунт; неделя закрытой не сообщается", async () => {
    const { s, talk } = await codex([gpt(G)]);
    const one = talk();
    await reply(s, 0, 200, WEEK_FULL);
    await one;
    const two = talk();
    await reply(s, 1, 429, { ...WEEK_FULL, "retry-after": "5" }, '{"error":{"message":"Codex is at capacity"}}');
    await until(() => s.clock.pending().includes(5000), "пауза поставлена");
    s.clock.advance(5000);
    await reply(s, 2);
    expect((await two).status).toBe(200);
    expect(asked(s, "keys.limits").flatMap((a) => a.input.limits as Array<{ name: string; over?: true }>).filter((l) => l.name === "codex-weekly" && !l.over)).toEqual([]);
  });

  it("отказ 401 с неделей 100 %: службе уходит «вход умер», неделя не сообщается — ни закрытием, ни с пометкой over", async () => {
    const { s, host, talk } = await resource();
    const res = talk();
    await reply(s, 0, 401, WEEK_FULL, '{"error":{"message":"Provided authentication token is expired"}}');
    // других аккаунтов нет — отказ лимита: статуса 401 Codex не получает
    expect((await res).status).toBe(429);
    await until(() => frames(host, "proxy.called").length === 1, "итог отказа");
    await until(() => asked(s, "keys.limits").length === 1, "отказ сообщён службе");
    expect(limits(s)).toMatchObject([{ name: G, limits: [{ name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }], dead: { tail: expect.any(String) } }]);
    expect(limits(s)[0]!.limits).toHaveLength(1);
  });

  // чьё: факт прода 17–18 и 20 дек. 2026 — токен доступа единственного аккаунта ChatGPT отвергнут, долгий служил: сессии стояли 13,6 и 10,6 ч
  it("отказ 401 токену доступа, служба вернула аккаунт с новым входом: тот же вызов идёт тем же аккаунтом с новым токеном — отказа и ожидания нет; отвергнут и новый — следующего захода нет", async () => {
    const { s, host, talk } = await codex([gpt(G)]);
    let n = 0;
    s.fleet.limits = (i) => {
      if (!i.dead) return s.fleet.ladder;
      const tail = `new${++n}`;
      s.fleet.values[G] = { ...s.fleet.values[G]!, value: token("acc-new").replace(/AAAA$/, tail) };
      return (s.fleet.ladder = { ...s.fleet.ladder, at: s.clock.now(), accounts: [gpt(G, {}, { tail })] });
    };
    const EXPIRED = '{"error":{"message":"Your authentication token has expired."}}';
    const res = talk();
    await reply(s, 0, 401, {}, EXPIRED);
    const again = await reply(s, 1);
    expect([again.req.headers["chatgpt-account-id"], (await res).status]).toEqual(["acc-new", 200]);
    await until(() => frames(host, "proxy.called").length === 1, "итог вызова");
    expect(frames(host, "proxy.seat")).toMatchObject([{ serial: S1, account: G }]);
    const second = talk();
    await reply(s, 2, 401, {}, EXPIRED);
    await reply(s, 3, 401, {}, EXPIRED);
    expect((await second).status).toBeGreaterThanOrEqual(400);
    expect(s.provider.seen).toHaveLength(4);
  });

  // чьё: факт прода 7 дек. 03:07:34 UTC — 401 со словами сбоя сервера входа OpenAI помечен bad_token, через 40 с тот же вход ответил 200;
  // слово тикета: «не „вход умер“ — нет account.token bad_token и нет dead»
  it("отказ 401 со словами «authentication failed (status=503)»: сбой сервера входа провайдера — не «вход умер»: программе 503, аккаунт в выборе", async () => {
    const { s, host, talk, call } = await resource();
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
    const { s, host, talk, call } = await resource();
    const res = talk();
    await reply(s, 0, 500, WEEK_FULL, DOWN);
    await res;
    await until(() => frames(host, "proxy.called").length === 1, "итог отказа");
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены службе");
    expect(limits(s)).toEqual([{ name: G, limits: [{ name: "codex-5h", used: 0.12, resets: RESET_5H * 1000, at: T0 }] }]);
    expect(await call(1, HEADERS)).toBe(G);
  });

  // чьё: факт опыта 18 нояб. — токен доступа стареет; код — один запрос на всех, кто ждёт
  it("до срока значения ключ у службы не спрашивается; после — один запрос на все вызовы, что идут разом, и они идут с новым токеном", async () => {
    const DAY = 86_400_000, { s, call, talk } = await resource();
    const value = (account: string) => void (s.fleet.values[G] = { ...s.fleet.values[G]!, value: token(account), until: s.clock.now() + 9 * DAY });
    value("one");
    expect([await call(0, {}), await call(1, {})]).toEqual(["one", "one"]);
    expect(asked(s, "keys.value")).toHaveLength(1);
    s.clock.advance(9 * DAY);
    value("two");
    const three = [talk(), talk(), talk()];
    const seen = [await reply(s, 2), await reply(s, 3), await reply(s, 4)];
    await Promise.all(three);
    expect(asked(s, "keys.value")).toHaveLength(2);
    expect(seen.map((q) => q.req.headers["chatgpt-account-id"])).toEqual(["two", "two", "two"]);
  });

  // чьё: код — служба не дала значения (вход умер у провайдера): аккаунт в этом вызове пропущен, вызов идёт следующим
  it("вход аккаунта умер: служба отказала в значении — вызов уходит следующим аккаунтом, причина — строкой журнала", async () => {
    const G2 = "chatgpt/fox@fleet.test", { s, talk } = await codex([gpt(G, { pressure: 2 }), gpt(G2)]);
    delete s.fleet.values[G];
    const res = talk();
    expect((await reply(s, 0)).req.headers["chatgpt-account-id"]).toBe(`acc-${G2}`);
    expect((await res).status).toBe(200);
    expect(s.journal.filter((l) => l.msg === "keys")).toMatchObject([{ account: G, why: expect.stringContaining(`значение ${G} не прочитано`) }]);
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
