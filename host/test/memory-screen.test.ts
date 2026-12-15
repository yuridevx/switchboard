// Эталоны памяти машины для экрана (дизайн «память проекта — папка в git», шаг 5, кусок «машина отвечает экрану»): реестр проекта,
// журнал, поиск и «что получит сессия» машина читает из своего клона на нынешней ветке; слово человека с устройства приходит от
// службы и уходит в ветку одним коммитом от его имени — той же записью, что у сессии.
// Стенд — настоящее ядро и модули, поддельные службы; git — настоящий, удалённый репозиторий — папка. Сессий у проекта нет:
// машина отвечает и без них.
// чьё: слово пользователя 10 дек. — секции «Запись — через проверку на машине» и «Слово человека — в истории git»; форма ответов — чьё: код.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MEMORY } from "@sb/protocol";
import { texts as textsAt } from "@memory/git";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as docs } from "../src/modules/docs/docs.ts";
import { make as memory } from "../src/modules/memory/memory.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as profiles } from "../src/modules/profiles/profiles.ts";
import { stand, type Stand } from "../stand/index.ts";

// чтение прежних версий записей — настоящее, со счётом: сколько версий реестр прочёл
vi.mock("@memory/git", async (real) => { const m = await real<typeof import("@memory/git")>(); return { ...m, texts: vi.fn(m.texts) }; });

const stands: Stand[] = [];
afterEach(async () => {
  for (const s of stands.splice(0)) await s.stop();
  vi.unstubAllEnvs();
});

const PULT = "pult~yuri@example.com";
const YURI = "~yuri@example.com";
/** Служба флота, которая сверила устройство человека: слово машина принимает только от неё. */
const SERVICE = MEMORY;
const REPO = "team/kit";
const record = (name: string, tags: string[], body: string) => `---\nname: ${name}\ndescription: о чём ${name}\ntype: fact\ntags: [${tags.join(", ")}]\n---\n${body}\n`;
const PORTS = record("ports", ["ui"], "## 🔒 Порт стенда {#port held=code}\nпорт 8799\n\n## Прод\nпорт 443");
const PLAN = record("plan", ["ui"], "Порты — в записи [порты](page/ports).\n\n## 🟡 Цвет {#color}\nсиний\n\n## 🟡 Шрифт {#font}\nкрупный");

/** root — репозиторий теста, всегда по одному пути: клон seed помнит путь удалённого; made — каким его собрала подготовка. */
let base: string, root: string, made: string, remote: string, seed: string;
// настроек git машины, на которой идёт тест, эталон не читает
const gitEnv = () => ({ GIT_CONFIG_GLOBAL: join(base, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
const sh = (cwd: string, args: string[], env: Record<string, string> = {}, input?: string) => execFileSync("git", args, { cwd, env: { ...process.env, ...gitEnv(), ...env }, encoding: "utf8", stdio: "pipe", ...(input === undefined ? {} : { input }) }).trim();
const tip = () => sh(remote, ["rev-parse", "main"]);
const inBranch = (path: string) => sh(remote, ["show", `main:${path}`]);
/** Коммит в ветку от имени by: файлы — путь и текст, null — убрать. Ответ — коммит. */
function commit(by: string, words: string, files: Record<string, string | null>): string {
  for (const [path, text] of Object.entries(files)) {
    if (text === null) rmSync(join(seed, path));
    else (mkdirSync(dirname(join(seed, path)), { recursive: true }), writeFileSync(join(seed, path), text));
  }
  const who = { GIT_AUTHOR_NAME: by, GIT_AUTHOR_EMAIL: by, GIT_COMMITTER_NAME: by, GIT_COMMITTER_EMAIL: by };
  sh(seed, ["add", "-A"]);
  sh(seed, ["commit", "-q", "-m", words], who);
  sh(seed, ["push", "-q", "origin", "HEAD:main"]);
  return sh(seed, ["rev-parse", "HEAD"]);
}

/** Вся история разом — одним процессом git (fast-import) прямо в удалённый репозиторий: коммит от имени by, файлы — путь и текст, null — убрать; onto — поверх нынешней ветки. Ответ — коммиты ветки по порядку. */
function history(steps: [by: string, words: string, files: Record<string, string | null>][], onto = false): string[] {
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const stream = steps.map(([by, words, files], n) => [
    `commit refs/heads/main\nmark :${n + 1}\nauthor ${by} <${by}> ${1_800_000_000 + n} +0000\ncommitter ${by} <${by}> ${1_800_000_000 + n} +0000\n${data(words)}`,
    n ? `from :${n}\n` : onto ? "from refs/heads/main^0\n" : "",
    ...Object.entries(files).map(([path, text]) => (text === null ? `D ${path}\n` : `M 100644 inline ${path}\n${data(text)}`)),
  ].join("")).join("");
  sh(remote, ["fast-import", "--quiet"], {}, stream);
  return sh(remote, ["rev-list", "--reverse", "main"]).split("\n");
}

/** История ветки эталонов: начало; порт изменён словом человека; предложена замена порта; порт назван нарушенным; запись убрана. */
let c: { start: string; word: string; offer: string; broken: string; gone: string };
const PORT_8800 = PORTS.replace("порт 8799", "порт 8800");
const OFFERED = PORT_8800.replace("\n\n## Прод", "\n\n## 🟡 Порт стенда из настроек {#port-env instead=port}\nпорт называет переменная PORT\n\n## Прод");
const BROKEN = OFFERED.replace("{#port held=code}\n", "{#port held=code}\nнарушена: в коде порт 8801\n");

// историю ветки эталонов строит подготовка файла один раз и четырьмя процессами git: создать удалённый, вся история одним потоком,
// клон, номера коммитов; тесту она возвращается копией папки, без git. На Windows процесс git под нагрузкой соседних файлов стоит
// до полусекунды: два десятка процессов (add, commit, push, rev-parse на каждый коммит) не укладывались в предел подготовки 10 с
beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-memory-")));
  root = join(base, "world");
  made = join(base, "made");
  remote = join(root, "remote.git");
  seed = join(root, "seed");
  mkdirSync(root);
  writeFileSync(join(base, "gitconfig"), "");
  sh(root, ["init", "-q", "--bare", "-b", "main", remote]);
  const [start, word, offer, broken, gone] = history([
    ["seed", "начало", { "fleet/memory/queue.md": record("queue", [], "На флот выкладывает только CI."), "site/memory/ports.md": PORTS, "site/memory/ui/plan.md": PLAN, "site/memory/old.md": record("old", [], "Старое.") }],
    ["design@laptop", `design@laptop: ports\n\nСлово человека: ${YURI}\n> порт стенда теперь 8800\nСказано: lead@laptop, сообщение m-7`, { "site/memory/ports.md": PORT_8800 }],
    ["a@laptop", "a@laptop: ports", { "site/memory/ports.md": OFFERED }],
    ["check@laptop", "check@laptop: ports", { "site/memory/ports.md": BROKEN }],
    ["a@laptop", "a@laptop: old", { "site/memory/old.md": null }],
  ]) as [string, string, string, string, string];
  c = { start, word, offer, broken, gone };
  sh(root, ["clone", "-q", remote, seed]);
  cpSync(root, made, { recursive: true });
});
beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  cpSync(made, root, { recursive: true });
  for (const [k, v] of Object.entries(gitEnv())) vi.stubEnv(k, v);
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

/** Машина флота без сессий: стенд Host на удалённом репозитории. */
async function machine(): Promise<Stand> {
  const st = await stand({ machine: "laptop", home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), profiles(), docs(), memory({ url: () => remote })], start: false });
  const h = st.services.handlers;
  h["keys.list"] = () => ({ keys: [] });
  h["keys.models"] = () => ({ models: [] });
  h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], system: "factory", repo: `${REPO}/site` }] });
  h["github.token"] = () => ({ token: "t", expires: Number.MAX_SAFE_INTEGER });
  h["repos.get"] = () => ({ repos: [] });
  h["work.dictionary"] = () => ({ kinds: [], places: [], tags: [], asks: [], system: "factory" });
  h["memory.pushed"] = () => ({ sites: [] });
  await st.kernel.start();
  stands.push(st);
  return st;
}
/** Запрос машине о памяти проекта: ответ или отказ словом. */
async function ask<T = any>(st: Stand, type: string, fields: Record<string, unknown> = {}, from = SERVICE): Promise<T> {
  const r = await st.request(type, { to: "@laptop", project: "site", ...fields }, from);
  if (!r.ok) throw Object.assign(new Error(r.why ?? "отказ"), { word: r.error });
  return r.result as T;
}
const say = (st: Stand, says: Record<string, unknown>[], from = SERVICE) => ask<{ commit: string }>(st, "memory.say", { by: YURI, name: "Юрий", says }, from);
/** Последний коммит ветки: автор и слова. */
const last = () => ({ author: sh(remote, ["log", "-1", "--format=%an <%ae>", "main"]), words: sh(remote, ["log", "-1", "--format=%B", "main"]) });
/** Временных копий слова на машине не осталось. */
const noCopies = (st: Stand) => !existsSync(join(st.home, "memory", "says")) || readdirSync(join(st.home, "memory", "says")).length === 0;

describe("машина читает память проекта из клона", () => {
  it("реестр называет записи папки проекта и общей папки флота, секции со знаком — с состояниями, ссылки записей", async () => {
    const st = await machine();
    const book = await ask(st, "memory.book");
    expect(book.commit).toBe(tip());
    expect(book.docs.map((d: any) => [d.id, d.place, d.state, d.shared ?? false])).toEqual([["queue", "", "ok", true], ["ports", "", "ask", false], ["plan", "ui", "ask", false]]);
    // запись: вид, описание, теги, адрес страницы, коммит и время последней правки, сколько коммитов её правили
    expect(book.docs[1]).toMatchObject({ id: "ports", kind: "fact", title: "ports", about: "о чём ports", tags: ["ui"], page: "ports.html", hash: c.broken, rev: 4 });
    expect(book.docs[2]).toMatchObject({ page: "ui/plan.html", hash: c.start, rev: 1 });
    expect(book.docs[1].at).toBe(Number(sh(remote, ["log", "-1", "--format=%at", c.broken])) * 1000);
    // секции: рабочая «Прод» частью не идёт; закреплённая названа нарушенной; ждущая называет, что заменит
    expect(book.parts.map((p: any) => [p.id, p.state])).toEqual([["ports#port", "bad"], ["ports#port-env", "ask"], ["plan#color", "ask"], ["plan#font", "ask"]]);
    expect(book.parts[0]).toMatchObject({ doc: "ports", name: "port", place: "", title: "Порт стенда", text: "Порт стенда\nпорт 8800", held: "code", note: "в коде порт 8801" });
    expect(book.parts[1]).toMatchObject({ instead: "port", text: "Порт стенда из настроек\nпорт называет переменная PORT" });
    expect(book.parts[2]).toMatchObject({ doc: "plan", place: "ui" });
    expect(book.refs).toEqual([{ from: "plan", to: "page/ports" }]);
  });

  it("закреплённая секция несёт имя и слова человека из коммита закрепления; ждущая — кто и когда её предложил", async () => {
    const st = await machine();
    const { parts } = await ask(st, "memory.book");
    const at = (commit: string) => Number(sh(remote, ["log", "-1", "--format=%at", commit])) * 1000;
    // слова секции последним менял коммит со словом человека: строка «нарушена» после него слов не меняет
    expect(parts[0].src).toEqual({ who: YURI, at: at(c.word), words: "порт стенда теперь 8800", said: { session: "lead@laptop", id: "m-7" }, session: "design@laptop" });
    expect(parts[1].src).toEqual({ who: "a@laptop", at: at(c.offer), session: "a@laptop" });
    expect(parts[2].src).toEqual({ who: "seed", at: at(c.start) });
  });

  it("реестр читает нынешнюю ветку: коммит, положенный после первого ответа, виден во втором", async () => {
    const st = await machine();
    expect((await ask(st, "memory.book")).docs).toHaveLength(3);
    const next = commit("a@laptop", "a@laptop: stand", { "site/memory/stand.md": record("stand", [], "Стенд на машине s1.") });
    const book = await ask(st, "memory.book");
    expect(book.commit).toBe(next);
    expect(book.docs.map((d: any) => d.id)).toContain("stand");
  });

  it("журнал записи — история git её файла: положена, закреплено словом человека с его словами, предложена секция, названо нарушенным", async () => {
    const st = await machine();
    const { log, commit: at, more } = await ask(st, "memory.log", { record: "ports" });
    expect(at).toBe(tip());
    expect(more).toBeUndefined();
    expect(log.map((l: any) => [l.what, l.who, l.part ?? null, l.text])).toEqual([
      ["check", "check@laptop", "ports#port", "в коде порт 8801"],
      ["offer", "a@laptop", "ports#port-env", "Порт стенда из настроек"],
      ["yes", YURI, "ports#port", "Порт стенда"],
      ["drew", "seed", null, "начало"],
    ]);
    expect(log[2]).toMatchObject({ id: `${c.word}:ports#port:yes`, doc: "ports", words: "порт стенда теперь 8800", said: { session: "lead@laptop", id: "m-7" }, session: "design@laptop" });
    expect(log[0].words).toBeUndefined();
  });

  it("журнал проекта и места: убранная запись, общая папка флота; after — только то, что новее названного коммита", async () => {
    const st = await machine();
    const all = await ask(st, "memory.log");
    expect(all.log.map((l: any) => [l.what, l.doc, l.shared ?? false])).toEqual([
      ["gone", "old", false], ["check", "ports", false], ["offer", "ports", false], ["yes", "ports", false],
      ["drew", "queue", true], ["drew", "old", false], ["drew", "ports", false], ["offer", "plan", false], ["offer", "plan", false],
    ]);
    expect((await ask(st, "memory.log", { place: "ui" })).log.map((l: any) => l.part)).toEqual(["plan#color", "plan#font"]);
    expect((await ask(st, "memory.log", { shared: true })).log.map((l: any) => l.doc)).toEqual(["queue"]);
    const fresh = await ask(st, "memory.log", { after: c.offer });
    expect(fresh.log.map((l: any) => l.what)).toEqual(["gone", "check"]);
    // after — номер коммита: строка, которую git прочёл бы опцией, до него не доходит (чьё: стоп совета 11 дек. 2026)
    const dir = join(root, "x..origin");
    mkdirSync(dir);
    await expect(ask(st, "memory.log", { after: `--output=${join(root, "x")}` })).rejects.toMatchObject({ word: "bad_input" });
    expect(readdirSync(dir)).toEqual([]);
    await expect(ask(st, "memory.log", { after: c.offer.slice(0, 12) })).rejects.toMatchObject({ word: "bad_input" });
    // имя записи и место из папки памяти проекта не выводят: отказ словом, а не ошибка git
    // и шаблоном путей git не читаются: «*» вместо имени журнал всех записей не отдаёт; пустое имя — не «все» (чьё: находка совета 11 дек. 2026)
    for (const bad of [{ record: "../../fleet/memory/queue" }, { record: ".." }, { place: "../../fleet/memory" }, { place: "ui/../.." }, { place: "ui\\.." }, { record: "*" }, { record: "por?s" }, { record: "[op]orts" }, { record: "" }, { place: "u*" }, { place: "" }])
      await expect(ask(st, "memory.log", bad), JSON.stringify(bad)).rejects.toMatchObject({ word: "bad_input" });
  });

  // чьё: замечание совета 11 дек. 2026 — с after число «ещё» считалось по странице ответа и всегда было нулём
  it("журнал длиннее страницы: more называет, сколько коммитов постарше не вошло, — и с after тоже", async () => {
    const st = await machine();
    // 130 коммитов одной записи — одним процессом git
    const text = (n: number) => record("long", [], `правка ${n}`), data = (t: string) => `data ${Buffer.byteLength(t)}\n${t}\n`;
    const stream = Array.from({ length: 130 }, (_, n) => `commit refs/heads/main\ncommitter a@laptop <a@laptop> ${1_800_000_000 + n} +0000\n${data(`a@laptop: правка ${n}`)}${n ? "" : "from refs/heads/main^0\n"}M 100644 inline site/memory/long.md\n${data(text(n))}`).join("");
    execFileSync("git", ["fast-import", "--quiet"], { cwd: remote, input: stream, stdio: ["pipe", "pipe", "pipe"] });
    const whole = await ask(st, "memory.log", { record: "long" });
    expect([whole.log.length, whole.more]).toEqual([100, 30]);
    const fresh = await ask(st, "memory.log", { after: c.gone });
    expect([fresh.log.length, fresh.more]).toEqual([100, 30]);
    // всё новое вошло в страницу — more нет
    expect((await ask(st, "memory.log", { after: sh(remote, ["rev-parse", "main~5"]) })).more).toBeUndefined();
  });

  // чьё: находка совета 11 дек. 2026 — реестр читал тексты всех прежних версий каждой записи со знаком
  it("реестр на длинной истории записи читает прежние версии, пока ищет коммит секции, — не всю историю", async () => {
    const st = await machine();
    // 40 коммитов одной записи: рабочая строка меняется в каждом, закреплённая секция — один раз, в коммите 30
    const text = (n: number) => record("long", [], `## 🔒 Правило {#rule}\nслова ${n < 30 ? 1 : 2}\n\n## Ход\nправка ${n}`), data = (t: string) => `data ${Buffer.byteLength(t)}\n${t}\n`;
    const stream = Array.from({ length: 40 }, (_, n) => `commit refs/heads/main\ncommitter a@laptop <a@laptop> ${1_800_000_000 + n} +0000\n${data(`a@laptop: правка ${n}`)}${n ? "" : "from refs/heads/main^0\n"}M 100644 inline site/memory/long.md\n${data(text(n))}`).join("");
    execFileSync("git", ["fast-import", "--quiet"], { cwd: remote, input: stream, stdio: ["pipe", "pipe", "pipe"] });
    vi.mocked(textsAt).mockClear();
    const book = await ask(st, "memory.book");
    expect(book.docs.find((d: any) => d.id === "long")).toMatchObject({ rev: 40, hash: tip() });
    // коммит секции — тот, где её слова стали нынешними: десятый от конца
    expect(book.parts.find((p: any) => p.id === "long#rule").src.at).toBe((1_800_000_000 + 30) * 1000);
    // версии читаются порциями 1, 2, 4, 8: версия с прежними словами — в четвёртой; остальные 24 не прочитаны
    const read = vi.mocked(textsAt).mock.calls.flatMap((x) => x[1]).filter((at) => at.endsWith(":site/memory/long.md"));
    expect(read).toHaveLength(15);
  });

  // чьё: находка совета 11 дек. 2026 — шаблон исполнялся в потоке Host без предела времени
  it("шаблон с перебором без конца: поиск отвечает отказом в свой предел, Host отвечает дальше", async () => {
    const st = await machine();
    commit("a@laptop", "a@laptop: trap", { "site/memory/trap.md": record("trap", [], `${"a".repeat(64)}!`) });
    const slow = ask(st, "memory.grep", { pattern: "^(a+)+$" });
    const refused = expect(slow).rejects.toMatchObject({ word: "bad_pattern" });
    await st.clock.due(2_000);
    await refused;
    expect((await ask(st, "memory.grep", { pattern: "синий", mode: "docs" })).found).toEqual([{ doc: "plan", place: "ui", title: "plan", hits: 1 }]);
  });

  it("поиск по тексту записей: строки с номерами, режим docs — только записи; негодный шаблон — отказ словом", async () => {
    const st = await machine();
    const lines = await ask(st, "memory.grep", { pattern: "ПОРТ 44|синий|только ci" });
    expect(lines.found).toEqual([
      { doc: "queue", place: "", title: "queue", hits: 1, lines: [[7, "На флот выкладывает только CI."]], shared: true },
      { doc: "ports", place: "", title: "ports", hits: 1, lines: [[15, "порт 443"]] },
      { doc: "plan", place: "ui", title: "plan", hits: 1, lines: [[10, "синий"]] },
    ]);
    expect((await ask(st, "memory.grep", { pattern: "порт", mode: "docs" })).found).toEqual([{ doc: "ports", place: "", title: "ports", hits: 6 }, { doc: "plan", place: "ui", title: "plan", hits: 1 }]);
    await expect(ask(st, "memory.grep", { pattern: "(" })).rejects.toMatchObject({ word: "bad_pattern" });
  });

  it("«что получит сессия»: память целиком для названных тегов — закреплённое дословно и индекс; запись чужого тега не идёт", async () => {
    const st = await machine();
    commit("a@laptop", "a@laptop: bills", { "site/memory/bills.md": record("bills", ["money"], "Счета приходят письмом.") });
    const ui = await ask(st, "memory.text", { tags: ["ui"] });
    expect(ui.commit).toBe(tip());
    expect(ui.text).toContain("# Память проекта «site»");
    expect(ui.text).toContain("### Порт стенда (запись site/memory/ports.md)\nнарушена: в коде порт 8801\nпорт 8800");
    expect(ui.text).toContain("- site/memory/ui/plan.md — plan: о чём plan");
    expect(ui.text).toContain("- fleet/memory/queue.md — queue: о чём queue");
    expect(ui.text).not.toContain("bills");
    expect((await ask(st, "memory.text")).text).toContain("- site/memory/bills.md — bills: о чём bills");
  });

  it("реестр проекта в сотню записей — один проход истории: записи и секции все, время ответа на тёплом клоне — в выводе", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 100; i++) files[`site/memory/area${i % 10}/note-${i}.md`] = record(`note-${i}`, ["ui"], `Текст записи ${i}.\n\n## 🔒 Правило ${i} {#rule}\nправило ${i} действует\n\n## 🟡 Предложение ${i} {#idea}\nпредложение ${i}\n\n## Рабочее\n${"строка рабочего текста\n".repeat(40)}`);
    // сотня записей и у каждой ещё четыре правки рабочего текста — пять коммитов одним процессом git: двадцать процессов на Windows
    // подводили тест к его пределу (18,8 с из 20)
    history([
      ["seed", `seed: сотня\n\nСлово человека: ${YURI}\n> закрепи`, files],
      ...[1, 2, 3, 4].map((n): [string, string, Record<string, string>] => ["a@laptop", `a@laptop: правка ${n}`, Object.fromEntries(Object.entries(files).map(([p, t]) => [p, `${t}правка ${n}\n`]))]),
    ], true);
    const st = await machine();
    await ask(st, "memory.book");
    const t0 = performance.now();
    const book = await ask(st, "memory.book");
    const ms = Math.round(performance.now() - t0);
    process.stderr.write(`\nреестр: ${book.docs.length} записей, ${book.parts.length} секций со знаком, тёплый клон — ${ms} мс\n`);
    expect(book.docs).toHaveLength(103);
    expect(book.parts).toHaveLength(204);
    expect(book.parts.find((p: any) => p.id === "note-7#rule").src).toMatchObject({ who: YURI, words: "закрепи" });
    expect(book.docs.find((d: any) => d.id === "note-7")).toMatchObject({ rev: 5, place: "area7" });
  }, 60_000);
});

describe("слово человека с устройства — коммит от его имени", () => {
  it("«да» секции: знак 🟡 → 🔒 одним коммитом с автором-человеком и его словами; службе — сигнал о коммите с исходом", async () => {
    const st = await machine(), was = tip();
    const { commit: made } = await say(st, [{ record: "plan", section: "color", word: "yes" }]);
    expect(made).toBe(tip());
    expect(sh(remote, ["rev-list", "--count", `${was}..main`])).toBe("1");
    expect(inBranch("site/memory/ui/plan.md")).toBe(PLAN.replace("## 🟡 Цвет", "## 🔒 Цвет").trim());
    expect(last()).toEqual({ author: "Юрий <yuri@example.com>", words: `${YURI}: plan\n\nСлово человека: ${YURI}\n> да: запись plan, «Цвет»` });
    expect(st.services.of("memory.pushed")).toHaveLength(1);
    expect(st.services.of("memory.pushed")[0]).toMatchObject({ repo: REPO, commit: made, base: was, project: "site", by: YURI, word: { who: YURI }, paths: ["site/memory/ui/plan.md"], records: [], fixed: [{ path: "site/memory/ui/plan.md", name: "color", title: "Цвет" }], dropped: [] });
    // реестр следом: секция закреплена словом этого человека
    const part = (await ask(st, "memory.book")).parts.find((p: any) => p.id === "plan#color");
    expect(part).toMatchObject({ state: "none", src: { who: YURI, words: "да: запись plan, «Цвет»" } });
    expect(noCopies(st)).toBe(true);
  });

  it("«да» записи без секции — все её ждущие секции разом, один коммит", async () => {
    const st = await machine(), was = tip();
    await say(st, [{ record: "plan", word: "yes" }]);
    expect(sh(remote, ["rev-list", "--count", `${was}..main`])).toBe("1");
    expect(inBranch("site/memory/ui/plan.md")).toBe(PLAN.replaceAll("## 🟡", "## 🔒").trim());
    expect(last().words).toContain("> да: запись plan, «Цвет», «Шрифт»");
  });

  it("«да» секции с instead: прежняя закреплённая убрана тем же коммитом, новая закреплена и instead не несёт", async () => {
    const st = await machine(), was = tip();
    await say(st, [{ record: "ports", section: "port-env", word: "yes" }]);
    expect(sh(remote, ["rev-list", "--count", `${was}..main`])).toBe("1");
    expect(inBranch("site/memory/ports.md")).toBe(record("ports", ["ui"], "## 🔒 Порт стенда из настроек {#port-env}\nпорт называет переменная PORT\n\n## Прод\nпорт 443").trim());
    expect(st.services.of("memory.pushed")[0]).toMatchObject({ fixed: [{ name: "port-env" }], dropped: [{ name: "port" }] });
  });

  it("«снять»: ждущая секция убрана из записи; два слова о двух секциях одной записи — один коммит", async () => {
    const st = await machine(), was = tip();
    await say(st, [{ record: "plan", section: "font", word: "drop" }, { record: "plan", section: "color", word: "yes" }]);
    expect(sh(remote, ["rev-list", "--count", `${was}..main`])).toBe("1");
    expect(inBranch("site/memory/ui/plan.md")).toBe(record("plan", ["ui"], "Порты — в записи [порты](page/ports).\n\n## 🔒 Цвет {#color}\nсиний").trim());
    expect(last().words).toContain("> снять: запись plan, «Шрифт»\n> да: запись plan, «Цвет»");
  });

  // чьё: приёмка сессии дизайна 11 дек. — «Закрепление, замена и снятие секции — всегда коммит со словом человека»: экран предлагал
  // «Снять» у закреплённого, а слово с устройства снять не умело
  it("«снять» закреплённой секции: она снова рабочая — знак и «нарушена» ушли, текст цел; коммит от имени человека, службе секция названа снятой, в журнале — «снято»", async () => {
    const st = await machine(), was = tip();
    const { commit: made } = await say(st, [{ record: "ports", section: "port", word: "drop" }]);
    expect(sh(remote, ["rev-list", "--count", `${was}..main`])).toBe("1");
    expect(inBranch("site/memory/ports.md")).toBe(record("ports", ["ui"], "## Порт стенда {#port}\nпорт 8800\n\n## 🟡 Порт стенда из настроек {#port-env}\nпорт называет переменная PORT\n\n## Прод\nпорт 443").trim());
    expect(last()).toEqual({ author: "Юрий <yuri@example.com>", words: `${YURI}: ports\n\nСлово человека: ${YURI}\n> снять: запись ports, «Порт стенда»` });
    expect(st.services.of("memory.pushed")[0]).toMatchObject({ commit: made, by: YURI, word: { who: YURI }, records: [], fixed: [], dropped: [{ path: "site/memory/ports.md", name: "port", title: "Порт стенда" }] });
    // реестр: закреплённой секции больше нет, предложение ждёт слова; журнал записи называет снятие и человека
    const parts = (await ask(st, "memory.book")).parts.filter((p: any) => p.doc === "ports");
    expect(parts.map((p: any) => [p.id, p.state])).toEqual([["ports#port-env", "ask"]]);
    expect((await ask(st, "memory.log", { record: "ports" })).log[0]).toMatchObject({ what: "drop", who: YURI, part: "ports#port", text: "Порт стенда" });
    expect(noCopies(st)).toBe(true);
  });

  it("слово о записи целиком: «да» закрепляет её (fixed: whole в шапке), «снять» отпускает — по коммиту от имени человека; повтор и слово о секции вместе с «целиком» — отказ", async () => {
    const st = await machine(), was = tip();
    await say(st, [{ record: "plan", whole: true, word: "yes" }]);
    expect(inBranch("site/memory/ui/plan.md")).toBe(PLAN.replace("tags: [ui]\n---", "tags: [ui]\nfixed: whole\n---").trim());
    expect(last().words).toBe(`${YURI}: plan\n\nСлово человека: ${YURI}\n> целиком — да: запись plan`);
    expect(st.services.of("memory.pushed")[0]).toMatchObject({ by: YURI, fixed: [{ path: "site/memory/ui/plan.md", name: "" }] });
    // реестр: запись — одна часть «целиком»; замок экрана читает её
    expect((await ask(st, "memory.book")).parts.filter((p: any) => p.doc === "plan")).toMatchObject([{ id: "plan", whole: true, state: "none" }]);
    await expect(say(st, [{ record: "plan", whole: true, word: "yes" }])).rejects.toMatchObject({ word: "no_part" });
    await say(st, [{ record: "plan", whole: true, word: "drop" }]);
    expect(inBranch("site/memory/ui/plan.md")).toBe(PLAN.trim());
    expect(last().words).toContain("> целиком — снять: запись plan");
    expect(sh(remote, ["rev-list", "--count", `${was}..main`])).toBe("2");
    await expect(say(st, [{ record: "plan", whole: true, section: "color", word: "yes" }])).rejects.toMatchObject({ word: "bad_input" });
  });

  // чьё: стоп совета 11 дек. 2026 — кто достаёт до машины, читал память любого проекта флота
  it("чтение памяти от сессии и от устройства напрямую — отказ словом: машина отдаёт её только службе", async () => {
    const st = await machine();
    const asks: [string, Record<string, unknown>][] = [["memory.book", {}], ["memory.log", {}], ["memory.grep", { pattern: "порт" }], ["memory.text", {}]];
    for (const from of ["a@laptop", PULT, ".docs"]) for (const [type, fields] of asks) await expect(ask(st, type, fields, from), `${type} от ${from}`).rejects.toMatchObject({ word: "forbidden" });
    for (const [type, fields] of asks) expect(await ask(st, type, fields), type).toBeTruthy();
  });

  it("слово от сессии и от устройства напрямую — отказ словом: машина принимает его только от службы; в ветке ничего", async () => {
    const st = await machine(), was = tip();
    for (const from of ["a@laptop", PULT, ".docs"]) await expect(say(st, [{ record: "plan", section: "color", word: "yes" }], from)).rejects.toMatchObject({ word: "no_word" });
    expect(tip()).toBe(was);
    expect(st.services.of("memory.pushed")).toHaveLength(0);
  });

  it("слово о секции, которой уже нет, и о записи, которой нет, — отказ словом; коммита нет, временной копии не осталось", async () => {
    const st = await machine();
    // секцию убрали, пока человек смотрел на экран
    commit("a@laptop", "a@laptop: plan", { "site/memory/ui/plan.md": PLAN.replace("\n\n## 🟡 Шрифт {#font}\nкрупный", "") });
    const was = tip();
    await expect(say(st, [{ record: "plan", section: "color", word: "yes" }, { record: "plan", section: "font", word: "yes" }])).rejects.toMatchObject({ word: "no_part", message: expect.stringContaining("секции font в записи plan уже нет") });
    // закреплённой секции «да» сказать не о чем: её можно только снять
    await expect(say(st, [{ record: "ports", section: "port", word: "yes" }])).rejects.toMatchObject({ word: "no_part" });
    await expect(say(st, [{ record: "nope", word: "yes" }])).rejects.toMatchObject({ word: "no_doc" });
    expect(tip()).toBe(was);
    expect(noCopies(st)).toBe(true);
  });
});
