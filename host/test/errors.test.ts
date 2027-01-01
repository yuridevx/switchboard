// Эталоны машины дизайна «Ошибки на виду»: беда сессии — строка журнала машины с причиной, и она уходит в ленту сессии.
// Источник свойства — над каждым эталоном.
import { TROUBLE_SAMPLES } from "@sb/protocol/testing";
import { afterEach, describe, expect, it } from "vitest";
import type { Module } from "../src/core/contract.ts";
import { make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { realClock } from "../src/core/clock.ts";
import { claudeEngine } from "../src/core/engine/claude.ts";
import { claudeTranslator } from "../src/core/engine/translate.ts";
import { kindOf, named, troubles } from "../src/core/engine/troubles.ts";
import { callEnd, stand, until, type Stand } from "../stand/index.ts";
import { sdkKinds } from "../stand/pinned.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const REFUSED = "вызов модели отклонён (400): Meta rejected the request: Missing 'impossible'.";
/** События ленты, ушедшие зрителям. */
const feed = () => st!.link.of("session.events").flatMap((f) => f.events as Array<Record<string, any>>);
const logs = () => feed().filter((e) => e.t === "trouble");
const journal = (msg: string) => st!.journal().filter((l) => l.msg === msg) as any[];
const say = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { content: [{ type: "text", text }] } });

describe("беда сессии — в её ленту", () => {
  // чьё: слово пользователя 16 нояб. — «показ ошибок пользователю вместо скрытия»
  it("строка о сессии — в её ленту: warn о живой сессии — один живой кусок trouble с причиной; info, строка без сессии и строка о чужом имени — ни одного", async () => {
    st = await stand({ modules: [chat(), machine()] });
    await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const t0 = st.clock.now();
    st.kernel.log.info("route", { callsign: CS, why: "новая сессия" });
    st.kernel.log.error("link_stopped", { why: "строка не о сессии" });
    st.kernel.log.warn("call", { callsign: "ghost@laptop", why: "такой сессии нет" });
    st.kernel.log.warn("call", { callsign: CS, status: 400, why: REFUSED });
    // строки журнала написаны разом: в ленту они ушли одной пачкой — пришла она, пришло бы и лишнее
    await st.clock.due(WINDOW_MS);
    expect(logs()).toEqual([{ t: "trouble", level: "warn", msg: "call", why: REFUSED, at: t0 }]);
    // журнал — тот же: строка в ленте ничего в нём не меняет
    expect(journal("call").map((l) => l.callsign)).toEqual(["ghost@laptop", CS]);
  });

  // чьё: слово пользователя 16 нояб. — «показ ошибок пользователю вместо скрытия»: строка стоит в ленте там, где случилась
  it("беда встаёт в ленте между записями разговора, после которых пришла", async () => {
    st = await stand({ modules: [chat(), machine()] });
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    proc.send(say("a1", "Сверил: 260 адресов."));
    proc.send(callEnd());
    await proc.settle();
    st.kernel.log.warn("call", { callsign: CS, status: 400, why: REFUSED });
    proc.send(say("a2", "Продолжаю."));
    proc.send(callEnd());
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    const seen = feed().filter((e) => e.t === "trouble" || e.kind === "out");
    expect(seen.map((e) => (e.kind === "out" ? e.parts[0].text : e.msg))).toEqual(["Сверил: 260 адресов.", "call", "Продолжаю."]);
  });

  // чьё: решение слепого архитектора — «журнал → ядро → модули → журнал не замыкается»
  it("сбой модуля при показе строки — только строка журнала: второго события в ленте нет, круга нет", async () => {
    let seen = 0;
    const broken: Module = { name: "host-broken", on: { live: (_s, l) => { if (l.t === "trouble") { seen++; throw new Error("не смог показать"); } } } };
    st = await stand({ modules: [chat(), broken] });
    await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    st.kernel.log.warn("call", { callsign: CS, why: REFUSED });
    await st.clock.due(WINDOW_MS);
    expect([seen, logs().length]).toEqual([1, 1]);
    expect(st.journal().filter((l) => l.word === "module_failed")).toMatchObject([{ level: "error", module: "host-broken", callsign: CS, why: "не смог показать" }]);
  });
});

describe("беды Claude — одна таблица на машине", () => {
  // чьё: факт — опыт 16 нояб. на SDK 0.3.321: сбой проверки цели приходит уведомлением без причины, страница его не знала
  it("каждое сообщение Claude названо: у каждого вида сообщения закреплённой версии SDK есть место — беда с уровнем или «не беда»; неназванных 0", () => {
    const { union, kinds: all } = sdkKinds();
    // сам разбор объявлений не пуст: в объединении 40 типов сообщений
    expect(union.length).toBeGreaterThanOrEqual(40);
    expect(all.length).toBeGreaterThanOrEqual(35);
    expect(all.filter((k) => !named(k))).toEqual([]);
  });

  // чьё: слово пользователя 16 нояб. — гейт архитектора: одно правило считается в одном месте (уровень и слова беды — у машины)
  it("образцы бед: машина даёт каждому строку своего уровня с причиной; warn и error названы словами, а не видом сообщения", () => {
    for (const s of TROUBLE_SAMPLES) {
      const lines = troubles(s.event);
      expect([s.name, lines.map((l) => l.level)]).toEqual([s.name, [s.level]]);
      expect(lines[0]!.why.length).toBeGreaterThan(5);
      expect(named(kindOf(s.event))).toBe(true);
    }
    const why = (name: string) => troubles(TROUBLE_SAMPLES.find((s) => s.name === name)!.event)[0]!.why;
    expect(why("ход остановлен")).toBe("ход остановлен: API Error: Request rejected (429) · Subscription quota exhausted.");
    expect(why("лимит аккаунта")).toBe("лимит аккаунта (неделя): отказ до 2026-11-19 21:00 UTC");
    expect(why("сервер флота не поднялся")).toBe("серверы инструментов не поднялись: fleet");
    expect(why("чужой сервер инструментов не поднялся")).toBe("серверы инструментов не поднялись: ida");
    expect(troubles({ type: "system", subtype: "init", mcp_servers: ["ida", "fleet", "win"].map((name) => ({ name, status: "failed" })) }).map((l) => [l.level, l.why])).toEqual([["error", "серверы инструментов не поднялись: fleet"], ["info", "серверы инструментов не поднялись: ida, win"]]);
    // чьё: разбор журнала 23 дек. — виды SDK 0.3.348 и новее шли предупреждением о неназванном сообщении после каждой отправки в git
    for (const kind of ["system:code_change_published", "system:permission_check_status"]) expect(named(kind), kind).toBe(true);
    expect(why("записи разговора потеряны")).toBe("записи потеряны — диск полон: не сохранено часть разговора");
    expect(why("важное уведомление Claude")).toBe("Stop hook error occurred · ctrl+o to see");
    // обычный ход и обычные сообщения — не беда
    expect(troubles({ type: "result", subtype: "success", is_error: false, result: "готово" })).toEqual([]);
  });

  // чьё: совет по выкладке прода 10 дек. (сборка 90) — предел длины получила только причина конца хода, остальные чужие тексты шли целиком
  it("длинный однострочный чужой текст в строке беды — не длиннее 300 знаков; короткий не меняется", () => {
    const long = JSON.stringify({ error: "x".repeat(900) });
    const said = (m: Record<string, unknown>, text: string) => {
      const why = troubles(m)[0]!.why;
      return why.slice(why.indexOf(text.slice(0, 20)));
    };
    for (const text of [long, "коротко"]) {
      const want = text.slice(0, 300);
      expect(said({ type: "system", subtype: "status", compact_result: "failed", compact_error: text }, text)).toBe(want);
      expect(said({ type: "system", subtype: "permission_denied", tool_name: "Bash", decision_reason: text }, text)).toBe(want);
      expect(said({ type: "system", subtype: "informational", level: "warning", content: text }, text)).toBe(want);
    }
    expect(troubles({ type: "system", subtype: "notification", text: "к сведению", priority: "low" })).toEqual([]);
  });

  // чьё: слово пользователя 16 нояб. — гейт архитектора: одно правило считается в одном месте (беду называет таблица бед).
  // Страница рисует то, что дал переводчик: слов о беде он ленте не отдаёт — только конец хода и состояние
  it("беду называет один: сообщения Claude, которые таблица называет бедой, переводчик словами не переводит — заметок 0; повтор запроса — заметка хода", () => {
    const stepOf = (event: object) => claudeTranslator().step(event);
    const loud = TROUBLE_SAMPLES.filter((s) => s.level !== "info");
    expect(loud.length).toBeGreaterThanOrEqual(8);
    for (const s of loud) {
      const { records, live } = stepOf(s.event);
      expect([s.name, records.filter((r) => r.kind !== "end"), live.filter((l) => l.t !== "status")]).toEqual([s.name, [], []]);
    }
    expect(stepOf(TROUBLE_SAMPLES.find((s) => s.name === "повтор запроса")!.event).live).toMatchObject([{ t: "note", what: "retry" }]);
    // чьё: слово владельца 24 дек. — о лимите, который только подходит, в разговоре ни слова; об исчерпанном говорит таблица бед
    expect(stepOf({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", rateLimitType: "seven_day", resetsAt: 1795122000 } })).toMatchObject({ records: [], live: [] });
  });

  // чьё: факт — карточка «переводчик Claude» программы «качество по модулям»: шаг на сообщение незнакомого вида был пустым, потеря без следа
  it("сообщение незнакомого вида: шаг переводчика несёт его имя, движок пишет строку журнала с этим именем; знакомый вид без перевода — шаг без имени", async () => {
    expect(claudeTranslator().step({ type: "hologram", text: "новое в SDK" })).toEqual({ records: [], live: [], unknown: "hologram" });
    expect(claudeTranslator().step({ type: "system", subtype: "hologram" }).unknown).toBe("system:hologram");
    expect(claudeTranslator().step({ type: "auth_status", isAuthenticating: false, output: [] })).toEqual({ records: [], live: [] });
    // стенд сообщение вне закреплённой версии SDK не шлёт: движок — на своём входе, с поддельным query()
    const engine = claudeEngine({ query: () => (async function* () { yield { type: "hologram", text: "новое в SDK" }; })(), functions: {} }, "0.0.0", realClock, { warn() {} });
    const wire = engine.start({ id: "c1", input: (async function* () {})(), sent: () => false, now: () => 0, options: {}, points: {}, env: {}, servers: {}, proxy: "", secrets: {} } as never);
    const steps = [];
    for await (const step of wire.steps) steps.push(step);
    expect(steps.map((x) => x.lines)).toEqual([[{ level: "warn", msg: "sdk.unknown", word: "hologram", why: "сообщение Claude незнакомого вида не переведено: hologram" }]]);
  });

  // чьё: слово пользователя 5 дек. — «много новых сообщений Claude незнакомого вида не переведено… затриажить»; факт — журнал прода: 248 строк sdk.unknown за 20 минут на трёх видах
  it("незнакомый вид — одна строка журнала на вид и процесс: 3 сообщения одного вида и 2 другого дают 2 строки", async () => {
    const said = [{ type: "hologram" }, { type: "system", subtype: "hologram" }, { type: "hologram" }, { type: "hologram" }, { type: "system", subtype: "hologram" }];
    const engine = claudeEngine({ query: () => (async function* () { yield* said; })(), functions: {} }, "0.0.0", realClock, { warn() {} });
    const wire = engine.start({ id: "c1", input: (async function* () {})(), sent: () => false, now: () => 0, options: {}, points: {}, env: {}, servers: {}, proxy: "", secrets: {} } as never);
    const lines = [];
    for await (const step of wire.steps) lines.push(...step.lines);
    expect(lines.map((l) => l.word)).toEqual(["hologram", "system:hologram"]);
  });

  // чьё: факт — схемы claude закреплённой версии SDK 0.3.332 (в объявлениях типов этих видов нет, процесс их шлёт): три служебных вида,
  // которые на проде шли строкой «незнакомого вида». Смысла для ленты у них нет: путь сообщения по очереди ввода; имя разговора, которое
  // дал сам Host (заголовком владеет ядро); знак «репозиторий изменился»
  it.each([
    ["command_lifecycle", { type: "command_lifecycle", command_uuid: "u1", state: "queued", uuid: "m1", session_id: "c1" }],
    ["command_lifecycle с будильником", { type: "command_lifecycle", command_uuid: "u1", state: "started", wakeup_source: "loop_wakeup", scheduled_for: 1_800_000_000_000, uuid: "m2", session_id: "c1" }],
    ["session_title_changed", { type: "system", subtype: "session_title_changed", title: "Чинит шапку сайта", uuid: "m3", session_id: "c1" }],
    ["vcs_state_changed", { type: "system", subtype: "vcs_state_changed", kind: "push", cwd: "/repo", branch: "main", uuid: "m4", session_id: "c1" }],
  ])("служебное сообщение Claude %s: знакомо, в ленту и в журнал ничего не даёт", async (_name, event) => {
    expect(claudeTranslator().step(event)).toEqual({ records: [], live: [] });
    expect(troubles(event)).toEqual([]);
    const engine = claudeEngine({ query: () => (async function* () { yield event; })(), functions: {} }, "0.0.0", realClock, { warn() {} });
    const wire = engine.start({ id: "c1", input: (async function* () {})(), sent: () => false, now: () => 0, options: {}, points: {}, env: {}, servers: {}, proxy: "", secrets: {} } as never);
    const steps = [];
    for await (const step of wire.steps) steps.push(step);
    expect(steps.map((x) => [x.records, x.live, x.lines])).toEqual([[[], [], []]]);
  });

  // чьё: код — так страница делала до дизайна (прерванный ход строки ошибки не давал); признак — факт: опыт 16 нояб., итог несёт terminal_reason aborted_streaming
  it("прерванный ход — не беда: строка журнала уровня info, в ленте строк беды 0", async () => {
    st = await stand({ modules: [chat(), machine()] });
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => st!.kernel.sessions.get(CS)!.state === "busy", "ход идёт");
    await st.request("session.call", { to: CS, method: "interrupt" }, PULT);
    // процесс отвечает на прерывание итогом хода сразу: метка после прерывания идёт за итогом
    await until(() => proc.interrupts === 1, "прерывание у процесса");
    await proc.settle();
    st.clock.advance(WINDOW_MS);
    expect(feed().some((e) => e.kind === "end" && e.stop === "interrupted")).toBe(true);
    expect(journal("turn_stop")).toMatchObject([{ callsign: CS, level: "info", stop: true, by: expect.any(String), why: expect.any(String) }]);
    expect(logs()).toEqual([]);
  });

  // чьё: слово пользователя 16 нояб. — «показ ошибок вместо скрытия»: сбой, о котором говорит Claude, человек видит в ленте с причиной
  it("ход оборвался и сервер флота не поднялся: строки error в журнале и по живому куску trouble на каждую в ленте; init второго хода строки не повторяет", async () => {
    st = await stand({ modules: [chat(), machine()] });
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const init = { type: "system", subtype: "init", model: "m", claude_code_version: "2.1.321", cwd: "/w", permissionMode: "bypassPermissions", mcp_servers: [{ name: "fleet", status: "failed" }, { name: "ida", status: "failed" }] };
    proc.send(init);
    proc.send({ type: "result", subtype: "success", is_error: true, result: "API Error: Request rejected (429) · Subscription quota exhausted." });
    proc.send(init);
    await proc.settle();
    st.clock.advance(WINDOW_MS);
    expect(logs().map((e) => [e.level, e.msg, e.why])).toEqual([
      ["error", "sdk.init", "серверы инструментов не поднялись: fleet"],
      ["error", "sdk.result", "ход остановлен: API Error: Request rejected (429) · Subscription quota exhausted."],
    ]);
  });

  // чьё: w1734 — первый ход серверов не ждёт: мёртвый в его init ещё «подключается», отказом его называет init следующего
  it("сервер флота не поднялся уже после начала первого хода — беда названа со следующим ходом, одна на процесс", async () => {
    st = await stand();
    const { proc } = await st.open("site");
    const init = (status: string) => ({ type: "system", subtype: "init", model: "m", claude_code_version: "2.1.357", cwd: "/w", permissionMode: "bypassPermissions", mcp_servers: [{ name: "fleet", status }] });
    for (const status of ["pending", "failed", "failed"]) proc.send(init(status)), proc.send({ type: "result", subtype: "success", result: "ок" });
    await proc.settle();
    expect(journal("sdk.init").map((l) => [l.level, l.why])).toEqual([["info", expect.stringContaining("claude 2.1.357")], ["error", "серверы инструментов не поднялись: fleet"]]);
  });
});
