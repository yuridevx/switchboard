// Эталон «запись чужой машины». Позывной сессии — имя@машина этого Host. В хранилище лежит запись с позывным другой машины (машину
// переименовали): Host её не поднимает — сессии нет, процесс не запущен, в журнале строка с причиной; запись не тронута. Запись
// своей машины рядом поднята и ведёт ход. чьё: тикет pmx6r0757-201 — факт прода 3 дек., «система ловит, агент чинит».
import { afterEach, describe, expect, it } from "vitest";
import { FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});
const FOREIGN = "operator@oldname";
const OWN = "site@laptop";

describe("эталон: запись сессии с позывным чужой машины", () => {
  it("запись чужой машины не запущена и названа в журнале; запись своей машины рядом запущена", async () => {
    const holders = new FakeHolders();
    st = await stand({ holders, sessions: [{ callsign: FOREIGN }, { callsign: OWN }] });
    const own = st.kernel.sessions.get(OWN)!;
    await until(() => own.state === "idle", "сессия своей машины поднята");
    expect([...st.kernel.sessions.keys()], "сессий на Host").toEqual([OWN]);
    expect(holders.spawns.length, "записей запущено").toBe(1);
    expect(holders.procs.has(FOREIGN), "процесс чужой записи").toBe(false);
    const lines = st.journal().filter((l) => l.msg === "foreign_record");
    expect(lines.map((l) => [l.callsign, l.word])).toEqual([[FOREIGN, "foreign_machine"]]);
    expect(String(lines[0]!.why)).toMatch(/oldname.*laptop/);
    // запись в хранилище цела — её чинит агент
    expect(st.kernel.disk.records().map((r) => r.callsign).sort()).toEqual([FOREIGN, OWN].sort());
    await st.turn(OWN);
    expect(own.state).toBe("idle");
  });
});
