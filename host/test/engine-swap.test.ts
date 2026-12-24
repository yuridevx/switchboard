// Эталон «подмена Host посреди хода»: Host сменился после любого шага — разговор, работы, вопрос человеку и занятость контекста те же, что без подмены.
// Чьё: закреплённая секция «Обновление флота процесс не трогает» — процесс, его ход и фоновые работы остаются теми же. Что движок забыл назвать в своей
// памяти, видно здесь сразу: с 9 по 24 дек. 2026 такие потери чинили по одной больше десяти раз.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { callEnd, crashed, stand, until, type Stand } from "../stand/index.ts";

const CS = "site@laptop", PULT = "pult~yuri@example.com";
const all: Stand[] = [];
const drop = async () => { for (const st of all.splice(0)) await st.stop(); };
afterEach(drop);

type Step = [name: string, run: (p: any, st: Stand) => unknown];
const usage = (n: number) => ({ inputTokens: 100 * n, outputTokens: n });
const ok = async (st: Stand, type: string, fields: object) => expect(await st.request(type, { to: CS, ...fields }, PULT)).toMatchObject({ ok: true });
/** Вопрос дошёл до человека, и он отказал; вопрос — тоже часть сверки. */
const asked: unknown[] = [];
const deny = (id: string): Step => ["отказ", async (_p, st) => {
  const row = () => st.link.rows(CS).at(-1)?.row as { ask?: { title: string; text: string } } | undefined;
  await until(() => row()?.ask, "вопрос человеку");
  asked.push([row()!.ask!.title, row()!.ask!.text]);
  await ok(st, "answer", { ask: id, answer: { action: "deny", message: "не надо" } });
}];
const OPTIONS = [{ optionId: "once", kind: "allow_once", name: "Allow" }, { optionId: "reject", kind: "reject_once", name: "Reject" }];
const said = (id: string, content: unknown[], under?: string) => ({ type: "assistant", uuid: `a-${id}`, session_id: "s", parent_tool_use_id: under ?? null, message: { id: `msg-${id}`, model: "claude-fable-5-2", usage: { input_tokens: 10, output_tokens: 1 }, content } });
const got = (id: string, text: string, more: object = {}, under?: string) => ({ type: "user", uuid: `u-${id}`, session_id: "s", parent_tool_use_id: under ?? null, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text, ...more }] } });
const use = (id: string, name: string, input: object) => ({ type: "tool_use", id, name, input });
const patch = (status: string) => ({ type: "fileChange", id: "f1", status, changes: [{ path: "/work/a.ts", diff: "@@" }] });

const TURNS: Array<[name: string, key: "claude" | "chatgpt" | "gemini", steps: Step[]]> = [
  ["Codex: слова, команда, субагент, инструмент сервера", "chatgpt", (() => {
    let h: any;
    return [
      ["мысль", (p) => p.think("думаю")], ["слово", (p) => p.say("запускаю")], ["команда", (p) => p.run("c1", "sleep")], ["вывод", (p) => p.printed("c1", "a\n")], ["счёт", (p) => p.usage(usage(1))],
      ["слово при команде", (p) => p.say("пока идёт")], ["счёт 2", (p) => p.usage(usage(2))], ["субагент", (p) => (h = p.helper("call-h", "th-1", "искатель"))], ["он сказал", () => h.say("ищу")], ["его счёт", () => h.usage(usage(3))],
      ["его вызов", () => h.began("h1", "grep")], ["его итог", () => h.ended("h1", "grep", "x")], ["он сказал итог", () => h.say("нашёл")], ["он кончил", () => h.end()], ["команда кончила", (p) => p.ran("c1", "sleep", "a\nb\n")],
      ["инструмент", (p) => p.mcp("m1", "fleet", "message", { to: "x" }, "ok")], ["итог", (p) => p.say("итог")], ["счёт 4", (p) => p.usage(usage(4))], ["конец", (p) => p.end()],
    ] as Step[];
  })()],
  ["Codex: ход прерван посреди команды, счёт повторён", "chatgpt", [
    ["слово", (p) => p.say("начал")], ["счёт", (p) => p.usage(usage(1))], ["команда", (p) => p.run("c1", "sleep")],
    ["прервать", async (p, st) => { p.noInterrupt = true; await ok(st, "session.call", { method: "interrupt" }); }],
    ["повтор счёта", (p) => p.note("thread/tokenUsage/updated", { threadId: p.sid, turnId: p.turn, tokenUsage: { total: { totalTokens: p.total }, last: { totalTokens: 101, ...usage(1), cachedInputTokens: 0, cacheWriteInputTokens: 0, reasoningOutputTokens: 0 }, modelContextWindow: 258_400 } })],
    ["конец", (p) => p.end("interrupted")],
  ]],
  ["Codex: человек отказал команде", "chatgpt", [
    ["команда", (p) => p.run("c1", "rm -rf x")], ["вопрос", (p) => void p.askCommand("c1", "rm -rf x")], deny("c1"), ["итог", (p) => p.ran("c1", "rm -rf x", "", 1, "declined")], ["слово", (p) => p.say("ладно")], ["счёт", (p) => p.usage(usage(1))], ["конец", (p) => p.end()],
  ]],
  ["Codex: человек отказал правке файла", "chatgpt", [
    ["правка", (p) => p.item("item/started", patch("inProgress"))], ["вопрос", (p) => void p.request("item/fileChange/requestApproval", { itemId: "f1", startedAtMs: 0 })], deny("f1"), ["итог", (p) => p.item("item/completed", patch("declined"))], ["конец", (p) => p.end()],
  ]],
  ["Gemini: слова, вызовы, занятость контекста", "gemini", [
    ["команды", (p) => p.commands(["compact"])], ["занятость", (p) => p.filled(1000, 1_000_000)], ["мысль", (p) => p.think("думаю")], ["слово", (p) => p.say("запускаю")], ["вызов", (p) => p.call("t1", "run_command", "execute", { CommandLine: "echo 1" })],
    ["итог", (p) => p.result("t1", "1")], ["слово 2", (p) => p.say("итог")], ["занятость 2", (p) => p.filled(2000, 1_000_000)], ["конец", (p) => p.end()],
  ]],
  ["Gemini: человек отказал команде", "gemini", [
    ["вызов", (p) => p.call("t1", "run_command", "execute", { CommandLine: "rm" })], ["вопрос", (p) => void p.ask({ toolCallId: "t1", name: "run_command", rawInput: { CommandLine: "rm" } }, OPTIONS)], deny("t1"), ["итог", (p) => p.result("t1", "denied", true)], ["конец", (p) => p.end()],
  ]],
  ["Claude: чтение, отказ, субагент, счёт", "claude", [
    ["занята", (p) => p.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running")],
    ["чтение", (p) => p.send(said("r1", [use("r1", "Read", { file_path: "/a" })]))], ["счёт", (p) => p.send(callEnd({ output_tokens: 7 }))], ["прочитано", (p) => p.send(got("r1", "1\tстрока"))],
    ["команда", (p) => p.send(said("b1", [{ type: "text", text: "удаляю" }, use("b1", "Bash", { command: "rm" })]))], ["счёт 2", (p) => p.send(callEnd({ output_tokens: 9 }))], ["вопрос", (p) => void p.ask("Bash", { command: "rm" }, "b1")], deny("b1"), ["итог", (p) => p.send(got("b1", "отказ", { is_error: true }))],
    ["субагент", (p) => p.send(said("g1", [use("g1", "Agent", { description: "искать", prompt: "x" })]))], ["счёт 3", (p) => p.send(callEnd({ output_tokens: 3 }))], ["его вызов", (p) => p.send(said("s1", [{ type: "text", text: "ищу" }, use("s1", "Read", { file_path: "/b" })], "g1"))],
    ["его итог", (p) => p.send(got("s1", "1\tx", {}, "g1"))], ["он кончил", (p) => p.send(got("g1", "нашёл"))], ["слово", (p) => p.send(said("f1", [{ type: "text", text: "итог" }]))], ["счёт 4", (p) => p.send(callEnd({ output_tokens: 11 }))],
    ["конец", (p) => p.play("tool", (m: any) => m.type === "result", { result: "итог" })], ["свободна", (p) => p.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "idle")],
  ]],
];

/** Ход целиком; cut — после какого шага сменился Host, нет — без подмены. Ответ — всё, что от хода осталось. */
async function play(key: "claude" | "chatgpt" | "gemini", steps: Step[], cut?: number) {
  const claude = key === "claude", modules = () => (claude ? [chat()] : [chat(), model()]);
  const fleet = (st: Stand): Stand => {
    all.push(st);
    if (!claude) Object.assign(st.services.handlers, {
      "keys.list": () => ({ keys: [{ name: key === "chatgpt" ? "chatgpt/c1@example.com" : "g1@example.com", protocol: key, at: 1, tail: "tail" }] }),
      "keys.models": () => ({ models: key === "chatgpt" ? [{ id: "gpt-5.5", window: 258_400, efforts: ["low"] }] : [{ id: "gemini-4-neon-high", window: 1_000_000 }] }),
    });
    return st;
  };
  let st = fleet(await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb-swap-"))), modules: modules() }));
  await st.open("site", { mode: "ask", ...(claude ? {} : { key, model: key === "chatgpt" ? "gpt-5.5" : "gemini-4-neon-high" }) });
  const p: any = claude ? st.proc(CS) : key === "chatgpt" ? st.codex(CS) : st.agy(CS);
  asked.length = 0;
  await ok(st, "message", { text: "дело" });
  await until(() => (claude ? p.inputs.length === 1 : p.busy), "ход у процесса");
  const session = () => st.kernel.sessions.get(CS)!;
  for (const [i, step] of [["начало", () => {}] as Step, ...steps].entries()) {
    await step[1](p, st);
    await p.settle();
    if (cut !== i) continue;
    st = fleet(await crashed(st, { modules: modules(), start: false }));
    await st.kernel.start();
    await until(() => session().launched === "attach" && session().state !== "starting", "подхвачен");
  }
  // последней кончает команда прерванного хода: её снимает Host, а не процесс
  await until(() => session().state === "idle" && !session().rec.tasks?.length, "ход и работы кончились");
  await p.settle();
  const filled = claude ? undefined : await st.request("session.call", { to: CS, method: "contextUsage" }, PULT);
  const talk = st.talk().map(({ talk: _t, at: _a, session: _s, ...r }: any) => ({ ...r, ...(r.kind === "in" ? { id: "" } : {}), ...(r.asked ? { asked: r.asked.answer } : {}) }));
  await drop();
  return { talk, asked: [...asked], filled: filled && [filled.ok, filled.result] };
}

describe("Host сменился после любого шага хода", () => {
  it.each(TURNS)("%s", async (_name, key, steps) => {
    const whole = await play(key, steps);
    for (let cut = 0; cut <= steps.length; cut++) expect(await play(key, steps, cut), `подмена после «${cut ? steps[cut - 1]![0] : "начало"}»`).toEqual(whole);
  }, 60_000);
});
