// Запись держателя другого протокола: Host вернули на прежнюю сборку, а держатель сессии — от новой. Процесс может быть жив, подключиться к
// нему нельзя: Host рядом ничего не запускает, сессия в состоянии «сбой» со словом причины — чинит агент. Соседняя сессия на держателе по
// договору цела и работает.
// чьё: решение совета потока 3 — двух протоколов держателя в Host нет.
import { afterEach, expect, it } from "vitest";
import { HOLD } from "@sb/protocol";
import { FakeHolders, serialOf, stand, until, type Stand } from "../stand/index.ts";

let st: Stand | undefined;
afterEach(async () => {
  await st?.stop();
  st = undefined;
});
const ALIEN = "alien@laptop";
const NEAR = "site@laptop";

it("к записи другого протокола Host не подключается и держатель сессии не запускает: сессия «сбой» со словом причины; соседняя сессия работает", async () => {
  const holders = new FakeHolders();
  const cur = await holders.addProcess(NEAR);
  holders.dead.set(serialOf(ALIEN), { ...cur.file, id: serialOf(ALIEN), proto: HOLD.proto + 1 });
  st = await stand({ holders, sessions: [{ callsign: ALIEN }, { callsign: NEAR }] });
  const s = st.kernel.sessions.get(ALIEN)!;
  expect([s.state, s.rec.error]).toEqual(["failed", expect.stringContaining(`протокола ${HOLD.proto + 1}`)]);
  expect(holders.spawns).toEqual([]);
  // соседняя сессия: подключена к своему процессу и ведёт ход
  const n = st.kernel.sessions.get(NEAR)!;
  await until(() => n.state === "idle", "соседняя сессия поднята");
  expect(holders.ops).toMatchObject([{ op: "attach", id: NEAR }]);
  await st.turn(NEAR);
  expect([n.state, cur.alive, st.talk().at(-1)?.kind]).toEqual(["idle", true, "end"]);
});
