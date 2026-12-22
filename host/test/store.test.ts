// Хранилище Host: встроенная база, строка на «хозяин × сессия», один писатель.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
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

  // чьё: решение совета потока 5 — причину отказа агент читает из журнала машины
  it("3 · Host на базе другой схемы не стартует, причина — строкой журнала машины", async () => {
    const home = dir();
    mkdirSync(join(home, "store"));
    const db = new DatabaseSync(join(home, "store", "host.db"));
    db.exec("pragma user_version = 9");
    db.close();
    await expect(stand({ home })).rejects.toThrow(/схема 9/);
    const lines = readdirSync(join(home, "journal")).flatMap((f) => readFileSync(join(home, "journal", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    expect(lines.find((l) => l.msg === "store")).toMatchObject({ level: "error", word: "check_failed", why: expect.stringContaining("схема 9") });
  });

  // чьё: решение совета потока 5 — постоянное правило вместо частного случая с файлами
  it("4 · база пуста, а у держателей живой процесс сессии — Host не стартует и процесс не снимает", async () => {
    const first = await stand();
    const { proc } = await first.open("site");
    const holders: FakeHolders = first.holders;
    await first.kernel.shutdown("подмена");
    // новая папка данных — пустая база; держатели прежние
    st = await stand({ holders, refused: true });
    expect(st.error?.message).toMatch(/в базе нет ни одной сессии/);
    expect(proc.alive).toBe(true);
  });
});
