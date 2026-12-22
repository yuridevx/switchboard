// Шаг «машины» выкладки: сборка под следующим номером уходит в каталог флота и назначается ему; машины на связи встают на неё, сессии остаются.
// Хозяин шага один: его зовут выкладка (tools/deploy/fleet.mjs), подъём флота в коробке (tools/box/box.mjs) и живая проверка «выкладка сборки».
//   node tools/deploy/machines.mjs <флот> [устройство]
// Машина встала, когда её служба (Keeper) назвала исполненной ревизию этого назначения, отпечатки её частей — те, что в сборке, каждая
// часть, которую служба ведёт процессом, сказала «готов», а Host вышел на связь со сборкой своей части. Части — те, что называет сборка. Часть, чей код не менялся, сборка называет прежним файлом: номер сборки у
// Keeper и Host машины может быть разным.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { failWord, httpTransport, newId, partOf } from "@sb/protocol";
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
export function fleetCall(fleet, device) {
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
  const keeper = part("keeper");
  // Keeper прежнего вида частей не называет: машина на переходе — ставит Host и Keeper сборки по мосту прежних полей
  if (!keeper) return `Keeper машины не читает части (сборка Keeper ${state.build})`;
  // ревизия одна на флот и растёт с каждым назначением, чужим тоже (закрепили другую машину): исполнена эта или более поздняя
  if (!(state.rev >= want.rev)) return `ревизия ${want.rev} не исполнена (названа ${state.rev ?? "никакая"})`;
  if (keeper.print !== want.keeper.print) return "файл Keeper не тот, что в сборке";
  // машина для скриптов: в её плане один Keeper — остальных частей сборки и Host на связи у неё не ждут
  if (row?.kind === "scripts") return "";
  // части, которые служба ведёт процессом: все части назначения, кроме неё самой
  for (const name of partsOf(want).filter((n) => n !== "keeper")) {
    const p = part(name);
    if (p?.print !== want[name].print) return `${title(name)} — не та, что в сборке`;
    if (p.state !== "ready") return `${title(name)} ${p.state}`;
  }
  const host = part("host");
  if (!row?.online || row.build !== host.build) return `Host сборки ${host.build} не на связи`;
  return "";
}

/** Части назначения по имени: всё, что оно называет, кроме ревизии. */
const partsOf = (want) => Object.keys(want).filter((name) => name !== "rev");
/** Часть словами причины. */
const title = (name) => (name === "host" ? "Host" : "часть " + name);

/** Части сборки каталога под систему машин этого флота: имя части → отпечаток кода и сборка, где собран файл. Какой файл — чья часть,
 *  говорит договор каталога; файл Keeper у каждой системы свой, отпечаток кода у них один. */
export const buildParts = (files) => Object.fromEntries(files.filter((f) => partOf(f)).map((f) => [partOf(f), { print: f.print, build: f.build }]));

/** Сбой части этого назначения среди событий журнала флота: событие сбоя называет сборку — номер назначенной или сборку, где собрана
 *  эта же часть. Сбой другой сборки — прежнего плана, который машина ещё доводила, — к этому назначению не относится. */
export const fell = (events, build, want) => events.find((e) => partsOf(want).some((part) => e.what === failWord(part) && [build, want[part].build].includes(e.data?.build)));

/** Машина не встала на сборку: предел вышел либо она назвала сбой. Отказ самого чтения флота — обычная ошибка: о машинах он ничего не говорит. */
export class Unmet extends Error {}

/** Сбой части этого назначения у машины name, который она назвала после from — времени назначения в журнале флота: ожидание кончается
 *  сразу её словами, а не по пределу. */
async function failed(call, name, build, want, from) {
  const events = (await Promise.all(partsOf(want).map((part) => call("ledger.read", { machine: name, after: from, what: failWord(part) })))).flatMap((r) => r.events);
  const bad = fell(events, build, want);
  if (bad) throw new Unmet(`${name}: ${bad.text}`);
}

/** Ждать, пока оповещённые машины встанут на сборку. Кого ждать, решает каждый шаг заново — по свежей картине флота и каталогу сборок, а не
 *  по списку оповещённых: машину ждут, пока ей назначена эта сборка и она на связи.
 *  Закреплённая на другой сборке на эту не встанет; машина без связи встанет, когда её служба подключится и спросит план.
 *  «На связи» — служба машины или Host: служба, подменяя себя, уходит со связи на секунды при живом Host — такую ждут; нет обоих — машины нет.
 *  late — чего машине не хватает до сборки: пусто — встала; бросает — машина назвала сбой, ожидание кончено сразу. Что значит
 *  «встала», называет тот, кто зовёт: своего правила у ожидания нет.
 *  Итог: on — кто встал, skipped — кого не ждали и почему. За предел не встали — ошибка с тем, чего не хватило каждой. */
export async function rollWait(call, build, told, { wait = sleep, limit = ROLL_MS, late: behindOf }) {
  for (const end = Date.now() + limit; ; await wait(2000)) {
    const [{ machines }, { stable, pins }] = await Promise.all([call("fleet.list"), call("builds.list")]);
    const on = [], late = [], skipped = [];
    for (const name of told) {
      const m = machines.find((x) => x.name === name);
      const due = pins[name] ?? stable;
      if (due !== build) skipped.push({ name, why: `закреплена на сборке ${due}` });
      else if (!m?.keeper && !m?.online) skipped.push({ name, why: "не на связи" });
      else {
        const why = await behindOf(name, m);
        if (why) late.push({ name, why });
        else on.push(name);
      }
    }
    if (!late.length) return { on, skipped };
    if (Date.now() > end) throw new Unmet(`машины не встали на сборку ${build} за ${limit / 60_000} мин (${late.map((m) => `${m.name} — ${m.why}`).join("; ")}): ${late.map((m) => m.name).join(", ")}`);
  }
}

/** Довести новую сборку до машин флота. remake — части, которые собрать заново, хотя код не менялся.
 *  before — что сделать после сборки и до назначения её флоту.
 *  Итог: номер сборки и номер отката, ревизия назначения, части сборки; кто встал и кого не ждали; сколько сессий было, какие пропали и
 *  какие упали. Сборка не собралась, машина назвала сбой части или машины не встали за предел — ошибка с причиной; судьбу сессий решает
 *  тот, кто звал. */
export async function rollMachines(fleet, device = "ci", { remake = [], before } = {}) {
  const call = fleetMust(fleet, device), ask = fleetCall(fleet, device);
  const catalog = await call("builds.list");
  const build = nextBuild(catalog.builds);
  // сессии до подмены Host: после неё каждая должна быть на месте, новых сбоев — 0. Время последнего события журнала флота берётся до
  // картины: всё, что убрано по запросу после него, журнал назовёт событием «убрана»
  const since = (await call("ledger.read", { limit: 1 })).events[0]?.at ?? 0;
  const was = new Map((await call("fleet.list")).sessions.map((s) => [s.callsign, s.state]));
  // флот в коробке получает сборку только под систему своего компьютера
  const args = [String(build), "--upload", fleet, device, ...(local() ? ["--own"] : []), ...remake.flatMap((p) => ["--remake", p])];
  const built = await exec(process.execPath, [path.join(root, "tools/build/build.mjs"), ...args], { cwd: root, stdio: "inherit", timeout: BUILD_MS });
  if (built.status !== 0) throw new Error(`сборка ${build}: ${built.status === null ? "предел вышел" : "код " + built.status}`);
  const files = (await call("builds.list")).builds.find((b) => b.build === build).parts;
  const parts = buildParts(files);
  // сборка собрана и загружена, машины её ещё не знают: последний миг до подмены — тому, кто звал (проба выкладки открывает свои сессии)
  await before?.();
  // сборка назначена флоту; весть о плане получили службы машин (Keeper) на связи: Host подменяет только служба
  const { told, rev } = await call("builds.deploy", { build });
  const want = { rev, ...parts };
  // с какого времени читать сбои — время записи этого назначения в журнале флота: часы у журнала свои, с часами этого компьютера их не сверяют
  const from = (await call("ledger.read", { what: "builds.deploy", limit: 20 })).events.find((e) => e.data?.rev === rev)?.at;
  if (from === undefined) throw new Error(`назначение сборки ${build} (ревизия ${rev}) не найдено в журнале флота`);
  const { on, skipped } = await rollWait(call, build, told, {
    late: async (name, row) => {
      await failed(call, name, build, want, from);
      // после подмены себя служба поднимается снова: пока её нет на связи, запрос к ней отказывает — это «ещё нет», а не сбой
      const s = await ask("keeper.state", { to: `.keeper@${name}` });
      return behind(s.ok ? s.result : null, row, want);
    },
  });
  const back = await backWait(call, was, since);
  return { build, back: catalog.stable, on, skipped, rev, parts, was: was.size, ...back };
}

/** Ждать, пока сессии вернутся после подмены Host. was — позывной → состояние до подмены, since — время журнала флота до той картины.
 *  Пропала — была и нет, и журнал флота не назвал её убранной: сессию, которую убрали по запросу, пока шла подмена, не ждут — её
 *  событие «убрана» пишет Host, который довёл удаление. Упала — стала failed, а не была.
 *  Итог: lost и failed — позывные. Пропавших ждут до предела: Host поднимает сессии не разом. */
export async function backWait(call, was, since, { wait = sleep, limit = BACK_MS } = {}) {
  for (const end = Date.now() + limit; ; await wait(2000)) {
    const now = new Map((await call("fleet.list")).sessions.map((s) => [s.callsign, s.state]));
    const gone = [...was.keys()].filter((c) => !now.has(c));
    const removed = gone.length ? new Set((await call("ledger.read", { what: "session.removed", after: since, limit: 500 })).events.map((e) => e.callsign)) : new Set();
    const lost = gone.filter((c) => !removed.has(c));
    const failed = [...was.keys()].filter((c) => now.get(c) === "failed" && was.get(c) !== "failed");
    if (!lost.length || Date.now() > end) return { lost, failed };
  }
}

/** Сессии после подмены Host не на месте — словами, с позывными: пусто — все на месте. Одна строка для выкладки и для этого шага. */
export const rollBad = (r) => [r.lost.length ? `пропали ${r.lost.join(", ")}` : "", r.failed.length ? `упали ${r.failed.join(", ")}` : ""].filter(Boolean).join("; ");

/** Ждать, пока машины на связи встанут на сборку, назначенную флоту, — когда прогон сборку не несёт: её назначили раньше, а
 *  машина могла её ещё не исполнить (закрепление только что снято). Ревизия — последнего назначения в журнале флота, части — сборки из
 *  каталога. Сборка без частей — сверять нечем, ждать некого. Не вставшая машина, назвавшая сбой этого назначения, ожидание кончает: сама
 *  служба тот же план не повторит. Итог и отказ — как у rollWait. */
export async function standWait(call, ask, opts = {}) {
  const [{ machines }, catalog, { events }] = await Promise.all([call("fleet.list"), call("builds.list"), call("ledger.read", { what: "builds.deploy", limit: 1 })]);
  const files = catalog.builds.find((b) => b.build === catalog.stable)?.parts;
  if (!files) return { on: [], skipped: [] };
  const want = { rev: events[0]?.data?.rev ?? 0, ...buildParts(files) }, from = events[0]?.at ?? 0;
  // на связи — служба или Host, как у закреплённых: служба, подменяя себя, уходит со связи на секунды
  const told = machines.filter((m) => m.keeper || m.online).map((m) => m.name);
  return rollWait(call, catalog.stable, told, {
    ...opts,
    late: async (name, row) => {
      const s = await ask("keeper.state", { to: `.keeper@${name}` });
      const why = behind(s.ok ? s.result : null, row, want);
      if (why) await failed(call, name, catalog.stable, want, from);
      return why;
    },
  });
}

/** Как standWait, но назначение, которое машина не исполнила, повторяется: та же сборка назначается флоту снова — новая ревизия и весть
 *  о плане службам машин. Сама служба тот же план не повторяет: после сбоя (DNS не ответил при скачивании) она ждёт следующего назначения
 *  (прод 21 дек., сборки 126 и 128). Повтор один: сбой после него — отказ её словами. Флот не прочитан — отказ, назначения нет.
 *  Итог — как у standWait; again — ревизия повтора. */
export async function standAgain(call, ask, opts = {}) {
  const now = await standWait(call, ask, { ...opts, limit: -1 }).catch((e) => {
    if (!(e instanceof Unmet)) throw e;
  });
  if (now) return now;
  const { stable } = await call("builds.list");
  const { rev } = await call("builds.deploy", { build: stable });
  return { ...(await standWait(call, ask, opts)), again: rev };
}

/** Машины на связи, закреплённые на другой сборке, чем назначена флоту: на выложенный коммит они не встали — их называет итог прогона.
 *  Закрепление — слово человека «не трогать»: выкладку и метку флота оно не держит. Закреплённая без связи в итог не идёт. Чистая
 *  функция от свежей картины флота и каталога сборок. */
export const pinnedAway = (machines, { stable, pins }) =>
  machines.filter((m) => (m.keeper || m.online) && pins[m.name] != null && pins[m.name] !== stable).map((m) => ({ name: m.name, build: pins[m.name] }));

/** Итог шага одной строкой. */
export const rollLine = (r) => `машины — сборка ${r.build} (откат ${r.back ?? "нет"}) на ${r.on.join(", ") || "ни одной"}${r.skipped.length ? "; не ждали: " + r.skipped.map((m) => `${m.name} — ${m.why}`).join(", ") : ""}; сессий до ${r.was}, пропало ${r.lost.length}, новых сбоев ${r.failed.length}`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [fleet, device] = process.argv.slice(2);
  if (!fleet) throw new Error("нужно: <флот> [устройство]");
  const r = await rollMachines(fleet, device);
  const bad = rollBad(r);
  console.log((bad ? "✗ " : "✓ ") + rollLine(r) + (bad ? ` — ${bad}` : ""));
  process.exit(bad ? 1 : 0);
}
