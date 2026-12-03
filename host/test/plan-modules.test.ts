// План тестов v2, модули машины: отказы словом и ожидаемые ветки, которых не держал ни один тест.
// Источник свойств — устав («система ловит», graceful shutdown) и код (помечено «чьё: код»).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as accounts } from "../src/modules/accounts/accounts.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as points } from "../src/modules/points/points.ts";
import { make as profiles } from "../src/modules/profiles/profiles.ts";
import { make as proxy } from "../src/modules/proxy/proxy.ts";
import { make as shell } from "../src/modules/shell/shell.ts";
import { memoryDir, secretOf, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const row = (cs: string) => st!.link.rows(cs).at(-1)!.row as any;
const shellRoot = () => mkdtempSync(join(tmpdir(), "sb2-shell-"));

describe("план v2: машина", () => {
  it("machine.dirs: путь не от ~ и не полный — отказ bad_dir", async () => {
    st = await stand({ modules: [machine()] });
    expect(await st.request("machine.dirs", { to: "@laptop", path: "projects/site" })).toMatchObject({ ok: false, error: "bad_dir" });
  });

  // чьё: код — договор: «before — время, до которого читать»
  it("журнал машины страницами: limit строк и more; следующая страница по before — без повтора", async () => {
    st = await stand({ modules: [machine()] });
    for (let i = 0; i < 5; i++) {
      await st.request("session.stop", { to: `ghost${i}@laptop` });
      st.clock.advance(10);
    }
    const one = (await st.request("machine.journal", { to: "@laptop", limit: 2 })).result as { lines: Array<{ t: number; trace?: string; msg: string }>; more: boolean };
    expect(one.lines).toHaveLength(2);
    expect(one.more).toBe(true);
    const two = (await st.request("machine.journal", { to: "@laptop", limit: 2, before: one.lines.at(-1)!.t })).result as typeof one;
    expect(two.lines).toHaveLength(2);
    expect(two.lines.every((l) => l.t < one.lines.at(-1)!.t)).toBe(true);
  });
});

describe("план v2: запуски оболочки", () => {
  it("shell.kill: запуска с таким номером нет — отказ no_run", async () => {
    st = await stand({ modules: [shell({ root: shellRoot() })] });
    expect(await st.request("shell.kill", { to: "@laptop", run: "нет" })).toMatchObject({ ok: false, error: "no_run" });
  });

  it("shell.run: оболочки нет на машине — no_shell; папки нет — bad_dir; запуск не начат", async () => {
    st = await stand({ modules: [shell({ root: shellRoot() })] });
    expect(await st.request("shell.run", { to: "@laptop", shell: "zsh-нет", script: "echo 1" })).toMatchObject({ ok: false });
    expect(await st.request("shell.run", { to: "@laptop", shell: "node", script: "1", cwd: join(st.dir, "нет-такой") })).toMatchObject({ ok: false, error: "bad_dir" });
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("остановка Host: идущий запуск снят, ждущий его получает снимок killed", async () => {
    st = await stand({ modules: [shell({ root: shellRoot() })] });
    const started = (await st.request("shell.run", { to: "@laptop", shell: "node", script: "setTimeout(() => {}, 60000)" })).result as { run: string };
    // запрос ждёт с того же шага: обработчик вызван сразу
    const waiting = st.request("shell.wait", { to: "@laptop", run: started.run, wait: 60 });
    void st.kernel.shutdown("SIGTERM");
    expect((await waiting).result).toMatchObject({ state: "killed" });
  }, 40_000);

  // чьё: код — замысел в shell.ts: «сессия пустила запуск и не дождалась — конец придёт ей сообщением».
  // Находка (fails.md): флаг «дождалась» ставится после конца запуска, и сообщение уходит и дождавшейся сессии. После починки снять .fails.
  it("сессия дождалась конца своего запуска — сообщение «Запуск кончился» ей не уходит", async () => {
    st = await stand({ modules: [chat(), shell({ root: shellRoot() })] });
    await st.open("site");
    const started = (await st.request("shell.run", { to: "@laptop", shell: "node", script: "setTimeout(() => {}, 300)" }, CS)).result as { run: string };
    expect((await st.request("shell.wait", { to: "@laptop", run: started.run, wait: 20 }, CS)).result).toMatchObject({ state: "done" });
    // весть о конце запуска решается в конце запуска и встаёт во ввод сессии в том же шаге: метка ввода пришла — вести нет
    await st.settle(CS);
    expect(st.proc(CS).inputs.some((i) => String(i.message.content).includes("кончился"))).toBe(false);
  }, 40_000);
});

describe("план v2: кусочки", () => {
  const kit = (home: string) => join(home, "profiles", "team__kit");
  async function withKit(extra: (clone: string) => void = () => {}, repos = ["team/kit"]) {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    mkdirSync(join(kit(home), "base", "skills", "deploy"), { recursive: true });
    writeFileSync(join(kit(home), "base", "skills", "deploy", "SKILL.md"), "---\nname: deploy\ndescription: выкладка\n---\nтекст");
    writeFileSync(join(kit(home), "base", "settings.json"), JSON.stringify({ outputStyle: "short" }));
    extra(kit(home));
    const git: string[] = [];
    st = await stand({ home, modules: [profiles({ git: async (args: string[], o: { cwd: string }) => (git.push(`${o.cwd.split(/[\\/]/).pop()}: ${args.filter((a) => !a.startsWith("-c") && !a.includes("=")).join(" ")}`), { code: 0, out: "" }) })] });
    st.services.handlers["repos.get"] = () => ({ repos: repos });
    st.services.handlers["github.token"] = () => ({ token: "t", expires: 1 });
    return { home, git };
  }

  // чьё: код — сломанный манифест кусочек не прячет: отказ скажет открытие
  it("profile.list: кусочек со сломанным манифестом виден в списке с ok: false и причиной; целый — ok со счётом содержимого", async () => {
    await withKit((clone) => {
      mkdirSync(join(clone, "bad", ".claude-plugin"), { recursive: true });
      writeFileSync(join(clone, "bad", ".claude-plugin", "plugin.json"), JSON.stringify({ description: "без имени" }));
    });
    const r = (await st!.request("profile.list", { to: "@laptop" })).result as { pieces: Array<{ id: string; ok: boolean; why?: string; has?: Record<string, number> }>; repos: Array<{ repo: string; state: string }> };
    expect(r.pieces.find((p) => p.id === "team/kit/base")).toMatchObject({ ok: true, has: { skill: 1, settings: 1 } });
    expect(r.pieces.find((p) => p.id === "team/kit/bad")).toMatchObject({ ok: false, why: expect.stringContaining("name") });
    expect(r.repos).toMatchObject([{ repo: "team/kit", state: "ok" }]);
  });

  it("profile.file: папки кусочка нет в клонах — no_profile; файл больше предела — too_large", async () => {
    await withKit((clone) => writeFileSync(join(clone, "base", "big.md"), "x".repeat(300 * 1024)));
    await st!.request("profile.list", { to: "@laptop" });
    expect(await st!.request("profile.file", { to: "@laptop", piece: "team/kit/ghost", path: "CLAUDE.md" })).toMatchObject({ ok: false, error: "no_profile" });
    expect(await st!.request("profile.file", { to: "@laptop", piece: "team/kit/base", path: "big.md" })).toMatchObject({ ok: false, error: "too_large" });
  });

  // чьё: код — договор: «session — только репозитории кусочков этой сессии»
  it("profile.sync для сессии: git идёт только в клоне её кусочков; сессии нет — not_found", async () => {
    const { home, git } = await withKit(() => {}, ["team/kit", "team/other"]);
    mkdirSync(join(home, "profiles", "team__other", "base", ".git"), { recursive: true });
    mkdirSync(join(kit(home), ".git"), { recursive: true });
    mkdirSync(join(home, "profiles", "team__other", ".git"), { recursive: true });
    await st!.request("profile.sync", { to: "@laptop" });
    await st!.open("site", { pieces: ["team/kit/base"] });
    git.length = 0;
    const r = (await st!.request("profile.sync", { to: "@laptop", session: CS })).result as { repos: Array<{ repo: string }> };
    expect(r.repos.map((x) => x.repo)).toEqual(["team/kit"]);
    expect(git.length).toBeGreaterThan(0);
    expect(git.every((g) => g.startsWith("team__kit:"))).toBe(true);
    expect(await st!.request("profile.sync", { to: "@laptop", session: "ghost@laptop" })).toMatchObject({ ok: false, error: "not_found" });
  });

  // чьё: код — «второй скил пропал бы молча»
  it("profile.view: два кусочка с одним именем плагина — отказ bad_profile, причина называет оба", async () => {
    await withKit((clone) => {
      for (const p of ["one", "two"]) {
        mkdirSync(join(clone, p, ".claude-plugin"), { recursive: true });
        writeFileSync(join(clone, p, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "same" }));
      }
    });
    await st!.request("profile.list", { to: "@laptop" });
    const r = await st!.request("profile.view", { to: "@laptop", pieces: ["team/kit/one", "team/kit/two"] });
    expect(r).toMatchObject({ ok: false, error: "bad_profile" });
    expect(String((r as any).why)).toContain("team/kit/one");
    expect(String((r as any).why)).toContain("team/kit/two");
  });
});

describe("план v2: точки", () => {
  const talk = (s: { rec: { cwd: string; sessionId: string } }) => {
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${s.rec.sessionId}.jsonl`), JSON.stringify({ type: "user", uuid: "u1", message: { content: "шаг" } }) + "\n");
  };
  const accept = () => {
    st!.services.handlers["points.put"] = () => ({ upload: {}, done: true });
  };

  // чьё: код — «файла разговора ещё нет — не сбой»; дизайн «Gemini во флоте: один разговор, любые харнесы» — файлы памяти называет движок:
  // разговора на диске нет — файлов нет, и точке нечего нести
  it("points.save: разговора на диске ещё нет — отказ no_file, точка в архив не ушла, причины сбоя в строке сессии нет", async () => {
    st = await stand({ modules: [points()] });
    await st.open("site", { backup: true });
    expect(await st.request("points.save", { to: CS })).toMatchObject({ ok: false, error: "no_file" });
    expect(st.services.of("points.put")).toEqual([]);
    expect(row(CS).archiveError).toBeUndefined();
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — точка: место в разговоре, память харнеса и снимок папки; разговор точка не хранит.
  // чьё: код — какие файлы память, говорит движок (memory.of): сам разговор и всё в папке рядом с ним (разговоры субагентов)
  it("точка несёт файлы памяти, которые назвал движок: разговор и файлы субагентов рядом, без чужого разговора той же папки; функций SDK о разговоре не зовёт", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    talk(s);
    const dir = memoryDir(s.rec.cwd), sid = s.rec.sessionId;
    mkdirSync(join(dir, sid, "subagents"), { recursive: true });
    writeFileSync(join(dir, sid, "subagents", "agent-a1.jsonl"), JSON.stringify({ type: "user", uuid: "s1", message: { content: "субагент" } }) + "\n");
    writeFileSync(join(dir, "sid-other.jsonl"), JSON.stringify({ type: "user", uuid: "o1", message: { content: "чужой разговор" } }) + "\n");
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => (puts.push(f), { upload: {}, done: true });
    const asked = st.sdk.fnCalls.length;
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(puts[0].files.map((f: { path: string }) => f.path)).toEqual([`${sid}.jsonl`, `${sid}/subagents/agent-a1.jsonl`]);
    expect(st.sdk.fnCalls.slice(asked)).toEqual([]);
    // сводки разговора и текста для поиска в точке нет: разговор отдаёт история флота
    for (const gone of ["title", "model", "turns", "tokens", "text"]) expect(puts[0]).not.toHaveProperty(gone);
  });

  // чьё: код — договор: «stop — после точки остановить сессию»
  it("points.save stop: точка записана, сессия остановлена", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    talk(s);
    accept();
    expect((await st.request("points.save", { to: CS, stop: true })).result).toMatchObject({ point: expect.stringMatching(/^p/) });
    await until(() => s.state === "stopped", "stopped");
  });

  // чьё: код — «остановите её перед откатом» (points.ts, bringUp)
  it("открытие из точки: сессия этого разговора идёт на машине — отказ running, процесс не тронут", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    st.services.handlers["points.get"] = () => ({ session: { sid: s.rec.sessionId, machine: "laptop", callsign: CS, cwd: st!.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [] });
    expect(await st.request("session.open", { to: "@laptop", spec: {}, source: { session: CS, point: "p1" } })).toMatchObject({ ok: false, error: "running" });
    expect(s.state).toBe("idle");
    expect(st.holders.spawns).toHaveLength(1);
  });

  // устав: «соединение оборвалось» — ожидаемая ветка; чьё: код — «машина могла умереть»;
  // дизайн «Gemini во флоте: один разговор, любые харнесы», сценарий «прежняя машина не на связи» — у разговора одна пишущая машина (решение слепого архитектора)
  it("перенос: прежняя машина не на связи — здесь копия последней точки архива со своим разговором и отметкой «из разговора T до N»; session.start прежней не звали", async () => {
    st = await stand({ modules: [points()] });
    const asked: string[] = [];
    st.link.answers["points.save"] = (f) => (asked.push("save"), { type: "reply", id: f.id!, ok: false, error: "offline", why: "машина server не на связи" });
    st.link.answers["session.start"] = (f) => (asked.push("start"), { type: "reply", id: f.id!, ok: true, result: {} });
    st.link.answers["session.remove"] = (f) => (asked.push("remove"), { type: "reply", id: f.id!, ok: true, result: {} });
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 2, last: 1, spec: { name: "docs", cwd: st!.dir } }, point: { point: "p9", at: 1, talk: "t-old", seq: 6 }, files: [] });
    const r = await st.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server", move: true } });
    expect(r).toMatchObject({ ok: true, result: { callsign: "docs@laptop" } });
    expect(asked).not.toContain("start");
    expect(st.journal().some((l) => l.msg === "raise_release" && l.word === "offline")).toBe(true);
    // копия: свой разговор флота, первой записью — отметка «из разговора T до N»; в прежний разговор эта машина не пишет
    const s = st.kernel.sessions.get("docs@laptop")!;
    expect(s.rec.talk).toBeDefined();
    expect(s.rec.talk).not.toBe("t-old");
    expect(st.talk().filter((x) => x.talk === "t-old")).toEqual([]);
    expect(st.talk().filter((x) => x.talk === s.rec.talk)[0]).toMatchObject({ seq: 1, kind: "mark", what: "open", way: "memory", from: "t-old", upto: 6, harness: "claude" });
  });
});

describe("план v2: правила", () => {

  // устав: «прямой запрос к Worker'у не прошёл — отказ словом»
  it("rules.test без rules: правила флота не прочитаны — отказ rules_unavailable", async () => {
    st = await stand({ modules: [accounts(), proxy()], start: false });
    st.services.handlers["rewrite.get"] = () => {
      throw { word: "offline", message: "службы молчат" };
    };
    await st.kernel.start();
    expect(await st.request("rules.test", { to: "@laptop", text: "internal.example", scope: "user" })).toMatchObject({ ok: false, error: "rules_unavailable" });
  });
});

describe("план v2: сведение кусочков", () => {
  type Call = { args: string[]; env: Record<string, string> };
  /** Поддельный git: записывает команды без служебных -c; ответы — по первому слову команды. */
  const fakeGit = (answers: Record<string, { code: number; out: string } | undefined> = {}) => {
    const calls: Call[] = [];
    const git = async (args: string[], o: { cwd: string; env: Record<string, string> }) => {
      const real = args.filter((a, i) => a !== "-c" && args[i - 1] !== "-c");
      calls.push({ args: real, env: o.env });
      return answers[real[0]!] ?? { code: real[0] === "diff" && real.includes("--cached") ? 1 : 0, out: "" };
    };
    return { calls, git };
  };
  const cloneAt = () => {
    const clone = join(mkdtempSync(join(tmpdir(), "sb2-clone-")), "team__kit");
    mkdirSync(join(clone, ".git"), { recursive: true });
    return clone;
  };

  // чьё: код — токен приложения GitHub идёт в окружении git, не в аргументах
  it("свои правки клона уходят коммитом и push; токен — в окружении git, не в аргументах", async () => {
    const { syncRepo } = await import("../src/modules/profiles/sync.ts");
    const { calls, git } = fakeGit();
    const state = await syncRepo(git, "team/kit", cloneAt(), "laptop", async () => "секрет-токен", () => {});
    expect(state.state).toBe("ok");
    expect(calls.map((c) => c.args[0])).toEqual(["add", "diff", "commit", "rev-parse", "pull", "rev-parse", "push"]);
    expect(calls.find((c) => c.args[0] === "commit")!.args.join(" ")).toContain("сведение: laptop");
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain("секрет-токен");
    // факт прода: на машине без имени и почты git коммит падал «Author identity unknown» — автора ставит сведение
    for (const op of ["commit", "pull"]) expect(calls.find((c) => c.args[0] === op)!.env).toMatchObject({ GIT_AUTHOR_NAME: "laptop", GIT_COMMITTER_EMAIL: "laptop@switchboard" });
    expect(JSON.stringify(calls.find((c) => c.args[0] === "push")!.env)).toContain(Buffer.from("x-access-token:секрет-токен").toString("base64"));
  });

  // устав: «система ловит» — остановить, отказать, записать причину
  it("в клоне незавершённое слияние — состояние conflict со списком файлов; add и commit не идут", async () => {
    const { syncRepo } = await import("../src/modules/profiles/sync.ts");
    const clone = cloneAt();
    writeFileSync(join(clone, ".git", "MERGE_HEAD"), "abc");
    const { calls, git } = fakeGit({ diff: { code: 0, out: "skills/deploy/SKILL.md\n" } });
    const state = await syncRepo(git, "team/kit", clone, "laptop", async () => "t", () => {});
    expect(state).toMatchObject({ state: "conflict", files: ["skills/deploy/SKILL.md"] });
    expect(calls.some((c) => c.args[0] === "add" || c.args[0] === "commit")).toBe(false);
  });

  it("шаг git не прошёл — состояние error с названием шага и словами git", async () => {
    const { syncRepo } = await import("../src/modules/profiles/sync.ts");
    const pushed = await syncRepo(fakeGit({ push: { code: 1, out: "rejected: non-fast-forward" } }).git, "team/kit", cloneAt(), "laptop", async () => "t", () => {});
    expect(pushed).toMatchObject({ state: "error", op: "git push", error: expect.stringContaining("rejected") });
    const noToken = await syncRepo(fakeGit().git, "team/kit", cloneAt(), "laptop", async () => { throw new Error("приложение не установлено"); }, () => {});
    expect(noToken).toMatchObject({ state: "error", op: "github.token", error: expect.stringContaining("не установлено") });
  });

  const withRepos = async (clones: string[], git = fakeGit()) => {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    for (const c of clones) mkdirSync(join(home, "profiles", c.replace("/", "__"), "base", ".git"), { recursive: true });
    for (const c of clones) mkdirSync(join(home, "profiles", c.replace("/", "__"), ".git"), { recursive: true });
    st = await stand({ home, modules: [profiles({ git: git.git as never })] });
    st.services.handlers["github.token"] = () => ({ token: "t", expires: 1 });
    return { home, git };
  };

  // чьё: код — «служба отказала или молчит — не значит „репозиториев нет“: клоны не трогаем»; журнал называет причину один раз
  it("список флота не прочитан — сведение пропущено, клон на месте, строка журнала одна на два такта", async () => {
    const { home } = await withRepos(["team/kit"]);
    st!.services.handlers["repos.get"] = () => {
      throw { word: "offline", message: "службы молчат" };
    };
    expect(await st!.request("profile.sync", { to: "@laptop" })).toMatchObject({ ok: false, error: "offline" });
    expect(await st!.request("profile.sync", { to: "@laptop" })).toMatchObject({ ok: false, error: "offline" });
    expect(existsSync(join(home, "profiles", "team__kit"))).toBe(true);
    expect(st!.journal().filter((l) => l.msg === "sync" && l.word === "offline")).toHaveLength(1);
  });

  /** Настоящий git: клон team/old с отправленным первым коммитом; work — что в клоне осталось неотправленным. Репозитория в списке флота нет. */
  const sh = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  async function removed(work: (clone: string) => void = () => {}, list: string[] = []) {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    const origin = join(mkdtempSync(join(tmpdir(), "sb2-origin-")), "old.git");
    const clone = join(home, "profiles", "team__old");
    mkdirSync(join(home, "profiles"), { recursive: true });
    sh(home, "init", "--bare", origin);
    sh(home, "clone", origin, clone);
    mkdirSync(join(clone, "base"));
    writeFileSync(join(clone, "base", "CLAUDE.md"), "основа");
    sh(clone, "add", "-A");
    sh(clone, "commit", "-m", "первый");
    sh(clone, "push", "-u", "origin", "HEAD");
    work(clone);
    st = await stand({ home, modules: [profiles()] });
    st.services.handlers["repos.get"] = () => ({ repos: list });
    st.services.handlers["github.token"] = () => ({ token: "t", expires: 1 });
    const synced = await st.request("profile.sync", { to: "@laptop" });
    return { clone, repos: (synced.result as { repos: Array<Record<string, unknown>> }).repos, left: () => st!.journal().filter((l) => l.msg === "sync" && l.word === "left") };
  }

  // чьё: дизайн «Служебные записи флота — у своих хозяев» (принят советом 3 дек.), эталон «репозиторий убран: клон чистый — снят без токена»
  it("репозиторий убран из списка флота, в клоне всё отправлено — клон удалён, токен не запрошен, в списке кусочков его нет", async () => {
    const { clone, repos } = await removed();
    expect(existsSync(clone)).toBe(false);
    expect(st!.services.of("github.token")).toHaveLength(0);
    expect(repos).toEqual([]);
    expect(((await st!.request("profile.list", { to: "@laptop" })).result as { pieces: unknown[] }).pieces).toHaveLength(0);
    expect(st!.journal().some((l) => l.msg === "sync" && String(l.why).includes("клон удалён"))).toBe(true);
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев», эталон «репозиторий убран: есть работа — клон остался и назван»
  it("репозиторий убран, в клоне неотправленная правка — клон на диске, токен не запрошен, кусочки сессиям не подключаются, причина и файл — в состоянии клона и в журнале один раз", async () => {
    const { clone, repos, left } = await removed((c) => writeFileSync(join(c, "base", "note.md"), "не отправлено"));
    expect(existsSync(join(clone, "base", "note.md"))).toBe(true);
    expect(st!.services.of("github.token")).toHaveLength(0);
    expect(repos).toMatchObject([{ repo: "team/old", state: "error", op: "убран из списка", files: ["base/note.md"], error: expect.stringContaining("неотправленных правок 1, локальных коммитов 0") }]);
    expect(left()).toHaveLength(1);
    expect(String(left()[0]!.why)).toContain("base/note.md");
    // второе сведение застаёт то же: клон на месте, второй строки журнала нет
    await st!.request("profile.sync", { to: "@laptop" });
    expect(existsSync(clone)).toBe(true);
    expect(left()).toHaveLength(1);
    const list = (await st!.request("profile.list", { to: "@laptop" })).result as { pieces: unknown[]; repos: Array<{ repo: string }> };
    expect(list.pieces).toHaveLength(0);
    expect(list.repos.map((r) => r.repo)).toEqual(["team/old"]);
    expect((await st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, pieces: ["team/old/base"] } })).ok).toBe(false);
  });

  it("репозиторий убран, в клоне локальный коммит — клон на диске, коммит читается git log, токен не запрошен, коммит назван в журнале", async () => {
    const { clone, repos, left } = await removed((c) => {
      writeFileSync(join(c, "base", "CLAUDE.md"), "основа с правкой");
      sh(c, "commit", "-am", "локальная правка основы");
    });
    expect(sh(clone, "log", "--oneline", "-1")).toContain("локальная правка основы");
    expect(st!.services.of("github.token")).toHaveLength(0);
    expect(repos).toMatchObject([{ repo: "team/old", state: "error", op: "убран из списка", error: expect.stringContaining("неотправленных правок 0, локальных коммитов 1") }]);
    expect(String(left()[0]!.why)).toContain("локальная правка основы");
  });

  // чьё: дизайн «Служебные записи флота — у своих хозяев» — «отказ или молчание чтения — не пустой список»
  it("чтение списка флота отказало — клон убранного ранее не тронут: ни удаления, ни токена", async () => {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    mkdirSync(join(home, "profiles", "team__old", ".git"), { recursive: true });
    st = await stand({ home, modules: [profiles({ git: fakeGit().git as never })] });
    st.services.handlers["repos.get"] = () => {
      throw { word: "forbidden", message: "нет" };
    };
    expect(await st.request("profile.sync", { to: "@laptop" })).toMatchObject({ ok: false, error: "forbidden" });
    expect(existsSync(join(home, "profiles", "team__old"))).toBe(true);
    expect(st.services.of("github.token")).toHaveLength(0);
  });

  it("шаг сведения не прошёл: в profile.list клон в состоянии error с шагом, кусочки клона — ok: false с причиной", async () => {
    await withRepos(["team/kit"], fakeGit({ push: { code: 1, out: "rejected" } }));
    st!.services.handlers["repos.get"] = () => ({ repos: ["team/kit"] });
    await st!.request("profile.sync", { to: "@laptop" });
    const r = (await st!.request("profile.list", { to: "@laptop" })).result as { pieces: Array<{ ok: boolean; why?: string }>; repos: Array<Record<string, unknown>> };
    expect(r.repos).toMatchObject([{ repo: "team/kit", state: "error", op: "git push" }]);
    expect(r.pieces[0]).toMatchObject({ ok: false, why: expect.any(String) });
    expect(st!.journal().some((l) => l.msg === "sync" && l.word === "error")).toBe(true);
  });

  // чьё: код — «сессия записала файл в клон кусочка — сведение сразу»
  it("сессия записала файл в клон своего кусочка — сведение этого клона начато сразу, без такта", async () => {
    const { home, git } = await withRepos(["team/kit"]);
    st!.services.handlers["repos.get"] = () => ({ repos: ["team/kit"] });
    await st!.request("profile.sync", { to: "@laptop" });
    writeFileSync(join(home, "profiles", "team__kit", "base", "CLAUDE.md"), "основа");
    const { proc } = await st!.open("site", { pieces: ["team/kit/base"] });
    const before = git.calls.length;
    await proc.point("PostToolUse", { tool_name: "Write", tool_input: { file_path: join(home, "profiles", "team__kit", "base", "memory", "note.md") } });
    await until(() => git.calls.length > before, "сведение после записи");
    expect(git.calls.slice(before)[0]!.args[0]).toBe("add");
  });
});

describe("план v2: ключи провайдеров", () => {
  const keyStand = async (out: string, code = 0) => {
    st = await stand({ modules: [accounts(), proxy()] });
    st.services.handlers["keys.value"] = (f: any) => {
      if (f.name !== "team-key") throw { word: "not_found", message: "ключа нет" };
      return { value: "sk-тайна", protocol: "anthropic", base: "https://api.example.com" };
    };
    st.services.handlers["keys.models"] = () => ({ models: [{ id: "big-1" }] });
    st.sdk.cli = async (args, env, input) => {
      st!.sdk.cliCalls.push({ args, env, ...(input !== undefined ? { input } : {}) });
      return { code, out };
    };
  };

  // чьё: код — значение ключа не попадает ни в аргументы, ни в окружение разового запуска
  it("key.check: ключ принят — слова с моделью и временем; значения ключа нет в аргументах и окружении запуска", async () => {
    await keyStand(JSON.stringify({ is_error: false, result: "ok", duration_ms: 420, modelUsage: { "big-1": {} } }));
    expect((await st!.request("key.check", { to: "@laptop", name: "team-key" })).result).toEqual({ ok: true, word: "ключ принят, отвечает big-1, 420 мс" });
    const run = st!.sdk.cliCalls.at(-1)!;
    expect(JSON.stringify([run.args, run.env])).not.toContain("sk-тайна");
    expect(run.env.ANTHROPIC_BASE_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  // чьё: код — отказ провайдера — исход проверки, а не отказ запроса
  it("key.check: провайдер отверг ключ — ответ ok: false словами самого claude, запрос не отказан", async () => {
    await keyStand(JSON.stringify({ is_error: true, result: "401 invalid x-api-key" }), 1);
    expect(await st!.request("key.check", { to: "@laptop", name: "team-key" })).toMatchObject({ ok: true, result: { ok: false, word: "401 invalid x-api-key" } });
  });

  it("key.check: ключа с таким именем нет — отказ no_key, разовый claude не запускался", async () => {
    await keyStand("{}");
    expect(await st!.request("key.check", { to: "@laptop", name: "ghost" })).toMatchObject({ ok: false, error: "no_key" });
    expect(st!.sdk.cliCalls.filter((c) => c.args.includes("-p"))).toHaveLength(0);
  });
});

describe("план v2: прокси модели", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      await new Promise((r) => s.close(r));
    }
  });
  const provider = async (answer: (res: ServerResponse) => void) => {
    const s = createServer((req, res) => {
      req.on("data", () => {});
      req.on("end", () => answer(res));
    });
    servers.push(s);
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  };
  const session = async (base: string, home?: string) => {
    st = await stand({ ...(home ? { home } : {}), modules: [accounts(), proxy()] });
    st.services.handlers["keys.value"] = () => ({ value: "sk-real", protocol: "anthropic", base });
    st.services.handlers["keys.models"] = () => ({ models: [{ id: "m" }] });
    // тот же home — сессия уже есть: новый Host поднял её сам
    const s = st.kernel.sessions.get(CS) ?? (await st.open("site", { key: "team-key", model: "m" })).s;
    await until(() => s.state === "idle", "site idle");
    const url = (st.sdk.last(CS)!.options as any).env.ANTHROPIC_BASE_URL as string;
    const call = () => fetch(`${url}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", "x-api-key": secretOf(st!, s.rec.sessionId), "x-claude-code-session-id": s.rec.sessionId }, body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "привет" }] }) });
    return { url, call };
  };

  // устав: «система ловит» — отказать и записать причину; чьё: код — отказ провайдера видит сама сессия
  it("провайдер ответил 429 — статус и тело приходят сессии как есть; обрыв сети — 502 upstream и строка журнала", async () => {
    const limited = await provider((res) => res.writeHead(429, { "content-type": "application/json" }).end('{"error":"rate"}'));
    const a = await session(limited);
    const r = await a.call();
    expect([r.status, await r.text()]).toEqual([429, '{"error":"rate"}']);
    await st!.stop();
    const dead = await session("http://127.0.0.1:9");
    const cut = await dead.call();
    expect(cut.status).toBe(502);
    expect(await cut.text()).toContain("upstream");
    expect(st!.journal().some((l) => l.msg === "proxy" && l.word === "upstream")).toBe(true);
  });

  // устав: graceful shutdown; чьё: код — оборванный вызов claude повторит на новом Host; порт тот же после перезапуска
  it("остановка Host: идущий вызов оборван после предела, в журнале proxy_stop; новый Host слушает на том же порту", async () => {
    const hanging = await provider((res) => void res.writeHead(200, { "content-type": "text/event-stream" }).write("event: ping\n\n"));
    const a = await session(hanging);
    const res = await a.call();
    expect(res.status).toBe(200);
    const home = st!.home;
    // предел остановки прокси — по часам машины: пять секунд проходят, когда их двигает тест
    const down = st!.kernel.shutdown("SIGTERM");
    await st!.clock.due(5_000);
    await down;
    expect(st!.journal().some((l) => l.msg === "proxy_stop")).toBe(true);
    await st!.stop();
    const again = await session(hanging, home);
    expect(again.url).toBe(a.url);
  });
});

describe("план v2: точки сами", () => {
  const line = (n: number) => JSON.stringify({ type: "user", uuid: `u${n}`, message: { content: `шаг ${n}` } }) + "\n";
  const fileOf = (s: { rec: { cwd: string; sessionId: string } }) => {
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    return join(dir, `${s.rec.sessionId}.jsonl`);
  };

  // чьё: код — «конец хода — точка не чаще раза в 2 мин»
  it("конец хода — точка сама; следующий ход кончился сразу — второй точки нет, хотя разговор изменился", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    const file = fileOf(s);
    writeFileSync(file, line(1));
    let puts = 0;
    st.services.handlers["points.put"] = () => (puts++, { upload: {}, done: true });
    await st.turn(CS);
    await until(() => puts === 1, "точка после хода");
    writeFileSync(file, line(1) + line(2));
    await st.turn(CS);
    // барьер — та же очередь точек сессии: точка по запросу записана — точка конца хода, будь она, записана раньше неё
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(st.journal().filter((l) => l.msg === "point")).toHaveLength(2);
  });

  // чьё: код — «не чаще раза в 2 мин»: такт идёт по часам ядра
  it("ход кончился через 2 минуты после прошлой точки — точка снимается снова", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    const file = fileOf(s);
    writeFileSync(file, line(1));
    let puts = 0;
    st.services.handlers["points.put"] = () => (puts++, { upload: {}, done: true });
    await st.turn(CS);
    await until(() => puts === 1, "точка после хода");
    st.clock.advance(2 * 60_000);
    writeFileSync(file, line(1) + line(2));
    await st.turn(CS);
    await until(() => puts === 2, "точка через 2 минуты");
  });

  // чьё: код — «ход идёт 10 мин — точка посреди хода»
  it("долгий ход: каждые 10 минут — точка посреди хода; ход кончился — такт снят", async () => {
    st = await stand({ modules: [points()] });
    const { s, proc } = await st.open("site", { backup: true });
    const file = fileOf(s);
    writeFileSync(file, line(1));
    let puts = 0;
    st.services.handlers["points.put"] = () => (puts++, { upload: {}, done: true });
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход идёт");
    st.clock.advance(10 * 60_000);
    await until(() => puts === 1, "точка на десятой минуте");
    writeFileSync(file, line(1) + line(2));
    st.clock.advance(10 * 60_000);
    await until(() => puts === 2, "точка на двадцатой минуте");
    proc.send({ type: "system", subtype: "session_state_changed", state: "idle" });
    await until(() => s.state === "idle", "ход кончился");
    st.clock.advance(10 * 60_000);
    // барьер — та же очередь точек сессии: точка по запросу записана — точка такта, будь она, записана раньше неё
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(st.journal().filter((l) => l.msg === "point")).toHaveLength(3);
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("штатная остановка Host: идущая точка записана в архив до выхода", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site", { backup: true });
    writeFileSync(fileOf(s), line(1));
    let release = () => {};
    let written = false;
    st.services.handlers["points.put"] = () => new Promise((r) => (release = () => ((written = true), r({ upload: {}, done: true }))));
    const saving = st.request("points.save", { to: CS });
    await until(() => st!.services.of("points.put").length === 1, "точка пошла");
    const down = st.kernel.shutdown("SIGTERM");
    await until(() => st!.clock.pending().includes(30_000), "остановка ждёт точку");
    expect(st.exits).toEqual([]);
    release();
    await down;
    expect(written).toBe(true);
    expect((await saving).ok).toBe(true);
    expect(st.exits).toEqual([0]);
  });
});
