// Эталоны шага «машины»: когда машина встала на сборку. node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { behind } from "./machines.mjs";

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
  assert.match(behind({ build: 39, host: { build: 39, state: "running" } }, row, want), /ревизия 7 не исполнена/);
  assert.match(behind(state({ parts: [{ name: "keeper", print: "k0", build: 39, state: "ready" }, state().parts[1]] }), row, want), /Keeper не тот/);
  assert.match(behind(state({ parts: [state().parts[0], { name: "host", print: "h1", build: 40, state: "ready" }] }), row, want), /Host не тот/);
  assert.match(behind(state({ parts: [state().parts[0], { name: "host", print: "h2", build: 41, state: "started" }] }), row, want), /Host started/);
  assert.match(behind(state(), { ...row, build: 40 }, want), /Host сборки 41 не на связи/);
  assert.match(behind(state(), { ...row, online: false }, want), /не на связи/);
});
