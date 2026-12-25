// Эталоны непрерывного режима (page/d-persistent-mode): номер теста — номер эталона договора. На стенде — настоящее ядро, чат и
// «модель сессии», поддельные харнесы, службы и часы.
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Refusal } from "@sb/protocol";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as persist, REST_MS } from "../src/modules/persist/persist.ts";
import { make as work } from "../src/modules/work/work.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop", PULT = "pult~yuri@example.com";
const MIN = 60_000, HOUR = 60 * MIN;
const FABLE = "claude-fable-5-2", NEON = "gemini-4-neon-high", GPT = "gpt-5.5";
const s = () => st!.kernel.sessions.get(CS)!;
const row = () => st!.link.rows(CS).at(-1)!.row as { state: string; rest?: { until: number }; spent?: number; unread?: string[]; spec: { persist?: number } };
const now = () => st!.clock.now();

/** Харнес глазами теста: ввод каждого взятого хода строкой, ответ модели с концом хода и начало разговора заново без ответа модели. */
type Harness = { spec: { key: string; model: string }; inputs(): string[]; settle(): Promise<void>; /** ход из одного вызова, без единого слова модели */ silent(): Promise<void>; /** ход взял ввод: процесс Claude Code говорит об этом сам, остальные берут его запросом */ took?(): void; answer(text: string): Promise<void>; anew(): Promise<void> };
const over = async (n: number) => until(() => st!.talk().filter((r) => r.kind === "end").length > n && s().state === "idle", "ход кончился");
const ends = () => st!.talk().filter((r) => r.kind === "end").length;
const marked = (what: string) => until(() => st!.talk().some((r) => r.kind === "mark" && r.what === what) && s().state === "idle", `отметка ${what}`);
const HARNESS: Record<string, Harness> = {
  "Claude Code": {
    spec: { key: "claude", model: FABLE },
    inputs: () => st!.proc(CS).inputs.map((i) => JSON.stringify(i.message.content)),
    settle: () => st!.settle(CS),
    silent: () => st!.turn(CS, [{ type: "assistant", uuid: `t${ends()}`, message: { id: `mt${ends()}`, role: "assistant", content: [{ type: "tool_use", id: `tu${ends()}`, name: "mcp__fleet__board_do", input: {} }] } }, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: `tu${ends()}`, content: "ок" }] } }], ""),
    took: () => st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "running"),
    answer: (text) => st!.turn(CS, [{ type: "assistant", uuid: `a${ends()}`, message: { id: `m${ends()}`, role: "assistant", content: [{ type: "text", text }], usage: { input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 10 } } }, { type: "stream_event", parent_tool_use_id: null, event: { type: "message_delta", usage: { input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 10 } } }], text),
    anew: () => st!.turn(CS, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 120_000, post_tokens: 9_000 } }], ""),
  },
  Antigravity: {
    spec: { key: "gemini", model: NEON },
    inputs: () => st!.agy(CS).prompts.map((p) => JSON.stringify(p.prompt)),
    settle: () => st!.agy(CS).settle(),
    async silent() {
      const n = ends(), agy = st!.agy(CS);
      agy.call(`tu${n}`, "board_do", "other", {});
      agy.result(`tu${n}`, "ок");
      agy.end();
      await over(n);
    },
    async answer(text) {
      const n = ends();
      st!.agy(CS).say(text);
      st!.agy(CS).end("end_turn", { inputTokens: 100, cachedReadTokens: 1000, outputTokens: 10 });
      await over(n);
    },
    anew: async () => (await s().act("clear", []), marked("clear")).then(() => {}),
  },
  Codex: {
    spec: { key: "chatgpt", model: GPT },
    inputs: () => st!.codex(CS).turns.map((t) => JSON.stringify(t.input)),
    settle: () => st!.codex(CS).settle(),
    async silent() {
      const n = ends(), cx = st!.codex(CS);
      cx.mcp(`tu${n}`, "fleet", "board_do", {}, "ок");
      cx.end();
      await over(n);
    },
    async answer(text) {
      const n = ends();
      st!.codex(CS).say(text);
      st!.codex(CS).usage({ inputTokens: 1100, cachedInputTokens: 1000, outputTokens: 10 });
      st!.codex(CS).end();
      await over(n);
    },
    async anew() {
      const n = ends(), cx = st!.codex(CS);
      // сжатие Codex ведёт своим ходом, и отметка встаёт раньше его конца: текст режима приходит посреди него
      cx.longCompact = true;
      await s().act("compact", []);
      await until(() => st!.talk().some((r) => r.kind === "mark" && r.what === "compact"), "отметка compact");
      await cx.settle();
      cx.end();
      await over(n);
      await cx.settle();
    },
  },
};
const claude = HARNESS["Claude Code"]!;

function serve(x: Stand): void {
  x.services.handlers["keys.list"] = () => ({ keys: [
    { name: "a@example.com", protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } },
    { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" },
    { name: "chatgpt/c1@example.com", protocol: "chatgpt", at: 1, tail: "tail" },
  ] });
  x.services.handlers["keys.models"] = (f: any) => ({ models: [{ id: f.name === "gemini" ? NEON : f.name === "chatgpt" ? GPT : FABLE, window: 1_000_000 }] });
}
async function fleet(o: Parameters<typeof stand>[0] = {}): Promise<Stand> {
  st = await stand({ home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), persist()], start: false, ...o });
  serve(st);
  await st.kernel.start();
  return st;
}
/** Сообщение человека взято ходом — n-й ввод процесса. */
async function say(h: Harness, text: string): Promise<void> {
  const n = h.inputs().length;
  expect((await st!.request("message", { to: CS, text }, PULT)).ok).toBe(true);
  await taken(h, n + 1);
}
const taken = async (h: Harness, n: number) => {
  await until(() => h.inputs().length === n, `ввод ${n}`);
  h.took?.();
  await until(() => s().state === "busy", "ход идёт");
};
/** Сессия в режиме на 8 часов, первый ход идёт. */
async function going(h = claude, till = 8 * HOUR, spec: Record<string, unknown> = {}): Promise<number> {
  await fleet();
  const persist = now() + till;
  await st!.open("site", { ...h.spec, persist, ...spec }, PULT);
  await until(() => s().state === "idle", "сессия готова");
  await say(h, "удаляй дубликаты");
  return persist;
}
/** Времени прошло ms: ни одного ввода. */
async function quiet(h: Harness, ms: number): Promise<void> {
  await h.settle();
  const n = h.inputs().length;
  st!.clock.advance(ms);
  await h.settle();
  expect(h.inputs()).toHaveLength(n);
  expect(s().state).toBe("idle");
}
/** Host подменён, пока его не было, прошло ms; процесс тот же. */
async function swap(ms: number): Promise<void> {
  const { home, holders, proxy, kernel, clock } = st!, was = clock.now();
  await kernel.shutdown("подмена");
  st = await stand({ home, holders, proxy, modules: [chat(), model(), persist()], start: false });
  serve(st);
  st.clock.advance(was + ms - st.clock.now());
  await st.kernel.start();
  await until(() => s().state === "idle", "сессия подхвачена");
  await until(() => st!.link.rows(CS).length || st!.link.of("machine.hello").length, "строка ушла");
}
const calls = () => st!.services.of("reach.send").length;
const journal = (kind: string) => st!.journal().filter((l) => l.msg === "persist" && l.kind === kind);

describe.each(Object.entries(HARNESS))("непрерывный режим · %s", (_name, h) => {
  // эталоны 1, 2, 6, 10 и 13 — чьё: слова владельца 22 дек. («отдыхает до часа», «персистент режим не останавливается») и 24 дек. («мыслитель не
  // ждет - если надо что то ждать то это тикет»); 10 — код и опыт 22 дек.
  it("1 · ход кончился — через 55 минут, раньше часа, один ввод; текст режима пришёл с первым ходом и один раз", async () => {
    const till = await going(h);
    expect(h.inputs()[0]).toContain("Непрерывный режим");
    expect(h.inputs()[0]).toContain(`${s().rec.serial}.md`);
    await h.answer("сделано");
    expect(REST_MS).toBe(55 * MIN);
    expect(row()).toMatchObject({ state: "idle", spent: 1110, spec: { persist: till } });
    expect(row().rest).toEqual({ until: now() + REST_MS });
    await quiet(h, REST_MS - 1000);
    st!.clock.advance(1000);
    await taken(h, 2);
    expect(h.inputs()[1]).toContain("— прошло 55 минут с конца хода. До срока режима — ");
    expect(h.inputs()[1]).toContain('kind=\\"wake\\"');
    expect(h.inputs()[1]).not.toContain("Непрерывный режим");
    await until(() => row().state === "busy" && !row().rest, "идёт ход — отдыха в строке нет");
    await h.answer("слит");
    expect(row().spent).toBe(2220);
  });

  // чьё: приёмка w557 (code-triage, 22 дек.) — у GPT и Gemini ход из одних вызовов терял отдых, и будильник звонил подряд
  it("разбуженная кончила ход без единого слова: следующая побудка — через те же 55 минут, а не подряд", async () => {
    await going(h);
    await h.answer("сделано");
    st!.clock.advance(REST_MS);
    await taken(h, 2);
    await h.silent();
    expect(row().rest).toEqual({ until: now() + REST_MS });
    await quiet(h, REST_MS - 1000);
    st!.clock.advance(1000);
    await taken(h, 3);
  });

  // чьё: совет prod94 (w1495) — у GPT и Gemini такой ход ответом не считался, и машина молчала до срока режима
  it("срочное письмо прервало ход, следующий прошёл одними вызовами: побудка — через 55 минут", async () => {
    await going(h);
    expect((await st!.request("message", { to: CS, text: "стой", priority: "now" }, "docs@laptop")).ok).toBe(true);
    await taken(h, 2);
    await h.silent();
    expect(row().rest).toEqual({ until: now() + REST_MS });
    st!.clock.advance(REST_MS);
    await taken(h, 3);
  });

  it("6 · сообщение человека посреди отдыха — ход сразу; прежний будильник молчит, отдых считается от конца этого хода", async () => {
    await going(h);
    await h.answer("сделано");
    await quiet(h, 30 * MIN);
    await say(h, "как дела?");
    st!.clock.advance(20 * MIN);
    await h.answer("хорошо");
    expect(row().rest).toEqual({ until: now() + REST_MS });
    await quiet(h, REST_MS - MIN);
    st!.clock.advance(MIN);
    await taken(h, 3);
  });

  it("10 · контекст начат заново посреди отдыха: час пробуждения прежний, текст режима и сводка приходят с ним", async () => {
    await going(h);
    writeFileSync(join(st!.home, "persist", `${s().rec.serial}.md`), "- **Задача** — удали дубликаты\n");
    await h.answer("сделано");
    const at = row().rest!.until, n = h.inputs().length;
    await quiet(h, 30 * MIN);
    await h.anew();
    expect(row().rest).toEqual({ until: at });
    st!.clock.advance(at - now());
    await until(() => h.inputs().slice(n).some((x) => x.includes("минут с конца хода")), "пробуждение в тот же час");
    const told = h.inputs().slice(n).filter((x) => x.includes("# Непрерывный режим"));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain("удали дубликаты");
  });

  // чьё: слово пользователя 11 дек. — перезапуск разговора не меняет; данное сессии второй раз не приходит
  it("новый процесс на том же разговоре: текст режима второй раз не приходит, отдых идёт до прежнего часа", async () => {
    await going(h);
    await h.answer("сделано");
    const at = row().rest!.until;
    await st!.request("session.stop", { to: CS }, PULT);
    expect(row().rest).toBeUndefined();
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => row().state === "idle", "сессия снова готова");
    expect(row().rest?.until).toBe(at);
    st!.clock.advance(at - now());
    await until(() => h.inputs().at(-1)?.includes("минут с конца хода"), "пробуждение");
    expect(h.inputs().at(-1)).not.toContain("# Непрерывный режим");
  });
});

describe("непрерывный режим", () => {
  // чьё: слово code-chief 24 дек. — «в день выкладки ни спящая сессия не остаётся без будильника»: отдых до условия поставил прежний Host
  it("отдых, который назвали прежнему Host: до своего часа тихо, условие не спрашивается, в час — ввод", async () => {
    await going();
    await claude.answer("отдыхаю");
    const at = now() + 3 * HOUR;
    st!.kernel.disk.section<object>("host-persist", s().rec.serial).update((p) => ({ ...p, rest: { until: at, text: "слит ли запрос", when: { run: "merged 412", for: "30s", every: "5m", title: "запрос #412 слит" } } }));
    await swap(10 * MIN);
    await quiet(claude, at - now() - 1000);
    expect(st!.services.of("shell.run")).toEqual([]);
    st!.clock.advance(1000);
    await taken(claude, 2);
    await claude.answer("слит");
    expect(row().rest).toEqual({ until: now() + REST_MS });
  });

  // чьё: слово владельца 22 дек. — «сделать промпты конфигурируемы в настройке»
  it("12 · текст режима: свой у проекта — в контексте первого хода он, подстановки раскрыты; сменили — новый со следующим сжатием; служба молчит — текст флота", async () => {
    let persist: string | undefined = "Наш круг. Срок: {till}. Сводка: {sheet}.";
    await fleet();
    st!.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
    st!.services.handlers["work.dictionary"] = () => {
      if (persist === undefined) throw new Refusal("offline", "службы нет");
      return { kinds: [], places: [], tags: [], asks: [], writers: [], persist };
    };
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, ...claude.spec, project: "site", persist: now() + 8 * HOUR }, prompt: "удаляй дубликаты" }, PULT)).ok).toBe(true);
    await taken(claude, 1);
    // текст стоит уже в первом ходе, перед словами человека
    expect(claude.inputs()[0]).toMatch(/Наш круг\. Срок: 30 октября[^{}]*, осталось 8 ч\. Сводка: [^{}]*\.md\..*удаляй дубликаты/);
    expect(claude.inputs()[0]).not.toContain("# Непрерывный режим");
    await claude.answer("готово");
    persist = "Новый круг.";
    await claude.anew();
    // текст спрашивают у служб: вложение встаёт в очередь или уходит процессу после отметки
    await until(() => [...claude.inputs(), ...st!.kernel.disk.inputs(s().rec.serial).map((x) => JSON.stringify(x))].some((x) => x.includes("Новый круг.")), "новый текст пришёл");
    await claude.settle();
    await say(claude, "дальше");
    expect(claude.inputs().slice(1).filter((x) => x.includes("Новый круг."))).toHaveLength(1);
    await claude.answer("готово");
    // продолженному разговору текст уже дан: новый процесс служб о нём не спрашивает; один вопрос — об окне сжатия, его задаёт каждый запуск
    const asked = () => st!.services.of("work.dictionary").length, n = asked();
    await st!.request("session.stop", { to: CS }, PULT);
    await st!.request("session.start", { to: CS }, PULT);
    await until(() => s().state === "idle", "сессия снова готова");
    expect(asked()).toBe(n + 1);
    persist = undefined;
    expect((await st!.request("session.update", { to: CS, patch: { persist: now() + 9 * HOUR } }, PULT)).ok).toBe(true);
    await say(claude, "ещё");
    expect(claude.inputs().at(-1)).toContain("# Непрерывный режим");
    expect(journal("text")).toMatchObject([{ level: "warn" }]);
  });

  // чьё: рабочий флот, 23 дек. 2026 — без отдыха после прерванного хода сессия стояла бы до срока режима (pmx6r0757-w1202)
  it.each(["срочное письмо соседа", "смерть процесса"])("ход прервали: %s — отдых встаёт с концом следующего хода", async (what) => {
    await going();
    if (what === "смерть процесса") {
      const was = st!.proc(CS);
      was.send({ type: "assistant", uuid: "a-cut", user_message_uuids: [was.inputs.at(-1)!.uuid], message: { id: "m-cut", role: "assistant", content: [{ type: "text", text: "сейчас" }] } });
      await until(() => !!s().rec.turn?.since, "ход идёт");
      was.exit(null, "", "SIGKILL");
      await until(() => { const next = st!.holders.procs.get(CS); return !!next && next !== was && next.inputs.length === 1; }, "весть у нового процесса");
      await taken(claude, 1);
    } else {
      expect((await st!.request("message", { to: CS, text: "стой", priority: "now" }, "docs@laptop")).ok).toBe(true);
      await taken(claude, 2);
    }
    await claude.answer("поняла");
    expect(row().rest).toEqual({ until: now() + REST_MS });
  });

  // чьё: слово владельца — «остановили — стоит до вашего слова»
  it("7 · ход прервали: отдыха нет, ввода нет до самого срока; сообщение — и отдых снова ставится концом хода", async () => {
    await going(claude, 48 * HOUR);
    const n = ends();
    await st!.request("session.call", { to: CS, method: "interrupt" }, PULT);
    st!.proc(CS).play("interrupt", (m) => m.type === "result");
    st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await over(n);
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "interrupted" });
    expect(row().rest).toBeUndefined();
    // сжатие при простое будильника прерванной не ставит
    await claude.anew();
    expect(row().rest).toBeUndefined();
    await quiet(claude, 24 * HOUR);
    await say(claude, "дальше");
    await claude.answer("иду");
    expect(row().rest).toEqual({ until: now() + REST_MS });
  });

  it("8 · до срока человека не зовут и непрочитанного нет; срок вышел — один ввод, ключ снят, конец этого хода зовёт человека", async () => {
    await going(claude, 45 * MIN);
    await claude.answer("сделано");
    expect([calls(), row().unread]).toEqual([0, []]);
    st!.clock.advance(45 * MIN);
    await taken(claude, 2);
    expect(claude.inputs()[1]).toContain("Срок непрерывного режима вышел");
    expect(row()).not.toHaveProperty("spec.persist");
    expect(row()).not.toHaveProperty("spent");
    await claude.answer("итог");
    expect([calls(), row().unread]).toEqual([1, ["~yuri@example.com"]]);
    // режим кончен: дальше тихо
    await quiet(claude, 24 * HOUR);
  });

  it("8 · срок вышел посреди хода — слова об этом приходят в него; у прерванной сессии — со следующим сообщением", async () => {
    await going(claude, 2 * HOUR);
    st!.clock.advance(2 * HOUR);
    await taken(claude, 2);
    expect(claude.inputs()[1]).toContain("Срок непрерывного режима вышел");
    expect(s().state).toBe("busy");
    await claude.answer("итог");
    expect(calls()).toBe(1);
    await st!.request("session.update", { to: CS, patch: { persist: now() + HOUR } }, PULT);
    await say(claude, "ещё");
    const n = ends();
    await st!.request("session.call", { to: CS, method: "interrupt" }, PULT);
    st!.proc(CS).play("interrupt", (m) => m.type === "result");
    st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await over(n);
    await quiet(claude, HOUR);
    await until(() => row().spec.persist === undefined, "ключ снят");
    await say(claude, "что сделано?");
    expect(claude.inputs().at(-1)).toContain("Срок непрерывного режима вышел");
  });

  // чьё: договор, эталон 8 — человека зовёт конец хода, который услышал о сроке. Antigravity ввода посреди хода не берёт
  it("8 · срок вышел посреди хода Antigravity: прежний ход кончился — человека не зовут; слова о сроке взял следующий, он и зовёт — один раз", async () => {
    const agy = HARNESS.Antigravity!;
    await going(agy, 2 * HOUR);
    st!.clock.advance(2 * HOUR);
    await agy.settle();
    expect(agy.inputs()).toHaveLength(1);
    st!.agy(CS).say("дело сделано");
    st!.agy(CS).end();
    await taken(agy, 2);
    expect(agy.inputs()[1]).toContain("Срок непрерывного режима вышел");
    expect([calls(), row().unread]).toEqual([0, []]);
    await agy.answer("итог");
    expect([calls(), row().unread]).toEqual([1, ["~yuri@example.com"]]);
    expect(row()).not.toHaveProperty("spec.persist");
    await quiet(agy, 24 * HOUR);
  });

  // чьё: приёмка code-trim, 22 дек. — письмо машины (памяти, инструментов) ответа человеку не заменяет
  it("обычная сессия Antigravity, посреди хода пришло сообщение от машины: конец этого хода зовёт человека сразу, с его ответом", async () => {
    const agy = HARNESS.Antigravity!;
    await fleet();
    await st!.open("site", agy.spec, PULT);
    await until(() => s().state === "idle", "сессия готова");
    await say(agy, "сколько дублей?");
    expect((await st!.request("message", { to: CS, text: "память изменилась" }, "@laptop")).ok).toBe(true);
    await agy.settle();
    expect(agy.inputs()).toHaveLength(1);
    st!.agy(CS).say("дублей семь");
    st!.agy(CS).end();
    await taken(agy, 2);
    expect(row().unread).toEqual(["~yuri@example.com"]);
    expect(st!.services.of("reach.send")).toMatchObject([{ text: "дублей семь" }]);
  });

  // чьё: дизайн «Непрерываемый флот» — подмена Host процесс не трогает
  it("9 · подмена Host посреди отдыха: ввод в тот же час; час прошёл, пока Host не было, — сразу", async () => {
    await going();
    await claude.answer("сделано");
    const at = row().rest!.until;
    await swap(10 * MIN);
    await quiet(claude, 44 * MIN);
    st!.clock.advance(at - now());
    await taken(claude, 2);
    await claude.answer("сделано");
    await swap(2 * HOUR);
    st!.clock.advance(0);
    await taken(claude, 3);
    expect(claude.inputs().filter((x) => x.includes("# Непрерывный режим"))).toHaveLength(1);
  });

  it("11 · ход кончился ошибкой — отдых всё равно стоит; «продолжай» раньше часа — ход, и прежний будильник молчит", async () => {
    await going();
    const n = ends();
    st!.proc(CS).play("tool", (m) => m.type === "result", { subtype: "error_during_execution", is_error: true, result: "лимит", user_message_uuids: st!.proc(CS).inputs.map((i) => i.uuid) });
    st!.proc(CS).play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await over(n);
    expect(st!.talk().at(-1)).toMatchObject({ kind: "end", stop: "error" });
    expect(row().rest!.until).toBe(now() + REST_MS);
    st!.clock.advance(30 * MIN);
    s().input("Продолжай", { uuid: "nudge", from: "@laptop", words: "Продолжай" });
    await taken(claude, 2);
    await claude.answer("иду");
    await quiet(claude, 30 * MIN);
  });

  // чьё: замечание проверяющего к договору — с отметкой «с человеком» такая ошибка уже была (тикет w501)
  it("14 · копия режима не наследует: ни срока, ни отдыха, ни сводки; убрали сессию — сводка ушла с диска", async () => {
    await going();
    const sheet = join(st!.home, "persist", `${s().rec.serial}.md`);
    writeFileSync(sheet, "сводка");
    await claude.answer("сделано");
    const r = await st!.request("session.open", { to: "@laptop", spec: {}, source: { session: CS } }, PULT);
    const copy = st!.kernel.sessions.get((r.result as { callsign: string }).callsign)!;
    expect(copy.rec.spec.persist).toBeUndefined();
    expect(copy.row()).not.toHaveProperty("rest");
    expect(await st!.request("session.sheet", { to: copy.callsign }, PULT)).toMatchObject({ ok: false, error: "not_persist" });
    await st!.request("session.update", { to: copy.callsign, patch: { persist: now() + HOUR } }, PULT);
    expect((await st!.request("session.sheet", { to: copy.callsign }, PULT)).result).toEqual({ text: "" });
    // режим сняли — написанное читается, пока сессию не убрали
    await st!.request("session.update", { to: CS, patch: { persist: null } }, PULT);
    expect((await st!.request("session.sheet", { to: CS }, PULT)).result).toEqual({ text: "сводка" });
    await st!.request("session.remove", { to: CS }, PULT);
    expect(existsSync(sheet)).toBe(false);
  });

  it("прошедший час срока — отказ; режим сняли — следующему ходу об этом сказано, будильника нет", async () => {
    await going();
    expect(await st!.request("session.update", { to: CS, patch: { persist: now() - 1 } }, PULT)).toMatchObject({ ok: false, error: "bad_spec" });
    await claude.answer("сделано");
    expect((await st!.request("session.update", { to: CS, patch: { persist: null } }, PULT)).ok).toBe(true);
    await quiet(claude, 9 * HOUR);
    await say(claude, "спасибо");
    expect(claude.inputs().at(-1)).toContain("Непрерывный режим снят");
  });
});

// чьё: стык дизайнов, проход 2 — ход о сути отдыха не меняет; приёмка 22 дек. — прерванный снимал его, и сессия стояла до срока режима
describe("смена харнеса у отдыхающей сессии", () => {
  it.each(["дописан", "прерван"])("ход о сути %s: час пробуждения прежний, новая модель получает текст режима и в этот час просыпается", async (how) => {
    await going();
    await claude.answer("раз");
    await say(claude, "ещё");
    await claude.answer("два");
    const was = row().rest, proc = st!.proc(CS);
    expect(was).toEqual({ until: now() + REST_MS });
    const asked = st!.request("session.update", { to: CS, patch: { key: "gemini", model: NEON } }, PULT);
    await until(() => String(proc.inputs.at(-1)?.message.content).startsWith('<fleet kind="gist">'), "просьба о сути");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await asked;
    if (how === "прерван") {
      st!.clock.advance(120_000);
      await until(() => st!.sdk.last(CS)!.calls.some((c) => c.name === "interrupt"), "прерывание");
      proc.play("interrupt", (m) => m.type === "result");
      proc.play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    } else {
      proc.send({ type: "assistant", uuid: "g1", message: { id: "mg1", role: "assistant", content: [{ type: "text", text: "СУТЬ" }] } });
      proc.send({ type: "result", subtype: "success", result: "СУТЬ", session_id: "s" });
      proc.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    }
    await until(() => !!st!.agy(CS) && s().state === "idle", "смена");
    expect(st!.talk().findLast((r) => r.kind === "end")).toMatchObject({ stop: how === "прерван" ? "interrupted" : "done" });
    expect(row().rest).toEqual(was);
    st!.clock.advance(was!.until - st!.clock.now());
    await until(() => st!.agy(CS).prompts.length === 1, "пробуждение новой модели");
    const got = JSON.stringify(st!.agy(CS).prompts[0]!.prompt);
    expect([got.includes("минут с конца хода"), got.includes('kind=\\"persist\\"')]).toEqual([true, true]);
  });
});

// чьё: договор «Поручение», эталон 17 (22 дек.): в непрерывном режиме сначала решение о поручении, потом отдых
it("поручение в руках: ход возвращён со словами о нём, отдыха ещё нет; решила — отдых встаёт", async () => {
  await fleet({ modules: [chat(), model(), work(), persist()] });
  let words: string | undefined = "Поручение site-w7 без решения.";
  st!.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
  st!.services.handlers["work.dictionary"] = () => ({ kinds: [], places: [], tags: [], asks: [] });
  st!.services.handlers["board.turn"] = () => (words ? { words } : {});
  await st!.open("site", { ...claude.spec, project: "site", persist: now() + 8 * HOUR }, PULT);
  await until(() => s().state === "idle", "сессия готова");
  await say(claude, "удаляй дубликаты");
  const proc = st!.proc(CS);
  proc.send({ type: "assistant", uuid: "t0", message: { id: "mt0", role: "assistant", content: [{ type: "text", text: "беру" }] }, user_message_uuids: proc.inputs.map((i) => i.uuid) });
  await proc.settle();
  const end = async () => (await st!.proc(CS).point("Stop", { stop_hook_active: false })).back;
  expect(await end()).toBe(words);
  expect([s().state, row().rest, journal("rest")]).toEqual(["busy", undefined, []]);
  words = undefined;
  expect(await end()).toBeUndefined();
  await claude.answer("вернула поручение");
  expect(row().rest).toEqual({ until: now() + REST_MS });
});
