// Эталоны: «ход с ответом» (ядро), кэш разговора и сжатие при простое (хозяин пары «провайдер · модель»).
// Источник — дизайны «Сжатие при простое», «Аккаунты и модели» и «Свободная смена модели» (эталоны 11–13).
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as model, MODEL_MODULE } from "../src/modules/model/model.ts";
import { cacheOf } from "../src/modules/model/pair.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { subagentCounts } from "../src/core/engine/memory.ts";
import { claudeDir } from "../src/core/paths.ts";
import { seed, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const MIN = 60_000;
/** Начало поддельных часов стенда. */
const T0 = Date.UTC(2026, 9, 30, 14, 0, 0);
const FABLE = "claude-fable-5-2";
const row = () => st!.link.rows(CS).at(-1)!.row as any;
/** Сколько ответ читает из кэша: остальное — запись и новый ввод. */
const READ = (size: number) => size - 6402;
/** Ответ модели в основном разговоре: размер разговора и срок кэша — как их называет Claude. */
const answer = (size: number, ttl: "1h" | "5m" = "1h", model = FABLE) => ({
  type: "assistant", uuid: `a-${size}-${Math.random()}`, parent_tool_use_id: null,
  message: { model, content: [{ type: "text", text: "готово" }], usage: { input_tokens: 2, cache_read_input_tokens: READ(size), cache_creation_input_tokens: 6400, cache_creation: { ephemeral_1h_input_tokens: ttl === "1h" ? 6400 : 0, ephemeral_5m_input_tokens: ttl === "5m" ? 6400 : 0 } } },
});
/** Ответ стороннего провайдера: чтение из кэша есть, записи и срока нет. */
const foreign = (size: number, read: number, model = "grok-4.5") => ({
  type: "assistant", uuid: `f-${size}-${Math.random()}`, parent_tool_use_id: null,
  message: { model, content: [{ type: "text", text: "готово" }], usage: { input_tokens: size - read, cache_read_input_tokens: read, cache_creation_input_tokens: 0 } },
});
const compacts = () => st!.proc(CS).inputs.filter((i) => i.message.content === "/compact").length;
const journal = (msg: string) => st!.journal().filter((l) => l.msg === msg);
const CATALOG = [{ id: FABLE, window: 1_000_000, protocol: "claude" }, { id: "claude-haiku-5-5", window: 200_000, protocol: "claude" }];
const ORCA = [{ id: "grok-4.5", window: 200_000, protocol: "openai" }];

/** Стенд с хозяином пары: каталог Claude и провайдер orca. */
async function fleet(o: { home?: string; sessions?: Array<{ callsign: string; spec: Record<string, unknown> }> } = {}): Promise<void> {
  st = await stand({ modules: [model()], ...(o.home ? { home: o.home } : {}), ...(o.sessions ? { sessions: o.sessions as never } : {}), start: false });
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: "orca", protocol: "openai", at: 1, tail: "tail", base: "https://api.orca.example" }] });
  st.services.handlers["keys.models"] = (f: any) => ({ models: f.name === "claude" ? CATALOG : ORCA });
  await st.kernel.start();
}
const open = (spec: Record<string, unknown> = { key: "claude", model: FABLE }) => st!.open("site", spec);
/** Запись хозяина пары до старта Host: сессия прежнего Host с кэшем. */
function before(at: number): { home: string; sessions: Array<{ callsign: string; spec: Record<string, unknown> }> } {
  const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
  const pair = { key: "claude", model: FABLE, protocol: "claude", window: 1_000_000 };
  seed(home, MODEL_MODULE, ({ sessions: { [CS]: { pair, cache: { at, size: 212_000, share: 205_598 / 212_000, ttl: 60 * MIN, model: FABLE } } } }));
  return { home, sessions: [{ callsign: CS, spec: { name: "site", cwd: join(home, "work"), key: "claude", model: FABLE } }] };
}

describe("ход с ответом", () => {
  // чьё: слово пользователя 11 нояб. — ход без ответа не зовёт человека; факт опыта — итог хода «/compact» пустой
  it("ход, где модель ответила: «закончила … назад» сдвинулось, человек позван", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("message", { to: CS, text: "сделай" });
    st.clock.advance(MIN);
    await st.turn(CS, [answer(120_000)], "готово");
    expect(row().last).toBe(T0 + MIN);
    expect(st.services.of("reach.send")).toHaveLength(1);
    expect(row().unread).toEqual(["~yuri@example.com"]);
  });

  it("ход без ответа модели — сжатие: время не сдвинулось, зова нет, непрочитанного нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.request("message", { to: CS, text: "сделай" });
    await st.turn(CS, [answer(120_000)], "готово");
    const last = row().last;
    await st.request("session.read", { to: CS });
    st.clock.advance(10 * MIN);
    await st.turn(CS, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 120_000, post_tokens: 9_000 } }], "");
    expect(row().last).toBe(last);
    expect(st.services.of("reach.send")).toHaveLength(1);
    expect(row().unread).toEqual([]);
  });
});

describe("сводка сжатия в записях разговора", () => {
  const boundary = { type: "system", subtype: "compact_boundary", uuid: "b1", compact_metadata: { trigger: "manual", pre_tokens: 120_000, post_tokens: 9_000 } };
  const marks = () => st!.talk().filter((r) => r.kind === "mark" && r.what === "compact");
  /** функции SDK о разговоре, которые звали: файл разговора ради сводки не читается */
  const asked: string[] = [];
  const watch = () => (asked.length = 0, (st!.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (asked.push(name), name === "getSessionMessages" ? [] : {}) }));

  // чьё: находка 16 дек. (сессия game-ux, запись 2784) — в потоке SDK 0.3.348 сводка после границы сжатия не приходит; стоп совета prod46 —
  // файл разговора (до 400 МБ) ради неё не читается; факт 16 дек., дев-флот — файл дописывается позже итога хода: чтение из него — гонка.
  // Сводку отдаёт документированный хук SDK «после сжатия» (PostCompact, поле compact_summary)
  it("хук «после сжатия» отдал сводку: отметка сжатия несёт её текст без обёртки; файл разговора не читается; сводка одного сжатия в отметку следующего не идёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    watch();
    await proc.point("PostCompact", { trigger: "manual", compact_summary: "This session is being continued.\nSummary:\nсводка: слово ГРАНАТ\nPlease continue the conversation" });
    await st.turn(CS, [boundary], "");
    expect(marks()).toEqual([expect.objectContaining({ text: "сводка: слово ГРАНАТ", size: 9_000 })]);
    expect(journal("compact_summary")).toEqual([]);
    // второе сжатие без хука: прежняя сводка не подставляется
    await st.turn(CS, [{ ...boundary, uuid: "b2" }], "");
    expect(marks()[1]).toEqual(expect.not.objectContaining({ text: expect.anything() }));
    expect(asked).toEqual([]);
  });

  // чьё: совет prod46 (16 дек.), круг 3 — находки Neon, Fable, Astra: сводка не переживала подмену Host, не сбрасывалась очисткой, бралась у субагента
  it("хук отдал сводку, Host подменён до отметки: новый Host кладёт её в отметку — сводка хранится с памятью движка", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    await proc.point("PostCompact", { trigger: "manual", compact_summary: "Summary:\nсводка до подмены" });
    await proc.settle();
    const { home, holders } = st;
    await st.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [chat()] });
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "подключение к процессу");
    await st.turn(CS, [boundary], "");
    expect(marks()).toEqual([expect.objectContaining({ text: "сводка до подмены" })]);
  });

  // чьё: совет prod47 (16 дек.), находки Neon и Fable — использованная сводка оставалась в хранилище до следующего сообщения
  it("сводка встала в отметку, Host подменён сразу после: отметка следующего сжатия без хука её не получает", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    await proc.point("PostCompact", { trigger: "manual", compact_summary: "Summary:\nсводка первого сжатия" });
    // подмена — сразу за сообщением, с которым вышла отметка сжатия (итог хода), до следующего сообщения процесса
    proc.play("tool", (m: any) => m.subtype === "session_state_changed" && m.state === "running");
    proc.send(boundary);
    proc.play("tool", (m: any) => m.type === "result", { result: "" });
    await until(() => marks().length === 1, "отметка сжатия");
    await proc.settle();
    const { home, holders } = st;
    await st.kernel.shutdown("подмена");
    st = await stand({ home, holders, modules: [chat()] });
    await until(() => st!.kernel.sessions.get(CS)?.state !== "starting", "подключение к процессу");
    await st.turn(CS, [{ ...boundary, uuid: "b2" }], "");
    expect(marks().map((m) => (m as { text?: string }).text)).toEqual(["сводка первого сжатия", undefined]);
  });

  it("сжатие субагента и сводка до очистки разговора в отметку не идут", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    // сжатие субагента — не сжатие разговора сессии
    await proc.point("PostCompact", { trigger: "auto", agent_id: "agent-1", compact_summary: "Summary:\nсводка субагента" });
    await st.turn(CS, [boundary], "");
    // сводка пришла, а разговор начат заново: отметке нового разговора она чужая
    await proc.point("PostCompact", { trigger: "manual", compact_summary: "Summary:\nсводка прежнего разговора" });
    proc.send({ type: "system", subtype: "init", session_id: "11111111-2222-4333-8444-555555555555", model: "m" });
    await st.turn(CS, [{ ...boundary, uuid: "b2" }], "");
    expect(marks().map((m) => (m as { text?: string }).text)).toEqual([undefined, undefined]);
  });

  // чьё: устав — «система ловит, агент чинит»: сводки нет — отметка идёт как есть, причина в журнале
  it("хук сводку не отдал: отметка без текста, причина — строкой журнала о сессии", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    await st.turn(CS, [boundary], "");
    expect(marks()).toEqual([expect.not.objectContaining({ text: expect.anything() })]);
    expect(journal("compact_summary")).toMatchObject([{ level: "warn", callsign: CS }]);
  });
});

describe("час кэша в строке сессии", () => {
  // чьё: слово пользователя 15 нояб. — «время кэша сессии»; факт опыта — кэш часовой
  it("ответ записал разговор в часовой кэш, разговор 120 К: в строке час кэша — час от ответа, часа сжатия нет", async () => {
    await fleet();
    await open();
    st!.clock.advance(5 * MIN);
    await st!.turn(CS, [answer(120_000)]);
    expect(row().cache).toEqual({ until: T0 + 5 * MIN + 60 * MIN, size: 120_000, share: READ(120_000) / 120_000 });
  });

  // чьё: слово пользователя 11 нояб. — 54-я минута, от 200 К
  it("то же, разговор 212 К: в строке ещё и час сжатия — 54-я минута после ответа", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(212_000)]);
    expect(row().cache).toEqual({ until: T0 + 60 * MIN, compact: T0 + 54 * MIN, size: 212_000, share: READ(212_000) / 212_000 });
  });
});

describe("кэш на любой модели", () => {
  // эталон 11 — чьё: слово пользователя 17 нояб. — «на всех моделях должен работать горячий кэш-индикатор»; факт опыта — сторонние называют чтения из кэша, срок — нет;
  // слово пользователя 24 дек. — убрать неиспользуемое, в том числе срок кэша на ключе провайдера: «тёплый до» — только у Claude
  it("ответ стороннего с чтением из кэша: в строке размер и доля из кэша, срока нет", async () => {
    await fleet();
    await open({ key: "orca", model: "grok-4.5" });
    await st!.turn(CS, [foreign(40_000, 38_000)]);
    expect(row().cache).toEqual({ size: 40_000, share: 0.95 });
  });

  // эталон 11, путь с переводом — чьё: факт живой проверки 17 нояб. — у OpenAI-протокола и Meta ответ приходит без размера, размер называет конец вызова
  it("путь с переводом: ответ без размера запись кэша не трогает, размер и доля берутся из события конца вызова", async () => {
    await fleet();
    await open({ key: "orca", model: "grok-4.5" });
    const empty = { ...foreign(0, 0), message: { ...foreign(0, 0).message, usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } };
    await st!.turn(CS, [empty, { type: "stream_event", parent_tool_use_id: null, event: { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { input_tokens: 2_000, cache_read_input_tokens: 38_000, cache_creation_input_tokens: 0, output_tokens: 10 } } }]);
    expect(row().cache).toEqual({ size: 40_000, share: 0.95 });
  });

  // чьё: снимок владельца 27 дек. — «5005 %» у сессии Gemini (pmx6r0757-w1535); числа — записи ответов рабочего флота, 26 дек. 2026
  it("agy, счёт хода из многих вызовов: доля — от отправленного в том же счёте, а не от размера разговора", () => {
    const share = (u: Parameters<typeof cacheOf>[0]) => cacheOf(u, "gemini-4-neon-high", "gemini", undefined, T0);
    const many = share({ in: 842_116, out: 186_063, cached: 41_892_590, size: 160_971 });
    expect([many.size, Math.round(many.share * 100)]).toEqual([160_971, 98]);
    const one = share({ in: 3_178, out: 124, cached: 124_665, size: 127_967 });
    expect([one.size, Math.round(one.share * 100)]).toEqual([127_967, 98]);
  });

  // эталон 12 — чьё: факт опыта 17 нояб. — срок кэша доставался новой модели от прежней
  it("смена модели: кэш холодный до первого ответа новой модели, срок прежней не наследуется", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(120_000)]);
    expect(row().cache.until).toBe(T0 + 60 * MIN);
    expect(await st!.request("session.update", { to: CS, patch: { key: "orca", model: "grok-4.5" } })).toMatchObject({ ok: true });
    expect(row().cache).toBeUndefined();
    await st!.turn(CS, [foreign(121_000, 0)]);
    expect(row().cache).toEqual({ size: 121_000, share: 0 });
  });

  // эталон 13 — чьё: слово пользователя 17 нояб. — «правильный размер контекста и сжатия на всех моделях»; правило 11 нояб. — от 200 К, за 6 минут до конца срока;
  // слово пользователя 24 дек. — убрать неиспользуемое, в том числе срок кэша на ключе провайдера: сжатие при простое — только у Claude
  it("сторонний провайдер, разговор 212 К: размер верный, «/compact» при простое не уходит", async () => {
    await fleet();
    await open({ key: "orca", model: "grok-4.5" });
    await st!.turn(CS, [foreign(212_000, 200_000)]);
    expect(row().cache).toEqual({ size: 212_000, share: 200_000 / 212_000 });
    st!.clock.advance(60 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
  });
});

describe("сжатие при простое", () => {
  // чьё: слово пользователя 11 нояб. — «давай спроектируем самостоятельно»: 54-я минута, от 200 К, кэш часовой
  it("разговор 212 К, кэш часовой, сессия простаивает: на 54-й минуте во ввод уходит /compact и строка журнала", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(212_000)]);
    st!.clock.advance(53 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
    st!.clock.advance(MIN);
    await until(() => compacts() === 1, "/compact во вводе");
    expect(journal("idle_compact")).toMatchObject([{ callsign: CS, size: 212_000 }]);
  });

  it("разговор 120 К: на 54-й минуте ничего не уходит", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(120_000)]);
    st!.clock.advance(60 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
  });

  it("кэш пятиминутный: разговор 212 К не сжимается", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(212_000, "5m")]);
    st!.clock.advance(60 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
    expect(row().cache).toEqual({ until: T0 + 5 * MIN, size: 212_000, share: READ(212_000) / 212_000 });
  });

  it("человек вернулся на 30-й минуте: таймер снят, срок считается от нового ответа", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(212_000)]);
    st!.clock.advance(30 * MIN);
    await st!.turn(CS, [answer(214_000)]);
    st!.clock.advance(30 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
    st!.clock.advance(24 * MIN);
    await until(() => compacts() === 1, "/compact во вводе");
  });

  it("разговор сжат: размер — после сжатия, второй раз он не сжимается", async () => {
    await fleet();
    await open();
    await st!.turn(CS, [answer(212_000)]);
    st!.clock.advance(54 * MIN);
    await until(() => compacts() === 1, "/compact во вводе");
    await st!.turn(CS, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 212_000, post_tokens: 9_000 } }], "");
    expect(row().cache).toEqual({ until: T0 + 54 * MIN + 60 * MIN, size: 9_000, share: READ(212_000) / 212_000 });
    st!.clock.advance(60 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(1);
  });

  // устав: после перезапуска модуль и ядро поднимают своё из хранилища
  it("Host подменён на 20-й минуте простоя: таймер взведён из записи сессии, /compact уходит на 54-й минуте от ответа", async () => {
    await fleet(before(T0 - 20 * MIN));
    expect(row().cache).toEqual({ until: T0 + 40 * MIN, compact: T0 + 34 * MIN, size: 212_000, share: 205_598 / 212_000 });
    st!.clock.advance(33 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
    st!.clock.advance(MIN);
    await until(() => compacts() === 1, "/compact во вводе");
  });

  // устав: «система ловит, агент чинит» — догоняющего сжатия нет
  it("Host поднят после срока: строка журнала с причиной, разговор не сжат", async () => {
    await fleet(before(T0 - 58 * MIN));
    st!.clock.advance(60 * MIN);
    await st!.settle(CS);
    expect(compacts()).toBe(0);
    expect(journal("idle_compact_late")).toHaveLength(1);
    expect(row().cache).toEqual({ until: T0 + 2 * MIN, size: 212_000, share: 205_598 / 212_000 });
  });
});

// чьё: факт — рабочий флот, сутки до 23 дек. 2026: у ответов субагентов Claude в среднем 17 токенов выхода против 1003 у самих сессий; проба того же
// дня — SDK 0.3.353 отдаёт сообщения субагента со счётом начала ответа, итог вызова лежит в файле разговора субагента
describe("счёт ответов субагента Claude", () => {
  const UNDER = "toolu_agent", AGENT = "a64f9c53";
  const usage = (out: number, think?: number) => ({ input_tokens: 2, cache_read_input_tokens: 0, cache_creation_input_tokens: 33_473, output_tokens: out, ...(think !== undefined ? { output_tokens_details: { thinking_tokens: think } } : {}) });
  /** Сообщение ответа id: один блок, счёт — начала вызова. */
  const said = (id: string, block: object) => ({ type: "assistant", uuid: `${id}-${Math.random()}`, parent_tool_use_id: UNDER, agent_id: AGENT, message: { id, model: "claude-haiku-5-5", role: "assistant", content: [block], stop_reason: null, usage: usage(5) } });
  const call = (id: string) => ({ type: "tool_use", id, name: "Bash", input: { command: "echo раз" } });
  const done = (id: string) => ({ type: "user", uuid: `u-${id}`, parent_tool_use_id: UNDER, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "раз" }] } });
  /** Работа субагента кончена: её номер — номер субагента. */
  const over = { type: "system", subtype: "task_notification", task_id: AGENT, tool_use_id: UNDER, status: "completed", summary: "готово" };
  /** Строка файла разговора субагента: итог вызова стоит у каждой строки ответа. */
  const kept = (id: string, stop: string | null, u: object) => ({ type: "assistant", uuid: `k-${id}`, message: { id, role: "assistant", content: [], stop_reason: stop, usage: u } });
  const WORK = [said("m1", { type: "text", text: "пишу раз" }), said("m1", call("t1")), done("t1"), said("m2", { type: "text", text: "готово" }), over];
  /** Разговор субагента на диске: строки дописываются в его файл. */
  const onDisk = (id: string, rows: object[]) => {
    const dir = join(claudeDir(), "projects", "-w", id, "subagents");
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, `agent-${AGENT}.jsonl`), rows.map((r) => `${JSON.stringify(r)}\n`).join(""));
  };
  const outs = () => st!.talk().filter((r) => r.kind === "out" && r.under === UNDER).map((r) => (r as { usage?: object }).usage);

  it("выход и размышление — из итога вызова, один счёт на вызов; ответ самой сессии — как прежде", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    onDisk(s.rec.sessionId, [kept("m1", null, usage(5)), kept("m1", "tool_use", usage(223, 114)), { type: "user", message: { content: "я".repeat(400_000) } }, kept("m2", "end_turn", usage(412, 0))]);
    await st.turn(CS, [...WORK, answer(40_000)]);
    const base = { in: 2, cached: 0, written: 33_473 };
    expect(outs()).toEqual([undefined, undefined, { ...base, out: 223, think: 114 }, undefined, { ...base, out: 412, think: 0 }]);
    expect(st.talk().findLast((r) => r.kind === "out" && !r.under)).toMatchObject({ usage: { in: 2, cached: READ(40_000), written: 6400 } });
    expect(journal("subagent_usage")).toEqual([]);
  });

  // чьё: слепой архитектор, 24 дек. (pmx6r0757-w1106) — конец главного хода закрывал вызов фонового субагента, пока итога в файле ещё не было: счёт пропадал.
  // Порядок — с настоящей программы 0.3.357: номер работы — номер субагента; конец работы — после последнего его ответа; итог вызова ложится в файл
  // позже слова о конце работы, но раньше итога хода о ней
  it("субагент в фоне пережил конец хода: счёт его вызова встаёт с итогом хода, начатого концом его работы; ложной строки журнала нет", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    proc.send({ type: "system", subtype: "task_started", task_id: AGENT, tool_use_id: UNDER, description: "дело", task_type: "local_agent", is_backgrounded: true });
    await st.turn(CS, [said("m1", { type: "text", text: "пишу" })]);
    expect(outs()).toEqual([undefined]);
    proc.send({ type: "system", subtype: "task_updated", task_id: AGENT, patch: { status: "completed" } });
    proc.send(over);
    await proc.settle();
    onDisk(s.rec.sessionId, [kept("m1", "end_turn", usage(223, 114))]);
    await st.turn(CS);
    expect(outs()).toEqual([undefined, { in: 2, cached: 0, written: 33_473, out: 223, think: 114 }]);
    expect(journal("subagent_usage")).toEqual([]);
  });

  it.each([
    ["вызов оборван: итога в файле нет", [kept("m1", null, usage(5)), kept("m2", null, usage(5))]],
    ["файла нет", undefined],
  ])("%s — счёта нет, начало ответа за итог не выдаётся; строка журнала одна", async (_name, rows) => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    if (rows) onDisk(s.rec.sessionId, rows);
    await st.turn(CS, [...WORK, answer(40_000)]);
    expect(outs()).toEqual([undefined, undefined, undefined]);
    expect(journal("subagent_usage")).toMatchObject([{ callsign: CS, level: "warn" }]);
  });

  // чьё: замер совета 23 дек. (pmx6r0757-w1085) — файл читался целиком на каждый ответ: 30 файлов по 25 МБ останавливали Host до 1,4 с и брали 2,7 ГБ
  it("файл дочитывается с прежнего места: прочитанное второй раз не читается, недописанная строка ждёт своего конца, прочитанное раньше времени не теряется", async () => {
    const id = randomUUID(), counts = subagentCounts(), line = (n: string, out: number) => JSON.stringify(kept(n, "end_turn", usage(out)));
    onDisk(id, [kept("m1", "tool_use", usage(10))]);
    const file = join(claudeDir(), "projects", "-w", id, "subagents", `agent-${AGENT}.jsonl`);
    expect(await counts(id, AGENT, "m1")).toEqual(usage(10));
    const next = line("m2", 20);
    appendFileSync(file, next.slice(0, 60));
    expect(await counts(id, AGENT, "m2")).toBeUndefined();
    // чтение запоздало: итог следующего ответа уже в файле — он не теряется
    appendFileSync(file, `${next.slice(60)}\n${line("m3", 30)}\n`);
    expect([await counts(id, AGENT, "m2"), await counts(id, AGENT, "m3")]).toEqual([usage(20), usage(30)]);
    writeFileSync(file, `${line("m1", 77)}\n`);
    expect([await counts(id, AGENT, "m1"), await counts(id, "нет-такого", "m1")]).toEqual([undefined, undefined]);
  });
});
