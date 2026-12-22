// Процесс Host целиком: настоящий main.ts в чистом окружении и своей временной папке флота.
// Источник свойств — дизайн «Host и Keeper», шаг 1 (совет согласен), и карточки группы «ядро Host» hostcore-main-1 и hostcore-main-2.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Ready } from "@sb/protocol";
import { describe, expect, it } from "vitest";
import { Disk, SEATED } from "../src/core/store.ts";

const MAIN = join(import.meta.dirname, "..", "src", "main.ts");
const dir = () => mkdtempSync(join(tmpdir(), "sb2-main-"));
/** Запуск main: окружение — только названное; ввод открыт, пока его не закроет тест. ready — первая строка stdout пришла. */
function main(args: string[], env: Record<string, string>, cwd: string) {
  const child = spawn(process.execPath, [MAIN, ...args], { cwd, env: { PATH: process.env.PATH!, HOME: cwd, USERPROFILE: cwd, ...env }, stdio: ["pipe", "pipe", "pipe"] });
  let out = "", err = "";
  let line: () => void;
  const first = new Promise<void>((r) => (line = r));
  child.stdout.on("data", (d: Buffer) => ((out += d), out.includes("\n") && line()));
  child.stderr.on("data", (d: Buffer) => (err += d));
  const done = new Promise<number | null>((r) => child.on("close", (code) => (line(), r(code))));
  return { first, done, out: () => out.split("\n").filter(Boolean), err: () => err, end: () => child.stdin.end() };
}

describe("процесс Host", () => {
  it("--check: набор годен — одна строка JSON и код 0; ни в папке данных, ни в текущей папке ничего не появилось", async () => {
    const data = dir(), cwd = dir(), programs = dir();
    for (const name of ["holder", "claude", "agy"]) writeFileSync(join(programs, name), "");
    const p = main(["--check"], { SB_DATA: data, SB_HOLDER: join(programs, "holder"), SB_CLAUDE: join(programs, "claude"), SB_AGY: join(programs, "agy") }, cwd);
    expect(await p.done).toBe(0);
    expect(p.out()).toHaveLength(1);
    expect(JSON.parse(p.out()[0]!)).toMatchObject({ ok: true });
    expect(readdirSync(data)).toEqual([]);
    expect(readdirSync(cwd)).toEqual([]);
  });

  it("--check: файла по названному пути нет или путь claude или держателя не назван — код 1 и причина с именем переменной; путь agy не назван — годен", async () => {
    const programs = dir();
    for (const name of ["holder", "claude"]) writeFileSync(join(programs, name), "");
    const SB_HOLDER = join(programs, "holder");
    const p = main(["--check"], { SB_DATA: dir(), SB_HOLDER, SB_CLAUDE: join(programs, "claude"), SB_AGY: join(programs, "agy") }, dir());
    expect(await p.done).toBe(1);
    expect(JSON.parse(p.out()[0]!)).toMatchObject({ ok: false, why: expect.stringContaining("SB_AGY: файла программы нет") });
    const q = main(["--check"], { SB_DATA: dir(), SB_HOLDER, SB_AGY: join(programs, "claude") }, dir());
    expect(await q.done).toBe(1);
    expect(JSON.parse(q.out()[0]!)).toMatchObject({ ok: false, why: expect.stringContaining("нет SB_CLAUDE") });
    // без agy Host работает: сессии на аккаунтах Antigravity не запускаются
    const r = main(["--check"], { SB_DATA: dir(), SB_HOLDER, SB_CLAUDE: join(programs, "claude") }, dir());
    expect(await r.done).toBe(0);
    expect(JSON.parse(r.out()[0]!)).toMatchObject({ ok: true });
    // держатель нужен всегда: им Host запускает сессии
    const h = main(["--check"], { SB_DATA: dir(), SB_CLAUDE: join(programs, "claude") }, dir());
    expect(await h.done).toBe(1);
    expect(JSON.parse(h.out()[0]!)).toMatchObject({ ok: false, why: expect.stringContaining("нет SB_HOLDER") });
    const g = main(["--check"], { SB_DATA: dir(), SB_HOLDER: join(programs, "нет"), SB_CLAUDE: join(programs, "claude") }, dir());
    expect(await g.done).toBe(1);
    expect(JSON.parse(g.out()[0]!)).toMatchObject({ ok: false, why: expect.stringContaining("SB_HOLDER: файла программы нет") });
  });

  it("нет пропуска машины: код 1 и причина словами, в папке флота ничего не появилось — ядро не строилось, держатели не тронуты", async () => {
    const home = dir();
    mkdirSync(join(home, "procs"));
    const p = main([], { SB_HOME: home, SB_MACHINE: "laptop", SB_FLEET: "home", SB_BASE: "http://127.0.0.1:9" }, home);
    expect(await p.done).toBe(1);
    expect(p.err()).toContain("нет пропуска машины");
    expect(p.out()).toEqual([]);
    expect(readdirSync(home)).toEqual(["procs"]);
    expect(readdirSync(join(home, "procs"))).toEqual([]);
  });

  it("старт без связи с флотом: в stdout ровно одна строка — «готов» по договору; stderr пуст", async () => {
    const home = dir();
    writeFileSync(join(home, "machine.key"), "home:k00001:0123456789abcdef0123");
    // компьютер не новый: сессии своего имени он уже забирал
    const disk = new Disk(join(home, "host", "data", "store"));
    disk.section(SEATED).set(true);
    disk.close();
    // адрес флота, на котором никто не слушает: «готов» связи не ждёт
    const p = main([], { SB_HOME: home, SB_MACHINE: "laptop", SB_BASE: "http://127.0.0.1:9", SB_BUILD: "7" }, home);
    await p.first;
    p.end();
    expect(await p.done).toBe(0);
    expect(p.out()).toHaveLength(1);
    expect(Ready.parse(JSON.parse(p.out()[0]!))).toMatchObject({ type: "ready", part: "host", build: 7 });
    expect(p.err()).toBe("");
    const journal = readdirSync(join(home, "journal")).filter((f) => f.startsWith("host-")).flatMap((f) => readFileSync(join(home, "journal", f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
    expect(journal.map((l) => l.msg)).toContain("host_start");
  });

  // чьё: договор «Машины и места», раздел 2 — картина флота не прочитана: не зная своих сессий, новый компьютер на связь не выходит
  it("новый компьютер без связи с флотом: «готов» сказан, старт отказал словом, код 1", async () => {
    const home = dir();
    writeFileSync(join(home, "machine.key"), "home:k00001:0123456789abcdef0123");
    const p = main([], { SB_HOME: home, SB_MACHINE: "laptop", SB_BASE: "http://127.0.0.1:9", SB_BUILD: "7" }, home);
    expect(await p.done).toBe(1);
    expect(p.err()).toContain("сессии машины не забраны");
  });
});
