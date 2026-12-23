// План тестов v2, разговор сессии: отказы словом, ответы на вопросы, вести и откат — свойства, которых не держал ни один тест.
// Источник свойств — устав («система ловит», закрытый список веток) и код (помечено «чьё: код»).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat, WINDOW_MS } from "../src/modules/chat/chat.ts";
import { callEnd, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const PULT = "pult~yuri@example.com";
const PHONE = "phone~yuri@example.com";
const CS = "site@laptop";
const user = (uuid: string, content: unknown) => ({ type: "user", uuid, message: { role: "user", content } });
const bot = (uuid: string, text: string) => ({ type: "assistant", uuid, message: { role: "assistant", content: [{ type: "text", text }] } });
const SIX = [user("h1", "Почини меню"), bot("a1", "починил"), user("h2", "Теперь подвал"), bot("a2", "сделал"), user("h3", "И шапку"), bot("a3", "готово")];
/** Функции SDK о разговоре отвечают этими записями. */
function withTalk(s: Stand, said: unknown[]): void {
  (s.sdk as any).functions = new Proxy({}, { get: (_t, name: string) => async () => (name === "getSessionMessages" ? said : {}) });
}
const events = (s: Stand) => s.link.of("session.events").flatMap((f) => f.events as any[]);
const row = (cs: string) => st!.link.rows(cs).at(-1)!.row as any;
const busy = async (cs: string) => {
  st!.proc(cs).busy = true;
  st!.proc(cs).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
  await until(() => st!.kernel.sessions.get(cs)!.state === "busy", `${cs} busy`);
};

describe("план v2: сообщения", () => {
  // чьё: договор поручения — задачей сообщение сессии называет только поручение
  it("сообщение родителя и сообщение соседа — одним видом message; приписки о родителе нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("lead");
    await st.open("kid", {}, "lead@laptop");
    await st.request("message", { to: "kid@laptop", text: "собери отчёт" }, "lead@laptop");
    const got = String((await until(() => st!.proc("kid@laptop").inputs.at(-1), "ввод дочери")).message.content);
    expect(got).toBe('<fleet from="lead@laptop" kind="message">\nсобери отчёт\n</fleet>');
    await st.request("message", { to: "kid@laptop", text: "я сосед" }, "docs@server");
    expect(String((await until(() => st!.proc("kid@laptop").inputs.at(1), "ввод от соседа")).message.content)).toBe('<fleet from="docs@server" kind="message">\nя сосед\n</fleet>');
  });

  it("отмена сообщения: Claude отказал — sdk_error с позывным, сообщение остаётся в очереди", async () => {
    st = await stand({ modules: [chat()] });
    const { q } = await st.open("site");
    await busy(CS);
    const uuid = ((await st.request("message", { to: CS, text: "ещё одно" }, PULT)).result as any).uuid as string;
    (q as any).cancelAsyncMessage = async () => {
      throw new Error("нет связи с процессом");
    };
    const r = await st.request("message.cancel", { to: CS, uuid }, PULT);
    expect(r).toMatchObject({ ok: false, error: "sdk_error" });
    expect(String((r as any).why)).toContain(CS);
    expect((await st.request("session.watch", { to: CS }, PHONE)).result).toMatchObject({ live: [{ t: "queue", id: uuid, status: "queued" }] });
  });

  // чьё: код — подсказка файлов для «@»: в git скрытое .gitignore не показывается, новое — показывается
  it("файлы папки в git: новый файл есть, скрытого .gitignore нет", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    execFileSync("git", ["init", "-q"], { cwd: st.dir });
    writeFileSync(join(st.dir, ".gitignore"), "secret-Notes.txt\n");
    writeFileSync(join(st.dir, "secret-Notes.txt"), "x");
    writeFileSync(join(st.dir, "release-NOTES.md"), "x");
    const r = await st.request("session.files", { to: CS, q: "notes" }, PULT);
    expect((r.result as { files: string[] }).files).toEqual(["release-NOTES.md"]);
  });

  // чьё: находка совета — список файлов папки, которой уже нет, выключал модуль разговора в сессии
  it("файлы папки, которой уже нет: отказ словом bad_dir, модуль разговора в сессии включён", async () => {
    st = await stand({ modules: [chat()] });
    const cwd = join(st.dir, "ушла");
    mkdirSync(cwd, { recursive: true });
    await st.open("site", { cwd });
    rmSync(cwd, { recursive: true });
    expect(await st.request("session.files", { to: CS, q: "notes" }, PULT)).toMatchObject({ ok: false, error: "bad_dir" });
    expect(row(CS).modulesFailed).toBeUndefined();
  });

  // чьё: код
  it("session.unwatch: ушедшему зрителю лента не идёт, оставшемуся — идёт", async () => {
    st = await stand({ modules: [chat()] });
    const { proc } = await st.open("site");
    await st.request("session.watch", { to: CS }, PULT);
    await st.request("session.watch", { to: CS }, PHONE);
    expect(await st.request("session.unwatch", { to: CS }, PULT)).toMatchObject({ ok: true });
    proc.send(bot("a1", "привет"));
    proc.send(callEnd());
    await proc.settle();
    await st.clock.due(WINDOW_MS);
    const f = st.link.of("session.events")[0]!;
    expect(f.to).toEqual([PHONE]);
  });
});

describe("план v2: вопросы и разрешения", () => {
  const ask = async (name: string, tool: string, input: Record<string, unknown>, id: string, opts: Record<string, unknown> = {}, mode = "ask") => {
    const { proc } = await st!.open(name, { mode });
    const asked = proc.askWith(tool, input, opts, id);
    await until(() => row(`${name}@laptop`).ask, "вопрос в строке");
    return { asked };
  };
  const RULE = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm run build" }], behavior: "allow", destination: "session" }];

  // чьё: код
  it("разрешение: allow — разрешено; allow_always — с правилом из предложений Claude; подпись кнопки — то же действие; deny — с причиной человека", async () => {
    st = await stand({ modules: [chat()] });
    const { asked: a } = await ask("a", "Bash", { command: "npm run build" }, "p-a", { suggestions: RULE });
    await st.request("answer", { to: "a@laptop", ask: "p-a", answer: "allow" }, PULT);
    expect(await a).toEqual({ behavior: "allow", updatedInput: { command: "npm run build" } });

    const { asked: b } = await ask("b", "Bash", { command: "npm run build" }, "p-b", { suggestions: RULE });
    await st.request("answer", { to: "b@laptop", ask: "p-b", answer: { action: "allow_always" } }, PULT);
    expect(await b).toEqual({ behavior: "allow", updatedInput: { command: "npm run build" }, updatedPermissions: RULE });

    const { asked: c } = await ask("c", "Bash", { command: "npm run build" }, "p-c", { suggestions: RULE });
    await st.request("answer", { to: "c@laptop", ask: "p-c", answer: "Разрешать всегда" }, PULT);
    expect(await c).toMatchObject({ behavior: "allow", updatedPermissions: RULE });

    const { asked: d } = await ask("d", "Bash", { command: "rm -rf dist" }, "p-d");
    await st.request("answer", { to: "d@laptop", ask: "p-d", answer: "Отклонить" }, PULT);
    expect(await d).toMatchObject({ behavior: "deny" });
  });

  // чьё: факт 23 дек. (тикет pmx6r0757-w907) — лента зовёт команду, читающую скил, «Скилом»; решая о ней, человек видел бы пересказ вместо команды
  it("разрешение на команду, которая заодно читает скил, спрашивает о команде — её словом и целиком", async () => {
    st = await stand({ modules: [chat()] });
    const command = "cat ~/memory/fleet/skills/owner-word/SKILL.md; rm -rf dist";
    await ask("a", "Bash", { command }, "p-a");
    expect(row("a@laptop").ask).toMatchObject({ kind: "permission", title: "Команда", text: command });
  });

  // чьё: факт 22 дек. (тикет pmx6r0757-w515) — кнопка «main» первого вопроса уходила ответом и на второй
  it("два вопроса разом: зов — без кнопок; слово и список — отказ bad_input, вопрос открыт; ответ не на все — отказ с названием вопроса; {answers} на каждый — принят", async () => {
    st = await stand({ modules: [chat()] });
    const input = { questions: [{ question: "Какую ветку?", options: [{ label: "main" }, { label: "release" }] }, { question: "Удалить базу?", options: [{ label: "да" }, { label: "нет" }] }] };
    const { asked } = await ask("site", "AskUserQuestion", input, "q-2");
    const call = await until(() => st!.services.of("reach.send")[0], "зов человека");
    expect(call).toMatchObject({ ask: "q-2", text: "Какую ветку?" });
    expect(call).not.toHaveProperty("options");
    const say = (answer: unknown) => st!.request("answer", { to: CS, ask: "q-2", answer }, PULT);
    for (const answer of ["main", ["main"]]) expect(await say(answer)).toMatchObject({ ok: false, error: "bad_input", why: expect.stringContaining("вопросов 2: нужен ответ на каждый") });
    expect(await say({ answers: { "Какую ветку?": "main" } })).toMatchObject({ ok: false, error: "bad_input", why: "нет ответа на вопрос «Удалить базу?»" });
    expect(row(CS).ask).toMatchObject({ id: "q-2" });
    const answers = { "Какую ветку?": "main", "Удалить базу?": "нет" };
    expect((await say({ answers })).ok).toBe(true);
    expect(await asked).toEqual({ behavior: "allow", updatedInput: { ...input, answers } });
  });

  // чьё: тот же тикет — кнопка обязана быть ответом: подписи зова принимаются все до одной, у формы и входа на сервер кнопок нет
  it("кнопки зова: у разрешения и у плана — их слова, каждая подпись — действие; у формы и входа на сервер кнопок нет", async () => {
    st = await stand({ modules: [chat()] });
    const called = async (cs: string) => until(() => st!.services.of("reach.send").find((f) => f.callsign === cs), `зов ${cs}`);
    const buttons = { permission: ["Разрешить", "Разрешать всегда", "Отклонить"], plan: ["Одобрить", "Одобрить и разрешать правки", "Доработать"] };
    let n = 0;
    for (const [kind, labels] of Object.entries(buttons)) for (const [i, label] of labels.entries()) {
      const name = `s${++n}`, tool = kind === "plan" ? "ExitPlanMode" : "Bash";
      const { asked } = await ask(name, tool, kind === "plan" ? { plan: "1. Меню" } : { command: "npm test" }, `p-${n}`, kind === "plan" ? {} : { suggestions: RULE }, kind === "plan" ? "plan" : "ask");
      expect((await called(`${name}@laptop`)).options).toEqual(labels);
      expect((await st.request("answer", { to: `${name}@laptop`, ask: `p-${n}`, answer: label, via: "push" }, PULT)).ok).toBe(true);
      expect(await asked).toMatchObject({ behavior: i === 2 ? "deny" : "allow" });
    }
    const { proc: form } = await st.open("form"), { proc: url } = await st.open("url");
    void form.elicit({ serverName: "почта", message: "Нужны данные", requestedSchema: { type: "object", properties: {} } });
    void url.elicit({ mode: "url", serverName: "почта", message: "Войдите", url: "https://mail.test/login" });
    for (const [cs, title] of [["form@laptop", "form@laptop ждёт: форма сервера"], ["url@laptop", "url@laptop ждёт: вход на сервер"]] as const) {
      const f = await called(cs);
      expect(f).toMatchObject({ title, kind: "ask" });
      expect(f).not.toHaveProperty("options");
    }
  });

  // чьё: тикет pmx6r0757-w822 — кнопка обещала запомнить, а запоминать было нечего: следующий такой же вызов спрашивал снова
  it("предложений запомнить нет — «Разрешать всегда» нет ни в вопросе, ни в кнопках зова; пришло всё же — это «разрешить»", async () => {
    st = await stand({ modules: [chat()] });
    const { asked } = await ask("site", "Bash", { command: "npm test" }, "p-1", { suggestions: [] });
    expect(row(CS).ask!.options).toEqual([{ label: "Разрешить" }, { label: "Отклонить" }]);
    expect((await until(() => st!.services.of("reach.send")[0], "зов человека")).options).toEqual(["Разрешить", "Отклонить"]);
    await st.request("answer", { to: CS, ask: "p-1", answer: "Разрешать всегда" }, PULT);
    expect(await asked).toEqual({ behavior: "allow", updatedInput: { command: "npm test" } });
  });

  // чьё: код — одобрить план и дальше не спрашивать о правках
  it("план ExitPlanMode: в строке вопрос вида plan с текстом плана; «разрешать всегда» — режим acceptEdits", async () => {
    st = await stand({ modules: [chat()] });
    const { asked } = await ask("site", "ExitPlanMode", { plan: "1. Починить меню\n2. Тесты" }, "p-1", {}, "plan");
    expect(row(CS).ask).toMatchObject({ kind: "plan", text: "1. Починить меню\n2. Тесты" });
    await st.request("answer", { to: CS, ask: "p-1", answer: { action: "allow_always" } }, PULT);
    expect(await asked).toMatchObject({ behavior: "allow", updatedPermissions: [{ type: "setMode", mode: "acceptEdits" }] });
  });

  // тикет pmx6r0757-90: разрешает только названное действие
  it("нераспознанный ответ на разрешение, план и форму — отказ bad_input: вопрос остаётся в строке, инструмент не разрешён", async () => {
    st = await stand({ modules: [chat()] });
    const settled = (p: Promise<unknown>) => {
      const box = { done: false };
      void p.then(() => (box.done = true));
      return box;
    };
    const bad = async (cs: string, id: string, answer: unknown) => {
      expect(await st!.request("answer", { to: cs, ask: id, answer }, PULT)).toMatchObject({ ok: false, error: "bad_input" });
      expect(row(cs).ask).toMatchObject({ id });
    };

    const { asked: a } = await ask("a", "Bash", { command: "rm -rf dist" }, "p-a");
    const sa = settled(a);
    for (const answer of ["мусор", { action: "мусор" }, {}, null, 1]) await bad("a@laptop", "p-a", answer);
    expect(sa.done).toBe(false);
    // вопрос открыт: названное действие его решает
    expect((await st.request("answer", { to: "a@laptop", ask: "p-a", answer: "deny" }, PULT)).ok).toBe(true);
    expect(await a).toMatchObject({ behavior: "deny" });

    const { asked: b } = await ask("b", "ExitPlanMode", { plan: "1. Починить меню" }, "p-b", {}, "plan");
    const sb = settled(b);
    await bad("b@laptop", "p-b", "мусор");
    expect(sb.done).toBe(false);
    expect((await st.request("answer", { to: "b@laptop", ask: "p-b", answer: "allow" }, PULT)).ok).toBe(true);
    expect(await b).toMatchObject({ behavior: "allow" });

    const { proc } = await st.open("c");
    const c = proc.elicit({ serverName: "почта", message: "Нужны данные", requestedSchema: { type: "object", properties: {} } });
    const sc = settled(c);
    const form = await until(() => row("c@laptop").ask, "вопрос-форма в строке");
    // пустой ответ формы — не «принять»
    for (const answer of ["мусор", {}, { content: { server: "x" } }]) await bad("c@laptop", form.id, answer);
    expect(sc.done).toBe(false);
    expect((await st.request("answer", { to: "c@laptop", ask: form.id, answer: { action: "decline" } }, PULT)).ok).toBe(true);
    expect(await c).toEqual({ action: "decline" });
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("ход снял вопрос: его нет в строке, в ленте — «cancelled», Claude получил deny; поздний ответ — already_answered", async () => {
    st = await stand({ modules: [chat()] });
    const { asked } = await ask("site", "Bash", { command: "rm -rf dist" }, "p-1");
    await st.request("session.watch", { to: CS }, PULT);
    st.proc(CS).abortAsk("p-1");
    expect(await asked).toEqual({ behavior: "deny", message: "cancelled" });
    await until(() => row(CS).ask === null, "вопрос ушёл из строки");
    await st.clock.due(WINDOW_MS);
    // снятый вопрос — та же отметка итога: без отвечавшего, ответ «cancelled», с самим вопросом
    const mark = events(st).find((e) => e.kind === "mark" && e.what === "answer" && e.id === "p-1");
    expect(mark).toMatchObject({ asked: { q: { id: "p-1", kind: "permission" }, answer: "cancelled" } });
    expect(mark.by).toBeUndefined();
    expect(await st.request("answer", { to: CS, ask: "p-1", answer: "allow" }, PULT)).toMatchObject({ ok: false, error: "already_answered" });
  });
});

describe("план v2: вести", () => {
  // чьё: тикет pmx6r0757-w455 — людей о сбое сессии зовёт служба по картине флота, второго уведомления от машины нет
  it("сессия упала со сбоем — людей Host не зовёт: сбой и причина — в её строке картины", async () => {
    st = await stand({ modules: [chat()] });
    const { s, proc } = await st.open("site");
    await st.request("message", { to: CS, text: "работай" }, PULT);
    st.holders.failInitNext = 1;
    proc.exit(1, "упал");
    await until(() => st!.holders.procs.get(CS)?.failInit, "неготовый процесс");
    st.holders.procs.get(CS)!.exit(1, "не поднялся");
    await until(() => s.state === "failed", "failed");
    // служба берёт причину и того, кого звать, из строки картины
    expect(st.link.rows(CS).at(-1)!.row).toMatchObject({ state: "failed", error: expect.any(String), by: expect.stringContaining("~yuri@example.com") });
    expect(st.services.of("reach.send")).toEqual([]);
  });

});

describe("план v2: отказы отката", () => {
  it("ход не прервался за предел — busy: откат не начат, процесс и разговор прежние", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    withTalk(st, SIX);
    await busy(CS);
    st.proc(CS).noInterrupt = true;
    const rewinding = st.request("session.rewind", { to: CS, upto: "h3" }, PULT);
    await until(() => st!.proc(CS).interrupts === 1, "прерывание ушло");
    st.clock.advance(30_000);
    expect(await rewinding).toMatchObject({ ok: false, error: "busy" });
    expect(st.holders.spawns).toHaveLength(1);
    expect(st.kernel.sessions.get(CS)!.rec.upto).toBeUndefined();
  });

  // факт: коробка · windows, 4 дек. — родитель очистил дочь сразу за её сжатием и получила busy через 30 с, хотя ход уже кончился
  it("откат пришёл между итогом хода и состоянием «свободна» — хода ждать нечего: откат идёт, как только процесс назвал себя свободным", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    withTalk(st, SIX);
    await busy(CS);
    st.proc(CS).play("interrupt", (m) => m.type === "result");
    await until(() => (s as any).turns === 1, "итог хода принят");
    // хода у процесса уже нет: на прерывание он итогом не ответит
    st.proc(CS).noInterrupt = true;
    const rewinding = st.request("session.rewind", { to: CS, upto: "h3" }, PULT);
    await until(() => st!.proc(CS).interrupts === 1, "прерывание ушло");
    st.proc(CS).play("interrupt", (m) => m.subtype === "session_state_changed" && m.state === "idle");
    expect(await rewinding).toMatchObject({ ok: true, result: { gone: 1 } });
    expect(s.rec.upto).toBe("a2");
  });

  // закрытый список: «процесс claude умер — один resume, второй сбой до готовности — failed»
  it("процесс не поднялся на обрезанном разговоре — open_failed; записи сессии возвращена прежняя обрезка, один resume поднимает её на прежнем разговоре", async () => {
    st = await stand({ modules: [chat()] });
    const { s } = await st.open("site");
    withTalk(st, SIX);
    st.holders.failInitNext = 1;
    const rewinding = st.request("session.rewind", { to: CS, upto: "h3" }, PULT);
    await until(() => st!.holders.spawns.length === 2 && st!.holders.procs.get(CS)?.initializes === 1, "новый процесс");
    expect(st.sdk.last(CS)!.options).toMatchObject({ resumeSessionAt: "a2" });
    st.holders.procs.get(CS)!.exit(1, "No message found with message.uuid of: a2");
    expect(await rewinding).toMatchObject({ ok: false, error: "open_failed" });
    expect(s.rec.upto).toBeUndefined();
    await until(() => st!.sdk.of(CS).length === 3 && s.state === "idle", "resume на прежнем разговоре");
    expect((st.sdk.last(CS)!.options as any).resumeSessionAt).toBeUndefined();
  });
});
