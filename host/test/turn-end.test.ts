// Ход кончается последним вызовом (дизайн «Конец хода — вместе с последним вызовом», 23 дек. 2026): сессия зовёт turn_end рядом с записями во флот, и лишнего
// обращения к модели ради «отправлено» нет. Команда и правка файла рядом ход тоже кончают: замер 26 дек. 2026 — 98 лишних обращений из 279 таких шагов
// (pmx6r0757-w1523). Формы сообщений и хука — из проб настоящей программы 2.1.353 с поддельным API: отказ вызова в пачке — строка, ответ инструмента
// флота — блоки, а у своих инструментов программы строка и успех; итог такого хода без слов, причина hook_stopped; вложение, взятое после конца, даёт
// второй итог.
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { probe, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop", PULT = "pult~yuri@example.com", MATE = "docs@laptop";
const OK = [{ type: "text", text: "{}" }];
const call = (name: string, tool_response: unknown = OK) => ({ tool_name: name, tool_input: {}, tool_use_id: name, tool_response });
const fleet = (name: string, response?: unknown) => call(`mcp__fleet__${name}`, response);
const END = fleet("turn_end");
/** Что хук «пачка вызовов кончена» ответил программе; первый хук — свой у движка, других на этом событии нет. */
const batch = async (tool_calls: unknown[], more: Record<string, unknown> = {}) => (await st!.proc(CS).hook("PostToolBatch", { tool_calls, ...more }))[0];
const STOP = { continue: false, stopReason: "turn_end" };
const ends = () => st!.talk().filter((r) => r.kind === "end");
const row = () => st!.link.rows(CS).at(-1)!.row as { result?: string };
const running = () => st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running");
const idle = () => st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
let n = 0;
const said = (text?: string) => st!.proc(CS).send({ type: "assistant", uuid: `a${++n}`, parent_tool_use_id: null, message: { id: `m${n}`, role: "assistant", model: "claude-opus-5-6", content: [...(text ? [{ type: "text", text }] : []), { type: "tool_use", id: `t${n}`, name: "mcp__fleet__turn_end", input: {} }] } });
const over = (put: Record<string, unknown>) => st!.proc(CS).play("tool", (m) => m.type === "result", { result: "", ...put });
/** Ход, который сессия кончила вместе с последним вызовом. */
async function turn(text?: string): Promise<void> {
  const was = ends().length;
  running();
  said(text);
  over({ terminal_reason: "hook_stopped", stop_reason: "tool_use", num_turns: 3 });
  await until(() => ends().length === was + 1, "конец хода");
}
const free = async () => (idle(), until(() => st!.kernel.sessions.get(CS)!.state === "idle", "свободна"));

describe("Claude Code: шаг с turn_end кончает ход", () => {
  it("рядом записи во флот, команды и правки, и ни одна не отказала — ход кончен; чтение, отказ, пачка субагента и шаг без turn_end его продолжают", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    for (const calls of [[END], [fleet("message"), END], [fleet("board_do"), fleet("session_now"), END], [call("Bash", "(Bash completed with no output)"), fleet("message"), END], [call("Write", "File created successfully at: a.txt"), END]]) expect(await batch(calls)).toEqual(STOP);
    const goes: Record<string, unknown[]> = {
      "без turn_end": [fleet("message")], чтение: [fleet("board_get"), END], "чтение файла": [call("Read", "1\tраз"), END], "команда отказала": [call("Bash", "Exit code 1\nбеда"), END],
      "правка отказала": [call("Edit", "<tool_use_error>String to replace not found in file.</tool_use_error>"), END], "команду запретили": [call("Bash", "PreToolUse:Bash hook error: нельзя"), END], "чужой сервер": [call("mcp__other__message"), END],
      "вызов отказал": [fleet("message", "not_found: нет такой"), END], "turn_end отказал": [fleet("message"), fleet("turn_end", "human_waits: ответь")],
    };
    for (const [why, calls] of Object.entries(goes)) expect(await batch(calls), why).toEqual({});
    expect(await batch([END], { agent_id: "agent-1" })).toEqual({});
  });

  it("модулю есть что сказать в конце хода — слова идут модели, и ход продолжается; ход продолжается и без того — точку не спрашивают", async () => {
    const a = probe("probe", { end: "поручение не решено" });
    st = await stand({ modules: [chat(), a.module] });
    await st.open("site");
    expect(await batch([fleet("message", "stopped: стоит"), END])).toEqual({});
    expect(a.seen).toEqual([]);
    expect(await batch([fleet("message"), END])).toEqual({ hookSpecificOutput: { hookEventName: "PostToolBatch", additionalContext: "поручение не решено" } });
    expect(a.seen).toEqual([["end"]]);
  });

  it("запись конца и строка сессии несут последние слова хода, и подмена Host посреди него их не теряет; слов в ходе не было — итога нет, прежний не показан", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    await turn("Ответила соседу.");
    await free();
    expect([ends().at(-1), row().result]).toMatchObject([{ stop: "done", text: "Ответила соседу." }, "Ответила соседу."]);
    running();
    said("Сказано до подмены.");
    await proc.settle();
    const { home, holders } = st;
    await st.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [chat()] });
    await until(() => st!.kernel.sessions.get(CS)?.state === "busy", "ход подхвачен");
    over({ terminal_reason: "hook_stopped", num_turns: 3 });
    await until(() => ends().at(-1)?.text === "Сказано до подмены.", "слова пережили подмену");
    await free();
    await turn();
    await free();
    expect([ends().at(-1)!.text, row().result]).toEqual([undefined, undefined]);
  });

  it("вложение, взятое после конца хода, второго конца не даёт: оно снято с очереди, слова конца те же", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    running();
    await until(() => s.state === "busy", "ход идёт");
    s.input("Память изменилась.", { attach: "memory", uuid: "att-1" });
    await until(() => proc.inputs.length === 1, "вложение у процесса");
    await turn("Записала в тикет.");
    over({ num_turns: 0, stop_reason: null, terminal_reason: undefined, user_message_uuids: ["att-1"] });
    await until(() => st!.kernel.disk.inputs(s.rec.serial).length === 0, "вложение снято");
    await free();
    expect([ends().map((r) => r.text), row().result]).toEqual([["Записала в тикет."], "Записала в тикет."]);
  });
});

describe("запрос turn.end", () => {
  /** Сообщение взято в идущий ход. */
  const taken = async (text: string, from: string) => {
    const { uuid } = (await st!.request("message", { to: CS, text }, from)).result as { uuid: string };
    await until(() => st!.proc(CS).inputs.some((i) => i.uuid === uuid), "сообщение у процесса");
    st!.proc(CS).start(uuid);
    await until(() => st!.talk().some((r) => r.kind === "in" && r.id === uuid), "ход взял сообщение");
  };
  const asked = () => st!.request("turn.end", { to: CS }, CS);

  it("ход ведёт сосед — можно; человек сказал слово, хоть и посреди чужого хода, — отказ: он ждёт ответа словами", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.open("docs");
    running();
    await taken("проверь ветку", MATE);
    expect(await asked()).toMatchObject({ ok: true });
    await taken("а что там с веткой?", PULT);
    expect(await asked()).toMatchObject({ ok: false, error: "human_waits" });
    expect(await st.request("turn.end", { to: CS }, MATE)).toMatchObject({ ok: false, error: "not_self" });
  });
});
