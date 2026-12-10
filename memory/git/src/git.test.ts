// Эталоны пакета git — на настоящем git: удалённый репозиторий-папка и два клона «машин», у каждого рабочая копия.
// чьё: код (дизайн «память проекта — папка в git», разделы «Рабочая копия» и «Запись сессии»).
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { memoryChanged } from "@memory/core";
import { addCopy, changed, clone, fetch, type Copy, type Judged, readCopy, receive, removeCopy, write } from "./index.ts";

// настроек git машины, на которой идёт тест, эталон не читает
const ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
const SEED = { GIT_AUTHOR_NAME: "seed", GIT_AUTHOR_EMAIL: "seed@test", GIT_COMMITTER_NAME: "seed", GIT_COMMITTER_EMAIL: "seed@test" };
const NOTE = "memory/code/ports.md";
const record = (name: string, body: string) => `---\nname: ${name}\ndescription: о чём ${name}\ntype: fact\ntags: []\n---\n${body}`;
const PORTS = record("ports", "## Стенд\nпорт 8080\n\n## Прод\nпорт 443\n");
const yes = () => ({ ok: true });

let root: string, remote: string, a: Copy, b: Copy;
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, env: { ...process.env, ...ENV, ...SEED }, encoding: "utf8", stdio: "pipe" }).trim();
const put = (c: Copy, path: string, text: string) => { mkdirSync(join(c.dir, path, ".."), { recursive: true }); writeFileSync(join(c.dir, path), text); };
const get = (c: Copy, path: string) => readFileSync(join(c.dir, path), "utf8");
const remoteTip = () => sh(remote, "rev-parse", "main");
const remoteFile = (path: string) => sh(remote, "show", `main:${path}`);

async function machine(name: string): Promise<Copy> {
  const c: Copy = { url: remote, branch: "main", clone: join(root, name, "clone"), env: ENV, limit: 30_000, dir: join(root, name, "copy"), author: { name, email: `${name}@test` } };
  await clone(c);
  await addCopy(c);
  return c;
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "memory-git-"));
  remote = join(root, "remote.git");
  sh(root, "init", "-q", "--bare", "-b", "main", remote);
  const seed = join(root, "seed");
  sh(root, "clone", "-q", remote, seed);
  mkdirSync(join(seed, "memory/code"), { recursive: true });
  writeFileSync(join(seed, NOTE), PORTS);
  writeFileSync(join(seed, "CLAUDE.md"), "Инструкции проекта\n");
  sh(seed, "add", "-A");
  sh(seed, "commit", "-q", "-m", "начало");
  sh(seed, "push", "-q", "origin", "HEAD:main");
  a = await machine("a");
  b = await machine("b");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("запись копии A после получения видна в копии B другого клона", async () => {
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  put(a, "skills/report/SKILL.md", record("report", "порядок отчёта\n"));
  put(a, "notes.txt", "вне раскладки\n");
  const sent = await write(a, { message: "запись a", judge: yes });
  expect(sent.state).toBe("sent");
  expect(remoteTip()).toBe((sent as { commit: string }).commit);
  expect(sh(remote, "log", "-1", "--format=%an: %s", "main")).toBe("a: запись a");

  const got = await receive(b);
  expect(got).toEqual({ at: remoteTip() });
  expect(get(b, "memory/code/stand.md")).toContain("адрес стенда");
  const f = await readCopy(b);
  expect(f.records.map((e) => e.path).sort()).toEqual([NOTE, "memory/code/stand.md"]);
  expect(f.skills.map((e) => e.path)).toEqual(["skills/report/SKILL.md"]);
  expect(f.instructions).toEqual([{ path: "CLAUDE.md", text: "Инструкции проекта\n" }]);
  // повторная запись без правок — отправлять нечего
  expect(await write(a, { message: "пусто", judge: yes })).toEqual({ state: "clean" });
  await removeCopy(b);
  expect(sh(b.clone, "worktree", "list")).not.toContain(b.dir);
});

it("правки двух копий в разных местах одной записи сведены обе", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  put(b, NOTE, PORTS.replace("порт 443", "порт 8443"));
  expect((await write(a, { message: "стенд", judge: yes })).state).toBe("sent");
  const seen: Judged[] = [];
  expect((await write(b, { message: "прод", judge: (w) => (seen.push(w), { ok: true }) })).state).toBe("sent");
  expect(remoteFile(NOTE)).toContain("порт 9090");
  expect(remoteFile(NOTE)).toContain("порт 8443");
  // судья видел ветку с правкой A и итог после сведения — с обеими
  expect(seen[0]!.was.find((e) => e.path === NOTE)!.text).toBe(PORTS.replace("порт 8080", "порт 9090"));
  expect(seen[0]!.now.find((e) => e.path === NOTE)!.text).toBe(remoteFile(NOTE) + "\n");
});

it("правки в одном месте: отказ со списком файлов и метки в копии; метки убраны — следующая запись отправлена", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  put(b, NOTE, PORTS.replace("порт 8080", "порт 7070"));
  await write(a, { message: "стенд a", judge: yes });
  const tip = remoteTip();
  const torn = await write(b, { message: "стенд b", judge: yes });
  expect(torn).toMatchObject({ state: "conflict", files: [NOTE] });
  expect(get(b, NOTE)).toMatch(/^<{7} /m);
  // метки на месте — тот же отказ, в ветку ничего не ушло
  expect(await write(b, { message: "стенд b", judge: yes })).toMatchObject({ state: "conflict", files: [NOTE] });
  expect(remoteTip()).toBe(tip);

  put(b, NOTE, PORTS.replace("порт 8080", "порты 9090 и 7070"));
  expect((await write(b, { message: "сведено", judge: yes })).state).toBe("sent");
  expect(remoteFile(NOTE)).toContain("порты 9090 и 7070");
  expect(sh(remote, "log", "-1", "--format=%an: %s", "main")).toBe("b: стенд b");
});

it("судья отказал: коммита нет в удалённой ветке, он есть в копии, файлы копии не тронуты", async () => {
  const tip = remoteTip(), text = PORTS.replace("порт 8080", "порт 1");
  put(a, NOTE, text);
  const verdict = { ok: false, refusal: { word: "no_writer", why: "писать нельзя" } };
  expect(await write(a, { message: "запись a", judge: () => verdict })).toEqual({ state: "refused", verdict });
  expect(remoteTip()).toBe(tip);
  expect(sh(a.dir, "log", "--format=%s", `${tip}..HEAD`)).toBe("запись a");
  expect(get(a, NOTE)).toBe(text);
  expect(sh(a.dir, "status", "--porcelain")).toBe("");
  // чужие правки копия с отложенным коммитом получает дальше
  put(b, "memory/code/new.md", record("new", "новое\n"));
  await write(b, { message: "запись b", judge: yes });
  expect(await receive(a)).toEqual({ at: remoteTip() });
  expect(get(a, "memory/code/new.md")).toContain("новое");
  expect(get(a, NOTE)).toBe(text);
});

/** Судья, при котором ветку успевает сдвинуть другая копия: отправка после него отклонена гонкой. */
function racing(times: number) {
  let calls = 0;
  const judge = async () => {
    if (calls++ < times) {
      put(b, `memory/code/race-${calls}.md`, record(`race-${calls}`, "чужая правка\n"));
      expect((await write(b, { message: `гонка ${calls}`, judge: yes })).state).toBe("sent");
    }
    return { ok: true };
  };
  return { judge, calls: () => calls };
}

it("гонка отправки: вторая попытка проходит", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const race = racing(1);
  const sent = await write(a, { message: "запись a", judge: race.judge });
  expect(sent.state).toBe("sent");
  expect(race.calls()).toBe(2);
  expect(remoteFile(NOTE)).toContain("порт 9090");
  expect(remoteFile("memory/code/race-1.md")).toContain("чужая правка");
});

it("гонка отправки: три отклонения подряд — отказ словами", async () => {
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const race = racing(3);
  const out = await write(a, { message: "запись a", judge: race.judge });
  expect(out).toMatchObject({ state: "race", why: expect.stringContaining("3 раза подряд") });
  expect(race.calls()).toBe(3);
  expect(remoteFile(NOTE)).toContain("порт 8080");
});

it("разница двух коммитов даёт «было» и «стало»: memoryChanged называет новую запись и изменённое закреплённое", async () => {
  const charter = (words: string) => record("charter", `## 🔒 Правило {#rule}\n${words}\n`);
  put(a, "memory/charter.md", charter("отвечать коротко"));
  const first = await write(a, { message: "устав", judge: yes });
  put(a, "memory/charter.md", charter("отвечать коротко и по делу"));
  put(a, "memory/code/stand.md", record("stand", "адрес стенда\n"));
  await write(a, { message: "правка устава", judge: yes });

  const from = (first as { commit: string }).commit, to = await fetch(b);
  expect(to).toBe(remoteTip());
  const diff = await changed(b, from, to);
  expect(diff.was.map((e) => e.path).sort()).toEqual(["CLAUDE.md", "memory/charter.md", NOTE]);
  const said = memoryChanged(diff);
  expect(said).toContain("Закреплённое изменено (запись memory/charter.md): Правило\nотвечать коротко и по делу");
  expect(said).toContain("Новая запись: memory/code/stand.md — stand: о чём stand");
});

it.skipIf(process.platform === "win32")("снятый сигналом вызов: процесса git не осталось", async () => {
  // хук отправки держит открытым конец трубы и ждёт: конец закрыт — значит, ни хука, ни его потомков нет
  const started = join(root, "started"), alive = join(root, "alive");
  execFileSync("mkfifo", [started, alive]);
  const hook = join(a.clone, ".git/hooks/pre-push");
  writeFileSync(hook, `#!/bin/sh\nexec 9> "${alive}"\necho $$ > "${started}"\nsleep 600\n`);
  chmodSync(hook, 0o755);
  put(a, NOTE, PORTS.replace("порт 8080", "порт 9090"));
  const stop = new AbortController();
  const dead = readFile(alive);
  const writing = write(a, { message: "запись a", judge: yes, signal: stop.signal });
  const pid = Number(await readFile(started, "utf8"));
  expect(() => process.kill(pid, 0)).not.toThrow();
  stop.abort();
  await expect(writing).rejects.toThrow("git push: снят");
  await dead;
  // и следующая команда с тем же сигналом не стартует
  await expect(fetch(a, stop.signal)).rejects.toThrow("снят");
});
