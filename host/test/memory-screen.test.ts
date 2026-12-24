// Эталоны памяти машины для экрана (дизайн «память проекта — папка в git», шаг 5, кусок «машина отвечает экрану»): реестр проекта,
// журнал, поиск и «что получит сессия» машина читает из своего клона на нынешней ветке.
// Стенд — настоящее ядро и модули, поддельные службы; git — настоящий, удалённый репозиторий — папка (memory-world.ts). Сессий у проекта нет:
// машина отвечает и без них.
// чьё: слово пользователя 10 дек. — «Запись — через проверку на машине»; форма ответов — чьё: код.
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as memory } from "../src/modules/memory/memory.ts";
import { make as model } from "../src/modules/model/model.ts";
import { stand, type Stand } from "../stand/index.ts";
import { at, type Step, world } from "./memory-world.ts";

const stands: Stand[] = [];
afterEach(async () => {
  for (const s of stands.splice(0)) await s.stop();
});

const PULT = "pult~yuri@example.com";
const YURI = "~yuri@example.com";
const REPO = "team/kit";
const record = (name: string, tags: string[], body: string) => `---\nname: Запись ${name}\ndescription: о чём ${name}\ntype: fact\ntags: [${tags.join(", ")}]\n---\n${body}\n`;
const PORTS = record("ports", ["ui"], "## Порт стенда {#port}\nпорт 8799\n\n## Прод\nпорт 443");
const PLAN = record("plan", ["ui"], "Порты — в записи [порты](page/ports).\n\n- [Бой](at/fight) — цвета окон\n\n## Цвет {#color}\nсиний");

/** История ветки эталонов: начало; порт изменён; запись убрана. */
const { remote, commit, commits, tip } = world([
  ["seed", "начало", { "fleet/memory/queue.md": record("queue", [], "На флот выкладывает только CI."), "site/memory/ports.md": PORTS, "site/memory/ui/plan.md": PLAN, "site/memory/old.md": record("old", [], "Старое.") }],
  ["design@laptop", "design@laptop: ports", { "site/memory/ports.md": PORTS.replace("порт 8799", "порт 8800") }],
  ["a@laptop", "a@laptop: old", { "site/memory/old.md": null }],
]);
const [start, edit, gone] = commits as [string, string, string];

/** Машина флота без сессий: стенд Host на удалённом репозитории. */
async function machine(): Promise<Stand> {
  const st = await stand({ machine: "laptop", home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), memory({ url: () => remote })], start: false });
  const h = st.services.handlers;
  h["keys.list"] = () => ({ keys: [] });
  h["keys.models"] = () => ({ models: [] });
  h["people.list"] = () => ({ people: [{ person: YURI, name: "Юрий", admin: true, projects: ["site"], at: 1, machines: [] }], projects: [{ id: "site", name: "Сайт", members: [], repo: `${REPO}/site` }] });
  h["github.token"] = () => ({ token: "t", expires: Number.MAX_SAFE_INTEGER });
  h["repos.get"] = () => ({ repos: [] });
  h["work.dictionary"] = () => ({ kinds: [], places: [], tags: [], asks: [] });
  h["memory.pushed"] = () => ({ sites: [] });
  await st.kernel.start();
  stands.push(st);
  return st;
}
/** Правка памяти флотом: коммит в ветку и сигнал о нём машине. */
const said = (st: Stand) => st.link.deliver({ type: "changed", what: `memory/${REPO}` });
const push = (st: Stand, ...steps: Step[]) => (commit(...steps), said(st));
/** Запрос машине о памяти проекта: ответ или отказ словом. */
async function ask<T = any>(st: Stand, type: string, fields: Record<string, unknown> = {}): Promise<T> {
  const r = await st.request(type, { project: "site", ...fields }, PULT);
  if (!r.ok) throw Object.assign(new Error(r.why ?? "отказ"), { word: r.error });
  return r.result as T;
}
describe("машина читает память проекта из клона", () => {
  // слова связи — чьё: дизайн d-atlas, кусок 2 (code-design-atlas), 24 дек. 2026: карта рисует, кому и что даёт область, словами её записи
  it("реестр называет записи папки проекта и общей папки флота, ссылки записей и слова пункта, начатого ссылкой на место", async () => {
    const st = await machine();
    const book = await ask(st, "memory.book");
    expect(book.docs.map((d: any) => [d.id, d.place, d.shared ?? false])).toEqual([["queue", "", true], ["ports", "", false], ["plan", "ui", false]]);
    // запись: вид, описание, теги, адрес страницы, коммит и время последней правки, сколько коммитов её правили
    expect(book.docs[1]).toMatchObject({ id: "ports", kind: "fact", title: "Запись ports", about: "о чём ports", tags: ["ui"], page: "ports.html", hash: edit, rev: 2 });
    expect(book.docs[2]).toMatchObject({ page: "ui/plan.html", hash: start, rev: 1 });
    expect(book.docs[1].at).toBe(at(1));
    expect(book.refs).toEqual([{ from: "plan", to: "page/ports" }, { from: "plan", to: "at/fight", text: "цвета окон" }]);
  });

  // чьё: код — экран ждал сеть две секунды при каждом открытии, хотя клон получает ветку по сигналу о правке
  it("реестр читает нынешнюю ветку: по сигналу — сразу, коммит без сигнала — через минуту, а до того сети нет", async () => {
    const st = await machine(), ids = async () => (await ask(st, "memory.book")).docs.map((d: any) => d.id);
    expect(await ids()).toHaveLength(3);
    commit(["a@laptop", "a@laptop: stand", { "site/memory/stand.md": record("stand", [], "Стенд на машине s1.") }]);
    expect(await ids()).not.toContain("stand");
    said(st);
    expect(await ids()).toContain("stand");
    commit(["a@laptop", "a@laptop: late", { "site/memory/late.md": record("late", [], "Мимо флота.") }]);
    st.clock.advance(60_000);
    expect(await ids()).toContain("late");
  });

  // чьё: задание code-design-shop 23 дек. — у записи, рядом с которой лежит страница, реестр называет час её последней правки
  it("страница рядом с записью: час её последней правки — у записи; правка текста его не двигает; страницы нет — поля нет; журнал записи о ней молчит", async () => {
    const st = await machine(), of = async () => { const d = (await ask(st, "memory.book")).docs.find((x: any) => x.id === "drawn"); return [d.at, d.drawn, d.rev]; };
    push(st, ["a@laptop", "a@laptop: drawn", { "site/memory/drawn.md": record("drawn", [], "раз"), "site/memory/drawn.html": "<h1>раз</h1>" }]);
    // час коммита у стенда — его место в пачке: первый — at(0)
    expect(await of()).toEqual([at(0), at(0), 1]);
    push(st, ["a@laptop", "a@laptop: old", { "site/memory/old2.md": record("old2", [], "рядом") }], ["a@laptop", "a@laptop: drawn", { "site/memory/drawn.md": record("drawn", [], "два") }]);
    expect(await of()).toEqual([at(1), at(0), 2]);
    push(st, ["a@laptop", "a@laptop: drawn.html", { "site/memory/drawn.html": null }]);
    expect(await of()).toEqual([at(1), undefined, 2]);
    expect((await ask(st, "memory.log", { record: "drawn" })).log).toHaveLength(2);
  });

  // чьё: page/d-project-map, «Договор» — карта складывается из реестра
  it("реестр несёт карте пути кода и новое из шапки записи и «Направление» папки проекта; общей папки — нет; записи нет — нет и поля", async () => {
    const st = await machine(), way = (words: string) => `---\nname: Направление\ndescription: Куда идём\ntype: charter\ntags: []\n---\n${words}\n`;
    commit(["a@laptop", "a@laptop: fork", { "fleet/memory/direction.md": way("Общее."), "site/memory/fork.md": "---\nname: Форк\ndescription: Копия\ntype: feature\ntags: []\ncode: [web/src/a.ts, host/src/]\nnews: 2026-12-24 сразу целиком\n---\nТекст.\n" }]);
    const before = await ask(st, "memory.book"), of = (id: string) => before.docs.find((d: any) => d.id === id);
    expect(before).not.toHaveProperty("vision");
    expect(of("fork")).toMatchObject({ code: ["web/src/a.ts", "host/src/"], news: { at: Date.UTC(2026, 11, 24), text: "сразу целиком" } });
    expect([of("ports").code, of("ports").news]).toEqual([undefined, undefined]);
    push(st, ["a@laptop", "a@laptop: direction", { "site/memory/direction.md": way("Одна система.\n\n- **Просто.**") }]);
    expect((await ask(st, "memory.book")).vision).toBe("Одна система.");
  });

  // чьё: слова владельца 24 дек. и приёмка code-triage: какая схема ведёт место, решает машина, странице выбирать не из чего (page/d-aim)
  it("куда идут места — схемы папки проекта, на одно место одна: новая снимает прежнюю; общая папка флота мест проекта не ведёт", async () => {
    const st = await machine(), design = (day: string, say: string) => `---\nname: Дизайн\ndescription: Как\ntype: design\ntags: []\naim: at/ui 2026-12-${day} владелец «ок» ${say}\n---\nТекст.\n`, aims = async () => (await ask(st, "memory.book")).aims.map((a: any) => [a.doc, a.place, a.say]);
    push(st, ["a@laptop", "a@laptop: d-one", { "site/memory/d-one.md": design("10", "Одна"), "fleet/memory/d-common.md": design("20", "Общая") }]);
    expect(await aims()).toEqual([["d-one", "ui", "Одна"]]);
    push(st, ["a@laptop", "a@laptop: d-two", { "site/memory/d-two.md": design("12", "Вторая") }]);
    expect(await aims()).toEqual([["d-two", "ui", "Вторая"]]);
  });

  it("журнал записи — история git её файла: кто, когда и какими словами её положил", async () => {
    const st = await machine();
    const { log, more } = await ask(st, "memory.log", { record: "ports" });
    expect(more).toBeUndefined();
    expect(log).toEqual([
      { id: `${edit}:ports`, at: at(1), doc: "ports", who: "design@laptop", what: "drew", text: "design@laptop: ports" },
      { id: `${start}:ports`, at: at(0), doc: "ports", who: "seed", what: "drew", text: "начало" },
    ]);
  });

  it("журнал проекта: убранная запись, общая папка флота", async () => {
    const st = await machine();
    const all = await ask(st, "memory.log");
    expect(all.log[0].id).toBe(`${gone}:old`);
    expect(all.log.map((l: any) => [l.what, l.doc, l.shared ?? false])).toEqual([
      ["gone", "old", false], ["drew", "ports", false],
      ["drew", "queue", true], ["drew", "old", false], ["drew", "ports", false], ["drew", "plan", false],
    ]);
    // имя записи из папки памяти проекта не выводит: отказ словом, а не ошибка git
    // и шаблоном путей git не читаются: «*» вместо имени журнал всех записей не отдаёт; пустое имя — не «все» (чьё: находка совета 11 дек. 2026)
    // запросы идут разом: получение ветки у них одно
    const odd = [{ record: "../../fleet/memory/queue" }, { record: ".." }, { record: "ui\\.." }, { record: "*" }, { record: "por?s" }, { record: "[op]orts" }, { record: "" }];
    await Promise.all(odd.map((bad) => expect(ask(st, "memory.log", bad), JSON.stringify(bad)).rejects.toMatchObject({ word: "bad_input" })));
  });

  it("журнал длиннее страницы: more называет, сколько коммитов постарше не вошло", async () => {
    const st = await machine();
    // 130 коммитов одной записи — одним процессом git
    commit(...Array.from({ length: 130 }, (_, n): Step => ["a@laptop", `a@laptop: правка ${n}`, { "site/memory/long.md": record("long", [], `правка ${n}`) }]));
    const whole = await ask(st, "memory.log", { record: "long" });
    expect([whole.log.length, whole.more]).toEqual([100, 30]);
  });

  // чьё: дела владельца руками 24 дек. 2026 — точное имя стояло 46-м из 47, «одним письмом» не находило «одно письмо», за что запись нашлась, не видно
  it("поиск словами: лучшая первой — слово в имени важнее слова в тексте, редкое важнее частого; у каждой строка, за которую она нашлась, — папки проекта и общей", async () => {
    const st = await machine();
    commit(["a@laptop", "a@laptop: слова", {
      "site/memory/spend.md": record("spend", [], "Сколько ушло на **модели** за месяц.\n\n## Счета {#bills}\n- [Счёт](page/plan) приходит письмом."),
      "site/memory/note.md": record("note", [], "Порт занят.\n\nОдно письмо, и порт spend занят снова."),
    }]);
    const ask1 = async (q: string) => (await ask(st, "memory.grep", { q })).found.map((x: any) => [x.doc, x.line]);
    // имя — первым, дальше запись, где слово только в тексте; строка без разметки
    expect(await ask1("spend")).toEqual([["spend", "о чём spend"], ["note", "Одно письмо, и порт spend занят снова."]]);
    // другой падеж и порядок слов; запись с обоими словами впереди той, где одно
    expect(await ask1("письма счета")).toEqual([["spend", "Счёт приходит письмом."], ["note", "Одно письмо, и порт spend занят снова."]]);
    expect((await ask(st, "memory.grep", { q: "только ci" })).found[0]).toMatchObject({ doc: "queue", shared: true });
    expect(await ask1("джемини")).toEqual([]);
  });

  it("«что получит сессия»: память целиком для названных тегов — скилы и индекс; запись чужого тега не идёт", async () => {
    const st = await machine();
    commit(["a@laptop", "a@laptop: bills", { "site/memory/bills.md": record("bills", ["money"], "Счета приходят письмом."), "site/skills/pay/SKILL.md": "---\nname: pay\ndescription: Когда пришёл счёт\n---\nСверить сумму.\n" }]);
    const ui = await ask(st, "memory.text", { tags: ["ui"] });
    expect(ui.text).toContain("# Память проекта «site»");
    expect(ui.text).toContain("## Скилы\n- pay — Когда пришёл счёт (файл site/skills/pay/SKILL.md)");
    expect(ui.text).toContain("- site/memory/ui/plan.md — Запись plan: о чём plan");
    expect(ui.text).toContain("- fleet/memory/queue.md — Запись queue: о чём queue");
    expect(ui.text).not.toContain("bills");
    expect((await ask(st, "memory.text")).text).toContain("- site/memory/bills.md — Запись bills: о чём bills");
  });

  it("реестр проекта в сотню записей — один проход истории: записи все, время ответа на тёплом клоне — в выводе", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 100; i++) files[`site/memory/area${i % 10}/note-${i}.md`] = record(`note-${i}`, ["ui"], `Текст записи ${i}.\n\n## Правило ${i} {#rule}\nправило ${i} действует\n\n## Рабочее\n${"строка рабочего текста\n".repeat(40)}`);
    // сотня записей и у каждой ещё четыре правки рабочего текста — пять коммитов одним процессом git: двадцать процессов на Windows
    // подводили тест к его пределу (18,8 с из 20)
    commit(
      ["seed", "seed: сотня", files],
      ...[1, 2, 3, 4].map((n): Step => ["a@laptop", `a@laptop: правка ${n}`, Object.fromEntries(Object.entries(files).map(([p, t]) => [p, `${t}правка ${n}\n`]))]),
    );
    const st = await machine();
    await ask(st, "memory.book");
    const t0 = performance.now();
    const book = await ask(st, "memory.book");
    const ms = Math.round(performance.now() - t0);
    process.stderr.write(`\nреестр: ${book.docs.length} записей, тёплый клон — ${ms} мс\n`);
    expect(book.docs).toHaveLength(103);
    expect(book.docs.find((d: any) => d.id === "note-7")).toMatchObject({ rev: 5, place: "area7", hash: tip() });
  }, 60_000);
});
