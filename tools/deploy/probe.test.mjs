// Проба выкладки: что считается снятым процессом и концом хода. node --test tools/deploy/probe.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { droppedOf, endAfter } from "./probe.mjs";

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
