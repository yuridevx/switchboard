// Провоз вызова модели. Источник свойств — устав (ожидаемые ветки: лимит или негодный вход — тот же вызов на следующий аккаунт, короткая
// пауза — один повтор на том же), дизайн «Посредник и ключи» (блок «канал») и условия совета 3 дек.: итог несёт аккаунт, которым вызов
// действительно ушёл (Astra); служба молчит после 429 — вызов уходит на следующий аккаунт, строка журнала (Fable); keys.limits с project
// при «вход умер» и ok при успехе (Neon).
import { describe, expect, it } from "vitest";
import { AGY, AGY_ENTRY, proxyChanged, proxySecret, proxySessions, READ_MS, type ProxyRule } from "@sb/protocol";
import { FRESH_MS } from "../src/ladder.ts";
import { ROUND_MS } from "../src/probe.ts";
import { FakeHost, signal, T0, until } from "../stand/index.ts";
import { A, ALL, ask, asked, B, by, changed, fiveClosed, fleetOf, frames, model, pair, reply, rung, S1, S2, sent, session, up } from "./kit.ts";

const HOUR = 3_600_000;
const ORG = "OAuth authentication is currently not allowed for this organization.";
const LIMIT = '{"type":"error","error":{"type":"rate_limit_error","message":"limit reached"}}';
const WEEK = { "anthropic-ratelimit-unified-7d-utilization": "0.4", "anthropic-ratelimit-unified-7d-reset": String((T0 + 24 * HOUR) / 1000) };
const rule = (replacement: string): ProxyRule => ({ name: "секрет", scopes: ["user"], kind: "literal", unit: "match", action: "replace", pattern: "секрет", replacement });

describe("вызов модели", () => {
  it("лимит: 429 с названным окном — окно уходит службе, тот же вызов идёт на следующий аккаунт, сессия переведена", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const resets = T0 + HOUR;
    // служба отвечает на сообщение об отказе свежей лестницей: B закрыт до сброса
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [rung(A), rung(B, { pressure: 2, until: resets })], routes: ALL });
    const res = ask(s, secret);
    expect(by(await reply(s, 0, 429, fiveClosed(resets), LIMIT))).toBe(B);
    expect(by(await reply(s, 1))).toBe(A);
    expect((await res).status).toBe(200);
    expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: B, limits: [{ name: "five_hour", used: 1, resets, at: T0 }] }]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }, { serial: S1, account: A, why: "лимит" }]);
    // итог один, и аккаунт в нём — тот, которым вызов ушёл
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: A, status: 200 }]);
  });

  // чьё: код — имя модели у вызова одно, модель пары: тело с ним считается раз и уходит на каждом проходе
  it("вызов с чужим именем модели перешёл на следующий аккаунт: оба получили одно и то же тело с моделью пары", async () => {
    const { s, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [rung(A), rung(B, { pressure: 2, until: T0 + HOUR })], routes: ALL });
    const res = ask(s, secret, { body: JSON.stringify({ model: "glm-5", max_tokens: 8, messages: [{ role: "user", content: "привет" }] }) });
    const first = await reply(s, 0, 429, fiveClosed(T0 + HOUR), LIMIT), second = await reply(s, 1);
    expect((await res).status).toBe(200);
    expect([by(first), by(second)]).toEqual([B, A]);
    expect(JSON.parse(first.body)).toEqual({ model: pair.model, max_tokens: 8, messages: [{ role: "user", content: "привет" }] });
    expect(second.body).toBe(first.body);
  });

  it("негодный вход: 401 — службе «вход умер» с версией значения, проектом сессии и словами отказа провайдера, вызов идёт на следующий аккаунт", async () => {
    const { s, secret } = await model([rung(A), rung(B, { pressure: 2 }, { tail: "BBBB" })], [session(S1, "site@laptop", { project: "site" })]);
    const res = ask(s, secret);
    expect(by(await reply(s, 0, 401, {}, '{"type":"error","error":{"type":"authentication_error","message":"invalid bearer token"}}'))).toBe(B);
    expect(by(await reply(s, 1))).toBe(A);
    expect((await res).status).toBe(200);
    expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: B, limits: [], dead: { tail: "BBBB", project: "site", why: "invalid bearer token" } }]);
    expect(s.journal.filter((l) => l.msg === "account.token")).toMatchObject([{ level: "error", account: B, word: "bad_token" }]);
  });

  // чьё: факт — прод, 5 дек.: Anthropic отвечает аккаунту 403 «OAuth authentication is currently not allowed for this organization.» на каждый вызов
  it("вход закрыт организации: 403 со словами про OAuth — тот же исход, что у 401: службе «вход умер», вызов идёт на следующий аккаунт; другой 403 отдаётся как есть", async () => {
    const { s, secret } = await model([rung(A), rung(B, { pressure: 2 }, { tail: "BBBB" })], [session(S1, "site@laptop", { project: "site" })]);
    const res = ask(s, secret);
    expect(by(await reply(s, 0, 403, {}, '{"type":"error","error":{"type":"permission_error","message":"OAuth authentication is currently not allowed for this organization."}}'))).toBe(B);
    expect(by(await reply(s, 1))).toBe(A);
    expect((await res).status).toBe(200);
    expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: B, limits: [], dead: { tail: "BBBB", project: "site", why: "OAuth authentication is currently not allowed for this organization." } }]);
    expect(s.journal.filter((l) => l.msg === "account.token")).toMatchObject([{ level: "error", account: B, word: "bad_token", why: expect.stringContaining("(403): OAuth authentication is currently not allowed") }]);
    const other = ask(s, secret);
    await reply(s, 2, 403, {}, '{"type":"error","error":{"type":"permission_error","message":"Your account does not have access to this model."}}');
    expect((await other).status).toBe(403);
    expect(asked(s, "keys.limits").filter((a) => (a.input as { dead?: unknown }).dead)).toHaveLength(1);
  });

  // чьё: код — такого отказа флот за 18 дней не видел; закреплено, чем он кончается: вызов не теряется, аккаунт из выбора не выбывает
  it("отказ 429 без окна и без срока: тот же вызов сразу уходит на следующий аккаунт, место сессии прежнее", async () => {
    const { s, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const res = ask(s, secret);
    const from = by(await reply(s, 0, 429, {}, LIMIT)), to = by(await reply(s, 1));
    expect([from, to].sort()).toEqual([A, B].sort());
    expect((await res).status).toBe(200);
    expect(asked(s, "keys.limits")).toHaveLength(0);
    const again = ask(s, secret);
    expect(by(await reply(s, 2))).toBe(from);
    expect((await again).status).toBe(200);
    // отказали оба: на аккаунт, который этот вызов уже пробовал, — хоть это и место тёплой сессии — он не возвращается
    const third = ask(s, secret);
    expect([by(await reply(s, 3, 429, {}, LIMIT)), by(await reply(s, 4, 429, {}, LIMIT))]).toEqual([from, to]);
    expect((await third).status).toBeGreaterThanOrEqual(400);
    expect(s.provider.seen).toHaveLength(5);
  });

  it("короткая пауза: один повтор на том же аккаунте; вторая пауза подряд — вызов уходит на следующий", async () => {
    const { s, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const res = ask(s, secret);
    await reply(s, 0, 429, { "retry-after": "2" }, LIMIT);
    await until(() => s.clock.pending().includes(2000), "пауза поставлена");
    s.clock.advance(2000);
    expect(by(await reply(s, 1, 429, { "retry-after": "2" }, LIMIT))).toBe(B);
    expect(by(await reply(s, 2))).toBe(A);
    expect((await res).status).toBe(200);
    expect(s.provider.seen).toHaveLength(3);
    expect(asked(s, "keys.limits")).toHaveLength(0);
  });

  // чьё: слово code-chief 24 дек. — «пауза провайдера, при которой сессия не должна сменить аккаунт»
  it("короткая пауза, и за неё лестница закрыла аккаунт: повтор идёт им же, места сессия не меняет", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const res = ask(s, secret);
    await reply(s, 0, 429, { "retry-after": "2" }, LIMIT);
    await until(() => s.clock.pending().includes(2000), "пауза поставлена");
    s.clock.advance(1000);
    fleetOf(s, [rung(A), rung(B, { pressure: 2, until: s.clock.now() + HOUR })]);
    await changed(s, host, "keys");
    s.clock.advance(1000);
    expect(by(await reply(s, 1))).toBe(B);
    expect((await res).status).toBe(200);
    expect(frames(host, "proxy.seat")).toEqual([{ serial: S1, account: B, why: "новая сессия" }]);
  });

  it("служба молчит после 429: вызов уходит на следующий аккаунт по последней лестнице, в журнале строка, сессия не падает", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    s.fleet.hold.add("keys.limits");
    const res = ask(s, secret);
    await reply(s, 0, 429, fiveClosed(T0 + HOUR), LIMIT);
    await until(() => asked(s, "keys.limits").length === 1 && s.clock.pending().includes(READ_MS), "посредник ждёт ответа службы");
    s.clock.advance(READ_MS);
    expect(by(await reply(s, 1))).toBe(A);
    expect((await res).status).toBe(200);
    expect(s.journal.filter((l) => l.msg === "ladder")).toMatchObject([{ level: "warn", account: B, word: "timeout" }]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: A, status: 200 }]);
  });

  // чьё: факт — случай 16 нояб.: 14 отказов провайдера в журнале машины без причины, человек видел только «Stop hook error»
  it("отказ провайдера несёт его текст: сессия получает тот же статус и то же тело, итог вызова — статус и слова провайдера; на другой аккаунт вызов не уходит", async () => {
    const { s, host, secret } = await model([rung(A), rung(B, { pressure: 2 })]);
    const said = "Meta rejected the request: 'required' is required to be supplied and to be an array including every key in properties.";
    const body = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: said } });
    const res = ask(s, secret);
    await reply(s, 0, 400, {}, body);
    const r = await res;
    expect([r.status, await r.text()]).toEqual([400, body]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S1, account: B, status: 400, why: said }]);
    expect(s.journal.filter((l) => l.msg === "call" && l.status === 400)).toMatchObject([{ level: "warn", why: `вызов модели отклонён (400): ${said}` }]);
    expect(s.provider.seen).toHaveLength(1);
  });

  // чьё: слово владельца 23 дек. 2026 (pmx6r0757-w989) — отказ, после которого разговор сжат и ход идёт дальше, человека не пугает
  it("разговор длиннее окна: Claude Code справляется сам — ему отказ как есть, в журнале он тихой строкой, Host слов отказа не получает", async () => {
    const { s, host, secrets } = await model([rung(A)]), said = "prompt is too long: 1000250 tokens > 1000000 maximum", body = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: said } });
    const res = ask(s, secrets[0]!);
    await reply(s, 0, 400, {}, body);
    const r = await res;
    expect([r.status, await r.text()]).toEqual([400, body]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(frames(host, "proxy.called")).toEqual([expect.not.objectContaining({ why: expect.anything() })]);
    expect(s.journal.filter((l) => l.msg === "call")).toMatchObject([{ level: "info", status: 400, why: `вызов модели отклонён (400): ${said}` }]);
  });

  it("успешный ответ: окна уходят службе с ok, когда числа изменились, и не реже порога свежести", async () => {
    const { s, secret } = await model([rung(A)]);
    const call = async () => {
      const n = s.provider.seen.length, res = ask(s, secret);
      await reply(s, n, 200, WEEK);
      await res;
    };
    await call();
    await until(() => asked(s, "keys.limits").length === 1, "окна сообщены");
    expect(asked(s, "keys.limits")[0]!.input).toEqual({ name: A, ok: true, limits: [{ name: "seven_day", used: 0.4, resets: T0 + 24 * HOUR, at: T0 }] });
    // те же числа — службе не идут, пока не вышел порог свежести
    await call();
    s.clock.advance(FRESH_MS + 1);
    await call();
    await until(() => asked(s, "keys.limits").length === 2, "окна сообщены по порогу свежести");
    expect(asked(s, "keys.limits")).toHaveLength(2);
  });

  it("два вызова двух сессий внахлёст: каждый итог называет свой аккаунт", async () => {
    const { s, host, secrets } = await model([rung(A), rung(B)], [session(S1, "site@laptop"), session(S2, "shop@laptop")]);
    const first = ask(s, secrets[0]!), q1 = await sent(s, 0);
    const second = ask(s, secrets[1]!), q2 = await sent(s, 1);
    expect([by(q1), by(q2)]).toEqual([A, B]);
    // второй вызов кончается раньше первого
    q2.res.writeHead(200).end("{}");
    await second;
    q1.res.writeHead(200).end("{}");
    await first;
    await until(() => frames(host, "proxy.called").length === 2, "итоги двух вызовов");
    expect(frames(host, "proxy.called")).toMatchObject([{ serial: S2, account: B, status: 200 }, { serial: S1, account: A, status: 200 }]);
  });

  // эталон перехода потока 7, дизайн «Стенды Keeper и Host», «Вызов переживает Host». чьё: совет потока 7, круг 2 — провайдер принял вызов, Host оборван,
  // и только потом ответ: клиент получает ответ на тот же вызов, без повтора
  it("обрыв канала с Host идущий вызов не рвёт и не повторяет, следующий идёт по последнему снимку", async () => {
    const { s, host, secret } = await model([rung(A)]);
    const res = ask(s, secret);
    const q = await sent(s, 0);
    host.drop();
    await until(() => s.journal.some((l) => l.msg === "channel" && /канал закрыт/.test(l.why ?? "")), "посредник увидел обрыв канала");
    // обрыв принятый вызов не снял и второй раз к провайдеру не послал
    expect([s.provider.seen.length, q.closed]).toEqual([1, false]);
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"ok":1}');
    expect(await (await res).text()).toBe('{"ok":1}');
    expect(s.provider.seen).toHaveLength(1);
    const next = ask(s, secret);
    await reply(s, 1);
    expect((await next).status).toBe(200);
  });

  it("правило сменили во время чтения: слово заводит ещё одно чтение, следующий вызов идёт по новому правилу", async () => {
    const s = await up();
    fleetOf(s, [rung(A)]);
    s.fleet.hold.add("rewrite.get");
    const host = await FakeHost.open(s.data);
    await host.call(proxySessions, { sessions: [session(S1, "site@laptop")] });
    const { secret } = await host.call(proxySecret, { who: S1 });
    const first = await until(() => asked(s, "rewrite.get")[0], "первое чтение правил");
    // слово «правила изменились» пришло, пока первое чтение идёт, а служба ответила ему ещё прежним списком
    await host.call(proxyChanged, { what: "rewrite" });
    first.reply({ rules: [rule("старое")] });
    s.fleet.rules = [rule("новое")];
    (await until(() => asked(s, "rewrite.get")[1], "второе чтение правил — после первого")).reply();
    await until(() => s.journal.filter((l) => l.msg === "rules.read").length === 2, "новые правила прочитаны");
    const res = ask(s, secret, { body: JSON.stringify({ model: "claude-fable-5-2", messages: [{ role: "user", content: "тут секрет" }] }) });
    expect((JSON.parse((await reply(s)).body) as { messages: Array<{ content: string }> }).messages[0]!.content).toBe("тут новое");
    await res;
    // срабатывание правила — числом в строке вызова
    await until(() => s.journal.some((l) => l.msg === "call" && l.rules === 1), "строка вызова со срабатыванием правила");
  });

  it("правила замены не прочитаны ни разу — вызов модели не уходит и места сессии не меняет", async () => {
    const s = await up();
    fleetOf(s, [rung(A)]);
    s.fleet.refuse["rewrite.get"] = "module_failed";
    const host = await FakeHost.open(s.data);
    await host.call(proxySessions, { sessions: [session(S1, "site@laptop")] });
    const res = await ask(s, (await host.call(proxySecret, { who: S1 })).secret);
    expect([res.status, ((await res.json()) as { error: { message: string } }).error.message]).toEqual([529, expect.stringContaining("rules_unavailable")]);
    await until(() => frames(host, "proxy.called").length, "итог вызова");
    expect(s.provider.seen).toHaveLength(0);
    expect(frames(host, "proxy.seat")).toHaveLength(0);
  });

  // чьё: факт — home-desktop, 27 дек.: компьютер включился раньше сети, agy получил отказ на первый же запрос, и обе попытки поднять сессию ушли за
  // четыре секунды; настоящий agy 1.6.1 ждёт этого ответа и 50 с
  it.each([20, 60])("компьютер включился без сети, она появилась через %i с: первый запрос agy ждёт её до 45 с и доходит до провайдера, дольше — отказ", async (sec) => {
    const s = await up();
    fleetOf(s, [rung(A, {}, { kind: "gemini" })]);
    s.fleet.refuse = { "rewrite.get": "offline", "keys.ladder": "offline" };
    const host = await FakeHost.open(s.data);
    await host.call(proxySessions, { sessions: [session(S1, "gem@laptop", { harness: AGY, pair: { key: "gemini", model: "gemini-3-pro", protocol: "gemini" } })] });
    let status = 0;
    const res = ask(s, (await host.call(proxySecret, { who: AGY_ENTRY })).secret, { body: "{}" }, `/agy/${S1}/v1internal:loadCodeAssist`).then((r) => ((status = r.status), signal()));
    await until(() => s.journal.some((l) => l.msg === "ladder") && s.journal.some((l) => l.msg === "rule"), "первые чтения не удались");
    // часы идут по секунде, и только когда оба чтения снова ждут
    for (let i = 1; i <= Math.min(sec, 45); i++) {
      await until(() => status || s.clock.pending().filter((ms) => ms === 1000).length >= 2, `${i}-я секунда ожидания`);
      if (i === sec) s.fleet.refuse = {};
      s.clock.advance(1000);
    }
    if (sec === 20) await reply(s);
    await res;
    expect([status, s.provider.seen.length]).toEqual(sec === 20 ? [200, 1] : [503, 0]);
    // строка журнала о неудаче — одна на чтение, а не на каждую секунду
    expect(["ladder", "rule"].map((m) => s.journal.filter((l) => l.msg === m).length)).toEqual([1, 1]);
  });

  it("общий вход Antigravity везёт только вызовы модели сессий этого харнеса: сессия — по номеру в адресе, модель называет сам вызов", async () => {
    const agy = session(S1, "gem@laptop", { harness: AGY, pair: { key: "gemini", model: "gemini-3-pro", protocol: "gemini" } });
    const { s, host } = await model([rung(A, {}, { kind: "gemini" })], [agy, session(S2, "site@laptop")]);
    const entry = (await host.call(proxySecret, { who: AGY_ENTRY })).secret;
    const body = JSON.stringify({ model: "gemini-3-flash", request: { contents: [{ role: "user", parts: [{ text: "привет" }] }] } });
    const res = ask(s, entry, { body }, `/agy/${S1}/v1internal:streamGenerateContent?alt=sse`);
    const q = await reply(s);
    expect([q.req.url, by(q), (JSON.parse(q.body) as { model: string }).model]).toEqual(["/v1internal:streamGenerateContent?alt=sse", A, "gemini-3-flash"]);
    expect((await res).status).toBe(200);
    // сессия другого харнеса и адрес без номера сессии общим входом не идут
    for (const path of [`/agy/${S2}/v1internal:streamGenerateContent`, "/v1/messages"]) expect((await ask(s, entry, { body }, path)).status).toBe(403);
    expect(s.provider.seen).toHaveLength(1);
  });

  it("«обновить лимиты»: проба — только аккаунту, чьи окна старше часа нажатия; её вызов идёт названным аккаунтом", async () => {
    const { s, host } = await model([rung(A, {}, { seenAt: T0 - 60_000 }), rung(B, { pressure: 2 }, { seenAt: T0 - 1_000 })]);
    await host.call(proxyChanged, { what: "limits", at: T0 - 30_000 });
    await until(() => frames(host, "proxy.probe").length, "просьба о пробе");
    // кадры идут по каналу по порядку: ответ на запрос приходит после всех кадров, посланных до него
    await host.call(proxySecret, { who: S1 });
    const probe = frames(host, "proxy.probe") as Array<{ run: string; secret: string; account: string }>;
    expect(probe).toMatchObject([{ account: A }]);
    // лестница выше ставит B, но вызов пробы уходит названным аккаунтом
    const res = ask(s, probe[0]!.secret);
    expect(by(await reply(s, 0, 200, { ...WEEK, "request-id": "req_probe" }))).toBe(A);
    expect((await res).status).toBe(200);
    await until(() => asked(s, "keys.limits").length === 1 && frames(host, "proxy.called").length, "окна пробы сообщены");
    expect(asked(s, "keys.limits")[0]!.input).toMatchObject({ name: A, ok: true, limits: [{ name: "seven_day", used: 0.4 }] });
    expect(frames(host, "proxy.called")).toMatchObject([{ run: probe[0]!.run, account: A, status: 200 }]);
    // чьё: код — номер запроса провайдера стоит в строке вызова
    expect(s.journal.filter((l) => l.msg === "call")).toMatchObject([{ probe: true, account: A, status: 200, req: "req_probe" }]);
    // аккаунт ответил — проба кончена: следующее нажатие пробует его снова, не дожидаясь конца разового запуска
    await host.call(proxyChanged, { what: "limits", at: T0 });
    await until(() => frames(host, "proxy.probe").filter((f) => (f as { account: string }).account === A).length === 2, "вторая проба аккаунта");
  });

  // решение «Ресурсы и план» (пункт 4): ресурс, недоступный ни одному проекту, обход проб пропускает — вне пулов не трогаются
  it("проба — только ресурсу, доступному хоть одному проекту: аккаунт вне пулов при проектах без «все ресурсы» не пробуется", async () => {
    const old = { seenAt: T0 - 60_000 };
    const { s, host } = await model([rung(A, {}, old), rung(B, {}, old)], [session(S1, "site@laptop")], []);
    fleetOf(s, [rung(A, {}, old), rung(B, {}, old)], [{ project: "site", pools: ["main"] }], [{ name: "main", accounts: [A] }]);
    await host.call(proxyChanged, { what: "limits", at: T0 - 30_000 });
    await until(() => frames(host, "proxy.probe").length, "просьба о пробе");
    await host.call(proxySecret, { who: S1 });
    expect(frames(host, "proxy.probe")).toMatchObject([{ account: A }]);
  });

  // чьё: факт — прод, 6 дек.: аккаунт выбыл по 403 «…not allowed for this organization» (кончилась подписка); после оплаты тот же токен отвечал,
  // а флот аккаунт не пробовал и обратно не брал (тикет «выбывший по 403 аккаунт не возвращается сам»)
  it("выбывший по 403 «организация не пускает» возвращается сам: обход пробует его раз в час тем же токеном; отказал — службе час отказа; ответил — службе ok без смены токена, аккаунт снова в выборе; выбывшего по 401 обход не пробует", async () => {
    const C = "c@fleet.test";
    const out = (at: number) => rung(B, { pressure: 2, until: 0 }, { tail: "BBBB", ok: false, why: ORG, refusedAt: at });
    const dead = rung(C, { pressure: 3, until: 0 }, { tail: "CCCC", ok: false, why: "invalid bearer token", refusedAt: T0 - 2 * HOUR });
    const { s, host, secret } = await model([rung(A), out(T0 - HOUR), dead]);
    const read = () => s.journal.filter((l) => l.msg === "ladder.read").length;
    await until(() => read() && s.journal.some((l) => l.msg === "rules.read"), "лестница и правила прочитаны при открытии канала");
    /** Один обход: он перечитывает лестницу и просит пробы; кадры идут по каналу по порядку — ответ на запрос приходит после них. */
    const round = async () => {
      const was = read();
      s.clock.advance(ROUND_MS);
      await until(() => read() > was, "обход перечитал лестницу");
      await host.call(proxySecret, { who: S1 });
      return frames(host, "proxy.probe") as Array<{ secret: string; account: string }>;
    };
    // час с отказа прошёл: проба — выбывшему по 403; выбывший по 401 и отвечающий аккаунт не пробуются
    let probe = await round();
    expect(probe.map((p) => p.account)).toEqual([B]);
    // организацию всё ещё не пускают: службе — тот же отказ той же версии, она двигает час отказа; строка журнала — тише первой
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [rung(A), out(s.clock.now()), dead], routes: ALL });
    const no = ask(s, probe[0]!.secret);
    expect(by(await reply(s, 0, 403, {}, JSON.stringify({ type: "error", error: { type: "permission_error", message: ORG } })))).toBe(B);
    await no;
    expect(asked(s, "keys.limits").map((a) => a.input)).toEqual([{ name: B, limits: [], dead: { tail: "BBBB", why: ORG } }]);
    expect(s.journal.filter((l) => l.msg === "account.token")).toMatchObject([{ level: "warn", account: B }]);
    // часа с этого отказа не прошло — обход его не пробует
    s.fleet.ladder = { at: s.clock.now(), accounts: [rung(A), out(s.clock.now()), dead], routes: ALL };
    expect(await round()).toHaveLength(1);
    // час прошёл, провайдер начал отвечать: проба тем же токеном — службе ok, аккаунт возвращается
    s.fleet.ladder = { at: s.clock.now(), accounts: [rung(A), out(s.clock.now() - HOUR), dead], routes: ALL };
    probe = await round();
    expect(probe.map((p) => p.account)).toEqual([B, B]);
    s.fleet.limits = () => ({ at: s.clock.now(), accounts: [rung(A), rung(B, { pressure: 2 }, { tail: "BBBB" }), dead], routes: ALL });
    const yes = ask(s, probe[1]!.secret);
    const q = await reply(s, 1, 200, WEEK);
    expect([by(q), q.req.headers.authorization]).toEqual([B, `Bearer tok:${B}:BBBB`]);
    expect((await yes).status).toBe(200);
    expect(asked(s, "keys.limits")[1]!.input).toMatchObject({ name: B, ok: true, limits: [{ name: "seven_day", used: 0.4 }] });
    expect(s.journal.filter((l) => l.msg === "account.back")).toMatchObject([{ level: "info", account: B, probe: true }]);
    // служба ответила лестницей, где B снова в выборе: вызов сессии идёт им
    const res = ask(s, secret);
    expect(by(await reply(s, 2))).toBe(B);
    expect((await res).status).toBe(200);
  });

  // чьё: тикет «выбывший по 403 аккаунт не возвращается сам», пункт 2 — «лимиты сброшены» пробует и выбывшие аккаунты
  it("«обновить лимиты» пробует и выбывшего — с любой причиной отказа, если он отказал раньше часа нажатия", async () => {
    const C = "c@fleet.test";
    const { s, host } = await model([rung(A), rung(B, {}, { ok: false, why: "invalid bearer token", refusedAt: T0 - 60_000 }), rung(C, {}, { ok: false, why: ORG, refusedAt: T0 - 1_000 })]);
    await host.call(proxyChanged, { what: "limits", at: T0 - 30_000 });
    await until(() => frames(host, "proxy.probe").length, "просьба о пробе");
    await host.call(proxySecret, { who: S1 });
    expect(frames(host, "proxy.probe")).toMatchObject([{ account: B }]);
    expect(s.provider.seen).toHaveLength(0);
  });

  // чьё: тикет «выбывший по 403 аккаунт не возвращается сам», пункт 3 — запись того же значения ключа снимает выбытие и даёт пробу
  it("выбытие сняла запись ключа: аккаунт вернулся в лестницу, а флот после отказа его не слышал — проба сразу; вернувшийся с ответом новее отказа не пробуется", async () => {
    const C = "c@fleet.test", gone = { ok: false, why: ORG, refusedAt: T0 - 1_000 };
    const { s, host } = await model([rung(A), rung(B, {}, { ...gone, seenAt: T0 - 60_000 }), rung(C, {}, { ...gone, seenAt: T0 - 60_000 })]);
    await until(() => s.journal.some((l) => l.msg === "ladder.read"), "лестница прочитана при открытии канала");
    fleetOf(s, [rung(A), rung(B, {}, { seenAt: T0 - 60_000 }), rung(C, {}, { seenAt: T0 })]);
    await changed(s, host, "keys");
    await host.call(proxySecret, { who: S1 });
    expect(frames(host, "proxy.probe")).toMatchObject([{ account: B }]);
  });

  it("остановка: идущий вызов модели дорабатывает до ответа", async () => {
    const { s, secret } = await model([rung(A)]);
    const res = ask(s, secret);
    const q = await sent(s, 0);
    const stopped = s.proxy.stop("SIGTERM");
    q.res.writeHead(200, { "content-type": "application/json" }).end('{"done":1}');
    expect(await (await res).text()).toBe('{"done":1}');
    await stopped;
  });
});
