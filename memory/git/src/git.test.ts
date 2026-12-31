// Эталоны пакета git — на настоящем git: удалённый репозиторий-папка и два клона «машин», у каждого рабочая копия.
// Этот мир git собирается командами один раз на файл; каждому тесту он возвращается копией папки, без процессов git:
// на Windows процесс git стоит сотни миллисекунд, а подготовка — три десятка процессов.
// чьё: код (дизайн «память проекта — папка в git», разделы «Рабочая копия» и «Запись сессии»), если у теста не названо иное.
// Запись сессии держат два рода тестов. «Видимое» — что увидят ветка, файлы копии и автор: переживает любую перепись. «Устройство» — чем это
// сделано сейчас (команды git, отложенный коммит копии, пауза сведения): стоит отдельной группой в конце и уходит вместе с этим кодом.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memoryChanged } from "@memory/core";
import { addCopy, changed, clone, fetch, type Copy, GitError, head, judged, message, texts, type Writing, readCopy, receive, removeCopy, unsent, waiting, write, replaced } from "./index.ts";
import { runner } from "./run.ts";

// настроек git машины, на которой идёт тест, эталон не читает: общие — файл в папке теста
let ENV: Record<string, string>;
const SEED = { GIT_AUTHOR_NAME: "seed", GIT_AUTHOR_EMAIL: "seed@test", GIT_COMMITTER_NAME: "seed", GIT_COMMITTER_EMAIL: "seed@test" };
const NOTE = "memory/code/ports.md";
const record = (name: string, body: string) => `---\nname: ${name}\ndescription: о чём ${name}\ntype: fact\ntags: []\n---\n${body}`;
const PORTS = record("ports", "## Стенд\nпорт 8080\n\n## Прод\nпорт 443\n");
const yes = () => ({ ok: true });
const recv = async (c: Copy) => (await fetch(c), receive(c));
const MARKS = /^<{7} /m;
/** Проверка, какой её ставит Host: текст с метками несведённой правки в ветку не идёт. */
const clean = (w: Writing) => ({ ok: !w.folders.some((f) => f.now.some((e) => MARKS.test(e.text))) });

/** root — мир теста, всегда по одному пути: клоны и копии помнят пути друг друга; made — мир, каким его собрала подготовка. */
let base: string, root: string, made: string, remote: string, a: Copy, b: Copy;
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: { ...process.env, ...ENV, ...SEED }, encoding: "utf8", stdio: "pipe" }).trim();
const put = (c: Copy, path: string, text: string) => { mkdirSync(join(c.dir, path, ".."), { recursive: true }); writeFileSync(join(c.dir, path), text); };
const get = (c: Copy, path: string) => readFileSync(join(c.dir, path), "utf8");
/** Вершина ветки — файлом ссылки, без процесса git. */
const remoteTip = () => readFileSync(join(remote, "refs/heads/main"), "utf8").trim();
const remoteFile = (path: string) => sh(remote, "show", `main:${path}`);

async function machine(name: string, roots = [""]): Promise<Copy> {
  const c: Copy = { url: remote, branch: "main", clone: join(root, name, "clone"), env: ENV, limit: 30_000, dir: join(root, name, "copy"), roots, author: { name, email: `${name}@test` } };
  await clone(c);
  await addCopy(c);
  return c;
}

beforeAll(async () => {
  base = mkdtempSync(join(tmpdir(), "memory-git-"));
  root = join(base, "world");
  made = join(base, "made");
  mkdirSync(root);
  remote = join(root, "remote.git");
  // без того, чего миру не нужно: фоновой уборки репозитория после каждой команды и образцов хуков в каждом клоне (папка hooks есть)
  mkdirSync(join(base, "template/hooks"), { recursive: true });
  writeFileSync(join(root, "gitconfig"), `[maintenance]\n\tauto = false\n[receive]\n\tautogc = false\n[init]\n\ttemplateDir = ${JSON.stringify(join(base, "template"))}\n`);
  ENV = { GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  sh(root, "init", "-q", "--bare", "-b", "main", remote);
  const seed = join(root, "seed");
  sh(root, "clone", "-q", remote, seed);
  mkdirSync(join(seed, "memory/code"), { recursive: true });
  writeFileSync(join(seed, NOTE), PORTS);
  writeFileSync(join(seed, "CLAUDE.md"), "Инструкции проекта\n");
  // тот же репозиторий несёт папки памяти трёх проектов
  for (const p of ["sbdev", "shared", "other"]) {
    mkdirSync(join(seed, p, "memory"), { recursive: true });
    writeFileSync(join(seed, p, "memory/rule.md"), record("rule", `правило ${p}\n`));
  }
  sh(seed, "add", "-A");
  sh(seed, "commit", "-q", "-m", "начало");
  sh(seed, "push", "-q", "origin", "HEAD:main");
  a = await machine("a");
  b = await machine("b");
  cpSync(root, made, { recursive: true });
});
beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  cpSync(made, root, { recursive: true });
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

it("ветку в клон получил вызывающий: копии этого клона берут правки без своего получения", async () => {
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("sent");
  // вторая копия того же клона, что у b: получение ветки одно — их два
  const b2: Copy = { ...b, dir: join(root, "b", "copy2") };
  await addCopy(b2);
  const tip = await fetch(b);
  expect(tip).toBe(remoteTip());
  // адрес репозитория больше не отвечает: копии берут то, что уже в клоне
  const off = { url: join(root, "нет"), env: { ...ENV, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${join(root, "нет")}.insteadOf`, GIT_CONFIG_VALUE_0: remote } };
  expect(await receive({ ...b, ...off }, undefined)).toEqual({ at: tip });
  expect(await receive({ ...b2, ...off }, undefined)).toEqual({ at: tip });
  expect(get(b2, "memory/code/stand.md")).toContain("адрес стенда");
  await expect(recv({ ...b, ...off })).rejects.toThrow("git fetch");
});

// видимое · чьё: факт — история флота 12–16 дек.: 6 раз «запись копии в ветку не прошла — git rebase: error: cannot rebase: You have unstaged changes»
it("правка посреди записи не теряется: следующая запись доносит её в ветку, чужая правка другого места цела", async () => {
  const line = (text: string) => PORTS.replace("порт 8080", text);
  put(b, NOTE, PORTS.replace("порт 443", "порт 8443"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  put(a, NOTE, line("порт 1"));
  // сессия правит ту же строку ещё раз, пока её запись идёт
  await write(a, { message: () => (put(a, NOTE, line("порт 2")), "запись a"), judge: yes });
  expect(get(a, NOTE)).toContain("порт 2");
  expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("sent");
  expect(remoteFile(NOTE)).toContain("порт 2");
  expect(remoteFile(NOTE)).toContain("порт 8443");
  expect(get(a, NOTE)).toContain("порт 8443");
  expect(get(a, NOTE)).not.toMatch(MARKS);
});

// видимое · чьё: закреплённая секция «Работает как память Claude» — «коммит делает машина», «всё, что в ней изменилось, — её запись»
it("запись копии A после получения видна в копии B другого клона", async () => {
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  put(a, "skills/report/SKILL.md", record("report", "порядок отчёта\n"));
  put(a, "notes.txt", "вне раскладки\n");
  const sent = await write(a, { message: () => "запись a", judge: yes });
  expect(sent.state).toBe("sent");
  expect(remoteTip()).toBe((sent as { commit: string }).commit);
  expect(sh(remote, "log", "-1", "--format=%an: %s", "main")).toBe("a: запись a");

  const got = await recv(b);
  expect(got).toEqual({ at: remoteTip() });
  expect(get(b, "memory/code/stand.md")).toContain("адрес стенда");
  const [f] = await readCopy(b);
  expect(f!.root).toBe("");
  expect(f!.records.map((e) => e.path).sort()).toEqual([NOTE, "memory/code/stand.md"]);
  expect(f!.skills.map((e) => e.path)).toEqual(["skills/report/SKILL.md"]);
  expect(f!.instructions).toEqual([{ path: "CLAUDE.md", text: "Инструкции проекта\n" }]);
  // повторная запись без правок — отправлять нечего
  expect(await write(a, { message: () => "пусто", judge: yes })).toEqual({ state: "clean" });
  await removeCopy(b);
  expect(existsSync(b.dir)).toBe(false);
  expect(sh(b.clone, "worktree", "list").split("\n")).toHaveLength(1);
});

// видимое · чьё: слово code-chief 23 дек. — неотправленная правка не пропадает вместе с копией
// видимое · чьё: журнал прода 23 дек. — git add: «unable to stat …/d-mirror.md.tmp.3569569.bdf8ba19663c», запись ушла только со следующей
it("временный файл программы модели рядом с записью: запись ушла без него, неушедшего нет, копию он убрать не мешает — и в клоне прежней сборки", async () => {
  rmSync(join(a.clone, ".git/info"), { recursive: true, force: true });
  expect(await clone(a)).toBe(false);
  const temp = "memory/code/stand.md.tmp.3569569.bdf8ba19663c";
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  put(a, temp, "недописан");
  expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("sent");
  expect(sh(remote, "ls-tree", "-r", "--name-only", "main").split("\n")).toContain("memory/code/stand.md");
  expect(sh(remote, "ls-tree", "-r", "--name-only", "main")).not.toContain(".tmp.");
  expect(get(a, temp)).toBe("недописан");
  expect(await waiting(a)).toEqual([]);
  expect(await removeCopy(a)).toBeUndefined();
});

it("копия с неотправленной правкой не сносится: отложена рядом, названы её папка и файлы", async () => {
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  const aside = await removeCopy(a);
  expect(aside!.files).toEqual(["memory/code/stand.md"]);
  expect(existsSync(a.dir)).toBe(false);
  expect(readFileSync(join(aside!.dir, "memory/code/stand.md"), "utf8")).toContain("адрес стенда");
});

// чьё: проба 24 дек. 2026 — в копии без файлов запись видела их удаление, и ветка теряла папки всех проектов
it("копия оборвана на полпути: её папки нет, пока она не целая; следующая попытка её заводит, правок в ней нет", async () => {
  const c = { ...a, dir: join(root, "a", "next"), roots: ["sbdev", "shared"] }, stop = new AbortController(), had = remoteTip();
  sh(c.clone, "worktree", "add", "--no-checkout", "--detach", `${c.dir}.new`, "origin/main");
  sh(c.clone, "worktree", "lock", `${c.dir}.new`);
  await expect(addCopy({ ...c, ran: (op) => { if (op === "git sparse-checkout") throw new Error("обрыв"); } })).rejects.toThrow("обрыв");
  expect([existsSync(c.dir), existsSync(`${c.dir}.new`)]).toEqual([false, false]);
  // остановка, пришедшая посреди сборки, её не обрывает
  await addCopy({ ...c, ran: (op) => void (op === "git worktree" && stop.abort()) }, stop.signal);
  expect(existsSync(`${c.dir}.new`)).toBe(false);
  expect(await write(c, { message: () => "пусто", judge: yes })).toEqual({ state: "clean" });
  expect(remoteTip()).toBe(had);
});

// чьё: взгляд code-trim-coder-2, 24 дек. (w1412): move в готовую папку кладёт копию внутрь неё с кодом 0
it("папка копии уже стоит: второй отказано, первая цела, рядом ничего не осталось", async () => {
  const c = { ...a, dir: join(root, "a", "twice"), roots: [""] };
  await addCopy(c);
  await expect(addCopy(c)).rejects.toThrow(GitError);
  expect([existsSync(`${c.dir}.new`), existsSync(join(c.dir, "twice.new"))]).toEqual([false, false]);
  expect(await write(c, { message: () => "пусто", judge: yes })).toEqual({ state: "clean" });
});

// видимое · чьё: слово code-chief 23 дек. о потерянной правке; компьютер уничтожают вместе с копией, сессия продолжает на новом
it("правка, которой в ветке нет, встаёт в копии другого клона: новый, поправленный и убранный файл, картинка сайта; ветка за это время ушла вперёд", async () => {
  const c = await machine("c", ["sbdev", "shared"]), pic = Buffer.from([0x89, 0x50, 0, 0xff, 0x0a, 0x0d, 0]);
  expect(await unsent(c)).toBeUndefined();
  put(c, "sbdev/memory/новая запись.md", record("new", "текст\n"));
  put(c, "sbdev/memory/rule.md", record("rule", "правило sbdev, новое\n"));
  rmSync(join(c.dir, "shared/memory/rule.md"));
  mkdirSync(join(c.dir, "sbdev/sites/x"), { recursive: true });
  writeFileSync(join(c.dir, "sbdev/sites/x/pic.png"), pic);
  const left = await unsent(c);
  put(b, "sbdev/memory/other.md", record("other", "чужое\n"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");

  const d: Copy = { ...c, clone: join(root, "d", "clone"), dir: join(root, "d", "copy") };
  await clone(d);
  await addCopy(d, undefined, left);
  expect(get(d, "sbdev/memory/новая запись.md")).toContain("текст");
  expect(existsSync(join(d.dir, "shared/memory/rule.md"))).toBe(false);
  expect(readFileSync(join(d.dir, "sbdev/sites/x/pic.png"))).toEqual(pic);
  expect((await write(d, { message: () => "запись d", judge: yes })).state).toBe("sent");
  expect(remoteFile("sbdev/memory/rule.md")).toContain("правило sbdev, новое");
  expect(remoteFile("sbdev/memory/other.md")).toContain("чужое");
  expect(sh(remote, "ls-tree", "-r", "--name-only", "main", "shared")).toBe("");
});

// видимое · чьё: тот же случай — в точке сессии заплатка есть, только когда есть что везти: пустую git на новом компьютере не поставит
it("запись не ушла из-за сбоя, и автор вернул файлу прежний текст: неотправленного нет", async () => {
  put(a, NOTE, PORTS.replace("порт 443", "порт 8443"));
  await expect(write({ ...a, env: { ...ENV, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.${join(root, "нет")}.insteadOf`, GIT_CONFIG_VALUE_0: remote } }, { message: () => "запись a", judge: yes })).rejects.toThrow("git fetch");
  expect(await waiting(a)).toEqual([NOTE]);
  put(a, NOTE, PORTS);
  expect([await unsent(a), await waiting(a)]).toEqual([undefined, []]);
});

// видимое · чьё: тот же случай; копия после отправки ждёт на своём коммите, которого у удалённого репозитория нет
it("правка поверх отправленной, пока копия не взяла ветку: другой клон ставит её; спор о той же строке — автору метками, текст цел", async () => {
  const line = (text: string) => PORTS.replace("порт 8080", text);
  put(b, NOTE, PORTS.replace("порт 443", "порт 8443"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  put(a, NOTE, line("порт 1"));
  expect((await write(a, { message: () => (put(a, NOTE, line("порт 2")), "запись a"), judge: yes })).state).toBe("sent");
  const left = await unsent(a), d: Copy = { ...a, clone: join(root, "d", "clone"), dir: join(root, "d", "copy") };
  await clone(d);
  await addCopy(d, undefined, left);
  expect(get(d, NOTE)).toContain("порт 2");
  expect((await write(d, { message: () => "запись d", judge: clean })).state).toBe("conflict");
  expect(get(d, NOTE)).toMatch(MARKS);
  expect(get(d, NOTE)).toContain("порт 2");
});

// видимое · чьё: та же секция; папки проекта и общая — «Память проекта — одна папка в git»
it("копия с двумя папками: правка в каждой — судья видит обе и путь вне раскладки; папки третьего проекта в копии нет, запись её не меняет", async () => {
  const c = await machine("c", ["sbdev", "shared"]);
  expect(existsSync(join(c.dir, "sbdev/memory/rule.md"))).toBe(true);
  expect(existsSync(join(c.dir, "other"))).toBe(false);
  expect(existsSync(join(c.dir, "CLAUDE.md"))).toBe(false);
  const other = sh(remote, "rev-parse", "main:other"), base = remoteTip();
  put(c, "sbdev/memory/stand.md", record("stand", "адрес стенда\n"));
  put(c, "sbdev/notes.txt", "вне раскладки\n");
  put(c, "shared/memory/rule.md", record("rule", "правило общее\n"));
  rmSync(join(c.dir, "shared/memory/rule.md"));
  put(c, "shared/memory/rules.md", record("rules", "правила общие\n"));
  // положенное мимо своих папок в запись не идёт
  put(c, "other/memory/stray.md", record("stray", "мимо\n"));
  const seen: Writing[] = [];
  const sent = await write(c, { message: () => "две папки", judge: (w) => (seen.push(w), { ok: true }) });
  expect(sent.state).toBe("sent");
  const [w] = seen;
  expect(w!.folders.map((f) => [f.root, f.paths.sort(), f.removed])).toEqual([["sbdev", ["memory/stand.md", "notes.txt"], []], ["shared", ["memory/rule.md", "memory/rules.md"], ["memory/rule.md"]]]);
  expect(w!.folders[0]!.was.map((e) => e.path)).toEqual(["memory/rule.md"]);
  expect(w!.folders[0]!.now.map((e) => e.path)).toEqual(["memory/rule.md", "memory/stand.md"]);
  expect(w!.folders[1]!.now).toEqual([{ path: "memory/rules.md", text: record("rules", "правила общие\n") }]);
  expect(sh(remote, "rev-parse", "main:other")).toBe(other);
  expect(remoteFile("sbdev/notes.txt")).toBe("вне раскладки");

  // чтение и разница — по каждой папке, пути от её корня
  expect((await readCopy(c)).map((f) => [f.root, f.records.map((e) => e.path)])).toEqual([["sbdev", ["memory/rule.md", "memory/stand.md"]], ["shared", ["memory/rules.md"]]]);
  await fetch(b);
  const diff = await changed(b, c.roots, base, remoteTip());
  expect(diff.map((d) => d.root)).toEqual(["sbdev", "shared"]);
  expect(memoryChanged({ ...diff[0]!, writes: true })).toContain("Новая запись: memory/stand.md — stand: о чём stand");
  expect(memoryChanged({ ...diff[1]!, writes: true })).toContain("Новая запись: memory/rules.md — rules: о чём rules");
});

// видимое · чьё: та же секция — «правки в разных местах git сводит сам»; «проверка идёт на машине после сведения с чужими правками и перед отправкой»
it("правки двух копий в разных местах одной записи сведены обе", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  put(b, NOTE, PORTS.replace("порт 443", "порт 8443"));
  expect((await write(a, { message: () => "стенд", judge: yes })).state).toBe("sent");
  const seen: Writing[] = [];
  expect((await write(b, { message: () => "прод", judge: (w) => (seen.push(w), { ok: true }) })).state).toBe("sent");
  expect(remoteFile(NOTE)).toContain("порт 9090");
  expect(remoteFile(NOTE)).toContain("порт 8443");
  // судья видел ветку с правкой A и итог после сведения — с обеими
  const [f] = seen[0]!.folders;
  expect(f!.was.find((e) => e.path === NOTE)!.text).toBe(PORTS.replace("порт 8080", "порт 9090"));
  expect(f!.now.find((e) => e.path === NOTE)!.text).toBe(remoteFile(NOTE) + "\n");
  expect(f!.paths).toEqual([NOTE]);
});

// видимое · чьё: та же секция — «Не свёл — автор получает сообщение и сводит файл в своей копии»
it("правки в одном месте: автору сказано, какой файл и что сделать, в копии оба текста с метками; с метками в ветку не идёт; сведено — идёт", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  put(b, NOTE, PORTS.replace("порт 8080", "порт 7070"));
  await write(a, { message: () => "стенд a", judge: clean });
  const tip = remoteTip();
  const torn = await write(b, { message: () => "стенд b", judge: clean });
  expect(torn).toMatchObject({ state: "conflict", why: expect.stringContaining(NOTE) });
  expect((torn as { why: string }).why).toMatch(/метки[\s\S]*оставь один текст/);
  for (const text of ["порт 9090", "порт 7070"]) expect(get(b, NOTE)).toContain(text);
  expect(get(b, NOTE)).toMatch(MARKS);
  // метки на месте: правка в другом файле их в ветку не проводит
  put(b, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  expect((await write(b, { message: () => "стенд b", judge: clean })).state).not.toBe("sent");
  expect(remoteTip()).toBe(tip);

  put(b, NOTE, PORTS.replace("порт 8080", "порты 9090 и 7070"));
  expect((await write(b, { message: () => "сведено", judge: clean })).state).toBe("sent");
  expect(remoteFile(NOTE)).toContain("порты 9090 и 7070");
  expect(remoteFile("memory/code/stand.md")).toContain("адрес стенда");
  expect(sh(remote, "log", "-1", "--format=%an", "main")).toBe("b");
});

// видимое · чьё: тикет pmx6r0757-w877 — письмо предлагает оставить файл, а оставленный не уходил никогда, и вместе с ним правка другой записи
it("удаление спорит с чужой правкой, рядом правка другой записи: письмо её называет; автор файл оставил — следующая запись несёт всё", async () => {
  const MORE = "memory/code/more.md", kept = PORTS.replace("порт 8080", "порт 7070");
  put(b, NOTE, kept);
  await write(b, { message: () => "чужая правка", judge: clean });
  rmSync(join(a.dir, NOTE));
  put(a, MORE, record("more", "соседняя правка\n"));
  const torn = await write(a, { message: () => "запись a", judge: clean });
  expect(torn).toMatchObject({ state: "conflict", why: expect.stringContaining(`ждут остальные правки копии: ${MORE}`) });
  expect(torn).not.toHaveProperty("held");
  expect((await write(a, { message: () => "оставила", judge: clean })).state).toBe("sent");
  expect([remoteFile(NOTE), remoteFile(MORE).includes("соседняя правка")]).toEqual([kept.trim(), true]);
});

it("правка спорит с чужим удалением: автор файл оставил — запись снова в ветке с его правкой; убрал — удаление в силе", async () => {
  const mine = PORTS.replace("порт 8080", "порт 7070");
  rmSync(join(b.dir, NOTE));
  await write(b, { message: () => "убрала", judge: clean });
  put(a, NOTE, mine);
  expect((await write(a, { message: () => "запись a", judge: clean })).state).toBe("conflict");
  expect((await write(a, { message: () => "оставила", judge: clean })).state).toBe("sent");
  expect(remoteFile(NOTE)).toBe(mine.trim());
  await recv(b);
  rmSync(join(b.dir, NOTE));
  await write(b, { message: () => "убрала снова", judge: clean });
  put(a, NOTE, mine.replace("порт 443", "порт 444"));
  expect((await write(a, { message: () => "запись a", judge: clean })).state).toBe("conflict");
  rmSync(join(a.dir, NOTE));
  expect(await write(a, { message: () => "убрала и я", judge: clean })).toMatchObject({ state: "clean" });
  expect(() => remoteFile(NOTE)).toThrow();
});

// видимое · чьё: чтение w877 — в памяти оставались две копии одной записи, а письмо прежнего имени не называло
it("одну запись переименовали по-разному: письмо называет оба новых имени и прежнее", async () => {
  for (const [c, name] of [[b, "bb"], [a, "aa"]] as const) {
    put(c, `memory/code/${name}.md`, PORTS);
    rmSync(join(c.dir, NOTE));
  }
  await write(b, { message: () => "переименовала", judge: clean });
  expect(await write(a, { message: () => "запись a", judge: clean })).toMatchObject({ state: "conflict", why: expect.stringContaining(`memory/code/aa.md, memory/code/bb.md (прежнее имя ${NOTE}: из новых имён оставь одно)`) });
});

// видимое · чьё: закреплённая секция «Слово человека — в истории git» — «такая правка не уходит дальше рабочей копии сессии; причина приходит ей
// сообщением»: слова судьи пакет отдаёт как есть, автору их говорит Host (host/test/memory-write.test.ts)
it("судья отказал: в ветке ничего нового, правка в копии как была, слова отказа — у вызывающего; чужие правки других записей копия берёт", async () => {
  const tip = remoteTip(), text = PORTS.replace("порт 8080", "порт 1");
  put(a, NOTE, text);
  const verdict = { ok: false, refusal: { word: "no_writer", why: "писать нельзя" } };
  expect(await write(a, { message: () => "запись a", judge: () => verdict })).toMatchObject({ state: "refused", verdict });
  expect(remoteTip()).toBe(tip);
  expect(get(a, NOTE)).toBe(text);
  put(b, "memory/code/new.md", record("new", "новое\n"));
  await write(b, { message: () => "запись b", judge: yes });
  await recv(a);
  expect(get(a, "memory/code/new.md")).toContain("новое");
  expect(get(a, NOTE)).toBe(text);
});

/** Судья, при котором ветку успевает сдвинуть другая копия: отправка после него отклонена гонкой. */
function racing(times: number) {
  let calls = 0;
  const judge = async () => {
    if (calls++ < times) {
      put(b, `memory/code/race-${calls}.md`, record(`race-${calls}`, "чужая правка\n"));
      expect((await write(b, { message: () => `гонка ${calls}`, judge: yes })).state).toBe("sent");
    }
    return { ok: true };
  };
  return { judge, calls: () => calls };
}

// видимое · чьё: код
it("гонка отправки: вторая попытка проходит", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const race = racing(1);
  const sent = await write(a, { message: () => "запись a", judge: race.judge });
  expect(sent.state).toBe("sent");
  expect(race.calls()).toBe(2);
  expect(remoteFile(NOTE)).toContain("порт 9090");
  expect(remoteFile("memory/code/race-1.md")).toContain("чужая правка");
});

// видимое · чьё: факт — дев-флот 11 дек.: две записи памяти в один миг, GitHub ответил второй «remote rejected (cannot lock ref … is at … but expected …)»,
// запись ушла ошибкой и в ветку не попала
it("гонка отправки в самый её миг — удалённая сторона не взяла ветку (cannot lock ref): тот же круг сведения, вторая попытка проходит", async () => {
  // чужой коммит лежит на удалённой стороне рядом с веткой; её хук один раз ставит на него ветку посреди приёма отправки
  put(b, "memory/code/side.md", record("side", "чужая правка\n"));
  sh(b.dir, "add", "-A");
  sh(b.dir, "commit", "-q", "-m", "чужая");
  sh(b.dir, "push", "-q", "origin", "HEAD:refs/heads/side");
  const hook = join(remote, "hooks/update");
  writeFileSync(hook, "#!/bin/sh\n[ -f raced ] && exit 0\ntouch raced\ngit update-ref refs/heads/main refs/heads/side\n");
  chmodSync(hook, 0o755);
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  let calls = 0;
  const sent = await write(a, { message: () => "запись a", judge: async () => (calls++, { ok: true }) });
  expect(sent.state).toBe("sent");
  expect(calls).toBe(2);
  expect(remoteFile(NOTE)).toContain("порт 9090");
  expect(remoteFile("memory/code/side.md")).toContain("чужая правка");
});

// видимое · чьё: код; число кругов — его же
it("гонка отправки: три отклонения подряд — отказ словами", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const race = racing(3);
  const out = await write(a, { message: () => "запись a", judge: race.judge });
  expect(out).toMatchObject({ state: "race", why: expect.stringContaining("3 раза подряд") });
  expect(race.calls()).toBe(3);
  expect(remoteFile(NOTE)).toContain("порт 8080");
});

it("разница двух коммитов даёт «было» и «стало»: memoryChanged называет новую запись и изменённое направление", async () => {
  put(a, "memory/direction.md", record("direction", "отвечать коротко\n"));
  const first = await write(a, { message: () => "направление", judge: yes });
  put(a, "memory/direction.md", record("direction", "отвечать коротко и по делу\n"));
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  await write(a, { message: () => "правка направления", judge: yes });

  const from = (first as { commit: string }).commit, to = await fetch(b);
  expect(to).toBe(remoteTip());
  const [diff] = await changed(b, [""], from, to);
  expect(diff!.was.map((e) => e.path).sort()).toEqual(["CLAUDE.md", NOTE, "memory/direction.md"]);
  const said = memoryChanged({ ...diff!, writes: true });
  expect(said).toContain("Направление изменено (запись memory/direction.md):\nотвечать коротко и по делу");
  expect(said).toContain("Новая запись: memory/code/stand.md — stand: о чём stand");
});

/** Хук клона, который держит команду git, пока его не отпустят файлом go; started — хук дошёл (сигнал — событие папки мира). */
function hold(c: Copy, hook: string) {
  const at = (name: string) => join(root, name).replaceAll("\\", "/"), path = join(c.clone, ".git/hooks", hook);
  writeFileSync(path, `#!/bin/sh\ntouch "${at("started")}"\nwhile [ ! -f "${at("go")}" ]; do sleep 1; done\n`);
  chmodSync(path, 0o755);
  const started = new Promise<void>((done) => {
    const seen = watch(root, () => existsSync(at("started")) && (seen.close(), done()));
    if (existsSync(at("started"))) seen.close(), done();
  });
  return { started, go: () => writeFileSync(at("go"), "") };
}
const lockOf = (c: Copy) => resolve(c.dir, sh(c.dir, "rev-parse", "--git-path", "index.lock"));

// видимое · чьё: устав — «каждая часть останавливается штатно»: в какой бы команде остановка ни застала запись
it.each([2, 5])("остановка посреди записи, на команде %i: замка git нет, правка в копии цела; после запуска она в ветке", async (n) => {
  const stop = new AbortController(), text = PORTS.replace("порт 8080", "порт 9090");
  let ran = 0;
  put(a, NOTE, text);
  await write({ ...a, ran: () => void (++ran === n && stop.abort()) }, { message: () => "запись a", judge: yes, signal: stop.signal }).catch((e: unknown) => expect(String(e)).toMatch(/снят/));
  expect(stop.signal.aborted).toBe(true);
  expect(existsSync(lockOf(a))).toBe(false);
  expect(get(a, NOTE)).toBe(text);
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  expect((await write(a, { message: () => "ещё запись", judge: yes })).state).toBe("sent");
  expect(remoteFile(NOTE)).toContain("порт 9090");
  expect(remoteFile("memory/code/stand.md")).toContain("адрес стенда");
});

// видимое · чьё: устав — «доводит или отдаёт текущее»
it("остановка посреди отправки: отправка дошла, следующая команда не началась; после запуска копия пишет", async () => {
  const held = hold(a, "pre-push"), stop = new AbortController();
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const writing = write(a, { message: () => "запись a", judge: yes, signal: stop.signal });
  await held.started;
  stop.abort();
  held.go();
  // push не убит: запись кончена своим исходом, коммит в ветке
  const sent = await writing;
  expect(sent).toMatchObject({ state: "sent", commit: remoteTip() });
  expect(remoteFile(NOTE)).toContain("порт 9090");
  await expect(fetch(a, stop.signal)).rejects.toThrow("git fetch: снят");
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  expect((await write(a, { message: () => "ещё запись", judge: yes })).state).toBe("sent");
  expect(remoteFile("memory/code/stand.md")).toContain("адрес стенда");
});

// видимое · чьё: факт 12 дек. — запись сессии отказана проверкой, сессия правит файл дальше, ветка тем временем ушла вперёд: журнал писал stuck.
// Чужая правка другого файла приходит сразу, записи не ждёт
it("после отказа сессия правит файл дальше, ветка ушла вперёд: получение — не сбой, правка цела; запись доносит её и приносит чужое", async () => {
  const verdict = { ok: false, refusal: { word: "bad_record", why: "вида записи нет" } };
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  expect((await write(a, { message: () => "запись a", judge: () => verdict })).state).toBe("refused");
  const fixed = PORTS.replace("порт 8080", "порт 9091");
  put(a, NOTE, fixed);
  put(b, "memory/code/new.md", record("new", "новое\n"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  expect(await recv(a)).toMatchObject({ at: remoteTip(), unsent: {} });
  expect(get(a, "memory/code/new.md")).toContain("новое");
  expect(get(a, NOTE)).toBe(fixed);
  expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("sent");
  expect(get(a, "memory/code/new.md")).toContain("новое");
  expect(remoteFile(NOTE)).toContain("порт 9091");
});

// видимое · чьё: код; автору это говорит Host. Какая команда git встала на замке — не закреплено
it("замок от прежнего процесса git: запись и получение — отказ словами git с путём замка, а не несведённые правки; замок убран — запись проходит", async () => {
  const lock = lockOf(a);
  writeFileSync(lock, "");
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const refused = await write(a, { message: () => "запись a", judge: yes }).catch((e: unknown) => e);
  expect(refused).toBeInstanceOf(GitError);
  expect((refused as GitError).message).toMatch(/^git \S+: [\s\S]*index\.lock': File exists/);
  expect(resolve((refused as GitError).lock!)).toBe(lock);
  // ветка ушла вперёд: получение встаёт на том же замке — отказ, а не «копия осталась на прежнем»
  put(b, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  put(a, NOTE, PORTS);
  const got = await recv(a).catch((e: unknown) => e);
  expect(got).toBeInstanceOf(GitError);
  expect((got as GitError).message).toMatch(/^git \S+: [\s\S]*index\.lock': File exists/);
  rmSync(lock);
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("sent");
});

it.skipIf(process.platform === "win32")("команда, не ответившая в предел: git убит вместе с потомками — процесса не осталось", async () => {
  // хук отправки держит открытым конец трубы и ждёт: конец закрыт — значит, ни хука, ни его потомков нет
  const started = join(root, "started"), alive = join(root, "alive");
  execFileSync("mkfifo", [started, alive]);
  const hook = join(a.clone, ".git/hooks/pre-push");
  writeFileSync(hook, `#!/bin/sh\nexec 9> "${alive}"\necho $$ > "${started}"\nsleep 600\n`);
  chmodSync(hook, 0o755);
  const dead = readFile(alive);
  const pushing = runner({ cwd: a.dir, env: ENV, limit: 1000 })(["push", "origin", "HEAD:refs/heads/late"]);
  const pid = Number(await readFile(started, "utf8"));
  expect(() => process.kill(pid, 0)).not.toThrow();
  await expect(pushing).rejects.toThrow("git push: не ответил за 1 с");
  await dead;
});

// чьё: чтение совета 23 дек. 2026 (pmx6r0757-w952) — ответа ждали до закрытия вывода, а его держит потомок: очередь клона встала бы навсегда
it.skipIf(process.platform !== "linux").each([["git ждёт хук", "sleep 600"], ["git уже вышел", "exit 0"]])("потомок ушёл в свою группу и держит вывод · %s: к пределу — отказ, потомка не ждут", async (_name, rest) => {
  const file = join(root, "pid"), hook = join(a.clone, ".git/hooks/pre-push");
  execFileSync("mkfifo", [file]);
  writeFileSync(hook, `#!/bin/sh\nsetsid sh -c 'echo $$ > "${file}"; exec sleep 600' &\n${rest}\n`);
  chmodSync(hook, 0o755);
  const pushing = runner({ cwd: a.dir, env: ENV, limit: 1000 })(["push", "origin", "HEAD:refs/heads/late"]), pid = Number(await readFile(file, "utf8"));
  await expect(pushing).rejects.toThrow("git push: не ответил за 1 с");
  // потомок жив: отказ пришёл не от его конца
  expect(process.kill(pid, "SIGKILL")).toBe(true);
});

it("отказанная правка ждёт в копии: принятая позже идёт в ветку тем же составом одним коммитом; слова коммита называют записи именами, прочее — путём", async () => {
  const tip = remoteTip(), words = (paths: string[]) => message({ by: "site@laptop", paths, roots: a.roots });
  put(a, NOTE, PORTS.replace("порт 8080", "порт 1"));
  expect((await write(a, { message: words, judge: () => ({ ok: false }) })).state).toBe("refused");
  expect((await write(a, { message: words, judge: yes })).state).toBe("sent");
  expect(sh(remote, "log", "--format=%B", `${tip}..main`).trim()).toBe("site@laptop: ports");
  expect(message({ by: "b@laptop", paths: ["site/memory/code/ports.md", "site/sites/shop/index.html"], roots: ["fleet", "site"] })).toBe("b@laptop: ports, site/sites/shop/index.html");
});

// чьё: стоп совета 11 дек. 2026 — пакет не полагается на то, что строку проверил вызывающий: каждая строка-параметр, которая
// стоит в команде git до «--», отделена концом опций. Без него git читает «--…» опцией: «unknown option» или тихо исполняет
it("строка-параметр, начинающаяся на «-», для git — коммит, ветка, адрес или папка, а не опция", async () => {
  const odd = "--no-such-option";
  const said = (p: Promise<unknown>) => p.then(() => "прошло", (e: unknown) => (e as Error).message);
  // коммит: дерево на коммите (ls-tree)
  expect(await said(changed(a, [""], odd, remoteTip()))).toMatch(/Not a valid object name --no-such-option/i);
  // ветка: получение (fetch)
  expect(await said(fetch({ ...a, branch: odd }))).toMatch(/couldn't find remote ref --no-such-option/i);
  // адрес и папка клона (clone)
  expect(await said(clone({ ...a, url: odd, clone: join(root, "c", "clone") }))).toMatch(/repository '--no-such-option' does not exist/i);
  // ветка клона (clone --branch): значение опции, имя ветки
  expect(await said(clone({ ...a, branch: odd, clone: join(root, "d", "clone") }))).toMatch(/Remote branch --no-such-option not found/i);
  // коммиты записи (diff): опцией строка «--output=…» писала бы список изменённых путей в файл на машине
  const leak = join(root, "leak");
  expect(await said(judged(runner({ cwd: a.clone, env: ENV, limit: 30_000 }), [""], `--output=${leak}`, remoteTip()))).toMatch(/^git diff: /);
  expect(existsSync(leak)).toBe(false);
  // папка копии (worktree add и remove): копия встаёт в папку с таким именем и снимается
  const copy = { ...a, dir: "--odd-copy" };
  expect(await said(addCopy(copy))).not.toMatch(/unknown option|usage:/i);
  expect(existsSync(join(a.clone, "--odd-copy", NOTE))).toBe(true);
  expect(await said(removeCopy(copy))).toBe("прошло");
  expect(existsSync(join(a.clone, "--odd-copy"))).toBe(false);
});

// чьё: замечание совета 11 дек. 2026 — у папки (tree) пропускалась строка заголовка без её байтов, и разбор следующих ответов съезжал
it("тексты на коммите: путь-папка и путь, которого нет, — undefined; тексты остальных файлов — на своих местах", async () => {
  const at = remoteTip();
  expect(await texts(a, [`${at}:memory`, `${at}:${NOTE}`, `${at}:нет/такого.md`, `${at}:CLAUDE.md`])).toEqual([undefined, PORTS, undefined, "Инструкции проекта\n"]);
});

// видимое · чьё: находка проверки памяти (тикет pmx6r0757-w182): удаление, не записанное до чужой правки, пропадало молча
it("удаление против чужой правки: получение файл в копию не возвращает, запись называет его несведённым; убран снова — удаление уходит в ветку", async () => {
  rmSync(join(a.dir, NOTE));
  put(b, NOTE, PORTS.replace("8080", "9090"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  // незаписанное удаление — такая же правка шага, как текст: получение его не отменяет и сбоем не зовёт
  expect(await recv(a)).toMatchObject({ unsent: {} });
  expect(existsSync(join(a.dir, NOTE))).toBe(false);
  // запись шага сводит: одна сторона запись убрала, другая поправила — отказ называет файл и оба выхода, меток в файле нет
  const first = await write(a, { message: () => "запись a", judge: yes });
  expect(first.state).toBe("conflict");
  expect((first as { why: string }).why).toContain(`убрана одной стороной и поправлена другой: ${NOTE}`);
  expect(get(a, NOTE)).toContain("9090");
  // автор подтвердил удаление — оно в ветке
  rmSync(join(a.dir, NOTE));
  expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("sent");
  expect(() => remoteFile(NOTE)).toThrow();
});

// чьё: факт — 18 дек. жёсткое падение машины оставило в общем клоне памяти 9 объектов git нулевой длины
it("git памяти сбрасывает на диск и объекты россыпью: каждая команда идёт с core.fsync=committed, настроек машины для этого не нужно", async () => {
  expect((await runner({ cwd: a.clone, env: ENV, limit: 30_000 }).ok(["config", "--get", "core.fsync"])).out.trim()).toBe("committed");
});

// видимое · чьё: находка pmx6r0757-w583; «сводит файл в своей копии» — секция «Работает как память Claude»: метки ставит запись автора, а не чужая правка
it("отказанная правка спорит с чужой: получение текст автора не трогает и меток не ставит", async () => {
  put(a, NOTE, PORTS.replace("8080", "7070"));
  expect((await write(a, { message: () => "запись a", judge: () => ({ ok: false }) })).state).toBe("refused");
  put(b, NOTE, PORTS.replace("8080", "9090"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  await recv(a);
  expect(get(a, NOTE)).toBe(PORTS.replace("8080", "7070"));
});

// чьё: факт 31 дек. 2026 (pmx6r0757-w1670) — карта ждала чужих записей памяти до двух минут: чтение стояло с ними в очереди за ссылкой клона
it("нынешний коммит ветки узнан и читается, пока ссылку клона держит чужой git; ссылка прежняя", async () => {
  const ref = join(a.clone, ".git/refs/remotes/origin/main"), here = () => texts(a, [`origin/main:${NOTE}`]), was = await here();
  put(b, NOTE, PORTS.replace("8080", "8799"));
  expect((await write(b, { message: () => "порт", judge: yes })).state).toBe("sent");
  mkdirSync(join(ref, ".."), { recursive: true });
  writeFileSync(`${ref}.lock`, "");
  for (let n = 0; n < 2; n++) expect(await head(a)).toBe(remoteTip());
  expect([(await texts(a, [`${remoteTip()}:${NOTE}`]))[0], await here()]).toEqual([PORTS.replace("8080", "8799"), was]);
});

describe("устройство записи: копия своих коммитов не держит", () => {
  it("правка посреди записи: первая уходит сразу, вторая — следующей записью, каждая со своими словами", async () => {
    const FIRST = "memory/code/first.md";
    put(a, FIRST, record("first", "первая правка\n"));
    // сессия правит тот же файл ещё раз, пока запись идёт: снимок уже сделан
    const mid = await write(a, { message: () => "запись первой", judge: () => (put(a, FIRST, record("first", "первая правка\nправка посреди записи\n")), { ok: true }) });
    expect(mid.state).toBe("sent");
    expect(get(a, FIRST)).toContain("правка посреди записи");
    expect((await write(a, { message: () => "запись второй", judge: yes })).state).toBe("sent");
    expect(sh(remote, "log", "-2", "--format=%s", "main").split("\n")).toEqual(["запись второй", "запись первой"]);
  });

  // чьё: раздача пропускает копию, чьи папки ветка не меняла (pmx6r0757-w1108): «дано» не должно обгонять файлы копии
  it("чужая правка файла, который автор правит в миг отправки: запись ушла, файлы на новую ветку не встали — base не назван", async () => {
    const OTHER = "memory/code/other.md";
    put(b, OTHER, record("other", "чужое\n"));
    expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
    put(a, NOTE, PORTS.replace("порт 443", "порт 1"));
    const out = await write(a, { message: () => "запись a", judge: () => (put(a, OTHER, record("other", "своё\n")), { ok: true }) });
    expect(out).toMatchObject({ state: "sent", base: undefined });
    expect(get(a, OTHER)).toContain("своё");
  });

  it("спор, пока автор правит тот же файл: его текст цел, меток нет; запись этой правки сводит", async () => {
    put(b, NOTE, PORTS.replace("порт 8080", "порт 7070"));
    expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
    put(a, NOTE, PORTS.replace("порт 8080", "порт 1"));
    const now = PORTS.replace("порт 8080", "порт 2");
    expect(await write({ ...a, ran: (op) => void (op === "git merge-tree" && put(a, NOTE, now)) }, { message: () => "запись a", judge: yes })).toEqual({ state: "clean" });
    expect(get(a, NOTE)).toBe(now);
    expect((await write(a, { message: () => "запись a", judge: yes })).state).toBe("conflict");
    for (const text of ["порт 7070", "порт 2"]) expect(get(a, NOTE)).toContain(text);
  });

  // чьё: опыт со случайными сбоями, 23 дек. 2026 (pmx6r0757-w917) — в копии из части папок git затирал такой файл с ответом «вышло»
  it.each(["ушла", "не свелась"])("пока запись идёт, сессия завела файл, который уже завели другие, — запись %s: текст сессии на месте, следующая запись сводит оба", async (end) => {
    const RULE = "sbdev/memory/rule.md", SAME = "sbdev/memory/same.md", rule = (text: string) => record("rule", `${text}\n`), mine = record("same", "моя строка\n");
    const c = await machine("part", ["sbdev", "shared"]), message = () => "запись";
    put(b, SAME, record("same", "чужая строка\n"));
    if (end === "не свелась") put(b, RULE, rule("чужое правило"));
    expect((await write(b, { message, judge: yes })).state).toBe("sent");
    put(c, RULE, rule("моё правило"));
    await write({ ...c, ran: (op) => void (op === "git merge-tree" && put(c, SAME, mine)) }, { message, judge: yes });
    expect(get(c, SAME)).toBe(mine);
    expect((await write(c, { message, judge: yes })).state).toBe("conflict");
    for (const text of ["моя строка", "чужая строка"]) expect(get(c, SAME)).toContain(text);
  });

  it("отказанная правка: тот же снимок второй раз не судится; копия берёт чужие правки других файлов, спор называет файлом", async () => {
    const judged = { calls: 0 }, judge = () => (judged.calls++, { ok: false }), text = PORTS.replace("порт 8080", "порт 1");
    put(a, NOTE, text);
    const out = await write(a, { message: () => "запись a", judge });
    const held = (out as { held: string }).held;
    expect(await write(a, { message: () => "запись a", judge, held })).toEqual({ state: "clean" });
    expect(judged.calls).toBe(1);
    put(b, "memory/code/new.md", record("new", "новое\n"));
    await write(b, { message: () => "запись b", judge: yes });
    expect(await recv(a)).toMatchObject({ at: remoteTip(), unsent: {} });
    put(b, NOTE, PORTS.replace("порт 8080", "порт 3"));
    await write(b, { message: () => "запись b", judge: yes });
    expect(await recv(a)).toMatchObject({ unsent: {} });
    expect(get(a, NOTE)).toBe(text);
  });

  // чьё: приёмка code-triage, 24 дек. 2026 — рядом с заведением копии соседа падало 3 получения из 660: git сверяет HEAD всех копий клона
  it.each([["получение", (c: Copy) => fetch(c)], ["запись", (c: Copy) => write(c, { message: () => "правка", judge: yes })]] as const)("%s в миг, когда копия соседа ещё не дописана: git отказал — берёт снова; не дописана и дальше — отказ словами git", async (_name, act) => {
    const half = join(a.clone, ".git", "worktrees", "half"), make = () => (mkdirSync(half, { recursive: true }), writeFileSync(join(half, "HEAD"), "1".repeat(40) + "\n"), writeFileSync(join(half, "gitdir"), join(root, "half", ".git")), writeFileSync(join(half, "commondir"), "../.."));
    const tip = sh(b.clone, "rev-parse", "origin/main");
    put(b, "memory/code/other.md", record("other", "Другая машина.")), await write(b, { message: () => "чужая", judge: yes });
    put(a, "memory/code/mine.md", record("mine", "Своя."));
    make();
    // сосед дописал свою копию, как только первое получение отказано
    let asked = 0;
    await act({ ...a, ran: (op) => void (op.includes("fetch") && ++asked === 2 && rmSync(half, { recursive: true })) });
    expect(asked).toBe(2);
    expect(sh(a.clone, "rev-parse", "origin/main")).not.toBe(tip);
    make();
    await expect(fetch(a)).rejects.toThrow(/bad object worktrees\/half\/HEAD/);
  });

  // чьё: журнал рабочего флота 22 и 23 дек. 2026 — ссылку ветки тем временем сдвинул другой git той же папки, и правка не дошла до всех сессий машины
  it("ссылку ветки посреди получения сдвинул другой git той же папки: получение берётся снова", async () => {
    put(b, "memory/code/new.md", record("new", "новое\n"));
    await write(b, { message: () => "запись b", judge: yes });
    // соседний git успевает, пока удалённая сторона собирает пакет: прежнее место ссылки уже прочитано, новое ещё не записано
    const once = join(root, "once"), hook = join(root, "pack.sh"), q = (p: string) => JSON.stringify(p.replaceAll("\\", "/"));
    writeFileSync(hook, `#!/bin/sh\nif [ ! -e ${q(once)} ]; then touch ${q(once)}; (unset GIT_DIR; cd ${q(a.clone)} && git fetch -q origin main) >&2; fi\nexec "$@"\n`, { mode: 0o755 });
    sh(root, "config", "--file", join(root, "gitconfig"), "uploadpack.packObjectsHook", hook.replaceAll("\\", "/"));
    expect(await fetch(a)).toBe(remoteTip());
    expect(existsSync(once)).toBe(true);
  });

  it("запись без правок сети не трогает: одна команда git", async () => {
    const ops: string[] = [];
    expect(await write({ ...a, ran: (op) => void ops.push(op) }, { message: () => "пусто", judge: yes })).toEqual({ state: "clean" });
    expect(ops).toEqual(["git status"]);
  });
});

// чьё: тикет pmx6r0757-w878 (23 дек.) — сессии называют её строки, которых больше нет: кто заменил и что было
it("чьи строки ушли между коммитами: автор, прежний и новый текст, кто менял; переставленная строка, чужая папка и переименованный файл не в счёт", async () => {
  const at = (who: string, change: () => void) => {
    change();
    sh(seed, "add", "-A");
    sh(seed, "commit", "-q", "-m", who, `--author=${who} <${who}@test>`);
    return sh(seed, "rev-parse", "HEAD");
  };
  const seed = join(root, "seed2"), file = (path: string, text: string) => writeFileSync(join(seed, path), text);
  sh(root, "clone", "-q", remote, seed);
  const from = at("x", () => file(NOTE, record("ports", "## Стенд\nпорт 1\nпорт 2\n\n## Прод\nпорт 443\n")));
  const moved = at("y", () => {
    file(NOTE, record("ports", "## Стенд\nпорт 2\nпорт 9\n\n## Прод\nпорт 80\n"));
    file("other/memory/rule.md", record("rule", "новое правило\n"));
    sh(seed, "mv", "sbdev/memory/rule.md", "sbdev/memory/renamed.md");
  });
  const r = { ...a, clone: seed };
  expect(await replaced(r, [""], from, moved)).toEqual([
    { author: "x", path: NOTE, was: ["порт 1"], now: [], by: ["y"] },
    { author: "seed", path: NOTE, was: ["порт 443"], now: ["порт 80"], by: ["y"] },
  ]);
  expect(await replaced(r, ["sbdev"], from, moved)).toEqual([]);
  // файл убран целиком: его строки ушли, взамен ничего
  const gone = at("z", () => rmSync(join(seed, "sbdev/memory/renamed.md")));
  expect(await replaced(r, ["sbdev"], moved, gone)).toEqual([{ author: "seed", path: "sbdev/memory/renamed.md", was: expect.arrayContaining(["правило sbdev"]), now: [], by: ["z"] }]);
});

// чьё: прототип code-think 23 дек. (pmx6r0757-w1107) — снимок отказанной правки менялся от чужого файла, и та же правка судилась заново
it("отказанная правка, ветка ушла вперёд другим файлом: она та же и второй раз не судится; чужие правки в копии, своя — поверх них", async () => {
  const judged = { calls: 0 }, judge = () => (judged.calls++, { ok: false });
  put(a, NOTE, PORTS.replace("порт 8080", "порт 1"));
  let out = await write(a, { message: () => "запись a", judge }) as { held: string; state: string };
  const log = [judged.calls];
  for (const n of [1, 2, 3]) {
    put(b, `memory/code/n${n}.md`, record(`n${n}`, "новое\n"));
    await write(b, { message: () => "запись b", judge: yes });
    const got = await fetch(a).then(() => receive(a, undefined, { held: out.held }));
    if (got.unsent?.held) out.held = got.unsent.tree;
    const r = await write(a, { message: () => "запись a", judge, held: out.held }) as typeof out;
    if (r.held) out = r;
    log.push(judged.calls);
  }
  expect(log).toEqual([1, 1, 1, 1]);
  expect([get(a, "memory/code/n3.md").includes("новое"), get(a, NOTE).includes("порт 1")]).toEqual([true, true]);
});
