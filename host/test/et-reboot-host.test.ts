// Эталон перехода потоку 3 «держатель и дерево» — «перезагрузка: Host». После перезагрузки машины записи держателей несут метку прежней
// загрузки: Host их пропускает и к их портам не подключается — ложного «процесс вышел» нет, сессия идёт одной веткой возобновления,
// чужой слушатель на прежнем порту цел.
// чьё: договор protocol/src/wire.ts, комментарий «Запись о процессе»; факт — 76 ложных выходов сессий после двух перезагрузок.
import { afterEach, describe, expect, it } from "vitest";
import { crashed, FakeHolders, stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const keep = (st: Stand): Stand => (stands.push(st), st);
const NAMES = ["first", "site"];

describe("эталон перехода: Host после перезагрузки машины", () => {
  it("запись прежней загрузки пропущена: к её порту Host не подключается, сессия возобновлена ровно одним новым запуском, чужой слушатель цел", async () => {
    const holders = Object.assign(new FakeHolders(), { v2: true });
    const st = keep(await stand({ holders }));
    const sids: Record<string, string> = {};
    for (const name of NAMES) {
      expect(await st.request("session.open", { to: "@laptop", spec: { name, cwd: st.dir } }), `сессия ${name} открыта на держателе по договору`).toMatchObject({ ok: true });
      sids[name] = st.kernel.sessions.get(`${name}@laptop`)!.rec.sessionId;
    }
    await holders.reboot();
    const ops = holders.ops.length;
    const next = keep(await crashed(st));
    for (const name of NAMES) {
      const cs = `${name}@laptop`;
      await until(() => next.kernel.sessions.get(cs)!.state === "idle", `${cs} возобновлена`);
      // одна ветка: ни подключения к прежнему процессу, ни второго запуска — один новый запуск с возобновлением разговора
      expect(next.sdk.of(cs).map((q) => (q.options as { resume?: string }).resume), cs).toEqual([sids[name]]);
      expect(holders.spawns.filter((x) => x.id === cs), cs).toHaveLength(2);
    }
    // сессии поднимаются разом: порядок между ними не задан, у каждой — ровно запуск и подключение
    for (const name of NAMES) expect(holders.ops.slice(ops).filter((o) => o.id === `${name}@laptop`).map((o) => o.op), name).toEqual(["spawn", "attach"]);
    expect(holders.ops.slice(ops)).toHaveLength(4);
    // на порту первой записи — чужой: Host к нему не приходил, слушатель слушает
    expect(holders.foreign).toMatchObject({ conns: 0, got: [], listening: true });
  });
});
