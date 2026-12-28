// Предел памяти сессии: договор «Машины и места», раздел 3, «Предел — ядро Host». Память кончилась — гибнет жадная программа своей сессии, а не
// чужая. Как ядро ОС исполняет предел, проверяет живой список на группах Linux; здесь — кому, сколько и когда Host его ставит.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { RAM } from "@sb/protocol";
import { realHolders } from "../src/core/holders.ts";
import { crashed, FakeClock, FakeHolders, stand, until, type Stand } from "../stand/index.ts";

const PULT = "pult~yuri@example.com", CS = "site@laptop", GB = 2 ** 30;
let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});
/** Стенд машины, у чьих программ идёт счёт памяти. */
async function counted(): Promise<Stand> {
  const holders = new FakeHolders();
  holders.counted = true;
  return (st = await stand({ holders }));
}
const limits = () => st!.holders.limits.map((l) => l.gb);
const patch = (ram: number | null) => st!.request("session.update", { to: CS, patch: { ram } }, PULT);

describe("предел памяти сессии", () => {
  it("новому процессу — по умолчанию, названному в документе — его: ставится один раз, как держатель назвал себя", async () => {
    await counted();
    await st!.open("site");
    await st!.open("heavy", { ram: 20 });
    expect(st!.holders.limits.map((l) => [l.callsign, l.gb])).toEqual([[CS, RAM], ["heavy@laptop", 20]]);
    // держателю он назван при запуске: на Windows ставит его он
    expect(st!.holders.spawns.map((s) => s.ram / GB)).toEqual([RAM, 20]);
  });

  it("правка — на ходу, тому же процессу; снята — снова по умолчанию", async () => {
    await counted();
    const { proc } = await st!.open("site");
    expect(await patch(12)).toMatchObject({ ok: true, result: { now: ["ram"], later: [] } });
    expect(await patch(null)).toMatchObject({ ok: true, result: { now: ["ram"], later: [] } });
    expect([limits(), st!.proc(CS) === proc, new Set(st!.holders.limits.map((l) => l.start)).size]).toEqual([[RAM, 12, RAM], true, 1]);
  });

  it("предел ниже занятого: отказ с числом, документ прежний, процесс не тронут", async () => {
    await counted();
    const { s } = await st!.open("site", { ram: 12 });
    st!.holders.used = 9.3 * GB;
    for (const ram of [9, null]) expect(await patch(ram)).toMatchObject({ ok: false, error: "bad_spec", why: expect.stringContaining("занимает 9.3 ГБ") });
    expect([s.rec.spec.ram, limits()]).toEqual([12, [12]]);
  });

  it("процесс рождён до счёта памяти: предел ждёт нового процесса и виден в строке; новый процесс его получает", async () => {
    await counted();
    const { s } = await st!.open("site");
    st!.holders.uncounted.add(s.rec.serial);
    expect(await patch(12)).toMatchObject({ ok: true, result: { now: [], later: ["ram"] } });
    expect(s.row().later).toEqual(["ram"]);
    st!.holders.uncounted.clear();
    await s.restart(PULT);
    expect([limits(), s.row().later]).toEqual([[RAM, 12], undefined]);
  });

  it("подмена Host: пережившему процессу предел не ставится заново — он живёт с тем, с каким рождён", async () => {
    await counted();
    await st!.open("site");
    st = await crashed(st!);
    await until(() => st!.kernel.sessions.get(CS)!.state === "idle", "сессия подхвачена");
    expect(limits()).toEqual([RAM]);
  });

  it("счёта памяти на машине нет: названный предел — отказ словом, без него сессия открывается как всегда", async () => {
    st = await stand();
    const { s } = await st.open("site");
    expect(await patch(12)).toMatchObject({ ok: false, error: "not_supported" });
    expect(await st.request("session.open", { to: "@laptop", spec: { name: "heavy", cwd: st.dir, ram: 20 } }, PULT)).toMatchObject({ ok: false, error: "not_supported" });
    expect([s.rec.spec.ram, limits(), st.kernel.sessions.size]).toEqual([undefined, [], 1]);
  });

  // чьё: договор держателя (PROC_FILES.group) и cgroup v2: предел — memory.max, подкачки у группы нет
  it("настоящая группа: папка программы — по её записи, занятое — своё, без страниц файлов; группы без счёта — нет", () => {
    const places = mkdtempSync(join(tmpdir(), "sb2-places-")), id = "s-00000000-0000-4000-8000-000000000001", dir = join(places, "p", `${id}.1700`);
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(places, "p", `${id}.1600`));
    writeFileSync(join(places, "p", "cgroup.subtree_control"), "cpu memory\n");
    writeFileSync(join(dir, "memory.max"), "max\n");
    writeFileSync(join(dir, "memory.stat"), "anon 3221225472\nfile 9000000000\n");
    const api = realHolders(places, undefined, "boot-1", new FakeClock(), places);
    const group = api.group(id, 1700)!;
    group.limit(8 * GB);
    expect([api.counts(), group.used(), api.group(id, 1600)]).toEqual([true, 3 * GB, undefined]);
    expect(["memory.max", "memory.swap.max"].map((f) => readFileSync(join(dir, f), "utf8"))).toEqual([String(8 * GB), "0"]);
    expect([undefined, join(places, "нет")].map((p) => realHolders(places, undefined, "boot-1", new FakeClock(), p).counts())).toEqual(Array(2).fill(process.platform === "win32")); // Windows держит предел и без групп
  });
});
