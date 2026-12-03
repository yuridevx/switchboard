// Эталон перехода потоку 3 «держатель и дерево» — «запись старого держателя». В procs лежит запись без поля proto с живым процессом —
// держатель прежнего протокола. Host, говорящий по договору, к ней не подключается и новый держатель этой сессии не запускает: сессия
// в состоянии «сбой» со словом причины, процесс не тронут — чинит агент. Соседняя сессия на держателе по договору цела и работает.
// чьё: решение совета потока 3 — двух протоколов держателя в Host нет.
import { afterEach, describe, expect, it } from "vitest";
import { FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});
const OLD = "old@laptop";
const NEW = "site@laptop";

describe("эталон перехода: запись держателя прежнего протокола", () => {
  it("к записи без proto Host не подключается и держатель сессии не запускает: сессия «сбой» со словом причины, процесс жив; соседняя сессия на держателе по договору работает", async () => {
    const holders = new FakeHolders();
    // держатель прежнего протокола — рычаг стенда
    const old = await holders.addProcess(OLD, { old: true });
    const cur = await holders.addProcess(NEW);
    expect(["proto" in old.file, "proto" in cur.file]).toEqual([false, true]);
    st = await stand({ holders, sessions: [{ callsign: OLD }, { callsign: NEW }] });
    const s = st.kernel.sessions.get(OLD)!;
    expect([s.state, typeof s.rec.error], "сессия на записи прежнего держателя").toEqual(["failed", "string"]);
    expect(s.rec.error).not.toBe("");
    expect(holders.ops.filter((o) => o.id === OLD)).toEqual([]);
    expect([old.alive, holders.procs.get(OLD) === old]).toEqual([true, true]);
    expect(holders.spawns).toEqual([]);
    // соседняя сессия: подключена к своему процессу и ведёт ход
    const n = st.kernel.sessions.get(NEW)!;
    await until(() => n.state === "idle", "соседняя сессия поднята");
    expect(holders.ops.filter((o) => o.id === NEW).map((o) => o.op)).toEqual(["attach"]);
    await st.turn(NEW);
    expect([n.state, cur.alive, st.talk().at(-1)?.kind]).toEqual(["idle", true, "end"]);
  });

  // чьё: решение ведущей потока 3 — запись по договору главнее чужой
  it("у сессии есть и запись по договору, и неубранная запись прежнего держателя под позывным — Host подключается к держателю по договору", async () => {
    const holders = new FakeHolders();
    const cur = await holders.addProcess(NEW);
    const left: Record<string, unknown> = { ...cur.file, id: NEW, pid: 999 };
    delete left.proto;
    holders.dead.set(NEW, left);
    st = await stand({ holders, sessions: [{ callsign: NEW }] });
    const n = st.kernel.sessions.get(NEW)!;
    await until(() => n.state === "idle", "сессия поднята");
    expect([holders.ops.map((o) => o.op), holders.spawns, cur.alive]).toEqual([["attach"], [], true]);
  });
});
