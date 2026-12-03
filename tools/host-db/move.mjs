#!/usr/bin/env node
// Разовый перенос хранилища Host из файлов store/*.json в базу store/host.db. Запускает агент при остановленном Host; сам Host не переносит.
// Удаляется из репозитория, когда перенесена последняя машина флота.
//   node move.mjs <папка данных Host> [--wait-pid <номер процесса Host>] [--builds <папка сборок Host>] [--journal <папка журнала машины>]
// --wait-pid — дождаться выхода этого процесса (прежнего Host) и только потом переносить: так перенос ставят заранее разовой задачей ОС.
// --builds — папка, куда служба машины ставит сборки Host (<папка флота>/host): перенос идёт, только если самая новая сборка в ней
//   уже работает с базой. Прежний Host мог уйти из-за чужой выкладки: сборка без базы на перенесённом хранилище стартовала бы пустой.
// Итог — одна строка JSON в вывод и, если названа папка журнала, строка store_move в журнал машины. Код 0 — перенесено и сверено.
// Сошлось — база встаёт на место, прежние файлы уходят в store/moved (годятся для возврата только до первого старта Host на базе).
// Не сошлось — временная база стёрта, файлы на месте.
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

/** Сколько ждём выхода прежнего Host. */
const WAIT_MS = 3 * 3_600_000;

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const data = args[0];
const journal = flag("--journal");
const waitPid = flag("--wait-pid");
const builds = flag("--builds");

function say(ok, fields) {
  const line = { ok, ...fields };
  console.log(JSON.stringify(line));
  if (journal) {
    mkdirSync(journal, { recursive: true });
    const t = Date.now();
    appendFileSync(join(journal, `host-${new Date(t).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ t, level: ok ? "info" : "error", part: "host", msg: "store_move", ...fields }) + "\n");
  }
  process.exit(ok ? 0 : 1);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

if (!data) say(false, { why: "назовите папку данных Host: node move.mjs <папка> [--wait-pid N] [--journal папка]" });
if (waitPid) {
  const until = Date.now() + WAIT_MS;
  while (alive(Number(waitPid))) {
    if (Date.now() > until) say(false, { why: `процесс ${waitPid} не вышел за ${WAIT_MS / 3_600_000} ч — перенос не начат` });
    await sleep(200);
  }
}

if (builds) {
  const last = readdirSync(builds).filter((n) => /^\d+$/.test(n)).sort((a, b) => Number(b) - Number(a))[0];
  const main = last ? join(builds, last, "src", "main.ts") : "";
  if (!last || !existsSync(main) || !readFileSync(main, "utf8").includes("host.db")) say(false, { why: `новая сборка Host (${last ?? "нет"}) с базой не работает — перенос не сделан, файлы на месте` });
}

const store = join(data, "store");
const files = existsSync(store) ? readdirSync(store).filter((f) => f.endsWith(".json")) : [];
if (!files.length) say(false, { why: `в ${store} нет прежних файлов: переносить нечего` });
if (existsSync(join(store, "host.db"))) say(false, { why: `${join(store, "host.db")} уже есть: перенос не повторяется поверх базы` });

const read = (name) => JSON.parse(readFileSync(join(store, name), "utf8"));
const core = files.includes("core.json") ? (read("core.json").sessions ?? []) : [];
/** позывной → постоянный номер: выдаётся здесь, раз и навсегда */
const serials = new Map(core.map((r) => [r.callsign, `s-${randomUUID()}`]));

// что должно лечь в базу: по строке на запись — потом теми же строками сверяется
const want = { session: [], section: [], input: [] };
const skipped = [];
/** ожидающие сообщения: дошли ли они до процесса, неизвестно — отчёт называет каждое */
const unconfirmed = [];
for (const r of core) {
  const { waiting, ...rec } = r;
  const serial = serials.get(r.callsign);
  want.session.push([serial, r.callsign, JSON.stringify({ serial, ...rec })]);
  // ожидающие сообщения: содержимое неотданных жило в памяти прежнего Host — карточка переносится как есть: процесс возьмёт её,
  // если успел получить сообщение, иначе она снимется по его выходу
  Object.entries(waiting ?? {}).forEach(([id, w], n) => {
    want.input.push([serial, id, n + 1, JSON.stringify(w)]);
    unconfirmed.push(`${r.callsign} ${id}`);
  });
}
for (const f of files.filter((x) => x !== "core.json")) {
  const owner = f.slice(0, -".json".length);
  const v = read(f);
  if (v.machine !== undefined) want.section.push([owner, "", JSON.stringify(v.machine)]);
  for (const [callsign, value] of Object.entries(v.sessions ?? {})) {
    const serial = serials.get(callsign);
    // раздел сессии, которой уже нет: прежний Host его не убрал
    if (!serial) skipped.push(`${owner}/${callsign}`);
    else want.section.push([owner, serial, JSON.stringify(value)]);
  }
}

const tmp = join(store, "host.db.new");
for (const tail of ["", "-wal", "-shm"]) rmSync(tmp + tail, { force: true });
// схема — та же, что заводит хранилище Host (host/src/core/store.ts): её равенство закреплено тестом
const SCHEMA = `
  create table lock (at integer);
  create table session (serial text primary key, callsign text not null unique, rec text not null) without rowid;
  create table section (owner text not null, serial text not null, value text not null, primary key (owner, serial)) without rowid;
  create table input (serial text not null, id text not null, n integer not null, value text not null, primary key (serial, id)) without rowid;
  create table talk (talk text not null, seq integer not null, file text not null, pos integer not null, len integer not null, msg text, src text, primary key (talk, seq)) without rowid;
  create index talk_msg on talk (talk, msg) where msg is not null;
  create index talk_src on talk (src) where src is not null;
  create table talk_file (file text primary key, size integer not null) without rowid;
  pragma user_version = 1`;
let db = new DatabaseSync(tmp);
try {
  db.exec(SCHEMA);
  db.exec("begin");
  const put = { session: db.prepare("insert into session values (?, ?, ?)"), section: db.prepare("insert into section values (?, ?, ?)"), input: db.prepare("insert into input values (?, ?, ?, ?)") };
  for (const table of Object.keys(want)) for (const row of want[table]) put[table].run(...row);
  db.exec("commit");
  db.close();
  // сверка: база прочитана заново и сравнена с исходным строка в строку
  db = new DatabaseSync(tmp);
  const got = {
    session: db.prepare("select serial, callsign, rec from session").all().map((r) => [r.serial, r.callsign, r.rec]),
    section: db.prepare("select owner, serial, value from section").all().map((r) => [r.owner, r.serial, r.value]),
    input: db.prepare("select serial, id, n, value from input").all().map((r) => [r.serial, r.id, r.n, r.value]),
  };
  db.close();
  const flat = (rows) => rows.map((r) => JSON.stringify(r)).sort().join("\n");
  const off = Object.keys(want).filter((t) => flat(want[t]) !== flat(got[t]));
  if (off.length) throw new Error(`сверка не сошлась: ${off.join(", ")}`);
} catch (e) {
  try {
    db.close();
  } catch {
    // уже закрыта
  }
  for (const tail of ["", "-wal", "-shm"]) rmSync(tmp + tail, { force: true });
  say(false, { why: `перенос не удался, файлы на месте: ${e.message}` });
}

renameSync(tmp, join(store, "host.db"));
mkdirSync(join(store, "moved"), { recursive: true });
for (const f of files) renameSync(join(store, f), join(store, "moved", f));
say(true, { sessions: want.session.length, sections: want.section.length, inputs: want.input.length, unconfirmed, skipped, why: `хранилище перенесено: сессий ${want.session.length}, разделов ${want.section.length}, ожидающих сообщений ${want.input.length} (доставка не подтверждена); прежние файлы — в ${join(store, "moved")}` });
