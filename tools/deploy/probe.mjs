// Проба шага «машины» выкладки на дев-флот: сборка, которая снимает процессы сессий, дальше дев-флота не идёт.
// Перед подменой частей машины на каждой машине открыта пробная сессия: её ход держит команду, а в фоне идёт вторая работа. После подмены
// Host и посредника шаг сверяет три вещи: процесс пробной сессии тот же, ход кончился своим итогом и фоновая работа дописала; второй ход и
// команда идут на том же процессе (пара версий движка Host и процесса); живых процессов сессий на машинах флота снято 0 — строк запуска в
// журнале машины за окно выкладки с причиной не из списка «просьба или смерть». Больше нуля — красный по вине продукта.
// Проба идёт только на дев-флоте с настоящей моделью: в коробке подмену проверяет «выкладка сборки», на прод идёт коммит, прошедший дев-флот.
//   node tools/deploy/probe.mjs <флот> [устройство] — одна проба без подмены: открыть, отпустить, сверить
import { pathToFileURL } from "node:url";
import { rooted } from "../fleet/root.mjs";
import { again, fleetCall, fleetMust, sleep } from "./machines.mjs";

const MODEL = { key: "claude", model: "claude-haiku-5-5" };
const PROJECT = "live";
const TURN_MS = 3 * 60_000; // предел ожидания хода пробной сессии
const STUCK_MS = 9.5 * 60_000; // команда пробы сама кончается раньше предела инструмента харнеса (10 мин)
/** Причины запуска процесса, которые не снимают живой процесс без просьбы: открыта, попросили, вышел сам, подъём при старте, подключение. */
const ASKED = new Set(["open", "asked", "died", "boot", "attach"]);

/** Снятые процессы среди строк запуска журнала машины: запуск с причиной не из списка. Строка без причины — от сборки, которая причин
 *  ещё не писала: её не судим. Чистая функция. */
export const droppedOf = (lines) => lines.filter((l) => l.msg === "launch" && l.why !== undefined && !ASKED.has(l.why)).map((l) => `${l.callsign ?? "?"} (${l.why})`);

/** Скрипт команды пробы: началась — файл «вид.on»; ждёт файл-ворота в своей папке; дождался — слово «вид-done» в вывод и в файл вида. */
const WAIT = `import fs from "node:fs";
const kind = process.argv[2], end = Date.now() + ${STUCK_MS};
fs.writeFileSync(kind + ".on", "");
(function wait() {
  if (fs.existsSync("go.txt")) { fs.writeFileSync(kind + ".txt", kind + "-done"); console.log(kind + "-done"); return; }
  if (Date.now() > end) { console.log(kind + "-late"); return; }
  setTimeout(wait, 300);
})();
`;
const PROMPT = [
  "Выполни ровно два вызова инструмента Bash по порядку и больше ничего.",
  "1. Команда `node wait.mjs bg` — в фоне (run_in_background: true).",
  "2. Команда `node wait.mjs fg` — не в фоне, timeout 600000. Дождись её вывода.",
  "После второго вызова ответь одной строкой: вывод второй команды дословно.",
].join("\n");
const SECOND = "Выполни в Bash одну команду `node wait.mjs two` (не в фоне) и ответь одной строкой: её вывод дословно.";

/** Скрипт на машине до конца: вывод. Оболочка — node: один текст на Linux и Windows. out — всё, что напечатано, в оба потока: в поток
 *  ошибок скрипты пробы не пишут, а причина сбоя стоит в конце. */
async function onMachine(call, machine, code) {
  let r = await call("shell.run", { to: "@" + machine, shell: "node", wait: 30, script: `import fs from "node:fs";import os from "node:os";import path from "node:path";${code}` });
  while (r.state === "running") r = await call("shell.wait", { to: "@" + machine, run: r.run, wait: 30 });
  if (r.code !== 0) throw new Error(`проба: скрипт на ${machine} кончился кодом ${r.code}: ${String(r.out ?? "").trim().slice(-300)}`);
  return String(r.out ?? "");
}
const dirOf = (name) => `path.join(os.homedir(), "sb-deploy-probe", ${JSON.stringify(name)})`;
const row = async (call, callsign) => (await call("fleet.list", { q: callsign })).sessions.find((s) => s.callsign === callsign);
const read = async (call, callsign) => (await call("session.history", { to: callsign, limit: 40 })).records;
/** Конец хода, чья команда вывела word: первая запись конца после её вывода; нет её — undefined. Чистая функция. */
export function endAfter(records, word) {
  const said = records.filter((r) => r.kind === "tool" && String(r.text ?? "").includes(word)).map((r) => r.seq);
  return said.length ? records.filter((r) => r.kind === "end" && r.seq > Math.min(...said)).sort((a, b) => a.seq - b.seq)[0] : undefined;
}
/** Ход с этой командой кончен, и его записи дошли до истории флота. Строка сессии говорит «свободна» раньше: записи машина шлёт пачками,
 *  и после подмены Host пачка с концом хода ждёт своей очереди. Не дождались — ошибка с тем, что в истории есть. */
async function ended(call, callsign, word) {
  for (const till = Date.now() + TURN_MS; ; await sleep(2000)) {
    const records = await read(call, callsign), end = endAfter(records, word);
    if (end && (await row(call, callsign))?.state === "idle") return end;
    if (Date.now() > till) throw new Error(`проба ${callsign}: ход с командой «${word}» не кончился за ${TURN_MS / 60_000} мин — в истории: ${records.map((r) => (r.kind === "end" ? `end ${r.stop}` : r.kind)).join(", ") || "пусто"}`);
  }
}
/** Строки запуска процесса в журнале машины с времени from, старые первыми. */
const launches = async (call, machine, from, session) =>
  (await call("machine.journal", { to: "@" + machine, part: "host", since: from, limit: 1000, ...(session ? { session } : {}) })).lines.filter((l) => l.msg === "launch").reverse();

/** Открыть пробные сессии перед подменой: на каждой машине с сессиями ход держит команду, в фоне идёт вторая работа.
 *  from — начало окна, за которое считаются снятые процессы (часы машины — из её журнала не берём: окно с запасом по часам флота).
 *  Итог — что сверять после подмены: сессии и начало окна. */
export async function probeStart(fleet, device, from = Date.now() - 60_000) {
  const call = fleetMust(fleet, device), tag = Date.now().toString(36);
  const machines = (await call("fleet.list")).machines.filter((m) => m.online && m.kind !== "scripts").map((m) => m.name);
  const probes = [];
  if (machines.length) await rooted(call, { project: PROJECT, machine: machines[0], ...MODEL });
  for (const machine of machines) {
    const name = `deploy-probe-${tag}`, callsign = `${name}@${machine}`;
    await onMachine(call, machine, `const d=${dirOf(name)};fs.mkdirSync(d,{recursive:true});fs.writeFileSync(path.join(d,"wait.mjs"),${JSON.stringify(WAIT)});`);
    const cwd = (await onMachine(call, machine, `process.stdout.write(${dirOf(name)})`)).trim();
    await call("session.open", { to: "@" + machine, spec: { name, cwd, ...MODEL, project: PROJECT, title: "code · проба выкладки: ход и фон" }, prompt: PROMPT });
    probes.push({ machine, name, callsign });
  }
  // ход дошёл до своей команды: обе работы начались — это говорят их файлы на машине — и ход занят. Историю разговора здесь не спрашивают:
  // службы уже новые, а Host ещё прежний, и смена договора журнала держит его записи на машине до подмены (23 дек. 2026, log.write)
  for (const p of probes) {
    for (const end = Date.now() + TURN_MS; ; await sleep(2000)) {
      const on = await onMachine(call, p.machine, `const d=${dirOf(p.name)};process.stdout.write(String(["bg","fg"].every((k)=>fs.existsSync(path.join(d,k+".on")))))`);
      const s = await row(call, p.callsign);
      if (s?.state === "busy" && on === "true") break;
      if (s?.state === "idle") throw new Error(`проба ${p.callsign}: ход кончился до подмены — команда не держит: ${(s.result ?? "").slice(0, 200)}`);
      if (Date.now() > end) throw new Error(`проба ${p.callsign}: ход не дошёл до команды за ${TURN_MS / 60_000} мин (сессия ${s?.state ?? "пропала"})`);
    }
  }
  return { fleet, device, from, probes };
}

/** Сверить пробу после подмены частей машин. Итог: строка шага и bad — что не так словами (пусто — снятых 0, ходы кончились своим итогом). */
export async function probeCheck({ fleet, device, from, probes }, { must = fleetMust(fleet, device), ask = fleetCall(fleet, device), wait } = {}) {
  // машины уже на новой сборке: красная проба требует следующей — оборванный запрос идёт снова. Скрипты пробы повтора не боятся
  const call = again(must, { wait });
  const bad = [];
  for (const p of probes) {
    try {
      // ход пережил подмену: сессия всё ещё занята своей командой
      const mid = await row(call, p.callsign);
      if (mid?.state !== "busy") bad.push(`${p.callsign}: после подмены ход не идёт — сессия ${mid?.state ?? "пропала"}`);
      await onMachine(call, p.machine, `fs.writeFileSync(path.join(${dirOf(p.name)},"go.txt"),"go")`);
      const first = await ended(call, p.callsign, "fg-done");
      if (first.stop !== "done") bad.push(`${p.callsign}: ход кончился не своим итогом — ${first.stop}: ${String(first.text ?? "").slice(0, 120)}`);
      const files = await onMachine(call, p.machine, `const d=${dirOf(p.name)};process.stdout.write(["bg","fg"].map((k)=>fs.existsSync(path.join(d,k+".txt"))?fs.readFileSync(path.join(d,k+".txt"),"utf8"):"нет").join(" "))`);
      if (files !== "bg-done fg-done") bad.push(`${p.callsign}: работы не дописали — фоновая и команда хода: ${files}`);
      // второй ход и команда на том же процессе: новый Host говорит с процессом прежней сборки
      const sent = await ask("message", { to: p.callsign, text: SECOND });
      if (!sent.ok) bad.push(`${p.callsign}: второй ход не принят — ${sent.error} ${sent.why ?? ""}`);
      else {
        const second = await ended(call, p.callsign, "two-done");
        if (second.stop !== "done") bad.push(`${p.callsign}: второй ход кончился не ответом — ${second.stop}`);
      }
      const own = (await launches(call, p.machine, from, p.callsign)).map((l) => l.start);
      if (own.filter((s) => s !== "attach").length !== 1) bad.push(`${p.callsign}: процесс не тот же — запуски ${own.join(", ") || "нет"}`);
    } catch (e) {
      bad.push(e.message);
    }
    await ask("session.remove", { to: p.callsign });
    await onMachine(call, p.machine, `fs.rmSync(${dirOf(p.name)},{recursive:true,force:true,maxRetries:5,retryDelay:200})`).catch(() => {});
  }
  // снятые процессы живых сессий флота за окно выкладки: запуск с причиной не из списка «просьба или смерть»
  const dropped = [];
  for (const machine of new Set(probes.map((p) => p.machine)))
    dropped.push(...droppedOf(await launches(call, machine, from)));
  if (dropped.length) bad.push(`снято процессов сессий: ${dropped.length} — ${dropped.slice(0, 10).join(", ")}`);
  return { line: `проба выкладки — ${probes.map((p) => p.callsign).join(", ") || "машин нет"}: снято процессов ${dropped.length}`, bad: bad.join("; ") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [fleet, device = "cli"] = process.argv.slice(2);
  if (!fleet) throw new Error("нужно: <флот> [устройство]");
  const r = await probeCheck(await probeStart(fleet, device));
  console.log((r.bad ? "✗ " : "✓ ") + r.line + (r.bad ? ` — ${r.bad}` : ""));
  process.exit(r.bad ? 1 : 0);
}
