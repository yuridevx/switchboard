// Проба выкладки: что считается снятым процессом. node --test tools/deploy/probe.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { droppedOf } from "./probe.mjs";

const launch = (why, callsign = "site@m1") => ({ msg: "launch", callsign, ...(why ? { why } : {}) });

// чьё: дизайн «непрерываемый флот», секция «Обновление флота процесс не трогает» — снят хоть один процесс: стоп
test("снятый процесс — запуск с причиной не из списка «просьба или смерть»; строка без причины и другие строки журнала не судятся", () => {
  assert.deepEqual(droppedOf([launch("open"), launch("asked"), launch("died"), launch("boot"), launch("attach")]), []);
  assert.deepEqual(droppedOf([launch("attach"), launch("dropped", "a@m1"), launch("host", "b@m1"), launch("settings", "c@m1")]), ["a@m1 (dropped)", "b@m1 (host)", "c@m1 (settings)"]);
  assert.deepEqual(droppedOf([launch(undefined), { msg: "stop", why: "dropped", callsign: "a@m1" }]), []);
});
