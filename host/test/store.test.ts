// Хранилище Host: встроенная база, строка на «хозяин × сессия», один писатель.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});

describe("хранилище Host", () => {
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
  // чьё: решение совета потока 5 — перенос разовым скриптом агента, сверка содержимого, схема одна
  it("5 · скрипт переноса: файлы → база, которую открывает Host; сессии получают номера, разделы и ожидающие сообщения на месте", () => {
    const data = dir();
    const store = join(data, "store");
    mkdirSync(store);
    const waiting = { "m-1": { at: 5, rec: { kind: "in", id: "m-1", text: "привет" } } };
    writeFileSync(join(store, "core.json"), JSON.stringify({ sessions: [{ callsign: "a@m", spec: { name: "a", cwd: "~" }, cwd: "/", sessionId: "c-a", sdk: "1", stopped: false, by: "t", since: 1, waiting }, { callsign: "b@m", spec: { name: "b", cwd: "~" }, cwd: "/", sessionId: "c-b", sdk: "1", stopped: true, by: "t", since: 2 }] }));
    writeFileSync(join(store, "host-chat.json"), JSON.stringify({ machine: { port: 7 }, sessions: { "a@m": { unread: 2 }, "gone@m": { unread: 9 } } }));
    const move = join(import.meta.dirname, "../../tools/host-db/move.mjs");
    // новая сборка базы не знает (прежний Host ушёл из-за чужой выкладки) — перенос не делается, файлы на месте
    const builds = join(data, "builds");
    mkdirSync(join(builds, "7", "src"), { recursive: true });
    writeFileSync(join(builds, "7", "src", "main.ts"), "// сборка на файлах");
    const early = spawnSync(process.execPath, [move, data, "--builds", builds], { encoding: "utf8" });
    expect(JSON.parse(early.stdout)).toMatchObject({ ok: false });
    expect(readdirSync(store).sort()).toEqual(["core.json", "host-chat.json"]);
    mkdirSync(join(builds, "8", "src"), { recursive: true });
    writeFileSync(join(builds, "8", "src", "main.ts"), 'join(dir, "host.db")');
    const run = spawnSync(process.execPath, [move, data, "--builds", builds], { encoding: "utf8" });
    expect(JSON.parse(run.stdout)).toMatchObject({ ok: true, sessions: 2, sections: 2, inputs: 1, unconfirmed: ["a@m m-1"], skipped: ["host-chat/gone@m"] });
    expect(readdirSync(store).sort()).toEqual(["host.db", "moved"]);
    const d = new Disk(store);
    const recs = d.records();
    expect(recs.map((r) => r.callsign)).toEqual(["a@m", "b@m"]);
    expect(recs.every((r) => /^s-[0-9a-f-]{36}$/.test(r.serial))).toBe(true);
    expect("waiting" in recs[0]!).toBe(false);
    expect(d.inputs(recs[0]!.serial)).toEqual([["m-1", waiting["m-1"]]]);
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
    // повтор поверх базы — отказ; прежние файлы без переноса — Host не стартует (эталон 3)
    expect(existsSync(join(store, "moved", "core.json"))).toBe(true);
  });
});
