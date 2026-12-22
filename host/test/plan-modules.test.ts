// План тестов v2, модули машины: отказы словом и ожидаемые ветки, которых не держал ни один тест.
// Источник свойств — устав («система ловит», graceful shutdown) и код (помечено «чьё: код»).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as model } from "../src/modules/model/model.ts";
import { make as points, SAVE_MS } from "../src/modules/points/points.ts";
import { make as profiles } from "../src/modules/profiles/profiles.ts";
import { memoryDir, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

const CS = "site@laptop";
const accept = () => void (st!.services.handlers["points.put"] = () => ({ upload: {}, done: true }));

describe("план v2: машина", () => {
  it("machine.dirs: путь не от ~ и не полный — отказ bad_dir", async () => {
    st = await stand({ modules: [machine()] });
    expect(await st.request("machine.dirs", { to: "@laptop", path: "projects/site" })).toMatchObject({ ok: false, error: "bad_dir" });
  });

  // чьё: код — договор: «before — время, до которого читать»
  it("журнал машины страницами: limit строк и cut; следующая страница по before — без повтора", async () => {
    st = await stand({ modules: [machine()] });
    for (let i = 0; i < 5; i++) {
      await st.request("session.stop", { to: `ghost${i}@laptop` });
      st.clock.advance(10);
    }
    const one = (await st.request("machine.journal", { to: "@laptop", limit: 2 })).result as { lines: Array<{ t: number; trace?: string; msg: string }>; cut: boolean };
    expect(one.lines).toHaveLength(2);
    expect(one.cut).toBe(true);
    const two = (await st.request("machine.journal", { to: "@laptop", limit: 2, before: one.lines.at(-1)!.t })).result as typeof one;
    expect(two.lines).toHaveLength(2);
    expect(two.lines.every((l) => l.t < one.lines.at(-1)!.t)).toBe(true);
  });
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

  // чьё: договор «Машины и места», раздел 1 — «первый снимок — при открытии; памяти харнеса ещё нет — в снимке только session.json»
  it("сессия открыта — первая точка сама: памяти разговора ещё нет, в точке строки сессии; из такой точки сессия не поднимается — no_memory", async () => {
    const s0 = await stand({ modules: [points()] });
    st = s0;
    accept();
    const { s } = await s0.open("site");
    await until(() => s0.services.of("points.put").length === 1, "первая точка");
    const put = s0.services.of("points.put")[0] as any;
    expect(put.files.map((f: { path: string }) => f.path)).toEqual(["session.json"]);
    s0.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: s0.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [{ path: "session.json", size: 1, blocks: [] }] });
    expect(await s0.request("session.open", { to: "@laptop", spec: {}, source: { session: "docs@server" } })).toMatchObject({ ok: false, error: "no_memory" });
    expect(s0.kernel.sessions.size).toBe(1);
    expect(s.state).toBe("idle");
  });

  // дизайн «Gemini во флоте: один разговор, любые харнесы» — точка: место в разговоре, память харнеса и строки сессии; разговор точка не хранит.
  // чьё: код — какие файлы память, говорит движок (memory.of): сам разговор и всё в папке рядом с ним (разговоры субагентов)
  it("точка несёт файлы памяти, которые назвал движок: разговор и файлы субагентов рядом, без чужого разговора той же папки; функций SDK о разговоре не зовёт", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    talk(s);
    const dir = memoryDir(s.rec.cwd), sid = s.rec.sessionId;
    mkdirSync(join(dir, sid, "subagents"), { recursive: true });
    writeFileSync(join(dir, sid, "subagents", "agent-a1.jsonl"), JSON.stringify({ type: "user", uuid: "s1", message: { content: "субагент" } }) + "\n");
    writeFileSync(join(dir, "sid-other.jsonl"), JSON.stringify({ type: "user", uuid: "o1", message: { content: "чужой разговор" } }) + "\n");
    const puts: any[] = [];
    st.services.handlers["points.put"] = (f) => (puts.push(f), { upload: {}, done: true });
    const asked = st.sdk.fnCalls.length;
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(puts.at(-1).files.map((f: { path: string }) => f.path)).toEqual([`${sid}.jsonl`, `${sid}/subagents/agent-a1.jsonl`, "session.json"]);
    expect(st.sdk.fnCalls.slice(asked)).toEqual([]);
    // сводки разговора и текста для поиска в точке нет: разговор отдаёт история флота
    for (const gone of ["title", "model", "turns", "tokens", "text"]) expect(puts[0]).not.toHaveProperty(gone);
  });

  // чьё: код — договор: «stop — после точки остановить сессию»
  it("points.save stop: точка записана, сессия остановлена", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    talk(s);
    accept();
    expect((await st.request("points.save", { to: CS, stop: true })).result).toMatchObject({ point: expect.stringMatching(/^p/) });
    await until(() => s.state === "stopped", "stopped");
  });

  // чьё: код — «остановите её перед откатом» (points.ts, bringUp)
  it("открытие из точки: сессия этого разговора идёт на машине — отказ running, процесс не тронут", async () => {
    st = await stand({ modules: [points()] });
    const { s } = await st.open("site");
    st.services.handlers["points.get"] = () => ({ session: { sid: s.rec.sessionId, machine: "laptop", callsign: CS, cwd: st!.dir, points: 1, last: 1 }, point: { point: "p1", at: 1 }, files: [{ path: "sid-x.jsonl", size: 0, blocks: [] }] });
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
    st.services.handlers["points.get"] = () => ({ session: { sid: "sid-x", machine: "server", callsign: "docs@server", cwd: st!.dir, points: 2, last: 1, spec: { name: "docs", cwd: st!.dir } }, point: { point: "p9", at: 1, talk: "t-old", seq: 6 }, files: [{ path: "sid-x.jsonl", size: 0, blocks: [] }] });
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
    expect(calls.map((c) => c.args[0])).toEqual(["diff-index", "add", "diff", "commit", "rev-parse", "pull", "rev-parse", "push"]);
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

  // чьё: факт 11 дек. — вторая рабочая копия клона машины на той же ветке: её коммит двигал ветку, сведение записывало отставшее дерево
  // поверх него (откат двух правок в репозитории профилей, от имени машины)
  it("ветку клона сдвинул коммит из второй рабочей копии: сведение отказывает словом, отката в общем репозитории нет; своя правка без этого уходит как прежде", async () => {
    const { syncRepo, gitWithin } = await import("../src/modules/profiles/sync.ts");
    const g = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-c", "init.defaultBranch=main", "-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const root = mkdtempSync(join(tmpdir(), "sb2-moved-")), origin = join(root, "kit.git"), clone = join(root, "team__kit"), second = join(root, "second");
    g(root, "init", "--bare", origin);
    g(root, "clone", origin, clone);
    writeFileSync(join(clone, "check.mjs"), "старое");
    g(clone, "add", "-A"); g(clone, "commit", "-m", "первый"); g(clone, "push", "-u", "origin", "HEAD");
    const git = gitWithin((await import("../src/core/clock.ts")).realClock, 30_000);
    const sync = () => syncRepo(git, "team/kit", clone, "laptop", async () => "t", () => {});
    // своя правка в клоне — обычное сведение
    writeFileSync(join(clone, "note.md"), "своё");
    expect(await sync()).toMatchObject({ state: "ok" });
    // коммит из второй рабочей копии на той же ветке: ветка сдвинута, дерево клона отстало
    g(clone, "worktree", "add", "-f", second, g(clone, "branch", "--show-current").trim());
    writeFileSync(join(second, "check.mjs"), "новое");
    g(second, "commit", "-am", "правка проверки");
    const head = g(clone, "rev-parse", "HEAD").trim();
    expect(await sync()).toMatchObject({ state: "error", op: "git diff-index", error: expect.stringContaining("ветка клона сдвинута не сведением") });
    expect(g(clone, "rev-parse", "HEAD").trim()).toBe(head);
    expect(g(clone, "show", "HEAD:check.mjs")).toBe("новое");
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
    expect(git.calls.slice(before)[0]!.args[0]).toBe("diff-index");
  });
});

describe("план v2: ключи провайдеров", () => {
  const keyStand = async (out: string, code = 0) => {
    st = await stand({ modules: [model()] });
    // список ключей флота значения ключа не несёт: значение держит посредник машины
    st.services.handlers["keys.list"] = () => ({ keys: [{ name: "team-key", protocol: "anthropic", at: 1, tail: "айна" }] });
    st.services.handlers["keys.models"] = () => ({ models: [{ id: "big-1" }] });
    st.sdk.cli = async (args, env, input) => {
      st!.sdk.cliCalls.push({ args, env, ...(input !== undefined ? { input } : {}) });
      return { code, out };
    };
  };

  // чьё: дизайн «посредник — часть машины», блок «секрет»: разовый запуск идёт через дверь посредника с секретом запуска (proxy.run), значения ключа у Host нет
  it("key.check: ключ принят — слова с моделью и временем; запуск идёт в дверь посредника с секретом запуска, пара запуска — ключ и первая модель его каталога", async () => {
    await keyStand(JSON.stringify({ is_error: false, result: "ok", duration_ms: 420, modelUsage: { "big-1": {} } }));
    expect((await st!.request("key.check", { to: "@laptop", name: "team-key" })).result).toEqual({ ok: true, word: "ключ принят, отвечает big-1, 420 мс" });
    const asked = st!.proxy.of("proxy.run");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ pair: { key: "team-key", model: "big-1", protocol: "anthropic" } });
    const run = st!.sdk.cliCalls.at(-1)!;
    expect(run.env.ANTHROPIC_BASE_URL).toBe(st!.proxy.door);
    expect(run.env.CLAUDE_CODE_OAUTH_TOKEN).toMatch(/^r-[0-9a-f-]{36}\.stand-signature$/);
    // пропуска машины нет ни в аргументах, ни в окружении разового запуска
    expect(JSON.stringify([run.args, run.env])).not.toContain("home:k00001");
  });

  // чьё: код — отказ провайдера — исход проверки, а не отказ запроса
  it("key.check: провайдер отверг ключ — ответ ok: false словами самого claude, запрос не отказан", async () => {
    await keyStand(JSON.stringify({ is_error: true, result: "401 invalid x-api-key" }), 1);
    expect(await st!.request("key.check", { to: "@laptop", name: "team-key" })).toMatchObject({ ok: true, result: { ok: false, word: "401 invalid x-api-key" } });
  });

  it("key.check: ключа с таким именем нет — отказ no_key, разовый claude не запускался, секрет запуска у посредника не спрошен", async () => {
    await keyStand("{}");
    expect(await st!.request("key.check", { to: "@laptop", name: "ghost" })).toMatchObject({ ok: false, error: "no_key" });
    expect(st!.sdk.cliCalls.filter((c) => c.args.includes("-p"))).toHaveLength(0);
    expect(st!.proxy.of("proxy.run")).toHaveLength(0);
  });

  // чьё: тикет «Host без ключей», п. 1 — нет канала с посредником: отказ словом
  it("key.check: посредник не на связи — отказ словом, разовый claude не запускался", async () => {
    await keyStand("{}");
    st!.proxy.up = false;
    st!.proxy.drop();
    const r = await st!.request("key.check", { to: "@laptop", name: "team-key" });
    expect(r).toMatchObject({ ok: false, error: "no_proxy" });
    expect(st!.sdk.cliCalls.filter((c) => c.args.includes("-p"))).toHaveLength(0);
  });
});

describe("план v2: точки сами", () => {
  const line = (n: number) => JSON.stringify({ type: "user", uuid: `u${n}`, message: { content: `шаг ${n}` } }) + "\n";
  const fileOf = (s: { rec: { cwd: string; sessionId: string } }) => {
    const dir = memoryDir(s.rec.cwd);
    mkdirSync(dir, { recursive: true });
    return join(dir, `${s.rec.sessionId}.jsonl`);
  };

  const files = () => st!.services.of("points.put").filter((f) => (f as any).commit).map((f) => (f as any).files as Array<{ path: string; size: number }>);

  // чьё: эталон 1 «Машин и мест» — код пропускал конец хода раньше двух минут от прошлой точки, и снимка он не получал никогда: 170 сессий из 174 за сутки
  it("ход кончился через 10 с после снимка — следующий снимок не позже 2 минут, и в нём этот ход; ничего не менялось — снимка нет", async () => {
    st = await stand({ modules: [points()] });
    st.services.handlers["points.put"] = (f) => ({ upload: {}, done: !!f.commit });
    const { s } = await st.open("site");
    const file = fileOf(s), saved = () => files().length;
    await until(() => saved() === 1, "точка при открытии");
    writeFileSync(file, line(1));
    await st.turn(CS);
    await st.clock.due(SAVE_MS);
    await until(() => saved() === 2, "точка хода");
    st.clock.advance(10_000);
    writeFileSync(file, line(1) + line(2));
    await st.turn(CS);
    expect(saved()).toBe(2);
    await st.clock.due(SAVE_MS);
    await until(() => saved() === 3, "точка второго хода");
    expect(files().at(-1)![0]).toMatchObject({ path: `${s.rec.sessionId}.jsonl`, size: Buffer.byteLength(line(1) + line(2)) });
    await until(() => st!.journal().filter((l) => l.msg === "point").length === 3, "строки журнала");
    expect(st.journal().filter((l) => l.msg === "point").map((l) => l.waited)).toEqual([undefined, SAVE_MS, SAVE_MS]);
    expect(st.clock.pending()).not.toContain(SAVE_MS);
  });

  // чьё: договор «Машины и места», раздел 1 — «взятый ввод, правка записи»; не взятое сообщение обязано пережить смерть машины (эталон 5)
  it("сообщение в очереди занятой сессии и правка документа — тоже снимок: строки сессии в нём", async () => {
    st = await stand({ modules: [chat(), points()] });
    st.services.handlers["points.put"] = (f) => ({ upload: {}, done: !!f.commit });
    const { s, proc } = await st.open("site");
    await until(() => files().length === 1, "точка при открытии");
    proc.send({ type: "system", subtype: "session_state_changed", state: "running" });
    await until(() => s.state === "busy", "ход идёт");
    expect((await st.request("message", { to: CS, text: "и подвал" }, "pult~yuri@example.com")).ok).toBe(true);
    await st.clock.due(SAVE_MS);
    await until(() => files().length === 2, "точка очереди");
    expect((await st.request("session.update", { to: CS, patch: { title: "Сайт" } }, "pult~yuri@example.com")).ok).toBe(true);
    await st.clock.due(SAVE_MS);
    await until(() => files().length === 3, "точка правки");
  });

  // чьё: слово владельца 22 дек. — «хранить нужно только сессию, без файлов»; эталон 2 «Машин и мест»
  it("снимок не читает и не пишет в папке сессии: папки нет вовсе — точка снята, папка не появилась", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site");
    writeFileSync(fileOf(s), line(1));
    rmSync(s.rec.cwd, { recursive: true });
    expect((await st.request("points.save", { to: CS })).ok).toBe(true);
    expect(existsSync(s.rec.cwd)).toBe(false);
  });

  // чьё: договор «Машины и места», раздел 1 — «сохраняются все»: перемена, которую прежний Host не успел сохранить, не теряется
  it("Host ушёл раньше срока снимка: следующий снимает точку тем же сроком, хотя сессия больше не менялась", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site");
    await until(() => st!.services.of("points.put").length === 1, "точка при открытии");
    expect((await st.request("session.stop", { to: CS })).ok).toBe(true);
    await until(() => st!.journal().filter((l) => l.msg === "point").length === 2, "точка остановленной");
    expect((await st.request("session.update", { to: CS, patch: { title: "Сайт" } })).ok).toBe(true);
    const home = st.home;
    await st.stop();
    st = await stand({ home, modules: [points()] });
    accept();
    await st.clock.due(SAVE_MS);
    await until(() => st!.services.of("points.put").length === 1, "точка нового Host");
    expect((st.services.of("points.put")[0] as any).serial).toBe(s.rec.serial);
  });

  // устав: graceful shutdown — «доводит или отдаёт текущее»
  it("штатная остановка Host: идущая точка записана в архив до выхода", async () => {
    st = await stand({ modules: [points()] });
    accept();
    const { s } = await st.open("site");
    await until(() => st!.journal().some((l) => l.msg === "point"), "точка при открытии");
    writeFileSync(fileOf(s), line(1));
    let release = () => {};
    let written = false;
    st.services.handlers["points.put"] = () => new Promise((r) => (release = () => ((written = true), r({ upload: {}, done: true }))));
    const saving = st.request("points.save", { to: CS });
    await until(() => st!.services.of("points.put").length === 2, "точка пошла");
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
