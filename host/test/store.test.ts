// Хранилище Host: встроенная база, строка на «хозяин × сессия», один писатель.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Disk, StoreError, type CoreRecord } from "../src/core/store.ts";
import { FakeHolders, stand, type Stand } from "../stand/index.ts";

const dir = () => mkdtempSync(join(tmpdir(), "sb2-store-"));
const rec = (sid: string, callsign: string): CoreRecord => ({ sid, callsign, spec: { name: callsign.split("@")[0]!, cwd: "~" } as CoreRecord["spec"], cwd: "/", sessionId: `c-${sid}`, sdk: "1", stopped: false, by: "t", since: 1 });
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
    expect(d.records().map((r) => r.sid)).toEqual(["s-2"]);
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
});
