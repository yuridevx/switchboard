// Эталоны шага «машины» выкладки — кого она ждёт: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { behind, buildParts } from "@sb/protocol";
import { backWait, fell, pinnedAway, rollBad, rollLine, rollWait, standWait } from "./machines.mjs";

/** «Встала» этих тестов: Host на связи назвал сборку. */
const onBuild = (build) => (name, row) => (row.build === build ? "" : "сборка не та");

/** Флот-двойник: картина и каталог по шагам ожидания; последний шаг повторяется. */
const fleet = (steps) => {
  let i = 0;
  const now = () => steps[Math.min(i, steps.length - 1)];
  return {
    call: async (type) => (type === "fleet.list" ? { machines: now().machines } : { stable: now().stable, pins: now().pins ?? {} }),
    wait: async () => void i++,
    steps: () => i,
  };
};
const row = (name, build, on = true) => ({ name, build, online: on, keeper: on });

test("закреплённую на прежней сборке не ждут: оповещены двое, выкладка ждёт одного и завершается", async () => {
  const f = fleet([
    { stable: 8, pins: { b: 7 }, machines: [row("a", 7), row("b", 7)] },
    { stable: 8, pins: { b: 7 }, machines: [row("a", 8), row("b", 7)] },
  ]);
  const r = await rollWait(f.call, 8, ["a", "b"], { wait: f.wait, late: onBuild(8) });
  assert.deepEqual(r, { on: ["a"], skipped: [{ name: "b", why: "закреплена на сборке 7" }] });
  assert.equal(f.steps(), 1);
});

test("ушедшую со связи во время ожидания не ждут и называют в итоге", async () => {
  const f = fleet([
    { stable: 8, machines: [row("a", 7), row("b", 7)] },
    { stable: 8, machines: [row("a", 8), row("b", 7, false)] },
  ]);
  const r = await rollWait(f.call, 8, ["a", "b"], { wait: f.wait, late: onBuild(8) });
  assert.deepEqual(r, { on: ["a"], skipped: [{ name: "b", why: "не на связи" }] });
  assert.equal(rollLine({ build: 8, back: 7, ...r, was: 3, lost: [], failed: [] }), "машины — сборка 8 (откат 7) на a; не ждали: b — не на связи; сессий до 3, пропало 0, новых сбоев 0");
});

test("заказанный компьютер не ждут: он засыпает посреди выкладки, а план берёт при старте", async () => {
  const f = fleet([{ stable: 8, machines: [row("a", 8), { ...row("p-1", 7), kind: "hired" }] }]);
  const r = await rollWait(f.call, 8, ["a", "p-1"], { wait: f.wait, late: onBuild(8) });
  assert.deepEqual(r.on, ["a"]);
  assert.deepEqual(r.skipped.map((x) => x.name), ["p-1"]);
});

test("служба подменяет себя при живом Host — машину ждут: шаг без службы на связи ожидание не кончает", async () => {
  const f = fleet([
    { stable: 8, machines: [{ ...row("a", 7), keeper: false }] },
    { stable: 8, machines: [row("a", 8)] },
  ]);
  assert.deepEqual(await rollWait(f.call, 8, ["a"], { wait: f.wait, late: onBuild(8) }), { on: ["a"], skipped: [] });
  assert.equal(f.steps(), 1);
});

test("назначенная и на связи не встала за предел — ошибка с её именем", async () => {
  const f = fleet([{ stable: 8, machines: [row("a", 7)] }]);
  await assert.rejects(rollWait(f.call, 8, ["a"], { wait: f.wait, limit: -1, late: onBuild(8) }), /не встали на сборку 8.*: a$/);
});

const want = { rev: 7, keeper: { print: "k1", build: 40 }, host: { print: "h2", build: 41 } };
const state = (more = {}) => ({ rev: 7, parts: [{ name: "keeper", print: "k1", build: 40, state: "ready" }, { name: "host", print: "h2", build: 41, state: "ready" }], ...more });
const online = { name: "m1", online: true, build: 41 };

// источник: дизайн «Машина для скриптов», слово владельца 5 дек. — сборку на неё несёт та же выкладка, в плане один Keeper
test("машина для скриптов встала, когда её Keeper — файл сборки и ревизия исполнена: Host у неё не ждут", () => {
  const keeperOnly = state({ parts: [state().parts[0], { name: "host", state: "none", build: 0 }] });
  const scripts = { name: "mac", online: true, keeper: true, kind: "scripts" };
  assert.equal(behind(keeperOnly, scripts, want), "");
  assert.match(behind({ ...keeperOnly, rev: 6 }, scripts, want), /ревизия 7 не исполнена/);
  assert.match(behind(state({ parts: [{ name: "keeper", print: "k0", build: 39, state: "ready" }] }), scripts, want), /Keeper не тот/);
  // та же служба без вида у строки — обычная машина: Host ждут
  assert.match(behind(keeperOnly, { ...scripts, kind: undefined }, want), /Host/);
});

test("машина встала: ревизия исполнена, отпечатки частей те, Host готов и на связи со сборкой своей части — номер Keeper другой", () => {
  assert.equal(behind(state(), online, want), "");
});

test("машина не встала — причина словами: служба молчит, ревизия прежняя, часть не та, Host не готов, Host не на связи", () => {
  assert.match(behind(null, online, want), /не отвечает/);
  assert.match(behind(state({ rev: 6 }), online, want), /ревизия 7 не исполнена \(названа 6\)$/);
  // сеть не отдала файл — служба это сбоем не зовёт: причину называет её состояние
  assert.match(behind({ rev: 6, parts: [{ ...state().parts[0], why: "файл плана не пришёл: Keeper 128: DNS не ответил" }] }, online, want), /ревизия 7 не исполнена.*: файл плана не пришёл: Keeper 128: DNS не ответил$/);
  // ревизия одна на флот: пока ждали, закрепили другую машину — эта назвала более позднюю, и она встала
  assert.equal(behind(state({ rev: 8 }), online, want), "");
  assert.match(behind(state({ parts: [{ name: "keeper", print: "k0", build: 39, state: "ready" }, state().parts[1]] }), online, want), /Keeper не тот/);
  assert.match(behind(state({ parts: [state().parts[0], { name: "host", print: "h1", build: 40, state: "ready" }] }), online, want), /Host — не та/);
  assert.match(behind(state({ parts: [state().parts[0], { name: "host", print: "h2", build: 41, state: "started" }] }), online, want), /Host started/);
  assert.match(behind(state(), { ...online, build: 40 }, want), /Host сборки 41 не на связи/);
  assert.match(behind(state(), { ...online, online: false }, want), /не на связи/);
});


test("части назначения — те, что называет сборка: посредник с программами — третья; машина встала, когда и он тот и готов", () => {
  const files = [{ name: "host.tgz", print: "h2", build: 41, needs: [] }, { name: "proxy.tgz", print: "p3", build: 37, needs: [] }, { name: "keeper-linux-amd64", print: "k1", build: 40 }, { name: "keeper-windows-amd64.exe", print: "k1", build: 40 }];
  const three = { rev: 7, ...buildParts(files) };
  assert.deepEqual(three, { ...want, proxy: { print: "p3", build: 37 } });
  // архив без программ (посредник прежних сборок) частью не называется: его не ждут
  assert.deepEqual(buildParts(files.map(({ needs, ...f }) => (f.name === "proxy.tgz" ? f : { ...f, needs }))), { host: want.host, keeper: want.keeper });
  const proxy = (more = {}) => ({ name: "proxy", print: "p3", build: 37, state: "ready", ...more });
  assert.equal(behind(state({ parts: [...state().parts, proxy()] }), online, three), "");
  assert.match(behind(state(), online, three), /Посредник — не та/);
  assert.match(behind(state({ parts: [...state().parts, proxy({ print: "p2" })] }), online, three), /Посредник — не та/);
  assert.match(behind(state({ parts: [...state().parts, proxy({ state: "failed" })] }), online, three), /Посредник failed/);
});

test("чего машине не хватает, называет предел; сбой, названный машиной, кончает ожидание сразу", async () => {
  const f = fleet([{ stable: 8, machines: [row("a", 7)] }]);
  await assert.rejects(rollWait(f.call, 8, ["a"], { wait: f.wait, limit: -1, late: async () => "ревизия 3 не исполнена" }), /\(a — ревизия 3 не исполнена\): a$/);
  const g = fleet([{ stable: 8, machines: [row("a", 7)] }]);
  await assert.rejects(rollWait(g.call, 8, ["a"], { wait: g.wait, late: async () => { throw new Error("a: Host 8 — check_failed"); } }), /check_failed/);
  assert.equal(g.steps(), 0);
});

test("сбой части относится к назначению по сборке: номер назначенной или сборка её части; сбой прежнего плана — нет", () => {
  const e = (what, build) => ({ what, text: `${what} ${build}`, data: { build } });
  // машина ещё доводила прежний план (сборка 39), когда пришло назначение 42: его сбой ожидание не кончает
  assert.equal(fell([e("host.failed", 39), e("host.updated", 41)], 42, want), undefined);
  assert.equal(fell([e("host.failed", 39), e("keeper.failed", 40)], 42, want).text, "keeper.failed 40");
  assert.equal(fell([e("host.failed", 41)], 42, want).text, "host.failed 41");
  assert.equal(fell([e("host.failed", 42)], 42, want).text, "host.failed 42");
  // частей — сколько в назначении: сбой посредника виден, когда назначение его называет, списка имён в коде нет
  assert.equal(fell([e("proxy.failed", 42)], 42, want), undefined);
  assert.equal(fell([e("proxy.failed", 37)], 42, { ...want, proxy: { print: "p", build: 37 } }).text, "proxy.failed 37");
  // сборка сбоя сверяется со сборкой той же части: запоздалый сбой посредника прежнего плана с номером сборки Host — не этого назначения
  assert.equal(fell([e("proxy.failed", want.host.build)], 42, { ...want, proxy: { print: "p", build: 37 } }), undefined);
});

test("итог выкладки называет машину на связи, закреплённую на другой сборке; без связи и на той же сборке — нет", () => {
  const machines = [{ name: "a", keeper: true, online: true }, { name: "b", keeper: true, online: false }, { name: "c", keeper: false, online: true }, { name: "d", keeper: false, online: false }, { name: "e", keeper: true, online: true }];
  // b — служба на связи, Host нет; c — Host на связи без службы; d — без связи совсем; e — закреплена на назначенной сборке
  assert.deepEqual(pinnedAway(machines, { stable: 8, pins: { b: 6, c: 6, d: 6, e: 8 } }), [{ name: "b", build: 6 }, { name: "c", build: 6 }]);
  // повтор после снятия закреплений — никого; закрепление осталось — снова названа
  assert.deepEqual(pinnedAway(machines, { stable: 8, pins: { d: 6 } }), []);
  assert.deepEqual(pinnedAway(machines, { stable: 8, pins: { b: 6, d: 6 } }), [{ name: "b", build: 6 }]);
});

test("прогон без сборки: машина со службой на связи ещё не исполнила последнее назначение — её ждут; не встала за предел — отказ", async () => {
  const catalog = { stable: 41, pins: {}, builds: [{ build: 41, parts: [{ name: "host.tgz", print: "h2", build: 41 }, { name: "keeper-linux-x64", print: "k1", build: 40 }] }] };
  const call = async (type, f) => (type === "fleet.list" ? { machines: [{ name: "m1", online: true, keeper: true, build: 41 }, { name: "off", online: false, keeper: false }] } : type === "builds.list" ? catalog : { events: f.what === "builds.deploy" ? [{ data: { rev: 7 } }] : [] });
  let n = 0;
  // служба машины: сначала ревизия прежняя (закрепление только что снято), потом — исполнена
  const ask = async () => ({ ok: true, result: state({ rev: n++ ? 7 : 6 }) });
  assert.deepEqual(await standWait(call, ask, { wait: async () => {} }), { on: ["m1"], skipped: [] });
  assert.equal(n, 2);
  await assert.rejects(standWait(call, async () => ({ ok: true, result: state({ rev: 6 }) }), { wait: async () => {}, limit: -1 }), /не встали на сборку 41.*ревизия 7 не исполнена.*: m1$/);
  // служба не на связи, прежний Host на связи — машину ждут, а не пропускают
  const hostOnly = async (type, f) => (type === "fleet.list" ? { machines: [{ name: "h", online: true, keeper: false, build: 39 }] } : call(type, f));
  await assert.rejects(standWait(hostOnly, async () => ({ ok: false }), { wait: async () => {}, limit: -1 }), /служба машины не отвечает.*: h$/);
});

/** Провод, на котором первый запрос каждого вида обрывается: ответа нет, как у fleetMust при ECONNRESET. */
const torn = (call, word = "offline", seen = new Set()) => async (type, f) => {
  const key = type + (f?.what ?? "");
  if (seen.has(key)) return call(type, f);
  seen.add(key);
  throw Object.assign(new Error(`${type}: ${word} fetch failed: read ECONNRESET`), { word });
};

// чьё: тикет pmx6r0757-w1550 — 28 дек. один оборванный запрос журнала сорвал выкладку на дев-флот, пока она ждала машины
test("чтение оборвалось, пока ждали машины, — его спрашивают снова, и ожидание доходит до конца; машина не встала за предел и отказ словом — ошибка, как прежде", async () => {
  const catalog = { stable: 41, pins: {}, builds: [{ build: 41, parts: [{ name: "host.tgz", print: "h2", build: 41, needs: [] }, { name: "keeper-linux-x64", print: "k1", build: 40 }] }] };
  const call = async (type, f) => (type === "fleet.list" ? { machines: [{ name: "m1", online: true, keeper: true, build: 41 }] } : type === "builds.list" ? catalog : { events: f.what === "builds.deploy" ? [{ data: { rev: 7 } }] : [] });
  let n = 0;
  const ask = async () => ({ ok: true, result: state({ rev: n++ ? 7 : 6 }) });
  const seen = new Set();
  assert.deepEqual(await standWait(torn(call, "offline", seen), ask, { wait: async () => {} }), { on: ["m1"], skipped: [] });
  // оборвались и чтения до круга, и чтения сбоев внутри него
  assert.deepEqual([...seen].sort(), ["builds.list", "fleet.list", "ledger.readbuilds.deploy", "ledger.readhost.failed", "ledger.readkeeper.failed"]);
  const stuck = async () => ({ ok: true, result: state({ rev: 6 }) });
  await assert.rejects(standWait(call, stuck, { wait: async () => {}, limit: -1 }), /не встали на сборку 41.*ревизия 7 не исполнена.*: m1$/);
  await assert.rejects(standWait(torn(call), stuck, { wait: async () => {}, limit: -1 }), /ECONNRESET/);
  await assert.rejects(standWait(torn(call, "forbidden"), ask, { wait: async () => {} }), /forbidden/);
});

/** Флот после подмены Host: картина сессий по шагам ожидания и события «убрана» журнала флота; запрос журнала запоминается. */
const after = (steps, removed = []) => {
  let i = 0;
  const asked = [];
  return {
    asked,
    wait: async () => void i++,
    call: async (type, fields) => {
      if (type === "fleet.list") return { sessions: steps[Math.min(i, steps.length - 1)].map((callsign) => ({ callsign, state: "idle" })) };
      asked.push(fields);
      return { events: removed.map((callsign) => ({ what: "session.removed", callsign })), cut: false };
    },
  };
};
const WAS = new Map([["a@m", "idle"], ["b@m", "idle"]]);

// чьё: тикет pmx6r0757-485 — выкладка прода 5 дек. назвала пропавшей сессию, которую убрали по запросу, пока шла подмена Host
test("сессия убрана по запросу во время подмены — не пропала: журнал флота назвал её убранной с времени до картины", async () => {
  const f = after([["a@m"]], ["b@m"]);
  assert.deepEqual(await backWait(f.call, WAS, 77, { wait: f.wait }), { lost: [], failed: [] });
  assert.deepEqual(f.asked, [{ what: "session.removed", after: 77, limit: 500 }]);
});

test("сессия пропала без события «убрана» — названа позывным после предела; убранная рядом с ней в пропавшие не идёт", async () => {
  const f = after([[]], ["b@m"]);
  const r = await backWait(f.call, WAS, 77, { wait: f.wait, limit: 0 });
  assert.deepEqual(r, { lost: ["a@m"], failed: [] });
  assert.equal(rollBad({ lost: ["a@m"], failed: ["c@m"] }), "пропали a@m; упали c@m");
  assert.equal(rollBad(r), "пропали a@m");
});

test("сессия вернулась не сразу — её ждут; все на месте — журнал не читается, отказа нет", async () => {
  const f = after([["a@m"], ["a@m", "b@m"]]);
  assert.deepEqual(await backWait(f.call, WAS, 77, { wait: f.wait }), { lost: [], failed: [] });
  assert.equal(f.asked.length, 1);
  assert.equal(rollBad({ lost: [], failed: [] }), "");
});

test("чтение оборвалось, пока ждали сессии, — его спрашивают снова: убранная не названа пропавшей", async () => {
  const f = after([["a@m"]], ["b@m"]);
  assert.deepEqual(await backWait(torn(f.call), WAS, 77, { wait: f.wait }), { lost: [], failed: [] });
});
