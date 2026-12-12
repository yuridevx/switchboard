// Вложение — строка очереди ввода сессии, которая сама ход не начинает: текст в контекст уходит харнесу вместе со следующим сообщением,
// перед его словами; посреди хода — на границе шага, если харнес берёт там ввод. Один механизм на оба движка: у Claude Code вложение —
// блок текста, у agy — ресурс в том же prompt. На стенде — настоящее ядро, чат и «модель сессии», поддельные SDK и agy.
// чьё: слово пользователя (дизайн «память проекта — папка в git», доставка) — «память приходит сообщением на новом шаге, не хуками, на Claude и Antigravity»
import { mkdtempSync, realpathSync } from "node:fs";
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

  // чьё: факт — разговор пробы на проде 12 дек. 2026: agy отдал модели первые 192 000 байт ввода, задача после памяти не дошла
  it("agy: вложение длиннее ввода, который agy отдаёт модели, — слова сообщения уходят первыми, вложение за ними; в журнале строка agy.input_cut с числом байт", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    await until(() => !!st!.agy(CS) && s.state === "idle", "agy готов");
    const big = memo("я".repeat(100_000));
    attach("я".repeat(100_000));
    await toldAgy("задача", 1);
    const sent = st!.agy(CS).prompts[0]!.prompt as Array<{ type: string; text?: string; resource?: { uri: string; text: string } }>;
    expect(sent.map((b) => b.type)).toEqual(["text", "resource"]);
    expect(sent[0]!.text).toBe("задача");
    expect(sent[1]!.resource!.uri).toBe("fleet://memory");
    expect(sent[1]!.resource!.text === big).toBe(true);
    const line = st!.journal().find((l) => l.msg === "agy.input_cut")!;
    expect(line).toMatchObject({ level: "warn", callsign: CS });
    expect(String(line.why)).toContain(`${Buffer.byteLength(big) + Buffer.byteLength("задача")} байт`);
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
