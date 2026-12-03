#!/usr/bin/env node
// Перенос хранилища Host из файлов store/*.json в базу store/host.db. Сам Host не переносит: это делает сторож — этот файл,
// поставленный на машину службой ОС до выкладки сборки с базой. Файл один и идёт на машину без репозитория.
// Удаляется из репозитория, когда перенесена последняя машина флота.
//   node move.mjs --install --home <папка флота>     поставить сторожа: служба systemd пользователя (Linux) или задача планировщика (Windows)
//   node move.mjs --uninstall --home <папка флота>   снять сторожа
//   node move.mjs --watch --home <папка флота> [--pause <мс>]   сам сторож; без установки — тот же перенос руками
// Папка флота — ~/.switchboard2/<флот>: host/<N> — сборки Host, host/data/store — хранилище, procs/host.json — запись о процессе Host, journal — журнал машины.
// Сторож ждёт без предела по времени и переносит один раз:
//   базы нет и прежних файлов в хранилище нет, либо база и метка на месте, а прежних файлов нет — выход 0: перенос не нужен или сделан;
//   база на месте, а рядом прежние файлы или нет метки — прежний сторож оборвался на постановке: доводит её (файлы — в moved, метка) и выходит.
//     База появляется на месте только переименованием сверенной временной, а Host на прежних файлах базу не открывает и не создаёт.
//     База, которую Host уже открывал (у неё журнал записи), рядом с прежними файлами — не постановка: отказ, разбирает агент;
//   самая новая сборка в host/ базы не знает (в её src/main.ts нет строки "host.db") — ждёт: сборка без базы на перенесённом хранилище не стартует;
//   жив Host сборки без базы — ждёт: он пишет в прежние файлы. Жив — procs/host.json есть и процесс из его pid жив; сборка — его tag.
//     Живой Host сборки с базой переносу не мешает: прежние файлы он не читает и не пишет, а стартовать на них отказывается;
//   иначе — переносит и выходит.
// Служба машины после переноса подняла Host прежней сборки (он упал сам, а новая сборка уже лежала на диске) — это закрыто меткой, а не ожиданием.
// Служба машины ставит новую сборку до остановки прежнего Host и стартует новый сразу: первый старт откажет («хранилище не перенесено»),
// перенос должен успеть до второго — отсюда короткая пауза цикла.
// Мимолётная ошибка чтения (Host стирает свою запись, служба машины распаковывает сборку) сторожа не роняет: он смотрит снова на следующем круге.
// Итог — строка JSON в вывод и строка store_move в журнал машины; чего сторож ждёт — строка store_watch при каждой смене причины. Код 0 — перенесено и сверено, либо переносить нечего.
// Сошлось — база встаёт на место, прежние файлы уходят в store/moved (годятся для возврата только до первого старта Host на базе),
// на месте core.json остаётся метка: Host прежней сборки на ней падает при чтении, до снятия процессов сессий (откат сборки сессий не губит).
// Не сошлось — временная база стёрта, файлы на месте, код 1. Файл постановки занят (антивирус, индексатор) — несколько повторов, потом строка
// store_move уровня error с именем файла и код 1. После кода 1 служба ОС запускает сторожа снова: Linux — через секунду, Windows — через минуту
// (меньше планировщик не умеет): за минуту Host может встать в «сбой» — после переноса его поднимает запрос host.restart через Keeper.
// После выхода с кодом 0 поставленный сторож снимает свою службу или задачу сам.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { basename, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";

/** Начало метки на месте core.json; по нему же её узнаёт хранилище Host (host/src/core/store.ts). */
const MOVED = "перенесено в host.db";
const WIN = process.platform === "win32";

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const mode = ["--watch", "--install", "--uninstall"].find((m) => args.includes(m));
if (!mode || !flag("--home")) {
  console.log(JSON.stringify({ ok: false, why: "нужно: node move.mjs --watch | --install | --uninstall, и --home <папка флота>" }));
  process.exit(1);
}
const home = resolve(flag("--home"));
const store = join(home, "host", "data", "store");
/** Имя службы или задачи сторожа: своё у каждого флота машины. */
const unit = `sb-host-db-${basename(home)}`;
/** Копия этого файла в папке флота: её запускает служба ОС. */
const script = join(home, "host-db-move.mjs");

/** Строка в вывод и в журнал машины: store_move — итог переноса (info — перенесено или переносить нечего), store_watch — чего сторож ждёт. */
function note(level, fields, msg = "store_move") {
  console.log(JSON.stringify(fields));
  mkdirSync(join(home, "journal"), { recursive: true });
  const t = Date.now();
  appendFileSync(join(home, "journal", `host-${new Date(t).toISOString().slice(0, 10)}.jsonl`), JSON.stringify({ t, level, part: "host", msg, ...fields }) + "\n");
}

/** Текст файла; файла нет — undefined: его только что стёрли или ещё не положили. */
const text = (file) => {
  try {
    return readFileSync(file, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return undefined;
    throw e;
  }
};

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

/** Сборка Host работает с базой. */
const knows = (build) => text(join(home, "host", String(build), "src", "main.ts"))?.includes("host.db") ?? false;

/** Живой Host этой папки флота: запись его держателя. Файл держатель стирает при выходе; запись не разобралась — исключение: жив ли Host, неизвестно. */
function liveHost() {
  const rec = text(join(home, "procs", "host.json"));
  if (rec === undefined) return undefined;
  const { pid, tag } = JSON.parse(rec);
  return alive(pid) ? { pid, tag } : undefined;
}

/** Что сейчас: done — переносить нечего; wait — чего ждём; files — пора переносить эти файлы; finish — база на месте, довести постановку этих файлов. */
function look() {
  const marked = text(join(store, "core.json"))?.startsWith(MOVED) ?? false;
  const files = existsSync(store) ? readdirSync(store).filter((f) => f.endsWith(".json") && !(f === "core.json" && marked)) : [];
  if (existsSync(join(store, "host.db"))) return files.length || !marked ? { finish: files } : { done: true };
  if (!files.length) return { done: true };
  const builds = existsSync(join(home, "host")) ? readdirSync(join(home, "host")).filter((n) => /^\d+$/.test(n)) : [];
  const last = builds.sort((a, b) => Number(b) - Number(a))[0];
  if (!last || !knows(last)) return { wait: `самая новая сборка Host (${last ?? "нет"}) базы не знает` };
  const host = liveHost();
  if (host && !knows(host.tag)) return { wait: `жив Host сборки ${host.tag} без базы` };
  return { files };
}

/** Шаг постановки над файлом: файл занят на миг (антивирус, индексатор Windows) — несколько повторов; не вышло — исключение с именем файла. */
async function staged(file, step) {
  for (let n = 1; ; n++) {
    try {
      return step();
    } catch (e) {
      if (n === 5) throw new Error(`постановка оборвана на ${file}: ${e.message} — сторож доведёт её со следующего запуска`);
      await sleep(100);
    }
  }
}

/** Конец постановки: прежние файлы — в store/moved, на месте core.json — метка. Им же доводится постановка, оборванная у прежнего сторожа. */
async function settle(files) {
  mkdirSync(join(store, "moved"), { recursive: true });
  for (const f of files) await staged(f, () => renameSync(join(store, f), join(store, "moved", f)));
  // метка на месте core.json: Host прежней сборки читает его как JSON до снятия процессов сессий и на метке падает
  await staged("core.json", () => writeFileSync(join(store, "core.json"), `${MOVED} ${new Date().toISOString()} — прежняя сборка Host на этой папке не стартует; прежние файлы — в moved\n`));
}

/** Доводка постановки, оборванной после того, как база встала на место. */
async function finish(files) {
  // байт 18 заголовка базы: 1 — журнала записи нет, базу создал сторож, и Host её не открывал; 2 — Host открывал: прежние файлы рядом с такой базой
  // писал не перенос (сборка на файлах после отката) — их содержимого в базе нет
  if (files.length && readFileSync(join(store, "host.db"))[18] !== 1) return { ok: false, why: `${join(store, "host.db")} уже открывал Host, а рядом прежние файлы (${files.join(", ")}): это не оборванная постановка — разбирает агент` };
  await settle(files);
  return { ok: true, finished: files.length, why: `оборванная постановка доведена: база на месте, прежних файлов ушло в ${join(store, "moved")} — ${files.length}, метка на месте` };
}

/** Перенос: итог — ok и поля строки журнала. */
async function move(files) {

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
    return { ok: false, why: `перенос не удался, файлы на месте: ${e.message}` };
  }

  await staged("host.db", () => renameSync(tmp, join(store, "host.db")));
  await settle(files);
  return { ok: true, sessions: want.session.length, sections: want.section.length, inputs: want.input.length, unconfirmed, skipped, why: `хранилище перенесено: сессий ${want.session.length}, разделов ${want.section.length}, ожидающих сообщений ${want.input.length} (доставка не подтверждена); прежние файлы — в ${join(store, "moved")}` };
}

/** Команда ОС до конца: вывод или отказ словом. */
function run(cmd, cmdArgs, opts = {}) {
  const r = spawnSync(cmd, cmdArgs, { encoding: "utf8", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.join(" ")}: ${r.error?.message ?? `код ${r.status}`} ${(r.stdout + r.stderr).trim()}`);
  return r.stdout;
}

/** systemctl пользователя: запуск из Host приходит без переменных сеанса. */
const systemctl = (...a) => run("systemctl", ["--user", ...a], { env: { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}` } });
const unitFile = () => join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "systemd", "user", `${unit}.service`);
const xml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Поставить сторожа службой ОС: переживает перезапуски Host и службы машины и перезагрузку; упавший поднимается через секунду (Linux) или минуту (Windows). */
function install() {
  if (resolve(process.argv[1]) !== script) copyFileSync(process.argv[1], script);
  if (WIN) {
    // задача планировщика под этим же пользователем без сохранённого пароля (S4U): идёт без входа пользователя, со старта системы и сейчас;
    // предела работы нет, от батареи не зависит
    const user = run("whoami", []).trim();
    const task = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Triggers><BootTrigger><Enabled>true</Enabled></BootTrigger></Triggers>
  <Principals><Principal id="Author"><UserId>${xml(user)}</UserId><LogonType>S4U</LogonType><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author"><Exec><Command>${xml(process.execPath)}</Command><Arguments>${xml(`"${script}" --watch --home "${home}" --installed`)}</Arguments></Exec></Actions>
</Task>`;
    const file = join(home, "host-db-task.xml");
    writeFileSync(file, Buffer.from("\ufeff" + task, "utf16le"));
    try {
      run("schtasks", ["/create", "/tn", unit, "/xml", file, "/f"]);
    } catch (e) {
      throw new Error(`${e.message} — задачу со старта системы создаёт только администратор: служба флота этой машины должна идти под ним`);
    } finally {
      rmSync(file, { force: true });
    }
    run("schtasks", ["/run", "/tn", unit]);
  } else {
    // служба живёт без входа пользователя и поднимается после перезагрузки — как служба машины
    run("loginctl", ["enable-linger", userInfo().username]);
    mkdirSync(join(unitFile(), ".."), { recursive: true });
    writeFileSync(unitFile(), `[Unit]\nDescription=Switchboard: перенос хранилища Host в базу\nStartLimitIntervalSec=0\n\n[Service]\nExecStart="${process.execPath}" "${script}" --watch --home "${home}" --installed\nRestart=on-failure\nRestartSec=1\n\n[Install]\nWantedBy=default.target\n`);
    systemctl("daemon-reload");
    systemctl("enable", `${unit}.service`);
    systemctl("restart", `${unit}.service`);
  }
}

/** Снять сторожа. stop — остановить и его процесс; сам сторож снимает себя без остановки и выходит следом. */
function uninstall(stop) {
  if (WIN) {
    if (stop) spawnSync("schtasks", ["/end", "/tn", unit]);
    run("schtasks", ["/delete", "/tn", unit, "/f"]);
  } else {
    systemctl("disable", ...(stop ? ["--now"] : []), `${unit}.service`);
    rmSync(unitFile(), { force: true });
    systemctl("daemon-reload");
  }
  rmSync(script, { force: true });
}

if (mode === "--install" || mode === "--uninstall") {
  try {
    if (mode === "--install") install();
    else uninstall(true);
    console.log(JSON.stringify({ ok: true, unit, why: mode === "--install" ? `сторож поставлен: ${WIN ? "задача планировщика" : "служба systemd пользователя"} ${unit}` : `сторож ${unit} снят` }));
    process.exit(0);
  } catch (e) {
    console.log(JSON.stringify({ ok: false, unit, why: e.message }));
    process.exit(1);
  }
}

// у Host между двумя стартами подряд около секунды, перенос занимает треть: круг короткий
const pause = Number(flag("--pause") ?? 50);
let said;
for (;;) {
  let now;
  try {
    now = look();
  } catch (e) {
    // файл читали, пока его писали или стирали: что сейчас, неизвестно — смотрим снова
    now = { wait: `не прочиталось, смотрю снова: ${e.message}` };
  }
  let end;
  try {
    end = now.done ? { ok: true, why: `в ${store} прежних файлов нет: переносить нечего` } : now.finish ? await finish(now.finish) : now.files ? await move(now.files) : undefined;
  } catch (e) {
    end = { ok: false, why: e.message };
  }
  if (end) {
    note(end.ok ? "info" : "error", end);
    if (end.ok && args.includes("--installed")) {
      try {
        uninstall(false);
      } catch (e) {
        note("error", { ok: false, why: `сторож себя не снял: ${e.message}` });
      }
    }
    process.exit(end.ok ? 0 : 1);
  }
  if (now.wait !== said) note("info", { wait: (said = now.wait) }, "store_watch");
  await sleep(pause);
}
