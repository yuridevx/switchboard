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
const PLAN = record("plan", ["ui"], "Порты — в записи [порты](page/ports).\n\n## Цвет {#color}\nсиний");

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
/** Запрос машине о памяти проекта: ответ или отказ словом. */
async function ask<T = any>(st: Stand, type: string, fields: Record<string, unknown> = {}): Promise<T> {
  const r = await st.request(type, { project: "site", ...fields }, PULT);
  if (!r.ok) throw Object.assign(new Error(r.why ?? "отказ"), { word: r.error });
  return r.result as T;
}
describe("машина читает память проекта из клона", () => {
  it("реестр называет записи папки проекта и общей папки флота, ссылки записей", async () => {
    const st = await machine();
    const book = await ask(st, "memory.book");
    expect(book.docs.map((d: any) => [d.id, d.place, d.shared ?? false])).toEqual([["queue", "", true], ["ports", "", false], ["plan", "ui", false]]);
    // запись: вид, описание, теги, адрес страницы, коммит и время последней правки, сколько коммитов её правили
    expect(book.docs[1]).toMatchObject({ id: "ports", kind: "fact", title: "Запись ports", about: "о чём ports", tags: ["ui"], page: "ports.html", hash: edit, rev: 2 });
    expect(book.docs[2]).toMatchObject({ page: "ui/plan.html", hash: start, rev: 1 });
    expect(book.docs[1].at).toBe(at(1));
    expect(book.refs).toEqual([{ from: "plan", to: "page/ports" }]);
  });

  it("реестр читает нынешнюю ветку: коммит, положенный после первого ответа, виден во втором", async () => {
    const st = await machine();
    expect((await ask(st, "memory.book")).docs).toHaveLength(3);
    commit(["a@laptop", "a@laptop: stand", { "site/memory/stand.md": record("stand", [], "Стенд на машине s1.") }]);
    const book = await ask(st, "memory.book");
    expect(book.docs.map((d: any) => d.id)).toContain("stand");
  });

  // чьё: задание code-design-shop 23 дек. — у записи, рядом с которой лежит страница, реестр называет час её последней правки
  it("страница рядом с записью: час её последней правки — у записи; правка текста его не двигает; страницы нет — поля нет; журнал записи о ней молчит", async () => {
    const st = await machine(), of = async () => { const d = (await ask(st, "memory.book")).docs.find((x: any) => x.id === "drawn"); return [d.at, d.drawn, d.rev]; };
    commit(["a@laptop", "a@laptop: drawn", { "site/memory/drawn.md": record("drawn", [], "раз"), "site/memory/drawn.html": "<h1>раз</h1>" }]);
    // час коммита у стенда — его место в пачке: первый — at(0)
    expect(await of()).toEqual([at(0), at(0), 1]);
    commit(["a@laptop", "a@laptop: old", { "site/memory/old2.md": record("old2", [], "рядом") }], ["a@laptop", "a@laptop: drawn", { "site/memory/drawn.md": record("drawn", [], "два") }]);
    expect(await of()).toEqual([at(1), at(0), 2]);
    commit(["a@laptop", "a@laptop: drawn.html", { "site/memory/drawn.html": null }]);
    expect(await of()).toEqual([at(1), undefined, 2]);
    expect((await ask(st, "memory.log", { record: "drawn" })).log).toHaveLength(2);
  });

  // чьё: page/d-project-map, «Договор» — карта складывается из реестра
  it("реестр несёт карте пути кода и новое из шапки записи и «Направление» папки проекта; общей папки — нет; записи нет — нет и поля", async () => {
    const st = await machine(), way = (words: string) => `---\nname: Направление\ndescription: Куда идём\ntype: charter\ntags: []\n---\n${words}\n`;
    commit(["a@laptop", "a@laptop: fork", { "fleet/memory/direction.md": way("Общее."), "site/memory/fork.md": "---\nname: Форк\ndescription: Копия\ntype: feature\ntags: []\ncode: [web/src/a.ts, host/src/]\nnews: 2026-12-24 — сразу целиком\n---\nТекст.\n" }]);
    const before = await ask(st, "memory.book"), of = (id: string) => before.docs.find((d: any) => d.id === id);
    expect(before).not.toHaveProperty("direction");
    expect(of("fork")).toMatchObject({ code: ["web/src/a.ts", "host/src/"], news: { at: Date.UTC(2026, 11, 24), text: "сразу целиком" } });
    expect([of("ports").code, of("ports").news]).toEqual([undefined, undefined]);
    commit(["a@laptop", "a@laptop: direction", { "site/memory/direction.md": way("Одна система.\n\n- [Связь](at/ui) — дошло") }]);
    expect((await ask(st, "memory.book")).direction).toEqual({ vision: "Одна система.", lines: [], to: [{ place: "ui", text: "дошло" }] });
  });

  it("журнал записи — история git её файла: кто, когда и какими словами её положил", async () => {
    const st = await machine();
    const { log, more } = await ask(st, "memory.log", { record: "ports" });
    expect(more).toBeUndefined();
    expect(log).toEqual([
      { id: `${edit}:ports`, at: at(1), doc: "ports", who: "design@laptop", what: "drew", text: "design@laptop: ports", session: "design@laptop" },
      { id: `${start}:ports`, at: at(0), doc: "ports", who: "seed", what: "drew", text: "начало" },
    ]);
  });

  it("журнал проекта и места: убранная запись, общая папка флота", async () => {
    const st = await machine();
    const all = await ask(st, "memory.log");
    expect(all.log[0].id).toBe(`${gone}:old`);
    expect(all.log.map((l: any) => [l.what, l.doc, l.shared ?? false])).toEqual([
      ["gone", "old", false], ["drew", "ports", false],
      ["drew", "queue", true], ["drew", "old", false], ["drew", "ports", false], ["drew", "plan", false],
    ]);
    expect((await ask(st, "memory.log", { place: "ui" })).log.map((l: any) => l.doc)).toEqual(["plan"]);
    expect((await ask(st, "memory.log", { shared: true })).log.map((l: any) => l.doc)).toEqual(["queue"]);
    // имя записи и место из папки памяти проекта не выводят: отказ словом, а не ошибка git
    // и шаблоном путей git не читаются: «*» вместо имени журнал всех записей не отдаёт; пустое имя — не «все» (чьё: находка совета 11 дек. 2026)
    // запросы идут разом: получение ветки у них одно
    const odd = [{ record: "../../fleet/memory/queue" }, { record: ".." }, { place: "../../fleet/memory" }, { place: "ui/../.." }, { place: "ui\\.." }, { record: "*" }, { record: "por?s" }, { record: "[op]orts" }, { record: "" }, { place: "u*" }, { place: "" }];
    await Promise.all(odd.map((bad) => expect(ask(st, "memory.log", bad), JSON.stringify(bad)).rejects.toMatchObject({ word: "bad_input" })));
  });

  it("журнал длиннее страницы: more называет, сколько коммитов постарше не вошло", async () => {
    const st = await machine();
    // 130 коммитов одной записи — одним процессом git
    commit(...Array.from({ length: 130 }, (_, n): Step => ["a@laptop", `a@laptop: правка ${n}`, { "site/memory/long.md": record("long", [], `правка ${n}`) }]));
    const whole = await ask(st, "memory.log", { record: "long" });
    expect([whole.log.length, whole.more]).toEqual([100, 30]);
  });

  // чьё: находка совета 11 дек. 2026 — шаблон исполнялся в потоке Host без предела времени
  it("шаблон с перебором без конца: поиск отвечает отказом в свой предел, Host отвечает дальше", async () => {
    const st = await machine();
    commit(["a@laptop", "a@laptop: trap", { "site/memory/trap.md": record("trap", [], `${"a".repeat(64)}!`) }]);
    const slow = ask(st, "memory.grep", { pattern: "^(a+)+$" });
    const refused = expect(slow).rejects.toMatchObject({ word: "bad_pattern" });
    await st.clock.due(2_000);
    await refused;
    expect((await ask(st, "memory.grep", { pattern: "синий" })).found).toEqual([{ doc: "plan" }]);
  });

  it("поиск по тексту записей: записи, где есть совпавшая строка, — папки проекта и общей; регистр не важен; негодный шаблон — отказ словом", async () => {
    const st = await machine();
    expect((await ask(st, "memory.grep", { pattern: "ПОРТ 44|^синий$|только ci" })).found).toEqual([{ doc: "queue", shared: true }, { doc: "ports" }, { doc: "plan" }]);
    expect((await ask(st, "memory.grep", { pattern: "порт" })).found).toEqual([{ doc: "ports" }, { doc: "plan" }]);
    await expect(ask(st, "memory.grep", { pattern: "(" })).rejects.toMatchObject({ word: "bad_pattern" });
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
