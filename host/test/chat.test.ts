import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat, type ChatApi, WINDOW_MS } from "../src/modules/chat/chat.ts";
import { crashed, FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
/** прежний Host после подмены: держатели у него общие с новым, останавливается вторым */
let old: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  await old?.stop();
  st = old = undefined;
});

const PULT = "pult~yuri@example.com";
const PHONE = "phone~yuri@example.com";
const ANYA = "pult~anya@example.com";
/** С сессией site работает человек — отметка её записи. */
const human = () => !!st!.kernel.sessions.get("site@laptop")!.rec.spec.human;
/** Печать ответа: живой кусок ленты. */
const word = (text: string, parent: string | null = null) => ({ type: "stream_event", parent_tool_use_id: parent, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } } });

describe("chat", () => {
  it("сообщение человека идёт как есть, сообщение сессии — одним тегом с отправителем и видом", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    expect((await st.request("message", { to: "site@laptop", text: "привет" }, PULT)).ok).toBe(true);
    expect((await st.request("message", { to: "site@laptop", text: "я закончила" }, "docs@server")).ok).toBe(true);
    await until(() => proc.inputs.length === 2, "ввод");
    expect(proc.inputs[0]!.message.content).toBe("привет");
    expect(proc.inputs[1]!.message.content).toBe('<fleet from="docs@server" kind="message">\nя закончила\n</fleet>');
  });

  // чьё: решение code-front и условия code-trim 23 дек. (w797) — ответ на отправку потерялся, а сообщение дошло: повтор с тем же номером второго не даёт
  it("повтор с тем же номером — тот же ответ и одна запись: до того, как ход взял сообщение, после и после подмены Host", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site"), uuid = "8b0c2f1e-6c1d-4f4e-9a53-0d6a3c1e5b77", later = "1f3a9c52-77d0-4b0e-8f1a-2b9d4e6c8a10";
    const say = async (text: string, id: string, from = PULT) => st!.request("message", { to: "site@laptop", text, uuid: id }, from);
    const words = () => st!.talk().filter((r) => r.kind === "in").map((r) => (r as { text: string }).text);
    expect((await say("работай", uuid)).result).toEqual({ queued: false, uuid });
    // сообщение ещё в очереди ввода
    expect((await say("работай", uuid)).result).toEqual({ queued: false, uuid });
    await until(() => proc.inputs.length === 1, "сообщение во вводе");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    proc.send({ type: "assistant", uuid: "a0", user_message_uuids: [proc.inputs[0]!.uuid], message: { content: [] } });
    await until(() => s.state === "busy" && words().length === 1, "ход взял сообщение");
    expect((await say("работай", uuid)).result).toEqual({ queued: false, uuid });
    // следующее ждёт конца хода и переживает подмену Host в очереди, первое — записью
    expect((await say("потом", later)).result).toEqual({ queued: true, uuid: later });
    const { home, holders } = st;
    old = st;
    await st.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [chat()] });
    const again = st.kernel.sessions.get("site@laptop")!;
    await until(() => again.launched === "attach", "подключение к процессу");
    // с телефона того же человека — тоже он; тот же номер от другого человека или сессии — отказ
    expect((await say("работай", uuid, PHONE)).result).toEqual({ queued: false, uuid });
    expect((await say("потом", later)).result).toMatchObject({ uuid: later });
    expect([await say("чужое", uuid, ANYA), await say("чужое", later, "docs@server")].map((r) => r.error)).toEqual(["not_owner", "not_owner"]);
    // одинаковый текст с новым номером — новое сообщение
    expect((await say("потом", "0a4d7e90-1b2c-4d3e-8f50-617283940a5b")).ok).toBe(true);
    // в разговоре и в очереди вместе: каждое — один раз
    const { live = [] } = (await st.request("session.watch", { to: "site@laptop" }, PULT)).result as { live?: { text?: string }[] };
    const all = [...words(), ...live.map((q) => q.text)];
    expect([all.filter((x) => x === "работай").length, all.filter((x) => x === "потом").length]).toEqual([1, 2]);
  });

  // чьё: условие code-trim 23 дек. (w797) — ход взял сообщение, а записи ещё нет: повтор и в этот миг не второй
  it("повторы на каждом шаге, пока ход берёт сообщение, — одно сообщение: из очереди в запись оно переходит без промежутка", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site"), uuid = "8b0c2f1e-6c1d-4f4e-9a53-0d6a3c1e5b77", said: unknown[] = [];
    const say = () => st!.request("message", { to: "site@laptop", text: "работай", uuid }, PULT).then((r) => said.push(r.ok));
    const records = () => st!.talk().filter((r) => r.kind === "in").length;
    await say();
    await until(() => proc.inputs.length === 1, "сообщение во вводе");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    proc.send({ type: "assistant", uuid: "a0", user_message_uuids: [proc.inputs[0]!.uuid], message: { content: [] } });
    const all: Promise<unknown>[] = [];
    let before = 0;
    for (; !records(); before++) (all.push(say()), await new Promise((r) => setImmediate(r)));
    all.push(say());
    await Promise.all(all);
    expect(before).toBeGreaterThan(0);
    expect(said.every(Boolean)).toBe(true);
    await until(() => st!.kernel.sessions.get("site@laptop")!.state === "busy", "ход идёт");
    const { live = [] } = (await st.request("session.watch", { to: "site@laptop" }, PULT)).result as { live?: { t: string }[] };
    expect([records(), proc.inputs.length, live.filter((l) => l.t === "queue").length]).toEqual([1, 1, 0]);
  });

  // чьё: совет prod49 (17 дек.), находка Neon — конец хода, пришедший новому Host до готовности, шёл переходом «стартует → свободна»:
  // ни времени ответа, ни непрочитанного, ни итога
  it("ход кончился, пока Host лежал: новый Host по концу хода из буфера держателя пишет итог, непрочитанное и время ответа", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await st.request("message", { to: "site@laptop", text: "работай" }, PULT);
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "ход идёт");
    const { home, holders } = st;
    old = st;
    await st.kernel.shutdown("подмена");
    // Host лежит: процесс отвечает и кончает ход — куски ждут у держателя
    proc.send({ type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "сделано" }] } });
    proc.play("tool", (m: any) => m.type === "result", { result: "сделано", user_message_uuids: proc.inputs.map((i) => i.uuid) });
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "idle");
    st = await stand({ home, holders, modules: [chat()] });
    const again = st.kernel.sessions.get("site@laptop")!;
    await until(() => again.launched === "attach" && again.state === "idle", "подключение к процессу");
    expect(st.talk().at(-1)).toMatchObject({ kind: "end", text: "сделано" });
    expect(again.rec.last).toBeDefined();
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ state: "idle", result: "сделано", unread: ["~yuri@example.com"] });
  });

  // чьё: совет prod50 (17 дек.) — «ответила ли модель» и текст конца хода жили в памяти Host: подмена между ответом и концом хода их теряла
  it("модель ответила, Host подменён, ход кончился с пустым итогом: ход остаётся отвеченным — время ответа и непрочитанное есть", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await st.request("message", { to: "site@laptop", text: "работай" }, PULT);
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "ход идёт");
    proc.send({ type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "сделано" }] } });
    await proc.settle();
    const { home, holders } = st;
    old = st;
    await st.kernel.shutdown("подмена");
    proc.play("tool", (m: any) => m.type === "result", { result: "", user_message_uuids: proc.inputs.map((i) => i.uuid) });
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "idle");
    st = await stand({ home, holders, modules: [chat()] });
    const again = st.kernel.sessions.get("site@laptop")!;
    await until(() => again.launched === "attach" && again.state === "idle", "подключение к процессу");
    expect(again.rec.last).toBeDefined();
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ state: "idle", unread: ["~yuri@example.com"] });
  });

  it("итог хода принят прежним Host, «свободна» пришла новому: итог и непрочитанное пишет новый Host", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await st.request("message", { to: "site@laptop", text: "работай" }, PULT);
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "ход идёт");
    proc.send({ type: "assistant", uuid: "a1", message: { content: [{ type: "text", text: "сделано" }] } });
    proc.play("tool", (m: any) => m.type === "result", { result: "сделано", user_message_uuids: proc.inputs.map((i) => i.uuid) });
    await until(() => st!.talk().some((r) => r.kind === "end"), "конец хода записан прежним Host");
    const { home, holders } = st;
    old = st;
    await st.kernel.shutdown("подмена");
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "idle");
    st = await stand({ home, holders, modules: [chat()] });
    const again = st.kernel.sessions.get("site@laptop")!;
    await until(() => again.launched === "attach" && again.state === "idle", "подключение к процессу");
    expect(again.rec.last).toBeDefined();
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ state: "idle", result: "сделано", unread: ["~yuri@example.com"] });
  });

  // чьё: совет prod51 (17 дек.), находки Fable и Neon — текст конца хода, не дождавшегося «свободна», оставался в хранилище и уходил итогом другого хода
  it("итог хода записан, процесс умер до «свободна»: следующему ходу без итога текст прежнего не достаётся", async () => {
    st = await stand({ modules: [chat()] });
    const { proc, s } = await st.open("site");
    await st.request("message", { to: "site@laptop", text: "работай" }, PULT);
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "ход идёт");
    proc.play("tool", (m: any) => m.type === "result", { result: "первый", user_message_uuids: proc.inputs.map((i) => i.uuid) });
    await until(() => st!.talk().some((r) => r.kind === "end"), "конец хода записан");
    // процесс умер, не назвав «свободна»: один подъём на том же разговоре
    proc.exit(1, "упал");
    await until(() => st!.proc("site@laptop") !== proc && s.state === "idle", "поднята заново");
    const next = st.proc("site@laptop");
    next.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running");
    await until(() => s.state === "busy", "второй ход идёт");
    next.send({ type: "assistant", uuid: "a2", message: { content: [{ type: "text", text: "второй" }] } });
    next.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "idle");
    await until(() => s.state === "idle", "второй ход кончился");
    expect((st.link.rows("site@laptop").at(-1)!.row as any).result).toBeUndefined();
  });

  it("ход на 1 000 событий даёт ровно 2 изменения состояния в строке", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("message", { to: "site@laptop", text: "работай" });
    const before = st.link.rows("site@laptop").length;
    const events = Array.from({ length: 1000 }, (_, i) => ({ type: "assistant", uuid: `u${i}`, message: { content: [{ type: "text", text: `шаг ${i}` }] } }));
    await st.turn("site@laptop", events, "сделано");
    await st.proc("site@laptop").settle();
    const rows = st.link.rows("site@laptop").slice(before);
    // правка записи (отметка «с человеком» по сообщению человека) даёт свою строку с тем же состоянием: изменений состояния два
    expect(rows.map((f) => (f.row as any).state).filter((x, i, l) => x !== l[i - 1])).toEqual(["busy", "idle"]);
    expect(rows.findLast((f) => (f.row as any).result)!.row).toMatchObject({ result: "сделано", unread: ["~yuri@example.com"] });
  });

  it("лента: события пачкой только тем, кто смотрит; зритель ушёл — лента не идёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    expect(await st.request("session.watch", { to: "site@laptop" }, PULT)).toMatchObject({ ok: true, result: { seq: expect.any(Number) } });
    proc.send(word("раз"));
    proc.send(word("два"));
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    const f = st.link.of("session.events")[0]!;
    expect(f).toMatchObject({ to: [PULT], callsign: "site@laptop" });
    expect((f.events as any[]).map((e) => e.text)).toEqual(["раз", "два"]);
    st.link.deliver({ type: "watcher.gone", from: PULT });
    const n = st.link.of("session.events").length;
    proc.send(word("три"));
    await proc.settle();
    st.clock.advance(WINDOW_MS);
    expect(st.link.of("session.events")).toHaveLength(n);
  });

  it("«прочитано» с одного устройства снимает пометку у человека; чужая пометка остаётся", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("message", { to: "site@laptop", text: "раз" }, PULT);
    await st.request("message", { to: "site@laptop", text: "два" }, ANYA);
    await st.turn("site@laptop");
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ unread: ["~yuri@example.com", "~anya@example.com"] });
    expect((await st.request("session.read", { to: "site@laptop" }, PHONE)).ok).toBe(true);
    expect((st.link.rows("site@laptop").at(-1)!.row as any).unread).toEqual(["~anya@example.com"]);
  });

  it("кто смотрит сессию в конце хода, тому непрочитанное не ставится", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("message", { to: "site@laptop", text: "раз" }, PULT);
    await st.request("session.watch", { to: "site@laptop" }, PHONE);
    await st.turn("site@laptop");
    expect((st.link.rows("site@laptop").at(-1)!.row as any).unread).toEqual([]);
  });

  it("вопрос живёт в строке сессии; человека зовут одним reach.send; два ответа — второй already_answered", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    await st.request("message", { to: "site@laptop", text: "выкладывай" }, PULT);
    const input = { questions: [{ question: "Какую ветку выкладывать?", options: [{ label: "main" }, { label: "release" }] }] };
    const asked = proc.ask("AskUserQuestion", input, "q-9");
    await until(() => (st!.link.rows("site@laptop").at(-1)!.row as any).ask, "вопрос в строке");
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ ask: { id: "q-9", kind: "question", text: "Какую ветку выкладывать?", options: [{ label: "main" }, { label: "release" }] } });
    await until(() => st!.services.of("reach.send").length === 1, "reach.send");
    expect(st.services.of("reach.send")[0]).toMatchObject({ to: "~yuri@example.com", kind: "ask", callsign: "site@laptop", text: "Какую ветку выкладывать?" });
    const first = await st.request("answer", { to: "site@laptop", ask: "q-9", answer: "main" }, PHONE);
    const second = await st.request("answer", { to: "site@laptop", ask: "q-9", answer: "release" }, PULT);
    expect(first.ok).toBe(true);
    expect(second).toMatchObject({ ok: false, error: "already_answered" });
    expect(await asked).toEqual({ behavior: "allow", updatedInput: { ...input, answers: { "Какую ветку выкладывать?": "main" } } });
    expect((st.link.rows("site@laptop").at(-1)!.row as any).ask).toBeNull();
    expect(await st.request("answer", { to: "site@laptop", ask: "q-0", answer: "x" }, PULT)).toMatchObject({ ok: false, error: "unknown_question" });
    expect(st.services.of("reach.send")).toHaveLength(1);
  });

  it("режим «разрешено всё» инструмент разрешает сам; режим ask — разрешение решает только человек", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    expect(await proc.ask("Bash", { command: "ls" })).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
    const { proc: careful } = await st.open("careful", { mode: "ask" });
    const asked = careful.ask("Bash", { command: "rm -rf x" }, "p-1");
    await until(() => (st!.link.rows("careful@laptop").at(-1)!.row as any).ask, "разрешение в строке");
    expect(await st.request("answer", { to: "careful@laptop", ask: "p-1", answer: "allow" }, "docs@server")).toMatchObject({ ok: false, error: "not_client" });
    expect((await st.request("answer", { to: "careful@laptop", ask: "p-1", answer: { action: "deny", message: "не надо" } }, PULT)).ok).toBe(true);
    expect(await asked).toMatchObject({ behavior: "deny", message: expect.stringContaining("не надо") });
  });

  // чьё: код — «кнопки — только там, где одно нажатие и есть весь ответ»: у выбора нескольких первое нажатие стало бы всем ответом
  it("выбор нескольких: человека зовут без кнопок, варианты — в строке сессии", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    void proc.ask("AskUserQuestion", { questions: [{ question: "Что проверить?", multiSelect: true, options: [{ label: "тесты" }, { label: "линтер" }] }] }, "q-9");
    await until(() => st!.services.of("reach.send").length === 1, "reach.send");
    expect(st.services.of("reach.send")[0]).toMatchObject({ kind: "ask", ask: "q-9", text: "Что проверить?" });
    expect(st.services.of("reach.send")[0]).not.toHaveProperty("options");
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ ask: { id: "q-9", multi: true, options: [{ label: "тесты" }, { label: "линтер" }] } });
  });

  it("конец хода: один reach.send тому, кто дал задачу", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("message", { to: "site@laptop", text: "работай" }, PULT);
    await st.turn("site@laptop", [], "готово: 3 файла");
    await until(() => st!.services.of("reach.send").length === 1, "reach.send");
    expect(st.services.of("reach.send")[0]).toMatchObject({ to: "~yuri@example.com", kind: "done", text: "готово: 3 файла", callsign: "site@laptop" });
  });

  // чьё: слово пользователя 30 нояб. (дизайн «Документ — один файл»: закреплённое меняется «только по моему слову» — слово берётся
  // из самого сообщения человека, взятого в ход, а не со слов модели)
  it("word: сообщение человека, взятое в ход, — его автор и слова; ход, начатый не человеком, — null; сообщение человека посреди хода, взятое в него, — отдаётся", async () => {
    const m = chat();
    st = await stand({ modules: [m] });
    const api = m.api as ChatApi;
    const CS = "site@laptop";
    const { s, proc } = await st.open("site");
    /** Ход взял n-е сообщение ввода: процесс назвал его номер на ответе модели, как настоящий SDK; ход идёт дальше. */
    const take = async (n: number) => {
      await until(() => proc.inputs.length === n + 1, "сообщение во вводе");
      if (s.state !== "busy") {
        proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
        await until(() => s.state === "busy", "ход идёт");
      }
      proc.send({ type: "assistant", uuid: `a${n}`, user_message_uuids: [proc.inputs[n]!.uuid], message: { content: [] } });
      await proc.settle();
    };
    const end = async () => {
      proc.send({ type: "result", subtype: "success", result: "готово", session_id: "s" });
      proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
      await until(() => s.state === "idle", "ход кончился");
    };
    expect(api.word(CS)).toBeNull();

    // ход начал человек: его слова — дословно
    await st.request("message", { to: CS, text: "Хвост боя — 3 с, поправь." }, PULT);
    expect(api.word(CS)).toBeNull();
    await take(0);
    expect(api.word(CS)).toEqual({ who: PULT, words: "Хвост боя — 3 с, поправь.", id: expect.any(String) });
    await end();

    // ход начала сессия: слова человека в нём нет
    await st.request("message", { to: CS, text: "поправь закреплённое" }, "docs@server");
    await take(1);
    expect(api.word(CS)).toBeNull();

    // посреди этого хода пишет человек: пока ход его не взял — null, взял — его слова
    await st.request("message", { to: CS, text: "да, хвост — 3 с" }, ANYA);
    await st.settle(CS);
    expect(api.word(CS)).toBeNull();
    await take(2);
    expect(api.word(CS)).toEqual({ who: ANYA, words: "да, хвост — 3 с", id: expect.any(String) });

    // в том же ходе сессия спросила: ответ человека позже его сообщения — слово это ответ; ответ сессии-родителя словом человека не становится
    const asks = async (id: string, by: string) => {
      void proc.ask("AskUserQuestion", { questions: [{ question: "Закрепить?", options: [{ label: "Да" }] }] }, id);
      await until(() => !!(s.row() as { ask?: unknown }).ask, "вопрос в строке");
      expect((await st!.request("answer", { to: CS, ask: id, answer: "Да" }, by)).ok).toBe(true);
    };
    await asks("q-1", PULT);
    expect(api.word(CS)).toEqual({ who: PULT, words: "Закрепить? → Да", id: "q-1" });
    await asks("q-2", "lead@server");
    expect(api.word(CS)).toMatchObject({ id: "q-1" });
    await end();
  });

  // чьё: тикет «слово человека не переживает свой ход» (совет группы «модули Host Б»): процесс вышел посреди хода — записи конца хода нет,
  // следующий ход не считается ходом человека с прежними словами
  // чьё: дизайн «сдача и закрытие сессии», секция «Сессия с человеком» (слово владельца 12 дек.), эталон 3
  // чьё: слово владельца — «пользователь может войти в сессию, написать ей что-то, и она должна стать пользовательской»: копии он не писал
  it("копия и копия на другом харнесе сессии «с человеком» открываются без отметки", async () => {
    st = await stand({ modules: [chat()] });
    const CS = "site@laptop";
    await st.open("site");
    expect(await st.request("session.update", { to: CS, patch: { human: "~yuri@example.com" } }, PULT)).toMatchObject({ ok: true });
    for (const [name, other] of [["copy", {}], ["other", { key: "gemini", model: "gemini-4-neon-low" }]] as const) {
      expect(await st.request("session.open", { to: "@laptop", spec: { name, ...other }, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
    }
    expect([CS, "copy@laptop", "other@laptop"].map((cs) => st!.kernel.sessions.get(cs)!.rec.spec.human)).toEqual(["~yuri@example.com", undefined, undefined]);
  });

  it("эталон 3 · рабочей сессии пишет человек, затем сосед, затем сессия по слову «дальше сама» снимает отметку: с человеком — да · да · нет; слова человека в ходе соседа нет", async () => {
    const m = chat();
    st = await stand({ modules: [m] });
    const api = m.api as ChatApi;
    const CS = "site@laptop";
    const { s, proc } = await st.open("site");
    await st.request("message", { to: CS, text: "закреплённое правь: хвост — 3 с" }, PULT);
    await until(() => proc.inputs.length === 1, "сообщение во вводе");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    proc.send({ type: "assistant", uuid: "a0", user_message_uuids: [proc.inputs[0]!.uuid], message: { content: [] } });
    await until(() => api.word(CS) !== null, "ход взял сообщение человека");
    await until(() => human(), "отметка «с человеком» стоит");
    expect(s.rec.spec.human).toBe("~yuri@example.com");
    proc.exit(1, "упал");
    await until(() => st!.holders.spawns.filter((x) => x.id === CS).length === 2 && s.state === "idle", "процесс поднят");
    const next = st.proc(CS);
    await st.request("message", { to: CS, text: "тикет: поправь закреплённое" }, "docs@server");
    // перед ним во вводе — весть о смерти прежнего процесса
    await until(() => next.inputs.length === 2, "сообщение сессии во вводе");
    next.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    next.send({ type: "assistant", uuid: "b0", user_message_uuids: next.inputs.map((i) => i.uuid), message: { content: [] } });
    await until(() => st!.talk().some((r) => r.kind === "in" && r.from === "docs@server"), "ход взял сообщение сессии");
    expect(api.word(CS)).toBeNull();
    expect(human()).toBe(true);
    expect(await st.request("session.update", { to: CS, patch: { human: null } }, CS)).toMatchObject({ ok: true, result: { now: ["human"], later: [] } });
    expect(human()).toBe(false);
    expect(s.rec.spec.human).toBeUndefined();
  });

  // чьё: тот же тикет: слова человека — из записи входящего, которую несёт ядро; подмену Host они переживают вместе с очередью ввода
  it("сообщение человека принято, Host подменён, ход его взял: слово человека несёт его слова", async () => {
    const CS = "site@laptop";
    const first = await stand({ modules: [chat()] });
    const { proc } = await first.open("site");
    await first.request("message", { to: CS, text: "да, хвост — 3 с" }, PULT);
    await until(() => proc.inputs.length === 1, "сообщение во вводе");
    // обрыв — после того как держатель получил подтверждения: неподтверждённое он отдал бы новому хозяину заново
    await until(() => proc.buffered === 0, "вывод подтверждён хозяином");
    const m = chat();
    st = await crashed(first, { modules: [m] });
    old = first;
    const api = m.api as ChatApi;
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "idle", "сессия подхвачена новым Host");
    expect(api.word(CS)).toBeNull();
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    proc.send({ type: "assistant", uuid: "a0", user_message_uuids: [proc.inputs[0]!.uuid], message: { content: [] } });
    await until(() => api.word(CS) !== null, "ход взял сообщение человека");
    expect(api.word(CS)).toEqual({ who: PULT, words: "да, хвост — 3 с", id: expect.any(String) });
    expect(human()).toBe(true);
  });

  // чьё: тикет hostb-chat-6 (совет группы «модули Host Б»): кто начал ход и слово человека — из поля хода ядра и записей разговора, а не из памяти модуля
  for (const [name, starter] of [["человек", PULT], ["тикет", "docs@server"]] as const) {
    it(`ход начал ${name}, человек дописал посреди хода, Host подменён посреди хода: сессия с человеком, слово — второе сообщение`, async () => {
      const CS = "site@laptop";
      const first = await stand({ modules: [chat()] });
      const { s: was, proc } = await first.open("site");
      const take = (n: number) => proc.send({ type: "assistant", uuid: `a${n}`, user_message_uuids: [proc.inputs[n]!.uuid], message: { content: [] } });
      await first.request("message", { to: CS, text: "поправь шапку" }, starter);
      await until(() => proc.inputs.length === 1, "первое сообщение во вводе");
      proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
      take(0);
      await until(() => was.rec.turn !== undefined, "ход начат");
      await first.request("message", { to: CS, text: "да, хвост — 3 с" }, ANYA);
      await until(() => proc.inputs.length === 2, "второе сообщение во вводе");
      take(1);
      await until(() => first.talk().filter((r) => r.kind === "in").length === 2, "ход взял второе сообщение");
      // обрыв — после того как держатель получил подтверждения: неподтверждённое он отдал бы новому хозяину заново
      await until(() => proc.buffered === 0, "вывод подтверждён хозяином");
      const m = chat();
      st = await crashed(first, { modules: [m] });
      old = first;
      const api = m.api as ChatApi;
      await until(() => st!.kernel.sessions.get(CS)?.state === "busy", "подключение застало ход");
      expect(human()).toBe(true);
      expect(api.word(CS)).toEqual({ who: ANYA, words: "да, хвост — 3 с", id: expect.any(String) });
    });
  }

  // чьё: приёмка hostb-chat-6: после подмены Host память модуля пуста, а ход идёт — дописанное человеком не первое сообщение хода
  it("ход начал тикет, Host подменён посреди хода, человек дописал после подмены: ход кончился — сессия с человеком", async () => {
    const CS = "site@laptop";
    const first = await stand({ modules: [chat()] });
    const { s: was, proc } = await first.open("site");
    const take = (n: number) => proc.send({ type: "assistant", uuid: `a${n}`, user_message_uuids: [proc.inputs[n]!.uuid], message: { content: [] } });
    await first.request("message", { to: CS, text: "поправь шапку" }, "docs@server");
    await until(() => proc.inputs.length === 1, "первое сообщение во вводе");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    take(0);
    await until(() => was.rec.turn !== undefined, "ход начат");
    await until(() => proc.buffered === 0, "вывод подтверждён хозяином");
    const m = chat();
    st = await crashed(first, { modules: [m] });
    old = first;
    const api = m.api as ChatApi;
    const s = st.kernel.sessions.get(CS)!;
    await until(() => s.state === "busy", "подключение застало ход");
    await st.request("message", { to: CS, text: "да, хвост — 3 с" }, ANYA);
    await until(() => proc.inputs.length === 2, "второе сообщение во вводе");
    take(1);
    await until(() => api.word(CS) !== null, "ход взял сообщение человека");
    proc.send({ type: "result", subtype: "success", result: "готово", session_id: "s" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => s.state === "idle", "ход кончился");
    expect(human()).toBe(true);
  });

  it("у остановленной сессии сообщение — отказ stopped", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("session.stop", { to: "site@laptop" });
    expect(await st.request("message", { to: "site@laptop", text: "эй" })).toMatchObject({ ok: false, error: "stopped" });
  });
});

// Дизайн «Разговор голосом»: сказанное голосом уходит процессу тегом <voice>, лента и запись разговора несут слова и пометку voice,
// журнал — одна строка voice.turn на первое слово ответа.
describe("голос", () => {
  const CS = "site@laptop";
  /** Перебил на этих словах: кавычка, амперсанд и угловые скобки должны пройти туда и обратно без потерь. */
  const HEARD = '…слова с кавычкой " и <угловой скобкой> & амперсандом';
  const HEARD_ESC = "…слова с кавычкой &quot; и &lt;угловой скобкой&gt; &amp; амперсандом";
  const input = (st: Stand, n: number) => String(st.proc(CS).inputs[n]!.message.content);
  /** Своё сообщение в ленте зрителя — живой кусок очереди; пачка уходит через окно ленты. */
  const queued = async (st: Stand, uuid: string) => {
    await st.clock.due(WINDOW_MS);
    return st.link.of("session.events").flatMap((f) => f.events as any[]).find((e) => e.t === "queue" && e.id === uuid);
  };
  const turns = (st: Stand) => st.journal().filter((l) => l.msg === "voice.turn");
  /** Ход взял сообщение: процесс называет его номер на ответе модели, как настоящий SDK. */
  const take = (uuid: string) => ({ type: "assistant", uuid: `a-${uuid}`, user_message_uuids: [uuid], message: { content: [] } });
  /** Процесс шлёт события; барьер — ядро и модули их разобрали. */
  const emit = async (st: Stand, ...events: Array<Record<string, unknown>>) => {
    for (const e of events) st.proc(CS).send(e);
    await st.proc(CS).settle();
  };
  const uuidOf = (r: { result?: unknown }) => (r.result as { uuid: string }).uuid;

  // чьё: код — тег собирает и разбирает только модуль разговора; heard экранирован, как атрибуты тега <fleet>
  it("эталон 10 · сказанное голосом со срочностью now: во ввод — тег <voice heard> со словами внутри; в ленте — слова без тега и voice.heard, равный исходной строке", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const r = await st.request("message", { to: CS, text: "стоп, сделай короче", priority: "now", voice: { heard: HEARD } }, PHONE);
    expect(r.ok).toBe(true);
    await until(() => st!.proc(CS).inputs.length === 1, "ввод");
    expect(input(st, 0)).toBe(`<voice heard="${HEARD_ESC}">\nстоп, сделай короче\n</voice>`);
    const said = await queued(st, uuidOf(r));
    expect(said).toMatchObject({ from: PHONE, text: "стоп, сделай короче" });
    expect(said.voice).toEqual({ heard: HEARD });
  });

  // чьё: код — без heard тег голый, пометка в ленте пустая
  it("эталон 10 · голосом без heard: во ввод — тег <voice> без атрибута; в ленте voice равен {}", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const r = await st.request("message", { to: CS, text: "что нового?", voice: {} }, PHONE);
    await until(() => st!.proc(CS).inputs.length === 1, "ввод");
    expect(input(st, 0)).toBe("<voice>\nчто нового?\n</voice>");
    const said = await queued(st, uuidOf(r));
    expect(said.text).toBe("что нового?");
    expect(said.voice).toEqual({});
  });

  // чьё: код — в запись разговора идут слова человека и пометка voice, а не сам тег
  it("эталон 10 · запись разговора: сказанное голосом — слова без тега и та же пометка voice", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const one = uuidOf(await st.request("message", { to: CS, text: "стоп, сделай короче", priority: "now", voice: { heard: HEARD } }, PHONE));
    const two = uuidOf(await st.request("message", { to: CS, text: "что нового?", voice: {} }, PHONE));
    await until(() => st!.proc(CS).inputs.length === 2, "ввод");
    await st.turn(CS);
    const said = st.talk().filter((r) => r.kind === "in");
    expect(said.map((r) => r.kind === "in" && [r.id, r.text, r.voice])).toEqual([[one, "стоп, сделай короче", { heard: HEARD }], [two, "что нового?", {}]]);
  });

  // чьё: код — молчание до первого слова ответа: одна строка на голосовое сообщение, по часам Host от приёма
  it("эталон 10 · журнал: одна строка voice.turn на первое слово ответа после того, как ход взял голосовое сообщение; first_ms — сдвиг часов от приёма, cut — срочность now", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site", { model: "claude-opus-x" });
    const r = await st.request("message", { to: CS, text: "стоп", priority: "now", voice: { heard: "и тогда" } }, PHONE);
    st.clock.advance(1234);
    await emit(st, take(uuidOf(r)), word("Понял"));
    expect(turns(st)).toHaveLength(1);
    expect(turns(st)[0]).toMatchObject({ callsign: CS, cut: true, model: "claude-opus-x", first_ms: 1234 });
    // второе слово того же ответа строки не даёт
    await emit(st, word(", делаю"));
    expect(turns(st)).toHaveLength(1);
  });

  // чьё: код — слово субагента и слово ответа до того, как ход взял сообщение, — не ответ человеку
  it("эталон 10 · журнал: слово до того, как ход взял сообщение, и слово субагента строки не дают; строку даёт первое слово основного ответа после взятия, cut — false для next", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site", { model: "claude-opus-y" });
    const r = await st.request("message", { to: CS, text: "а ещё", voice: {} }, PHONE);
    st.clock.advance(500);
    // ход ещё не взял сообщение: печатается прежний ответ
    await emit(st, word("старый ответ"));
    await emit(st, take(uuidOf(r)), word("субагент", "toolu_1"));
    expect(turns(st)).toHaveLength(0);
    st.clock.advance(250);
    await emit(st, word("Да"));
    expect(turns(st)).toHaveLength(1);
    expect(turns(st)[0]).toMatchObject({ callsign: CS, cut: false, model: "claude-opus-y", first_ms: 750 });
  });

  // чьё: код — без поля voice сообщение человека идёт как есть
  it("эталон 10 · без voice: тега нет, поля voice в ленте нет, строки voice.turn нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    const r = await st.request("message", { to: CS, text: "напиши тест", priority: "now" }, PHONE);
    await until(() => st!.proc(CS).inputs.length === 1, "ввод");
    expect(input(st, 0)).toBe("напиши тест");
    const said = await queued(st, uuidOf(r));
    expect(said.text).toBe("напиши тест");
    expect(said).not.toHaveProperty("voice");
    await emit(st, take(uuidOf(r)), word("Пишу"));
    expect(turns(st)).toHaveLength(0);
  });

  // чьё: код — от сессии или службы поле voice не действует: входящее идёт тегом <fleet>
  it("эталон 10 · сообщение сессии с voice: тег <fleet>, тега <voice> нет, строки voice.turn нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const r = await st.request("message", { to: CS, text: "я закончила", voice: { heard: "x" } }, "docs@server");
    expect(r.ok).toBe(true);
    await until(() => st!.proc(CS).inputs.length === 1, "ввод");
    expect(input(st, 0)).toBe('<fleet from="docs@server" kind="message">\nя закончила\n</fleet>');
    expect(input(st, 0)).not.toContain("<voice");
    await emit(st, take(uuidOf(r)), word("Принято"));
    expect(turns(st)).toHaveLength(0);
  });

  // чьё: слово владельца 10 дек. — дизайн «Мастерская», панель работы: фраза живёт в строке сессии и уходит вместе с ней
  describe("фраза «сейчас»", () => {
    const CS = "site@laptop";
    const TEXT = "правлю очередь ввода, жду CI #412";

    it("сессия пишет фразу — она и время записи стоят в её строке; чужую фразу не пишет никто; длинная проходит с замечанием", async () => {
      st = await stand({ modules: [chat()] });
      const { s } = await st.open("site");
      expect(await st.request("session.now", { to: CS, text: TEXT }, "docs@server")).toMatchObject({ ok: false, error: "not_self" });
      expect(await st.request("session.now", { to: CS, text: TEXT }, PULT)).toMatchObject({ ok: false, error: "not_self" });
      expect(s.row().now).toBeUndefined();
      const at = st.clock.now();
      expect(await st.request("session.now", { to: CS, text: TEXT }, CS)).toEqual(expect.objectContaining({ ok: true, result: { at } }));
      expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ now: { text: TEXT, at } });
      const long = "ж".repeat(151);
      const r = await st.request("session.now", { to: CS, text: long }, CS);
      expect((r.result as { note: string }).note).toMatch(/^длинно: 151 /);
      expect(s.row().now!.text).toBe(long);
      expect(((await st.request("session.now", { to: CS, text: "ж".repeat(150) }, CS)).result as { note?: string }).note).toBeUndefined();
    });

    it("после перезапуска Host фраза на месте — из хранилища модуля; у остановленной остаётся со своим временем", async () => {
      const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
      const holders = new FakeHolders();
      old = await stand({ home, holders, modules: [chat()] });
      await old.open("site");
      const at = old.clock.now();
      expect((await old.request("session.now", { to: CS, text: TEXT }, CS)).ok).toBe(true);
      await old.kernel.shutdown("подмена");
      st = await stand({ home, holders, modules: [chat()] });
      await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "attach");
      expect(st.kernel.sessions.get(CS)!.row().now).toEqual({ text: TEXT, at });
      expect((await st.request("session.stop", { to: CS })).ok).toBe(true);
      expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ state: "stopped", now: { text: TEXT, at } });
    });

    it("сессия убрана — строки в картине нет; сессия с тем же именем открывается без фразы", async () => {
      st = await stand({ modules: [chat()] });
      await st.open("site");
      expect((await st.request("session.now", { to: CS, text: TEXT }, CS)).ok).toBe(true);
      expect((await st.request("session.remove", { to: CS })).ok).toBe(true);
      expect(st.link.rows(CS).at(-1)!.row).toBeNull();
      const { s } = await st.open("site");
      expect(s.row().now).toBeUndefined();
    });
  });
});
