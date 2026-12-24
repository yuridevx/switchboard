// Эталоны «куски вывода и ввода — ровно один раз» (тикет pmx6r0757-65, поток 5, изменение 6). Host исчезает посреди обработки куска вывода
// держателя или между ответом на запрос программы и курсором; новый Host получает куски заново. Записи разговора не теряются и не двоятся,
// взятое сообщение снято один раз, вопрос человеку второй раз не задаётся, память движка между кусками переживает смену Host.
// чьё: тикет pmx6r0757-65 (эталоны названы в нём), договор protocol/src/wire.ts, комментарий «Держатель»; условия ведущей потока 5.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { CURSOR, PART, type Cursor, type Kept } from "../src/core/store.ts";
import type { Held2 } from "../stand/held2.ts";
import { callEnd, crashed, stand, until, type FakeProc, type Stand } from "../stand/index.ts";

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const keep = (st: Stand): Stand => (stands.push(st), st);
const row = (st: Stand) => st.link.rows(CS).at(-1)?.row as any;
const serial = (st: Stand) => st.kernel.sessions.get(CS)!.rec.serial;
const cursor = (st: Stand) => st.kernel.disk.section<Cursor>(CURSOR, serial(st)).get();
/** Вывод процесса подтверждён держателю целиком: курсор ядра дошёл до последнего куска. */
const acked = (p: { wire: unknown }, what: string) => until(() => (p.wire as Held2).acked === (p.wire as Held2).last, what);

async function opened(spec: Record<string, unknown> = {}): Promise<{ st: Stand; proc: FakeProc; w: Held2 }> {
  const st = keep(await stand({ modules: [chat()] }));
  const { proc } = await st.open("site", spec);
  return { st, proc, w: proc.wire };
}

describe("эталон: кусок вывода — ровно один раз", () => {
  it("кусок «ход взял два сообщения», Host упал после записи первого: в истории оба по одному разу, очередь ввода пуста", async () => {
    const { st, proc } = await opened();
    const ids = [] as string[];
    for (const text of ["первое", "второе"]) ids.push(((await st.request("message", { to: CS, text }, PULT)).result as { uuid: string }).uuid);
    await until(() => proc.inputs.length === 2, "оба сообщения у процесса");
    await acked(proc, "вывод до куска подтверждён");
    const before = st.talk().length;
    // обрыв — сразу после первой записи куска: операция базы с нею и курсором не закрыта
    const crash = crashed(st, { modules: [chat()], start: false, when: () => st.talk().length === before + 1 });
    proc.told(ids);
    proc.play("tool", (m) => m.type === "result", { result: "готово", user_message_uuids: ids });
    const next = keep(await crash);
    expect(next.talk().slice(before)).toEqual([]);
    await next.kernel.start();
    await acked(proc, "кусок обработан новым Host и подтверждён");
    expect(next.talk().slice(before).map((r) => [r.kind, r.kind === "in" ? r.text : ""])).toEqual([["in", "первое"], ["in", "второе"], ["end", ""]]);
    expect(new Set(next.talk().map((r) => r.seq)).size).toBe(next.talk().length);
    expect(next.kernel.disk.inputs(serial(next))).toEqual([]);
  });

  it("память движка между кусками: ответ модели придержан до конца вызова, Host сменился — запись ответа одна, с итоговым счётом токенов", async () => {
    const { st, proc } = await opened();
    const usage = { input_tokens: 10, output_tokens: 1 };
    proc.send({ type: "assistant", uuid: "a-1", session_id: "s", parent_tool_use_id: null, message: { id: "msg_1", model: "claude-fable-5-2", usage, content: [{ type: "text", text: "ответ" }] } });
    await acked(proc, "кусок с ответом подтверждён: запись придержана в памяти движка");
    expect(st.talk().filter((r) => r.kind === "out")).toEqual([]);
    expect(st.kernel.disk.section<Kept>(PART, serial(st)).get()).toMatchObject({ start: proc.wire.start });
    const next = keep(await crashed(st, { modules: [chat()] }));
    // конец вызова модели приходит уже новому Host: запись ответа он отдаёт из памяти, сохранённой прежним
    proc.send(callEnd({ output_tokens: 42 }));
    await until(() => next.talk().some((r) => r.kind === "out"), "запись ответа");
    await acked(proc, "конец вызова подтверждён");
    expect(next.talk().filter((r) => r.kind === "out")).toMatchObject([{ parts: [{ t: "text", text: "ответ" }], usage: { in: 10, out: 42 } }]);
    // память отдана — строки при курсоре больше нет
    expect(next.kernel.disk.section<Kept>(PART, serial(next)).get()).toBeUndefined();
  });

  // чьё: факт — 16 дек. 2026 отметка сжатия Antigravity терялась: движок отдал кусок двумя шагами, и ядро приняло второй за повтор (pmx6r0757-w1105)
  it("кусок отдан двумя шагами: в разговоре записи обоих; пришёл повторно новому Host — вторых копий нет", async () => {
    const { st, proc } = await opened(), before = st.talk().length;
    /** Шаги, какими их отдал бы движок: оба из одного куска. */
    const give = (x: Stand) => {
      const s = x.kernel.sessions.get(CS)! as unknown as { run: object; step(run: object, step: object): void };
      for (const what of ["первый", "второй"]) s.step(s.run, { seq: 900, live: [], lines: [], records: [{ kind: "mark", what: "compact", text: what }] });
    };
    const got = (x: Stand) => x.talk().slice(before).map((r) => (r as { text?: string }).text);
    give(st);
    expect(got(st)).toEqual(["первый", "второй"]);
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => next.kernel.sessions.get(CS)!.state === "idle", "подключение к тому же процессу");
    give(next);
    expect([got(next), next.holders.spawns.length, proc.alive]).toEqual([["первый", "второй"], 1, true]);
  });

  // чьё: условие ведущей потока 5 — память движка пишется, только когда изменилась; её размер — придержанные записи, а не весь ход
  it("длинный ход с субагентом: память движка пишется на сообщениях, которые её меняют, а не на каждом куске, и только у своего потока: придержанный ответ субагента второй раз не пишется", async () => {
    const { st, proc } = await opened();
    const s = st.kernel.sessions.get(CS)!;
    const { boundary } = s as unknown as { boundary: { part(start: number, name: string, v: unknown): void } };
    const sizes: number[] = [], flows: string[] = [];
    const part = boundary.part.bind(boundary);
    boundary.part = (start, name, v) => (flows.push(name), sizes.push(v ? JSON.stringify(v).length : 0), part(start, name, v));
    const usage = { input_tokens: 10, output_tokens: 1 };
    const text = "слово ".repeat(500);
    const said = (uuid: string, id: string, parent: string | null) => ({ type: "assistant", uuid, session_id: "s", parent_tool_use_id: parent, message: { id, model: "claude-fable-5-2", usage, content: [{ type: "text", text }] } });
    const delta = (n: number) => ({ type: "stream_event", uuid: `d-${n}`, session_id: "s", parent_tool_use_id: null, event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "слово " } } });
    // субагент ответил и работает дальше: его последний ответ придержан весь его прогон
    proc.send(said("sub-1", "msg_sub", "toolu_agent"));
    const ROUNDS = 20, DELTAS = 50;
    for (let r = 0; r < ROUNDS; r++) {
      for (let n = 0; n < DELTAS; n++) proc.send(delta(r * DELTAS + n));
      proc.send(said(`main-${r}`, `msg_${r}`, null));
      proc.send(callEnd({ output_tokens: 500 }));
    }
    await acked(proc, "весь вывод хода подтверждён: курсор не стоит, хотя ответ субагента придержан");
    const units = 1 + ROUNDS * (DELTAS + 2);
    // запись — на ответе (придержан) и на конце вызова (отдан): по две на круг и одна на ответ субагента
    expect(sizes).toHaveLength(1 + ROUNDS * 2);
    expect(sizes.length).toBeLessThan(units / 10);
    // размер записи — один ответ: чужих потоков в ней нет
    const one = JSON.stringify(said("x", "y", null).message.content).length;
    expect(Math.max(...sizes)).toBeLessThan(one + 1_000);
    expect(flows.filter((x) => x === "toolu_agent")).toHaveLength(1);
    expect(st.talk().filter((r) => r.kind === "out")).toHaveLength(ROUNDS);
    console.log(`память движка: кусков ${units}, записей памяти ${sizes.length}, размер — пик ${Math.max(...sizes)} байт (один ответ — ${one} байт)`);
  });
});

describe("эталон: ввод и ответы на запросы программы — ровно один раз", () => {
  it("между приёмом сообщения и его строкой прошёл управляющий запрос харнеса: отметка несёт номер своей строки — после обрыва сообщение у процесса один раз", async () => {
    const { st, proc, w } = await opened();
    // держатель уже не слышит Host: ни управляющий запрос, ни сообщение до него не дойдут
    st.cut();
    const taken = w.in;
    await st.sdk.last(CS)!.interrupt();
    expect(await st.request("message", { to: CS, text: "текст" }, PULT)).toMatchObject({ ok: true });
    await until(() => proc.unheard >= 2, "прежний Host отправил обе строки в пустоту");
    // управляющий запрос занял свой номер, сообщение — следующий: отметка «отдаётся» называет именно его
    expect(st.kernel.disk.inputs(serial(st)).map(([, row]) => row.given)).toEqual([{ start: w.start, seq: taken + 2 }]);
    const got = (): number => proc.inputs.filter((i) => JSON.stringify(i.message.content).includes("текст")).length;
    const next = keep(await crashed(st, { modules: [chat()] }));
    await until(() => got() > 0, "текст у процесса");
    await next.settle(CS);
    await next.turn(CS);
    expect(got()).toBe(1);
    expect(next.talk().filter((r) => r.kind === "in" && r.text === "текст")).toHaveLength(1);
  });

  it("Host убит после ответа на вопрос разрешения, курсор до куска с вопросом не дошёл: кусок приходит снова — человеку второй вопрос не задаётся, второго ответа процессу нет", async () => {
    const { st, proc, w } = await opened({ mode: "ask" });
    await acked(proc, "вывод до вопроса подтверждён");
    const base = w.last;
    // строка, которую SDK сообщением не отдаёт, хотя номер сообщения в ней есть: куски после неё ждут следующего сообщения
    (proc as unknown as { write(x: unknown): void }).write({ $: "host_only", uuid: "h-1" });
    const asked = proc.ask("Bash", { command: "rm -rf x" }, "p-1");
    await until(() => row(st)?.ask?.id === "p-1", "вопрос в строке");
    const replies: unknown[] = [];
    void proc.next("permission").then((x) => replies.push(x));
    expect((await st.request("answer", { to: CS, ask: "p-1", answer: "allow" }, PULT)).ok).toBe(true);
    expect(await asked).toMatchObject({ behavior: "allow" });
    // ответ ушёл, а курсор стоит до куска с вопросом: при нём — номер строки ответа
    expect(cursor(st)).toMatchObject({ seen: base, said: { [base + 2]: w.in } });
    const asks = st.link.rows(CS).filter((f) => (f.row as any).ask?.id === "p-1").length;
    const next = keep(await crashed(st, { modules: [chat()] }));
    void proc.next("permission").then((x) => replies.push(x));
    await until(() => next.kernel.sessions.get(CS)!.state !== "starting", "сессия у нового Host");
    // следующее сообщение процесса: куски до него — и повторённый вопрос — обработаны
    await next.turn(CS);
    await acked(proc, "вывод подтверждён новым Host");
    expect(next.link.rows(CS).filter((f) => (f.row as any).ask?.id === "p-1"), "вопрос человеку не задан второй раз").toHaveLength(0);
    expect(replies).toHaveLength(1);
    expect(asks).toBeGreaterThan(0);
    expect(cursor(next)?.said).toBeUndefined();
  });
});

describe("эталон: agy — вопрос открыт, Host сменился", () => {
  const G1 = "g1@example.com", NEON = "gemini-4-neon-high";
  const OPTIONS = [{ optionId: "once", kind: "allow_once", name: "Allow" }, { optionId: "reject", kind: "reject_once", name: "Reject" }];
  const answering = (s: Stand): Stand => {
    s.services.handlers["keys.list"] = () => ({ keys: [{ name: G1, protocol: "gemini", at: 1, tail: "tail" }] });
    s.services.handlers["keys.models"] = () => ({ models: [{ id: NEON, window: 1_000_000 }] });
    return s;
  };
  const mods = () => [chat(), model()];

  // чьё: условие ведущей потока 5 к тикету 65 — «agy, вопрос открыт, смена Host → вопрос задан заново, ход не виснет»
  it("кусок с вопросом не подтверждён, пока вопрос открыт: новому Host он приходит снова — вопрос задан заново, ответ доходит agy один раз, ход кончается", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    const st = keep(answering(await stand({ home, modules: mods() })));
    await st.open("site", { key: "gemini", model: NEON, mode: "ask" });
    const agy = st.agy(CS);
    expect((await st.request("message", { to: CS, text: "удали x" }, PULT)).ok).toBe(true);
    await until(() => agy.prompts.length === 1, "ход у agy");
    const w = agy.wire;
    await acked(agy, "вывод до вопроса подтверждён");
    const answer = agy.ask({ toolCallId: "p-1", name: "run_command", rawInput: { CommandLine: "rm -rf x" } }, OPTIONS);
    await until(() => row(st)?.ask?.id === "p-1", "вопрос в строке");
    // вопрос открыт: его кусок держатель хранит неподтверждённым
    expect(w.acked).toBe(w.last - 1);
    const calls = st.talk().filter((r) => r.kind === "out").length;
    // смена Host: прежний остановлен, процесс agy жив у держателя; новый Host — на той же папке и тех же держателях
    await st.kernel.shutdown("подмена");
    const next = keep(answering(await stand({ home, holders: st.holders, modules: mods(), start: false })));
    await next.kernel.start();
    await until(() => row(next)?.ask?.id === "p-1", "вопрос задан заново новым Host");
    // карточка вызова из куска с вопросом второй раз записью не стала
    expect(next.talk().filter((r) => r.kind === "out")).toHaveLength(calls);
    expect((await next.request("answer", { to: CS, ask: "p-1", answer: "allow" }, PULT)).ok).toBe(true);
    expect(await answer).toEqual({ outcome: { outcome: "selected", optionId: "once" } });
    agy.end();
    await until(() => next.kernel.sessions.get(CS)!.state === "idle" && next.talk().some((r) => r.kind === "end"), "ход кончился");
    await acked(agy, "вывод подтверждён до конца");
    expect(next.talk().filter((r) => r.kind === "end")).toHaveLength(1);
  });
});
