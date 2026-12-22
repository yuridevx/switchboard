// Эталоны пакета git — на настоящем git: удалённый репозиторий-папка и два клона «машин», у каждого рабочая копия.
// Этот мир git собирается командами один раз на файл; каждому тесту он возвращается копией папки, без процессов git:
// на Windows процесс git стоит сотни миллисекунд, а подготовка — три десятка процессов.
// чьё: код (дизайн «память проекта — папка в git», разделы «Рабочая копия» и «Запись сессии»), если у теста не названо иное.
// Запись сессии держат два рода тестов. «Видимое» — что увидят ветка, файлы копии и автор: переживает любую перепись. «Устройство» — чем это
// сделано сейчас (команды git, отложенный коммит копии, пауза сведения): стоит отдельной группой в конце и уходит вместе с этим кодом.
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, watch, writeFileSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { memoryChanged } from "@memory/core";
import { addCopy, agreed, changed, clone, fetch, type Copy, GitError, history, judged, message, said, texts, type Writing, readCopy, receive, removeCopy, write } from "./index.ts";
import { runner } from "./run.ts";

// настроек git машины, на которой идёт тест, эталон не читает: общие — файл в папке теста
let ENV: Record<string, string>;
const SEED = { GIT_AUTHOR_NAME: "seed", GIT_AUTHOR_EMAIL: "seed@test", GIT_COMMITTER_NAME: "seed", GIT_COMMITTER_EMAIL: "seed@test" };
const NOTE = "memory/code/ports.md";
const record = (name: string, body: string) => `---\nname: ${name}\ndescription: о чём ${name}\ntype: fact\ntags: []\n---\n${body}`;
const PORTS = record("ports", "## Стенд\nпорт 8080\n\n## Прод\nпорт 443\n");
const yes = () => ({ ok: true });
const MARKS = /^<{7} /m;
/** Проверка, какой её ставит Host: текст с метками несведённой правки в ветку не идёт. */
const clean = (w: Writing) => ({ ok: !w.folders.some((f) => f.now.some((e) => MARKS.test(e.text))) });
/** Слово названо после отказа: запись идёт в ветку и без новых правок. Чем об этом сказано пакету, знает только эта строка. */
const rewrite = (c: Copy, w: Parameters<typeof write>[1]) => write(c, { ...w, again: true, held: true });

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
  expect(await receive({ ...b, ...off }, undefined, { fetched: true })).toEqual({ at: tip });
  expect(await receive({ ...b2, ...off }, undefined, { fetched: true })).toEqual({ at: tip });
  expect(get(b2, "memory/code/stand.md")).toContain("адрес стенда");
  await expect(receive({ ...b, ...off })).rejects.toThrow("git fetch");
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

  const got = await receive(b);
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
  expect(memoryChanged(diff[0]!)).toContain("Новая запись: memory/stand.md — stand: о чём stand");
  expect(memoryChanged(diff[1]!)).toContain("Новая запись: memory/rules.md — rules: о чём rules");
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
  await receive(a);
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

it("разница двух коммитов даёт «было» и «стало»: memoryChanged называет новую запись и изменённое закреплённое", async () => {
  const charter = (words: string) => record("charter", `## 🔒 Правило {#rule}\n${words}\n`);
  put(a, "memory/charter.md", charter("отвечать коротко"));
  const first = await write(a, { message: () => "устав", judge: yes });
  put(a, "memory/charter.md", charter("отвечать коротко и по делу"));
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  await write(a, { message: () => "правка устава", judge: yes });

  const from = (first as { commit: string }).commit, to = await fetch(b);
  expect(to).toBe(remoteTip());
  const [diff] = await changed(b, [""], from, to);
  expect(diff!.was.map((e) => e.path).sort()).toEqual(["CLAUDE.md", "memory/charter.md", NOTE]);
  const said = memoryChanged(diff!);
  expect(said).toContain("Закреплённое изменено (запись memory/charter.md): Правило\nотвечать коротко и по делу");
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
// Получит ли копия чужое сразу или со своей записью — не закреплено
it("после отказа сессия правит файл дальше, ветка ушла вперёд: получение — не сбой, правка цела; запись доносит её и приносит чужое", async () => {
  const verdict = { ok: false, refusal: { word: "bad_record", why: "вида записи нет" } };
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  expect((await write(a, { message: () => "запись a", judge: () => verdict })).state).toBe("refused");
  const fixed = PORTS.replace("порт 8080", "порт 9091");
  put(a, NOTE, fixed);
  put(b, "memory/code/new.md", record("new", "новое\n"));
  expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
  expect((await receive(a)).why).toBeUndefined();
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
  const got = await receive(a).catch((e: unknown) => e);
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

// чьё: сверка закреплённого 12 дек. — секция «очередь по силам человека»: «да» карточке из четырёх секций шло за один
it("«закрепил за неделю» считает секции, а не коммиты: «да» записи с четырьмя ждущими секциями — 4; правка без слова и слово без закрепления счёт не меняют", async () => {
  const since = Date.now() - 60_000, CARD = "memory/code/card.md";
  const card = (sign: string, n = 4) => record("card", Array.from({ length: n }, (_, k) => `## ${sign} Шаг ${k + 1} {#s${k + 1}}\nтекст ${k + 1}\n`).join("\n"));
  const word = { who: "~yuri@example.com", words: "да" };
  const words = (paths: string[]) => message({ by: "site@laptop", paths, roots: a.roots, word });
  put(a, CARD, card("🟡"));
  expect((await write(a, { message: () => "предложение", judge: yes })).state).toBe("sent");
  expect(await agreed(a, a.roots, since)).toBe(0);
  put(a, CARD, card("🔒"));
  expect((await write(a, { message: words, judge: yes })).state).toBe("sent");
  expect(await agreed(a, a.roots, since)).toBe(4);
  // новый коммит со словом трогает ту же запись, закреплённое прежнее: секции второй раз не считаются
  put(a, CARD, card("🔒") + "\n## Заметки\nрабочее\n");
  expect((await write(a, { message: words, judge: yes })).state).toBe("sent");
  expect(await agreed(a, a.roots, since)).toBe(4);
});

// видимое · чьё: закреплённая секция «Слово человека — в истории git» — «„Да“ — коммит с именем и словами человека»
it("слово названо после отказа: отказанная правка идёт в ветку с ним одним коммитом — слово человека в истории ветки", async () => {
  const tip = remoteTip(), since = Date.now() - 60_000;
  put(a, NOTE, PORTS.replace("порт 8080", "порт 1"));
  expect((await write(a, { message: () => "без слова", judge: () => ({ ok: false }) })).state).toBe("refused");
  expect(await agreed(a, a.roots, since)).toBe(0);
  // слово названо после отказа: новых правок нет — запись идёт в ветку с тем, что ждёт в копии
  const word = { who: "~yuri@example.com", words: "Да, порт 1.\nИ закрепи." };
  const words = (paths: string[]) => message({ by: "site@laptop", paths, roots: a.roots, word });
  expect((await rewrite(a, { message: words, judge: yes })).state).toBe("sent");
  expect(sh(remote, "log", "--format=%B", `${tip}..main`).trim()).toBe("site@laptop: ports\n\nСлово человека: ~yuri@example.com\n> Да, порт 1.\n> И закрепи.");
  // слово принято, но закреплённых секций запись не несёт: человек ничего не закрепил
  expect(await agreed(a, a.roots, since)).toBe(0);
  // слова коммита без слова человека: записи — именами, прочее — путём
  expect(message({ by: "b@laptop", paths: ["site/memory/code/ports.md", "site/sites/shop/index.html"], roots: ["fleet", "site"] })).toBe("b@laptop: ports, site/sites/shop/index.html");
});

// чьё: стоп совета 11 дек. 2026 — after уходил в git log до «--», и строка «--output=…» писала файл на машине
it("история: after — коммит, а не опция git: строка вида «--output=…» файла не пишет; настоящий коммит — только то, что новее", async () => {
  const seen = remoteTip();
  put(a, NOTE, PORTS + "ещё\n");
  expect((await write(a, { message: () => "a: правка", judge: yes })).state).toBe("sent");
  expect((await history(a, ["memory"], { after: seen })).map((c) => c.words)).toEqual(["a: правка"]);
  // опцией строка ушла бы целиком, с хвостом диапазона «..origin/main»: git написал бы файл main в папке «x..origin»
  const dir = join(root, "x..origin");
  mkdirSync(dir);
  await expect(history(a, ["memory"], { after: `--output=${join(root, "x")}` })).rejects.toBeInstanceOf(GitError);
  expect(readdirSync(dir)).toEqual([]);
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
  expect((await receive(a)).why).toBeUndefined();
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

// чьё: закреплённый рисунок «слово живёт в истории git»: «коммит „Да“: кто сказал · его слова · разговор»
it("слова коммита со словом человека называют разговор, где оно сказано: сессия и номер сообщения; said читает их обратно; без места — прежние слова", () => {
  const word = { who: "~yuri@example.com", words: "Да.\nЗакрепи." }, at = { session: "lead@desk", id: "m-7" };
  const text = message({ by: "site@laptop", paths: ["memory/code/ports.md"], roots: [""], word: { ...word, at } });
  expect(text).toBe("site@laptop: ports\n\nСлово человека: ~yuri@example.com\n> Да.\n> Закрепи.\nСказано: lead@desk, сообщение m-7");
  expect(said(text)).toEqual({ ...word, at });
  expect(said(message({ by: "site@laptop", paths: ["memory/code/ports.md"], roots: [""], word }))).toEqual(word);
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
  await receive(a);
  expect(get(a, NOTE)).toBe(PORTS.replace("8080", "7070"));
});

describe("устройство записи — уходит вместе с нынешним кодом", () => {
  it("правка посреди записи: исход «ждёт», коммит до неё — отдельной строкой истории", async () => {
    put(a, "memory/code/first.md", record("first", "первая правка\n"));
    // сессия правит тот же файл ещё раз, пока запись идёт: после коммита, до сведения с веткой
    const mid = await write(a, { message: () => (put(a, "memory/code/first.md", record("first", "первая правка\nправка посреди записи\n")), "запись первой"), judge: yes });
    expect(mid).toEqual({ state: "waits" });
    expect(get(a, "memory/code/first.md")).toContain("правка посреди записи");
    const sent = await write(a, { message: () => "запись второй", judge: yes });
    expect(sent.state).toBe("sent");
    expect(remoteFile("memory/code/first.md")).toContain("первая правка\nправка посреди записи");
    expect(sh(remote, "log", "-2", "--format=%s", "main").split("\n")).toEqual(["запись второй", "запись первой"]);
  });

  it("спор в одном месте: файлы — списком исхода, метки на месте — тот же исход; после меток в ветку идёт отложенный коммит с прежними словами", async () => {
    put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
    put(b, NOTE, PORTS.replace("порт 8080", "порт 7070"));
    await write(a, { message: () => "стенд a", judge: yes });
    const tip = remoteTip();
    const torn = await write(b, { message: () => "стенд b", judge: yes });
    expect(torn).toMatchObject({ state: "conflict", files: [NOTE] });
    expect(get(b, NOTE)).toMatch(/^<{7} /m);
    // метки на месте — тот же отказ, в ветку ничего не ушло
    expect(await write(b, { message: () => "стенд b", judge: yes })).toMatchObject({ state: "conflict", files: [NOTE] });
    expect(remoteTip()).toBe(tip);

    put(b, NOTE, PORTS.replace("порт 8080", "порты 9090 и 7070"));
    expect((await write(b, { message: () => "сведено", judge: yes })).state).toBe("sent");
    expect(remoteFile(NOTE)).toContain("порты 9090 и 7070");
    expect(sh(remote, "log", "-1", "--format=%an: %s", "main")).toBe("b: стенд b");
  });

  it("судья отказал: правка лежит в копии коммитом, файлы копии чистые", async () => {
    const tip = remoteTip(), verdict = { ok: false, refusal: { word: "no_writer", why: "писать нельзя" } };
    put(a, NOTE, PORTS.replace("порт 8080", "порт 1"));
    expect(await write(a, { message: () => "запись a", judge: () => verdict })).toEqual({ state: "refused", base: tip, verdict });
    expect(sh(a.dir, "log", "--format=%s", `${tip}..HEAD`)).toBe("запись a");
    expect(sh(a.dir, "status", "--porcelain")).toBe("");
    put(b, "memory/code/new.md", record("new", "новое\n"));
    await write(b, { message: () => "запись b", judge: yes });
    expect(await receive(a)).toEqual({ at: remoteTip() });
  });

  it("остановка посреди местной команды git: коммит дошёл, следующая команда не началась, замка нет; после запуска копия пишет", async () => {
    const held = hold(a, "pre-commit"), stop = new AbortController(), ops: string[] = [];
    put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
    const head = sh(a.dir, "rev-parse", "HEAD"), tip = remoteTip();
    const writing = write({ ...a, ran: (op) => void ops.push(op) }, { message: () => "запись a", judge: yes, signal: stop.signal });
    await held.started;
    stop.abort();
    held.go();
    // commit не убит: он кончился своим исходом; fetch после него не стартовал
    await expect(writing).rejects.toThrow("git fetch: снят");
    expect(ops.at(-1)).toBe("git commit");
    expect(sh(a.dir, "log", "-1", "--format=%s")).toBe("запись a");
    expect(sh(a.dir, "rev-parse", "HEAD")).not.toBe(head);
    expect(existsSync(lockOf(a))).toBe(false);
    expect(remoteTip()).toBe(tip);
    // после запуска: коммит ждёт в копии — следующая запись уносит в ветку его и новую правку
    put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
    expect((await write(a, { message: () => "ещё запись", judge: yes })).state).toBe("sent");
    expect(remoteFile(NOTE)).toContain("порт 9090");
    expect(remoteFile("memory/code/stand.md")).toContain("адрес стенда");
  });

  // перепись изменит нарочно: копия станет брать чужие правки других файлов сразу
  it("копия с отложенным коммитом и незаписанной правкой чужого не берёт, пока не записана", async () => {
    const tip = remoteTip();
    put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
    expect((await write(a, { message: () => "запись a", judge: () => ({ ok: false }) })).state).toBe("refused");
    put(a, NOTE, PORTS.replace("порт 8080", "порт 9091"));
    put(b, "memory/code/new.md", record("new", "новое\n"));
    expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
    expect(await receive(a)).toEqual({ at: tip });
  });

  it("запись без правок сети не трогает: одна команда git; принятая запись двух папок — 14 команд", async () => {
    const ops: string[] = [];
    const c = { ...(await machine("m", ["sbdev", "shared"])), ran: (op: string) => void ops.push(op) };
    expect(await write(c, { message: () => "пусто", judge: yes })).toEqual({ state: "clean" });
    expect(ops).toEqual(["git status"]);
    ops.length = 0;
    put(c, "sbdev/memory/rule.md", record("rule", "правило новое\n"));
    put(c, "shared/memory/more.md", record("more", "ещё\n"));
    expect((await write(c, { message: () => "две папки", judge: yes })).state).toBe("sent");
    expect(ops).toEqual(["git status", "git rev-parse", "git add", "git diff", "git commit", "git fetch", "git rebase", "git rev-parse", "git diff", "git ls-tree", "git cat-file", "git ls-tree", "git cat-file", "git push"]);
  });

  // письмо автору о таком споре держит Host (host/test/memory-write.test.ts)
  it("неотправленный коммит копии спорит с веткой: получение называет файлы спора, меток в копию не ставит, копия — на прежнем коммите", async () => {
    put(a, NOTE, PORTS.replace("8080", "7070"));
    expect((await write(a, { message: () => "запись a", judge: async () => ({ ok: false }) as never })).state).toBe("refused");
    const was = (await receive(a)).at;
    put(b, NOTE, PORTS.replace("8080", "9090"));
    expect((await write(b, { message: () => "запись b", judge: yes })).state).toBe("sent");
    const got = await receive(a);
    expect([got.files, got.at]).toEqual([[NOTE], was]);
    expect(get(a, NOTE)).toContain("7070");
    expect(get(a, NOTE)).not.toContain("<<<<<<<");
  });
});
