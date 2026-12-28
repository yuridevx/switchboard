// Свойства, которые закрепляли тесты Host, пока прокси и аккаунты были его модулями, и которые уехали в посредника вместе с кодом:
// чтение правил замены, вызов ключом провайдера, служебные запросы Antigravity, выключенный канал, окно Fable, пробы аккаунтов и квота
// Antigravity. Источник свойства — над каждым эталоном («чьё: код» — нынешнее поведение, закреплённое прежним тестом Host).
import { describe, expect, it } from "vitest";
import { AGY, AGY_ENTRY, ANTIGRAVITY, proxyChanged, proxySecret, proxySessions, READ_MS, type LadderAccount, type ProxyRule } from "@sb/protocol";
import { RETRY_MS, ROUND_MS } from "../src/probe.ts";
import { FakeHost, T0, until, type Stand } from "../stand/index.ts";
import { A, ALL, ask, asked, B, by, changed, fleetOf, frames, model, pair, reply, rung, S1, S2, sent, session, up } from "./kit.ts";

const HOUR = 3_600_000;
const CS = "site@laptop";
const HAIKU = "claude-haiku-4-5", OPUS = "claude-opus-4-8";
const LIMIT = '{"type":"error","error":{"type":"rate_limit_error","message":"limit reached"}}';
const LOST = '{"error":{"code":404,"message":"Requested entity was not found.","status":"NOT_FOUND"}}';
type Json = Record<string, any>;
const literal = (name: string, pattern: string, replacement: string): ProxyRule => ({ name, scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern, replacement });
const said = (text: string) => ({ body: JSON.stringify({ model: pair.model, max_tokens: 8, messages: [{ role: "user", content: text }] }) });
const lines = (s: Stand, msg: string) => s.journal.filter((l) => l.msg === msg) as Json[];
/** Что вызов с текстом text унёс провайдеру: текст первого сообщения. */
async function carried(s: Stand, secret: string, text: string): Promise<string> {
  const n = s.provider.seen.length, res = ask(s, secret, said(text));
  const q = await reply(s, n);
  await res;
  return (JSON.parse(q.body) as { messages: Array<{ content: string }> }).messages[0]!.content;
}
/** Первый обход проб: чтения при открытии канала кончились — их пределы часы уже не держат, — и часы уходят на срок обхода. */
async function round(s: Stand): Promise<void> {
  await until(() => lines(s, "ladder.read").length && lines(s, "rules.read").length, "лестница и правила прочитаны при открытии канала");
  s.clock.advance(ROUND_MS);
}
/** Стенд с правилами флота, заведёнными до открытия канала. */
async function ruled(rules: ProxyRule[]) {
  const s = await up();
  fleetOf(s, [rung(A)]);
  s.fleet.rules = rules;
  const host = await FakeHost.open(s.data);
  await host.call(proxySessions, { sessions: [session(S1, CS)] });
  const { secret } = await host.call(proxySecret, { who: S1 });
  await until(() => lines(s, "rules.read").length === 1, "правила прочитаны");
  return { s, host, secret };
}

describe("правила замены: чтение", () => {
  // чьё: слово пользователя 20 нояб. («понять по логам»); решение дизайна «Правила замены»: негодное правило не применяется, остальные работают
  it("негодная регулярка при верной форме правила: строка журнала bad_rule с именем, правило не применяется, соседнее работает", async () => {
    const bad: ProxyRule = { name: "кривое", scopes: ["user"], kind: "regex", unit: "match", action: "delete", pattern: "(" };
    const { s, secret } = await ruled([bad, literal("секрет", "секрет", "новое")]);
    expect(lines(s, "rule").filter((l) => l.word === "bad_rule")).toMatchObject([{ level: "warn", why: expect.stringMatching(/^кривое: .+ — правило не применяется$/) }]);
    expect(await carried(s, secret, "тут ( секрет")).toBe("тут ( новое");
  });

  // чьё: код — служба правил молчит после удачного чтения: посредник работает по прежним правилам и снова спрашивает её ближайшим вызовом
  it("чтение правил не удалось после удачного: правила прежние, в журнале rules_unavailable «правила прежние», вызов идёт; служба ответила — следующий вызов идёт по новым", async () => {
    const { s, host, secret } = await ruled([literal("секрет", "секрет", "старое")]);
    s.fleet.rules = [literal("секрет", "секрет", "новое")];
    s.fleet.refuse["rewrite.get"] = "module_failed";
    await host.call(proxyChanged, { what: "rewrite" });
    await until(() => lines(s, "rule").some((l) => l.word === "rules_unavailable"), "отказ чтения правил в журнале");
    expect(lines(s, "rule").filter((l) => l.word === "rules_unavailable")).toMatchObject([{ level: "warn", why: expect.stringContaining("правила прежние") }]);
    // чьё: журнал рабочего флота, 8–23 дек. — 32 таких отказа: слово о правке второй раз не приходит, и машина работала по прежним до новой правки;
    // приёмка code-triage 24 дек. — молчащая служба правил работу моделей не тормозит. Служба не отвечает вовсе: вызовы уходят, чтение одно
    delete s.fleet.refuse["rewrite.get"];
    s.fleet.hold.add("rewrite.get");
    const n = asked(s, "rewrite.get").length;
    expect([await carried(s, secret, "тут секрет"), await carried(s, secret, "ещё секрет")]).toEqual(["тут старое", "ещё старое"]);
    expect([asked(s, "rewrite.get").length, lines(s, "rules.read").length]).toEqual([n + 1, 1]);
    // ответила — следующий вызов идёт по новым и службу больше не спрашивает
    asked(s, "rewrite.get").at(-1)!.reply();
    await until(() => lines(s, "rules.read").length === 2, "правила прочитаны со второго раза");
    expect(await carried(s, secret, "тут секрет")).toBe("тут новое");
    expect(asked(s, "rewrite.get")).toHaveLength(n + 1);
  });

  // чьё: код — слово службы могло пройти мимо, пока канала не было: открытие канала значит «изменилось всё»; слово о ключах правил не трогает
  it("канал с Host открыт заново — правила перечитаны без слова «изменилось»; слово «ключи изменились» правил не перечитывает", async () => {
    const { s, host, secret } = await ruled([literal("секрет", "секрет", "старое")]);
    s.fleet.rules = [literal("секрет", "секрет", "новое")];
    await changed(s, host, "keys");
    // ответ на запрос приходит после всего, что посредник начал по слову раньше
    await host.call(proxySecret, { who: S1 });
    expect(asked(s, "rewrite.get")).toHaveLength(1);
    expect(await carried(s, secret, "тут секрет")).toBe("тут старое");
    host.drop();
    const again = await FakeHost.open(s.data);
    await again.call(proxySessions, { sessions: [session(S1, CS)] });
    await until(() => lines(s, "rules.read").length === 2, "правила перечитаны при открытии канала");
    expect(await carried(s, secret, "тут секрет")).toBe("тут новое");
  });
});

describe("вызов ключом провайдера: отказ и обрыв", () => {
  const orca = { key: "orca", model: "qwen-3.5-coder", protocol: "anthropic" as const };
  async function keyed() {
    const made = await model([rung(A), rung(B)], [session(S1, CS, { pair: orca })]);
    made.s.fleet.values.orca = { value: "sk-orca", protocol: "anthropic", base: made.s.provider.base };
    return made;
  }

  // чьё: код — у ключа провайдера соседа нет: отказ лимита идёт сессии как есть, на аккаунты флота вызов не уходит
  it("ответ 429 провайдера на ключе доходит сессии как есть — статус и тело; на аккаунт флота вызов не уходит", async () => {
    const { s, host, secret } = await keyed();
    const res = ask(s, secret);
    const q = await reply(s, 0, 429, { "retry-after": "2" }, LIMIT);
    const r = await res;
    expect([r.status, r.headers.get("retry-after"), await r.text()]).toEqual([429, "2", LIMIT]);
    expect(q.req.headers.authorization).toBe("Bearer sk-orca");
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, key: "orca", status: 429, why: "limit reached" }]);
    expect(s.provider.seen).toHaveLength(1);
    expect(asked(s, "keys.limits")).toHaveLength(0);
    expect(frames(host, "proxy.seat")).toHaveLength(0);
  });

  // чьё: устав — «прямой запрос не прошёл — отказ словом»
  it("соединение с провайдером оборвалось до ответа — сессии 502 со словом upstream, в журнале строка двери, итог вызова называет ключ", async () => {
    const { s, host, secret } = await keyed();
    const res = ask(s, secret);
    (await sent(s, 0)).req.socket.destroy();
    const r = await res;
    expect([r.status, ((await r.json()) as Json).error]).toMatchObject([502, { type: "api_error", message: expect.stringContaining("upstream") }]);
    expect(lines(s, "door").filter((l) => l.word === "upstream")).toMatchObject([{ level: "warn", callsign: CS, path: "/v1/messages" }]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, key: "orca", status: 502 }]);
  });
});

describe("Antigravity: служебный запрос", () => {
  // чьё: дизайн «Gemini во флоте» — разговор несут только вызовы модели; служебные запросы agy идут как есть
  it("служебный запрос agy с телом не JSON идёт провайдеру как есть, с настоящим токеном аккаунта; правила его не читают", async () => {
    const agy = session(S1, "gem@laptop", { harness: AGY, pair: { key: "gemini", model: "gemini-3-pro", protocol: "gemini" } });
    const s = await up();
    fleetOf(s, [rung(A, {}, { kind: "gemini" })]);
    s.fleet.rules = [literal("секрет", "секрет", "новое")];
    const host = await FakeHost.open(s.data);
    await host.call(proxySessions, { sessions: [agy] });
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    const raw = "не JSON: тут секрет";
    const res = ask(s, entry, { body: raw }, `/agy/${S1}/v1internal:loadCodeAssist`);
    const q = await reply(s, 0, 200, {}, '{"cloudaicompanionProject":"p"}');
    expect([q.req.url, q.body, by(q)]).toEqual(["/v1internal:loadCodeAssist", raw, A]);
    expect(q.req.headers.authorization).not.toContain(entry);
    expect([(await res).status]).toEqual([200]);
    // чьё: разбор журнала 23 дек. (pmx6r0757-w1096) — справочные запросы программ давали 71 тысячу строк в сутки, все об удаче
    const no = ask(s, entry, { body: raw }, `/agy/${S1}/v1internal:loadCodeAssist`);
    await reply(s, 1, 400, {}, '{"error":{"message":"нет"}}');
    await no;
    await until(() => lines(s, "call").length === 1, "строка журнала об отказе");
    expect(lines(s, "call")[0]).toMatchObject({ callsign: "gem@laptop", account: A, status: 400, path: "/v1internal:loadCodeAssist" });
    expect(lines(s, "call")[0]).not.toHaveProperty("rules");
    expect(lines(s, "call")[0]).not.toHaveProperty("model");
  });
});

/** Аккаунт Claude с разными фактами каналов Fable и обычного. */
const split = (name: string, fable: Partial<LadderAccount["channels"]["fable"]>, other: Partial<LadderAccount["channels"]["other"]>, pressure = 1): LadderAccount =>
  ({ ...rung(name), channels: { fable: { mode: "auto", pressure, ...fable }, other: { mode: "auto", pressure, ...other } } });
const onHaiku = session(S2, "shop@laptop", { pair: { ...pair, model: HAIKU } });

describe("каналы аккаунта", () => {
  // чьё: слово пользователя 30 нояб. — выключенный канал сессии не обслуживает: её идущий вызов оборван, программа модели повторит его сама
  it("канал выключили на аккаунте — идущий вызов сессии этого канала оборван, вызов сессии другого канала идёт до ответа", async () => {
    const { s, host, secrets } = await model([rung(A), rung(B, { pressure: 0.1 })], [session(S1, CS), onHaiku]);
    const fable = ask(s, secrets[0]!).then((r) => r.status, () => "оборван"), q1 = await sent(s, 0);
    const other = ask(s, secrets[1]!, { body: JSON.stringify({ model: HAIKU, max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) }), q2 = await sent(s, 1);
    expect([by(q1), by(q2)]).toEqual([A, A]);
    fleetOf(s, [split(A, { mode: "off" }, {}), rung(B, { pressure: 0.1 })]);
    await changed(s, host, "keys");
    expect(await fable).toBe("оборван");
    await until(() => q1.closed, "вызов канала Fable у провайдера снят");
    expect(q2.closed).toBe(false);
    q2.res.writeHead(200, { "content-type": "application/json" }).end('{"ok":1}');
    expect(await (await other).text()).toBe('{"ok":1}');
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
    expect(frames(host, "proxy.seat").filter((f) => f.broken)).toEqual([{ serial: S1, broken: true, why: "канал выключен" }]);
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: A, status: 499 }, { serial: S2, account: A, status: 200 }]);
    // повтор оборванного вызова выбирает аккаунт заново
    const again = ask(s, secrets[0]!);
    expect(by(await reply(s, 2))).toBe(B);
    expect((await again).status).toBe(200);
  });

  // чьё: дизайн «Каналы аккаунта» — у Fable свой потолок: его окно закрывает аккаунт только каналу Fable
  it("отказ 429 по окну Fable уводит с аккаунта только сессию Fable: сессия обычной модели остаётся на нём", async () => {
    const { s, host, secrets } = await model([rung(A, { pressure: 0.1 }), rung(B)], [session(S1, CS), onHaiku]);
    const resets = T0 + 20 * HOUR;
    const haiku = async () => {
      const n = s.provider.seen.length, res = ask(s, secrets[1]!, { body: JSON.stringify({ model: HAIKU, max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) });
      const q = await reply(s, n);
      await res;
      return by(q);
    };
    expect(await haiku()).toBe(B);
    // служба на сообщение об отказе закрывает B только каналу Fable
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [rung(A, { pressure: 0.1 }), split(B, { until: resets }, {})], routes: ALL });
    const res = ask(s, secrets[0]!);
    const closed = { "anthropic-ratelimit-unified-representative-claim": "seven_day_overage_included", "anthropic-ratelimit-unified-7d_oi-reset": String(resets / 1000) };
    expect(by(await reply(s, 1, 429, closed, LIMIT))).toBe(B);
    expect(by(await reply(s, 2))).toBe(A);
    expect((await res).status).toBe(200);
    expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: B, limits: [{ name: "seven_day_overage_included", used: 1, resets, at: T0 }] }]);
    expect(lines(s, "account.closed")).toMatchObject([{ account: B, kind: "fable" }]);
    expect(await haiku()).toBe(B);
    await until(() => frames(host, "proxy.called").length === 3, "итоги трёх вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S2, account: B, why: "новая сессия" }, { serial: S1, account: B, why: "новая сессия" }, { serial: S1, account: A, why: "лимит" }]);
  });

  // чьё: факт 13 нояб. — помощники сессии зовут свои модели Claude: их вызовы идут тем же секретом и не должны уводить сессию с аккаунта
  it("вызовы помощников сессии с другими моделями Claude идут на аккаунте сессии: место одно, имена моделей — как названы", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const named = async (m: string) => {
      const n = s.provider.seen.length, res = ask(s, secret, { body: JSON.stringify({ model: m, max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) });
      const q = await reply(s, n);
      await res;
      return [by(q), (JSON.parse(q.body) as Json).model];
    };
    expect([await named(pair.model), await named(HAIKU), await named(OPUS), await named(pair.model)]).toEqual([[B, pair.model], [B, HAIKU], [B, OPUS], [B, pair.model]]);
    await until(() => frames(host, "proxy.called").length === 4, "итоги четырёх вызовов");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }]);
  });
});

describe("пробы аккаунтов", () => {
  // чьё: слово пользователя 1 дек. — аккаунты тратят и вне флота: о ком флот давно не слышал, того спрашивают; кого слышали недавно — нет
  it("обход по сроку: проба — аккаунту, о котором флот не слышал дольше срока обхода; недавно слышанный и аккаунт с выключенными каналами не пробуются", async () => {
    const C = "c@fleet.test";
    const accounts = [rung(A, {}, { seenAt: T0 - 1 }), rung(B, {}, { seenAt: T0 }), rung(C, { mode: "off" }, { seenAt: 0 })];
    const { s, host } = await model(accounts);
    const read = asked(s, "keys.ladder").length;
    // первый обход — со сдвигом своей машины, не позже срока обхода
    await round(s);
    await until(() => frames(host, "proxy.probe").length, "просьба о пробе");
    await host.call(proxySecret, { who: S1 });
    expect(frames(host, "proxy.probe")).toMatchObject([{ account: A }]);
    // перед обходом лестница читается заново: что другая машина уже спросила, второй раз не спрашивается
    expect(asked(s, "keys.ladder").length).toBe(read + 1);
  });
});

describe("квота Antigravity", () => {
  const G = "g@fleet.test";
  const QUOTA = "/v1internal:retrieveUserQuotaSummary";
  const resets = T0 + 100 * HOUR;
  const quotaOf = (used: number) => JSON.stringify({ groups: [{ buckets: [{ bucketId: "gemini-weekly", resetTime: new Date(resets).toISOString(), remainingFraction: 1 - used }] }] });
  const agy = session(S1, "gem@laptop", { harness: AGY, pair: { key: "gemini", model: "gemini-3-pro", protocol: "gemini" } });
  const stale = () => model([rung(G, {}, { kind: "gemini", seenAt: T0 - 1 })], [agy]);

  // чьё: дизайн «Gemini во флоте» — «окна Antigravity в обходе аккаунтов»: квоту Google отдаёт только клиенту, назвавшему себя agy (факт 2 дек.)
  it("обход спрашивает квоту аккаунта сам, его токеном и назвавшись agy: окна уходят службе под именами Google; кадра пробы Host нет", async () => {
    const { s, host } = await stale();
    await round(s);
    const q = await reply(s, 0, 200, {}, quotaOf(0.25));
    expect([q.req.method, q.req.url, by(q), q.req.headers["user-agent"], JSON.parse(q.body)]).toEqual(["POST", QUOTA, G, ANTIGRAVITY.agent, { project: ANTIGRAVITY.project }]);
    await until(() => asked(s, "keys.limits").length === 1, "окна квоты сообщены");
    expect(asked(s, "keys.limits")[0]!.input).toEqual({ name: G, limits: [{ name: "gemini-weekly", used: 0.25, resets, at: T0 + ROUND_MS }], ok: true });
    await host.call(proxySecret, { who: S1 });
    expect(frames(host, "proxy.probe")).toHaveLength(0);
  });

  // чьё: разбор журнала 23 дек. — выбранное окно писалось строкой на каждый обход
  it("окно выбрано: строка журнала — на перемену, а не на каждый обход; открылось и закрылось снова — ещё одна", async () => {
    const { s } = await stale();
    await round(s);
    for (const [i, used] of [1, 1, 0.1, 1].entries()) {
      if (i) s.clock.advance(ROUND_MS);
      await reply(s, i, 200, {}, quotaOf(used));
      await until(() => asked(s, "keys.limits").length === i + 1, "окна квоты сообщены");
      expect(lines(s, "account.closed").map((l) => l.level)).toEqual(["info", "info"].slice(0, i < 3 ? 1 : 2));
    }
  });

  // чьё: код — отказ входа (401) на запрос квоты: аккаунт выбыл, происшествие — строкой журнала, как у отказа вызову
  it("запрос квоты, вход не принят (401): службе — «вход умер», в журнале строка account.token", async () => {
    const { s } = await stale();
    await round(s);
    await reply(s, 0, 401, {}, "{}");
    await until(() => asked(s, "keys.limits").length === 1, "«вход умер» сообщён");
    expect(asked(s, "keys.limits")[0]!.input).toMatchObject({ name: G, dead: { tail: expect.any(String) } });
    expect(lines(s, "account.token")).toMatchObject([{ level: "error", account: G, word: "bad_token" }]);
  });

  // чьё: факт прода 28 дек. 2026 — Google закрыл аккаунт до подтверждения: 403 вызову модели и запросу квоты, а флот держал на нём сессии (w1553)
  it("Google закрыл аккаунт (403 «Verify your account»): судья — запрос квоты: ответила — повтор на том же, отказала — аккаунт выбыл, вызов у соседа; обход раз в час спрашивает её снова, ответ возвращает", async () => {
    const no = (message: string) => JSON.stringify({ error: { code: 403, message, status: "PERMISSION_DENIED" } });
    const VERIFY = "Verify your account to continue.", LICENSE = "You do not have a valid license of this product. Please contact your administrator.", G2 = "gemini/b@fleet.test";
    const two = (g: object) => ({ at: 0, accounts: [rung(G, { pressure: 2 }, { kind: "gemini", ...g }), rung(G2, {}, { kind: "gemini" })], routes: ALL });
    const { s, host } = await model(two({}).accounts, [agy]);
    const out = (at: number) => () => ({ ...two({ ok: false, why: VERIFY, refusedAt: at }), at: s.clock.now() });
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret, at = `/agy/${S1}/v1internal:`;
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    // прочие 403 — отказ вызову: программе как есть, аккаунт в выборе
    const other = ask(s, entry, { body }, `${at}streamGenerateContent?alt=sse`);
    expect(by(await reply(s, 0, 403, {}, no("The caller does not have permission")))).toBe(G);
    expect((await other).status).toBe(403);
    expect(asked(s, "keys.limits")).toEqual([]);
    // разовый отказ: квота отвечает — аккаунт в выборе, вызов повторён на нём же
    const call = () => ask(s, entry, { body }, `${at}streamGenerateContent?alt=sse`), once = call();
    expect(by(await reply(s, 1, 403, {}, no(VERIFY)))).toBe(G);
    expect((await reply(s, 2, 200, {}, quotaOf(0.5))).req.url).toBe(QUOTA);
    await until(() => s.clock.pending().includes(1000), "пауза поставлена");
    s.clock.advance(1000);
    expect(by(await reply(s, 3))).toBe(G);
    expect((await once).status).toBe(200);
    // квота отказала тоже — аккаунт закрыт: вызов уходит на соседа, за ним — и служебные запросы
    s.fleet.limits = out(T0);
    const res = call();
    expect([by(await reply(s, 4, 403, {}, no(VERIFY))), by(await reply(s, 5, 403, {}, no(LICENSE))), by(await reply(s, 6))]).toEqual([G, G, G2]);
    expect((await res).status).toBe(200);
    expect(asked(s, "keys.limits").map((a) => a.input)).toMatchObject([{ name: G, ok: true }, { name: G, limits: [], dead: { tail: expect.any(String), project: "site", why: LICENSE } }]);
    const list = ask(s, entry, { body: "{}" }, `${at}fetchAvailableModels`);
    expect(by(await reply(s, 7))).toBe(G2);
    await list;
    // обход через час спрашивает квоту: снова отказ — строка журнала тише первой
    s.fleet.ladder = out(T0 - 2 * RETRY_MS)();
    s.clock.advance(ROUND_MS);
    expect((await reply(s, 8, 403, {}, no(VERIFY))).req.url).toBe(QUOTA);
    await until(() => asked(s, "keys.limits").length === 3, "отказ квоты сообщён");
    expect(lines(s, "account.token").map((l) => l.level)).toEqual(["error", "warn"]);
    // Google снова отвечает: службе ok — выбытие снимает она
    s.clock.advance(ROUND_MS);
    await reply(s, 9, 200, {}, quotaOf(0.5));
    await until(() => asked(s, "keys.limits").length === 4, "окна квоты сообщены");
    expect(asked(s, "keys.limits")[3]!.input).toMatchObject({ name: G, ok: true });
  });

  // чьё: совет и приёмка 28 дек. 2026 (w1557) — ответы на запросы, посланные до закрытия, приходят и после него
  it("закрытый аккаунт и запоздавшие ответы: служебный 200 службе окон не называет и возвратом в журнале не зовётся; отказ, заставший прежний запрос квоты, спрашивает её ещё раз", async () => {
    const VERIFY = JSON.stringify({ error: { code: 403, message: "Verify your account to continue.", status: "PERMISSION_DENIED" } }), G2 = "gemini/b@fleet.test";
    const two = (g: object) => ({ at: 0, accounts: [rung(G, { pressure: 2 }, { kind: "gemini", seenAt: T0 - 1, ...g }), rung(G2, {}, { kind: "gemini", seenAt: T0 + ROUND_MS })], routes: ALL });
    const { s, host } = await model(two({}).accounts, [agy]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret, at = `/agy/${S1}/v1internal:`;
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const late = ask(s, entry, { body: "{}" }, `${at}loadCodeAssist`);
    await until(() => s.provider.seen.length === 1, "служебный запрос в пути");
    // обход спросил квоту, и до её ответа аккаунт закрыли
    await round(s);
    await until(() => s.provider.seen.length === 2, "квота спрошена");
    const res = ask(s, entry, { body }, `${at}streamGenerateContent?alt=sse`);
    await reply(s, 2, 403, {}, VERIFY);
    await until(() => lines(s, "call").length === 1, "отказ услышан");
    expect((await reply(s, 1, 200, {}, quotaOf(0.5))).req.url).toBe(QUOTA);
    await until(() => s.clock.pending().includes(1000), "пауза поставлена");
    s.fleet.limits = () => ({ ...two({ ok: false, why: "Verify your account to continue.", refusedAt: s.clock.now() }), at: s.clock.now() });
    s.clock.advance(1000);
    expect([by(await reply(s, 3, 403, {}, VERIFY)), (await reply(s, 4, 403, {}, VERIFY)).req.url, by(await reply(s, 5))]).toEqual([G, QUOTA, G2]);
    expect((await res).status).toBe(200);
    await reply(s, 0, 200, {}, "{}");
    expect((await late).status).toBe(200);
    expect(asked(s, "keys.limits").map((a) => a.input)).toMatchObject([{ ok: true, limits: [{ at: T0 + ROUND_MS }] }, { dead: {} }, { name: G, limits: [], ok: true }]);
    expect(lines(s, "account.back")).toEqual([]);
  });

  // чьё: дизайн «Gemini во флоте» — Antigravity окно в отказе не называет: после 429 окна аккаунта спрашиваются запросом квоты
  it("отказ 429 вызову модели: окна аккаунта спрашиваются запросом квоты, выбранное окно уходит службе и в журнал", async () => {
    const { s, host } = await model([rung(G, {}, { kind: "gemini" })], [agy]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const res = ask(s, entry, { body }, `/agy/${S1}/v1internal:streamGenerateContent?alt=sse`);
    await reply(s, 0, 429, {}, '{"error":{"code":429,"message":"quota","status":"RESOURCE_EXHAUSTED"}}');
    const q = await reply(s, 1, 200, {}, quotaOf(1));
    expect([q.req.url, by(q)]).toEqual([QUOTA, G]);
    await until(() => asked(s, "keys.limits").length === 1, "окна квоты сообщены");
    expect(asked(s, "keys.limits")[0]!.input).toEqual({ name: G, limits: [{ name: "gemini-weekly", used: 1, resets, at: T0 }], ok: true });
    expect(lines(s, "account.closed")).toMatchObject([{ level: "info", account: G, kind: "gemini-weekly" }]);
    // другого аккаунта нет: вызову отказ в форме Google, без повторов agy
    expect((await res).status).toBe(403);
  });

  // чьё: факт прода 15–23 дек. — 14 отказов Google 404, следующий вызов тем же аккаунтом проходил, а ход уже оборван; решение vizmem-lead — один повтор
  it.each([
    ["один", 200, '{"response":{}}'],
    ["два подряд", 404, LOST],
  ])("Google ответил 404, %s: через секунду тот же вызов уходит тем же аккаунтом, его ответ и получает agy — третьего вызова нет", async (_name, status, text) => {
    const { s, host } = await model([rung(G, {}, { kind: "gemini" })], [agy]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const res = ask(s, entry, { body }, `/agy/${S1}/v1internal:streamGenerateContent?alt=sse`);
    const first = await reply(s, 0, 404, {}, LOST);
    await until(() => s.clock.pending().includes(1000), "пауза поставлена");
    expect(s.provider.seen).toHaveLength(1);
    s.clock.advance(1000);
    const again = await reply(s, 1, status, {}, text);
    expect([again.body, by(again)]).toEqual([first.body, G]);
    const r = await res;
    expect([r.status, await r.text()]).toEqual([status, text]);
    expect(s.provider.seen).toHaveLength(2);
    // оба вызова — строками журнала; Host узнаёт только итог
    expect(lines(s, "call").map((l) => l.status)).toEqual([404, status]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ status }]);
  });

  it("404 другого провайдера не повторяется: отказ сразу у программы модели", async () => {
    const { s, secret } = await model([rung(A)], [session(S1, CS)]);
    const res = ask(s, secret);
    await reply(s, 0, 404, {}, LOST);
    expect((await res).status).toBe(404);
    expect(s.provider.seen).toHaveLength(1);
  });

  // чьё: устав — «годных нет — сессия ждёт сброса»; факт 12 дек. — служебные запросы запуска agy получали отказ, процесс выходил до готовности
  it("годных аккаунтов нет: служебный запрос agy идёт закрытым до сброса аккаунтом и места сессии не трогает; вызов модели — отказ и ожидание", async () => {
    const { s, host } = await model([rung(G, { pressure: 2, until: resets }, { kind: "gemini" })], [agy]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    const res = ask(s, entry, { body: "{}" }, `/agy/${S1}/v1internal:loadCodeAssist`);
    const q = await reply(s, 0, 200, {}, '{"cloudaicompanionProject":"p"}');
    expect([q.req.url, by(q), (await res).status]).toEqual(["/v1internal:loadCodeAssist", G, 200]);
    expect(frames(host, "proxy.seat")).toEqual([]);
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    expect((await ask(s, entry, { body }, `/agy/${S1}/v1internal:streamGenerateContent?alt=sse`)).status).toBe(403);
    await until(() => frames(host, "proxy.seat").length === 1, "кадр места");
    expect(frames(host, "proxy.seat")).toMatchObject([{ serial: S1, wait: resets }]);
  });

  // чьё: факт прода 17–20 дек. 2026 — каталог моделей Codex 4 464 раза за трое суток ушёл провайдеру токеном, который тот уже отверг
  it("вход аккаунта отвергнут: служебный запрос его токеном к провайдеру не идёт — отказ словами", async () => {
    const { s, host } = await model([rung(G, { until: 0 }, { kind: "gemini", ok: false })], [agy]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    expect((await ask(s, entry, { body: "{}" }, `/agy/${S1}/v1internal:loadCodeAssist`)).status).toBe(403);
    expect(s.provider.seen).toEqual([]);
  });

  // чьё: замечание совета о выкладке на прод 12 дек. — служебный запрос, исчерпав аккаунты, уходил в общий выбор и записывал сессии ожидание
  it.each([
    ["agy", () => model([rung(G, {}, { kind: "gemini" })], [agy]), AGY_ENTRY, `/agy/${S1}/v1internal:loadCodeAssist`, G, 403],
    ["Claude", () => model([rung(A)], [session(S1, CS)]), S1, "/api/event_logging/batch", A, 429],
  ] as const)("все служебные попытки %s отказали: запрос получает отказ словами, сессии не записано ни места, ни ожидания", async (_name, make, who, path, account, status) => {
    const { s, host } = await make();
    const entry = (await host.call(proxySecret, { who })).secret;
    const res = ask(s, entry, { body: "{}" }, path).then(async (r) => ({ status: r.status, text: await r.text() }));
    // провайдер не принял вход единственного аккаунта: этот запрос его больше не пробует
    expect(by(await reply(s, 0, 401, {}, '{"error":{"message":"invalid token"}}'))).toBe(account);
    const r = await res;
    expect([r.status, r.text]).toEqual([status, expect.stringContaining("no_account")]);
    expect(s.provider.seen).toHaveLength(1);
    expect(frames(host, "proxy.seat")).toEqual([]);
    expect(lines(s, "route")).toEqual([]);
  });

  // чьё: устав — «Claude отказал вызову по лимиту — тот же вызов уходит на следующий аккаунт»; у Antigravity окно называет запрос квоты,
  // и следующий аккаунт выбирается после ответа службы о нём: сессия переведена, а не ушла одним вызовом к соседу
  it("отказ 429 посреди хода, есть второй аккаунт: вызов ждёт квоту и ответ службы, уходит на соседа, сессия переведена", async () => {
    const G2 = "g2@fleet.test";
    const full = rung(G, { pressure: 2 }, { kind: "gemini" }), next = rung(G2, {}, { kind: "gemini" });
    const { s, host } = await model([next, full], [agy]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    // служба отвечает на окна квоты свежей лестницей: аккаунт закрыт до сброса
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [next, rung(G, { pressure: 2, until: resets }, { kind: "gemini" })], routes: ALL });
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const res = ask(s, entry, { body }, `/agy/${S1}/v1internal:streamGenerateContent?alt=sse`);
    expect(by(await reply(s, 0, 429, {}, '{"error":{"code":429,"message":"quota","status":"RESOURCE_EXHAUSTED"}}'))).toBe(G);
    const q = await reply(s, 1, 200, {}, quotaOf(1));
    expect([q.req.url, by(q)]).toEqual([QUOTA, G]);
    expect(by(await reply(s, 2))).toBe(G2);
    expect((await res).status).toBe(200);
    await until(() => frames(host, "proxy.seat").length === 2, "оба места дошли до Host");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: G, why: "новая сессия" }, { serial: S1, account: G2, why: "лимит" }]);
  });

  // чьё: то же правило устава; находка чтением 23 дек.: второй отказ того же аккаунта ответа о квоте не ждал и место сессии не менял
  it("два отказа 429 одного аккаунта разом: запрос квоты один, его ждут оба вызова, обе сессии переведены на соседа", async () => {
    const G2 = "g2@fleet.test";
    const full = rung(G, { pressure: 2 }, { kind: "gemini" }), next = rung(G2, {}, { kind: "gemini" });
    const { s, host } = await model([next, full], [agy, { ...agy, serial: S2, callsign: "gem2@laptop", seat: { account: G, at: T0 } }]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [next, rung(G, { pressure: 2, until: resets }, { kind: "gemini" })], routes: ALL });
    const body = JSON.stringify({ model: "gemini-3-pro", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const calls = [S1, S2].map((serial) => ask(s, entry, { body }, `/agy/${serial}/v1internal:streamGenerateContent?alt=sse`));
    const [one, two] = [await sent(s, 0), await sent(s, 1)];
    expect([by(one), by(two)]).toEqual([G, G]);
    for (const q of [one, two]) q.res.writeHead(429, { "content-type": "application/json" }).end('{"error":{"code":429,"message":"quota","status":"RESOURCE_EXHAUSTED"}}');
    // третьим к провайдеру приходит запрос квоты; оба отказа записаны раньше, чем он отвечен
    const q = await sent(s, 2);
    expect(q.req.url).toBe(QUOTA);
    await until(() => lines(s, "call").length === 2, "оба отказа в журнале");
    q.res.writeHead(200, { "content-type": "application/json" }).end(quotaOf(1));
    expect([by(await reply(s, 3)), by(await reply(s, 4))]).toEqual([G2, G2]);
    expect((await Promise.all(calls)).map((r) => r.status)).toEqual([200, 200]);
    expect(s.provider.seen.filter((x) => x.req.url === QUOTA)).toHaveLength(1);
    const last = (serial: string) => frames(host, "proxy.seat").filter((f) => f.serial === serial).at(-1);
    await until(() => last(S1)?.account === G2 && last(S2)?.account === G2, "обе сессии переведены");
  });

  // чьё: устав — «у всех операций должен быть лимит»: предел запроса квоты — на весь вызов вместе с телом, к пределу запрос снят
  it.each([
    ["заголовки не пришли", false],
    ["заголовки пришли, тело не дочитано", true],
  ])("запрос квоты, %s к пределу: отказ словом в журнале и соединение с провайдером оборвано, службе ничего", async (_name, headers) => {
    const { s } = await stale();
    await round(s);
    const q = await sent(s, 0);
    expect(q.req.url).toBe(QUOTA);
    if (headers) (q.res.writeHead(200, { "content-type": "application/json" }), q.res.write('{"groups":['));
    await until(() => s.clock.pending().includes(READ_MS), "предел запроса квоты поставлен");
    expect(q.closed).toBe(false);
    s.clock.advance(READ_MS);
    await until(() => lines(s, "probe").length, "отказ пробы в журнале");
    expect(lines(s, "probe")).toMatchObject([{ level: "warn", account: G, why: expect.stringMatching(/Gemini не ответил о квоте за \d+ с/) }]);
    await until(() => q.closed, "соединение запроса квоты оборвано");
    expect(asked(s, "keys.limits")).toHaveLength(0);
  });
});
