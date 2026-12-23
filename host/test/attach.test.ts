// Вложение — строка очереди ввода сессии, которая сама ход не начинает: текст в контекст уходит харнесу вместе со следующим сообщением,
// перед его словами; посреди хода — на границе шага, если харнес берёт там ввод. Один механизм на оба движка: у Claude Code вложение —
// блок текста, у agy — ресурс в том же prompt. На стенде — настоящее ядро, чат и «модель сессии», поддельные SDK и agy.
// чьё: слово пользователя (дизайн «память проекта — папка в git», доставка) — «память приходит сообщением на новом шаге, не хуками, на Claude и Antigravity»
import { mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as model } from "../src/modules/model/model.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const FABLE = "claude-fable-5-2";
const NEON = "gemini-4-neon-high";
const CLAUDE = { key: "claude", model: FABLE };
const GEMINI = { key: "gemini", model: NEON };
/** Граница вложения: её пишет тот, кто кладёт. */
const TAIL = "Конец памяти. Дальше идёт сообщение.";
const memo = (text: string) => `Память проекта.\n\n${text}\n\n${TAIL}`;

/** Службы флота стенда отвечают о ключах и моделях. */
function serve(x: Stand): void {
  x.services.handlers["keys.list"] = () => ({ keys: [
    { name: "a@example.com", protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } },
    { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" },
  ] });
  x.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: NEON, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }] });
}
async function fleet(o: Parameters<typeof stand>[0] = {}): Promise<Stand> {
  st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model()], start: false, ...o });
  serve(st);
  await st.kernel.start();
  return st;
}

const session = () => st!.kernel.sessions.get(CS)!;
/** Строки очереди ввода сессии в базе. */
const rows = () => st!.kernel.disk.inputs(session().rec.serial);
/** Вложение — во ввод сессии, как его кладёт модуль. */
const attach = (text: string, uuid?: string) => session().input(memo(text), { attach: "memory", ...(uuid ? { uuid } : {}) });
const tell = async (text: string) => expect((await st!.request("message", { to: CS, text }, PULT)).ok).toBe(true);
/** Сообщение человека принято процессом Claude Code. */
const told = async (text: string) => {
  await tell(text);
  await st!.settle(CS);
};
const toldAgy = async (text: string, n: number) => {
  await tell(text);
  await until(() => st!.agy(CS)?.prompts.length === n, `ход ${n} у agy`);
};
/** Состояние, которое процесс Claude Code назвал сам. */
const state = (to: string) => st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === to);
/** Слова входящих, ставших записями разговора. */
const inWords = () => st!.talk().filter((r) => r.kind === "in").map((r) => (r as { text: string }).text);

describe("вложение — строка очереди ввода, которая сама ход не начинает", () => {
  it("Claude Code: вложение свободной сессии процессу не уходит и хода не начинает; уходит блоком текста перед словами следующего сообщения, с границей, один раз", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    attach("Правило А");
    await st!.settle(CS);
    // ходов, начатых одним вложением, — 0: процесс его не получил, сессия свободна
    expect(st!.proc(CS).inputs).toHaveLength(0);
    expect(s.state).toBe("idle");
    // вложение лежит строкой той же очереди; в счёт ждущих сообщений не идёт и зрителю в очереди не видно
    expect(rows()).toHaveLength(1);
    expect(s.facade(st!.kernel.mods[0]!).info.queue).toBe(0);
    expect(s.facade(st!.kernel.mods[0]!).queue()).toEqual([]);

    await told("Что в правиле?");
    expect(st!.proc(CS).inputs).toHaveLength(1);
    const content = st!.proc(CS).inputs[0]!.message.content as Array<{ type: string; text: string }>;
    expect(content).toEqual([{ type: "text", text: memo("Правило А") }, { type: "text", text: "Что в правиле?" }]);
    expect(content[0]!.text.endsWith(`\n\n${TAIL}`)).toBe(true);
    // сообщение с вложением начинает ход, как обычное: без shouldQuery
    expect(st!.proc(CS).inputs[0]!.shouldQuery).toBeUndefined();
    await st!.turn(CS);
    // записью разговора становятся только слова человека
    expect(inWords()).toEqual(["Что в правиле?"]);
    expect(rows()).toHaveLength(0);

    // второе сообщение вложения не несёт
    await told("ещё раз");
    expect(st!.proc(CS).inputs[1]!.message.content).toBe("ещё раз");
  });

  it("agy: вложение свободной сессии хода не начинает; положенное посреди хода ждёт его конца; оба уходят ресурсами перед словами следующего сообщения, один раз", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    const agy = st!.agy(CS);
    attach("Правило А");
    await toldAgy("первое", 1);
    expect(agy.prompts[0]!.prompt).toEqual([
      { type: "resource", resource: { uri: "fleet://memory", mimeType: "text/plain", text: memo("Правило А") } },
      { type: "text", text: "первое" },
    ]);
    // посреди хода agy ввод не берёт: вложение ждёт в очереди
    await until(() => s.state === "busy", "ход agy идёт");
    attach("Правило Б");
    agy.say("ответ");
    agy.end();
    await until(() => s.state === "idle" && st!.talk().at(-1)?.kind === "end", "ход agy кончился");
    // конец хода вложение не отдал: нового хода нет
    expect(agy.prompts).toHaveLength(1);
    expect(rows()).toHaveLength(1);

    await toldAgy("второе", 2);
    expect(agy.prompts[1]!.prompt).toEqual([
      { type: "resource", resource: { uri: "fleet://memory", mimeType: "text/plain", text: memo("Правило Б") } },
      { type: "text", text: "второе" },
    ]);
    agy.end();
    await until(() => s.state === "idle" && rows().length === 0, "второй ход agy кончился");
    await toldAgy("третье", 3);
    expect(agy.prompts[2]!.prompt).toEqual([{ type: "text", text: "третье" }]);
    expect(inWords()).toEqual(["первое", "второе", "третье"]);
  });

  /** Событие хука agy — в дверь Host, как его шлёт скрипт хука; ответ — шаги, которые agy добавит в разговор. */
  const hook = async (invocationNum: number): Promise<string[]> => {
    const door = String(JSON.parse(readFileSync(join(st!.home, "agy", "config", "hooks.json"), "utf8")).fleet.Stop[0].command).split(" ").at(-1)!;
    const r = await fetch(door, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${readFileSync(join(st!.home, "agy", "fleet-hook.key"), "utf8")}` }, body: JSON.stringify({ conversationId: st!.agy(CS).sid, rootConversationId: st!.agy(CS).sid, hookEventName: "PreInvocation", invocationNum }) });
    expect(r.status).toBe(200);
    return ((await r.json()) as { injectSteps?: { userMessage: string }[] }).injectSteps?.map((x) => x.userMessage) ?? [];
  };
  const STEP = 192_000;
  const cuts = () => st!.journal().filter((l) => l.msg === "agy.input_cut").length;

  // чьё: срочная находка 22 дек. — память проекта 233–257 КБ, а Neon в каждом совете о проде с 17 дек. видел первые 192 КБ. Факт — проба того же
  // дня (agy 1.6.1): 192 000 байт — предел одного шага разговора; сообщение, добавленное хуком, — свой шаг
  it("agy: вложение длиннее шага — в prompt слова сообщения, вложение целиком шагами хука не длиннее предела, последним — на что отвечать; второй раз не идёт", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    const text = `${"строка памяти\n".repeat(16_000)}${"я".repeat(120_000)}`;
    attach(text);
    await toldAgy("задача", 1);
    expect(st!.agy(CS).prompts[0]!.prompt).toEqual([{ type: "text", text: "задача" }]);
    const steps = await hook(0);
    expect(steps.slice(0, -1).join("") === memo(text)).toBe(true);
    expect(steps.every((x) => Buffer.byteLength(x) < STEP)).toBe(true);
    expect(steps.at(-1)).toBe("Вложения кончились. Ответь на сообщение, которое стоит перед ними.");
    expect([await hook(1), cuts()]).toEqual([[], 0]);
    // посреди хода — так память приходит после сжатия
    attach(text);
    const mid = await hook(2);
    expect([mid.join("") === memo(text), mid.every((x) => Buffer.byteLength(x) < STEP)]).toEqual([true, true]);
  });

  it("agy: ход с длинным вложением прерван раньше хука — вложение ждёт следующего хода; в журнале строка agy.input_cut", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    attach("я".repeat(100_000));
    await toldAgy("задача", 1);
    st!.agy(CS).end("cancelled");
    await until(() => s.state === "idle" && cuts() === 1, "ход прерван");
    await toldAgy("снова", 2);
    expect((await hook(0)).slice(0, -1).join("") === memo("я".repeat(100_000))).toBe(true);
  });

  it("Claude Code: вложение, положенное посреди хода, уходит процессу сразу — на границе шага, без начала хода; со следующим сообщением второй раз не идёт", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    await told("работай");
    state("running");
    await until(() => s.state === "busy", "ход идёт");
    attach("Правило А", "att-1");
    await until(() => st!.proc(CS).inputs.length === 2, "вложение у процесса");
    // next — процесс берёт его на границе шага; shouldQuery: false — если ход успел кончиться, вызова модели оно не начинает
    expect(st!.proc(CS).inputs[1]).toMatchObject({ uuid: "att-1", priority: "next", shouldQuery: false, message: { content: memo("Правило А") } });
    // ход взял оба: строки сняты, записью стало только сообщение
    await st!.turn(CS);
    expect(rows()).toHaveLength(0);
    expect(inWords()).toEqual(["работай"]);
    // взятое вложение записью не стало: след — строка журнала с местом записи разговора, после которой ход его взял
    expect(st!.journal().filter((l) => l.msg === "attach")).toMatchObject([{ callsign: CS, name: "memory", message: "att-1", seq: st!.talk().findLast((r) => r.kind === "in")!.seq }]);
    await told("дальше");
    expect(st!.proc(CS).inputs[2]!.message.content).toBe("дальше");
  });

  // чьё: находка 23 дек. — вложение, ушедшее вместе со сжатием, новому контексту дают второй раз
  it("процесс занят приказом: вложение не уходит ни само, ни с сообщением, пришедшим за приказом; ход взял сообщение — вложение уходит ему, один раз", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    attach("Правило А", "att-1");
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: true });
    await st!.settle(CS);
    state("running");
    await until(() => s.state === "busy", "приказ исполняется");
    await told("Что в правиле?");
    const sent = () => st!.proc(CS).inputs.map((i) => i.message.content);
    expect(sent()).toEqual(["/compact", "Что в правиле?"]);
    // процесс взял сообщение, не назвав «свободна» между сжатием и ходом
    const { uuid, message } = st!.proc(CS).inputs[1]!;
    st!.proc(CS).send({ type: "user", uuid, message, isReplay: true, parent_tool_use_id: null });
    await until(() => sent().length === 3, "вложение у процесса");
    expect(sent()[2]).toBe(memo("Правило А"));
    await st!.turn(CS);
    await told("ещё раз");
    expect(sent().slice(3)).toEqual(["ещё раз"]);
  });

  it("вложение переживает перезапуск Host: процесс тот же, оно уходит со следующим сообщением один раз", async () => {
    const old = await fleet();
    await old.open("site", CLAUDE);
    attach("Правило А");
    await old.settle(CS);
    await old.kernel.shutdown("подмена");
    st = await stand({ home: old.home, holders: old.holders, modules: [chat(), model()], start: false });
    serve(st);
    await st.kernel.start();
    await until(() => session()?.state === "idle", "сессия подключена к пережившему процессу");
    expect(st.proc(CS).inputs).toHaveLength(0);
    expect(rows()).toHaveLength(1);

    await told("Что в правиле?");
    await told("ещё раз");
    const sent = st.proc(CS).inputs.map((i) => i.message.content);
    expect(sent).toEqual([[{ type: "text", text: memo("Правило А") }, { type: "text", text: "Что в правиле?" }], "ещё раз"]);
  });

  it("отмена и остановка: снятое вложение не уходит; сообщение снято остановкой, не дойдя до хода, — его вложение уходит со следующим", async () => {
    await fleet();
    const { s } = await st!.open("site", CLAUDE);
    attach("лишнее", "att-1");
    attach("Правило А", "att-2");
    // та же отмена, что у сообщения очереди ввода
    expect(await s.unsay("att-1")).toBe(true);
    await told("первое");
    expect(st!.proc(CS).inputs[0]!.message.content).toEqual([{ type: "text", text: memo("Правило А") }, { type: "text", text: "первое" }]);
    // процесс остановлен, ход сообщение не взял: оно снято, вложение — снова строка очереди
    expect((await st!.request("session.stop", { to: CS }, PULT)).ok).toBe(true);
    expect(rows().map(([id, w]) => [id, w.opts?.attach])).toEqual([["att-2", "memory"]]);
    expect((await st!.request("session.start", { to: CS }, PULT)).ok).toBe(true);
    await until(() => s.state === "idle", "сессия поднята");
    await told("второе");
    expect(st!.proc(CS).inputs.at(-1)!.message.content).toEqual([{ type: "text", text: memo("Правило А") }, { type: "text", text: "второе" }]);
  });
});
