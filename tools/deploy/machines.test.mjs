// Эталоны шага «машины»: когда машина встала на сборку. node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { behind, rollLine } from "./machines.mjs";

const want = { rev: 7, keeper: { print: "k1", build: 40 }, host: { print: "h2", build: 41 } };
const state = (more = {}) => ({ rev: 7, parts: [{ name: "keeper", print: "k1", build: 40, state: "ready" }, { name: "host", print: "h2", build: 41, state: "ready" }], ...more });
const row = { name: "m1", online: true, build: 41 };

test("машина встала: ревизия исполнена, отпечатки частей те, Host готов и на связи со сборкой своей части — номер Keeper другой", () => {
  assert.equal(behind(state(), row, want), "");
});

test("машина не встала — причина словами: служба молчит, ревизия прежняя, часть не та, Host не готов, Host не на связи", () => {
  assert.match(behind(null, row, want), /не отвечает/);
  assert.match(behind(state({ rev: 6 }), row, want), /ревизия 7 не исполнена \(названа 6\)/);
  // Keeper прежнего вида ревизий и частей не называет: машина ещё на переходе
  assert.match(behind({ build: 39, host: { build: 39, state: "running" } }, row, want), /Keeper машины не читает части \(сборка Keeper 39\)/);
  assert.match(behind(state({ parts: [{ name: "keeper", print: "k0", build: 39, state: "ready" }, state().parts[1]] }), row, want), /Keeper не тот/);
  assert.match(behind(state({ parts: [state().parts[0], { name: "host", print: "h1", build: 40, state: "ready" }] }), row, want), /Host не тот/);
  assert.match(behind(state({ parts: [state().parts[0], { name: "host", print: "h2", build: 41, state: "started" }] }), row, want), /Host started/);
  assert.match(behind(state(), { ...row, build: 40 }, want), /Host сборки 41 не на связи/);
  assert.match(behind(state(), { ...row, online: false }, want), /не на связи/);
});

// чьё: замечание ведущей дев-флота — закреплённую машину шаг не ждёт, и это должно быть видно в итоге, а не молча
test("итог шага называет закреплённые машины поимённо со сборкой: на новую они не встали", () => {
  const r = { build: 70, back: 69, told: ["a", "b"], waited: ["a"], pinned: [{ machine: "b", build: 64 }, { machine: "c", build: 64 }], rev: 3, parts: { host: { build: 70 }, keeper: { build: 70 } }, was: 2, lost: [], failed: [] };
  assert.match(rollLine(r), /на a; закреплены на другой сборке и не тронуты: b — 64, c — 64;/);
  assert.doesNotMatch(rollLine({ ...r, pinned: [] }), /закреплены/);
});
