// Шаг «машины» выкладки: сборка под следующим номером уходит в каталог флота и назначается ему; машины на связи встают на неё, сессии остаются.
// Хозяин шага один: его зовут выкладка (tools/deploy/fleet.mjs), подъём флота в коробке (tools/box/box.mjs) и живая проверка «выкладка сборки».
//   node tools/deploy/machines.mjs <флот> [устройство]
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { httpTransport, newId } from "@sb/protocol";
import { dev, fleetEnv, pass } from "../dev.mjs";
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

/** Запрос флоту пропуском устройства из настроек разработки: результат или отказ словом. */
export function fleetMust(fleet, device) {
  const key = pass(fleet, device);
  const transport = httpTransport({ base: fleetEnv.SB2_BASE, key });
  return async (type, fields = {}) => {
    const r = await transport.call({ ...fields, type, id: newId("r"), trace: newId("t") });
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.why ?? ""}`);
    return r.result;
  };
}

/** Ждать, пока оповещённые машины встанут на сборку. Кого ждать, решает каждый шаг заново — по свежей картине флота и каталогу сборок, а не
 *  по списку оповещённых: машину ждут, пока ей назначена эта сборка и она на связи.
 *  Закреплённая на другой сборке на эту не встанет; машина без связи встанет, когда её служба подключится и спросит план.
 *  «На связи» — служба машины или Host: служба, подменяя себя, уходит со связи на секунды при живом Host — такую ждут; нет обоих — машины нет.
 *  Итог: on — кто встал, skipped — кого не ждали и почему. За предел не встали — ошибка. */
export async function rollWait(call, build, told, { wait = sleep, limit = ROLL_MS } = {}) {
  for (const end = Date.now() + limit; ; await wait(2000)) {
    const [{ machines }, { stable, pins }] = await Promise.all([call("fleet.list"), call("builds.list")]);
    const on = [], late = [], skipped = [];
    for (const name of told) {
      const m = machines.find((x) => x.name === name);
      const due = pins[name] ?? stable;
      if (due !== build) skipped.push({ name, why: `закреплена на сборке ${due}` });
      else if (!m?.keeper && !m?.online) skipped.push({ name, why: "не на связи" });
      else (m.build === build ? on : late).push(name);
    }
    if (!late.length) return { on, skipped };
    if (Date.now() > end) throw new Error(`машины не встали на сборку ${build} за ${limit / 60_000} мин: ${late.join(", ")}`);
  }
}

/** Довести новую сборку до машин флота. Итог: номер сборки и номер отката; сколько сессий было, какие пропали и какие упали.
 *  Сборка не собралась или машины не встали на неё за предел — ошибка; судьбу сессий решает тот, кто звал. */
export async function rollMachines(fleet, device = "ci") {
  const call = fleetMust(fleet, device);
  const catalog = await call("builds.list");
  const build = nextBuild(catalog.builds);
  // сессии до подмены Host: после неё каждая должна быть на месте, новых сбоев — 0
  const was = new Map((await call("fleet.list")).sessions.map((s) => [s.callsign, s.state]));
  const built = await exec(process.execPath, [path.join(root, "tools/build/build.mjs"), String(build), "--upload", fleet, device], { cwd: root, stdio: "inherit", timeout: BUILD_MS });
  if (built.status !== 0) throw new Error(`сборка ${build}: ${built.status === null ? "предел вышел" : "код " + built.status}`);
  // сборка назначена флоту; весть о плане получили службы машин (Keeper) на связи: Host подменяет только служба
  const { told } = await call("builds.deploy", { build });
  const { on, skipped } = await rollWait(call, build, told);
  let lost = [], failed = [];
  for (const end = Date.now() + BACK_MS; ; await sleep(2000)) {
    const now = new Map((await call("fleet.list")).sessions.map((s) => [s.callsign, s.state]));
    lost = [...was.keys()].filter((c) => !now.has(c));
    failed = [...was.keys()].filter((c) => now.get(c) === "failed" && was.get(c) !== "failed");
    if (!lost.length || Date.now() > end) break;
  }
  return { build, back: catalog.stable, on, skipped, was: was.size, lost, failed };
}

/** Итог шага одной строкой. */
export const rollLine = (r) => `машины — сборка ${r.build} (откат ${r.back ?? "нет"}) на ${r.on.join(", ") || "ни одной"}${r.skipped.length ? "; не ждали: " + r.skipped.map((m) => `${m.name} — ${m.why}`).join(", ") : ""}; сессий до ${r.was}, пропало ${r.lost.length}, новых сбоев ${r.failed.length}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [fleet, device] = process.argv.slice(2);
  if (!fleet) throw new Error("нужно: <флот> [устройство]");
  const r = await rollMachines(fleet, device);
  console.log((r.lost.length || r.failed.length ? "✗ " : "✓ ") + rollLine(r));
  process.exit(r.lost.length || r.failed.length ? 1 : 0);
}
