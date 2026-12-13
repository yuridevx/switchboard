// Эталоны «дать работу»: служба «Фабрика» отдаёт сессии тикет; ход, кончившийся без вердикта, пока тикет в работе у сессии, возвращается
// один раз, кончился снова — тикету «стоп»; на границе тикетов разговор очищается или сжимается.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { fail, ok, Refusal } from "@sb/protocol";
import { make as model } from "../src/modules/model/model.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as work } from "../src/modules/work/work.ts";
import { crashed, FakeHolders, stand, until, type FakeProc, type PointAnswer, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
/** Host до подмены: стенд, который сменил другой, тоже останавливается */
let before: Stand | undefined;
afterEach(async () => {
  await before?.stop();
  await st?.stop();
  st = before = undefined;
});

const FACTORY = ".factory";
const PULT = "pult~yuri@example.com";
const give = (s: Stand, name: string, ticket: string, extra: Record<string, unknown> = {}) => s.request("work.give", { to: "@laptop", name, ticket, text: `Тикет ${ticket}: шапка сайта`, ...extra }, FACTORY);
/** Текст последнего ввода процесса. */
const lastInput = (p: FakeProc) => String(p.inputs.at(-1)!.message.content);
/** Ход взял ввод: процесс называет номера взятых сообщений на ответе модели; метка процесса пришла — ядро прочло событие раньше хука. */
const take = async (p: FakeProc) => {
  p.send({ type: "assistant", uuid: "a" + p.inputs.length, message: { role: "assistant", content: [{ type: "text", text: "беру" }] }, user_message_uuids: [p.inputs.at(-1)!.uuid] });
  await p.settle();
};
/** Возвраты хода: слова, с которыми точка «конец хода» вернула ход. */
const reminded = (a: PointAnswer) => (a.back === undefined ? [] : [{ reason: a.back }]);
const lines = (s: Stand) => s.journal().filter((l) => l.msg === "work");
/** Тикеты проекта site у служб: ticket.list отвечает, как настоящие службы, — по номеру либо по проекту, сессии и состоянию;
 *  ticket.set принимает вердикт. */
const ticketsAre = (s: Stand, ...ts: Array<{ id: string; state: string; session?: string }>) => {
  s.services.handlers["ticket.list"] = (f) => ({
    tickets: ts
      .filter((t) => (f.ticket === undefined || t.id === f.ticket) && (f.project === undefined || f.project === "site") && (f.session === undefined || t.session === f.session) && (f.state === undefined || t.state === f.state))
      .map((t) => ({ project: "site", title: "Шапка", text: "", by: "~yuri@example.com", returns: 0, since: 1, moved: 1, ...t })),
  });
  s.services.handlers["ticket.set"] = (f) => ({ id: f.ticket, state: f.verdict === "stop" ? "stop" : "work" });
};
/** Сессия поста — в проекте site: тикеты в работе у неё службы называют по проекту. */
const post = (s: Stand, name: string) => {
  s.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "factory" }] });
  // проект ведёт фабрика: мастерская о нём отвечает отказом, как настоящая
  s.services.handlers["panel.get"] = () => {
    throw new Refusal("factory", "проект site — фабрика: мастерская его не ведёт");
  };
  return s.open(name, { project: "site" });
};

const FABLE = "claude-fable-5-2";
/** Ответ модели в основном разговоре: размер разговора — как его называет Claude (так же в эталонах кэша). */
const answer = (size: number) => ({
  type: "assistant", uuid: `a-${size}-${Math.random()}`, parent_tool_use_id: null,
  message: { model: FABLE, content: [{ type: "text", text: "готово" }], usage: { input_tokens: 2, cache_read_input_tokens: size - 6402, cache_creation_input_tokens: 6400, cache_creation: { ephemeral_1h_input_tokens: 6400, ephemeral_5m_input_tokens: 0 } } },
});
/** Стенд с хозяином пары: размер разговора сессии знает модуль «модель сессии». */
async function paired(): Promise<Stand> {
  const s = await stand({ modules: [chat(), model(), work()], start: false });
  s.services.handlers["keys.list"] = () => ({ keys: [] });
  s.services.handlers["keys.models"] = () => ({ models: [{ id: FABLE, window: 1_000_000, protocol: "claude" }] });
  await s.kernel.start();
  return s;
}
/** Тексты ввода процесса с n-го. */
const inputsFrom = (p: FakeProc, n: number) => p.inputs.slice(n).map((i) => ({ text: String(i.message.content), priority: i.priority }));

describe("дать работу сессии", () => {
  // эталон 5 — чьё: факт (у Феникса письма остановленным сессиям терялись, 6 за день 16 ноября: отказ stopped никого не будит)
  it("5 · остановленную — поднять: тикет остановленной сессии запускает её и встаёт ей во ввод тегом вида ticket", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { s } = await st.open("ops");
    expect((await st.request("session.stop", { to: "ops@laptop" })).ok).toBe(true);
    expect(s.state).toBe("stopped");
    // письмо остановленной — отказ; тикет — поднимает
    expect(await st.request("message", { to: "ops@laptop", text: "проверь ферму" }, PULT)).toMatchObject({ ok: false, error: "stopped" });
    expect(await give(st, "ops", "site-1")).toMatchObject({ ok: true, result: { callsign: "ops@laptop" } });
    await until(() => s.state === "idle" || s.state === "busy", "сессия поднята");
    const p = st.proc("ops@laptop");
    await until(() => p.inputs.length > 0, "ввод у процесса");
    expect(lastInput(p)).toBe('<fleet from=".factory" kind="ticket" ticket="site-1">\nТикет site-1: шапка сайта\n</fleet>');
    // шаг — новым ходом: ввод ждёт конца идущего хода
    expect(p.inputs.at(-1)!.priority).toBe("later");
    expect(lines(st)).toMatchObject([{ callsign: "ops@laptop", kind: "given" }]);
  });

  // эталон 3 — чьё: факт (опыт на Haiku, выборка 1: без возврата шаг сдан 0 из 1, с ним — 1 из 1) и слово пользователя (пост говорит с человеком и берёт тикеты)
  it("3 · ход, взявший шаг, без вердикта возвращён один раз; ход с человеком не возвращается; сданный шаг напоминания не получает", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "cto");
    // шаг у сессии, пока тикет в работе у неё — так говорят службы
    ticketsAre(st, { id: "site-7", state: "work", session: "cto@laptop" });
    await give(st, "cto", "site-7");
    await until(() => proc.inputs.length === 1, "шаг во вводе");
    // пока ход шаг не взял, напоминать не о чем
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    await take(proc);
    const blocks = reminded(await proc.point("Stop", { stop_hook_active: false, background_tasks: [] }));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.reason).toContain("site-7");
    expect(blocks[0]!.reason).toContain("ticket_set");
    // что возврат уже был, говорит сама точка: второго нет (тикету — «стоп», это эталон 21)
    expect(reminded(await proc.point("Stop", { stop_hook_active: true }))).toHaveLength(0);
    await st.turn("cto@laptop");
    // следом посту пишет человек: его ход кончается без напоминания, хотя тикет ещё в работе
    await st.request("message", { to: "cto@laptop", text: "какой прогресс?" }, PULT);
    await until(() => proc.inputs.length === 2, "сообщение человека");
    await take(proc);
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    await st.turn("cto@laptop");
    expect(lines(st).map((l) => l.kind)).toEqual(["given", "reminded", "stopped"]);

    // второй шаг: идёт фоновая работа — ход ещё вернётся сам; вердикт ушёл (тикет закрыт) — напоминать не о чем
    ticketsAre(st, { id: "site-7", state: "work", session: "cto@laptop" }, { id: "site-8", state: "work", session: "cto@laptop" });
    await give(st, "cto", "site-8");
    await until(() => proc.inputs.length === 3, "второй шаг");
    await take(proc);
    expect(reminded(await proc.point("Stop", { stop_hook_active: false, background_tasks: [{ id: "b1" }] }))).toHaveLength(0);
    ticketsAre(st, { id: "site-7", state: "stop", session: "cto@laptop" }, { id: "site-8", state: "done", session: "cto@laptop" });
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
  });

  // эталон 16 — чьё: код (процесс сессии переживает подмену службы машины, ввод у него на руках; что тикет в работе, знают службы)
  it("16 · машина перезапущена посреди шага: шаги у сессий те же, о шагах новый Host на старте не шлёт службам ни одного запроса; ход без вердикта возвращается так же", async () => {
    const holders = new FakeHolders();
    const first = await stand({ holders, modules: [chat(), work()] });
    const a = await post(first, "dev-a");
    const b = await post(first, "dev-b");
    await give(first, "dev-a", "site-1");
    await give(first, "dev-b", "site-2");
    await until(() => a.proc.inputs.length === 1 && b.proc.inputs.length === 1, "шаги во вводе");
    await first.kernel.shutdown("подмена");
    st = await stand({ holders, home: first.home, modules: [chat(), work()] });
    await until(() => st!.kernel.sessions.get("dev-a@laptop")!.state === "idle" && st!.kernel.sessions.get("dev-b@laptop")!.state === "idle", "attach");
    // процессы те же, ввод у них на руках: второй раз шаг не даётся
    expect(st.proc("dev-a@laptop")).toBe(a.proc);
    expect(a.proc.inputs).toHaveLength(1);
    expect(b.proc.inputs).toHaveLength(1);
    expect(st.services.calls.filter((f) => f.type.startsWith("ticket.") || f.type.startsWith("factory."))).toEqual([]);
    // правило конца хода у нового Host то же: тикет в работе у сессии — по ответу служб — ход без вердикта возвращается
    ticketsAre(st, { id: "site-1", state: "work", session: "dev-a@laptop" }, { id: "site-2", state: "work", session: "dev-b@laptop" });
    await take(a.proc);
    const blocks = reminded(await a.proc.point("Stop", { stop_hook_active: false }));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.reason).toMatch(/^Тикет не сдан: site-1\./);
  });

  // чьё: факт — таблица выданного жила в памяти модуля: после подмены Host конец прежнего хода ставил «стоп» тикету, которого ход не брал
  it("тикет выдан и не взят, Host подменён: прежний ход кончился дважды — напоминания и «стопа» этому тикету нет; взят — правило прежнее", async () => {
    const holders = new FakeHolders();
    const first = await stand({ holders, modules: [chat(), work()] });
    const a = await post(first, "dev-a");
    await give(first, "dev-a", "site-1");
    await until(() => a.proc.inputs.length === 1, "тикет во вводе");
    await first.kernel.shutdown("подмена");
    st = await stand({ holders, home: first.home, modules: [chat(), work()] });
    await until(() => st!.kernel.sessions.get("dev-a@laptop")!.state === "idle", "attach");
    ticketsAre(st, { id: "site-1", state: "work", session: "dev-a@laptop" });
    // ход, шедший до подмены, тикета не брал: он ждёт в очереди ввода ядра
    expect(reminded(await a.proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    expect(reminded(await a.proc.point("Stop", { stop_hook_active: true }))).toHaveLength(0);
    expect(st.services.of("ticket.set")).toEqual([]);
    // ход взял тикет — он в работе: конец хода без вердикта возвращается
    await take(a.proc);
    expect(reminded(await a.proc.point("Stop", { stop_hook_active: false }))).toHaveLength(1);
  });

  it("работу даёт только служба «Фабрика»; сессии нет — отказ; сбой сессии с шагом на руках — тикету «стоп» с причиной", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await post(st, "coder");
    expect(await st.request("work.give", { to: "@laptop", name: "coder", ticket: "site-1", text: "чужой" }, PULT)).toMatchObject({ ok: false, error: "forbidden" });
    expect(await give(st, "ghost", "site-1")).toMatchObject({ ok: false, error: "no_session" });
    // шаг всё ещё у этой сессии — так говорят службы
    ticketsAre(st, { id: "site-3", state: "work", session: "coder@laptop" });
    await give(st, "coder", "site-3");
    await until(() => proc.inputs.length === 1, "шаг во вводе");
    await take(proc);
    // процесс умер, второй не поднялся: сессия failed — машина говорит службе, что шаг встал
    proc.exit(1, "упал");
    await until(() => st!.holders.procs.get("coder@laptop") !== proc && st!.holders.procs.get("coder@laptop")?.failInit !== undefined, "resume");
    const second = st.holders.procs.get("coder@laptop")!;
    second.failInit = true;
    second.exit(1, "не поднялся");
    await until(() => s.state === "failed", "failed");
    const told = await until(() => st!.services.of("ticket.set")[0], "вердикт машины");
    expect(told).toMatchObject({ ticket: "site-3", verdict: "stop" });
    expect(String(told.note)).toContain("сбоем");
    // сессии failed работу не дают
    expect(await give(st, "coder", "site-4")).toMatchObject({ ok: false, error: "failed" });
  });

  // эталон 19 — чьё: факт — 121 из 218 заметок к тикету в работе не дошли до сессии (история флота 20–21 нояб.): отказ «сдал» с заметками не должен оставить ход без напоминания
  it("19 · отказ «сдал» шаг не снимает: тикет всё ещё в работе у сессии — напоминание с отсрочкой; отложен, передан, закрыт — нет; службы молчат — нет и строка held", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "dev");
    await give(st, "dev", "site-5");
    await until(() => proc.inputs.length === 1, "шаг во вводе");
    await take(proc);
    // «сдал» получил отказ — тикет по-прежнему в работе у этой сессии: ход возвращается, ему названа отсрочка
    ticketsAre(st, { id: "site-5", state: "work", session: "dev@laptop" });
    const blocks = reminded(await proc.point("Stop", { stop_hook_active: false }));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.reason).toContain("site-5");
    expect(blocks[0]!.reason).toContain("усыпи свой: after");
    // шаг отложен, передан другой сессии или закрыт — он уже не у этой сессии
    ticketsAre(st, { id: "site-5", state: "wait", session: "dev@laptop" });
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    ticketsAre(st, { id: "site-5", state: "work", session: "dev-2@laptop" });
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    ticketsAre(st, { id: "site-5", state: "done", session: "dev@laptop" });
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    // службы не ответили — напоминания нет, причина в журнале
    st.services.handlers["ticket.list"] = () => {
      throw new Error("службы недоступны");
    };
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    expect(lines(st).filter((l) => l.kind === "held")).toMatchObject([{ callsign: "dev@laptop" }]);
    expect(lines(st).filter((l) => l.kind === "reminded")).toHaveLength(1);
  });

  // эталон 20 — чьё: код — вердикт шагу даёт та, кто его ведёт
  it("20 · шаг уже не её — «стоп» не уходит: сессия с шагом упала, а тикет в работе у другой сессии", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await post(st, "coder");
    ticketsAre(st, { id: "site-3", state: "work", session: "coder-2@laptop" });
    await give(st, "coder", "site-3");
    await until(() => proc.inputs.length === 1, "шаг во вводе");
    await take(proc);
    proc.exit(1, "упал");
    await until(() => st!.holders.procs.get("coder@laptop") !== proc && st!.holders.procs.get("coder@laptop")?.failInit !== undefined, "resume");
    const second = st.holders.procs.get("coder@laptop")!;
    second.failInit = true;
    second.exit(1, "не поднялся");
    await until(() => s.state === "failed", "failed");
    // машина спросила тикет, чей шаг
    await until(() => st!.services.of("ticket.list").length > 0, "вопрос тикету");
    // ещё один запрос туда и обратно — ответ тикета разобран
    expect(await give(st, "coder", "site-4")).toMatchObject({ ok: false, error: "failed" });
    expect(st.services.of("ticket.set")).toEqual([]);
  });

  it("сессии шага ещё нет — машина открывает её по документу из определения: папка создаётся, открыла служба «Фабрика», родителя нет", async () => {
    st = await stand({ modules: [chat(), work()] });
    const cwd = join(st.dir, "line", "site-9");
    expect(existsSync(cwd)).toBe(false);
    const r = await give(st, "site-9-s1", "site-9", { spec: { name: "site-9-s1", cwd, title: "Шапка · сделать" } });
    expect(r).toMatchObject({ ok: true, result: { callsign: "site-9-s1@laptop" } });
    const s = st.kernel.sessions.get("site-9-s1@laptop")!;
    expect(existsSync(cwd)).toBe(true);
    expect(s.rec.by).toBe(".factory");
    expect(s.rec.spec.parent).toBeUndefined();
    const p = st.proc("site-9-s1@laptop");
    await until(() => p.inputs.length === 1, "шаг во вводе");
    expect(lastInput(p)).toContain('kind="ticket" ticket="site-9"');
    // второй шаг той же сессии: она уже есть — документ не нужен, ввод встаёт в тот же разговор
    await give(st, "site-9-s1", "site-9");
    await until(() => p.inputs.length === 2, "второй шаг во вводе");
    expect(st.kernel.sessions.size).toBe(1);
  });

  // чьё: дизайн «Фабрика», принят словом пользователя 19 нояб. («делай»): вопрос сессии шага идёт создателю тикета — как вопрос дочери идёт родителю
  it("вопрос сессии по шагу идёт тому, кто дал задачу тикетом: сессии-создателю — во ввод видом question, человеку — зовом", async () => {
    st = await stand({ modules: [chat(), work()] });
    await st.open("boss");
    const { proc } = await st.open("dev");
    const boss = st.proc("boss@laptop");
    const question = { questions: [{ question: "Какую ветку брать?", options: [{ label: "main" }, { label: "release" }] }] };
    // тикет создала сессия boss: вопрос исполнителя приходит ей, она отвечает инструментом answer
    await give(st, "dev", "site-3", { asker: "boss@laptop" });
    const asked = proc.ask("AskUserQuestion", question, "q-1");
    await until(() => boss.inputs.some((m) => String(m.message.content).startsWith('<fleet from="dev@laptop" kind="question" ask="q-1">')), "вопрос у создателя тикета");
    expect((await st.request("answer", { to: "dev@laptop", ask: "q-1", answer: "main" }, "boss@laptop")).ok).toBe(true);
    await asked;
    // тикет создал человек: вопрос уходит ему зовом
    await give(st, "dev", "site-4", { asker: PULT });
    void proc.ask("AskUserQuestion", question, "q-2");
    expect(await until(() => st!.services.of("reach.send").find((f) => f.ask === "q-2"), "зов человека")).toMatchObject({ to: "~yuri@example.com", kind: "ask", callsign: "dev@laptop" });
  });

  // эталон 18 — чьё: слово пользователя («серия сессий с приёмкой»): «сдал» шагу с проверкой проходит через скрипт на машине сессии
  it("18 · проверка держит «сдал»: скрипт вернул 1 — вердикт не ушёл, тикету возврат с выводом; вернул 0 — вердикт принят", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await st.open("dev");
    // скрипт исполняет Keeper машины: запрос идёт ему через флот; двойник отвечает кодом и выводом из текста скрипта
    st.link.answers["shell.run"] = (f) => {
      const script = String(f.script), code = Number(/exit (\d+)/.exec(script)?.[1] ?? 0), out = /echo ([^;]+);/.exec(script)?.[1];
      return ok(f.id!, { run: "x1", state: code ? "failed" : "done", code, ...(out ? { out: out + "\n" } : {}), started: 1, ended: 2, ms: 1 });
    };
    let run = "echo test-7-red; exit 1";
    st.services.handlers["ticket.list"] = (f) => ({ tickets: [{ id: f.ticket, project: "site", title: "Срезы", text: "", state: "work", session: "dev@laptop", by: "~yuri@example.com", returns: 0, since: 1, moved: 1, check: { run, for: "30s" } }] });
    st.services.handlers["ticket.set"] = (f) => ({ id: f.ticket, state: "work" });
    const denied = (a: PointAnswer) => (a.deny === undefined ? [] : [{ permissionDecisionReason: a.deny }]);
    const done = () => proc.point("PreToolUse", { tool_name: "mcp__fleet__ticket_set", tool_input: { ticket: "site-5", verdict: "done", note: "готово" } });
    // первый «сдал»: скрипт вернул 1 — вердикт не ушёл, машина записала возврат с выводом скрипта
    const first = denied(await done());
    expect(first).toHaveLength(1);
    expect(first[0]!.permissionDecisionReason).toMatch(/^Тикет не принят: /);
    expect(first[0]!.permissionDecisionReason).toContain("test-7-red");
    expect(first[0]!.permissionDecisionReason).toContain("Исправь и сдай снова");
    const back = st.services.of("ticket.set");
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ ticket: "site-5", verdict: "back" });
    expect(String(back[0]!.note)).toContain("код 1");
    expect(String(back[0]!.note)).toContain("test-7-red");
    // второй «сдал»: скрипт вернул 0 — вердикт идёт службам как есть
    run = "exit 0";
    expect(denied(await done())).toHaveLength(0);
    expect(st.services.of("ticket.set")).toHaveLength(1);
    expect(lines(st).filter((l) => l.kind === "checked")).toHaveLength(2);
    expect(st.link.of("shell.run").map((f) => [f.to, f.from])).toEqual([["@laptop", "@laptop"], ["@laptop", "@laptop"]]);
    // вердикт не «сдал» и шаг без проверки скрипт не запускают
    await proc.point("PreToolUse", { tool_name: "mcp__fleet__ticket_set", tool_input: { ticket: "site-5", verdict: "stop", note: "вопрос" } });
    st.services.handlers["ticket.list"] = (f) => ({ tickets: [{ id: f.ticket, project: "site", title: "Ревью", text: "", state: "work", session: "dev@laptop", by: "~yuri@example.com", returns: 0, since: 1, moved: 1 }] });
    expect(denied(await done())).toHaveLength(0);
    expect(lines(st).filter((l) => l.kind === "checked")).toHaveLength(2);
    // вторая неудача подряд: службы ставят тикет в «стоп» — сессии сказано больше не сдавать
    st.services.handlers["ticket.list"] = (f) => ({ tickets: [{ id: f.ticket, project: "site", title: "Срезы", text: "", state: "work", session: "dev@laptop", by: "~yuri@example.com", returns: 1, since: 1, moved: 1, check: { run: "exit 3", for: "30s" } }] });
    st.services.handlers["ticket.set"] = (f) => ({ id: f.ticket, state: "stop" });
    const stopped = denied(await done())[0]!.permissionDecisionReason!;
    expect(stopped).toMatch(/^Тикет встал: /);
    expect(stopped).toContain("Это второй возврат — больше его не сдавай.");
  }, 60_000);

  // чьё: слово ведущей 9 дек. — гонка «сдал → выдан следующий → убрать себя»: 4 тикета поста встали «сессия остановлена» за ночь
  it("сессия с тикетом в работе себя не убирает: выданный за миг до вызова тикет держит её; тикетов нет или убирают другую — вызов идёт", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "dev");
    const remove = (to: string) => proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to, after_turn: true } });
    // прежний тикет сдан, следующий уже выдан службой и стоит во вводе: ход его ещё не взял
    ticketsAre(st, { id: "site-5", state: "done", session: "dev@laptop" }, { id: "site-6", state: "work", session: "dev@laptop" });
    const a = await remove("dev@laptop");
    expect(a.deny).toMatch(/^Сессия не убрана: у тебя в работе тикет site-6\./);
    expect(lines(st).filter((l) => l.kind === "kept")).toMatchObject([{ callsign: "dev@laptop", why: "тикет site-6" }]);
    // другую сессию убирать можно; свою — когда тикетов в работе нет
    expect((await remove("kid@laptop")).deny).toBeUndefined();
    ticketsAre(st, { id: "site-6", state: "done", session: "dev@laptop" });
    expect((await remove("dev@laptop")).deny).toBeUndefined();
  });

  // чьё: слово владельца 12 дек. («да делай и в прод», дизайн «сдача и закрытие сессии», секция «Сдача: за сессией не остаётся ничего») — эталоны 1 и 2
  it("эталоны 1 и 2 · сессия вне ролей мастерской с остатком себя не убирает: отказ называет дело, дочернюю сессию и сайт; сдала всё — вызов идёт; работника роли правило не касается", async () => {
    st = await stand({ modules: [chat(), work()] });
    ticketsAre(st);
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "workshop" }] });
    const { proc } = await st.open("design", { project: "site" });
    await st.open("probe", { project: "site", parent: "design@laptop" });
    const job = { id: "site-w7", board: "code", title: "Обзор: куски у кодеров", state: "taken", holder: "design@laptop", since: 1, moved: 1, waits: [] };
    let panel: unknown[] = [{ callsign: "design@laptop", state: "busy", tickets: [job] }], sites = [{ name: "design-page" }];
    st.services.handlers["panel.get"] = () => ({ project: "site", workers: panel });
    st.services.handlers["site.list"] = (f) => ({ sites: f.to === "design@laptop" ? sites : [] });
    const remove = () => proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to: "design@laptop", after_turn: true } });
    // эталон 1: держит дело — отказ называет его словами, сессия жива
    const a = await remove();
    expect(a.deny).toMatch(/^Сессия не убрана — за тобой: дело «Обзор: куски у кодеров» \(site-w7\) — отдай со строкой/);
    expect(a.deny).toContain("сессия probe@laptop — убери (session_remove) или отпусти");
    expect(a.deny).toContain("сайт design-page — переведи комментарии на роль проекта");
    expect(lines(st).filter((l) => l.kind === "owes")).toHaveLength(1);
    expect(st.kernel.sessions.has("design@laptop")).toBe(true);
    // эталон 2: дело отдано, дочерняя сессия убрана, комментарии переведены — вызов идёт
    [panel, sites] = [[], []];
    await st.request("session.remove", { to: "probe@laptop" });
    expect((await remove()).deny).toBeUndefined();
    // с сессией работает человек — отказ словом «с человеком», что бы за ней ни числилось; отметка снята — вызов идёт
    await st.request("session.update", { to: "design@laptop", patch: { human: "~yuri@example.com" } });
    expect((await remove()).deny).toMatch(/^Сессия не убрана: с тобой работает человек ~yuri@example\.com\./);
    await st.request("session.update", { to: "design@laptop", patch: { human: null } });
    expect((await remove()).deny).toBeUndefined();
    // работник роли с делом уходит по прежним правилам: его дела вернутся на доску сами
    panel = [{ role: "designer", callsign: "design@laptop", state: "busy", tickets: [job] }];
    expect((await remove()).deny).toBeUndefined();
    // служба сайтов не ответила — остаток не сверен: отказ словом, сессия жива
    panel = [];
    st.services.handlers["site.list"] = () => {
      throw new Refusal("offline", "службы не на связи");
    };
    expect((await remove()).deny).toMatch(/^Сессия не убрана: не удалось узнать, /);
  });

  // чьё: совет по выкладке прода 9 дек. — отказ служб в точке ядро пишет в журнал и пускает вызов: сессия ушла бы без сверки тикетов
  it("службы не назвали тикеты — сессия себя не убирает: отказ словом с причиной, сессия жива", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "dev");
    st.services.handlers["ticket.list"] = () => {
      throw new Refusal("offline", "службы не на связи");
    };
    const a = await proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to: "dev@laptop", after_turn: true } });
    expect(a.deny).toMatch(/^Сессия не убрана: не удалось узнать, есть ли у тебя тикеты в работе, — /);
    expect(lines(st).filter((l) => l.kind === "unsure")).toMatchObject([{ callsign: "dev@laptop" }]);
    expect(st.kernel.sessions.has("dev@laptop")).toBe(true);
  });

  // чьё: совет по выкладке прода 9 дек. — при «после хода» тикеты сверялись в момент вызова: выданный до конца хода вставал вместе с сессией
  it("убрать себя после хода: тикет выдан между вызовом и концом хода — отложенное удаление снято, ход возвращается с причиной, сессия жива", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await post(st, "dev");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    // в момент вызова тикетов нет: точка пускает, ядро откладывает удаление до конца хода
    ticketsAre(st);
    const input = { to: "dev@laptop", after_turn: true };
    expect((await proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: input })).deny).toBeUndefined();
    expect((await st.request("session.remove", input, "dev@laptop")).result).toEqual({ after_turn: true });
    // до конца хода служба выдала сессии тикет
    ticketsAre(st, { id: "site-6", state: "work", session: "dev@laptop" });
    const end = await proc.point("Stop", { stop_hook_active: false });
    // этого тикета сессия ещё не видела: текст не просит его сдать (чьё: совет 9 дек.)
    expect(end.back).toBe("Сессия не убрана: пока шёл ход, тебе выдан тикет site-6. Он придёт следующим вводом — сделай его и сдай.");
    proc.send({ type: "result", subtype: "success", result: "готово" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => s.state === "idle", "ход кончился");
    expect(st.kernel.sessions.has("dev@laptop")).toBe(true);
    expect(s.facade(st.kernel.mods[0]!).info.leaving).toBeUndefined();
  });

  // чьё: сверка проверяющей с продом 12 дек. — закреплённая секция «Сдача: за сессией не остаётся ничего»: в конце хода сверялись только тикеты
  it("убрать себя после хода: дочерняя сессия или человек появились между вызовом и концом хода — удаление снято, ход возвращается с остатком", async () => {
    st = await stand({ modules: [chat(), work()] });
    ticketsAre(st);
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "workshop" }] });
    st.services.handlers["panel.get"] = () => ({ project: "site", workers: [] });
    st.services.handlers["site.list"] = () => ({ sites: [] });
    const { proc, s } = await st.open("design", { project: "site" });
    const input = { to: "design@laptop", after_turn: true };
    const leave = async () => {
      expect((await proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: input })).deny).toBeUndefined();
      expect((await st!.request("session.remove", input, "design@laptop")).result).toEqual({ after_turn: true });
    };
    const leaving = () => s.facade(st!.kernel.mods[0]!).info.leaving;
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    await leave();
    // до конца хода у сессии появилась дочерняя
    await st.open("probe", { project: "site", parent: "design@laptop" });
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toBe("Сессия не убрана — за тобой: сессия probe@laptop — убери (session_remove) или отпусти жить без родителя (session_update, parent: null). Сдай названное и вызови session_remove ещё раз.");
    expect([leaving(), st.kernel.sessions.has("design@laptop")]).toEqual([undefined, true]);
    // дочерняя убрана, но до конца хода ей написал человек: отметка стоит — сама она не уходит
    await st.request("session.remove", { to: "probe@laptop" });
    await leave();
    await st.request("session.update", { to: "design@laptop", patch: { human: "~yuri@example.com" } });
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toMatch(/^Сессия не убрана: с тобой работает человек ~yuri@example\.com\./);
    expect([leaving(), st.kernel.sessions.has("design@laptop")]).toEqual([undefined, true]);
  });

  // чьё: совет по выкладке прода 9 дек. — stay() снимал любое «убрать после хода», и команду человека, пришедшую, пока точка ждала службы
  it("чужое «убрать после хода» переживает отказ сессии от своего: человек поставил удаление, пока конец хода сверял тикеты, — сессия убрана", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await post(st, "dev");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    ticketsAre(st);
    const input = { to: "dev@laptop", after_turn: true };
    expect((await st.request("session.remove", input, "dev@laptop")).result).toEqual({ after_turn: true });
    // конец хода сверяет тикеты; пока службы отвечают, человек ставит своё удаление после хода
    let asked!: () => void;
    const asking = new Promise<void>((r) => (asked = r));
    let answer!: () => void;
    const held = new Promise<void>((r) => (answer = r));
    st.services.handlers["ticket.list"] = async () => {
      asked();
      await held;
      return { tickets: [{ id: "site-6", project: "site", title: "Шапка", text: "", by: "~yuri@example.com", returns: 0, since: 1, moved: 1, state: "work", session: "dev@laptop" }] };
    };
    const end = proc.point("Stop", { stop_hook_active: false });
    await asking;
    expect((await st.request("session.remove", input, PULT)).result).toEqual({ after_turn: true });
    answer();
    // удаление теперь человека, и оно исполнится: точка не говорит «не убрана» (чьё: совет 9 дек.)
    expect((await end).back).toBeUndefined();
    expect(lines(st).filter((l) => l.kind === "kept")).toEqual([]);
    proc.send({ type: "result", subtype: "success", result: "готово" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => !st!.kernel.sessions.has("dev@laptop"), "сессию убрал человек");
  });

  // чьё: совет по выкладке прода 9 дек. — предел точки держит харнес: при молчащих службах точка должна ответить раньше него
  it("службы молчат на конце хода: точка отвечает раньше своего предела — уходящей сессии отказ, два тикета получают «стоп» одним шагом", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await post(st, "dev");
    const silent = new Promise<never>(() => {});
    // уходящая сессия: службы не назвали тикеты за шаг — удаление снято, отказ словом
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    ticketsAre(st);
    expect((await st.request("session.remove", { to: "dev@laptop", after_turn: true }, "dev@laptop")).result).toEqual({ after_turn: true });
    st.services.handlers["ticket.list"] = () => silent;
    const t0 = st.clock.now();
    const asked = st.services.of("ticket.list").length;
    const leaving = proc.point("Stop", { stop_hook_active: false });
    await until(() => st!.services.of("ticket.list").length > asked, "вопрос службам ушёл");
    st.clock.advance(25_000);
    expect((await leaving).back).toMatch(/^Сессия не убрана: не удалось узнать, есть ли у тебя тикеты в работе, — /);
    expect(s.rec.after).toBeUndefined();
    expect(st.clock.now() - t0).toBeLessThan(30_000);
    // обычный конец хода, второй подряд, два тикета, на «стоп» службы молчат: срок шагов общий — точка отвечает раньше своего предела
    ticketsAre(st, { id: "site-5", state: "work", session: "dev@laptop" }, { id: "site-6", state: "work", session: "dev@laptop" });
    st.services.handlers["ticket.set"] = () => silent;
    const t1 = st.clock.now();
    const again = proc.point("Stop", { stop_hook_active: true });
    await until(() => st!.services.of("ticket.set").length === 2, "«стоп» обоим тикетам ушёл разом");
    st.clock.advance(25_000);
    expect((await again).back).toBeUndefined();
    // предел точки, который держит харнес, — 30 с
    expect(st.clock.now() - t1).toBeLessThan(30_000);
    // подтверждения нет ни у одного: строки «стоп записан» нет
    expect(lines(st).filter((l) => l.kind === "stop_unsure" && l.word === "no_answer")).toHaveLength(2);
    expect(lines(st).filter((l) => l.kind === "stopped")).toEqual([]);
  });

  // чьё: совет по выкладке прода 10 дек. — шаг к службам 10 с при пределе точки 30 с: ответ дольше 10 с оставлял ход без напоминания и «стоп»
  it("службы отвечают медленно, но в пределах точки: напоминание есть; «стоп» — исход по каждому тикету: записан, отказ, нет подтверждения", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "dev");
    const all = [{ id: "site-5", state: "work", session: "dev@laptop" }, { id: "site-6", state: "work", session: "dev@laptop" }, { id: "site-7", state: "work", session: "dev@laptop" }, { id: "site-8", state: "work", session: "dev@laptop" }, { id: "site-9", state: "work", session: "dev@laptop" }];
    ticketsAre(st, ...all);
    const fast = st.services.handlers["ticket.list"]!;
    // службы называют тикеты через 12 с: дольше прежнего шага, в пределах точки
    let answer!: () => void;
    const slow = () => {
      const asked = st!.services.of("ticket.list").length;
      st!.services.handlers["ticket.list"] = (f) => new Promise((res) => (answer = () => res(fast(f))));
      return asked;
    };
    let asked = slow();
    const t0 = st.clock.now();
    const first = proc.point("Stop", { stop_hook_active: false });
    await until(() => st!.services.of("ticket.list").length > asked, "вопрос службам ушёл");
    st.clock.advance(12_000);
    answer();
    expect((await first).back).toMatch(/^Тикет не сдан: site-5, site-6, site-7, site-8, site-9\./);
    expect(st.clock.now() - t0).toBeLessThan(30_000);
    // тот же ход кончился снова, вопрос опять 12 с: «стоп» site-5 записан, site-6 службы отказали, по site-7 молчат до срока точки,
    // по site-8 связь оборвалась после отправки — запрос мог дойти: это тоже «нет подтверждения», а не отказ (совет 10 дек., сборка 90)
    st.services.handlers["ticket.set"] = (f) => {
      if (f.ticket === "site-6") throw new Refusal("bad_state", "тикет уже не в работе");
      if (f.ticket === "site-8") throw new Refusal("offline", "fetch failed");
      return f.ticket === "site-5" ? { id: f.ticket, state: "stop" } : new Promise<never>(() => {});
    };
    // по site-9 вызов кончился ошибкой без слова отказа — ошибкой кода до провода: это не молчание служб, а «стоп не записан» с её текстом
    const wire = st.services.call;
    st.services.call = (f) => (f.type === "ticket.set" && f.ticket === "site-9" ? Promise.reject(new TypeError("x is not a function")) : wire(f));
    asked = slow();
    const t1 = st.clock.now();
    const second = proc.point("Stop", { stop_hook_active: true });
    await until(() => st!.services.of("ticket.list").length > asked, "вопрос службам ушёл");
    st.clock.advance(12_000);
    answer();
    await until(() => st!.services.of("ticket.set").length === 4, "«стоп» четырём тикетам ушёл по проводу");
    st.clock.advance(13_000);
    expect((await second).back).toBeUndefined();
    expect(st.clock.now() - t1).toBeLessThan(30_000);
    expect(lines(st).filter((l) => l.kind === "held")).toEqual([]);
    const stopped = lines(st).filter((l) => l.kind === "stopped");
    expect(stopped).toHaveLength(1);
    expect(stopped[0]!.why).toMatch(/^site-5: ход кончился без вердикта/);
    expect(lines(st).filter((l) => l.kind === "stop_refused")).toMatchObject([
      { word: "bad_state", why: expect.stringContaining("site-6") },
      { word: "module_failed", why: "тикет site-9: «стоп» не записан — x is not a function" },
    ]);
    expect(lines(st).filter((l) => l.kind === "stop_unsure")).toHaveLength(2);
    expect(lines(st).filter((l) => l.kind === "stop_unsure")).toEqual(expect.arrayContaining([
      expect.objectContaining({ word: "no_answer", why: expect.stringContaining("тикет site-7: нет подтверждения записи «стоп»") }),
      expect.objectContaining({ word: "offline", why: expect.stringContaining("тикет site-8: нет подтверждения записи «стоп»") }),
    ]));
  });

  // чьё: совет по выкладке прода 9 дек. — выдача тикета не снимала отложенное самоудаление: тикет после ответа точки конца хода вставал с сессией
  it("тикет выдан после ответа точки конца хода — отложенное самоудаление снято: ход кончился, сессия жива, тикет во вводе", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc, s } = await post(st, "dev");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    ticketsAre(st);
    expect((await st.request("session.remove", { to: "dev@laptop", after_turn: true }, "dev@laptop")).result).toEqual({ after_turn: true });
    // конец хода: тикетов нет — точка пускает
    expect((await proc.point("Stop", { stop_hook_active: false })).back).toBeUndefined();
    expect((await give(st, "dev", "site-6")).ok).toBe(true);
    expect(lines(st).filter((l) => l.kind === "kept")).toMatchObject([{ callsign: "dev@laptop", why: "тикет site-6 выдан — удаление после хода снято" }]);
    proc.send({ type: "result", subtype: "success", result: "готово" });
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => s.state === "idle", "ход кончился");
    expect(s.rec.after).toBeUndefined();
    expect(st.kernel.sessions.has("dev@laptop")).toBe(true);
  });

  // чьё: совет по выкладке прода 9 дек. — после подмены Host сохранённое самоудаление срабатывало у свободной сессии без сверки тикетов
  it("самоудаление после хода и подмена Host: тикет выдан до подмены — новый Host застал сессию свободной и не убрал её", async () => {
    const first = (before = await stand({ modules: [chat(), work()] }));
    const { proc, s } = await post(first, "dev");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход");
    ticketsAre(first);
    expect((await first.request("session.remove", { to: "dev@laptop", after_turn: true }, "dev@laptop")).result).toEqual({ after_turn: true });
    expect((await give(first, "dev", "site-6")).ok).toBe(true);
    await until(() => !s.rec.after, "удаление снято");
    // ход кончился, пока Host не было: точку конца хода никто не спросил
    st = await crashed(first, { modules: [chat(), work()] });
    await until(() => st!.kernel.sessions.get("dev@laptop")?.state === "busy", "подключение застало ход");
    st.proc("dev@laptop").play("tool", (m) => m.type === "result");
    st.proc("dev@laptop").play("tool", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    await until(() => st!.kernel.sessions.get("dev@laptop")?.state === "idle", "ход кончился у нового Host");
    expect(proc.alive).toBe(true);
  });

  // чьё: совет по выкладке прода 9 дек. — текст отказа называл пост и сессии не поста с тикетом на позывной
  it("сессия не поста с тикетом на позывной: отказ называет причину — тикет в работе, а не пост", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "dev");
    ticketsAre(st, { id: "site-9", state: "work", session: "dev@laptop" });
    const a = await proc.point("PreToolUse", { tool_name: "mcp__fleet__session_remove", tool_input: { to: "dev@laptop" } });
    expect(a.deny).toContain("Сессия с тикетом в работе себя не убирает");
    expect(a.deny).not.toMatch(/пост/);
  });

  // чьё: факт — исключение точки ядро пишет в журнал и пускает действие: «сдал» уходил без проверки
  it("проверка не запустилась — «сдал» не ушёл: сессии названа причина, возврата тикету нет", async () => {
    // Keeper машины не на связи: запуск скрипта отвечает отказом
    st = await stand({ modules: [chat(), work()] });
    st.link.answers["shell.run"] = (f) => fail(f.id!, "offline", "Keeper машины laptop не на связи");
    const { proc } = await st.open("dev");
    st.services.handlers["ticket.list"] = (f) => ({ tickets: [{ id: f.ticket, project: "site", title: "Срезы", text: "", state: "work", session: "dev@laptop", by: "~yuri@example.com", returns: 0, since: 1, moved: 1, check: { run: "npm test", for: "30s" } }] });
    const a = await proc.point("PreToolUse", { tool_name: "mcp__fleet__ticket_set", tool_input: { ticket: "site-5", verdict: "done", note: "готово" } });
    expect(a.deny).toMatch(/^Тикет не принят: проверку поста «npm test» не удалось запустить — /);
    expect(st.services.of("ticket.set")).toEqual([]);
    expect(lines(st).filter((l) => l.kind === "checked")).toMatchObject([{ level: "warn", callsign: "dev@laptop" }]);
  });

  // эталон 21 — чьё: слово пользователя 27 нояб. — «фабрика не форсит ответа по тикету, когда воркер останавливается»
  it("21 · второй ход без вердикта — «стоп»: напоминание, ход кончился снова — тикету «стоп» с последними словами сессии, блокировки нет", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "coder");
    ticketsAre(st, { id: "site-7", state: "work", session: "coder@laptop" });
    await give(st, "coder", "site-7");
    await until(() => proc.inputs.length === 1, "тикет во вводе");
    await take(proc);
    expect(reminded(await proc.point("Stop", { stop_hook_active: false, last_assistant_message: "смотрю срезы" }))).toHaveLength(1);
    expect(st.services.of("ticket.set")).toEqual([]);
    // тот же ход кончился снова: о возврате говорит сама точка
    expect(reminded(await proc.point("Stop", { stop_hook_active: true, last_assistant_message: "жду срез 9" }))).toHaveLength(0);
    const set = st.services.of("ticket.set");
    expect(set).toHaveLength(1);
    expect(set[0]).toMatchObject({ ticket: "site-7", verdict: "stop" });
    expect(String(set[0]!.note)).toContain("ход кончился без вердикта: жду срез 9");
    expect(lines(st).filter((l) => l.kind === "stopped")).toMatchObject([{ callsign: "coder@laptop" }]);
  });

  // эталон 22 — чьё: факт — 27 нояб. тикет кодера простоял 5,1 ч после хода с отчётом без вердикта
  it("22 · ход после фоновой задачи или побудки проверяется: тот ход — ничего, следующий без вердикта (тикет он не брал) — напоминание", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "coder");
    ticketsAre(st, { id: "site-7", state: "work", session: "coder@laptop" });
    await give(st, "coder", "site-7");
    await until(() => proc.inputs.length === 1, "тикет во вводе");
    await take(proc);
    // фон жив — ход вернётся сам
    expect(reminded(await proc.point("Stop", { stop_hook_active: false, background_tasks: [{ id: "b1" }] }))).toHaveLength(0);
    await st.turn("coder@laptop");
    // следующий ход — по итогу фона; ввод тикета взят раньше
    expect(reminded(await proc.point("Stop", { stop_hook_active: false, background_tasks: [] }))).toHaveLength(1);
    await st.turn("coder@laptop");
    // то же с побудкой
    expect(reminded(await proc.point("Stop", { stop_hook_active: false, session_crons: [{ id: "c1" }] }))).toHaveLength(0);
    await st.turn("coder@laptop");
    expect(reminded(await proc.point("Stop", { stop_hook_active: false, session_crons: [] }))).toHaveLength(1);
    expect(lines(st).filter((l) => l.kind === "reminded")).toHaveLength(2);
  });

  // эталон 23 — чьё: слово пользователя — пост говорит с человеком и берёт тикеты (действующий эталон)
  it("23 · ход с человеком не трогаем: тикет в работе, ход взял сообщение человека — напоминания нет; человек сказал «дальше сама», отметка снята — напоминание", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "cto");
    ticketsAre(st, { id: "site-7", state: "work", session: "cto@laptop" }, { id: "site-8", state: "work", session: "cto@laptop" });
    await give(st, "cto", "site-7");
    await until(() => proc.inputs.length === 1, "тикет во вводе");
    await take(proc);
    await st.turn("cto@laptop");
    await st.request("message", { to: "cto@laptop", text: "что с шапкой?" }, PULT);
    await until(() => proc.inputs.length === 2, "сообщение человека");
    await take(proc);
    await until(() => !!st!.kernel.sessions.get("cto@laptop")!.rec.spec.human, "отметка «с человеком» стоит");
    expect(reminded(await proc.point("Stop", { stop_hook_active: false }))).toHaveLength(0);
    await st.turn("cto@laptop");
    // сессия сняла отметку по слову человека: следующий ход — рабочий
    expect(await st.request("session.update", { to: "cto@laptop", patch: { human: null } }, "cto@laptop")).toMatchObject({ ok: true });
    await give(st, "cto", "site-8");
    await until(() => proc.inputs.length === 3, "второй тикет");
    await take(proc);
    const blocks = reminded(await proc.point("Stop", { stop_hook_active: false }));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.reason).toContain("site-7");
  });

  // эталон 24 — чьё: код — тикет встаёт во ввод за идущим ходом
  it("24 · выдан, но не взят — не в счёт: в работе у сессии 12 и 13, ввод 13 ход не взял — напоминание называет только 12", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "coder");
    ticketsAre(st, { id: "site-12", state: "work", session: "coder@laptop" }, { id: "site-13", state: "work", session: "coder@laptop" });
    await give(st, "coder", "site-12");
    await until(() => proc.inputs.length === 1, "тикет 12 во вводе");
    await take(proc);
    await give(st, "coder", "site-13");
    await until(() => proc.inputs.length === 2, "тикет 13 во вводе");
    const blocks = reminded(await proc.point("Stop", { stop_hook_active: false }));
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.reason).toMatch(/^Тикет не сдан: site-12\./);
  });

  // эталон 25 — чьё: код — фон и повтор и раньше отсеивались до вопроса тикету
  it("25 · своё — без вопроса службам: при фоне, при побудке и у сессии с человеком запроса ticket.list нет; на обычном ходе — есть", async () => {
    st = await stand({ modules: [chat(), work()] });
    const { proc } = await post(st, "cto");
    ticketsAre(st, { id: "site-7", state: "work", session: "cto@laptop" });
    await give(st, "cto", "site-7");
    await until(() => proc.inputs.length === 1, "тикет во вводе");
    await take(proc);
    const asked = () => st!.services.of("ticket.list").length;
    await proc.point("Stop", { stop_hook_active: false, background_tasks: [{ id: "b1" }] });
    await proc.point("Stop", { stop_hook_active: false, session_crons: [{ id: "c1" }] });
    expect(asked()).toBe(0);
    await st.turn("cto@laptop");
    await st.request("message", { to: "cto@laptop", text: "что с шапкой?" }, PULT);
    await until(() => proc.inputs.length === 2, "сообщение человека");
    await take(proc);
    await until(() => !!st!.kernel.sessions.get("cto@laptop")!.rec.spec.human, "отметка «с человеком» стоит");
    await proc.point("Stop", { stop_hook_active: false });
    expect(asked()).toBe(0);
    await st.turn("cto@laptop");
    expect(await st.request("session.update", { to: "cto@laptop", patch: { human: null } }, "cto@laptop")).toMatchObject({ ok: true });
    // отметка снята, фона и побудки нет — вопрос службам
    await give(st, "cto", "site-8");
    await until(() => proc.inputs.length === 3, "второй тикет");
    await take(proc);
    await proc.point("Stop", { stop_hook_active: false });
    expect(asked()).toBe(1);
  });

  // эталон 26 — чьё: факт — 78 % расхода токенов за неделю — чтение истории; разговоры постов доходят до предела окна
  it("26 · большой разговор сжимается на границе: больше порога — «/compact», потом тикет; меньше — только тикет; с clear — «/clear» и тикет", async () => {
    st = await paired();
    const big = await st.open("site", { key: "claude", model: FABLE });
    const lite = await st.open("lite", { key: "claude", model: FABLE });
    await st.turn("site@laptop", [answer(212_000)]);
    await st.turn("lite@laptop", [answer(120_000)]);
    await give(st, "site", "site-1");
    await until(() => big.proc.inputs.length === 2, "сжатие и тикет");
    expect(inputsFrom(big.proc, 0)).toMatchObject([{ text: "/compact", priority: "later" }, { text: expect.stringContaining('ticket="site-1"'), priority: "later" }]);
    expect(st.journal().filter((l) => l.msg === "edge_compact")).toMatchObject([{ callsign: "site@laptop", size: 212_000 }]);
    await give(st, "lite", "site-2");
    await until(() => lite.proc.inputs.length === 1, "тикет");
    expect(inputsFrom(lite.proc, 0)).toMatchObject([{ text: expect.stringContaining('ticket="site-2"'), priority: "later" }]);
    // «заново»: очистка вместо сжатия
    await give(st, "site", "site-3", { clear: true });
    await until(() => big.proc.inputs.length === 4, "очистка и тикет");
    expect(inputsFrom(big.proc, 2)).toMatchObject([{ text: "/clear", priority: "later" }, { text: expect.stringContaining('ticket="site-3"'), priority: "later" }]);
    expect(big.proc.inputs.filter((i) => i.message.content === "/compact")).toHaveLength(1);
  });

  // чьё: замечание ведущей потока 5 к тикету «сжатие и очистка из модулей — действием движка»: команда харнесу процесса не требует
  it("процесса в этот миг нет (упал, новый ещё не запущен): тикет «заново» кладёт «/clear» во ввод перед собой — оба уходят новому процессу после запуска", async () => {
    st = await paired();
    const { proc } = await st.open("site", { key: "claude", model: FABLE });
    await st.turn("site@laptop", [answer(120_000)]);
    // запуск нового процесса ждёт ответа посредника на снимок сессий: пока тест его держит, процесса у сессии нет
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const snaps = () => st!.proxy.calls.filter((f) => f.type === "proxy.sessions").length;
    const before = snaps();
    st.proxy.handlers["proxy.sessions"] = (f) => held.then(() => ({ seats: (f as unknown as { sessions: Array<{ serial: string }> }).sessions.map((x) => ({ serial: x.serial })) }));
    const spawned = st.holders.spawns.length;
    proc.exit(1);
    await until(() => snaps() > before, "запуск ждёт посредника");
    expect((await give(st, "site", "site-1", { clear: true })).ok).toBe(true);
    expect(st.holders.spawns.length).toBe(spawned);
    release();
    const next = await until(() => (st!.proc("site@laptop") !== proc && st!.proc("site@laptop")?.inputs.length === 2 ? st!.proc("site@laptop") : undefined), "очистка и тикет у нового процесса");
    expect(inputsFrom(next, 0)).toMatchObject([{ text: "/clear" }, { text: expect.stringContaining('ticket="site-1"') }]);
    expect(lines(st).filter((l) => l.kind === "edge_skipped")).toEqual([]);
  });

  // эталон 27 — чьё: слово пользователя — пост говорит с человеком и берёт тикеты: ход с человеком не трогают
  it("27 · разговор с человеком граница не трогает: ни «/clear», ни «/compact»; отметка снята — «/clear»; только что открытой сессии «/clear» нет", async () => {
    st = await paired();
    const { proc } = await st.open("site", { key: "claude", model: FABLE });
    await st.request("message", { to: "site@laptop", text: "посмотри шапку" }, PULT);
    await until(() => proc.inputs.length === 1, "сообщение человека");
    await st.turn("site@laptop", [answer(212_000)]);
    await until(() => !!st!.kernel.sessions.get("site@laptop")!.rec.spec.human, "отметка «с человеком» стоит");
    await give(st, "site", "site-1", { clear: true });
    await until(() => proc.inputs.length === 2, "тикет");
    expect(inputsFrom(proc, 1)).toMatchObject([{ text: expect.stringContaining('ticket="site-1"') }]);
    // большой разговор без clear — тоже не сжимается
    await give(st, "site", "site-2");
    await until(() => proc.inputs.length === 3, "второй тикет");
    expect(inputsFrom(proc, 2)).toMatchObject([{ text: expect.stringContaining('ticket="site-2"') }]);
    // человек сказал «дальше сама», сессия сняла отметку: следующая граница — как обычно
    await st.turn("site@laptop");
    expect(await st.request("session.update", { to: "site@laptop", patch: { human: null } }, "site@laptop")).toMatchObject({ ok: true });
    await give(st, "site", "site-3", { clear: true });
    await until(() => proc.inputs.length === 5, "очистка и тикет");
    expect(inputsFrom(proc, 3)).toMatchObject([{ text: "/clear" }, { text: expect.stringContaining('ticket="site-3"') }]);
    // сессию открыла эта выдача: разговора ещё нет
    const r = await give(st, "fresh", "site-4", { clear: true, spec: { name: "fresh", cwd: join(st.dir, "fresh"), key: "claude", model: FABLE } });
    expect(r).toMatchObject({ ok: true, result: { callsign: "fresh@laptop" } });
    const fresh = st.proc("fresh@laptop");
    await until(() => fresh.inputs.length === 1, "тикет новой сессии");
    await st.settle("fresh@laptop");
    expect(inputsFrom(fresh, 0)).toMatchObject([{ text: expect.stringContaining('ticket="site-4"') }]);
    expect(fresh.inputs).toHaveLength(1);
  });

  // чьё: дизайн «Мастерская вместо фабрики», секция «Роль будят будильники и её условия» (слово владельца 10 дек.): побудка ход не рвёт,
  // десять срабатываний — одна побудка
  it("побудка роли: свободному — сразу новым ходом; занятому десять побудок — после хода одна сводка в десять строк; будит только «Мастерская»", async () => {
    st = await stand({ modules: [chat(), work()] });
    const WORKSHOP = ".workshop";
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "workshop" }] });
    const spec = { name: "coder", cwd: join(st.dir, "site"), project: "site" };
    const wake = (text: string, from = WORKSHOP) => st!.request("role.wake", { to: "@laptop", name: "coder", spec, text }, from);
    expect(await wake("— стук", PULT)).toMatchObject({ ok: false, error: "forbidden" });
    // работника ещё нет — машина открывает его по документу роли; свободному побудка идёт сразу
    expect(await wake("— стук от cto@laptop: посмотри site-w1")).toMatchObject({ ok: true, result: { callsign: "coder@laptop", queued: false } });
    const p = st.proc("coder@laptop");
    await until(() => p.inputs.length === 1, "побудка во вводе");
    expect(lastInput(p)).toBe('<fleet from=".workshop" kind="wake">\n— стук от cto@laptop: посмотри site-w1\n</fleet>');
    p.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => st!.kernel.sessions.get("coder@laptop")!.state === "busy", "ход идёт");
    await take(p);
    // ход идёт: десять событий ждут его конца в очереди ввода одной побудкой
    for (let n = 1; n <= 10; n++) expect(await wake(`— событие ${n}`)).toMatchObject({ ok: true, result: { queued: true } });
    expect(p.inputs).toHaveLength(1);
    await st.turn("coder@laptop");
    await until(() => p.inputs.length === 2, "сводка после хода");
    const body = lastInput(p).split("\n");
    expect(body.slice(1, -1)).toEqual(Array.from({ length: 10 }, (_, n) => `— событие ${n + 1}`));
    await st.turn("coder@laptop");
    expect(p.inputs).toHaveLength(2);
  });

  // чьё: находка совета о выкладке (тикет pmx6r0757-826): сессию вне ролей будят без документа — остановленную и убранную побудка не поднимает
  it("побудка без документа: живой сессии — ввод; остановленной — отказ stopped, она остаётся остановленной; сессии нет — отказ no_session, не открыта", async () => {
    st = await stand({ modules: [chat(), work()] });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "workshop" }] });
    const wake = (name: string, spec?: object) => st!.request("role.wake", { to: "@laptop", name, ...(spec ? { spec } : {}), text: "— запрос слит" }, ".workshop");
    expect(await wake("design", { name: "design", cwd: join(st.dir, "site"), project: "site" })).toMatchObject({ ok: true });
    const p = st.proc("design@laptop");
    await until(() => p.inputs.length === 1, "побудка во вводе");
    await st.turn("design@laptop");
    expect(await wake("design")).toMatchObject({ ok: true, result: { callsign: "design@laptop" } });
    await until(() => p.inputs.length === 2, "побудка без документа во вводе");
    await st.turn("design@laptop");
    expect((await st.request("session.stop", { to: "design@laptop" })).ok).toBe(true);
    expect(await wake("design")).toMatchObject({ ok: false, error: "stopped", why: "design@laptop остановлена: побудка её не поднимает" });
    expect(st.kernel.sessions.get("design@laptop")!.state).toBe("stopped");
    expect(await wake("ghost")).toMatchObject({ ok: false, error: "no_session" });
    expect(st.kernel.sessions.has("ghost@laptop")).toBe(false);
  });

  // чьё: слово владельца 13 дек. («Мастерская будит сессии — это баг») и секция «Новый процесс — по просьбе или после смерти»:
  // остановили проект — 8 работников из 56 подняли побудки ролей
  it("побудка с документом роли остановленному работнику: отказ stopped, он остаётся остановленным, процесса и ввода нет; запущенному по имени — ввод", async () => {
    st = await stand({ modules: [chat(), work()] });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "workshop" }] });
    const spec = { name: "coder", cwd: join(st.dir, "site"), project: "site" };
    const wake = () => st!.request("role.wake", { to: "@laptop", name: "coder", spec, text: "— новый на доске" }, ".workshop");
    expect(await wake()).toMatchObject({ ok: true });
    const p = st.proc("coder@laptop");
    await until(() => p.inputs.length === 1, "побудка во вводе");
    await st.turn("coder@laptop");
    expect((await st.request("session.stop", { to: "coder@laptop" })).ok).toBe(true);
    expect(await wake()).toMatchObject({ ok: false, error: "stopped", why: "coder@laptop остановлена: побудка её не поднимает" });
    expect(st.kernel.sessions.get("coder@laptop")!.state).toBe("stopped");
    expect((await st.request("session.start", { to: "coder@laptop" })).ok).toBe(true);
    await until(() => st!.kernel.sessions.get("coder@laptop")!.state === "idle", "работник запущен по имени");
    expect(await wake()).toMatchObject({ ok: true, result: { callsign: "coder@laptop" } });
  });
});
