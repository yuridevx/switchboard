import { afterEach, describe, expect, it } from "vitest";
import { Refusal, Serial } from "@sb/protocol";
import type { Module } from "../src/core/contract.ts";
import { SERVERS_WAIT } from "../src/core/engine/claude.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { FakeHolders, FakeProxy, PINNED, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

describe("ядро Host", () => {
  it("открытие: документ в хранилище, процесс у держателя, строка в картине, сервер инструментов флота — дверь посредника с секретом сессии", async () => {
    st = await stand();
    const { s, proc, q } = await st.open("site", { model: "claude-fable-5-2" });
    expect(s.state).toBe("idle");
    expect(proc.alive).toBe(true);
    const opts = q.options as Record<string, any>;
    expect(opts.model).toBe("claude-fable-5-2");
    expect(opts.permissionMode).toBe("bypassPermissions");
    // чьё: дизайн «посредник — часть машины», блок «инструменты»: адрес — дверь посредника, вместо пропуска машины — секрет сессии, позывной сессия не называет
    expect(opts.mcpServers.fleet).toEqual({ type: "http", url: `${st.proxy.door}/mcp`, headers: { Authorization: `Bearer ${FakeProxy.secretOf(s.rec.serial)}` } });
    expect(opts.systemPrompt.append).toContain("site@laptop");
    // правила флота Claude Code показывает сам — инструкциями сервера: второй раз в добавке их нет
    expect(opts.systemPrompt.append).not.toContain("Необратимое");
    // чьё: замер рабочего флота 24 дек. 2026 — давние сессии сторожат свою фоновую работу циклом; о её конце Claude Code говорит сам, поэтому строка только у него
    expect(opts.systemPrompt.append).toContain("её конец разбудит тебя сам");
    expect(opts.env.DISABLE_UPDATES).toBe("1");
    // чьё: дизайн часов флота, развилка 1 закрыта рекомендованным (слово пользователя 19 нояб. — «делай»): таймер Claude Code в сессиях флота выключен
    expect(opts.env.CLAUDE_CODE_DISABLE_CRON).toBe("1");
    // чьё: w1734 — молчащий сервер инструментов первый ход не держит; что предел делает, держит servers-wait.test.ts
    expect(opts.env).toMatchObject(SERVERS_WAIT);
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
    expect(st.journal().find((l) => l.msg === "link_closed")).toMatchObject({ level: "info" });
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
          if (v !== "main" && v !== "work") throw new Refusal("no_account", `очереди ${String(v)} нет`);
        },
      },
    };
    st = await stand({ modules: [owner] });
    const { s } = await st.open("site", { key: "main" });
    const bad = await st.request("session.update", { to: "site@laptop", patch: { key: "nope", effort: "high" } });
    expect(bad).toMatchObject({ ok: false, error: "no_account" });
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
    st = await stand({ modules: [a, b], refused: true });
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

  it("ошибка обработчика — module_failed и строка журнала", async () => {
    const m: Module = {
      name: "host-machine",
      requests: {
        "machine.dirs"() {
          throw new Error("сломалось");
        },
      },
    };
    st = await stand({ modules: [m] });
    const bad = await st.request("machine.dirs", { to: "@laptop" });
    expect(bad).toMatchObject({ ok: false, error: "module_failed" });
    expect(st.journal().some((l) => l.level === "error" && l.word === "module_failed" && l.module === "host-machine")).toBe(true);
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

  // чьё: слово пользователя 15 нояб. — одна форма входящего: первая задача при открытии — тем же тегом
  it("сессия открыла сессию: она стоит под открывшей, первая задача приходит тегом с отправителем", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("lead");
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir }, prompt: "проверь тесты" }, "lead@laptop");
    expect(r.ok).toBe(true);
    const kid = st.kernel.sessions.get("kid@laptop")!;
    expect([kid.rec.spec.under, kid.rec.by]).toEqual([st.kernel.sessions.get("lead@laptop")!.rec.serial, "lead@laptop"]);
    await until(() => st!.proc("kid@laptop").inputs.length === 1, "задача дошла");
    expect(st.proc("kid@laptop").inputs[0]!.message.content).toBe('<fleet from="lead@laptop" kind="message">\nпроверь тесты\n</fleet>');
  });

  // чьё: слово пользователя 23 нояб. — «возможность у сессии удалять парента и просто держать в руте проекта из мсп»
  it("дочь сама встала в корень: верхней нет ни в документе, ни в строке картины", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("lead");
    await st.request("session.open", { to: "@laptop", spec: { name: "kid", cwd: st.dir }, prompt: "проверь тесты" }, "lead@laptop");
    await until(() => st!.proc("kid@laptop").inputs.length === 1, "задача дошла");
    expect(await st.request("session.update", { to: "kid@laptop", place: { under: null } }, "kid@laptop")).toMatchObject({ ok: true });
    expect(st.kernel.sessions.get("kid@laptop")!.rec.spec).not.toHaveProperty("under");
    expect(st.link.rows("kid@laptop").at(-1)!.row).not.toHaveProperty("spec.under");
  });

  // чьё: карточка web-Work-10: договор принимает null и для этих полей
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

  it("session.call: метод договора идёт в SDK; у остановленной — отказ stopped", async () => {
    st = await stand();
    await st.open("site");
    expect((await st.request("session.call", { to: "site@laptop", method: "contextUsage" })).ok).toBe(true);
    expect(st.sdk.last("site@laptop")!.calls.at(-1)!.name).toBe("getContextUsage");
    await st.request("session.stop", { to: "site@laptop" });
    expect(await st.request("session.call", { to: "site@laptop", method: "interrupt" })).toMatchObject({ ok: false, error: "stopped" });
  });

  // чьё: дизайн «Машины и места», «Дорога к машине одна» — права считает вход служб, второго расчёта нет
  it("запрос другой машине и Keeper своей — входом служб, соединением не идёт; просит сессия — от её имени, служебное — от имени машины", async () => {
    st = await stand({ modules: [chat()] });
    await st.open("site");
    const SITE = "site@laptop", h = st.services.handlers;
    h["session.stop"] = () => ({});
    h["message"] = () => ({ queued: true });
    h["notice"] = () => ({});
    h["shell.kill"] = () => ({ run: "r1", state: "killed", started: 1 });
    const { message, notice, sessionStop, shellKill } = await import("@sb/protocol");
    await expect(st.kernel.call(sessionStop, { to: "docs@server" })).resolves.toEqual({});
    await st.kernel.call(message, { to: "docs@server", text: "привет" }, { from: SITE });
    await st.kernel.call(notice, { to: "docs@server", kind: "news", text: "весть" }, { from: SITE });
    await st.kernel.call(shellKill, { to: "@laptop", run: "r1" }, { from: "pult~yuri@example.com" });
    const sent = ["session.stop", "message", "notice", "shell.kill"];
    expect(sent.map((type) => st!.services.of(type).map((f) => f.from))).toEqual([["@laptop"], [SITE], ["@laptop"], ["@laptop"]]);
    expect(st.link.sent.filter((f) => sent.includes(f.type))).toEqual([]);
    // своей сессии — у себя, мимо служб
    await st.kernel.call(message, { to: SITE, text: "себе" }, { from: "docs@server" });
    expect(st.services.of("message")).toHaveLength(1);
  });

  it("штатная остановка: процессы остаются у держателей, выход 0", async () => {
    st = await stand();
    const { proc } = await st.open("site");
    await st.kernel.shutdown("SIGTERM");
    expect(st.exits).toEqual([0]);
    expect(proc.alive).toBe(true);
    expect(await st.request("session.stop", { to: "site@laptop" })).toMatchObject({ ok: false, error: "shutting_down" });
  });
});
