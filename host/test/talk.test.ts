// Эталоны записи разговора: сообщения процесса сессии становятся записями одной формы с местами подряд в файле разговора журнала машины.
// Источник — дизайн «Gemini во флоте: один разговор, любые харнесы»: слово пользователя 2 дек. — «протокол записи истории универсальный с восстановлением».
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TALK_BLOBS, TALK_FILE, TalkRecord, TEXT_MAX, type FeedEvent, type Live } from "@sb/protocol";
import type { HostApi, Module } from "../src/core/contract.ts";
import { make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
import { make as machine, SHIP_MS, SHIP_RETRY_MS } from "../src/modules/machine/machine.ts";
import { callEnd, stand, until, type Stand } from "../stand/index.ts";
import { Disk } from "../src/core/store.ts";
import { TalkLog } from "../src/core/talk.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

/** Записи файла разговора машины, по порядку записи; каждая строка обязана пройти схему договора. */
const talk = (s: Stand): TalkRecord[] => s.talk();
/** Кусок файла в пачке журнала. */
type LogFile = { file: string; pos: number; lines: string[] };
const usage = { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 7, cache_creation: { ephemeral_1h_input_tokens: 7, ephemeral_5m_input_tokens: 0 } };
/** Ход процесса: ответ с вызовом команды двумя сообщениями одного вызова модели, результат инструмента, текст.
 *  Как настоящий процесс, первый ответ называет номера сообщений, которые ход взял. */
const reply = (s: Stand, n: number) => {
  const p = s.proc("site@laptop");
  const took = p.inputs.map((i) => i.uuid).filter((u): u is string => typeof u === "string").slice(-1);
  return [
    { type: "assistant", uuid: `a${n}-1`, user_message_uuids: took, message: { id: `msg_${n}`, model: "claude-fable-5-2", usage, content: [{ type: "thinking", thinking: "нужна одна команда" }] } },
    { type: "assistant", uuid: `a${n}-2`, message: { id: `msg_${n}`, model: "claude-fable-5-2", usage, content: [{ type: "tool_use", id: `toolu_${n}`, name: "Bash", input: { command: "echo fleet", description: "проба" } }] } },
    { type: "user", uuid: `u${n}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: [{ type: "text", text: "fleet" }] }] } },
    { type: "assistant", uuid: `a${n}-3`, message: { id: `msg_${n}b`, model: "claude-fable-5-2", usage, content: [{ type: "text", text: "сделано" }] } },
  ];
};
/** Сообщение человека принято процессом. */
const say = async (s: Stand, text: string) => {
  expect((await s.request("message", { to: "site@laptop", text })).ok).toBe(true);
  await s.settle("site@laptop");
};

describe("запись разговора", () => {
  // чьё: стоп совета о сборке 105 (16 дек.) — пароль прокси и токен, внесённые сессией, оставались в записи разговора
  it("секреты вызова инструмента флота в запись не идут: у keys_set значения value и proxy заменены отметкой, остальные поля — как есть", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site", { model: "claude-fable-5-2" });
    await say(st, "запиши ключ");
    const took = st.proc("site@laptop").inputs.map((i) => i.uuid).filter((u): u is string => typeof u === "string").slice(-1);
    const input = { name: "claude/a@b.c", protocol: "claude", value: "sk-ant-oat01-secret-token", proxy: "socks5://user:pa55word@1.2.3.4:1080" };
    await st.turn("site@laptop", [
      { type: "assistant", uuid: "a1", user_message_uuids: took, message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "tool_use", id: "toolu_1", name: "mcp__fleet__keys_set", input }, { type: "tool_use", id: "toolu_2", name: "Bash", input: { command: "echo value proxy" } }] } },
    ], "готово");
    const calls = talk(st).flatMap((r) => (r.kind === "out" ? r.parts : [])).filter((p) => p.t === "call");
    expect(calls.map((p) => (p.t === "call" ? p.input : undefined))).toMatchObject([{ name: "claude/a@b.c", protocol: "claude", value: "•••", proxy: "•••" }, { command: "echo value proxy" }]);
    expect(JSON.stringify(talk(st))).not.toMatch(/secret-token|pa55word/);
  });

  // эталон 1 дизайна: «ход — записями» — чьё: слово пользователя 2 дек.
  it("ход: входящее, ответ с вызовом, результат, ответ и конец хода — записи с местами подряд; токены вызова — один раз", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site", { model: "claude-fable-5-2" });
    // проект сессии — в записи ответа: по нему считается расход
    s.rec.spec = { ...s.rec.spec, project: "web" };
    await say(st, "запусти echo");
    // запись входящего появляется, когда ход его взял: пока оно в очереди ввода, записи нет
    expect(talk(st)).toEqual([]);
    await st.turn("site@laptop", reply(st, 1), "сделано");
    const got = talk(st);
    expect(got.map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "out"], [4, "tool"], [5, "out"], [6, "end"]]);
    expect(new Set(got.map((r) => r.talk)).size).toBe(1);
    expect(got.every((r) => r.session === "site@laptop")).toBe(true);
    // входящее: слова человека без обёртки флота, от кого, номер сообщения — тот же, что ушёл процессу
    expect(got[0]).toMatchObject({ kind: "in", from: "pult~yuri@example.com", text: "запусти echo", id: st.proc("site@laptop").inputs[0]!.uuid });
    // ответ: род действия и вход в общих полях; токены одного вызова модели записаны один раз — у последней его записи,
    // срок кэша — как назвал провайдер; конца вызова процесс не прислал — счёт из начала ответа
    expect(got[1]).toMatchObject({ kind: "out", harness: "claude", model: "claude-fable-5-2", project: "web", parts: [{ t: "think", text: "нужна одна команда" }] });
    expect("usage" in got[1]!).toBe(false);
    expect(got[2]).toMatchObject({ kind: "out", parts: [{ t: "call", id: "toolu_1", tool: "Bash", kind: "command", input: { command: "echo fleet", description: "проба" } }], usage: { in: 100, out: 20, cached: 5, written: 7, ttl: 3600 } });
    expect(got[3]).toMatchObject({ kind: "tool", id: "toolu_1", text: "fleet" });
    expect(got[5]).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
  });

  // шаг 2 дизайна: «итог вызова сообщают сессии — аккаунт встаёт в запись ответа» — чьё: код — расход считается по аккаунту вызова
  it("аккаунт, которым ушёл вызов модели, стоит в записи ответа; следующий вызов ушёл соседу — в следующей записи сосед", async () => {
    let host!: HostApi;
    // тот, кто ведёт вызов к провайдеру: на стенде — подделка вместо модулей прокси и аккаунтов
    const caller: Module = { name: "stand-caller", start: (h) => void (host = h) };
    st = await stand({ modules: [chat(), caller] });
    await st.open("site");
    const called = (account: string) => host.session("site@laptop")!.called({ account });
    // ответ и конец его вызова: запись ответа встаёт, когда вызов кончился
    const answer = (n: number) => {
      st!.proc("site@laptop").send({ type: "assistant", uuid: `a${n}`, message: { id: `msg_${n}`, model: "claude-fable-5-2", content: [{ type: "text", text: `ответ ${n}` }] } });
      st!.proc("site@laptop").send(callEnd());
    };
    called("a@example.com");
    answer(1);
    await until(() => talk(st!).length === 1, "первый ответ записан");
    called("b@example.com");
    answer(2);
    await until(() => talk(st!).length === 2, "два ответа записаны");
    expect(talk(st).map((r) => (r.kind === "out" ? r.account : ""))).toEqual(["a@example.com", "b@example.com"]);
  });

  // эталон 3 дизайна: «номер записи» — чьё: код — страница сводит ленту по номеру
  it("новый Host продолжает счёт с последней записи разговора в файле — без повторов и дыр, и когда прежний ушёл, не сохранив счёт", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    await say(st, "раз");
    await st.turn("site@laptop", reply(st, 1));
    const id = s.rec.talk!;
    expect(talk(st).length).toBe(6);
    // прежний Host упал посреди хода: счёт в записи сессии отстал от файла
    const recs = st.kernel.disk.records().map((r) => ({ ...r, seq: 2 }));
    const home = st.home, holders = st.holders;
    await st.kernel.shutdown("подмена");
    const disk = new Disk(join(home, "store"));
    for (const r of recs) disk.saveRecord(r);
    disk.close();
    const next = await stand({ home, holders, modules: [chat()] });
    st = next;
    await until(() => next.kernel.sessions.get("site@laptop")?.state === "idle", "сессия поднята новым Host");
    await say(next, "два");
    await next.turn("site@laptop", reply(next, 2));
    const got = talk(next);
    expect(got.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(new Set(got.map((r) => r.talk))).toEqual(new Set([id]));
  });

  // события разговора: сжатие — отметкой со сводкой; прерванный ход кончается «прерван»; ошибка хода — причиной
  it("сжатие — отметка со сводкой; прерванный ход — «прерван»; ход с ошибкой — причина словами", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.turn("site@laptop", [
      { type: "system", subtype: "compact_boundary", uuid: "c1", compact_metadata: { pre_tokens: 180000, post_tokens: 9000 } },
      { type: "user", uuid: "s1", isCompactSummary: true, message: { role: "user", content: "Summary:\nговорили о шапке сайта" } },
    ], "");
    // сводка — только суть, без обёртки харнеса
    expect(talk(st).map((r) => [r.kind, r.kind === "mark" ? r.what : "", r.kind === "mark" && r.what === "compact" ? r.text : ""])).toEqual([["mark", "compact", "говорили о шапке сайта"], ["end", "", ""]]);
    const p = st.proc("site@laptop");
    p.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => st!.kernel.sessions.get("site@laptop")!.state === "busy", "busy");
    // на прерывание процесс сам отдаёт итог хода
    expect((await st.request("session.call", { to: "site@laptop", method: "interrupt" })).ok).toBe(true);
    await until(() => talk(st!).length === 3, "конец прерванного хода записан");
    p.send({ type: "result", subtype: "error_max_turns", is_error: true, errors: ["предел шагов хода"], session_id: "s" });
    await until(() => talk(st!).length === 4, "конец хода с ошибкой записан");
    expect(talk(st).slice(2)).toMatchObject([{ kind: "end", stop: "interrupted" }, { kind: "end", stop: "error", why: "предел шагов хода" }]);
  });

  // чьё: факт — выкладки 48330771353, 48330853144, 48335162010 от 9 дек.: отказ по лимиту кончал ход итогом subtype success с is_error,
  // и причиной конца хода в ленте стояло слово подтипа — «ошибка хода: success»
  it("итог с is_error и подтипом success: причина конца хода — первая строка текста итога, а не слово подтипа; подтип без текста своё слово сохраняет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const p = st.proc("site@laptop");
    p.send({ type: "result", subtype: "success", is_error: true, result: "API Error: 429 лимит выбран\nповторов: 10", session_id: "s" });
    p.send({ type: "result", subtype: "error_max_budget_usd", is_error: true, session_id: "s" });
    await until(() => talk(st!).length === 2, "концы ходов записаны");
    expect(talk(st)).toMatchObject([{ kind: "end", stop: "error", why: "API Error: 429 лимит выбран" }, { kind: "end", stop: "error", why: "error_max_budget_usd" }]);
  });

  // чьё: совет по выкладке прода 10 дек. — причина конца хода шла без предела длины: однострочный JSON ошибки провайдера уходил в запись и в ленту целиком
  it("причина конца хода не длиннее 300 знаков: однострочный текст итога длиннее предела обрезан, короткая причина не меняется", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const p = st.proc("site@laptop");
    const long = `API Error: 400 {"type":"error","error":{"message":"${"x".repeat(900)}"}}`;
    p.send({ type: "result", subtype: "success", is_error: true, result: long, session_id: "s" });
    p.send({ type: "result", subtype: "error_during_execution", is_error: true, errors: ["провайдер отказал"], session_id: "s" });
    await until(() => talk(st!).length === 2, "концы ходов записаны");
    expect(talk(st)).toMatchObject([{ kind: "end", stop: "error", why: long.slice(0, 300) }, { kind: "end", stop: "error", why: "провайдер отказал" }]);
  });

  // чьё: факт — коробка CI, прогон 47270766285, разговор talk-175b34: сообщение «сейчас» пришло процессу, когда он уже начал следующий ход
  // из своей очереди; процесс снял этот ход сам, итог — error_during_execution с terminal_reason aborted_streaming и текстом [ede_diagnostic]
  it("ход, снятый самим процессом ради сообщения «сейчас», кончается «прерван»: прерывание называет итог, а не счёт запросов ядра", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const p = st.proc("site@laptop");
    p.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => st!.kernel.sessions.get("site@laptop")!.state === "busy", "busy");
    // один запрос прерывания — один итог от процесса
    expect((await st.request("session.call", { to: "site@laptop", method: "interrupt" })).ok).toBe(true);
    await until(() => talk(st!).length === 1, "конец прерванного хода записан");
    // следующий ход процесс начал и снял сам: ядро о втором прерывании не просило
    p.send({ type: "result", subtype: "error_during_execution", is_error: true, terminal_reason: "aborted_streaming", errors: ["[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null"], session_id: "s" });
    await until(() => talk(st!).length === 2, "конец снятого хода записан");
    expect(p.interrupts).toBe(1);
    expect(talk(st).map((r) => (r.kind === "end" ? [r.stop, r.why] : []))).toEqual([["interrupted", undefined], ["interrupted", undefined]]);
  });

  // эталон 4 дизайна: «отправка с места остановки» — чьё: слово пользователя 15 нояб. — «вся история в ClickHouse»; код — так едет журнал
  it("файл разговора едет в историю отправкой журнала: история отказала — записи ждут в файле, сессия работает; приняла — каждая запись один раз", async () => {
    const s = await stand({ modules: [chat(), machine()] });
    st = s;
    const sent = () => s.services.of("log.write").flatMap((f) => f.files as LogFile[]).filter((f) => TALK_FILE.test(f.file));
    const rows = new Map<string, string>();
    s.services.handlers["log.write"] = () => {
      throw { word: "analytics_unavailable", why: "ClickHouse ответил 503" };
    };
    await s.open("site");
    await say(s, "раз");
    await s.turn("site@laptop", reply(s, 1));
    s.clock.advance(SHIP_MS);
    await until(() => s.services.of("log.write").length > 0, "пачка ушла службе и отказана");
    expect(s.kernel.sessions.get("site@laptop")!.state).toBe("idle");
    s.services.handlers["log.write"] = (f) => {
      for (const l of (f.files as LogFile[]).filter((x) => TALK_FILE.test(x.file)).flatMap((x) => x.lines)) rows.set(`${JSON.parse(l).talk}|${JSON.parse(l).seq}`, l);
      return {};
    };
    s.clock.advance(SHIP_RETRY_MS);
    await until(() => rows.size === 6, "шесть записей хода в истории");
    expect([...rows.values()].map((l) => TalkRecord.parse(JSON.parse(l)).seq)).toEqual([1, 2, 3, 4, 5, 6]);
    // принятая пачка — та же, что была отказана: с начала файла разговора
    expect(sent().at(-1)).toMatchObject({ pos: 0 });
  });

  // дизайн, «Событие разговора»: «очистка — харнес начал свой разговор заново, разговор флота тот же»
  it("очистка разговора — отметка в том же разговоре флота: счёт записей продолжается", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    await say(st, "раз");
    await st.turn("site@laptop");
    const id = s.rec.talk;
    st.proc("site@laptop").send({ type: "system", subtype: "init", session_id: "sid-после-очистки" });
    await until(() => s.rec.sessionId === "sid-после-очистки", "разговор харнеса сменился");
    await say(st, "два");
    await st.turn("site@laptop");
    const got = talk(st);
    expect(got.map((r) => [r.seq, r.kind, r.kind === "mark" ? r.what : r.kind === "in" ? r.text : ""])).toEqual([[1, "in", "раз"], [2, "end", ""], [3, "mark", "clear"], [4, "in", "два"], [5, "end", ""]]);
    expect(new Set(got.map((r) => r.talk))).toEqual(new Set([id]));
  });

  // дизайн, «Входящее»: «записью оно становится, когда ход его взял; до того оно в очереди ввода» — отменённое из очереди записью не становится
  it("сообщение, отменённое в очереди, записью не становится; взятое ходом — становится", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const p = st.proc("site@laptop");
    p.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => st!.kernel.sessions.get("site@laptop")!.state === "busy", "ход идёт");
    const first = (await st.request("message", { to: "site@laptop", text: "лишнее" })).result as { uuid: string };
    const second = (await st.request("message", { to: "site@laptop", text: "нужное" })).result as { uuid: string };
    await st.settle("site@laptop");
    expect(((await st.request("message.cancel", { to: "site@laptop", uuid: first.uuid })).result as { cancelled: boolean }).cancelled).toBe(true);
    // ход взял только второе сообщение
    p.send({ type: "result", subtype: "success", result: "готово", session_id: "s", user_message_uuids: [second.uuid] });
    await until(() => talk(st!).length === 2, "входящее и конец хода записаны");
    expect(talk(st).map((r) => (r.kind === "in" ? r.text : r.kind))).toEqual(["нужное", "end"]);
  });

  // дизайн, «Конец вызова»: счёт токенов — итоговый, его называет конец вызова модели — чьё: код — расход и кэш читают запись ответа
  it("счёт токенов записи ответа — из конца вызова: ответ из двух сообщений одного вызова — две записи, счёт только у последней", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    // в начале ответа выход ещё не сосчитан: итог называет событие конца вызова
    const begin = { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 5 };
    proc.send({ type: "assistant", uuid: "a1", message: { id: "msg_1", model: "claude-fable-5-2", usage: begin, content: [{ type: "thinking", thinking: "думаю" }] } });
    proc.send({ type: "assistant", uuid: "a2", message: { id: "msg_1", model: "claude-fable-5-2", usage: begin, content: [{ type: "text", text: "готово" }] } });
    proc.send(callEnd({ output_tokens: 57 }));
    await proc.settle();
    const got = talk(st);
    expect(got.map((r) => (r.kind === "out" ? r.parts.map((p) => p.t).join() : r.kind))).toEqual(["think", "text"]);
    expect("usage" in got[0]!).toBe(false);
    expect(got[1]).toMatchObject({ usage: { in: 100, out: 57, cached: 5 } });
  });

  // чьё: слово владельца 16 дек. — «Число делай»; закреплено: число размышления — часть выхода, ноль — «не размышляла», не названо — числа нет.
  // Начало ответа несёт ноль у любого ответа: число берётся только из итога вызова
  it.each([
    ["итог назвал 25", { output_tokens: 40, output_tokens_details: { thinking_tokens: 25 } }, 25],
    ["итог назвал ноль", { output_tokens: 40, output_tokens_details: { thinking_tokens: 0 } }, 0],
    ["итог числа не назвал", { output_tokens: 40 }, undefined],
    ["итог не пришёл", undefined, undefined],
  ])("число размышления в счёте ответа: %s", async (_, end, think) => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    proc.send({ type: "assistant", uuid: "a1", message: { id: "msg_1", model: "claude-fable-5-2", usage: { input_tokens: 100, output_tokens: 1, output_tokens_details: { thinking_tokens: 0 } }, content: [{ type: "text", text: "готово" }] } });
    if (end) proc.send(callEnd(end));
    proc.send({ type: "result", subtype: "success", uuid: "r1", result: "готово", usage: { input_tokens: 100, output_tokens: 40, output_tokens_details: { thinking_tokens: 0 } } });
    await proc.settle();
    const got = talk(st).find((r) => r.kind === "out")!;
    expect(got).toMatchObject({ usage: { in: 100, out: end ? 40 : 1 } });
    expect((got as { usage: { think?: number } }).usage.think).toBe(think);
  });

  // один счёт на ответ модели — чьё: факт живой проверки 4 дек. (dev-win: 13 вызовов через прокси, 14 записей со счётом): процесс исполняет
  // инструмент, не дожидаясь конца ответа, и результат первого вызова приходит между блоками того же ответа
  it("результат инструмента пришёл между блоками одного ответа модели: счёт один — итоговый, у последней записи ответа; результат стоит после своего вызова", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    const begin = { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 5 };
    const call = (n: number) => ({ type: "assistant", uuid: `a${n}`, message: { id: "msg_1", model: "claude-fable-5-2", usage: begin, content: [{ type: "tool_use", id: `toolu_${n}`, name: "Bash", input: { command: `echo ${n}` } }] } });
    const result = (n: number) => ({ type: "user", uuid: `u${n}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: String(n) }] } });
    proc.send(call(1));
    proc.send(result(1));
    proc.send(call(2));
    proc.send(callEnd({ output_tokens: 57 }));
    proc.send(result(2));
    await proc.settle();
    const got = talk(st);
    expect(got.map((r) => (r.kind === "out" ? `call ${(r.parts[0] as { id: string }).id}` : r.kind === "tool" ? `tool ${r.id}` : r.kind))).toEqual(["call toolu_1", "tool toolu_1", "call toolu_2", "tool toolu_2"]);
    expect(got.filter((r) => r.kind === "out" && r.usage).length).toBe(1);
    expect(got[2]).toMatchObject({ usage: { in: 100, out: 57, cached: 5 } });
  });

  // то же у одиночного вызова — чьё: факт записи настоящего движка 0.3.332 (сценарий interrupt: результат раньше конца вызова)
  it("результат инструмента пришёл раньше конца вызова модели: счёт записи ответа — итоговый, а не из начала ответа", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    proc.send({ type: "assistant", uuid: "a1", message: { id: "msg_1", model: "claude-fable-5-2", usage: { input_tokens: 100, output_tokens: 1 }, content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command: "echo 1" } }] } });
    proc.send({ type: "user", uuid: "u1", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "toolu_1", content: "1" }] } });
    proc.send(callEnd({ output_tokens: 57 }));
    await proc.settle();
    const got = talk(st);
    expect(got.map((r) => r.kind)).toEqual(["out", "tool"]);
    expect(got[0]).toMatchObject({ usage: { in: 100, out: 57 } });
  });

  // дизайн, «Входящее»: служебные вставки харнеса — не реплики — чьё: код
  it("служебные вставки харнеса во вводе записями не становятся; вывод локальной команды — запись ответа без модели", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    const said = (uuid: string, content: string) => ({ type: "user", uuid, message: { role: "user", content } });
    proc.send(said("c1", "<command-name>/cost</command-name>\n<command-message>cost</command-message>"));
    proc.send(said("c2", "<local-command-stdout>Total cost: $0.12</local-command-stdout>"));
    proc.send(said("c3", "<task-notification>\n<task-id>b1</task-id>\n<status>completed</status>\n<summary>сборка прошла</summary>\n</task-notification>"));
    proc.send(said("c4", "[Request interrupted by user]"));
    proc.send(said("c5", "<system-reminder>\nпамять обновлена\n</system-reminder>"));
    // реплика без вставки — запись входящего: фильтр не съедает слова
    proc.send(said("p1", "обычные слова"));
    await proc.settle();
    const got = talk(st);
    expect(got.map((r) => r.kind)).toEqual(["out", "in"]);
    expect(got[0]).toMatchObject({ kind: "out", harness: "claude", parts: [{ t: "text", text: "Total cost: $0.12" }] });
    expect("model" in got[0]!).toBe(false);
    expect(got[1]).toMatchObject({ kind: "in", id: "p1", text: "обычные слова" });
  });
});

describe("лента: шов истории и живого", () => {
  const CS = "site@laptop";
  const PULT = "pult~yuri@example.com";
  const watch = async (s: Stand, after?: number) => (await s.request("session.watch", { to: CS, ...(after === undefined ? {} : { after }) }, PULT)).result as { seq: number; events?: FeedEvent[]; gap?: boolean; live?: Live[] };
  /** Результат инструмента: запись разговора сразу, без придержки. */
  const result = (n: number) => ({ type: "user", uuid: `u${n}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: `toolu_${n}`, content: `итог ${n}` }] } });

  // эталон 26 дизайна — чьё: код — зритель дочитывает пропущенное по номеру
  it("в разговоре 47 записей, зритель называет место 40: в ответе записи 41…47 по порядку, дальше новые идут кадрами ленты", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    for (let n = 1; n <= 47; n++) proc.send(result(n));
    await proc.settle();
    expect(talk(st)).toHaveLength(47);
    const r = await watch(st, 40);
    expect(r.seq).toBe(47);
    expect(r.gap).toBeUndefined();
    expect((r.events as TalkRecord[]).map((e) => e.seq)).toEqual([41, 42, 43, 44, 45, 46, 47]);
    proc.send(result(48));
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    const frames = st.link.of("session.events");
    expect(frames).toHaveLength(1);
    expect(frames[0]).toMatchObject({ to: [PULT], callsign: CS, seq: 48 });
    expect((frames[0]!.events as TalkRecord[]).map((e) => [e.seq, e.kind])).toEqual([[48, "tool"]]);
  });

  // дизайн, «Подписка»: место записи переживает подмену Host — чьё: код — файл разговора на машине — источник
  it("после нового Host подписка продолжается с места: записи после него — из файла разговора, разговор у харнеса заново не читается", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await say(st, "раз");
    await st.turn(CS, reply(st, 1));
    const home = st.home, holders = st.holders;
    await st.kernel.shutdown("подмена");
    const next = await stand({ home, holders, modules: [chat()] });
    st = next;
    await until(() => next.kernel.sessions.get(CS)?.state === "idle", "сессия поднята новым Host");
    const read = next.sdk.fnCalls.length;
    const r = await watch(next, 2);
    expect(r.seq).toBe(6);
    expect((r.events as TalkRecord[]).map((e) => [e.seq, e.kind])).toEqual([[3, "out"], [4, "tool"], [5, "out"], [6, "end"]]);
    expect(next.sdk.fnCalls.slice(read).map((c) => c.name)).not.toContain("getSessionMessages");
  });

  // дизайн, «Подписка»: живое — то, чего нет в записях — чьё: код
  it("новый зритель без места получает место последней записи, очередь ввода и идущие работы; записей прошлого — нет", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await say(st, "раз");
    await st.turn(CS);
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    const uuid = ((await st.request("message", { to: CS, text: "ещё" }, PULT)).result as { uuid: string }).uuid;
    proc.send({ type: "system", subtype: "task_started", task_id: "t1", description: "сборка", task_type: "local_bash", is_backgrounded: true });
    await proc.settle();
    expect(await watch(st)).toEqual({
      seq: 2,
      live: [{ t: "queue", id: uuid, status: "queued", from: PULT, text: "ещё", at: st.clock.now() }, { t: "task", id: "t1", title: "сборка", bg: true, at: st.clock.now() }],
    });
  });

  // гейт архитектора: очередь ввода сессии ведёт одно место — ядро Host; чьё: код — процесс переживает подмену Host, очистка разговора очередь не снимает
  it("очередь ввода — у ядра: после нового Host зритель видит ждущее сообщение и оно становится записью, когда ход его взял; очистка его не снимает", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    const uuid = ((await st.request("message", { to: CS, text: "ещё" }, PULT)).result as { uuid: string }).uuid;
    const at = st.clock.now();
    const home = st.home, holders = st.holders;
    await st.kernel.shutdown("подмена");
    const next = await stand({ home, holders, modules: [chat()] });
    st = next;
    await until(() => !!next.kernel.sessions.get(CS)?.live, "сессия поднята новым Host");
    const waiting = { t: "queue", id: uuid, status: "queued", from: PULT, text: "ещё", at };
    expect((await watch(next)).live).toEqual([waiting]);
    // процесс очистил разговор: отметка в разговоре есть, а сообщение по-прежнему ждёт хода
    const p = next.proc(CS);
    p.send({ type: "system", subtype: "init", session_id: "s-new", model: "claude-fable-5-2" });
    await p.settle();
    expect(talk(next).map((r) => (r.kind === "mark" ? r.what : r.kind))).toEqual(["clear"]);
    expect((await watch(next)).live).toEqual([waiting]);
    // ход взял сообщение, принятое прежним Host: оно становится записью и из очереди уходит
    p.send({ type: "assistant", uuid: "a1", user_message_uuids: [uuid], message: { id: "msg_1", model: "claude-fable-5-2", content: [{ type: "text", text: "взял" }] } });
    p.send({ type: "result", subtype: "success", result: "взял" });
    await p.settle();
    expect(talk(next).map((r) => [r.kind, r.kind === "in" ? r.id : ""])).toEqual([["mark", ""], ["in", uuid], ["out", ""], ["end", ""]]);
    expect((await watch(next)).live).toBeUndefined();
  });
});

describe("файл разговора и история флота", () => {
  const CS = "site@laptop";
  /** Пачка с концом хода из этого файла разговора ушла службе истории. */
  const shipped = (s: Stand, file: string) =>
    until(() => s.services.of("log.write").flatMap((f) => f.files as LogFile[]).some((f) => f.file === file && f.lines.some((l) => JSON.parse(l).kind === "end")), `${file} в истории`);

  // дизайн «Gemini во флоте»: «досылка на конце хода» — чьё: код — читатель истории и перевод на другой харнес не ждут такта отправки
  it("конец хода запускает досылку журнала сразу, не дожидаясь такта отправки", async () => {
    const s = await stand({ modules: [chat(), machine()] });
    st = s;
    await s.open("site");
    await say(s, "раз");
    // часы стенда стоят: такт отправки не настаёт, досылку запускает только конец хода
    await s.turn(CS, reply(s, 1));
    await shipped(s, "talk-2026-10-30.jsonl");
  });

  // дизайн «Где хранить историю флота»: записи новее ночной копии базы досылаются с машин — файл лежит ещё трое суток после своего дня
  it("файл разговора, ушедший в историю целиком, лежит на машине трое суток после своего дня и убран на четвёртые", async () => {
    const s = await stand({ modules: [chat(), machine({ metricsMs: 7 * 24 * 3_600_000 })] });
    st = s;
    await s.open("site");
    const files = () => readdirSync(join(s.home, "journal")).flatMap((f) => TALK_FILE.exec(f)?.[1] ?? []).sort();
    // часы стенда — 30 окт. 14:00 UTC
    const days = ["2026-10-30", "2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"];
    const left: string[][] = [];
    for (const day of days) {
      if (day !== days[0]) s.clock.advance(24 * 3_600_000);
      await say(s, day);
      await s.turn(CS);
      await shipped(s, `talk-${day}.jsonl`);
      // отправка кончилась уборкой — такт поставлен снова
      await until(() => s.clock.pending().includes(SHIP_MS), "отправка журнала кончилась");
      left.push(files());
    }
    expect(left[3]).toEqual(days.slice(0, 4));
    expect(left[4]).toEqual(days.slice(1));
  });

  // чьё: факт — 23 дек. 2026: новые службы не берут журнал у прежнего Host, а машина отстаёт от выкладки на часы и дни
  it("служба неделю не принимает журнал и разговор: на машине лежит всё, зритель получает ленту с машины; приняла — в истории каждая запись", async () => {
    const s = await stand({ modules: [chat(), machine({ metricsMs: 30 * 24 * 3_600_000 })] });
    st = s;
    await s.open("site");
    const files = () => readdirSync(join(s.home, "journal")).flatMap((f) => TALK_FILE.exec(f)?.[1] ?? []).sort();
    const days = Array.from({ length: 8 }, (_, i) => new Date(Date.UTC(2026, 9, 30 + i)).toISOString().slice(0, 10));
    await say(s, days[0]!);
    await s.turn(CS);
    await until(() => s.services.of("log.write").length > 0 && s.clock.pending().includes(SHIP_MS), "первый день в истории");
    const before = s.services.of("log.write").length;
    let shut = true;
    s.services.handlers["log.write"] = () => { if (shut) throw Object.assign(new Error("files: Invalid input"), { word: "bad_input" }); return {}; };
    for (const day of days.slice(1)) {
      s.clock.advance(24 * 3_600_000);
      await say(s, day);
      await s.turn(CS);
      await until(() => s.clock.pending().includes(SHIP_RETRY_MS), "отказ принят");
    }
    expect(files()).toEqual(days);
    const watched = await s.request("session.watch", { to: CS, after: 2 }) as unknown as { result: { events: Array<{ seq: number }> } };
    const all = talk(s).map((r) => r.seq);
    expect(watched.result.events.map((e) => e.seq)).toEqual(all.filter((n) => n > 2));
    shut = false;
    const refused = s.services.of("log.write").length;
    s.clock.advance(SHIP_RETRY_MS);
    await until(() => s.clock.pending().includes(SHIP_MS), "долг ушёл");
    const sent = [...s.services.of("log.write").slice(0, before), ...s.services.of("log.write").slice(refused)].flatMap((f) => f.files as LogFile[])
      .filter((f) => TALK_FILE.test(f.file)).flatMap((f) => f.lines.map((l) => JSON.parse(l).seq as number));
    expect(sent.sort((x, y) => x - y)).toEqual(all);
  });

  // дизайн «Gemini во флоте»: «вложение записи — картинка или результат больше пачки — ядро кладёт блоком под его хэшем рядом с файлом разговора;
  // в хранилище файлов блок несёт та же отправка машины перед строкой записи» — чьё: дизайн
  it("картинка результата инструмента и текст длиннее предела — вложениями: в записи имя, хэш, размер и начало текста; в хранилище они уходят раньше записи", async () => {
    const order: string[] = [];
    const stored = new Map<string, Buffer>();
    const srv: Server = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.push(c));
      req.on("end", () => {
        const hash = req.url!.split("/").pop()!;
        stored.set(hash, Buffer.concat(parts));
        order.push("put " + hash);
        res.writeHead(200).end();
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    try {
      const s = await stand({ modules: [chat(), machine()] });
      st = s;
      const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
      // служба файлов: ссылки на загрузку — только для содержимого, которого в хранилище нет
      s.services.handlers["files.put"] = (f) => ({ upload: Object.fromEntries((f.files as Array<{ hash: string }>).filter((x) => !stored.has(x.hash)).map((x) => [x.hash, `${url}/b/${x.hash}`])) });
      s.services.handlers["log.write"] = (f) => ((f.files as LogFile[]).some((x) => TALK_FILE.test(x.file)) && order.push("write"), {});
      await s.open("site");
      await say(s, "сними экран");
      const png = Buffer.from("не настоящая картинка, но байты те же");
      const long = "я".repeat(TEXT_MAX + 10);
      const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
      await s.turn(CS, [
        { type: "assistant", uuid: "a1", user_message_uuids: s.proc(CS).inputs.map((i) => i.uuid), message: { id: "msg_1", model: "claude-fable-5-2", content: [{ type: "tool_use", id: "t1", name: "Read", input: { file_path: "shot.png" } }, { type: "tool_use", id: "t2", name: "Bash", input: { command: "cat big.log" } }] } },
        { type: "user", uuid: "u1", message: { role: "user", content: [
          { type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "снимок" }, { type: "image", source: { type: "base64", media_type: "image/png", data: png.toString("base64") } }] },
          { type: "tool_result", tool_use_id: "t2", content: long },
        ] } },
      ]);
      const [shot, big] = talk(s).filter((r) => r.kind === "tool");
      expect(shot).toMatchObject({ id: "t1", text: "снимок", pics: [{ name: "image-2.png", hash: sha(png), size: png.length }] });
      expect(big).toMatchObject({ id: "t2", more: { name: "output.txt", hash: sha(Buffer.from(long)), size: Buffer.byteLength(long) } });
      expect((big as { text: string }).text).toBe(long.slice(0, TEXT_MAX));
      // запись с вложениями в истории — содержимое обоих уже в хранилище: загрузки шли раньше строки записи
      await shipped(s, "talk-2026-10-30.jsonl");
      expect(order.indexOf("put " + sha(png))).toBeGreaterThanOrEqual(0);
      expect(order.indexOf("put " + sha(Buffer.from(long)))).toBeGreaterThanOrEqual(0);
      expect(order.lastIndexOf("put " + sha(png))).toBeLessThan(order.indexOf("write"));
      expect(stored.get(sha(Buffer.from(long)))!.toString()).toBe(long);
      // ушедшее вложение на машине не лежит
      await until(() => s.clock.pending().includes(SHIP_MS), "отправка журнала кончилась");
      expect(existsSync(join(s.home, "journal", TALK_BLOBS)) ? readdirSync(join(s.home, "journal", TALK_BLOBS)) : []).toEqual([]);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });
});

// дизайн «Диск Host», блок «Разговор: файл — источник, индекс — производный»: эталоны «хвост», «счёт записей», «файла нет».
// Чтение записи идёт по указателю базы Host; указатель строится из файла дня и по нему же сверяется.
describe("индекс записей разговора", () => {
  const CS = "site@laptop";
  /** Файл дня разговора на машине: на стенде он один. */
  const dayFile = (s: Stand) => join(s.home, "journal", readdirSync(join(s.home, "journal")).find((f) => TALK_FILE.test(f))!);
  /** Один ход прошёл: в разговоре шесть записей. */
  const turned = async () => {
    const s = await stand({ modules: [chat()] });
    st = s;
    const { s: session } = await s.open("site");
    await say(s, "раз");
    await s.turn(CS, reply(s, 1));
    return { s, id: session.rec.talk!, serial: session.rec.serial };
  };
  /** Прежний Host ушёл; между ним и новым с файлами машины делают between. */
  const swap = async (s: Stand, between: () => void = () => {}) => {
    const home = s.home, holders = s.holders;
    await s.kernel.shutdown("подмена");
    between();
    const next = await stand({ home, holders, modules: [chat()] });
    st = next;
    await until(() => !!next.kernel.sessions.get(CS)?.live, "сессия поднята новым Host");
    return next;
  };

  // эталон (е): место и длина указателя — в байтах — чьё: тикет «индекс записей разговора в базе Host»
  it("запись с кириллицей читается по указателю: каждая запись файла — та же, что по месту в индексе", async () => {
    const { s, id } = await turned();
    const written = talk(s);
    // указатель сам показывает на свою запись: чтение по нему перестройкой индекса не подменяется
    const bytes = readFileSync(dayFile(s));
    expect(s.kernel.disk.ptrs(id, 0).map((p) => JSON.parse(bytes.toString("utf8", p.pos, p.pos + p.len)))).toEqual(written);
    expect(written.map((r) => s.kernel.talk.at(id, r.seq))).toEqual(written);
    expect(s.kernel.talk.after(id, 2)).toEqual(written.slice(2));
    expect(s.kernel.talk.find(id, (written[0] as { id: string }).id)).toBe(1);
  });

  // сверка чтения: прочитанное по указателю — не та запись — чьё: тикет
  it("указатель показывает не на свою запись: чужая не отдаётся, индекс файла строится заново", async () => {
    const { s, id } = await turned();
    const [one, two] = s.kernel.disk.ptrs(id, 0);
    s.kernel.disk.putPtr({ ...two!, seq: 1 });
    expect(s.kernel.talk.at(id, 1)).toMatchObject({ seq: 1, kind: "in", text: "раз" });
    expect(s.kernel.disk.ptr(id, 1)).toEqual(one);
  });

  // эталон (а) «хвост»: Host упал между записью в файл и указателем — чьё: тикет
  it("в файл дописаны записи без указателей: после старта чтение их находит, следующая запись получает следующий номер", async () => {
    const { s, id } = await turned();
    const end = talk(s)[5]!;
    const file = dayFile(s);
    const next = await swap(s, () => appendFileSync(file, [7, 8].map((seq) => JSON.stringify({ ...end, seq, text: `хвост ${seq}` }) + "\n").join("")));
    expect(next.kernel.talk.at(id, 8)).toMatchObject({ seq: 8, text: "хвост 8" });
    await say(next, "два");
    await next.turn(CS, reply(next, 2));
    expect(talk(next).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]);
    expect(next.kernel.talk.at(id, 9)).toMatchObject({ kind: "in", text: "два" });
  });

  // чьё: приёмка удаления фабрики 22 дек. — в файлах разговоров машин остались входящие вида ticket с полями ticket, on, key
  it("прежнее входящее вида ticket в файле разговора: зритель получает его как записано, среди соседних", async () => {
    const { s, id } = await turned();
    const old = { ...talk(s)[0]!, seq: 7, id: "old-1", from: ".factory", text: "Тикет site-7: место кончается", tag: { kind: "ticket", ticket: "site-7", on: "disk", key: "c:" } };
    const next = await swap(s, () => appendFileSync(dayFile(s), JSON.stringify(old) + "\n"));
    expect(next.kernel.talk.at(id, 7)).toEqual(old);
    const r = await next.request("session.watch", { to: CS, after: 5 });
    expect(r).toMatchObject({ ok: true, result: { seq: 7, events: [{ seq: 6, kind: "end" }, old] } });
  });

  // эталон (б): задача hostcore-talk-3 — оборванный хвост файла закрывается переводом строки — чьё: тикет
  it("файл кончается недописанной строкой: следующая запись к ней не приклеивается и читается", async () => {
    const { s, id } = await turned();
    const file = dayFile(s);
    const next = await swap(s, () => appendFileSync(file, `{"talk":"${id}","seq":7,"kind":"in","te`));
    await say(next, "два");
    await next.turn(CS, reply(next, 2));
    // обрывок записью не стал: его номер достался следующей
    expect(next.kernel.talk.at(id, 7)).toMatchObject({ kind: "in", text: "два" });
    expect(next.kernel.talk.after(id, 0)!.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  // эталон (в) «файла нет»: файл дня доставлен в историю и убран — чьё: тикет
  it("файл дня удалён: чтение отвечает «на машине нет», строк индекса этого файла не остаётся", async () => {
    const { s, id } = await turned();
    expect(s.kernel.disk.ptrs(id, 0).length).toBe(6);
    unlinkSync(dayFile(s));
    expect(s.kernel.talk.at(id, 3)).toBeUndefined();
    expect(s.kernel.talk.after(id, 0)).toBeNull();
    expect(s.kernel.disk.ptrs(id, 0)).toEqual([]);
    expect([...s.kernel.disk.talkFiles()]).toEqual([]);
  });

  // эталон (г) «счёт записей»: номер последней записи живёт в записи сессии — чьё: тикет
  it("файл дня удалён, Host новый: следующая запись получает следующий номер, а не первый", async () => {
    const { s, id } = await turned();
    const file = dayFile(s);
    const next = await swap(s, () => unlinkSync(file));
    await say(next, "два");
    await next.turn(CS, reply(next, 2));
    expect(talk(next).map((r) => [r.talk, r.seq])).toEqual([7, 8, 9, 10, 11, 12].map((seq) => [id, seq]));
  });

  // эталон (д): Host упал между записью входящего в файл и операцией базы — чьё: тикет pmx6r0757-65, пункт 5: достройка восстанавливает
  // только указатели; строку ввода снимает операция с курсором, когда кусок вывода придёт снова, — запись он узнает по источнику
  it("входящее, найденное в хвосте файла: достройка ставит указатель с источником записи, строку ввода не трогает", async () => {
    const { s, id, serial } = await turned();
    const first = talk(s)[0]!;
    s.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.kernel.sessions.get(CS)?.state === "busy", "ход идёт");
    const uuid = ((await s.request("message", { to: CS, text: "ещё" })).result as { uuid: string }).uuid;
    expect(s.kernel.disk.inputs(serial).map(([i]) => i)).toEqual([uuid]);
    const file = dayFile(s);
    const src = { start: 1_796_300_000_000, seq: 99, i: 0 };
    const next = await swap(s, () => appendFileSync(file, JSON.stringify({ ...first, seq: 7, id: uuid, text: "ещё", src }) + "\n"));
    expect(next.kernel.disk.inputs(serial).map(([i]) => i)).toEqual([uuid]);
    expect(next.kernel.talk.find(id, uuid)).toBe(7);
    expect(next.kernel.talk.from(id, src)).toMatchObject({ seq: 7, id: uuid });
    expect(next.kernel.talk.from(id, { ...src, i: 1 })).toBeUndefined();
    expect(next.kernel.sessions.get(CS)!.rec.seq).toBe(7);
  });
});

// чьё: тикет pmx6r0757-223 (hostcore-talk-4) — под хэшем лежит только целое содержимое
describe("вложение записи", () => {
  it("обрезанный файл под хэшем заменяется целым; обрывок оборванной записи под хэш не встаёт, повтор кладёт целое", () => {
    const home = mkdtempSync(join(tmpdir(), "sb2-talk-"));
    const disk = new Disk(join(home, "store"));
    const log = new TalkLog(join(home, "journal"), disk);
    const blobs = join(home, "journal", TALK_BLOBS);
    mkdirSync(blobs, { recursive: true });
    const body = Buffer.from("x".repeat(4096));
    const hash = createHash("sha256").update(body).digest("hex");
    // запись прежней сборки оборвалась посреди файла: под хэшем целого — обрезок
    writeFileSync(join(blobs, hash), body.subarray(0, 100));
    expect(log.blob(body)).toEqual({ hash, size: 4096 });
    expect(readFileSync(join(blobs, hash)).equals(body)).toBe(true);
    // запись оборвалась до переименования: обрывок лежит рядом, под хэшем ничего нет
    const next = Buffer.from("y".repeat(4096));
    const h2 = createHash("sha256").update(next).digest("hex");
    writeFileSync(join(blobs, `${h2}.part`), next.subarray(0, 100));
    expect(existsSync(join(blobs, h2))).toBe(false);
    log.blob(next);
    expect(readFileSync(join(blobs, h2)).equals(next)).toBe(true);
    expect(readdirSync(blobs).sort()).toEqual([hash, h2].sort());
    disk.close();
  });
});
