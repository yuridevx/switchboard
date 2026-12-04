// Шаг «машины» выкладки: сборка под следующим номером уходит в каталог флота и назначается ему; машины на связи встают на неё, сессии остаются.
// Хозяин шага один: его зовут выкладка (tools/deploy/fleet.mjs), подъём флота в коробке (tools/box/box.mjs) и живая проверка «выкладка сборки».
//   node tools/deploy/machines.mjs <флот> [устройство]
// Машина встала, когда её служба (Keeper) назвала исполненной ревизию этого назначения, отпечатки её частей — те, что в сборке, Host
// сказал «готов» и вышел на связь со сборкой своей части. Часть, чей код не менялся, сборка называет прежним файлом: номер сборки у
// Keeper и Host машины может быть разным.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { httpTransport, newId } from "@sb/protocol";
import { fleetEnv, local, pass } from "../dev.mjs";
import { nextBuild } from "./plan.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const BUILD_MS = 15 * 60_000; // предел сборки и загрузки
const ROLL_MS = 10 * 60_000; // предел ожидания, пока машины встанут на новую сборку
const BACK_MS = 3 * 60_000; // предел ожидания, пока сессии вернутся после подмены Host
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Команда до конца, не занимая цикл событий: код выхода (null — снята по пределу opts.timeout) и вывод, если он взят в трубу.
 *  Синхронный запуск держал бы цикл, пока сервер закрывает простаивающее соединение общего клиента, — следующий запрос ушёл бы в закрытое. */
export const exec = (cmd, args, opts = {}) => new Promise((done) => {
  const child = spawn(cmd, args, { stdio: "inherit", ...opts });
  let stdout = "";
  child.stdout?.on("data", (d) => (stdout += d));
  child.on("close", (status) => done({ status, stdout }));
});

/** Запрос флоту пропуском устройства из настроек разработки: ответ как есть — исход и слово отказа. */
function fleetCall(fleet, device) {
  const transport = httpTransport({ base: fleetEnv.SB2_BASE, key: pass(fleet, device) });
  return (type, fields = {}) => transport.call({ ...fields, type, id: newId("r"), trace: newId("t") });
}

/** Запрос флоту пропуском устройства из настроек разработки: результат или отказ словом. */
export function fleetMust(fleet, device) {
  const ask = fleetCall(fleet, device);
  return async (type, fields = {}) => {
    const r = await ask(type, fields);
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.why ?? ""}`);
    return r.result;
  };
}

/** Что машине осталось до сборки: пусто — встала. Чистая функция от ответа её Keeper, её строки в картине флота и того, что названо сборкой. */
export function behind(state, row, want) {
  if (!state) return "служба машины не отвечает";
  const part = (name) => state.parts?.find((p) => p.name === name);
  const keeper = part("keeper"), host = part("host");
  // Keeper прежнего вида частей не называет: машина на переходе — сначала встаёт на новейшую сборку без частей
  if (!keeper) return `Keeper машины не читает части (сборка Keeper ${state.build})`;
  if (state.rev !== want.rev) return `ревизия ${want.rev} не исполнена (названа ${state.rev ?? "никакая"})`;
  if (keeper?.print !== want.keeper.print) return "файл Keeper не тот, что в сборке";
  if (host?.print !== want.host.print) return "Host не тот, что в сборке";
  if (host.state !== "ready") return `Host ${host.state}`;
  if (!row?.online || row.build !== host.build) return `Host сборки ${host.build} не на связи`;
  return "";
}

/** Довести новую сборку до машин флота. remake — части (host, keeper), которые собрать заново, хотя код не менялся.
 *  Итог: номер сборки и номер отката, ревизия назначения, части сборки; сколько сессий было, какие пропали и какие упали.
 *  Сборка не собралась, машина назвала сбой части или машины не встали за предел — ошибка с причиной; судьбу сессий решает тот, кто звал. */
/** Машины на связи, закреплённые на другой сборке, названы в итоге поимённо: на новую сборку они не встали, и шаг их не ждал. */
export async function rollMachines(fleet, device = "ci", { remake = [] } = {}) {
  const call = fleetMust(fleet, device), ask = fleetCall(fleet, device);
  const catalog = await call("builds.list");
  const build = nextBuild(catalog.builds);
  // сессии до подмены Host: после неё каждая должна быть на месте, новых сбоев — 0
  const was = new Map((await call("fleet.list")).sessions.map((s) => [s.callsign, s.state]));
  // флот в коробке получает сборку только под систему своего компьютера
  const args = [String(build), "--upload", fleet, device, ...(local() ? ["--own"] : []), ...remake.flatMap((p) => ["--remake", p])];
  const built = await exec(process.execPath, [path.join(root, "tools/build/build.mjs"), ...args], { cwd: root, stdio: "inherit", timeout: BUILD_MS });
  if (built.status !== 0) throw new Error(`сборка ${build}: ${built.status === null ? "предел вышел" : "код " + built.status}`);
  const files = (await call("builds.list")).builds.find((b) => b.build === build).parts;
  const pick = (f) => ({ print: f.print, build: f.build });
  const parts = { host: pick(files.find((f) => f.name === "host.tgz")), keeper: pick(files.find((f) => f.name.startsWith("keeper-"))) };
  const from = Date.now();
  // сборка назначена флоту; на неё встают машины, чья служба (Keeper) получила весть о плане: части меняет только она.
  // Машину без службы на связи ждать нечего — она встанет на сборку, когда её служба подключится и спросит план;
  // машину, закреплённую на другой сборке, тоже: ей назначена не эта
  const { told, rev } = await call("builds.deploy", { build });
  const waited = told.filter((m) => (catalog.pins[m] ?? build) === build);
  // закреплённые на другой сборке — из машин, чья служба на связи: машина не на связи на сборку не встаёт и без закрепления
  const pinned = told.filter((m) => (catalog.pins[m] ?? build) !== build).map((machine) => ({ machine, build: catalog.pins[machine] }));
  const want = { rev, ...parts };
  for (const end = Date.now() + ROLL_MS; ; await sleep(2000)) {
    const rows = (await call("fleet.list")).machines;
    const late = [];
    for (const m of waited) {
      // сбой части машина пишет в журнал флота с причиной: он кончает ожидание сразу, а не по пределу
      const fell = (await call("ledger.read", { machine: m, after: from })).events.find((e) => e.what === "host.failed" || e.what === "keeper.failed");
      if (fell) throw new Error(`${m}: ${fell.text}`);
      // после подмены себя служба поднимается снова: пока её нет на связи, запрос к ней отказывает — это «ещё нет», а не сбой
      const s = await ask("keeper.state", { to: `.keeper@${m}` });
      const why = behind(s.ok ? s.result : null, rows.find((r) => r.name === m), want);
      if (why) late.push(`${m} — ${why}`);
    }
    if (!late.length) break;
    if (Date.now() > end) throw new Error(`машины не встали на сборку ${build} за ${ROLL_MS / 60_000} мин: ${late.join("; ")}`);
  }
  let lost = [], failed = [];
  for (const end = Date.now() + BACK_MS; ; await sleep(2000)) {
    const now = new Map((await call("fleet.list")).sessions.map((s) => [s.callsign, s.state]));
    lost = [...was.keys()].filter((c) => !now.has(c));
    failed = [...was.keys()].filter((c) => now.get(c) === "failed" && was.get(c) !== "failed");
    if (!lost.length || Date.now() > end) break;
  }
  return { build, back: catalog.stable, told, waited, pinned, rev, parts, was: was.size, lost, failed };
}

/** Итог шага одной строкой. */
export const rollLine = (r) => `машины — сборка ${r.build} (откат ${r.back ?? "нет"}; Host сборки ${r.parts.host.build}, Keeper сборки ${r.parts.keeper.build}) на ${r.waited.join(", ") || "ни одной: служб машин на связи нет"}${r.pinned.length ? `; закреплены на другой сборке и не тронуты: ${r.pinned.map((p) => `${p.machine} — ${p.build}`).join(", ")}` : ""}; сессий до ${r.was}, пропало ${r.lost.length}, новых сбоев ${r.failed.length}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [fleet, device] = process.argv.slice(2);
  if (!fleet) throw new Error("нужно: <флот> [устройство]");
  const r = await rollMachines(fleet, device);
  console.log((r.lost.length || r.failed.length ? "✗ " : "✓ ") + rollLine(r));
  process.exit(r.lost.length || r.failed.length ? 1 : 0);
}
