// Эталоны движка agy: сессию на аккаунте Antigravity ведёт официальный агент Google в режиме сервера ACP. На стенде — настоящее ядро,
// модуль «модель сессии» и чат, поддельный посредник машины, поддельный процесс agy у поддельного держателя (stand/agy.ts). Источник свойства — над каждым эталоном.
import { spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { ANTIGRAVITY, denialOf, openPort, type Mode, RULES, type TalkRecord, transcript as viewOf } from "@sb/protocol";
import { testPort } from "@sb/protocol/testing";
import type { Module } from "../src/core/contract.ts";
import { hookScript } from "../src/core/engine/agy.ts";
import type { Hold } from "../src/core/holders.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as points } from "../src/modules/points/points.ts";
import { make as work } from "../src/modules/work/work.ts";
import { AGY_BIN, amend, crashed, FakeProxy, MACHINE_PASS, probe, signal, stand, until, type Says, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const PULT = "pult~yuri@example.com";
const G1 = "g1@example.com";
const NEON = "gemini-4-neon-high";
const GEMINI = { key: "gemini", model: NEON };
const LOW = "gemini-4-neon-low";
/** Варианты вопроса о разрешении, как их шлёт agy: «разрешить раз» и «отказать раз» — не первые, выбор по первому варианту виден. */
const OPTIONS = [{ optionId: "always", kind: "allow_always", name: "Always allow" }, { optionId: "once", kind: "allow_once", name: "Allow" }, { optionId: "reject", kind: "reject_once", name: "Reject" }];

/** Флот на стенде: один аккаунт Antigravity у служб, каталог провайдера gemini, модуль «модель сессии» и чат; more — модули сверх них. */
async function fleet(...more: Module[]): Promise<Stand> {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  st = await stand({ home, modules: [chat(), model(), ...more] });
  return answering(st);
}
/** Службы стенда отвечают аккаунтом Antigravity и каталогом провайдера gemini. */
function answering(s: Stand): Stand {
  s.services.handlers["keys.list"] = () => ({ keys: [{ name: G1, protocol: "gemini", at: 1, tail: "tail" }] });
  s.services.handlers["keys.models"] = () => ({ models: [{ id: NEON, window: 1_000_000 }] });
  return s;
}
/** Подмена Host: прежний останавливается, процессы у держателей живут; новый Host на той же папке и тех же держателях подключается к ним.
 *  Службы отвечают до старта нового ядра. between — что процесс делает, пока Host нет. */
async function swap({ between, ...more }: { agy?: () => string | undefined; between?: () => void } = {}): Promise<Stand> {
  const { home, holders } = st!;
  await st!.kernel.shutdown("подмена");
  between?.();
  st = answering(await stand({ home, holders, modules: [chat(), model()], start: false, ...more }));
  await st.kernel.start();
  return st;
}
/** Сообщение человека принято; ход дошёл до нынешнего процесса agy — n-й ход этого процесса. */
const say = async (text: string, n: number, more: Record<string, unknown> = {}) => {
  expect((await st!.request("message", { to: CS, text, ...more }, PULT)).ok).toBe(true);
  await until(() => st!.agy(CS)?.prompts.length === n, `ход ${n} у agy`);
};
const row = () => st!.link.rows(CS).at(-1)?.row as any;
/** Секреты, которые посредник стенда подписал общему входу agy и двери событий. */
const ENTRY = FakeProxy.secretOf("agy"), HOOK = FakeProxy.secretOf("agy-hook");
/** Адрес двери событий движка agy — тот, что назван в файле хуков папки данных. */
const hookDoor = (home = st!.home) => String(JSON.parse(readFileSync(join(home, "agy", "config", "hooks.json"), "utf8")).fleet.Stop[0].command).split(" ").at(-1)!;

describe("движок agy", () => {
  // чьё: дизайн «Gemini во флоте» — узел «Движок agy»; факты опытов 2 дек.
  it("запуск: acp с папкой данных в папке Host, «разрешено всё» флагом, адрес модели — дверь посредника с номером сессии; session/new несёт папку, сервер инструментов флота формой ACP и добавку с позывным; модель — session/set_model; номер разговора — от agy", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await agy.settle();
    const proxyAt = st!.proxy.door;
    expect(agy.command).toBe(AGY_BIN);
    expect(agy.args).toEqual(["acp", "--disable-telemetry", "--gemini-dir", join(st!.home, "agy"), "--dangerously-skip-permissions", "--cloud_code_endpoint", `${proxyAt}/agy/${s.rec.serial}`]);
    expect(agy.env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true");
    expect(agy.requests.map((r) => r.method)).toEqual(["initialize", "session/new", "session/set_model"]);
    const opened = agy.of("session/new")[0];
    expect(opened.cwd).toBe(s.rec.cwd);
    expect(opened.mcpServers.find((x: { name: string }) => x.name === "fleet")).toEqual({
      type: "http", name: "fleet", url: `${proxyAt}/mcp`,
      // чего харнес не умеет, модели не объявляют: сервер инструментов узнаёт об этом заголовком
      headers: [{ name: "Authorization", value: `Bearer ${FakeProxy.secretOf(s.rec.serial)}` }, { name: "x-sb-tools-lack", value: "turn_end" }, { name: "x-sb-answer-budget", value: "10000" }],
    });
    expect(await st!.request("turn.end", { to: CS }, CS)).toMatchObject({ ok: false, error: "not_supported", why: expect.stringContaining("не умеет") });
    expect(opened._meta.antigravity.systemPrompt.append).toContain(CS);
    // чьё: факт опыта 23 дек. — инструкций сервера agy модели не показывает: правила флота несёт добавка
    expect(opened._meta.antigravity.systemPrompt.append.split(RULES)).toHaveLength(2);
    expect(opened._meta.antigravity.systemPrompt.append).not.toContain("её конец разбудит тебя");
    expect(agy.of("session/set_model")).toEqual([{ sessionId: agy.sid, modelId: NEON }]);
    expect(agy.sid).not.toBe("");
    expect(s.rec.sessionId).toBe(agy.sid);
    expect(st!.journal().filter((l) => l.msg === "agy.tools_late")).toEqual([]);
  });

  // чьё: факт опыта 4 дек. 2026 (agy 1.5.23, тикет «сессия agy не знает инструмент флота на первом ходу»): agy ждёт серверы инструментов
  // в session/new не дольше 5 с и открывает разговор без них, сигнала о приходе инструментов в ACP нет
  it("agy открывал разговор дольше предела ожидания серверов инструментов: сессия открыта, в журнале строка agy.tools_late со сроком", async () => {
    await fleet();
    st!.holders.agyHoldNew = true;
    const opening = st!.open("site", GEMINI);
    await until(() => st!.agy(CS)?.of("session/new").length === 1, "agy получил session/new");
    st!.clock.advance(5_000);
    st!.agy(CS).releaseNew();
    const { s } = await opening;
    await st!.agy(CS).settle();
    expect(s.rec.sessionId).toBe(st!.agy(CS).sid);
    expect(st!.journal().filter((l) => l.msg === "agy.tools_late").map((l) => [l.level, l.callsign, l.why])).toEqual([
      ["warn", CS, "agy открывал разговор 5000 мс — дольше 5 с ожидания серверов инструментов: их инструменты дойдут до него после открытия, вызов до того он отклонит как unknown tool"],
    ]);
  });

  // чьё: факт опыта 23 дек. 2026 (agy 1.6.1): два agy, открывая разговор разом, мешают друг другу писать формы инструментов в общую папку,
  // и проигравший весь разговор несёт модели все объявления сервера вместо имён
  it("две сессии agy открываются разом: вторая просит разговор, когда первая свой получила", async () => {
    await fleet();
    st!.holders.agyHoldNew = true;
    const asked = (cs: string) => st!.agy(cs)?.of("session/new").length ?? 0;
    const first = st!.open("site", GEMINI), second = st!.open("next", GEMINI);
    await until(() => asked(CS) + asked("next@laptop") === 1 && st!.agy(CS)?.of("initialize").length === 1 && st!.agy("next@laptop")?.of("initialize").length === 1, "разговор просит одна");
    const [one, two] = asked(CS) ? [CS, "next@laptop"] : ["next@laptop", CS];
    await st!.agy(two).settle();
    expect(asked(two)).toBe(0);
    st!.agy(one).releaseNew();
    await until(() => asked(two) === 1, "вторая просит разговор");
    st!.agy(two).releaseNew();
    expect((await Promise.all([first, second])).map((x) => x.s.state)).toEqual(["idle", "idle"]);
  });

  // чьё: слово пользователя 2 нояб. — «у всех операций должен быть лимит»; code-chief 23 дек.: зависший не держит остальных
  it("agy завис, открывая разговор: через 10 с разговор просит следующая сессия", async () => {
    await fleet();
    st!.holders.agyHoldNew = true;
    const asked = (cs: string) => st!.agy(cs)?.of("session/new").length ?? 0;
    const stuck = st!.open("site", GEMINI);
    await until(() => asked(CS) === 1, "первая просит разговор");
    const next = st!.open("next", GEMINI);
    await until(() => st!.agy("next@laptop")?.of("initialize").length === 1, "вторая поднялась");
    await st!.agy("next@laptop").settle();
    expect(asked("next@laptop")).toBe(0);
    st!.clock.advance(10_000);
    expect((await next).s.state).toBe("idle");
    st!.agy(CS).releaseNew();
    expect((await stuck).s.state).toBe("idle");
  });

  /** Компьютер перезагружен: n сессий agy поднимаются разом. held — просьбы открыть разговор, на которые ответит тест. */
  async function rebooted(n: number) {
    await fleet();
    for (let i = 0; i < n; i++) {
      await st!.open(`g${i}`, GEMINI);
      const a = st!.agy(`g${i}@laptop`);
      mkdirSync(dirname(a.conversation(a.sid)), { recursive: true });
      writeFileSync(a.conversation(a.sid), "");
    }
    const was = st!;
    st = answering(await crashed(was, { modules: [chat(), model()], start: false }));
    await was.holders.reboot();
    const held: Array<() => void> = [];
    was.holders.agyOpening = (answer) => (held.push(answer), signal());
    const up = st.kernel.start();
    await until(() => st!.holders.agys.size === n && [...st!.holders.agys.values()].every((a) => a.of("initialize").length), "процессы поднялись");
    return { held, up, states: () => [...st!.kernel.sessions.values()].map((s) => s.state) };
  }

  // чьё: совет prod77 (Opus, 24 дек.) — 60 с готовности шли и у ждущих очереди: при 5 с на разговор из 24 снимались 15
  it("компьютер перезагружен, 24 сессии agy, каждый разговор открывается 5 с: поднялись все, по пределу не снята ни одна", async () => {
    const { held, up, states } = await rebooted(24);
    for (let i = 0; i < 24; i++) {
      await until(() => held.length === 1, `разговор просит ${i + 1}-я`);
      st!.clock.advance(5_000);
      held.shift()!();
      // разговор открыт — дальше процесс отвечает сам: часы стоят, пока он не готов
      await until(() => states().filter((x) => x === "idle").length === i + 1, `готова ${i + 1}-я`);
    }
    await up;
    expect(st!.journal().filter((l) => l.msg === "initialize_late")).toEqual([]);
    expect(st!.holders.agys.size).toBe(24);
  }, 60_000);

  // чьё: та же находка — снятый процесс из очереди не выходил и держал следующих ещё 10 с
  it("сессию остановили, пока она ждала очереди: следующая просит разговор сразу за идущей", async () => {
    const { held, states } = await rebooted(3);
    await until(() => held.length === 1, "разговор просит первая");
    const waits = [...st!.holders.agys].filter(([, a]) => !a.of("session/resume").length).map(([cs]) => cs);
    expect(waits).toHaveLength(2);
    expect((await st!.request("session.stop", { to: waits[0]! }, PULT)).ok).toBe(true);
    held.shift()!();
    // часы стоят: предел на зависшего ждать не нужно
    await until(() => held.length === 1, "разговор просит третья");
    held.shift()!();
    await until(() => states().filter((x) => x === "idle").length === 2, "две другие свободны");
    expect(states().sort()).toEqual(["idle", "idle", "stopped"]);
  });

  // чьё: слово пользователя 2 нояб. — «у всех операций должен быть лимит»
  it("дождалась очереди, а agy открывать разговор завис: предел готовности идёт от её очереди и снимает её", async () => {
    const { held } = await rebooted(2);
    await until(() => held.length === 1, "разговор просит первая");
    const [first] = [...st!.holders.agys].find(([, a]) => a.of("session/resume").length)!;
    st!.clock.advance(59_000);
    expect(st!.journal().some((l) => l.msg === "initialize_late")).toBe(false);
    st!.clock.advance(1_000);
    await until(() => st!.journal().some((l) => l.msg === "initialize_late"), "предел готовности");
    expect(st!.journal().filter((l) => l.msg === "initialize_late").map((l) => l.callsign)).toEqual([first]);
  });

  // чьё: слово пользователя 2 дек. — «протокол записи истории универсальный»; дизайн «Gemini во флоте», эталон 2 «тот же ход записями от любого харнеса»
  it("ход записями: входящее, ответ с рассуждением, текстом и вызовом команды, итог инструмента, ответ со счётом токенов и конец хода — места подряд; в ходе busy, после — idle", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("запусти echo", 1);
    expect(agy.prompts[0]).toEqual({ sessionId: agy.sid, prompt: [{ type: "text", text: "запусти echo" }] });
    await agy.settle();
    expect(s.state).toBe("busy");
    agy.think("нужна одна команда");
    agy.say("запускаю");
    agy.call("t1", "run_command", "execute", { CommandLine: "echo 1" });
    // инструмент сервера, не объявленный модели: у agy это его call_mcp_tool видом execute (проба 23 дек. 2026, agy 1.6.1), в записи — сам инструмент
    agy.call("t2", "call_mcp_tool", "execute", { ServerName: "fleet", ToolName: "log_query", Arguments: { limit: 5 } });
    agy.result("t1", "1");
    agy.result("t2", "{}");
    agy.say("сделано");
    agy.end("end_turn", { inputTokens: 100, outputTokens: 20, cachedReadTokens: 5 });
    await until(() => s.state === "idle", "ход кончился");
    const got = st!.talk();
    expect(got.map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "out"], [4, "tool"], [5, "tool"], [6, "out"], [7, "end"]]);
    expect(got[0]).toMatchObject({ kind: "in", from: PULT, text: "запусти echo" });
    expect(got[1]).toMatchObject({
      kind: "out", harness: "agy", model: NEON,
      parts: [{ t: "think", text: "нужна одна команда" }, { t: "text", text: "запускаю" }, { t: "call", id: "t1", tool: "run_command", kind: "command", input: { command: "echo 1" } }],
    });
    expect(got[2]).toMatchObject({ kind: "out", parts: [{ t: "call", id: "t2", tool: "mcp_fleet_log_query", kind: "other", input: { limit: 5 } }] });
    expect(got[3]).toMatchObject({ kind: "tool", id: "t1", text: "1" });
    expect(got[5]).toMatchObject({ kind: "out", harness: "agy", parts: [{ t: "text", text: "сделано" }] });
    expect(got[5]!.kind === "out" && got[5]!.usage).toEqual({ in: 100, out: 20, cached: 5 });
    expect(got[6]).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
  });

  // чьё: слово code-front 23 дек. (w847); формы — факт: вызовы настоящей agy из её разговоров, 23 дек. — список дел {steps: [{status, title}]}, у правки
  // одна замена либо список Edits. До того список дел лежал в записи сырым, а от правки списком оставался один путь
  it("список дел agy — родом «список дел» в общих полях, правка списком — со всеми заменами; одна замена и файл целиком — как были", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS), steps = [["done", "разобрать"], ["in_progress", "править"], ["pending", "проверить"], ["skipped", "замерить"]].map(([status, title]) => ({ status, title }));
    await say("правь", 1);
    await agy.settle();
    agy.call("t1", "update_steps", "other", { steps });
    agy.result("t1", "ok");
    agy.call("t2", "edit_file", "edit", { Path: "/repo/a.ts", Edits: [{ Target: "один", Replacement: "раз" }, { Target: "два", Replacement: "" }] });
    agy.result("t2", "ok");
    agy.call("t3", "edit_file", "edit", { Path: "/repo/a.ts", Target: "три", Replacement: "тройка" });
    agy.result("t3", "ok");
    agy.call("t4", "write_file", "edit", { Path: "/repo/b.ts", Content: "новый" });
    agy.result("t4", "ok");
    agy.end("end_turn", { inputTokens: 1, outputTokens: 1 });
    await until(() => st!.talk().at(-1)?.kind === "end", "ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "out" ? r.parts : [])).flatMap((p) => (p.t === "call" ? [[p.tool, p.kind, p.input]] : []))).toEqual([
      ["update_steps", "todos", { todos: [{ content: "разобрать", status: "completed" }, { content: "править", status: "in_progress" }, { content: "проверить", status: "pending" }, { content: "замерить", status: "skipped" }] }],
      ["edit_file", "edit", { path: "/repo/a.ts", edits: [{ old: "один", new: "раз" }, { old: "два", new: "" }] }],
      ["edit_file", "edit", { path: "/repo/a.ts", old: "три", new: "тройка" }],
      ["write_file", "edit", { path: "/repo/b.ts", content: "новый" }],
    ]);
  });

  // чьё: слово владельца 16 дек. — «Число делай»; закреплено: размышление — часть выхода, ноль — «не размышляла». Факт — проба 22 дек.,
  // agy 1.6.1: ответ 5 токенов и размышление 7 — outputTokens 12, thoughtTokens 7
  it("число размышления — в счёте последнего ответа хода, выход прежний; назван ноль — ноль", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    for (const [n, thoughtTokens] of [[1, 25], [2, 0]] as const) {
      await say(`ход ${n}`, n);
      agy.say("готово");
      agy.end("end_turn", { inputTokens: 100, outputTokens: 40, thoughtTokens });
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n, "ход кончился");
    }
    expect(st!.talk().flatMap((r) => (r.kind === "out" ? [r.usage] : []))).toEqual([{ in: 100, out: 40, think: 25 }, { in: 100, out: 40, think: 0 }]);
  });

  // чьё: слово владельца 17 дек. «баг в гемини возможно и в кодексе»; факт пробы 17 дек. — agy 1.5.31 на чтение jpg отдаёт в ACP только
  // текст «Showing binary file of type image/jpeg», содержимого картинки в итоге вызова нет
  it("чтение картинки: итог вызова несёт саму картинку с диска, а не слово agy о двоичном файле; чтение текста — текстом", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    const jpg = Buffer.from("не настоящая картинка, но байты те же");
    writeFileSync(join(st!.home, "sheet.jpg"), jpg);
    await say("прочитай картинку", 1);
    await agy.settle();
    agy.call("t1", "read_file", "read", { Path: join(st!.home, "sheet.jpg") });
    agy.result("t1", "Showing binary file of type image/jpeg");
    agy.call("t2", "read_file", "read", { Path: join(st!.home, "notes.txt") });
    agy.result("t2", "заметки");
    // чьё: совет prod53 (17 дек.) — пустой файл картинкой не прикладывается; текст итога, который не слово о двоичном файле, остаётся
    writeFileSync(join(st!.home, "empty.png"), "");
    agy.call("t3", "read_file", "read", { Path: join(st!.home, "empty.png") });
    agy.result("t3", "");
    agy.call("t4", "read_file", "read", { Path: join(st!.home, "sheet.jpg") });
    agy.result("t4", "строки 1–3 файла");
    agy.end();
    await until(() => s.state === "idle", "ход кончился");
    const [pic, text, empty, said] = st!.talk().filter((r) => r.kind === "tool");
    expect("pics" in empty!).toBe(false);
    expect(said).toMatchObject({ id: "t4", text: "строки 1–3 файла", pics: [{ name: "sheet.jpg" }] });
    expect(pic).toMatchObject({ id: "t1", text: "", pics: [{ name: "sheet.jpg", hash: createHash("sha256").update(jpg).digest("hex"), size: jpg.length }] });
    expect(text).toMatchObject({ id: "t2", text: "заметки" });
    expect("pics" in text!).toBe(false);
  });

  // чьё: факт 2 дек. — session/cancel: ход кончается cancelled, сессия жива
  it("прерывание: срочное сообщение посреди хода — agy получил session/cancel, конец хода «прерван»; тот же процесс берёт следующий ход", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("долгая задача", 1);
    agy.say("начинаю");
    await say("стоп", 2, { priority: "now" });
    expect(agy.notes).toEqual([{ method: "session/cancel", params: { sessionId: agy.sid } }]);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "стоп" }]);
    agy.say("остановился");
    agy.end();
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 2 && s.state === "idle", "второй ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "end" ? [[r.stop, r.halt]] : []))).toEqual([["interrupted", { why: "message", by: PULT }], ["done", undefined]]);
    expect(st!.holders.spawns).toHaveLength(1);
    // запись о процессе сессии называет программу сессии: её имя и версию держатель получает от Host, путь файла — команда
    expect([st!.holders.spawns[0]!.program, st!.holders.spawns[0]!.command]).toEqual([{ name: "agy", version: ANTIGRAVITY.version }, AGY_BIN]);
  });

  // чьё: слово пользователя 4 нояб. — новая сессия в «разрешено всё»; факт — у agy это флаг запуска. Дизайн «Gemini во флоте», эталон 13
  it("эталон 13 «Разрешение и „разрешено всё“»: режим ask ждёт нового процесса; новый процесс без флага продолжает тот же разговор; вопрос agy о разрешении решает человек: «да» — allow_once, «нет» — reject_once", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const first = st!.agy(CS);
    expect(first.args).toContain("--dangerously-skip-permissions");
    await say("работай", 1);
    const r = await st!.request("session.update", { to: CS, patch: { mode: "ask" } }, PULT);
    expect(r.ok).toBe(true);
    expect((r.result as { later: string[] }).later).toContain("mode");
    // режим ждёт нового процесса: правка его не ставит и после хода; новый процесс — по просьбе
    await first.settle();
    first.end();
    await until(() => s.state === "idle", "ход кончился");
    expect([st!.holders.spawns.length, s.rec.waits]).toEqual([1, ["mode"]]);
    await s.restart(PULT);
    const second = st!.agy(CS);
    expect(second.args).not.toContain("--dangerously-skip-permissions");
    expect(second.requests.map((x) => x.method)).toEqual(["initialize", "session/resume", "session/set_model", "session/set_mode"]);
    expect(second.of("session/resume")[0]).toMatchObject({ sessionId: first.sid, cwd: s.rec.cwd });
    expect(s.rec.sessionId).toBe(first.sid);

    // вопрос о разрешении в ходе: ответ человека — выбор варианта agy
    await say("удали x", 1);
    const decided = async (id: string, answer: unknown, options = OPTIONS) => {
      const early: { v?: unknown } = {};
      const asked = second.ask({ toolCallId: id, name: "run_command", rawInput: { CommandLine: "cd x\nrm -rf x" } }, options);
      void asked.then((v) => ((early.v = v), signal()));
      await until(() => row()?.ask?.id === id || early.v, `вопрос ${id} в строке`);
      // ответ пришёл agy раньше, чем человек его увидел, — его решил не человек
      expect(early.v).toBeUndefined();
      expect(row().ask).toMatchObject({ id, kind: "permission", title: "Команда", text: "cd x\nrm -rf x", options: [{ label: "Разрешить" }, { label: "Отклонить" }] });
      expect((await st!.request("answer", { to: CS, ask: id, answer }, PULT)).ok).toBe(true);
      return asked;
    };
    expect(await decided("p-1", "allow")).toEqual({ outcome: { outcome: "selected", optionId: "once" } });
    expect(await decided("p-2", { action: "deny", message: "не надо" })).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
    // чьё: тикет «отказ человека не превращается в разрешение» — совет группы «ядро Host». Варианта своего вида нет — вопрос отменён:
    // первый вариант списка не уходит ни на отказ, ни на разрешение
    const ALLOWS = OPTIONS.filter((x) => x.kind !== "reject_once");
    expect(await decided("p-3", { action: "deny", message: "не надо" }, ALLOWS)).toEqual({ outcome: { outcome: "cancelled" } });
    expect(await decided("p-4", "allow", OPTIONS.filter((x) => x.kind !== "allow_once"))).toEqual({ outcome: { outcome: "cancelled" } });
    expect(st!.journal().filter((l) => l.msg === "agy.permission_no_option").map((l) => l.why)).toEqual([
      "у вопроса agy о разрешении нет варианта reject_once: вопрос отменён, варианты — allow_always, allow_once",
      "у вопроса agy о разрешении нет варианта allow_once: вопрос отменён, варианты — allow_always, reject_once",
    ]);
    second.end();
    await until(() => s.state === "idle", "ход кончился");
  });

  // чьё: факт 2 дек. — с refresh-токеном agy обновляет вход мимо прокси и ломается; устав — вход человека не трогаем. Дизайн «Gemini во флоте», эталон 16
  // чьё: факт 3 дек. — на Windows-машине дев-флота без файла session/new отвечает «Authentication required», с файлом открывает разговор: файл кладётся на любой ОС
  // чьё: решение совета 3 дек. (дизайн «Пропуск машины не виден соседям») — в записи входа секрет Host для agy; файл — Host: пишется при каждом запуске
  it("эталон 16 «Запись-заглушка»: запись входа без refresh-токена, вход consumer — файлом на любой ОС; вместо токена — секрет общего входа agy от посредника, файл сверяется при каждом запуске", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const login = join(st!.home, "agy", "antigravity-cli", "antigravity-oauth-token");
    const text = readFileSync(login, "utf8");
    expect(JSON.parse(text)).toMatchObject({ auth_method: "consumer" });
    expect(text).not.toContain("refresh_token");
    expect(JSON.parse(text).token.access_token).toBe(ENTRY);
    // прежнее слово-заглушка в лежащем файле не остаётся
    writeFileSync(login, JSON.stringify({ token: { access_token: "fleet" } }));
    await st!.open("other", GEMINI);
    expect(st!.agy("other@laptop").requests.map((x) => x.method)).toContain("session/new");
    expect(JSON.parse(readFileSync(login, "utf8")).token.access_token).toBe(ENTRY);
    // секрета нет ни в строке запуска agy, ни в строке запуска хука
    const hooks = readFileSync(join(st!.home, "agy", "config", "hooks.json"), "utf8");
    for (const line of [JSON.stringify(st!.agy(CS).args), JSON.stringify(st!.agy("other@laptop").args), hooks]) for (const secret of [ENTRY, HOOK]) expect(line).not.toContain(secret);
    // секрет двери событий — файлом рядом со скриптом хука
    expect(readFileSync(join(st!.home, "agy", "fleet-hook.key"), "utf8")).toBe(HOOK);
    // оба секрета Host спросил у посредника, своего корня секретов у него нет
    expect(st!.proxy.of("proxy.secret").map((f) => f.who)).toEqual(expect.arrayContaining(["agy", "agy-hook"]));
    expect(existsSync(join(st!.home, "secret"))).toBe(false);
  });

  // чьё: условие совета к дизайну «посредник — часть машины», блок «секрет» (тикет pmx6r0757-261): пропуска машины у сессии нет
  it("пропуска машины нет ни в строке запуска agy, ни в его окружении, ни в запросах ему, ни в файлах папки данных agy", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await agy.settle();
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)]));
    const data = files(join(st!.home, "agy"));
    expect(data.length).toBeGreaterThan(3);
    for (const text of [JSON.stringify(agy.args), JSON.stringify(agy.env), JSON.stringify(agy.requests), ...data.map((f) => readFileSync(f, "utf8"))]) expect(text).not.toContain(MACHINE_PASS);
  });

  // чьё: устав — «процесс claude умер — один resume»
  it("процесс умер: сессия поднята снова, новый процесс продолжает разговор agy — session/resume с его номером, а не session/new", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const first = st!.agy(CS);
    await say("раз", 1);
    first.end();
    await until(() => s.state === "idle", "ход кончился");
    expect(s.rec.sessionId).toBe(first.sid);
    first.exit(1, "упал");
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "resume");
    const second = st!.agy(CS);
    expect(second).not.toBe(first);
    expect(second.requests.map((x) => x.method)).toEqual(["initialize", "session/resume", "session/set_model"]);
    expect(second.of("session/resume")[0]).toMatchObject({ sessionId: first.sid, cwd: s.rec.cwd });
    expect(s.rec.sessionId).toBe(first.sid);
  });

  // устав, ожидаемая ветка — «keeper подменил Host: держатели живут, Host подключается к своим»; находка живого сьюта Ф16
  it("подмена Host при свободной сессии: новый Host подключается к тому же процессу agy, сессия свободна и берёт ввод — новый ход доходит до конца", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("раз", 1);
    agy.say("готово");
    agy.end();
    await until(() => s.state === "idle", "ход кончился");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && again.launched === "attach", "подключение к процессу agy");
    expect(st!.agy(CS)).toBe(agy);
    expect(st!.holders.spawns).toHaveLength(1);
    await say("два", 2);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "два" }]);
    agy.say("и это готово");
    agy.end();
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 2 && again.state === "idle", "второй ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "end" ? [r.stop] : []))).toEqual(["done", "done"]);
  });

  // устав, ожидаемая ветка — «keeper подменил Host: держатели живут, Host подключается к своим»; находка живого сьюта Ф21
  it("подмена Host посреди хода с вызовом инструмента: запись вызова одна, итог инструмента один, конец хода — ответом на прежний session/prompt; места подряд; следующий ввод уходит agy", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("запусти echo", 1);
    agy.say("запускаю");
    agy.call("t1", "run_command", "execute", { CommandLine: "echo 1" });
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова до подмены");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2, "подключение к процессу agy");
    expect(again.state).toBe("busy");
    // ход идёт у того же процесса: продолжение вызова и конец — новому Host
    agy.result("t1", "1");
    agy.say("сделано");
    agy.end("end_turn");
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    const got = st!.talk();
    expect(got.map((r) => [r.seq, r.kind])).toEqual([[1, "in"], [2, "out"], [3, "tool"], [4, "out"], [5, "end"]]);
    expect(got.filter((r) => r.kind === "out" && r.parts.some((p) => p.t === "call" && p.id === "t1"))).toHaveLength(1);
    expect(got[1]).toMatchObject({ kind: "out", parts: [{ t: "text", text: "запускаю" }, { t: "call", id: "t1", tool: "run_command", kind: "command" }] });
    expect(got.filter((r) => r.kind === "tool")).toMatchObject([{ id: "t1", text: "1" }]);
    expect(got[4]).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
    await say("ещё", 2);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "ещё" }]);
  });

  // hostcore-session-1, проверка 2; дизайн «База и сессия», блок «Принятый ввод»: движок берёт у ядра по одному сообщению и ввод в памяти не копит
  // чьё: совет prod50 (17 дек.) — у agy слово модели и «ответила» при подмене Host: слово после последнего вызова записью до конца хода
  // не становится — новому Host его куски приходят заново; «ответила» хранит запись сессии
  it("модель agy ответила, Host подменён, ход кончился при новом Host: конец хода несёт её слово, ход отвечен", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("доложи", 1);
    agy.say("подмена пережита");
    await agy.settle();
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2, "подключение к процессу agy");
    agy.end("end_turn");
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "подмена пережита" });
    expect(again.rec.last).toBeDefined();
  });

  // чьё: находка совета prod61 (Astra, Opus, Neon) — начало длинной строки подтверждалось сразу, а с ним и несохранённый вывод до него:
  // новый Host считал его потерянным и снимал живой процесс
  it("подмена Host посреди длинной строки вывода, слова до неё ещё не запись: процесс тот же, слова и строка целы", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS), held = agy.wire;
    await say("расскажи", 1);
    agy.say("начало, ");
    const line = Buffer.from(JSON.stringify({ jsonrpc: "2.0", method: "session/update", params: { sessionId: agy.sid, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "длинная строка" } } } }) + "\n");
    // снаружи начало строки не видно: ни записи, ни подтверждения оно не даёт — сигнал берётся у самого клиента держателя
    const client = (st!.kernel.sessions.get(CS) as unknown as { run: { held: Hold } }).run.held;
    let begun: unknown;
    Object.defineProperty(client, "head", { get: () => begun, set: (v) => ((begun = v), signal()) });
    // держатель режет длинную строку: первый кусок — без перевода строки
    held.write(line.subarray(0, 60));
    await until(() => begun !== undefined, "начало строки у прежнего Host");
    // всё, что прежний Host сказал держателю об этом куске, дошло: строка ввода идёт тем же соединением следом
    client.stdin.write('{"jsonrpc":"2.0","method":"after"}\n');
    await until(() => agy.notes.some((n) => n.method === "after"), "сказанное до строки ввода дошло");
    // куски одной строки держатель шлёт подряд: конец её приходит, пока Host нет
    await swap({ between: () => (held.write(line.subarray(60)), agy.end()) });
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.state === "idle" && st!.talk().some((r) => r.kind === "end"), "ход кончился");
    expect([again.launched, st!.agy(CS) === agy]).toEqual(["attach", true]);
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "начало, длинная строка" });
  });

  it("модель agy сказала слово и позвала инструмент, Host подменён, ход кончился без новых слов: ход отвечен", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("запусти echo", 1);
    agy.say("запускаю");
    agy.call("t1", "run_command", "execute", { CommandLine: "echo 1" });
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова до подмены");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2, "подключение к процессу agy");
    agy.result("t1", "1");
    agy.end("end_turn");
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(again.rec.last).toBeDefined();
  });

  it("подмена Host посреди хода с сообщением в очереди ввода: оно ждёт у ядра строкой базы, новый Host отдаёт его agy после конца хода — один раз", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("первое", 1);
    expect((await st!.request("message", { to: CS, text: "второе" }, PULT)).ok).toBe(true);
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2, "подключение к процессу agy");
    expect([again.state, agy.prompts.length]).toEqual(["busy", 1]);
    agy.end("end_turn");
    await until(() => agy.prompts.length === 2, "второе у agy");
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "второе" }]);
    agy.end("end_turn");
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 2 && again.state === "idle", "второй ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "in" ? [r.text] : []))).toEqual(["первое", "второе"]);
    expect(agy.prompts).toHaveLength(2);
  });

  // чьё: тикет «подмена Host и гонки хода» — совет группы «ядро Host»: живому процессу файл программы не нужен
  it("подмена Host, файла программы agy на машине нет (закреплённая версия сменилась): сессия подхвачена, процесс тот же и берёт ход", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("раз", 1);
    agy.end();
    await until(() => s.state === "idle", "ход кончился");
    await swap({ agy: () => undefined });
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2 && again.state !== "starting", "подключение к процессу agy");
    expect(again.state).toBe("idle");
    expect(st!.agy(CS)).toBe(agy);
    expect(st!.holders.ops.filter((x) => x.op === "kill")).toEqual([]);
    expect(st!.holders.spawns).toHaveLength(1);
    await say("два", 2);
  });

  // чьё: тикет «session.call: форма ответа по методу»
  it("session.call: чего agy не умеет — отказ not_supported словом, а не sdk_error", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    expect(await st!.request("session.call", { to: CS, method: "contextUsage" }, PULT)).toMatchObject({ ok: false, error: "not_supported" });
    expect(await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).toMatchObject({ ok: true, result: {} });
  });

  // чьё: тикет «действия над разговором — названные действия движка»
  it("сжатие, пока agy не объявил свою команду, — отказ not_supported с причиной, во ввод ничего не ушло", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const lines = () => st!.agy(CS).prompts.length;
    const before = lines();
    // команду сжатия включает флаг опыта бэкенда agy: объявляет он её с первым ходом — до того текст ушёл бы модели обычным сообщением
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: false, error: "not_supported", why: expect.stringContaining("не объявил команду сжатия") });
    // сообщения с таким номером в разговоре agy нет — отказ его словом, а не «не умеет»
    expect(await st!.request("session.rewind", { to: CS, upto: "m1" }, PULT)).toMatchObject({ ok: false, error: "not_found", why: expect.stringMatching(/^Gemini режет разговор только по началу хода/) });
    // след: сообщение после отказов — следующий ход agy, команд Claude перед ним нет
    await say("дальше", before + 1);
    expect(st!.agy(CS).prompts.map((p) => JSON.stringify(p.prompt)).filter((t) => t.includes("/compact") || t.includes("/clear"))).toEqual([]);
  });

  // чьё: дизайн «Паритет харнесов», кусок 2 — очистка со страницы у сессии agy: тот же запрос, что у Claude (откат без названного сообщения).
  // Сколько сообщений уйдёт, называет память agy: он перечитывает разговор событиями (проба 16 дек. 2026, agy 1.5.31)
  it("очистка разговора agy запросом отката без сообщения: показ называет число ходов из памяти agy и ничего не меняет; очистка — новый разговор и отметка", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    for (const [n, text] of ["раз", "два"].entries()) {
      await say(text, n + 1);
      agy.say("готово");
      agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n + 1 && row().state === "idle", `ход ${n + 1} кончился`);
    }
    const was = agy.sid, records = st!.talk().length;
    // два сообщения человека и два ответа модели; перечитывание записей разговора не добавило
    expect(await st!.request("session.rewind", { to: CS, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2 } });
    expect([agy.of("session/load"), agy.of("session/close"), st!.talk().length]).toEqual([[expect.objectContaining({ sessionId: was })], [], records]);
    expect(await st!.request("session.rewind", { to: CS }, PULT)).toMatchObject({ ok: true, result: { gone: 2 } });
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "clear"), "отметка очистки");
    expect([agy.of("session/close"), agy.sid === was, st!.kernel.sessions.get(CS)!.rec.sessionId === agy.sid]).toEqual([[{ sessionId: was }], false, true]);
    await say("три", 3);
    expect((agy.prompts[2] as { sessionId: string }).sessionId).toBe(agy.sid);
  });

  // чьё: дизайн «Паритет харнесов», кусок 3 и пробы 16 дек. 2026 (agy 1.5.31): своих номеров сообщениям человека agy не даёт — номер флота
  // идёт ссылкой на ресурс первым блоком хода, agy возвращает её при перечитывании; откат — ветка от ответа перед сообщением
  it.each(["этой сборкой", "прежней сборкой"])("откат к сообщению у agy, разговор начат %s: место — из памяти agy по ссылке-номеру сообщения; показ ничего не меняет; откат — новый процесс на ветке от ответа перед сообщением, записей за местом у agy нет", async (began) => {
    await fleet();
    await st!.open("site", GEMINI);
    let agy = st!.agy(CS);
    for (const [n, text] of ["раз", "два", "три"].entries()) {
      await say(text, n + 1);
      agy.say("готово");
      agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n + 1 && row().state === "idle", `ход ${n + 1} кончился`);
    }
    const ins = st!.talk().filter((r) => r.kind === "in");
    // каждое сообщение ушло agy со своим номером флота
    expect(agy.links).toEqual(ins.map((r) => `message id (mid:${r.id})`));
    const was = agy.sid, second = ins[1]!.id!;
    if (began === "прежней сборкой") agy.links[1] = `message (fleet://message/${second})`;
    // второе сообщение и всё после него: два сообщения человека и два ответа; его слова — в ответе
    expect(await st!.request("session.rewind", { to: CS, upto: second, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, text: "два" } });
    // файлов харнес не возвращает: причина — о файлах, в ответе показа и отката; разговор откатывается
    expect(await st!.request("session.rewind", { to: CS, upto: second, files: true, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, text: "два", nofiles: "снимков файлов agy не ведёт: вернуть файлы к сообщению нечем" } });
    expect([agy.of("session/fork"), st!.holders.spawns.length]).toEqual([[], 1]);
    expect(await st!.request("session.rewind", { to: CS, upto: second, files: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, nofiles: "снимков файлов agy не ведёт: вернуть файлы к сообщению нечем" } });
    await until(() => st!.holders.spawns.length === 2 && row().state === "idle", "новый процесс после отката");
    expect(st!.talk().findLast((r) => r.kind === "mark" && r.what === "open")).toMatchObject({ text: "Откат к «два» · файлы не возвращены: снимков файлов agy не ведёт: вернуть файлы к сообщению нечем" });
    agy = st!.agy(CS);
    // ветка — от ответа на первое сообщение: память agy кончается им
    expect(agy.of("session/fork")).toMatchObject([{ sessionId: was, _meta: { jetbrains: { air: { fork: { messageId: "step-1" } } } } }]);
    expect([agy.sid === was, st!.kernel.sessions.get(CS)!.rec.sessionId === agy.sid, st!.kernel.sessions.get(CS)!.rec.upto]).toEqual([false, true, undefined]);
    await say("заново", 1);
    expect(agy.prompts[0]!.sessionId).toBe(agy.sid);
  });

  /** Копия до записи upto взяла прошлое из записей: своей памяти agy у неё нет, а с первым сообщением пришёл вид — есть все слова has, нет слов no. */
  const told = async (name: string, upto: number, has: string[], no: string[]) => {
    expect(await st!.request("session.open", { to: "@laptop", spec: { name }, source: { session: CS, upto } }, PULT)).toMatchObject({ ok: true });
    const copy = `${name}@laptop`;
    await until(() => st!.kernel.sessions.get(copy)?.state === "idle", "копия готова");
    const agy = st!.agy(copy);
    expect(st!.kernel.talk.after(st!.kernel.sessions.get(copy)!.rec.talk!, 0)![0]).toMatchObject({ what: "open", way: "history", from: st!.kernel.sessions.get(CS)!.rec.talk, upto });
    expect(agy.of("session/fork")).toEqual([]);
    expect((await st!.request("message", { to: copy, text: "дальше" }, PULT)).ok).toBe(true);
    await until(() => agy.prompts.length === 1, "первый ход копии");
    const got = JSON.stringify(agy.prompts[0]!.prompt);
    expect([has.filter((w) => !got.includes(w)), no.filter((w) => got.includes(w)), got.includes("дальше")]).toEqual([[], [], true]);
  };

  // чьё: слово владельца 27 дек. — «Форк отсюда» у сообщения, вставленного посреди хода, отказывал; тикет pmx6r0757-w1536
  it("копия у agy до сообщения, вставленного посреди хода: прошлое — по записям, с началом того же хода и без того, что после; и пока ход идёт; откат туда — отказ", async () => {
    const { s, agy, hook } = await pointed({});
    await say("ПЕРВОЕ", 1);
    agy.say("ОТВЕТ-1");
    agy.end();
    await until(() => s.state === "idle", "первый ход кончился");
    await say("ВТОРОЕ", 2);
    agy.call("t", "run_command", "execute", { CommandLine: "echo КОМАНДА" });
    agy.result("t", "ИТОГ");
    s.input("ВСТАВКА", { uuid: "mid", from: PULT });
    expect(await hook({ hookEventName: "PreInvocation", invocationNum: 1 })).toEqual({ injectSteps: [{ userMessage: "ВСТАВКА" }] });
    const mid = st!.talk().filter((r) => r.kind === "in").at(-1)!, before = ["ПЕРВОЕ", "ОТВЕТ-1", "ВТОРОЕ", "КОМАНДА", "ИТОГ"];
    await told("live", mid.seq - 1, before, ["ВСТАВКА"]);
    agy.say("ОТВЕТ-2");
    agy.end();
    await until(() => s.state === "idle", "второй ход кончился");
    expect(await st!.request("session.rewind", { to: CS, upto: mid.id, dry: true }, PULT)).toMatchObject({ ok: false, error: "not_found" });
    await told("done", mid.seq - 1, before, ["ВСТАВКА", "ОТВЕТ-2"]);
  });

  // чьё: стоп совета prod64 (Astra), живая проба code-dev — место бралось по прежнему ответу модели, и молчаливый ход стирался из памяти
  // вместе с выбранным, а показ обещал один; слов не было совсем — стирался весь разговор
  it.each([[["раз", "молча", "три"]], [["молча", "три"]]])("откат у agy к сообщению после хода без слов модели (%s) — отказ словами: память, процесс и разговор прежние; к самому молчаливому ходу откат идёт; копия — по записям разговора", async (texts) => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS), sid = agy.sid;
    for (const [n, text] of texts.entries()) {
      await say(text, n + 1);
      if (text !== "молча") agy.say("готово");
      agy.end("end_turn");
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n + 1 && row().state === "idle", `ход ${n + 1} кончился`);
    }
    const ins = st!.talk().filter((r) => r.kind === "in"), last = ins.at(-1)!, records = st!.talk().length;
    expect(await st!.request("session.rewind", { to: CS, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: texts.length } });
    for (const dry of [true, false]) expect(await st!.request("session.rewind", { to: CS, upto: last.id, dry }, PULT)).toMatchObject({ ok: false, error: "not_supported", why: expect.stringContaining("без слов модели") });
    expect([st!.agy(CS) === agy, agy.sid, agy.of("session/close"), agy.of("session/fork"), st!.holders.spawns.length, st!.talk().length]).toEqual([true, sid, [], [], 1, records]);
    await told("copy", last.seq - 1, ["молча"], ["три"]);
    // место перед молчаливым ходом известно: сам он уходит ровно один вместе с последним
    expect(await st!.request("session.rewind", { to: CS, upto: ins.at(-2)!.id, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, text: "молча" } });
  });

  // чьё: закреплённое «Не умеет — отказ с причиной»; факт — проба на дев-флоте 23 дек. 2026, agy 1.6.1: session/fork по месту после субагента —
  // отказ программы, а целиком и до задачи субагенту — работает. Отказ приходил сырым текстом и после перезапуска сессии
  it.each(["invoke_subagent", "swarm"])("субагент у agy (%s): откат к сообщению после него — отказ словами, процесс тот же, копия — по записям разговора; к задаче субагенту и копия целиком — памятью agy", async (tool) => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    for (const [n, text] of ["раз", "поручи", "три"].entries()) {
      await say(text, n + 1);
      if (text === "поручи") agy.help(tool);
      agy.say("готово");
      agy.end("end_turn");
      await until(() => st!.talk().filter((r) => r.kind === "end").length === n + 1 && row().state === "idle", `ход ${n + 1} кончился`);
    }
    const [, task, last] = st!.talk().filter((r) => r.kind === "in"), records = st!.talk().length;
    const copy = (name: string, upto?: number) => st!.request("session.open", { to: "@laptop", spec: { name }, source: { session: CS, ...(upto === undefined ? {} : { upto }) } }, PULT);
    for (const dry of [true, false]) expect(await st!.request("session.rewind", { to: CS, upto: last!.id, dry }, PULT)).toMatchObject({ ok: false, error: "not_supported", why: expect.stringContaining("работал субагент") });
    expect([st!.agy(CS) === agy, agy.of("session/fork"), st!.holders.spawns.length, st!.talk().length]).toEqual([true, [], 1, records]);
    await told("late", last!.seq - 1, ["раз", "поручи"], ["три"]);
    expect(await copy("whole")).toMatchObject({ ok: true });
    expect(await copy("early", task!.seq - 1)).toMatchObject({ ok: true });
    expect(await st!.request("session.rewind", { to: CS, upto: task!.id, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2, text: "поручи" } });
  });

  // чьё: находка совета о сборке 105 (16 дек.) и устав — «у всех операций должен быть лимит»: молчащий agy не держит ввод сессии без предела
  it("очистка у agy: session/close без ответа — по сроку отказ со словами в журнале, разговор прежний, следующее сообщение идёт в него же", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("раз", 1);
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    const was = agy.sid;
    agy.silentClose = true;
    await st!.kernel.sessions.get(CS)!.act("clear", []);
    await until(() => agy.of("session/close").length === 1 && st!.clock.pending().includes(60_000), "запрос закрытия ждёт срок");
    st!.clock.advance(60_000);
    await until(() => st!.journal().some((l) => l.msg === "agy.clear"), "отказ очистки в журнале");
    expect(String(st!.journal().find((l) => l.msg === "agy.clear")!.why)).toContain("не ответил на session/close за 60 с");
    expect([agy.of("session/new").length, st!.talk().filter((r) => r.kind === "mark" && r.what === "clear").length, st!.kernel.sessions.get(CS)!.rec.sessionId]).toEqual([1, 0, was]);
    await say("два", 2);
    expect(agy.prompts[1]!.sessionId).toBe(was);
  });

  it("очистка у agy: разговор закрыт, а новый не открылся — процесс закрыт с причиной в журнале; ядро поднимает новый процесс на прежнем разговоре", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("раз", 1);
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    const was = agy.sid;
    agy.failNew = "квота разговоров исчерпана";
    await s.act("clear", []);
    await until(() => st!.holders.ops.some((x) => x.op === "close_input"), "движок закрыл ввод процесса");
    expect(String(st!.journal().find((l) => l.msg === "agy.clear")!.why)).toContain("закрыл разговор и не открыл новый: квота разговоров исчерпана");
    expect(st!.talk().filter((r) => r.kind === "mark" && r.what === "clear")).toEqual([]);
    agy.exit(0);
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "новый процесс на прежнем разговоре");
    expect(st!.agy(CS).of("session/resume")[0]).toMatchObject({ sessionId: was });
    expect(s.rec.sessionId).toBe(was);
  });

  // чьё: находка 16 дек. 2026 (реверс agy 1.5.31, запись памяти проекта) — agy сжимает по команде «/compact» единственным блоком хода, когда
  // бэкенд включил её флагом опыта; конца сжатия ACP событием не называет — ход кончается без текста
  it("сжатие у agy: команда объявлена — приказ уходит единственным блоком «/compact» без ссылки-номера; agy сжал — в записях отметка сжатия", async () => {
    const { agy, hook } = await pointed({}), log = transcript(hook);
    await say("раз", 1);
    await log.at("PreInvocation");
    agy.commands(["goal", "compact", "usage"]);
    agy.filled(51_000, 1_048_576);
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: true });
    await until(() => agy.prompts.length === 2, "ход сжатия у agy");
    expect([agy.prompts[1]!.prompt, agy.links[1]]).toEqual([[{ type: "text", text: "/compact" }], ""]);
    agy.filled(9_000, 1_048_576);
    log.compact(SUMMARY);
    await log.at("Stop");
    agy.end("end_turn", { inputTokens: 5, outputTokens: 0 });
    await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "compact"), "отметка сжатия");
    expect(st!.talk().filter((r) => r.kind === "mark" && r.what === "compact")).toEqual([expect.not.objectContaining({ size: expect.anything() })]);
    // чьё: закреплено 22 дек. — отметка несёт сводку целиком, и по просьбе, и сама по себе
    expect(st!.talk().find((r) => r.kind === "mark" && r.what === "compact")).toMatchObject({ text: SUMMARY });
    await until(() => row().state === "idle", "сессия свободна после сжатия");
    // ответ agy на ход сжатия несёт счёт токенов: отметка, запись со счётом и конец хода — все три в записях, по порядку
    expect(st!.talk().slice(-3).map((r) => (r.kind === "out" ? `out ${r.usage?.in}` : r.kind))).toEqual(["mark", "out 5", "end"]);
    // чьё: находка совета prod64 (Opus), проба на agy 1.6.1 — «/compact» возвращается сообщением человека без слов модели после него: за
    // молчаливый ход оно не считается, и откат к сообщению после сжатия идёт — память кончается ответом до сжатия
    await say("два", 3);
    agy.say("готово");
    agy.end("end_turn");
    await until(() => row().state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 3, "ход после сжатия кончился");
    expect(await st!.request("session.rewind", { to: CS, dry: true }, PULT)).toMatchObject({ ok: true, result: { gone: 2 } });
    const after = st!.talk().filter((r) => r.kind === "in").at(-1)!;
    expect(await st!.request("session.rewind", { to: CS, upto: after.id }, PULT)).toMatchObject({ ok: true, result: { gone: 1, text: "два" } });
    await until(() => st!.holders.spawns.length === 2 && row().state === "idle", "новый процесс после отката");
    expect(st!.agy(CS).of("session/fork")).toMatchObject([{ _meta: { jetbrains: { air: { fork: { messageId: "step-1" } } } } }]);
  });

  // чьё: дизайн «Паритет харнесов», кусок 4 и проба 16 дек. 2026 — команды и занятость окна agy называет событиями разговора
  it("действия «команды» и «занятость контекста» у agy: список — из объявленного agy, окно — из его счёта; до первого счёта — отказ словами", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    expect(await st!.request("session.call", { to: CS, method: "contextUsage" }, PULT)).toMatchObject({ ok: false, error: "not_supported" });
    await say("раз", 1);
    agy.commands(["goal", "usage"]);
    agy.filled(51, 1_048_576);
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    expect(await st!.request("session.call", { to: CS, method: "commands" }, PULT)).toMatchObject({ ok: true, result: [{ name: "goal", about: "команда goal" }, { name: "usage", about: "команда usage" }] });
    expect(await st!.request("session.call", { to: CS, method: "contextUsage" }, PULT)).toMatchObject({ ok: true, result: { used: 51, max: 1_048_576, parts: [{ name: "Разговор", tokens: 51 }] } });
  });

  // чьё: тикет pmx6r0757-w1077 — agy называет команды один раз, и после смены Host живую сессию было не сжать, а меню «/» пустело
  it("команды, названные agy прежнему Host, знает и новый: список на месте, сжатие по просьбе идёт", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("раз", 1);
    agy.commands(["compact", "usage"]);
    agy.say("готово");
    agy.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    await swap();
    await until(() => st!.kernel.sessions.get(CS)!.state === "idle", "новый Host подключился");
    expect(await st!.request("session.call", { to: CS, method: "commands" }, PULT)).toMatchObject({ ok: true, result: [{ name: "compact" }, { name: "usage" }] });
    expect(await st!.request("session.call", { to: CS, method: "compact" }, PULT)).toMatchObject({ ok: true });
    await until(() => agy.prompts.length === 2, "ход сжатия у agy");
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "/compact" }]);
  });

  // чьё: дизайн «Паритет харнесов», кусок 3 — копия разговора у agy: свой разговор под новым номером, исходный жив
  it("копия сессии agy: новая сессия — свой разговор копией памяти исходного (session/fork), обе сессии живы и ведут разные разговоры", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const src = st!.agy(CS);
    await say("раз", 1);
    src.say("готово");
    src.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    const r = await st!.request("session.open", { to: "@laptop", spec: { name: "copy" }, source: { session: CS } }, PULT);
    expect(r).toMatchObject({ ok: true });
    const copy = "copy@laptop";
    await until(() => !!st!.agy(copy) && st!.kernel.sessions.get(copy)?.state === "idle", "копия готова");
    const twin = st!.agy(copy);
    expect(twin.of("session/fork")).toMatchObject([{ sessionId: src.sid }]);
    expect((twin.of("session/fork")[0] as { _meta?: { jetbrains?: unknown } })._meta?.jetbrains).toBeUndefined();
    expect([twin.sid === src.sid, st!.kernel.sessions.get(copy)!.rec.sessionId === twin.sid, st!.kernel.sessions.get(CS)!.rec.sessionId === src.sid]).toEqual([false, true, true]);
    // исходная сессия идёт дальше в своём разговоре
    await say("два", 2);
    expect(src.prompts[1]!.sessionId).toBe(src.sid);
  });

  // чьё: дизайн «Паритет харнесов», кусок 2 и проба 16 дек. 2026 (agy 1.5.31): очистка — session/close и session/new в том же процессе
  it("очистка у agy — новый разговор в том же процессе с той же моделью и отметкой очистки; следующее сообщение уходит в него; командой Claude во ввод ничего не ушло", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("работай", 1);
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 212_000, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end") && row().state === "idle", "ход кончился");
    const was = agy.sid;
    await s.act("clear", []);
    await say("заново", 2);
    expect(agy.of("session/close")).toEqual([{ sessionId: was }]);
    expect([agy.of("session/new").length, agy.sid === was, agy.prompts[1]!.sessionId === agy.sid, agy.of("session/set_model").at(-1)]).toEqual([2, false, true, { sessionId: agy.sid, modelId: NEON }]);
    expect(st!.holders.spawns).toHaveLength(1);
    expect(st!.talk().filter((r) => r.kind === "mark" && r.what === "clear")).toHaveLength(1);
    expect(s.rec.sessionId).toBe(agy.sid);
    expect(agy.prompts.map((p) => JSON.stringify(p.prompt)).filter((x) => x.includes("/clear"))).toEqual([]);
  });

  // чьё: закреплено «Не умеет — отказ с причиной, без обходов»; факт — проба 22 дек., agy 1.6.1: режимы default, accept-edits и plan он меняет на
  // ходу, на auto отвечает отказом
  it("режимы у agy: «правки» и «план» — его режимами, при открытии и на ходу; «авто» — отказ с причиной, документ прежний", async () => {
    await fleet();
    const { s } = await st!.open("site", { ...GEMINI, mode: "edits" });
    const agy = st!.agy(CS), modes = () => agy.of("session/set_mode").map((p) => p.modeId);
    expect([agy.args.includes("--dangerously-skip-permissions"), modes()]).toEqual([false, ["accept-edits"]]);
    expect(await st!.request("session.update", { to: CS, patch: { mode: "plan" } }, PULT)).toMatchObject({ ok: true, result: { now: ["mode"], later: [] } });
    expect(modes()).toEqual(["accept-edits", "plan"]);
    expect(await st!.request("session.update", { to: CS, patch: { mode: "auto" } }, PULT)).toMatchObject({ ok: false, error: "not_supported", why: expect.stringContaining("авто") });
    expect(s.rec.spec.mode).toBe("plan");
    // новый разговор после очистки — в том же режиме: иначе agy спрашивал бы о каждом действии, а документ говорил бы «план»
    const was = agy.sid;
    await s.act("clear", []);
    await until(() => modes().length === 3, "режим у нового разговора");
    expect(agy.of("session/set_mode").at(-1)).toEqual({ sessionId: agy.sid, modeId: "plan" });
    expect(agy.sid).not.toBe(was);
  });

  // чьё: слово владельца — «один разговор, любые харнесы»; факт — проба 22 дек., agy 1.6.1: вопрос модели он шлёт формой, если клиент её объявил, иначе — текстом
  it("вопрос модели agy — тот же вопрос человеку, что у Claude Code; ответ уходит вариантами и своими словами; ход прерван — отмена", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    expect(agy.of("initialize")[0].clientCapabilities.elicitation).toEqual({ form: {} });
    await say("спроси", 1);
    const qs = [{ question: "Город?", options: ["Рига", "Вильнюс"] }, { question: "Что взять?", options: ["чай", "кофе"], multi: true }, { question: "Когда?", options: ["утром", "вечером"] }];
    const answer = agy.askUser("ask-1", qs);
    await until(() => row()?.ask?.id === "ask-1", "вопрос в строке");
    expect(row()!.ask).toMatchObject({ kind: "question", text: "Город?", options: [{ label: "Рига" }, { label: "Вильнюс" }] });
    expect((await st!.request("answer", { to: CS, ask: "ask-1", answer: { answers: { "Город?": "Вильнюс", "Что взять?": "чай, кофе, мёд", "Когда?": "завтра" } } }, PULT)).ok).toBe(true);
    expect(await answer).toEqual({ action: "accept", content: { q1: "2", q2: ["1", "2"], q2_other: "мёд", q3_other: "завтра" } });
    const second = agy.askUser("ask-2", qs.slice(0, 1));
    await until(() => row()?.ask?.id === "ask-2", "второй вопрос");
    expect((await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    agy.end("cancelled");
    expect(await second).toEqual({ action: "cancel" });
  });

  // чьё: живая проверка поручений 22 дек. — у Antigravity отказ встроенному вопросу доходил голой отменой, и дочь не знала, как спросить
  it("задачу дала сессия: на встроенный вопрос agy получает слова отказа своим ответом — кого и как спросить", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    expect((await st!.request("notice", { to: CS, kind: "task", ticket: "site-w7", text: "проверь трафик" }, "lead@laptop")).ok).toBe(true);
    const answer = await st!.agy(CS).askUser("ask-1", [{ question: "Город?", options: ["Рига", "Вильнюс"] }, { question: "Что взять?", options: ["чай", "кофе"], multi: true }]);
    const words = expect.stringMatching(/^спроси lead@laptop сам: верни поручение со словами вопроса/);
    expect(answer).toEqual({ action: "accept", content: { q1_other: words, q2_other: words } });
  });

  // чьё: совет prod51 (17 дек.), находка Neon — запрос разрешения закрывал запись ответа без признака «ответила»
  it("модель agy сказала слово и спросила разрешение: запись ответа ушла — «ответила» уже в записи сессии", async () => {
    await fleet();
    const { s } = await st!.open("site", { ...GEMINI, mode: "ask" });
    const agy = st!.agy(CS);
    await say("удали x", 1);
    agy.say("сейчас удалю");
    void agy.ask({ toolCallId: "p-1", name: "run_command", rawInput: { CommandLine: "rm -rf x" } }, OPTIONS);
    await until(() => row()?.ask?.id === "p-1", "вопрос в строке");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "out", parts: [{ t: "text", text: "сейчас удалю" }, { t: "call", id: "p-1" }] });
    expect(s.rec.answered).toBe(true);
  });

  // чьё: тикет «подмена Host и гонки хода»: «занята» после ответа на вопрос — только идущему ходу
  it("вопрос о разрешении висит, ход прерван: после конца хода сессия свободна — ответ на снятый вопрос «занята» не возвращает", async () => {
    await fleet();
    const { s } = await st!.open("site", { ...GEMINI, mode: "ask" });
    const agy = st!.agy(CS);
    await say("удали x", 1);
    const asked = agy.ask({ toolCallId: "p-1", name: "run_command", rawInput: { CommandLine: "rm -rf x" } }, OPTIONS);
    await until(() => row()?.ask?.id === "p-1", "вопрос в строке");
    expect((await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).ok).toBe(true);
    // agy получил ответ на вопрос: движок прошёл место, где слал «занята»
    await asked;
    await agy.settle();
    await until(() => st!.talk().some((r) => r.kind === "end"), "конец хода записан");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "interrupted" });
    expect(s.state).toBe("idle");
    expect(row().state).toBe("idle");
  });

  // чьё: тикет «подмена Host и гонки хода»: предел смены модели держит её хозяин — модуль аккаунтов (эталон 24 смены провайдера)
  it("смена модели отказана по часам, agy ответил «да» позже: записи ответов несут прежнюю модель", async () => {
    await fleet();
    st!.services.handlers["keys.models"] = () => ({ models: [{ id: NEON, window: 1_000_000 }, { id: LOW, window: 1_000_000 }] });
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("работай", 1);
    agy.holdModel = true;
    const asked = st!.request("session.update", { to: CS, patch: { model: LOW } }, PULT);
    await until(() => agy.of("session/set_model").length === 2 && st!.clock.pending().includes(30_000), "смена модели ждёт процесс");
    // имя модели agy получает как в каталоге и при широком окне: суффикс «[1m]» — знак Claude Code, его ставит только его движок
    expect(agy.of("session/set_model")[1]).toEqual({ sessionId: agy.sid, modelId: LOW });
    st!.clock.advance(30_000);
    expect(await asked).toMatchObject({ ok: false, error: "model_refused" });
    agy.releaseModel();
    await agy.settle();
    agy.say("готово");
    agy.end("end_turn", { inputTokens: 10, outputTokens: 2 });
    await until(() => st!.talk().some((r) => r.kind === "end"), "ход кончился");
    expect(st!.talk().flatMap((r) => (r.kind === "out" ? [r.model] : []))).toEqual([NEON]);
  });

  // чьё: тикет «подмена Host и гонки хода»: ответ на ход прежнего Host не уходит ждущему запросу нового
  it("подмена Host посреди хода, новый Host шлёт свои запросы до конца хода: ответ на прежний session/prompt кончает ход, а не отвечает чужому запросу", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("работай", 1);
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2 && again.state === "busy", "подключение к процессу agy");
    // запросы нового Host ждут ответа: у прежнего ход был четвёртым запросом — столько же шлёт новый
    agy.holdModel = true;
    const calls = [1, 2, 3].map(() => again.call("setModel", [NEON]));
    await until(() => agy.of("session/set_model").length === 4, "запросы нового Host у agy");
    agy.say("сделано");
    agy.end();
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "done", text: "сделано" });
    agy.releaseModel();
    expect(await Promise.all(calls)).toEqual([undefined, undefined, undefined]);
  });

  // чьё: тикет «ошибка на подхваченный ход» — разбор «ядро Host»: ошибка подхваченного хода кончает его тем же путём, что ошибка своего
  it("подмена Host посреди хода, agy отвечает на прежний session/prompt ошибкой: ход кончен записью «ошибка» со словами agy, сессия свободна, следующий ввод уходит agy", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("работай", 1);
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2 && again.state === "busy", "подключение к процессу agy");
    agy.crash("Internal error: stream closed");
    await until(() => st!.talk().some((r) => r.kind === "end") && again.state === "idle", "подхваченный ход кончился");
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "error", why: "Internal error: stream closed" });
    await say("ещё", 2);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "ещё" }]);
  });

  // чьё: тикет «общие файлы agy встают переименованием» — разбор «ядро Host»: папка данных одна на все сессии agy машины, хук живой сессии
  // читает файлы на каждом вызове
  it("общие файлы папки данных, которые пишет запуск сессии, — запись входа и секрет двери событий: запуск сессии с новым содержимым ставит файл целиком — открывший прежний файл читает прежнее, по имени — новое; с прежним содержимым файл не тронут", async () => {
    await fleet();
    await st!.open("site", GEMINI);
    const dir = join(st!.home, "agy");
    // скрипт хука и файл хуков пишет старт Host (дверь событий — его), запуск сессии их не трогает
    const files = [join(dir, "antigravity-cli", "antigravity-oauth-token"), join(dir, "fleet-hook.key")];
    const fresh = files.map((f) => readFileSync(f, "utf8"));
    // прежнее содержимое — другое; читатель открыл файл до запуска второй сессии
    const old = files.map((f) => `прежнее: ${f}`);
    files.forEach((f, i) => writeFileSync(f, old[i]!));
    // Windows не переименовывает поверх открытого файла: там запуск отказал бы словом, а файл остался бы прежним — читателя держим только на POSIX
    const readers = process.platform === "win32" ? [] : files.map((f) => openSync(f, "r"));
    await st!.open("other", GEMINI);
    expect(readers.map((fd) => readFileSync(fd, "utf8"))).toEqual(old.slice(0, readers.length));
    readers.forEach(closeSync);
    expect(files.map((f) => readFileSync(f, "utf8"))).toEqual(fresh);
    // временных файлов рядом не осталось
    expect([dir, join(dir, "config"), join(dir, "antigravity-cli")].flatMap((d) => readdirSync(d)).filter((n) => n.endsWith(".part"))).toEqual([]);
    // содержимое прежнее: время изменения файла то же
    const past = new Date("2026-01-01T00:00:00Z");
    for (const f of files) utimesSync(f, past, past);
    await st!.open("third", GEMINI);
    expect(files.map((f) => statSync(f).mtimeMs)).toEqual(files.map(() => past.getTime()));
    expect(files.map((f) => readFileSync(f, "utf8"))).toEqual(fresh);
  });

  // чьё: факт прода 28 дек. 2026 — свой отказ agy пишет строкой «\n⚠ …\n» и кончает ход end_turn; слова модели с «⚠» переводом строки не кончаются
  it.each([
    ["\n⚠ PERMISSION_DENIED (code 403): no_account: годных аккаунтов Antigravity нет\n", "PERMISSION_DENIED (code 403): no_account: годных аккаунтов Antigravity нет"],
    ["\n⚠ Verification Required\n", "Verification Required"],
    ["Запускаю.\n⚠ failed to construct executor: unknown model key M532: model not found\n", "failed to construct executor: unknown model key M532: model not found"],
    ["Готово.\n\n⚠ Проверьте руками: тест не гоняла.", undefined],
  ])("ход кончился end_turn с текстом %j — причина ошибки: %j", async (text, why) => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    const agy = st!.agy(CS);
    await say("привет", 1);
    agy.say(text);
    agy.end("end_turn");
    await until(() => st!.talk().some((r) => r.kind === "end") && s.state === "idle", "ход кончился");
    expect(st!.talk().find((r) => r.kind === "end")).toMatchObject({ kind: "end", ...(why ? { stop: "error", why } : { stop: "done" }) });
  });
});

describe("движок agy: уровень усилия", () => {
  // чьё: находка совета prod59 (21 дек.) — снятие уровня у старой сессии agy уходило движку и давало отказ; у agy уровень — модель линии
  it("старая сессия agy с уровнем в документе: effort: null снимает его без просьбы к процессу — правка принята", async () => {
    await fleet();
    const { s } = await st!.open("site", GEMINI);
    // документ сессии, открытой до того, как машина стала отказывать в уровне у линии
    amend(s, (rec) => (rec.spec = { ...rec.spec, effort: "high" }));
    expect(await st!.request("session.update", { to: CS, patch: { effort: null } }, PULT)).toMatchObject({ ok: true });
    expect(s.rec.spec.effort).toBeUndefined();
  });
});

describe("запись результата инструмента: движок agy", () => {
  const tools = () => st!.talk().flatMap((r) => (r.kind === "tool" ? [{ id: r.id, text: r.text, ...(r.error ? { error: true } : {}) }] : []));
  /** Вопрос agy о разрешении вызова id и ответ человека на него. */
  const asked = async (agy: ReturnType<Stand["agy"]>, id: string) => {
    const reply = agy.ask({ toolCallId: id, name: "run_command", rawInput: { CommandLine: "rm -rf x" } }, OPTIONS);
    await until(() => row()?.ask?.id === id, `вопрос ${id} в строке`);
    return { reply };
  };

  // чьё: дизайн «Договор: три формы», блок 3 — отказ человека у agy: его ответ на session/request_permission, поля — при статусе failed этого вызова
  it("человек отклонил вызов — отказ и причина — в отметке ответа; сбой инструмента, снятый ходом вопрос и запрет модуля — просто ошибка", async () => {
    const guard = probe("guard", { before: () => "тикет не взят" });
    await fleet(guard.module);
    const { s } = await st!.open("site", { ...GEMINI, mode: "ask" });
    const agy = st!.agy(CS);
    await say("удали x", 1);
    // отказ человека с причиной
    const no = await asked(agy, "p-1");
    expect((await st!.request("answer", { to: CS, ask: "p-1", answer: { action: "deny", message: "не надо" } }, PULT)).ok).toBe(true);
    expect(await no.reply).toEqual({ outcome: { outcome: "selected", optionId: "reject" } });
    agy.result("p-1", "User rejected the tool call", true);
    // сбой инструмента: человека не спрашивали
    agy.call("t-1", "run_command", "execute", { CommandLine: "false" });
    agy.result("t-1", "exit status 1", true);
    // запрет модуля точкой хода: хук отвечает отказом, agy называет вызов сбоем
    const door = hookDoor();
    const hooked = await fetch(door, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${HOOK}` }, body: JSON.stringify({ conversationId: agy.sid, rootConversationId: agy.sid, hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "ls" } } }) });
    expect(await hooked.json()).toEqual({ decision: "deny", reason: "тикет не взят" });
    agy.call("t-2", "run_command", "execute", { CommandLine: "ls" });
    agy.result("t-2", "тикет не взят", true);
    // вопрос снят остановкой хода: человек не отвечал
    const dropped = await asked(agy, "p-2");
    agy.result("p-2", "cancelled", true);
    agy.end("cancelled");
    await dropped.reply;
    await until(() => s.state === "idle", "ход кончился");
    expect(tools()).toEqual([
      { id: "p-1", text: "User rejected the tool call", error: true },
      { id: "t-1", text: "exit status 1", error: true },
      { id: "t-2", text: "тикет не взят", error: true },
      { id: "p-2", text: "cancelled", error: true },
    ]);
    expect(st!.talk().flatMap((r) => { const no = r.kind === "mark" && r.what === "answer" && denialOf(r); return no ? [[r.id, no.why]] : []; })).toEqual([["p-1", "не надо"]]);
  });
});

/** Флот с модулем-пробой точек и открытая сессия на ключе gemini; hook — событие agy тем путём, каким его шлёт настоящая хук-команда:
 *  POST в дверь событий движка agy, разговор — номер, который выдал agy. */
const pointed = (says: Says, ...more: Module[]) => hooked(says, {}, ...more);
async function hooked(says: Says, spec: { mode?: Mode }, ...more: Module[]) {
  const p = probe("probe", says);
  await fleet(p.module, ...more);
  const { s } = await st!.open("site", { ...GEMINI, ...spec });
  const agy = st!.agy(CS);
  await agy.settle();
  await until(() => s.rec.sessionId === agy.sid, "номер разговора agy у сессии");
  const door = hookDoor();
  const hook = async (event: Record<string, unknown>) => {
    const r = await fetch(door, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${HOOK}` }, body: JSON.stringify({ conversationId: agy.sid, rootConversationId: agy.sid, ...event }) });
    expect(r.status).toBe(200);
    return r.json();
  };
  return { ...p, s, agy, door, hook };
}
/** Файл разговора agy, путь к которому несёт каждое событие хука: add — дописать шаги, at — событие хука с этим файлом; compact — шаг сжатия:
 *  в файле сводка обрезана, целиком она в базе разговора, вокруг неё — прочие поля шага. */
function transcript(hook: (event: Record<string, unknown>) => Promise<unknown>) {
  const file = join(st!.home, "transcript.jsonl");
  writeFileSync(file, "");
  let index = 0;
  const add = (...steps: Array<{ type: string; content?: string }>) => appendFileSync(file, steps.map((x) => `${JSON.stringify({ step_index: index++, ...x })}\n`).join(""));
  const line = (summary: string) => {
    const dir = join(st!.home, "agy", "antigravity-cli", "conversations");
    mkdirSync(dir, { recursive: true });
    const db = new DatabaseSync(join(dir, `${st!.agy(CS).sid}.db`));
    db.exec("CREATE TABLE IF NOT EXISTS steps (idx integer PRIMARY KEY, step_type integer, step_payload blob)");
    db.prepare("INSERT INTO steps VALUES (?, 23, ?)").run(index, Buffer.concat([Buffer.from([8, 23, 0xff]), Buffer.from(`<summary>\n${summary}\n</summary>`), Buffer.from([0x60, 0xfe])]));
    db.close();
    return `${JSON.stringify({ step_index: index++, type: "CHECKPOINT", content: `# Resuming from a compaction\n${summary.slice(0, 100)}<truncated>` })}\n`;
  };
  return { file, add, line, compact: (summary: string) => appendFileSync(file, line(summary)), at: (hookEventName: string, more: Record<string, unknown> = {}) => hook({ hookEventName, transcriptPath: file, ...more }) };
}
/** Сводка длиннее места, где agy режет файлы разговора (содержимое шага — до 43 тыс. знаков). */
const SUMMARY = `${"строка сводки о сделанном\n".repeat(3_000)}конец сводки`;
const writeCall = { name: "write_file", args: { Path: "/repo/notes.md", Content: "стало" } };

describe("движок agy: точки хода хуками agy", () => {
  // чьё: факты опытов 2 дек. — хуки agy задаются файлом config/hooks.json папки данных, хук — команда, событие ей — stdin;
  // дизайн «Gemini во флоте», эталон 25 «модуль на точках ядра»
  it("запуск пишет хуки agy: в папке данных скрипт хука и config/hooks.json с PreInvocation, Stop и PreToolUse; команда каждого называет скрипт и дверь событий Host", async () => {
    const { agy, door } = await pointed({ before: undefined });
    const script = join(agy.dir, "fleet-hook.mjs");
    expect(agy.dir).toBe(join(st!.home, "agy"));
    expect(existsSync(script)).toBe(true);
    const hooks = JSON.parse(readFileSync(join(agy.dir, "config", "hooks.json"), "utf8")).fleet as Record<string, Array<{ command?: string; matcher?: string; hooks?: Array<{ command: string }> }>>;
    expect(Object.keys(hooks).sort()).toEqual(["PreInvocation", "PreToolUse", "Stop"]);
    const commands = Object.values(hooks).flat().flatMap((h) => (h.hooks ? h.hooks.map((x) => x.command) : [h.command!]));
    expect(commands).toHaveLength(3);
    for (const c of commands) {
      expect(c).toContain(`"${script}"`);
      expect(c.endsWith(` ${door}`)).toBe(true);
    }
    expect(door).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/agy\/hook$/);
  });

  // чьё: устав — «у всех операций должен быть лимит»: запрос хука в дверь — под пределом вместе с телом ответа
  it.each([
    ["заголовки не пришли", false],
    ["заголовки пришли, тело не дочитано", true],
  ])("хук-команда, дверь молчит (%s) до предела хука: команда вышла сама с пустым ответом", async (_name, headers) => {
    const silent = createServer((req, res) => {
      if (headers) res.writeHead(200, { "content-type": "application/json" }), res.write('{"decision":');
      req.resume();
    });
    await new Promise<void>((r) => silent.listen(0, "127.0.0.1", r));
    try {
      const dir = mkdtempSync(join(tmpdir(), "sb2-hook-")), script = join(dir, "fleet-hook.mjs");
      mkdirSync(join(dir, "antigravity-cli"));
      writeFileSync(join(dir, "antigravity-cli", "antigravity-oauth-token"), JSON.stringify({ token: { access_token: "secret" } }));
      // предел хука здесь — 50 мс: его отсчитывает сама команда, тест ждёт её выход
      writeFileSync(script, hookScript(50));
      const child = spawn(process.execPath, [script, `http://127.0.0.1:${(silent.address() as { port: number }).port}/agy/hook`], { stdio: ["pipe", "pipe", "inherit"] });
      let out = "";
      child.stdout.on("data", (d) => (out += d));
      child.stdin.end('{"hook_event_name":"Stop"}');
      const code = await new Promise<number | null>((r) => child.on("close", r));
      expect(code).toBe(0);
      expect(out).toBe("{}");
    } finally {
      silent.closeAllConnections();
      await new Promise((r) => silent.close(r));
    }
  });

  // чьё: находка совета к дизайну «Host и Keeper на диске» — Node приходит планом и лежит по версии, прежняя версия уходит с диска;
  // хуки живых сессий agy должны называть Node нынешнего Host. Дверь событий держит сам движок agy (дизайн «посредник — часть машины»,
  // блок «секрет»): у живых процессов agy, переживших подмену Host, в хуках прежний адрес — новый Host слушает его же
  it("старт Host с прежним файлом хуков: в команде каждого хука process.execPath, скрипт и дверь прежние; скрипт на месте", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    // свободный порт: прежний Host слушал его и вышел
    const port = await testPort();
    const dir = join(home, "agy"), script = join(dir, "fleet-hook.mjs"), door = `http://127.0.0.1:${port}/agy/hook`;
    const old = { type: "command", command: `"/gone/node v1/bin/node" "${script}" ${door}`, timeout: 60 };
    mkdirSync(join(dir, "config"), { recursive: true });
    writeFileSync(join(dir, "config", "hooks.json"), JSON.stringify({ fleet: { PreInvocation: [old], Stop: [old], PreToolUse: [{ matcher: "*", hooks: [old] }] } }));
    writeFileSync(join(home, "hook-door.port"), String(port));
    st = await stand({ home, modules: [] });
    const hooks = JSON.parse(readFileSync(join(dir, "config", "hooks.json"), "utf8")).fleet as Record<string, Array<{ command?: string; hooks?: Array<{ command: string }> }>>;
    const commands = Object.values(hooks).flat().flatMap((h) => (h.hooks ? h.hooks.map((x) => x.command) : [h.command!]));
    expect(commands).toHaveLength(3);
    for (const c of commands) expect(c).toBe(`"${process.execPath}" "${script}" ${door}`);
    expect(existsSync(script)).toBe(true);
    // дверь слушает прежний адрес: до первого запуска сессии секрета у неё нет — не пускает никого
    expect((await fetch(door, { method: "POST", body: "{}" })).status).toBe(403);
  });

  // чьё: дизайн «Паритет харнесов», решение 3 — дверь событий хуков одна на Host и порт хранит сама: хуки Codex его
  // файлом не держат
  it("порт двери событий хранит сама дверь: Host стартует на порту из её файла, и когда файла хуков agy нет", async () => {
    const home = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
    const port = await testPort(), was = createServer();
    await openPort(was, port);
    writeFileSync(join(home, "hook-door.port"), String(port));
    // порт у другого процесса — Host не стартует и называет порт; сам на другой не уходит: у живых процессов в хуках стоит этот
    st = await stand({ home, modules: [], refused: true });
    expect(st.error?.message).toContain(`на порту ${port} не открылась`);
    await st.stop();
    expect(readFileSync(join(home, "hook-door.port"), "utf8")).toBe(String(port));
    await new Promise((r) => was.close(r));
    st = await stand({ home, modules: [] });
    expect([hookDoor(home), readFileSync(join(home, "hook-door.port"), "utf8")]).toEqual([`http://127.0.0.1:${port}/agy/hook`, String(port)]);
    expect((await fetch(`http://127.0.0.1:${port}/agy/hook`, { method: "POST", body: "{}" })).status).toBe(403);
  });

  // чьё: код — первый старт на машине: файла порта нет, адреса ещё никто не знает
  it("первый старт: файла порта нет — дверь берёт порт сама, записывает его в файл и слушает", async () => {
    st = await stand({ modules: [], start: false });
    const file = join(st.home, "hook-door.port");
    rmSync(file);
    await st.kernel.start();
    expect(hookDoor(st.home)).toBe(`http://127.0.0.1:${readFileSync(file, "utf8")}/agy/hook`);
    expect((await fetch(hookDoor(st.home), { method: "POST", body: "{}" })).status).toBe(403);
  });

  // чьё: устав — «Каждая часть останавливается штатно»: дверь событий закрыта вместе с Host
  it("остановка Host закрывает дверь событий: её адрес больше не отвечает", async () => {
    await fleet();
    const door = hookDoor();
    expect((await fetch(door, { method: "POST", body: "{}" })).status).toBe(403);
    await st!.kernel.shutdown("стенд");
    await expect(fetch(door, { method: "POST", body: "{}" })).rejects.toThrow();
  });

  // чьё: слово пользователя 2 дек. — «юнификация, чтобы переиспользовать код модулей без дубликации»; дизайн «Gemini во флоте», эталон 25;
  // факт опыта 2 дек. — у первого обращения хода к модели invocationNum 0, у обращений после инструментов — больше
  // чьё: слово владельца — побудки ждут конца хода, как у Claude; обычные сообщения приходят между шагами.
  it("стуки мастерской — одной сводкой после хода, уточнение — на ближайшем шаге", async () => {
    const { s, hook, agy } = await pointed({}, work());
    await say("работай", 1);
    await until(() => s.state === "busy", "ход идёт");
    const knock = async (text: string) => {
      expect(await st!.request("role.wake", { to: "@laptop", name: "site", text }, ".workshop")).toMatchObject({ ok: true, result: { queued: true } });
    };
    await knock("первый");
    expect((await st!.request("message", { to: CS, text: "уточнение" }, PULT)).ok).toBe(true);
    expect(await hook({ hookEventName: "PreInvocation", invocationNum: 1 })).toEqual({ injectSteps: [{ userMessage: "уточнение" }] });
    await knock("второй");
    expect(await hook({ hookEventName: "PreInvocation", invocationNum: 2 })).toEqual({});
    agy.end();
    await until(() => agy.prompts.length === 2, "сводка после хода");
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: '<fleet from=".workshop" kind="wake">\nпервый\nвторой\n</fleet>' }]);
    agy.end();
    await until(() => s.state === "idle", "ход сводки кончился");
    expect(st!.talk()).toMatchObject([
      { kind: "in", text: "работай" }, { kind: "in", text: "уточнение" }, { kind: "end" },
      { kind: "in", from: ".workshop", text: "первый\nвторой", tag: { kind: "wake" } }, { kind: "end" },
    ]);
  });

  // чьё: слово владельца 22 дек. — «Попробуй найти способ это важно надо пофиксить»: после сжатия память приходит заново и у Antigravity.
  // Факт — проба того же дня (agy 1.6.1): сжатие по порогу видно только шагом CHECKPOINT в файле разговора, путь к нему несёт событие хука
  it("agy сжал разговор сам посреди хода: на ближайшем событии хука — одна отметка сжатия; прежние сжатия, слова в сообщении и недописанная строка отметки не дают", async () => {
    const { s, hook } = await pointed({}), log = transcript(hook);
    const marks = () => st!.talk().filter((r) => r.kind === "mark").map((r) => (r as { what: string }).what);
    // разговор уже сжимали — до этого запуска Host
    log.add({ type: "USER_INPUT", content: "раз" }, { type: "CHECKPOINT", content: "прежняя сводка" });
    await say("работай", 1);
    await until(() => s.state === "busy", "ход идёт");
    await log.at("PreInvocation");
    log.add({ type: "USER_INPUT", content: '{"type":"CHECKPOINT"}' }, { type: "PLANNER_RESPONSE" });
    await log.at("PreInvocation", { invocationNum: 1 });
    const step = log.line(SUMMARY);
    appendFileSync(log.file, step.slice(0, 20));
    await log.at("PreToolUse", { toolCall: { name: "run_command", args: { CommandLine: "ls" } } });
    s.input("память заново", { attach: "memory", uuid: "memo" });
    expect(marks()).toEqual([]);
    appendFileSync(log.file, step.slice(20));
    log.add({ type: "PLANNER_RESPONSE" });
    // вложение, вставшее в очередь, уходит этим же шагом
    expect(await log.at("PreInvocation", { invocationNum: 2 })).toEqual({ injectSteps: [{ userMessage: "память заново" }] });
    await until(() => marks().length > 0, "отметка сжатия");
    await log.at("Stop");
    expect(await hook({ hookEventName: "PreInvocation", invocationNum: 3 })).toEqual({});
    expect(marks()).toEqual(["compact"]);
    expect(st!.talk().find((r) => r.kind === "mark")).toMatchObject({ text: SUMMARY });
  });

  it("сводки сжатия в базе разговора нет — отметка встаёт без неё, причина в журнале", async () => {
    const { hook } = await pointed({}), log = transcript(hook);
    await log.at("PreInvocation");
    log.add({ type: "CHECKPOINT", content: "обрезана" });
    await log.at("Stop");
    await until(() => st!.talk().some((r) => r.kind === "mark"), "отметка сжатия");
    expect("text" in st!.talk().find((r) => r.kind === "mark")!).toBe(false);
    expect(st!.journal().filter((l) => l.msg === "agy.summary")).toHaveLength(1);
  });

  // чьё: слово владельца 14 дек. — ввод человека и флота между шагами, как у Claude. В agy 1.5.22 PreInvocation принимает userMessage.
  it("между шагами: человек, сосед и итог дочери приходят в том же ходе с авторством, без повышения доверия, повтора или отмены; позже — отдельным ходом", async () => {
    const { s, hook, agy } = await pointed({});
    await say("начало", 1);
    await until(() => s.state === "busy", "ход идёт");
    agy.call("t", "run_command", "execute", { CommandLine: "echo 1" });
    s.input("после", { priority: "later", uuid: "later", from: PULT });
    const send = async (type: string, from: string, text: string, more = {}) => {
      expect((await st!.request(type, { to: CS, text, ...more }, from)).ok).toBe(true);
    };
    await send("message", PULT, "уточнение");
    await send("message", "peer@laptop", "от соседа");
    await send("notice", "kid@laptop", "готово", { kind: "result" });
    agy.result("t", "1");
    const step = (invocationNum: number) => hook({ hookEventName: "PreInvocation", invocationNum });
    expect(await step(1)).toEqual({ injectSteps: [
      { userMessage: "уточнение" },
      { userMessage: '<fleet from="peer@laptop" kind="message">\nот соседа\n</fleet>' },
      { userMessage: '<fleet from="kid@laptop" kind="result">\nготово\n</fleet>' },
    ] });
    expect(st!.talk().filter((r) => r.kind === "in")).toMatchObject([
      { from: PULT, text: "начало" }, { from: PULT, text: "уточнение" },
      { from: "peer@laptop", text: "от соседа", tag: { kind: "message" } },
      { from: "kid@laptop", text: "готово", tag: { kind: "result" } },
    ]);
    s.input("память", { attach: "memory", uuid: "memo" });
    expect(await step(2)).toEqual({ injectSteps: [{ userMessage: "память" }] });
    expect(await step(3)).toEqual({});
    expect(agy.notes).toEqual([]);
    expect(agy.prompts).toHaveLength(1);
    expect(st!.kernel.disk.inputs(s.rec.serial).map(([id]) => id)).toEqual(["later"]);
    agy.end();
    await until(() => agy.prompts.length === 2, "отложенный ввод");
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "после" }]);
    agy.end();
    await until(() => s.state === "idle", "второй ход кончился");
    expect(st!.talk().map((r) => r.kind)).toEqual(["in", "out", "tool", "in", "in", "in", "end", "in", "end"]);
  });

  // чьё: проба 22 дек. (agy 1.6.1) — модель видит у шага не больше предела; дизайн «Память проекта», «Память приходит сообщением»: память доходит целиком
  it("вложение длиннее шага agy: в prompt — только слова сообщения, вложение — шагами начала хода, целиком и один раз", async () => {
    const { s, hook, agy } = await pointed({});
    const memory = "строка памяти\n".repeat(16_000);
    s.input(memory, { attach: "memory", uuid: "memo" });
    await say("начало", 1);
    expect(agy.prompts[0]!.prompt.filter((b: { type: string }) => b.type !== "resource_link")).toEqual([{ type: "text", text: "начало" }]);
    const start = async () => ((await hook({ hookEventName: "PreInvocation", invocationNum: 0 })) as { injectSteps?: { userMessage: string }[] }).injectSteps?.map((x) => x.userMessage);
    const steps = (await start())!;
    expect([steps.slice(0, -1).join("") === memory, steps.every((x) => Buffer.byteLength(x) <= 190_000), steps.length]).toEqual([true, true, 4]);
    expect(await start()).toBeUndefined();
  });

  // чьё: код — у начала хода точек модулей нет: первое обращение без вложений и обращение без ввода отвечают пусто
  it("начало хода и обращение внутри хода без вложений и ввода — пустой ответ, точки не позваны", async () => {
    const { seen, hook } = await pointed({ before: "запрет", end: "слова" });
    for (const invocationNum of [0, 1]) expect(await hook({ hookEventName: "PreInvocation", invocationNum })).toEqual({});
    expect(seen).toEqual([]);
  });

  // чьё: та же проба — граница: у предела вложения доходят целиком и молча, за ним лишнее отбрасывается и названо
  it.each([["у самого предела", 990_000, 0], ["за пределом", 1_010_000, 1]] as const)("вложение %s ответа хука agy: в ответе не больше 1 МиБ, пропажа не молчит", async (_where, size, warned) => {
    const { agy, hook, s } = await pointed({});
    const text = "строка прошлого\n".repeat(Math.ceil(size / Buffer.byteLength(JSON.stringify("строка прошлого\n").slice(1, -1))));
    s.input(text, { attach: "history" });
    s.input("Дальше?", { uuid: "u1", from: PULT, words: "Дальше?" });
    await until(() => agy.prompts.length === 1, "ход agy");
    const { injectSteps } = (await hook({ hookEventName: "PreInvocation", invocationNum: 0 })) as { injectSteps: { userMessage: string }[] };
    const got = injectSteps.slice(0, -1).map((x) => x.userMessage).join("");
    expect([Buffer.byteLength(JSON.stringify({ injectSteps })) < 1_048_576, got === text, text.startsWith(got)]).toEqual([true, !warned, true]);
    expect(st!.journal().filter((l) => l.msg === "agy.input_cut")).toHaveLength(warned);
  });

  // чьё: факт — 22 дек. память ведущей роли занимала в ответе хука 385 КБ и росла; 500 КБ — она же, выросшая на треть
  it("большая память роли и прошлое во всё своё место: модель получает то и другое целиком, предупреждения нет", async () => {
    const { agy, hook, s } = await pointed({});
    const line = "запись принята на склад утренней сменой без замечаний\n", memory = "память ".repeat(38_400);
    const talk = Array.from({ length: 400 }, (_, i): TalkRecord => ({ kind: "in", talk: "t-old", seq: i + 1, at: 1, session: CS, id: `m${i}`, text: line.repeat(40) }));
    const view = viewOf(talk, s["engine"].room).text;
    expect([Buffer.byteLength(JSON.stringify(memory)) > 495_000, view.includes("[пропущено записей: ")]).toEqual([true, true]);
    s.input(memory, { attach: "memory" });
    s.input(view, { attach: "history" });
    s.input("Дальше?", { uuid: "u1", from: PULT, words: "Дальше?" });
    await until(() => agy.prompts.length === 1, "ход agy");
    const { injectSteps } = (await hook({ hookEventName: "PreInvocation", invocationNum: 0 })) as { injectSteps: { userMessage: string }[] };
    expect(injectSteps.slice(0, -1).map((x) => x.userMessage).join("") === memory + view).toBe(true);
    expect(st!.journal().filter((l) => l.msg === "agy.input_cut")).toEqual([]);
  });

  // чьё: проба на дев-флоте 22 дек. (agy 1.6.1) — ответ хука длиннее 1 МиБ agy выбрасывает целиком: модель не видела ни строки, и об этом молчали
  it("вложения не влезают в ответ хука agy: он остаётся в пределе, что не влезло — названо в журнале", async () => {
    const { agy, hook, s } = await pointed({});
    s.input("память ".repeat(12_000), { attach: "memory" });
    s.input(Array.from({ length: 30_000 }, (_, i) => `строка ${i} «прошлого»`).join("\n"), { attach: "history" });
    s.input("Дальше?", { uuid: "u1", from: PULT, words: "Дальше?" });
    await until(() => agy.prompts.length === 1, "ход agy");
    const reply = await hook({ hookEventName: "PreInvocation", invocationNum: 0 }), size = Buffer.byteLength(JSON.stringify(reply));
    expect([size < 1_048_576, JSON.stringify(reply).includes("память память")]).toEqual([true, true]);
    expect(st!.journal().filter((l) => l.msg === "agy.input_cut")).toMatchObject([{ level: "warn", why: expect.stringContaining("модель их не увидит") }]);
  });

  // чьё: слово пользователя 2 дек. и эталон 25; факт опыта 2 дек. — у события инструмента agy вызов полем toolCall {name, args}, имена и поля — его
  it("точки инструмента: write_file — модулю род edit с путём; запрет — deny с причиной, без запрета — allow; после инструмента — тот же вызов, тексты шагами systemMessage; run_command — род command", async () => {
    let why: string | undefined = "память пишут только сильные модели";
    const { seen, hook } = await pointed({ before: () => why });
    const call = { tool: "write_file", kind: "edit", input: { path: "/repo/notes.md", content: "стало" } };
    expect(await hook({ hookEventName: "PreToolUse", toolCall: writeCall })).toEqual({ decision: "deny", reason: "память пишут только сильные модели" });
    expect(seen).toEqual([["before", call]]);
    why = undefined;
    expect(await hook({ hookEventName: "PreToolUse", toolCall: writeCall })).toEqual({ decision: "allow" });
    await hook({ hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "ls -la" } } });
    expect(seen.at(-1)).toEqual(["before", { tool: "run_command", kind: "command", input: { command: "ls -la" } }]);
    // инструмент сервера, не объявленный модели, agy зовёт своим call_mcp_tool (проба 23 дек. 2026, agy 1.6.1): модулю — сам инструмент и его вход
    await hook({ hookEventName: "PreToolUse", toolCall: { name: "call_mcp_tool", args: { ServerName: "fleet", ToolName: "session_remove", Arguments: { to: CS } } } });
    expect(seen.at(-1)).toEqual(["before", { tool: "mcp_fleet_session_remove", kind: "other", input: { to: CS } }]);
  });

  // чьё: дизайн «Паритет харнесов», «Одно действие — три харнеса»: вопрос человеку о правке; факт — проба 23 дек., agy 1.6.1: сам он в режиме default
  // спрашивает только о командах, а по ответу хука force_ask шлёт о правке тот же session/request_permission
  it("режим «спрашивать»: о правке файла agy велят спросить, о команде — нет, её спрашивает он сам; запрет модуля сильнее; «правки» на ходу — вопросов о правке нет, назад — снова есть", async () => {
    let why: string | undefined = "нельзя";
    const { hook } = await hooked({ before: () => why }, { mode: "ask" });
    const edit = (name = "write_file") => hook({ hookEventName: "PreToolUse", toolCall: { ...writeCall, name } });
    const mode = async (to: string) => expect(await st!.request("session.update", { to: CS, patch: { mode: to } }, PULT)).toMatchObject({ ok: true, result: { now: ["mode"], later: [] } });
    expect(await edit()).toEqual({ decision: "deny", reason: "нельзя" });
    why = undefined;
    expect([await edit(), await edit("edit_file")]).toEqual([{ decision: "force_ask" }, { decision: "force_ask" }]);
    expect(await hook({ hookEventName: "PreToolUse", toolCall: { name: "run_command", args: { CommandLine: "ls" } } })).toEqual({ decision: "allow" });
    await mode("edits");
    expect(await edit()).toEqual({ decision: "allow" });
    await mode("ask");
    expect(await edit()).toEqual({ decision: "force_ask" });
  });

  // чьё: дизайн «Паритет харнесов», «Одно действие — три харнеса»; факт — проба 23 дек. на настоящей Gemini, agy 1.6.1: события субагента несут
  // номер его разговора и корневой — разговор сессии; правил он молча
  it("субагент agy: о его правке в режиме «спрашивать» велят спросить, запрет модуля его держит; его обращение к модели, конец и сжатие ход сессии не трогают", async () => {
    let why: string | undefined = "нельзя";
    const { agy, s, hook } = await hooked({ before: () => why, end: () => "ещё не всё" }, { mode: "ask" }), log = transcript(hook);
    const file = join(st!.home, "his.jsonl"), his = (event: Record<string, unknown>) => hook({ ...event, conversationId: "субагент", transcriptPath: file });
    writeFileSync(file, "");
    await log.at("PreInvocation", { invocationNum: 0 });
    s.input("Поручи субагенту", { uuid: "u1", from: PULT, words: "Поручи субагенту" });
    await until(() => agy.prompts.length === 1, "ход agy");
    s.input("Ещё", { uuid: "u2", from: PULT, words: "Ещё" });
    expect(await his({ hookEventName: "PreToolUse", toolCall: writeCall })).toEqual({ decision: "deny", reason: "нельзя" });
    why = undefined;
    expect(await his({ hookEventName: "PreToolUse", toolCall: writeCall })).toEqual({ decision: "force_ask" });
    appendFileSync(file, `${JSON.stringify({ step_index: 1, type: "CHECKPOINT", content: "сжатие субагента" })}\n`);
    expect([await his({ hookEventName: "PreInvocation", invocationNum: 1 }), await his({ hookEventName: "Stop" })]).toEqual([{}, {}]);
    await his({ hookEventName: "PreToolUse", toolCall: writeCall });
    const compacts = () => st!.talk().filter((r) => r.kind === "mark" && r.what === "compact").length;
    expect(compacts()).toBe(0);
    // своё сжатие сессии события субагента не заслонили, а сообщение, которое ждало границы шага, досталось ей самой
    log.compact("сводка сессии");
    expect(await log.at("PreInvocation", { invocationNum: 1 })).toEqual({ injectSteps: [{ userMessage: expect.stringContaining("Ещё") }] });
    expect(compacts()).toBe(1);
  });

  // чьё: факт прода 21 дек. — фоновая команда agy держит ход ACP до своего конца, сообщения ждут; проба 21 дек. (agy 1.6.1) — новый
  // session/prompt agy принимает сразу, прежний ход кончает end_turn, итог фона приходит в новый ход
  it("хвост хода: ответ кончен, agy держит ход ради фона — сообщение уходит новым prompt сразу; прежний ход — конец с последними словами, его поздний счёт — записью ответа; итог фона — в новом ходе", async () => {
    const { s, hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("фон пущен");
    await agy.settle();
    expect(await hook({ hookEventName: "Stop", continuationActive: false })).toEqual({});
    agy.cutUsage = { inputTokens: 40, outputTokens: 4 };
    await say("тут?", 2);
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 1, "прежний ход кончился");
    agy.result("bg", "фон готов");
    agy.say("здесь");
    agy.end("end_turn", { inputTokens: 50, outputTokens: 5 });
    await until(() => s.state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 2, "новый ход кончился");
    const talk = st!.talk() as any[];
    expect(talk.map((r) => r.kind)).toEqual(["in", "out", "out", "end", "in", "out", "tool", "out", "end"]);
    expect(talk[3]).toMatchObject({ kind: "end", stop: "done", text: "фон пущен" });
    expect(talk[4]).toMatchObject({ kind: "in", text: "тут?" });
    expect(talk[5]).toMatchObject({ kind: "out", parts: [], usage: { in: 40, out: 4 } });
    expect(talk[6]).toMatchObject({ kind: "tool", id: "bg", text: "фон готов" });
    expect(talk[8]).toMatchObject({ kind: "end", stop: "done", text: "здесь" });
  });

  // чьё: совет prod60 (Astra, Neon) — перезапуск, попрошенный в хвосте хода, снимал живую фоновую команду agy и терял сообщение из хвоста;
  // у Claude Code фоновые работы держат отложенный перезапуск до своего конца
  it("хвост хода с фоном: вызов без итога к концу ответа — фоновая работа сессии; перезапуск в хвосте ждёт её конца — сообщение доходит тому же процессу", async () => {
    const { s, hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("фон пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    await until(() => !!s.rec.tasks?.some((t) => t.id === "bg"), "фоновая работа у сессии");
    void s.restart(PULT).catch(() => {});
    await say("тут?", 2);
    await until(() => st!.talk().filter((r) => r.kind === "end").length === 1, "прежний ход кончился");
    expect([st!.holders.spawns.length, st!.agy(CS), s.rec.after?.restart && "restart", s.rec.tasks?.map((t) => t.id)]).toEqual([1, agy, "restart", ["bg"]]);
    expect(agy.prompts[1]!.prompt).toEqual([{ type: "text", text: "тут?" }]);
    agy.result("bg", "фон готов");
    agy.say("здесь");
    agy.end();
    await until(() => !s.rec.tasks && st!.holders.spawns.length === 2, "фон кончился — перезапуск после хода");
    expect(st!.talk().filter((r) => r.kind === "in").map((r: any) => r.text)).toEqual(["работай", "тут?"]);
  });

  // чьё: находка code-dev 22 дек. к запросу 932 — список фоновых работ жил только в движке: новый Host конца работы ядру не сообщал,
  // сессия числилась с фоном до смерти процесса, перезапуск ждал до 6 часов
  it("подмена Host, пока у agy идёт фон между ходами: работа кончила при новом Host — счёт сессии снят, итог один, второй записи вызова нет; ждавший перезапуск прошёл", async () => {
    const { hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("фон пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    await say("тут?", 2);
    agy.say("здесь");
    agy.end();
    await until(() => row()?.state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 2, "второй ход кончился, фон идёт");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2 && again.state === "idle", "подключение к процессу agy");
    expect(again.rec.tasks).toMatchObject([{ id: "bg" }]);
    void again.restart(PULT).catch(() => {});
    agy.result("bg", "фон готов");
    await until(() => !again.rec.tasks, "фон кончился — счёт снят");
    // ядро ждёт ступень: итог фона процесс мог бы отдать модели новым ходом
    st!.clock.advance(30_000);
    await until(() => st!.agy(CS) !== agy, "ждавший перезапуск прошёл");
    const talk = st!.talk() as any[];
    expect(talk.filter((r) => r.kind === "tool")).toMatchObject([{ id: "bg", text: "фон готов" }]);
    expect(talk.filter((r) => r.kind === "out" && r.parts.some((p: any) => p.t === "call"))).toHaveLength(1);
  });

  it("подмена Host в хвосте хода: сообщение уходит новым prompt, не дожидаясь фона; его итог при новом Host снимает счёт", async () => {
    const { hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("фон пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2, "подключение к процессу agy");
    await say("тут?", 2);
    await until(() => st!.talk().some((r) => r.kind === "end"), "прежний ход кончился");
    expect(st!.talk().find((r) => r.kind === "end")).toMatchObject({ stop: "done", text: "фон пущен" });
    expect(again.rec.tasks).toMatchObject([{ id: "bg" }]);
    agy.result("bg", "фон готов");
    agy.say("здесь");
    agy.end();
    await until(() => !again.rec.tasks && again.state === "idle", "фон кончился");
    expect(st!.talk().map((r) => r.kind)).toEqual(["in", "out", "out", "end", "in", "tool", "out", "end"]);
  });

  // чьё: живая проба code-dev 22 дек. (agy 1.6.1, 2 из 2) — прерванному фону agy шлёт итог дважды, второй раз после конца хода
  it("ход с фоном прерван, agy прислал итог вызова дважды: запись вызова и его итог в разговоре по одному, счёт фона снят", async () => {
    const { s, hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    await until(() => !!s.rec.tasks?.some((t) => t.id === "bg"), "фоновая работа у сессии");
    agy.noCancel = true;
    expect(await st!.request("session.call", { to: CS, method: "interrupt" }, PULT)).toMatchObject({ ok: true });
    agy.result("bg", "");
    agy.end("cancelled");
    agy.result("bg", "Command was terminated by signal or canceled", true);
    await agy.settle();
    await say("дальше", 2);
    agy.say("здесь");
    agy.end();
    await until(() => s.state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 2, "следующий ход кончился");
    expect(st!.talk().map((r) => r.kind)).toEqual(["in", "out", "tool", "out", "end", "in", "out", "end"]);
    expect(s.rec.tasks).toBeUndefined();
  });

  // чьё: находка совета prod61 (Opus) — очистка закрывала разговор, который прислал бы итог фона, а счёт оставался; у Codex счёт снимается
  it("очистка разговора при идущем фоне: работа снята со счёта сессии; поздний итог закрытого разговора в новый не попадает — и после подмены Host", async () => {
    const { s, hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("фон пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    agy.end();
    await until(() => s.state === "idle" && !!s.rec.tasks?.some((t) => t.id === "bg"), "ход кончился, фон идёт");
    const was = agy.sid;
    await s.act("clear", []);
    await until(() => agy.sid !== was && st!.talk().some((r) => r.kind === "mark" && r.what === "clear"), "разговор начат заново");
    await until(() => !s.rec.tasks, "фон снят со счёта");
    /** agy шлёт событие закрытого разговора. */
    const late = (id: string) => { const now = agy.sid; agy.sid = was; agy.result(id, "фон готов"); agy.sid = now; };
    late("bg");
    await say("заново", 2);
    agy.say("здесь");
    agy.end();
    await until(() => s.state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 2, "ход нового разговора кончился");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2 && again.state === "idle", "подключение к процессу agy");
    late("bg-2");
    await say("ещё", 3);
    agy.say("и здесь");
    agy.end();
    await until(() => again.state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 3, "ход при новом Host кончился");
    expect(st!.talk().filter((r) => r.kind === "tool")).toEqual([]);
  });

  // чьё: находка совета prod61 (Astra, Opus, Neon) — после подмены Host ответ на прежний session/prompt кончал идущий ход, а слова прежнего
  // хода, чьи куски остались неподтверждёнными, приклеивались к ответу нового
  it("сообщение из хвоста ушло новым prompt, Host подменён: поздний ответ на прежний prompt хода не кончает, слова прежнего хода в новый не попадают", async () => {
    const { hook, agy } = await pointed({});
    await say("работай", 1);
    agy.say("фон пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    agy.holdCut = true;
    agy.cutUsage = { inputTokens: 40, outputTokens: 4 };
    await say("тут?", 2);
    await until(() => st!.talk().some((r) => r.kind === "end") && row()?.state === "busy", "прежний ход кончился, новый идёт");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2 && again.state === "busy", "подключение к процессу agy");
    agy.releaseCut();
    await until(() => st!.talk().some((r: any) => r.kind === "out" && r.usage?.in === 40), "счёт прежнего хода записан");
    expect(st!.talk().filter((r) => r.kind === "end")).toHaveLength(1);
    expect(again.state).toBe("busy");
    agy.say("здесь");
    agy.end("end_turn", { inputTokens: 50, outputTokens: 5 });
    await until(() => again.state === "idle" && st!.talk().filter((r) => r.kind === "end").length === 2, "новый ход кончился");
    expect(st!.talk().filter((r) => r.kind === "end").map((r: any) => r.text)).toEqual(["фон пущен", "здесь"]);
  });

  it("вызов начат до подмены Host, ответ кончился после: вызов — фоновая работа сессии, как без подмены", async () => {
    const { hook, agy } = await pointed({});
    await say("работай", 1);
    agy.call("bg", "run_command", "execute", { CommandLine: "sleep 600" });
    await until(() => st!.talk().some((r) => r.kind === "out"), "запись вызова до подмены");
    await swap();
    const again = st!.kernel.sessions.get(CS)!;
    await until(() => again.launched === "attach" && agy.of("initialize").length === 2, "подключение к процессу agy");
    agy.say("фон пущен");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    await until(() => !!again.rec.tasks?.some((t) => t.id === "bg"), "фоновая работа у сессии");
    agy.result("bg", "фон готов");
    agy.end();
    await until(() => !again.rec.tasks && again.state === "idle", "фон кончился");
  });

  // чьё: прототип code-think 23 дек. (pmx6r0757-w1105) — работы гасил движок раньше, чем их сосчитает ядро: новому процессу говорили об одной
  it("процесс умер с тремя фоновыми работами: новый узнаёт о трёх, слова модели до смерти — в разговоре", async () => {
    const { hook, agy } = await pointed({});
    await say("работай", 1);
    for (const id of ["b1", "b2", "b3"]) agy.call(id, "run_command", "execute", { CommandLine: "sleep 600" });
    agy.say("всё пущено");
    await agy.settle();
    await hook({ hookEventName: "Stop", continuationActive: false });
    await until(() => (st!.kernel.sessions.get(CS)!.rec.tasks ?? []).length === 3, "три работы у сессии");
    agy.exit(null, "", "SIGKILL");
    await until(() => st!.agy(CS) !== agy && st!.agy(CS)?.prompts.length === 1, "весть у нового процесса");
    expect(JSON.stringify(st!.agy(CS).prompts[0]!.prompt)).toContain("Итога фоновых работ прежнего процесса (3) не будет");
    expect(st!.talk().flatMap((r) => (r.kind === "out" ? r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])) : []))).toEqual(["всё пущено"]);
    expect(st!.talk().filter((r) => r.kind === "end")).toMatchObject([{ stop: "interrupted", halt: { why: "died" } }]);
  });

  // чьё: факт прода 21 дек. — schedule у agy держит ход ACP весь срок, ввод сессии ждёт; таймеров у сессий нет (у Claude — CLAUDE_CODE_DISABLE_CRON)
  it("таймер agy: вызов schedule — deny с причиной без точки модулей; остальные инструменты идут к точке before", async () => {
    const { seen, hook } = await pointed({ before: () => undefined });
    const answer = (await hook({ hookEventName: "PreToolUse", toolCall: { name: "schedule", args: { DurationSeconds: "2100", TimerCondition: "any", Prompt: "проверь" } } })) as { decision: string; reason: string };
    expect(answer.decision).toBe("deny");
    expect(answer.reason).toMatch(/таймеров у сессий флота нет/);
    expect(seen).toEqual([]);
    expect(await hook({ hookEventName: "PreToolUse", toolCall: writeCall })).toEqual({ decision: "allow" });
    expect(seen).toHaveLength(1);
  });

  // чьё: слово владельца 1 янв. 2027 — «чтобы хватало пути к файлу»; факт пробы того же дня: ролик тяжелее запаса agy пропадает из обращения молча
  it("ролик тяжелее запаса agy: чтение — deny с весом и тем, как сжать; лёгкий, не ролик и пропавший файл идут к точке before", async () => {
    const { seen, hook } = await pointed({ before: () => undefined }), dir = mkdtempSync(join(tmpdir(), "video-"));
    const read = async (name: string, mib?: number) => {
      if (mib) writeFileSync(join(dir, name), ""), truncateSync(join(dir, name), mib * 1024 * 1024);
      return hook({ hookEventName: "PreToolUse", toolCall: { name: "read_file", args: { Path: join(dir, name) } } });
    };
    expect(await read("boj.mp4", 56)).toEqual({ decision: "deny", reason: expect.stringMatching(/весит 56 МиБ, а больше 18 .*ffmpeg/) });
    expect(seen).toEqual([]);
    expect([await read("m17.MP4", 17), await read("dump.bin", 56), await read("gone.mp4")]).toEqual(Array(3).fill({ decision: "allow" }));
    expect(seen).toHaveLength(3);
  });

  // чьё: слово пользователя 2 дек. и эталон 25; факт опыта 2 дек. — Stop у agy: «continue» с причиной возвращает ход
  it("конец хода: Stop — слова модуля уходят continue с ними; слов нет — пустой ответ", async () => {
    let words: string | undefined = "сессия не убрана";
    const { seen, hook, agy } = await pointed({ end: () => words });
    await say("работай", 1);
    agy.say("смотрю срезы");
    await agy.settle();
    expect(await hook({ hookEventName: "Stop", continuationActive: false })).toEqual({ decision: "continue", reason: "сессия не убрана" });
    expect(seen).toEqual([["end"]]);
    words = undefined;
    expect(await hook({ hookEventName: "Stop", continuationActive: true })).toEqual({});
    expect(seen).toHaveLength(2);
  });

  // чьё: код — дверь прокси: сессии с этим разговором нет — пустой ответ, хук ничего не меняет
  it("чужой разговор: событие с номером, которого нет ни у одной сессии, — 200 и пустой ответ, точки не позваны", async () => {
    const { seen, hook } = await pointed({ before: "запрет", end: "слова" });
    expect(await hook({ hookEventName: "PreInvocation", invocationNum: 0, rootConversationId: "нет-такого" })).toEqual({});
    expect(await hook({ hookEventName: "PreToolUse", toolCall: writeCall, rootConversationId: "нет-такого" })).toEqual({});
    expect(await hook({ hookEventName: "Stop", rootConversationId: "нет-такого" })).toEqual({});
    expect(seen).toEqual([]);
  });

  // чьё: условие совета программы «Switchboard на машине» — у хуков секрет файлом, не в строке запуска; дизайн «Пропуск машины не виден соседям»
  it("хук без секрета: событие своего разговора без секрета и со словом-заглушкой — 403, точки не позваны, строка журнала; хук-команда берёт секрет из файла рядом с собой", async () => {
    const { seen, agy, door } = await pointed({ before: "запрет" });
    const event = JSON.stringify({ conversationId: agy.sid, rootConversationId: agy.sid, hookEventName: "PreToolUse", toolCall: writeCall });
    for (const headers of [{}, { authorization: "Bearer fleet" }]) {
      const r = await fetch(door, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: event });
      expect(r.status).toBe(403);
    }
    expect(seen).toEqual([]);
    expect(st!.journal().filter((l) => l.msg === "agy_hooks" && String(l.why).includes("без секрета двери"))).toHaveLength(2);
    // настоящая хук-команда: событие — в stdin, секрет — из файла рядом со скриптом, в строке запуска его нет
    const [, script, url] = /^"[^"]+" "([^"]+)" (\S+)$/.exec(JSON.parse(readFileSync(join(st!.home, "agy", "config", "hooks.json"), "utf8")).fleet.PreToolUse[0].hooks[0].command)!;
    const hook = spawn(process.execPath, [script!, url!]);
    let out = "";
    hook.stdout.on("data", (d) => (out += d));
    hook.stdin.end(event);
    await new Promise((done) => hook.on("close", done));
    expect(JSON.parse(out)).toMatchObject({ decision: "deny" });
    expect(JSON.stringify(st!.journal())).not.toContain(HOOK);
  });
});

describe("движок agy: память в архив", () => {
  // чьё: факты — 11 дек. точка падала на исчезнувшем -shm; 22 дек. вывод шагов agy дал у одной сессии 14 тысяч файлов и 1,4 ГБ рядом с базой в 0,4 ГБ
  it("база разговора едет копией средством SQLite — с записанным в журнал и без хвоста чужой записи; вывода шагов нет, файл разговора есть; подъём кладёт базу без журнала прежней", async () => {
    const kept = new Map<string, Buffer>();
    const store = createServer((req, res) => {
      const parts: Buffer[] = [];
      req.on("data", (d: Buffer) => parts.push(d)).on("end", () => {
        if (req.method === "PUT") kept.set(req.url!, Buffer.concat(parts));
        res.writeHead(200).end(req.method === "PUT" ? "" : kept.get(req.url!));
      });
    });
    await new Promise<void>((r) => store.listen(0, "127.0.0.1", r));
    const url = (h: string) => `http://127.0.0.1:${(store.address() as { port: number }).port}/${h}`;
    let put: any;
    try {
      await fleet(points());
      st!.services.handlers["points.put"] = (f: any) => ((put = f), f.commit ? { upload: {}, done: true } : { upload: Object.fromEntries(f.files.flatMap((x: any) => x.blocks).map((h: string) => [h, url(h)])), done: false });
      await st!.open("site", GEMINI);
      await say("раз", 1);
      const agy = st!.agy(CS), sid = agy.sid, root = join(agy.dir, "antigravity-cli"), file = join(root, "conversations", `${sid}.db`);
      const live = new DatabaseSync(file);
      live.exec("pragma journal_mode = wal; create table steps (idx integer primary key, text text); insert into steps values (1, 'раз')");
      const dir = join(root, "brain", sid);
      for (const name of ["plan.md", ".system_generated/logs/transcript.jsonl", ".system_generated/logs/transcript_full.jsonl", ".system_generated/steps/1/output.txt", ".system_generated/tasks/task-1.log"]) {
        mkdirSync(join(dir, name, ".."), { recursive: true });
        writeFileSync(join(dir, name), "строка\n");
      }
      expect(statSync(`${file}-wal`).size).toBeGreaterThan(0);
      expect((await st!.request("points.save", { to: CS }, PULT)).ok).toBe(true);
      const point = put;
      expect(point.files.map((f: { path: string }) => f.path)).toEqual([`conversations/${sid}.db`, `brain/${sid}/.system_generated/logs/transcript.jsonl`, `brain/${sid}/plan.md`, "session.json"]);
      // разговор пошёл дальше точки, и прежняя программа ушла, не сведя журнал
      live.exec("insert into steps values (2, 'после точки')");
      agy.end();
      expect((await st!.request("session.remove", { to: CS }, PULT)).ok).toBe(true);
      // программа убита: файлов она больше не держит (Windows открытый не удалит), а база и журнал лежат, как были
      const base = readFileSync(file), wal = readFileSync(`${file}-wal`);
      live.close();
      writeFileSync(file, base);
      writeFileSync(`${file}-wal`, wal);
      expect(statSync(`${file}-wal`).size).toBeGreaterThan(0);
      st!.services.handlers["points.get"] = () => ({
        session: { sid, machine: "laptop", callsign: CS, cwd: st!.dir, serial: "s-00000000-0000-4000-8000-0000000000aa", point: point.point, last: 1, bytes: 0, spec: point.spec },
        files: point.files.map((x: any) => ({ path: x.path, size: x.size, blocks: x.blocks.map((hash: string) => ({ hash, url: url(hash) })) })),
      });
      expect(await st!.request("session.open", { to: "@laptop", spec: {}, source: { session: CS } }, PULT)).toMatchObject({ ok: true });
      const back = new DatabaseSync(file, { readOnly: true });
      expect(back.prepare("select text from steps").all().map((r) => r.text)).toEqual(["раз"]);
      back.close();
    } finally {
      store.close();
    }
  });
});
