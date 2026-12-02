// Эталоны записи разговора: сообщения процесса сессии становятся записями одной формы с местами подряд в файле разговора журнала машины.
// Источник — дизайн «Gemini во флоте: один разговор, любые харнесы»: слово пользователя 2 дек. — «протокол записи истории универсальный с восстановлением».
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TALK_FILE, TalkRecord } from "@sb/protocol";
import type { HostApi, Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine, SHIP_MS, SHIP_RETRY_MS } from "../src/modules/machine/machine.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

/** Записи файла разговора машины, по порядку записи; каждая строка обязана пройти схему договора. */
const talk = (s: Stand): TalkRecord[] => {
  const dir = join(s.home, "journal");
  return readdirSync(dir).filter((f) => TALK_FILE.test(f)).sort().flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => TalkRecord.parse(JSON.parse(l))));
};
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
    // ответ: род действия и вход в общих полях; токены одного вызова модели записаны один раз, срок кэша — как назвал провайдер
    expect(got[1]).toMatchObject({ kind: "out", harness: "claude", model: "claude-fable-5-2", project: "web", parts: [{ t: "think", text: "нужна одна команда" }], usage: { in: 100, out: 20, cached: 5, written: 7, ttl: 3600 } });
    expect(got[2]).toMatchObject({ kind: "out", parts: [{ t: "call", id: "toolu_1", tool: "Bash", kind: "command", input: { command: "echo fleet", description: "проба" } }] });
    expect("usage" in got[2]!).toBe(false);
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
    const called = (account: string) => host.session("site@laptop")!.called({ account, status: 200 });
    const answer = (n: number) => st!.proc("site@laptop").send({ type: "assistant", uuid: `a${n}`, message: { id: `msg_${n}`, model: "claude-fable-5-2", content: [{ type: "text", text: `ответ ${n}` }] } });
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
    st.kernel.disk.saveRecords(recs);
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
    expect(talk(st).map((r) => [r.kind, r.kind === "mark" ? r.what : "", r.kind === "mark" ? r.text : ""])).toEqual([["mark", "compact", "Summary:\nговорили о шапке сайта"], ["end", "", ""]]);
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

  // эталон 4 дизайна: «отправка с места остановки» — чьё: слово пользователя 15 нояб. — «вся история в ClickHouse»; код — так едет журнал
  it("файл разговора едет в историю отправкой журнала: история отказала — записи ждут в файле, сессия работает; приняла — каждая запись один раз", async () => {
    const s = await stand({ modules: [chat(), machine()] });
    st = s;
    const sent = () => s.services.of("log.write").filter((f) => TALK_FILE.test(String(f.file)));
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
      if (TALK_FILE.test(String(f.file))) for (const l of f.lines as string[]) rows.set(`${JSON.parse(l).talk}|${JSON.parse(l).seq}`, l);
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
});
