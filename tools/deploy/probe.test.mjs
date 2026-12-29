// Проба выкладки: что считается снятым процессом и концом хода. node --test tools/deploy/probe.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { droppedOf, endAfter, probeCheck } from "./probe.mjs";

const launch = (why, callsign = "site@m1") => ({ msg: "launch", callsign, ...(why ? { why } : {}) });

// чьё: дизайн «непрерываемый флот», секция «Обновление флота процесс не трогает» — снят хоть один процесс: стоп
test("снятый процесс — запуск с причиной не из списка «просьба или смерть»; строка без причины и другие строки журнала не судятся", () => {
  assert.deepEqual(droppedOf([launch("open"), launch("asked"), launch("died"), launch("boot"), launch("attach")]), []);
  assert.deepEqual(droppedOf([launch("attach"), launch("dropped", "a@m1"), launch("host", "b@m1"), launch("settings", "c@m1")]), ["a@m1 (dropped)", "b@m1 (host)", "c@m1 (settings)"]);
  assert.deepEqual(droppedOf([launch(undefined), { msg: "stop", why: "dropped", callsign: "a@m1" }]), []);
});

// чьё: факт дев-флота 22 дек. (выкладка 5061fac2) — сессия уже «свободна», а конца хода в истории ещё нет: проба назвала живой ход оборванным
test("конец хода — первая запись конца после вывода его команды; пока её в истории нет, судить нечего; конец прежнего хода не подходит", () => {
  const tool = (seq, text) => ({ seq, kind: "tool", text }), end = (seq, stop = "done") => ({ seq, kind: "end", stop });
  assert.equal(endAfter([tool(3, "в фоне"), tool(5, "fg-done")], "fg-done"), undefined);
  assert.equal(endAfter([tool(5, "fg-done"), end(7)], "two-done"), undefined);
  assert.equal(endAfter([end(7), tool(9, "two-done")], "two-done"), undefined);
  assert.deepEqual(endAfter([end(12, "error"), end(11, "interrupted"), tool(9, "two-done"), end(7)], "two-done"), end(11, "interrupted"));
});

/** Флот после подмены с одной пробной сессией: её ход кончается, когда проба отпустила команду. Первый запрос каждого вида обрывается словом word. */
function after(word, dropped = []) {
  const callsign = "probe@m1", history = [], torn = new Set();
  const say = (kind) => history.push({ seq: history.length + 1, kind: "tool", text: `${kind}-done` }, { seq: history.length + 2, kind: "end", stop: "done" });
  const acts = {
    "fleet.list": () => ({ sessions: [{ callsign, state: history.length ? "idle" : "busy" }] }),
    "session.history": () => ({ records: history }),
    "machine.journal": () => ({ lines: [{ msg: "launch", callsign, start: "new", why: "open" }, ...dropped] }),
    "shell.run": ({ script }) => {
      if (script.includes('"go.txt"),"go"') && !history.length) say("fg");
      return { state: "done", code: 0, out: script.includes("readFileSync") ? "bg-done fg-done" : "" };
    },
  };
  return {
    torn,
    must: async (type, fields) => {
      if (!torn.has(type)) throw (torn.add(type), Object.assign(new Error(`${type}: ${word} fetch failed: read ECONNRESET`), { word }));
      return acts[type](fields);
    },
    ask: async (type) => (type === "message" && say("two"), { ok: true, result: {} }),
    wait: async () => {},
  };
}
const PROBE = { from: 0, probes: [{ machine: "m1", name: "probe", callsign: "probe@m1" }] };

// чьё: тикет pmx6r0757-w1550 — 28 дек. один оборванный запрос оставил сборку на машинах непроверенной, и новую вели двумя поездами
test("чтение оборвалось, пока проба сверяет подмену, — его спрашивают снова; снятый процесс и отказ словом — красные, как прежде", async () => {
  const f = after("offline");
  assert.equal((await probeCheck(PROBE, f)).bad, "");
  assert.deepEqual([...f.torn].sort(), ["fleet.list", "machine.journal", "session.history", "shell.run"]);
  assert.match((await probeCheck(PROBE, after("offline", [{ msg: "launch", callsign: "a@m1", why: "dropped" }]))).bad, /снято процессов сессий: 1 — a@m1 \(dropped\)/);
  await assert.rejects(probeCheck(PROBE, after("forbidden")), /machine\.journal: forbidden/);
});
