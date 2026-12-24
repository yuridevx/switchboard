// Разговор с сессией: чистая логика — свёртка ленты, свои сообщения и очередь ввода, места записей, вопросы, документ, новая сессия — и формы мока, равные формам Host.
import { CALL_REPLY, callSession, createApi, SDK_METHODS, type Ask, type Live, type MachineRow, type SdkMethod, type SessionRow } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { exportMd, focused } from "../chat/focus.ts";
import { fold, isLocal, type Local, todoProgress } from "../chat/fold.ts";
import { agentSteps, editStat } from "../chat/tools.ts";
import { done, type Ev, got, MY_ADDR, peer, reply, researchTurn, say, seated, siteTurn, text, use } from "../mock/convo.ts";
import { createMock } from "../mock/fleet.ts";
import { foldersFor, nameOf, sortMachines, splitPath } from "../shell/NewSession.tsx";
import { actionAnswer, questionAnswer, questionSaid, questionsOf } from "../chat/answers.ts";
import { commandPicks, modelAsk, sideQuestion } from "./Composer.tsx";
import { arrange, offersOf, offerWord } from "../lib/ModelPicker.tsx";
import { textOf } from "./html.tsx";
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
    expect(r).toMatchObject({ k: "reply", parts: [{ k: "think", text: "Думаю", live: false }, { k: "text", text: "Пишу ответ", live: true }] });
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
    expect(v.tools.a1.steps).toMatchObject([{ k: "reply", parts: [{ k: "text", text: "Ищу", live: false }] }]);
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
    const bound = bindLocal([first, mine], "local-1", "m7", "queued");
    expect(bound[1]).toEqual({ local: "local-1", id: "m7", text: "И подвал", state: "queued" });
    // машина сказала о сообщении куском очереди — своя строка страницы ушла, строка одна
    const told = append(bound, [waits("m7", "queued", { from: MY_ADDR, text: "И подвал" })], 1);
    expect(told.list.filter(isLocal)).toEqual([]);
    expect(fold(told.list).rows.filter((r) => r.k === "me").map((r) => r.uuid)).toEqual([hello.id, "m7"]);
    // лента успела раньше ответа на запрос — показанное заранее убирается
    const early = append([first, mine], [waits("m7", "queued", { from: MY_ADDR, text: "И подвал" })], 1).list;
    expect(bindLocal(early, "local-1", "m7", "queued").filter(isLocal)).toEqual([]);
  });
  // чьё: слово пользователя 2 дек. — «история в ClickHouse»: место записи одно на флот, по нему лента не повторяется и видит дыру
  it("лента дописывается по местам: место, которое уже есть, не повторяется; место дальше следующего — дыра, с неё события не берутся", () => {
    const recs = seated([say("раз", T), reply([text("два")], T), done(T, 1000), say("три", T)], "site@laptop");
    const two = append([], recs.slice(0, 2), 0);
    expect([two.last, two.hole, two.list.length]).toEqual([2, false, 2]);
    // пачка с уже показанной записью и новой: берётся только новая
    const three = append(two.list, [recs[1], recs[2], { t: "hint", text: "дальше" }], two.last);
    expect([three.last, three.hole, three.list.length]).toEqual([3, false, 4]);
    // запись 4 пришла раньше записи 3: дыра
    const gap = append(two.list, [{ t: "hint", text: "до дыры" }, recs[3], { t: "hint", text: "после дыры" }], two.last);
    expect([gap.last, gap.hole]).toEqual([2, true]);
    expect(gap.list.slice(2)).toEqual([{ t: "hint", text: "до дыры" }]);
  });
});

describe("инструменты и фокус", () => {
  it("правка — счёт строк; субагент — число шагов; список дел — сколько готово", () => {
    expect(editStat({ id: "1", name: "Edit", kind: "edit", input: { old: "a\nb", new: "a\nb\nc" }, steps: [] })).toEqual({ plus: 3, minus: 2 });
    expect(editStat({ id: "1", name: "Write", kind: "edit", input: { content: "x\ny" }, steps: [] })).toEqual({ plus: 2, minus: 0 });
    expect(editStat({ id: "1", name: "Write", kind: "edit", input: { content: "проба\n" }, steps: [] })).toEqual({ plus: 1, minus: 0 });
    expect(editStat({ id: "1", name: "Edit", kind: "edit", input: { old: "a\n", new: "a\n\n" }, steps: [] })).toEqual({ plus: 2, minus: 1 });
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
    expect(md).toContain("## Fable 5.2\n");
  });
  // источник: w1173 — выгрузка подписывала «Claude» ответы любой модели
  it("выгрузка: над ответом — имя его модели; сменили посреди разговора — у каждого своё", () => {
    const of = (model: string, words: string) => ({ ...reply([text(words)], T), model });
    const md = exportMd("site@laptop", feed(say("Раз", T), of("claude-opus-5-6", "от Claude"), say("Два", T), of("gpt-6.3-astra", "от GPT")));
    expect(md.match(/^## .*$/gm)).toEqual(["## yuri@example.com", "## Opus 5.6", "## yuri@example.com", "## gpt-6.3-astra"]);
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
  it("текст кода достаётся из дерева подсветки", () => expect(textOf(["a", 1, null, ["b"]])).toBe("a1b"));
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
    // один вопрос без ввода инструмента — из строки сессии
    expect(questionsOf(ask({ options: [{ label: "main" }], multi: true }))).toEqual([{ question: "Какую ветку?", multi: true, options: [{ label: "main" }] }]);
  });
  it("разрешение и план: действие и причина отказа", () => {
    expect(actionAnswer("allow")).toEqual({ action: "allow" });
    expect(actionAnswer("allow_always", "лишнее")).toEqual({ action: "allow_always" });
    expect(actionAnswer("deny", "  не трогай dist ")).toEqual({ action: "deny", message: "не трогай dist" });
  });
});

describe("ввод и документ", () => {
  it("команды «/» — из списка сессии (имя без слеша) плюс свои «/btw» и «/model»; отбор по началу", () => {
    const sdk = [{ name: "compact", about: "Сжать контекст" }, { name: "review", about: "Ревью", hint: "[что]" }];
    expect(commandPicks(sdk, "").map((p) => p.label)).toEqual(["/compact", "/review", "/btw", "/model"]);
    expect(commandPicks(sdk, "re")).toEqual([{ label: "/review", about: "[что] · Ревью", insert: "/review " }]);
    expect(commandPicks(undefined, "b").map((p) => p.label)).toEqual(["/btw"]);
  });
  // чьё: закреплённая секция «Меню и лента одинаковы у любой модели» (22 дек.)
  it("скилы памяти стоят в меню первыми; скил, который программа знает и сама, — один раз, из памяти; список не обрезан", () => {
    const skills = [{ name: "deliver", about: "из памяти" }, { name: "retro", about: "Ретро" }], sdk = [{ name: "/deliver", about: "из программы" }, { name: "compact" }];
    expect(commandPicks(sdk, "", skills).map((p) => [p.label, p.about])).toEqual([["/deliver", "из памяти"], ["/retro", "Ретро"], ["/compact", undefined], ["/btw", expect.any(String)], ["/model", expect.any(String)]]);
    expect(commandPicks([], "", Array.from({ length: 30 }, (_, i) => ({ name: `s${i}`, about: "" })))).toHaveLength(32);
  });
  it("вопрос сбоку — «/btw» с текстом", () => {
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
  it("имя модели для человека: название из каталога; в каталоге её нет — подпись по правилу имён договора; незнакомое имя — как есть", () => {
    const offers = offersOf([{ key: "claude", models: [{ id: "claude-fable-5-2", name: "Fable 5.2", window: 1_000_000 }] }]);
    expect(offerWord(offers, "claude-fable-5-2")).toBe("Fable 5.2");
    expect(offerWord([], "claude-fable-5-2")).toBe("Fable 5.2");
    expect(offerWord([], "gpt-6.3-astra")).toBe("gpt-6.3-astra");
    expect(offerWord([], undefined)).toBe("модель не выбрана");
  });
});

describe("новая сессия", () => {
  it("имя из папки; путь делится на родителя и имя", () => {
    expect(nameOf("~/projects/My Site")).toBe("my-site");
    expect(splitPath("~/projects/si")).toEqual({ parent: "~/projects", leaf: "si" });
    expect(splitPath("C:\\work\\site")).toEqual({ parent: "C:\\work", leaf: "site" });
  });
  it("машины: на связи раньше, свои раньше чужих", () => {
    const m = (name: string, online: boolean, owner: string): MachineRow => ({ name, online, owner, since: 1 });
    expect(sortMachines([m("base2", false, "~me@x.y"), m("anya-pc", true, "~anya@x.y"), m("server", true, "~me@x.y")], "~me@x.y").map((x) => x.name)).toEqual(["server", "anya-pc", "base2"]);
  });
  // чьё: дев-флот 23 дек. — форма ставила первой папку, которую уже убрали, и «Открыть» кончалось отказом
  it("папки на выбор: где человек открывал сам, новые раньше; убранной с диска нет, повторов нет", () => {
    const row = (callsign: string, by: string, since: number, cwd: string) => [callsign, { callsign, by, since, spec: { cwd } } as SessionRow] as const, me = "~me@x.y";
    const rows = Object.fromEntries([row("a@server", me, 1, "~/p/site"), row("b@server", me, 3, "/tmp/gone"), row("c@server", me, 2, "~/p/docs"), row("d@laptop", me, 4, "~/p/bot"), row("e@server", "a@server", 5, "~/p/infra")]);
    expect(foldersFor(["~/p/bot", "~/p/infra", "~/p/site", "~/p/docs"], rows, "server", me)).toEqual(["~/p/docs", "~/p/site", "~/p/bot", "~/p/infra"]);
  });
});

describe("мок отвечает в формах Host", () => {
  it("действия над сессией: ответ мока по каждому из 17 методов — в форме договора", async () => {
    const api = createApi(quiet().transport);
    const args: Partial<Record<SdkMethod, unknown>> = { taskOutput: ["t1"], tasks: ["t1"], taskStop: ["t1"], mcpToggle: ["sentry", true], mcpReconnect: ["sentry"], mcpAuthenticate: ["github"], sideQuestion: ["а тесты?"] };
    expect(SDK_METHODS).toHaveLength(17);
    for (const method of SDK_METHODS) expect(CALL_REPLY[method].safeParse(await callSession(api, "site@laptop", method, args[method])).error?.issues, method).toBeUndefined();
    expect(CALL_REPLY.taskOutput.safeParse({ output: "x", total_bytes: 1 }).success).toBe(false);
  });
});
