// Разговор с сессией: чистая логика — свёртка ленты, свои сообщения и очередь ввода, места записей, вопросы, документ, новая сессия — и формы мока, равные формам Host.
import { CALL_REPLY, callSession, createApi, message, messageCancel, notice, SDK_METHODS, sessionCall, sessionHistory, sessionOpen, sessionStart, sessionStop, sessionUpdate, sessionWatch, type Ask, type Frame, type Live, type MachineRow, type SdkMethod, type SessionRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { exportMd, focused } from "../chat/focus.ts";
import { fold, isLocal, type Local, todoProgress } from "../chat/fold.ts";
import { agentSteps, editStat } from "../chat/tools.ts";
import { done, type Ev, got, MY_ADDR, peer, reply, researchTurn, say, seated, siteTurn, text, use } from "../mock/convo.ts";
import { createMock } from "../mock/fleet.ts";
import { freeName, nameOf, piecesFor, pushPlace, sortMachines, splitPath } from "../shell/NewSession.tsx";
import { actionAnswer, answeredAll, formAnswer, formFields, formReady, questionAnswer, questionSaid, questionsOf } from "../chat/answers.ts";
import { commandPicks, modelAsk, sideQuestion } from "./Composer.tsx";
import { arrange, offersOf, offerWord } from "../lib/ModelPicker.tsx";
import { showKind, textOf } from "./html.tsx";
import { append, bindLocal, draft } from "./talk.ts";

const T = 1_800_000_000_000;
const quiet = () => createMock({ now: () => T, live: false, latency: 0 });
/** Лента из записей и живых кусков: места записям ставятся по порядку, как у ядра Host. */
const feed = (...events: Ev[]) => fold(seated(events, "site@laptop"));
const delta = (part: "text" | "think", said: string, under?: string): Live => ({ t: "delta", part, text: said, ...(under ? { under } : {}) });
const waits = (id: string, status: "queued" | "cancelled", more: object = {}): Live => ({ t: "queue", id, status, ...more });

describe("лента: живой ответ", () => {
  it("печать: текст растёт с пометкой «идёт»; запись ответа встаёт на её место без пометки", () => {
    const live = feed(say("Привет", T), delta("think", "Думаю"), delta("text", "Пишу "), delta("text", "ответ"));
    const r = live.rows.at(-1)!;
    expect(r).toMatchObject({ k: "reply", parts: [{ k: "think", text: "Думаю", live: true }, { k: "text", text: "Пишу ответ", live: true }] });
    const done = feed(say("Привет", T), delta("text", "Пишу ответ"), reply([text("Пишу ответ целиком")], T));
    expect(done.rows).toHaveLength(2);
    expect(done.rows.at(-1)).toMatchObject({ k: "reply", key: "2:0", parts: [{ k: "text", text: "Пишу ответ целиком" }] });
    expect((done.rows.at(-1) as any).parts[0].live).toBeUndefined();
  });
  // чьё: код — один вызов модели харнес отдаёт несколькими записями: запись снимает только ту печать, которую несёт сама
  it("запись рассуждения не гасит текст, который ещё печатается; запись стоит раньше печати", () => {
    const v = feed(say("Привет", T), delta("think", "Думаю"), delta("text", "Пишу"), { kind: "out", harness: "claude", model: "claude-fable-5-2", parts: [{ t: "think", text: "Думаю целиком" }], at: T });
    expect(v.rows.slice(1)).toMatchObject([{ k: "reply", key: "2:0", parts: [{ k: "think", text: "Думаю целиком" }] }, { k: "reply", parts: [{ k: "text", text: "Пишу", live: true }] }]);
  });
  it("печать субагента идёт в карточку его вызова; конец хода гасит печать, текст остаётся", () => {
    const v = feed(say("Найди", T), reply([use("a1", "Task", "agent", { description: "поиск" })], T), delta("text", "Ищу", "a1"), delta("text", "Отвечу"), { kind: "end", stop: "interrupted", at: T });
    expect(v.tools.a1!.steps).toMatchObject([{ k: "reply", parts: [{ k: "text", text: "Ищу", live: false }] }]);
    expect(v.rows.map((r) => r.k)).toEqual(["me", "reply", "reply", "sys"]);
    expect(v.rows[2]).toMatchObject({ parts: [{ k: "text", text: "Отвечу", live: false }] });
  });
  it("«Размышляет…» и «Сжимаю контекст…» — состояние вида, не строки ленты", () => {
    const v = feed(say("Привет", T), { t: "status", thinking: 120 }, { t: "status", compacting: true });
    expect(v.thinking).toBe(120);
    expect(v.compacting).toBe(true);
    expect(v.rows.length).toBe(1);
    const ended = feed(say("Привет", T), { t: "status", thinking: 120 }, { t: "status", compacting: true }, done(T, 1000));
    expect([ended.compacting, ended.thinking]).toEqual([false, null]);
  });
});

describe("лента: свои сообщения и отправители", () => {
  it("очередь ввода: сообщение ждёт хода — помечено; снято — помечено; ход его взял — строка одна, на месте записи", () => {
    const base = [say("Начни", T), reply([text("Работаю")], T)];
    const queued = feed(...base, waits("m1", "queued", { from: MY_ADDR, text: "И подвал" }));
    expect(queued.rows.map((r) => r.k)).toEqual(["me", "reply", "me"]);
    expect(queued.rows[2]).toMatchObject({ uuid: "m1", text: "И подвал", state: "queued", from: MY_ADDR });
    expect(feed(...base, waits("m1", "queued", { from: MY_ADDR, text: "И подвал" }), waits("m1", "cancelled")).rows[2]).toMatchObject({ state: "cancelled", text: "И подвал" });
    // конец хода не переводит в «отправлено» то, о чём сказала машина
    expect(feed(...base, waits("m1", "queued", { from: MY_ADDR, text: "И подвал" }), done(T, 1000)).rows.find((r) => r.k === "me" && r.uuid === "m1")).toMatchObject({ state: "queued" });
    // ход взял сообщение: запись входящего с тем же номером — кусок очереди не рисуется
    const taken = feed(...base, waits("m1", "queued", { from: MY_ADDR, text: "И подвал" }), done(T, 1000), say("И подвал", T, { id: "m1" }));
    expect(taken.rows.map((r) => r.k)).toEqual(["me", "reply", "res", "me"]);
    expect(taken.rows[3]).toMatchObject({ key: "4:0", uuid: "m1", text: "И подвал" });
    expect((taken.rows[3] as { state?: string }).state).toBeUndefined();
  });
  it("в очереди сообщение сессии — входящим с отправителем и видом, человека с другого устройства — пузырём с подписью", () => {
    const v = feed(waits("m1", "queued", { from: "lead@laptop", text: "Найди вызовы", tag: { kind: "task" }, at: T }), waits("m2", "queued", { from: "phone~yuri@example.com", text: "И подвал" }));
    expect(v.rows[0]).toMatchObject({ k: "in", via: "session", from: "lead@laptop", kind: "task", text: "Найди вызовы", state: "queued" });
    expect(v.rows[1]).toMatchObject({ k: "me", from: "phone~yuri@example.com", state: "queued" });
  });
  it("сообщение службы — строка с отправителем; файлы сообщения человека — именем, хэшем и размером; сказанное голосом помечено", () => {
    const v = feed(
      peer(".workshop", "Диск /var занят на 91%", T),
      say("Смотри", T, { files: [{ name: "отчёт.pdf", hash: "ab".repeat(32), size: 2048 }], voice: { heard: "первая фраза" } }),
    );
    expect(v.rows[0]).toMatchObject({ k: "in", via: "service", from: ".workshop", text: "Диск /var занят на 91%" });
    expect(v.rows[1]).toMatchObject({ k: "me", text: "Смотри", files: [{ name: "отчёт.pdf", size: 2048 }], voice: { heard: "первая фраза" } });
  });
  it("своё сообщение получает номер сессии; событие машины с этим номером не даёт повтора", () => {
    const mine: Local = { local: "local-1", text: "И подвал", state: "sending" };
    const hello = say("Начни", T);
    const [first] = seated([hello], "site@laptop");
    const bound = bindLocal([first!, mine], "local-1", "m7", "queued");
    expect(bound[1]).toEqual({ local: "local-1", id: "m7", text: "И подвал", state: "queued" });
    // машина сказала о сообщении куском очереди — своя строка страницы ушла, строка одна
    const told = append(bound, [waits("m7", "queued", { from: MY_ADDR, text: "И подвал" })], 1);
    expect(told.list.filter(isLocal)).toEqual([]);
    expect(fold(told.list).rows.filter((r) => r.k === "me").map((r) => r.uuid)).toEqual([hello.id, "m7"]);
    // лента успела раньше ответа на запрос — показанное заранее убирается
    const early = append([first!, mine], [waits("m7", "queued", { from: MY_ADDR, text: "И подвал" })], 1).list;
    expect(bindLocal(early, "local-1", "m7", "queued").filter(isLocal)).toEqual([]);
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: место записи одно на флот, по нему лента не повторяется и видит дыру
  it("лента дописывается по местам: место, которое уже есть, не повторяется; место дальше следующего — дыра, с неё события не берутся", () => {
    const recs = seated([say("раз", T), reply([text("два")], T), done(T, 1000), say("три", T)], "site@laptop");
    const two = append([], recs.slice(0, 2), 0);
    expect([two.last, two.hole, two.list.length]).toEqual([2, false, 2]);
    // пачка с уже показанной записью и новой: берётся только новая
    const three = append(two.list, [recs[1]!, recs[2]!, { t: "hint", text: "дальше" }], two.last);
    expect([three.last, three.hole, three.list.length]).toEqual([3, false, 4]);
    // запись 4 пришла раньше записи 3: дыра
    const gap = append(two.list, [{ t: "hint", text: "до дыры" }, recs[3]!, { t: "hint", text: "после дыры" }], two.last);
    expect([gap.last, gap.hole]).toEqual([2, true]);
    expect(gap.list.slice(2)).toEqual([{ t: "hint", text: "до дыры" }]);
  });
});

describe("инструменты и фокус", () => {
  it("правка — счёт строк; субагент — число шагов; список дел — сколько готово", () => {
    expect(editStat({ id: "1", name: "Edit", kind: "edit", input: { old: "a\nb", new: "a\nb\nc" }, steps: [] })).toEqual({ plus: 3, minus: 2 });
    expect(editStat({ id: "1", name: "Write", kind: "edit", input: { content: "x\ny" }, steps: [] })).toEqual({ plus: 2, minus: 0 });
    expect(editStat({ id: "1", name: "MultiEdit", kind: "edit", input: { edits: [{ old: "a", new: "b\nc" }, { old: "d\ne", new: "f" }] }, steps: [] })).toEqual({ plus: 3, minus: 3 });
    expect(editStat({ id: "1", name: "Bash", kind: "command", input: {}, steps: [] })).toBeNull();
    const v = feed(...researchTurn(T, "Разберись"));
    expect(agentSteps(Object.values(v.tools).find((t) => t.kind === "agent")!)).toBe(2);
    expect(todoProgress([{ content: "a", status: "completed" }, { content: "b", status: "in_progress" }, { content: "c", status: "pending" }])).toEqual({ done: 1, of: 3 });
  });
  it("фокус: ход — сообщение, одна строка шагов, итоговый текст и итог; выгрузка — markdown с ролями", () => {
    const v = feed(...siteTurn(T, "Почини шапку"));
    const f = focused(v);
    expect(f.map((r) => r.k)).toEqual(["me", "steps", "reply", "res"]);
    expect(f[1]).toMatchObject({ k: "steps" });
    expect((f[1] as any).title).toMatch(/шаг/);
    expect((f[2] as any).parts).toHaveLength(1);
    const md = exportMd("site@laptop", v);
    expect(md).toMatch(/^# site@laptop/);
    expect(md).toContain("## yuri@example.com\n\nПочини шапку");
    expect(md).toContain("## Claude");
  });
  // чьё: код — вопрос и план ждут человека: в фокусе они на виду у любого харнеса, по роду действия, а не по имени инструмента
  it("фокус: вопрос и план на виду по роду действия — как бы харнес ни звал инструмент", () => {
    const v = feed(say("Спроси", T), reply([use("q1", "ask_user", "ask", { questions: [{ question: "Ветка?" }] }), use("b1", "run_command", "command", { command: "ls" })], T), done(T, 1000));
    const open = focused(v).filter((r) => r.k === "reply");
    expect(open).toMatchObject([{ parts: [{ k: "tool", id: "q1" }] }]);
  });
  // чьё: закреплённая секция «Открытая сессия — карточка, позывной — ссылка» (слово владельца 10 дек.)
  it("фокус: карточка открытой сессии на виду; вызов, который сессии не открыл, — в свёрнутых шагах", () => {
    const opens = (id: string, answer: object) => [reply([use(id, "mcp__fleet__session_open", "other", { to: "@server" })], T), got(id, JSON.stringify(answer), T)];
    const f = focused(feed(say("Открой судью", T), ...opens("s1", { callsign: "judge@server" }), ...opens("s2", { check: { state: "same" } }), reply([text("Открыла.")], T), done(T, 1000)));
    expect(f.map((r) => r.k)).toEqual(["me", "steps", "reply", "reply", "res"]);
    expect(f[2]).toMatchObject({ parts: [{ k: "tool", id: "s1" }] });
  });
  // чьё: закреплённая секция «„Форк отсюда“ — у сообщения и у ответа» (слово владельца 11 дек.)
  it("фокус: у итогового ответа то же место копии, что и во всей ленте", () => {
    const v = feed(say("Почини", T), reply([text("Смотрю."), use("b1", "Bash", "command", { command: "ls" }), text("Готово.")], T), done(T, 1000), say("Ещё", T));
    const whole = v.rows.find((r) => r.k === "reply")!, final = focused(v).find((r) => r.k === "reply")!;
    expect(whole).toMatchObject({ end: { upto: expect.any(Number) } });
    expect((final as typeof whole & { end?: object }).end).toEqual((whole as { end?: object }).end);
  });
  it("HTML узнаётся по языку блока и по началу документа; текст кода достаётся из дерева подсветки", () => {
    expect(showKind("html", "<p>x</p>")).toBe("html");
    expect(showKind("", "<!doctype html><html></html>")).toBe("html");
    expect(showKind("ts", "<html>")).toBeNull();
    expect(textOf(["a", 1, null, ["b"]])).toBe("a1b");
  });
});

describe("вопросы человеку", () => {
  const ask = (a: Partial<Ask>): Ask => ({ id: "q1", kind: "question", text: "Какую ветку?", at: T, ...a });
  it("несколько вопросов берутся из ввода инструмента; ответ — по тексту каждого вопроса, несколько выбранных — через запятую", () => {
    const qs = questionsOf(ask({ input: { questions: [{ question: "Ветка?", header: "Ветка", options: [{ label: "main", description: "зелёная" }] }, { question: "Что проверить?", multiSelect: true, options: [{ label: "тесты" }, { label: "снимки" }] }] } }));
    expect(qs).toHaveLength(2);
    expect(qs[0]).toMatchObject({ question: "Ветка?", header: "Ветка", multi: false, options: [{ label: "main", about: "зелёная" }] });
    expect(qs[1].multi).toBe(true);
    const picked = [["main"], ["тесты", "снимки"]];
    expect(questionAnswer(qs, picked)).toEqual({ answers: { "Ветка?": "main", "Что проверить?": "тесты, снимки" } });
    expect(questionSaid(picked)).toBe("main; тесты, снимки");
    expect(answeredAll(qs, [["main"], []])).toBe(false);
    // один вопрос без ввода инструмента — из строки сессии
    expect(questionsOf(ask({ options: [{ label: "main" }], multi: true }))).toEqual([{ question: "Какую ветку?", multi: true, options: [{ label: "main" }] }]);
  });
  it("разрешение и план: действие и причина отказа", () => {
    expect(actionAnswer("allow")).toEqual({ action: "allow" });
    expect(actionAnswer("allow_always", "лишнее")).toEqual({ action: "allow_always" });
    expect(actionAnswer("deny", "  не трогай dist ")).toEqual({ action: "deny", message: "не трогай dist" });
  });
  it("форма: поля по схеме; пустые необязательные не уходят; обязательные держат кнопку", () => {
    const fields = formFields({ type: "object", required: ["host"], properties: { host: { type: "string", title: "Сервер" }, port: { type: "integer", default: 587 }, tls: { type: "boolean" }, kind: { enum: ["smtp", "api"], enumNames: ["SMTP", "API"] }, note: { type: "string" } } });
    expect(fields.map((f) => [f.key, f.type, f.required])).toEqual([["host", "string", true], ["port", "number", false], ["tls", "boolean", false], ["kind", "enum", false], ["note", "string", false]]);
    expect(fields[3].options).toEqual([{ value: "smtp", label: "SMTP" }, { value: "api", label: "API" }]);
    const values = { host: "", port: 587, tls: false, kind: "", note: "" };
    expect(formReady(fields, values)).toBe(false);
    expect(formAnswer(fields, { ...values, host: "mail.example.com" })).toEqual({ action: "accept", content: { host: "mail.example.com", port: 587, tls: false } });
  });
});

describe("ввод и документ", () => {
  it("команды «/» — из списка сессии (имя без слеша) плюс свои «/btw» и «/model»; отбор по началу", () => {
    const sdk = [{ name: "compact", about: "Сжать контекст" }, { name: "review", about: "Ревью", hint: "[что]" }];
    expect(commandPicks(sdk, "").map((p) => p.label)).toEqual(["/compact", "/review", "/btw", "/model"]);
    expect(commandPicks(sdk, "re")).toEqual([{ label: "/review", about: "[что] · Ревью", insert: "/review " }]);
    expect(commandPicks(undefined, "b").map((p) => p.label)).toEqual(["/btw"]);
    expect(sideQuestion("/btw  а тесты зелёные?")).toBe("а тесты зелёные?");
    expect(sideQuestion("/btw")).toBeNull();
    expect(sideQuestion("обычный текст")).toBeNull();
  });
  it("черновик живёт на каждую сессию", () => {
    draft.set("site@laptop", "не забыть подвал");
    expect(draft.get("site@laptop")).toBe("не забыть подвал");
    expect(draft.get("docs@laptop")).toBe("");
    draft.set("site@laptop", "");
    expect(draft.get("site@laptop")).toBe("");
  });
  it("список моделей: группы «провайдер · семейство» в порядке каталога, закреплённые — сверху, поиск — правилом договора; имя для документа даёт договор", () => {
    // источник: слово пользователя 15 нояб. — «выбирать провайдера и модель из списка с поиском с закрепов»
    const offers = offersOf([
      { key: "claude", models: [{ id: "claude-fable-5-2", name: "Fable 5.2", window: 1_000_000 }, { id: "claude-opus-4-8", name: "Opus 4.8", window: 1_000_000 }, { id: "claude-haiku-4-5-20251001", name: "Haiku 4.5", window: 200_000 }] },
      { key: "orca", models: [{ id: "glm-5.3", window: 200_000 }, { id: "qwen-3.5-coder" }] },
    ]);
    expect(offers.map((o) => o.group)).toEqual(["Claude · Fable", "Claude · Opus", "Claude · Haiku", "orca", "orca"]);
    // имя для документа сессии — имя каталога как есть, у любого провайдера: суффикс окна знает только машина
    expect(offers.map((o) => o.model)).toEqual(["claude-fable-5-2", "claude-opus-4-8", "claude-haiku-4-5-20251001", "glm-5.3", "qwen-3.5-coder"]);
    const all = arrange(offers, "", ["orca/glm-5.3"]);
    expect(all.pinned.map((o) => o.model)).toEqual(["glm-5.3"]);
    expect(all.groups.map((g) => [g.group, g.list.map((o) => o.model)])).toEqual([["Claude · Fable", ["claude-fable-5-2"]], ["Claude · Opus", ["claude-opus-4-8"]], ["Claude · Haiku", ["claude-haiku-4-5-20251001"]], ["orca", ["qwen-3.5-coder"]]]);
    expect(arrange(offers, "opus 4.8", []).groups.flatMap((g) => g.list.map((o) => o.model))).toEqual(["claude-opus-4-8"]);
    expect(arrange(offers, "orca", ["orca/glm-5.3"])).toMatchObject({ pinned: [{ model: "glm-5.3" }], groups: [{ group: "orca", list: [{ model: "qwen-3.5-coder" }] }] });
    expect(arrange(offers, "нет такой", [])).toEqual({ pinned: [], groups: [] });
  });
  it("«/model слова» — команда страницы: слова поиска, без слов — список целиком; прочий текст — не она", () => {
    // источник: слово пользователя 15 нояб. — «/model должно правильно отрабатываться»
    expect(modelAsk("/model opus 4.8")).toBe("opus 4.8");
    expect(modelAsk("  /model  ")).toBe("");
    expect(modelAsk("/models")).toBeNull();
    expect(modelAsk("поставь /model opus")).toBeNull();
    // своя команда закрывает одноимённую команду Claude: в подсказках она одна
    expect(commandPicks([{ name: "model", about: "Claude" }, { name: "compact" }], "mo").map((p) => [p.label, p.about])).toEqual([["/model", "выбрать модель: слова поиска"]]);
  });
  it("имя модели для человека: название из каталога; каталог не прочитан — имя из документа как есть", () => {
    const offers = offersOf([{ key: "claude", models: [{ id: "claude-fable-5-2", name: "Fable 5.2", window: 1_000_000 }] }]);
    expect(offerWord(offers, "claude-fable-5-2")).toBe("Fable 5.2");
    expect(offerWord([], "claude-unknown-9")).toBe("claude-unknown-9");
    expect(offerWord([], undefined)).toBe("модель не выбрана");
  });
});

describe("новая сессия", () => {
  const row = (callsign: string, cwd: string, pieces: string[], last: number): SessionRow => ({ callsign, state: "idle", by: "~a@b.c", since: 1, last, spec: { name: callsign.split("@")[0], cwd, pieces } });
  it("имя из папки и свободный номер; путь делится на родителя и имя", () => {
    expect(nameOf("~/projects/My Site")).toBe("my-site");
    expect(freeName("site", "laptop", { "site@laptop": 1, "site-2@laptop": 1 })).toBe("site-3");
    expect(splitPath("~/projects/si")).toEqual({ parent: "~/projects", leaf: "si" });
    expect(splitPath("C:\\work\\site")).toEqual({ parent: "C:\\work", leaf: "site" });
  });
  it("машины: на связи раньше, свои раньше чужих", () => {
    const m = (name: string, online: boolean, owner: string): MachineRow => ({ name, online, owner, since: 1 });
    expect(sortMachines([m("base2", false, "~me@x.y"), m("anya-pc", true, "~anya@x.y"), m("server", true, "~me@x.y")], "~me@x.y").map((x) => x.name)).toEqual(["server", "anya-pc", "base2"]);
  });
  it("недавние места — пары «машина + папка» без повторов; кусочки — как у соседней сессии той же папки", () => {
    const a = { machine: "laptop", cwd: "~/p/site" }, b = { machine: "server", cwd: "~/p/site" };
    expect(pushPlace([a, b], b)).toEqual([b, a]);
    const sessions = { "site@laptop": row("site@laptop", "~/p/site", ["base", "web"], 5), "old@laptop": row("old@laptop", "~/p/site", ["base"], 2), "x@server": row("x@server", "~/p/site", ["ops"], 9) };
    expect(piecesFor(sessions, "laptop", "~/p/site")).toEqual(["base", "web"]);
    expect(piecesFor(sessions, "laptop", "~/p/other")).toEqual([]);
  });
});

describe("мок отвечает в формах Host", () => {
  it("лента: сообщение занятой сессии — кусок очереди с номером и отправителем; отмена — кусок «снято»; записью разговора оно не стало", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const seen: Frame[] = [];
    m.transport.open("watch", { machine: "laptop", onFrame: (f) => seen.push(f) });
    const w = await api.call(sessionWatch, { to: "site@laptop" });
    const before = (await api.call(sessionHistory, { to: "site@laptop" })).records.length;
    const r = await api.call(message, { to: "site@laptop", text: "И подвал" });
    expect(r).toMatchObject({ queued: true });
    const events = seen.flatMap((f) => f.events as any[]);
    expect(events).toEqual([{ t: "queue", id: r.uuid, status: "queued", from: "pult~yuri@example.com", text: "И подвал", at: T }]);
    // кадр несёт место последней записи разговора: очередь его не двигает
    expect(seen.at(-1)!.seq).toBe(w.seq);
    // новому зрителю очередь отдаёт подписка — снимком живого
    expect((await api.call(sessionWatch, { to: "site@laptop" })).live).toMatchObject([{ t: "queue", id: r.uuid, status: "queued", text: "И подвал" }]);
    await expect(api.call(messageCancel, { to: "site@laptop", uuid: r.uuid! })).resolves.toEqual({ cancelled: true });
    expect(seen.flatMap((f) => f.events as any[]).at(-1)).toEqual({ t: "queue", id: r.uuid, status: "cancelled" });
    expect((await api.call(sessionWatch, { to: "site@laptop" })).live).toBeUndefined();
    expect((await api.call(sessionHistory, { to: "site@laptop" })).records.length).toBe(before);
  });
  it("очередь: ход кончился — сообщение взято записью входящего с тем же номером, на следующем месте разговора", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const seen: Frame[] = [];
    m.transport.open("watch", { machine: "server", onFrame: (f) => seen.push(f) });
    const w = await api.call(sessionWatch, { to: "ingest@server" });
    const r = await api.call(message, { to: "ingest@server", text: "И отчёт" });
    for (let i = 0; i < 7; i++) m.tick();
    const records = seen.flatMap((f) => f.events as any[]).filter((e) => "kind" in e);
    expect(records.map((x) => x.seq)).toEqual(records.map((_, i) => w.seq + 1 + i));
    expect(records.slice(-2)).toMatchObject([{ kind: "end", stop: "done" }, { kind: "in", id: r.uuid, from: "pult~yuri@example.com", text: "И отчёт" }]);
    expect(m.state.sessions["ingest@server"]).toMatchObject({ state: "busy" });
  });
  it("подписка: after — записи после места зрителя, live — идущие работы; место, которого машина уже не помнит, — gap", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const w = await api.call(sessionWatch, { to: "ingest@server" });
    // фоновая команда идёт: в записях её нет — её отдаёт снимок живого
    expect(w.live).toMatchObject([{ t: "task", id: "bg1", title: "npm run dev", bg: true }]);
    m.tick();
    m.tick();
    const again = await api.call(sessionWatch, { to: "ingest@server", after: w.seq });
    expect(again.seq).toBe(w.seq + 2);
    expect(again.events!.map((e) => (e as { seq: number }).seq)).toEqual([w.seq + 1, w.seq + 2]);
    expect((await api.call(sessionWatch, { to: "ingest@server", after: again.seq })).events).toBeUndefined();
    for (let i = 0; i < 260; i++) await api.call(notice, { to: "docs@laptop", kind: "news", text: "весть " + i });
    expect(await api.call(sessionWatch, { to: "docs@laptop", after: 0 })).toMatchObject({ gap: true });
  });
  // чьё: договор — «Отрезок — limit записей с конца; before и after — места; отметки отката уже применены»
  it("история — запрос службы: отрезок с конца, «раньше» по месту, «после места» — вперёд от него; машина без связи истории не мешает", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const all = await api.call(sessionHistory, { to: "docs@laptop", limit: 200 });
    const places = all.records.map((r) => r.seq);
    expect(places).toEqual(places.map((_, i) => i + 1));
    const tail = await api.call(sessionHistory, { to: "docs@laptop", limit: 5 });
    expect([tail.records.map((r) => r.seq), tail.cut]).toEqual([places.slice(-5), true]);
    const prev = await api.call(sessionHistory, { to: "docs@laptop", limit: 5, before: tail.records[0]!.seq });
    expect(prev.records.map((r) => r.seq)).toEqual(places.slice(-10, -5));
    const next = await api.call(sessionHistory, { to: "docs@laptop", after: 3, limit: 4 });
    expect([next.records.map((r) => r.seq), next.cut]).toEqual([[4, 5, 6, 7], true]);
    expect((await api.call(sessionHistory, { to: "docs@laptop", after: places.at(-1)! })).records).toEqual([]);
    // машина base2 не на связи: разговор её сессии читается
    expect(m.state.machines.base2!.online).toBe(false);
    expect((await api.call(sessionHistory, { to: "crawler@base2" })).records).toMatchObject([{ kind: "in", seq: 1 }]);
    // беды сессии стоят в ответе со своим местом: за какой записью
    const cipher = await api.call(sessionHistory, { to: "cipher@server" });
    expect(cipher.troubles!.map((t) => t.after)).toEqual([0, 2, 2, 2, 4, 4]);
  });
  it("документ: посреди хода усилие ждёт нового процесса, проект — сразу; папка ждёт и у свободной; что ждёт — в строке сессии до нового процесса; пара открывает ведомого и снимается", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    expect(await api.call(sessionUpdate, { to: "site@laptop", patch: { effort: "low", project: "infra" } })).toMatchObject({ now: ["project"], later: ["effort"] });
    expect(await api.call(sessionUpdate, { to: "docs@laptop", patch: { effort: "low" } })).toMatchObject({ now: ["effort"], later: [] });
    expect(await api.call(sessionUpdate, { to: "docs@laptop", patch: { cwd: "~/projects/other" } })).toMatchObject({ now: [], later: ["cwd"] });
    expect([m.state.sessions["site@laptop"].later, m.state.sessions["docs@laptop"].later]).toEqual([["effort"], ["cwd"]]);
    await api.call(sessionStop, { to: "docs@laptop" });
    await api.call(sessionStart, { to: "docs@laptop" });
    expect(m.state.sessions["docs@laptop"].later).toBeUndefined();
    const opened = await api.call(sessionOpen, { to: "@laptop", spec: { name: "duo", cwd: "~/projects/duo", key: "claude", model: "claude-fable-5-2" }, pair: true, mkdir: true });
    expect(opened).toEqual({ callsign: "duo@laptop", wing: "duo-wing@laptop" });
    expect(m.state.sessions["duo-wing@laptop"]).toMatchObject({ lead: "duo@laptop", by: "duo@laptop" });
    await api.call(sessionUpdate, { to: "duo@laptop", patch: { wing: null } });
    expect(m.state.sessions["duo@laptop"].spec.wing).toBeUndefined();
    // как Host: снятый ведомый убран с машины
    expect(m.state.sessions["duo-wing@laptop"]).toBeUndefined();
    await expect(api.call(sessionOpen, { to: "@laptop", spec: { name: "x", cwd: "~/projects/nope", key: "claude", model: "claude-fable-5-2" } })).rejects.toMatchObject({ word: "bad_input" });
    // провайдер и модель обязательны: значения «по умолчанию» нет
    await expect(api.call(sessionOpen, { to: "@laptop", spec: { name: "y", cwd: "~/projects/duo" } })).rejects.toMatchObject({ word: "key_required" });
    await expect(api.call(sessionOpen, { to: "@laptop", spec: { name: "y", cwd: "~/projects/duo", key: "claude" } })).rejects.toMatchObject({ word: "model_required" });
  });
  it("действия над сессией: ответ мока по каждому из 18 методов — в форме договора", async () => {
    const api = createApi(quiet().transport);
    const args: Partial<Record<SdkMethod, unknown>> = { taskOutput: ["t1"], tasks: ["t1"], taskStop: ["t1"], mcpToggle: ["sentry", true], mcpReconnect: ["sentry"], mcpAuthenticate: ["github"], sideQuestion: ["а тесты?"] };
    expect(SDK_METHODS).toHaveLength(18);
    for (const method of SDK_METHODS) expect(CALL_REPLY[method].safeParse(await callSession(api, "site@laptop", method, args[method])).error?.issues, method).toBeUndefined();
    expect(CALL_REPLY.taskOutput.safeParse({ output: "x", total_bytes: 1 }).success).toBe(false);
  });
  it("проход к SDK: списка моделей и расхода у прохода нет — модели отдаёт каталог провайдера", async () => {
    const m = quiet();
    const api = createApi(m.transport);
    const call = (method: any, args?: unknown) => api.call(sessionCall, { to: "site@laptop", method, args });
    expect((await call("commands") as any[])[0]).toEqual({ name: "compact", about: "Сжать контекст" });
    for (const gone of ["models", "usage", "renameSession", "getSessionInfo"]) expect(sessionCall.input.safeParse({ to: "site@laptop", method: gone }).success).toBe(false);
    expect(await call("contextUsage")).toMatchObject({ max: 1_000_000, used: expect.any(Number), parts: expect.arrayContaining([{ name: "Разговор", tokens: expect.any(Number) }]) });
    expect((await call("mcpStatus") as any[]).map((s) => s.status)).toEqual(["connected", "connected", "needs-auth", "failed"]);
    await call("mcpToggle", ["playwright", false]);
    expect((await call("mcpStatus") as any[])[1]).toEqual({ name: "playwright", status: "disabled" });
    expect(await call("sideQuestion", ["а тесты?"])).toEqual({ text: expect.stringContaining("а тесты?") });
  });
});
