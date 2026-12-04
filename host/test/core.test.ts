import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Refusal, Serial } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeHolders, PINNED, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

describe("ядро Host", () => {
  it("открытие: документ в хранилище, процесс у держателя, строка в картине, сервер инструментов флота с позывным", async () => {
    st = await stand();
    const { s, proc, q } = await st.open("site", { model: "claude-fable-5-2" });
    expect(s.state).toBe("idle");
    expect(proc.alive).toBe(true);
    const opts = q.options as Record<string, any>;
    expect(opts.model).toBe("claude-fable-5-2");
    expect(opts.permissionMode).toBe("bypassPermissions");
    expect(opts.mcpServers.fleet).toEqual({ type: "http", url: "https://fleet.test/mcp", headers: { Authorization: "Bearer home:k00001:0123456789abcdef0123", "x-sb-as": "site@laptop" } });
    expect(opts.systemPrompt.append).toContain("site@laptop");
    expect(opts.env.DISABLE_UPDATES).toBe("1");
    // чьё: дизайн «Фабрика», развилка 1 закрыта рекомендованным (слово пользователя 19 нояб. — «делай»): таймер Claude Code в сессиях флота выключен
    expect(opts.env.CLAUDE_CODE_DISABLE_CRON).toBe("1");
    const last = st.link.rows("site@laptop").at(-1)!;
    expect(last.row).toMatchObject({ callsign: "site@laptop", state: "idle", by: "pult~yuri@example.com", spec: { name: "site", model: "claude-fable-5-2" } });
    expect(st.kernel.disk.records()[0]).toMatchObject({ callsign: "site@laptop", spec: { name: "site" } });
    // строка сессии несёт её постоянный номер — тот же, что в записи хранилища, вида договора
    const { serial } = last.row as { serial?: string };
    expect(serial).toBe(st.kernel.disk.records()[0]!.serial);
    expect(Serial.safeParse(serial).success).toBe(true);
  });

  it("подключение: снимок machine.hello со строками сессий", async () => {
    st = await stand();
    await st.open("site");
    st.link.drop();
    st.link.open();
    const hello = st.link.of("machine.hello").at(-1)!;
    expect(hello).toMatchObject({ build: 1, sdk: PINNED });
    expect((hello.sessions as any[]).map((r) => r.callsign)).toEqual(["site@laptop"]);
  });

  it("документ: негодный ключ отказан хозяином, документ цел", async () => {
    const owner: Module = {
      name: "host-accounts",
      spec: {
        key(v) {
          if (v !== "main" && v !== "work") throw new Refusal("unknown_account", `очереди ${String(v)} нет`);
        },
      },
    };
    st = await stand({ modules: [owner] });
    const { s } = await st.open("site", { key: "main" });
    const bad = await st.request("session.update", { to: "site@laptop", patch: { key: "nope", effort: "high" } });
    expect(bad).toMatchObject({ ok: false, error: "unknown_account" });
    expect(s.rec.spec).toMatchObject({ key: "main" });
    expect(s.rec.spec.effort).toBeUndefined();
    const good = await st.request("session.update", { to: "site@laptop", patch: { key: "work", effort: "high" } });
    expect(good.ok).toBe(true);
    expect(s.rec.spec).toMatchObject({ key: "work", effort: "high" });
    expect(st.sdk.last("site@laptop")!.calls.map((c) => c.name)).toContain("applyFlagSettings");
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ spec: { key: "work", effort: "high" } });
  });

  it("неназванный ключ документа ставит его хозяин: значение записано в документ; хозяин отказал — сессия не открыта", async () => {
    let only: string | undefined = "main";
    const owner: Module = { name: "host-accounts", spec: { key() {} }, fill: { key: () => { if (!only) throw new Refusal("key_required", "назовите провайдера"); return only; } } };
    st = await stand({ modules: [owner] });
    const { s } = await st.open("site");
    expect(s.rec.spec.key).toBe("main");
    expect((await st.open("named", { key: "review" })).s.rec.spec.key).toBe("review");
    only = undefined;
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "x", cwd: st.dir } })).toMatchObject({ ok: false, error: "key_required" });
    expect(st.kernel.sessions.has("x@laptop")).toBe(false);
  });

  it("у ключа документа и у запроса один хозяин: два — Host не стартует", async () => {
    const a: Module = { name: "a", spec: { slot() {} } };
    const b: Module = { name: "b", spec: { slot() {} }, requests: { "session.open": () => ({}) } };
    st = await stand({ modules: [a, b] });
    expect(st.error?.reasons.join("\n")).toMatch(/ключ документа slot: два хозяина — a и b/);
    expect(st.error?.reasons.join("\n")).toMatch(/запрос session.open: два хозяина — host и b/);
  });

  it("процесс умер — один resume; второй сбой до готовности — failed с причиной в строке", async () => {
    st = await stand();
    const { s, proc } = await st.open("site");
    proc.exit(1, "упал");
    await until(() => st!.holders.spawns.length === 2 && s.state === "idle", "resume");
    expect(st.sdk.of("site@laptop")).toHaveLength(2);
    expect((st.sdk.last("site@laptop")!.options as any).resume).toBe(s.rec.sessionId);
    // снова упал, и новый процесс не дошёл до готовности — второй сбой подряд
    st.holders.failInitNext = 1;
    st.holders.procs.get("site@laptop")!.exit(1, "упал снова");
    await until(() => st!.holders.procs.get("site@laptop")?.failInit, "неготовый процесс");
    st.holders.procs.get("site@laptop")!.exit(1, "не поднялся");
    await until(() => s.state === "failed", "failed");
    expect(st.link.rows("site@laptop").at(-1)!.row).toMatchObject({ state: "failed", error: expect.stringContaining("второй сбой до готовности") });
    expect(st.holders.spawns).toHaveLength(3);
  });

  it("подмена Host: процессы те же, новый Host подключается к держателю", async () => {
    const holders = new FakeHolders();
    const first = await stand({ holders });
    const { proc, s } = await first.open("site");
    const sessionId = s.rec.sessionId;
    await first.kernel.shutdown("подмена");
    expect(proc.alive).toBe(true);
    st = await stand({ holders, home: first.home });
    const again = st.kernel.sessions.get("site@laptop")!;
    await until(() => again.state === "idle", "attach");
    expect(st.holders.procs.get("site@laptop")).toBe(proc);
    expect(proc.initializes).toBe(2);
    expect(holders.spawns).toHaveLength(1);
    // запись о процессе сессии называет программу сессии: имя харнеса и версию SDK, файл — команда запуска
    expect(holders.spawns[0]!.program).toEqual({ name: "claude", version: PINNED });
    expect(holders.ops.filter((o) => o.op === "attach")).toHaveLength(2);
    expect((st.sdk.last("site@laptop")!.options as any).resume).toBe(sessionId);
  });

  it("ошибка обработчика — module_failed и строка журнала; следующий запрос обслужен", async () => {
    let n = 0;
    const m: Module = {
      name: "host-shell",
      requests: {
        "shell.info"() {
          if (n++ === 0) throw new Error("сломалось");
          return { os: "linux", shells: ["bash"], home: "/home/u" };
        },
      },
    };
    st = await stand({ modules: [m] });
    const bad = await st.request("shell.info", { to: "@laptop" });
    expect(bad).toMatchObject({ ok: false, error: "module_failed" });
    const good = await st.request("shell.info", { to: "@laptop" });
    expect(good).toMatchObject({ ok: true, result: { os: "linux" } });
    expect(st.journal().some((l) => l.level === "error" && l.word === "module_failed" && l.module === "host-shell")).toBe(true);
  });

  it("запрос неизвестного имени — unknown_request; негодный ввод — bad_input; чужая сессия — not_found", async () => {
    st = await stand();
    expect(await st.request("nope.nope", {})).toMatchObject({ ok: false, error: "unknown_request" });
    // с from в документе называют только отличия, поэтому ввод не по договору — поле не того вида
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "x", cwd: 5 } })).toMatchObject({ ok: false, error: "bad_input" });
    expect(await st.request("session.stop", { to: "ghost@laptop" })).toMatchObject({ ok: false, error: "not_found" });
  });

  it("на каждый запрос — строка журнала с trace и отрезок host в ответе", async () => {
    st = await stand();
    const r = await st.request("session.stop", { to: "ghost@laptop" });
    expect(r.spans).toEqual([{ part: "host", ms: expect.any(Number) }]);
    expect(r.trace).toMatch(/^t/);
    const line = st.journal().find((l) => l.msg === "request" && l.trace === r.trace)!;
    expect(line).toMatchObject({ part: "host", type: "session.stop", ok: false, word: "not_found", from: "pult~yuri@example.com", machine: "laptop" });
  });

  // чьё: код — «итог придёт сам»; слово пользователя 15 нояб. — одна форма входящего: первая задача при открытии — тем же тегом, видом task
  it("родитель дал задачу, дочь ответила: родителю пришёл итог видом result; ход по слову человека после сдачи родителю не уходит", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("lead");
    // дочь открыта сессией lead: parent ставит ядро, первое сообщение — задача от родителя
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir }, prompt: "проверь тесты" }, "lead@laptop");
    expect(r.ok).toBe(true);
    const kid = st.kernel.sessions.get("kid@laptop")!;
    expect(kid.rec.spec.parent).toBe("lead@laptop");
    await until(() => st!.proc("kid@laptop").inputs.length === 1, "задача дошла");
    expect(st.proc("kid@laptop").inputs[0]!.message.content).toBe('<fleet from="lead@laptop" kind="task">\nпроверь тесты\n</fleet>');
    await st.turn("kid@laptop", [], "тесты зелёные");
    await until(() => st!.proc("lead@laptop").inputs.length === 1, "итог у родителя");
    expect(st.proc("lead@laptop").inputs[0]!.message.content).toBe('<fleet from="kid@laptop" kind="result">\nтесты зелёные\n</fleet>');
    // ход, начатый человеком, родителю не уходит
    await st.request("message", { to: "kid@laptop", text: "а теперь линтер" });
    await st.turn("kid@laptop", [], "линтер чист");
    await st.settle("lead@laptop");
    expect(st.proc("lead@laptop").inputs).toHaveLength(1);
  });

  // чьё: слово пользователя 23 нояб. — «возможность у сессии удалять парента и просто держать в руте проекта из мсп»
  it("дочь сняла с себя родителя: в строке картины его нет, итог её хода родителю не уходит; ведомому — отказ словом", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("lead");
    await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir }, prompt: "проверь тесты" }, "lead@laptop");
    await until(() => st!.proc("kid@laptop").inputs.length === 1, "задача дошла");
    expect(await st.request("session.update", { to: "kid@laptop", patch: { parent: null } }, "kid@laptop")).toMatchObject({ ok: true });
    expect(st.kernel.sessions.get("kid@laptop")!.rec.spec).not.toHaveProperty("parent");
    expect(st.link.rows("kid@laptop").at(-1)!.row).not.toHaveProperty("spec.parent");
    await st.turn("kid@laptop", [], "тесты зелёные");
    await st.settle("lead@laptop");
    expect(st.proc("lead@laptop").inputs).toHaveLength(0);
    await st.request("session.update", { to: "lead@laptop", patch: {}, pair: true });
    expect(await st.request("session.update", { to: "lead-wing@laptop", patch: { parent: null } })).toMatchObject({ ok: false, error: "pair_inside" });
  });

  // чьё: карточка web-Work-10 — «договор принимает null для этих полей, как для ведомого и родителя»
  it("patch с null снимает проект, стиль и заголовок: ключей в документе и в строке картины нет", async () => {
    st = await stand({ modules: [chat()] });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [] }] });
    const { s } = await st.open("site", { project: "site", style: "Explanatory", title: "шапка" });
    expect(s.rec.spec).toMatchObject({ project: "site", style: "Explanatory", title: "шапка" });
    for (const key of ["project", "style", "title"]) {
      expect(await st.request("session.update", { to: "site@laptop", patch: { [key]: null } })).toMatchObject({ ok: true });
      expect(s.rec.spec).not.toHaveProperty(key);
      expect(st.link.rows("site@laptop").at(-1)!.row).not.toHaveProperty(`spec.${key}`);
    }
    expect(s.rec.spec.cwd).toBe(st.dir);
  });

  it("пара: стоп и удаление ведущего уносят ведомого", async () => {
    st = await stand();
    await st.open("wing");
    const { s } = await st.open("lead", { wing: "wing@laptop" });
    expect((await st.request("session.stop", { to: "lead@laptop" })).ok).toBe(true);
    expect(st.kernel.sessions.get("wing@laptop")!.state).toBe("stopped");
    expect(s.state).toBe("stopped");
    expect((await st.request("session.remove", { to: "lead@laptop" })).ok).toBe(true);
    expect([...st.kernel.sessions.keys()]).toEqual([]);
    expect(st.link.rows("wing@laptop").at(-1)!.row).toBeNull();
  });

  // чьё: тикет hostcore-sessions-11 (совет «ядро Host», третий круг): круг ведомых — запросы остановки без конца
  it("пара: ведомый «сама себе» и круг из двух сессий — отказ; документ прежний, остановка идёт", async () => {
    st = await stand();
    await st.open("a");
    await st.open("b");
    expect(await st.request("session.update", { to: "a@laptop", patch: { wing: "a@laptop" } })).toMatchObject({ ok: false, error: "bad_spec" });
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "c", cwd: st.dir, wing: "c@laptop" } })).toMatchObject({ ok: false, error: "bad_spec" });
    expect((await st.request("session.update", { to: "a@laptop", patch: { wing: "b@laptop" } })).ok).toBe(true);
    expect(await st.request("session.update", { to: "b@laptop", patch: { wing: "a@laptop" } })).toMatchObject({ ok: false, error: "bad_spec" });
    expect(st.kernel.sessions.get("b@laptop")!.rec.spec).not.toHaveProperty("wing");
    expect((await st.request("session.stop", { to: "a@laptop" })).ok).toBe(true);
    expect(st.kernel.sessions.get("b@laptop")!.state).toBe("stopped");
  });

  it("session.call: метод договора идёт в SDK; у остановленной — отказ stopped", async () => {
    st = await stand();
    await st.open("site");
    expect((await st.request("session.call", { to: "site@laptop", method: "contextUsage" })).ok).toBe(true);
    expect(st.sdk.last("site@laptop")!.calls.at(-1)!.name).toBe("getContextUsage");
    await st.request("session.stop", { to: "site@laptop" });
    expect(await st.request("session.call", { to: "site@laptop", method: "interrupt" })).toMatchObject({ ok: false, error: "stopped" });
  });

  it("запрос сессии другой машины уходит в соединение и ждёт ответ", async () => {
    st = await stand();
    st.link.answers["session.stop"] = (f) => ({ type: "reply", id: f.id!, ok: true, result: {} });
    const { sessionStop } = await import("@sb/protocol");
    await expect(st.kernel.call(sessionStop, { to: "docs@server" })).resolves.toEqual({});
    expect(st.link.of("session.stop")[0]).toMatchObject({ to: "docs@server", from: "@laptop" });
  });

  it("штатная остановка: процессы остаются у держателей, выход 0", async () => {
    st = await stand();
    const { proc } = await st.open("site");
    await st.kernel.shutdown("SIGTERM");
    expect(st.exits).toEqual([0]);
    expect(proc.alive).toBe(true);
    expect(await st.request("session.stop", { to: "site@laptop" })).toMatchObject({ ok: false, error: "shutting_down" });
  });

  // чьё: задача качества потока 4 (hostcore-kernel-14) — короткий корень дал бы вычислимые секреты сессий у прокси и двери хуков
  it("корневой секрет машины короче 32 байт — Host не стартует: отказ словом, причина в журнале, файл не тронут", async () => {
    for (const text of ["", "00".repeat(31), "не hex"]) {
      const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
      writeFileSync(join(home, "secret"), text);
      st = await stand({ home });
      expect(st.error?.reasons.join("\n")).toMatch(/корневой секрет машины .* байт вместо 32/);
      expect(st.journal().find((l) => l.msg === "gate" && String(l.why).includes("корневой секрет"))).toMatchObject({ level: "error", word: "check_failed" });
      expect(readFileSync(join(home, "secret"), "utf8")).toBe(text);
      await st.stop();
    }
  });

  it("корневой секрет машины в 32 байта — старт идёт; нового файла нет — встаёт целым, доступ только владельцу", async () => {
    const home = mkdtempSync(join(tmpdir(), "sb2-host-"));
    writeFileSync(join(home, "secret"), "ab".repeat(32));
    st = await stand({ home });
    expect(st.error).toBeUndefined();
    expect(readFileSync(join(home, "secret"), "utf8")).toBe("ab".repeat(32));
    await st.stop();
    st = await stand();
    expect(st.error).toBeUndefined();
    expect(readFileSync(join(st.home, "secret"), "utf8")).toMatch(/^[0-9a-f]{64}$/);
    expect(readdirSync(st.home)).not.toContain("secret.tmp");
    if (process.platform !== "win32") expect(statSync(join(st.home, "secret")).mode & 0o777).toBe(0o600);
  });
});
