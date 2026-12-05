// Хранилище Host: встроенная база, строка на «хозяин × сессия», один писатель.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { Disk, StoreError, type CoreRecord } from "../src/core/store.ts";
import { FakeHolders, stand, type Stand } from "../stand/index.ts";

const dir = () => mkdtempSync(join(tmpdir(), "sb2-store-"));
const rec = (serial: string, callsign: string): CoreRecord => ({ serial, callsign, spec: { name: callsign.split("@")[0]!, cwd: "~" } as CoreRecord["spec"], cwd: "/", sessionId: `c-${serial}`, sdk: "1", stopped: false, by: "t", since: 1 });
/** Другой процесс открывает ту же базу, как открыл бы её второй Host: одна строка — «opened» или «refused». */
const other = (d: string) =>
  spawnSync(process.execPath, ["-e", `const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.argv[1]);try{db.exec("pragma busy_timeout=0;pragma locking_mode=exclusive;begin immediate;commit");db.prepare("select count(*) n from session").get();console.log("opened")}catch(e){console.log("refused")}`, join(d, "host.db")], { encoding: "utf8" }).stdout.trim();

const WAITING = { "m-1": { at: 5, rec: { kind: "in", id: "m-1", text: "привет" } } };
/** Папка флота с хранилищем на прежних файлах: две сессии, раздел модуля, одно ожидающее сообщение. */
const fleetHome = () => {
  const home = dir();
  const store = join(home, "host", "data", "store");
  mkdirSync(store, { recursive: true });
  writeFileSync(join(store, "core.json"), JSON.stringify({ sessions: [{ callsign: "a@m", spec: { name: "a", cwd: "~" }, cwd: "/", sessionId: "c-a", sdk: "1", stopped: false, by: "t", since: 1, waiting: WAITING }, { callsign: "b@m", spec: { name: "b", cwd: "~" }, cwd: "/", sessionId: "c-b", sdk: "1", stopped: true, by: "t", since: 2 }] }));
  writeFileSync(join(store, "host-chat.json"), JSON.stringify({ machine: { port: 7 }, sessions: { "a@m": { unread: 2 }, "gone@m": { unread: 9 } } }));
  return home;
};
/** Сборка Host в папке флота: с базой или на файлах. Собирается рядом и встаёт на место переименованием: сторож видит либо ничего, либо готовую сборку. */
const build = (home: string, n: number, db: boolean) => {
  const draft = join(home, "host", `${n}.draft`);
  mkdirSync(join(draft, "src"), { recursive: true });
  writeFileSync(join(draft, "src", "main.ts"), db ? 'join(dir, "host.db")' : "// сборка на файлах");
  renameSync(draft, join(home, "host", String(n)));
};
/** Процесс на месте Host с записью держателя procs/host.json. */
const fakeHost = (home: string, tag: number) => {
  const p = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  spawned.push(p);
  mkdirSync(join(home, "procs"), { recursive: true });
  writeFileSync(join(home, "procs", "host.json"), JSON.stringify({ id: "host", owner: "keeper", pid: p.pid, tag: String(tag) }));
  return p;
};
/** Сторож переноса на папке флота: его строки вывода — сигналы; line — следующая строка, exit — код выхода. */
const watch = (home: string) => {
  const p = spawn(process.execPath, [join(import.meta.dirname, "../../tools/host-db/move.mjs"), "--watch", "--home", home, "--pause", "10"], { stdio: ["ignore", "pipe", "inherit"] });
  spawned.push(p);
  const lines: Array<Record<string, unknown>> = [];
  let taken = 0;
  let wake = () => {};
  createInterface({ input: p.stdout }).on("line", (l) => (lines.push(JSON.parse(l)), wake()));
  const exit = new Promise<number | null>((done) => p.once("close", (code) => (done(code), wake())));
  const line = async (): Promise<Record<string, unknown> | undefined> => {
    while (taken === lines.length && p.exitCode === null) await new Promise<void>((r) => (wake = r));
    return lines[taken++];
  };
  return { lines, line, exit };
};
const journal = (home: string) => readdirSync(join(home, "journal")).flatMap((f) => readFileSync(join(home, "journal", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>));

const spawned: ChildProcess[] = [];
let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const p of spawned.splice(0)) p.kill();
});

describe("хранилище Host", () => {
  // чьё: тикет pmx6r0757-81 (hostcore-store-1) — цена записи хранилища видна в окне счётчиков ядра
  it("счётчик записи: строка — одна запись, операция из нескольких строк — одна запись; чтение в счёт не идёт; у Host записи — в окне ядра", async () => {
    const took: number[] = [];
    const d = new Disk(dir(), (ms) => took.push(ms));
    d.saveRecord(rec("s-1", "a@m"));
    d.section("mod", "s-1").set({ n: 1 });
    d.section("mod", "s-1").get();
    d.records();
    expect(took).toHaveLength(2);
    d.dropSession("s-1");
    expect(took).toHaveLength(3);
    expect(took.every((ms) => ms >= 0)).toBe(true);
    d.close();
    st = await stand();
    st.kernel.meter.take();
    await st.open("site");
    const w = st.kernel.meter.take().times["store.write"]!;
    expect(w.n).toBeGreaterThan(0);
    expect([typeof w.p50, typeof w.p95]).toEqual(["number", "number"]);
  });

  // чьё: решение 8 целевой архитектуры — строка на «хозяин × сессия»
  it("1 · правка раздела одной сессии меняет одну строку: соседние разделы и записи сессий прежние", () => {
    const d = new Disk(dir());
    d.saveRecord(rec("s-1", "a@m"));
    d.saveRecord(rec("s-2", "b@m"));
    d.section("mod", "s-1").set({ n: 1 });
    d.section("mod", "s-2").set({ n: 2 });
    d.section("mod").set({ machine: true });
    expect(d.section<{ n: number }>("mod", "s-1").update((v) => ({ n: v!.n + 10 }))).toEqual({ n: 11 });
    expect(d.section("mod", "s-2").get()).toEqual({ n: 2 });
    expect(d.section("mod").get()).toEqual({ machine: true });
    expect(d.records().map((r) => r.callsign)).toEqual(["a@m", "b@m"]);
    d.dropSession("s-1");
    expect(d.section("mod", "s-1").get()).toBeUndefined();
    expect(d.section("mod", "s-2").get()).toEqual({ n: 2 });
    expect(d.records().map((r) => r.serial)).toEqual(["s-2"]);
    d.close();
  });

  // чьё: решение совета потока 5 — замок берётся записью на старте
  it("2 · второй процесс на той же папке получает отказ; после выхода первого база открывается с прежними строками", () => {
    const d = dir();
    const first = new Disk(d);
    first.section("mod").set({ n: 1 });
    first.close();
    // база уже есть: замок берёт и Host, который ничего ещё не писал
    const held = new Disk(d);
    expect(other(d)).toBe("refused");
    expect(() => new Disk(d)).toThrow(StoreError);
    held.close();
    expect(other(d)).toBe("opened");
    const next = new Disk(d);
    expect(next.section("mod").get()).toEqual({ n: 1 });
    next.close();
  });

  // чьё: условие совета — Host с пустой базой при старых записях не стартует
  it("3 · в папке хранилища прежние файлы — хранилище не открывается: отказ словом", () => {
    const d = dir();
    writeFileSync(join(d, "core.json"), JSON.stringify({ sessions: [] }));
    expect(() => new Disk(d)).toThrow(/не перенесено/);
  });

  // чьё: решение совета потока 5 — причину отказа агент читает из журнала машины
  it("3а · Host на папке с прежними файлами не стартует, причина — строкой журнала машины", async () => {
    const home = dir();
    mkdirSync(join(home, "store"));
    writeFileSync(join(home, "store", "core.json"), JSON.stringify({ sessions: [] }));
    await expect(stand({ home })).rejects.toThrow(/не перенесено/);
    const lines = readdirSync(join(home, "journal")).flatMap((f) => readFileSync(join(home, "journal", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    expect(lines.find((l) => l.msg === "store")).toMatchObject({ level: "error", word: "check_failed", why: expect.stringContaining("move.mjs") });
  });

  // чьё: решение совета потока 5 — постоянное правило вместо частного случая с файлами
  it("4 · база пуста, а у держателей живой процесс сессии — Host не стартует и процесс не снимает", async () => {
    const first = await stand();
    const { proc } = await first.open("site");
    const holders: FakeHolders = first.holders;
    await first.kernel.shutdown("подмена");
    // новая папка данных — пустая база; держатели прежние
    st = await stand({ holders });
    expect(st.error?.message).toMatch(/в базе нет ни одной сессии/);
    expect(proc.alive).toBe(true);
  });
  // чьё: решение совета потока 5 — перенос скриптом агента, сверка содержимого, схема одна
  it("5 · сторож переноса: файлы → база, которую открывает Host; сессии получают номера, разделы и ожидающие сообщения на месте", async () => {
    const home = fleetHome();
    build(home, 8, true);
    const run = watch(home);
    expect(await run.exit).toBe(0);
    expect(run.lines.at(-1)).toMatchObject({ ok: true, sessions: 2, sections: 2, inputs: 1, unconfirmed: ["a@m m-1"], skipped: ["host-chat/gone@m"] });
    const store = join(home, "host", "data", "store");
    expect(readdirSync(store).sort()).toEqual(["core.json", "host.db", "moved"]);
    expect(readdirSync(join(store, "moved")).sort()).toEqual(["core.json", "host-chat.json"]);
    // итог — строкой store_move уровня info в журнале машины
    expect(journal(home).filter((l) => l.msg === "store_move")).toMatchObject([{ level: "info", part: "host", sessions: 2 }]);
    const d = new Disk(store);
    const recs = d.records();
    expect(recs.map((r) => r.callsign)).toEqual(["a@m", "b@m"]);
    expect(recs.every((r) => /^s-[0-9a-f-]{36}$/.test(r.serial))).toBe(true);
    expect("waiting" in recs[0]!).toBe(false);
    expect(d.inputs(recs[0]!.serial)).toEqual([["m-1", WAITING["m-1"]]]);
    expect(d.section("host-chat", recs[0]!.serial).get()).toEqual({ unread: 2 });
    expect(d.section("host-chat").get()).toEqual({ port: 7 });
    d.close();
    // схема перенесённой базы — та же, что заводит сам Host
    const schema = (path: string) => {
      const db = new DatabaseSync(path);
      const rows = (db.prepare("select name, sql from sqlite_master order by name").all() as Array<{ name: string; sql: string | null }>).map((r) => [r.name, (r.sql ?? "").toLowerCase().replace(/if not exists /g, "").replace(/\s+/g, " ")]);
      db.close();
      return rows;
    };
    const fresh = dir();
    new Disk(fresh).close();
    expect(schema(join(store, "host.db"))).toEqual(schema(join(fresh, "host.db")));
    // переносить больше нечего: повторный сторож выходит с кодом 0, ничего не трогая
    const again = watch(home);
    expect(await again.exit).toBe(0);
    expect(again.lines).toMatchObject([{ ok: true, why: expect.stringContaining("переносить нечего") }]);
    expect(readdirSync(store).sort()).toEqual(["core.json", "host.db", "moved"]);
  });

  // чьё: слово ведущей потока 5 — откат на сборку без базы после переноса не губит сессии
  it("5а · метка на месте core.json: прежний Host на ней падает при чтении, новый её пропускает; настоящий core.json — по-прежнему отказ", async () => {
    const home = fleetHome();
    build(home, 8, true);
    expect(await watch(home).exit).toBe(0);
    const store = join(home, "host", "data", "store");
    // так читает прежний Host — до снятия процессов сессий; исключение останавливает его старт
    expect(() => JSON.parse(readFileSync(join(store, "core.json"), "utf8")).sessions).toThrow(SyntaxError);
    new Disk(store).close();
    writeFileSync(join(store, "core.json"), JSON.stringify({ sessions: [] }));
    expect(() => new Disk(store)).toThrow(/не перенесено/);
  });

  // чьё: слово ведущей потока 5 — сторож ждёт без предела и переносит один раз
  it("5б · сторож ждёт, пока новая сборка базы не знает и пока жив Host сборки без базы; Host вышел — переносит", async () => {
    const home = fleetHome();
    build(home, 7, false);
    const host = fakeHost(home, 7);
    const run = watch(home);
    expect(await run.line()).toMatchObject({ wait: expect.stringContaining("(7) базы не знает") });
    build(home, 8, true);
    expect(await run.line()).toMatchObject({ wait: "жив Host сборки 7 без базы" });
    expect(readdirSync(join(home, "host", "data", "store")).sort()).toEqual(["core.json", "host-chat.json"]);
    host.kill();
    expect(await run.exit).toBe(0);
    expect(run.lines.at(-1)).toMatchObject({ ok: true, sessions: 2 });
    expect(journal(home).map((l) => l.msg)).toEqual(["store_watch", "store_watch", "store_move"]);
  });

  // чьё: слово ведущей потока 5 — запись о процессе Host, оставшаяся от мёртвого процесса, сторожа не держит
  it("5в · запись procs/host.json осталась от мёртвого процесса — сторож Host живым не считает и переносит", async () => {
    const home = fleetHome();
    build(home, 7, false);
    build(home, 8, true);
    const host = fakeHost(home, 7);
    const gone = new Promise((done) => host.once("exit", done));
    host.kill();
    await gone;
    const run = watch(home);
    expect(await run.exit).toBe(0);
    expect(run.lines).toMatchObject([{ ok: true, sessions: 2 }]);
  });

  // чьё: код — служба машины стартует новую сборку сразу за остановкой прежней: перенос не ждёт её выхода
  it("5г · жив Host сборки с базой — сторож переносит, не дожидаясь его выхода", async () => {
    const home = fleetHome();
    build(home, 8, true);
    const host = fakeHost(home, 8);
    const run = watch(home);
    expect(await run.exit).toBe(0);
    expect(run.lines).toMatchObject([{ ok: true, sessions: 2 }]);
    host.kill();
  });

  // чьё: находка совета о выкладке прода — сторож, оборванный на постановке базы, доводит её со следующего запуска, а не отказывает вечно
  it("5д · база на месте, прежний файл остался, метки нет — сторож доводит постановку: файл в moved, метка, база открывается", async () => {
    const home = fleetHome();
    build(home, 8, true);
    expect(await watch(home).exit).toBe(0);
    const store = join(home, "host", "data", "store");
    // состояние оборванной постановки: база встала, один прежний файл не ушёл, метка не записана
    renameSync(join(store, "moved", "host-chat.json"), join(store, "host-chat.json"));
    rmSync(join(store, "core.json"));
    expect(() => new Disk(store)).toThrow(/не перенесено/);
    const run = watch(home);
    expect(await run.exit).toBe(0);
    expect(run.lines).toMatchObject([{ ok: true, finished: 1 }]);
    expect(readdirSync(store).sort()).toEqual(["core.json", "host.db", "moved"]);
    expect(readdirSync(join(store, "moved")).sort()).toEqual(["core.json", "host-chat.json"]);
    expect(readFileSync(join(store, "core.json"), "utf8")).toMatch(/^перенесено в host.db/);
    expect(journal(home).filter((l) => l.msg === "store_move")).toMatchObject([{ level: "info", sessions: 2 }, { level: "info", finished: 1 }]);
    const d = new Disk(store);
    expect(d.records().map((r) => r.callsign)).toEqual(["a@m", "b@m"]);
    d.close();
    // база, которую Host уже открывал, рядом с прежним файлом — не постановка: отказ строкой error, файл на месте
    writeFileSync(join(store, "host-chat.json"), JSON.stringify({ sessions: {} }));
    const refused = watch(home);
    expect(await refused.exit).toBe(1);
    expect(refused.lines).toMatchObject([{ ok: false, why: expect.stringContaining("уже открывал Host") }]);
    expect(journal(home).at(-1)).toMatchObject({ msg: "store_move", level: "error" });
    expect(readdirSync(store)).toContain("host-chat.json");
  });

  // чьё: находка совета о выкладке прода — ни один сбой постановки не уходит мимо строки журнала
  it("5е · прежний файл не уходит в moved — строка store_move error с именем файла, код 1; помеха ушла — сторож доводит", async () => {
    const home = fleetHome();
    build(home, 8, true);
    const store = join(home, "host", "data", "store");
    // на месте host-chat.json в moved — непустая папка: переименование на неё отказывает на любой ОС
    mkdirSync(join(store, "moved", "host-chat.json", "x"), { recursive: true });
    const run = watch(home);
    expect(await run.exit).toBe(1);
    expect(run.lines).toMatchObject([{ ok: false, why: expect.stringContaining("host-chat.json") }]);
    expect(journal(home)).toMatchObject([{ msg: "store_move", level: "error" }]);
    expect(readdirSync(store).sort()).toEqual(["host-chat.json", "host.db", "moved"]);
    rmSync(join(store, "moved", "host-chat.json"), { recursive: true });
    const again = watch(home);
    expect(await again.exit).toBe(0);
    expect(again.lines).toMatchObject([{ ok: true, finished: 1 }]);
    const d = new Disk(store);
    expect(d.records().map((r) => r.callsign)).toEqual(["a@m", "b@m"]);
    d.close();
  });

  // чьё: голос совета о выкладке прода — чтение записи Host в момент, когда её пишут или стирают, сторожа не роняет
  it("5ж · procs/host.json лежит обрывком — сторож жив и называет причину; запись стёрта — переносит", async () => {
    const home = fleetHome();
    build(home, 8, true);
    mkdirSync(join(home, "procs"), { recursive: true });
    writeFileSync(join(home, "procs", "host.json"), '{"id":"host","pid":');
    const run = watch(home);
    expect(await run.line()).toMatchObject({ wait: expect.stringContaining("не прочиталось") });
    expect(readdirSync(join(home, "host", "data", "store")).sort()).toEqual(["core.json", "host-chat.json"]);
    rmSync(join(home, "procs", "host.json"));
    expect(await run.exit).toBe(0);
    expect(run.lines.at(-1)).toMatchObject({ ok: true, sessions: 2 });
    expect(journal(home).map((l) => l.msg)).toEqual(["store_watch", "store_move"]);
  });
});
