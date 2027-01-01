// Проверка частей — один список: node tools/test/run.mjs [части: protocol platform services host proxy web web2 memory tools keeper]
// Весь список гонит CI на каждый push: каждая часть — своей работой, все разом. Сессия у себя запускает одну свою проверку — файл теста.
// Внутри части — по порядку: типы, тесты, у web и web2 — ещё сборка страницы.
// memory — проект памяти (memory/): типы каждого его пакета своим tsconfig и его тесты; файлов Switchboard он не читает.
// tools — правило импортов, линтер (.oxlintrc.json) и эталоны инструментов выкладки; keeper — go vet и go test.
// Части не названы — идут все, одна за другой: на одной машине чувствительные ко времени тесты страницы под общей нагрузкой падают.
// SB2_SHARD=номер/всего — доля тестов части: работы CI делят долгий набор между собой (SHARDS в changed.mjs); типы проверяет первая.
// Предел команды снимает всё её дерево процессов (tools/test/exec.mjs).
// Перед командой в журнал идёт её имя, тесты Go печатают вывод по ходу: зависшее названо в журнале и тогда, когда работу CI снял её предел.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PARTS } from "../gate/packages.mjs";
import { run } from "./exec.mjs";
import { goTest } from "./gotest.mjs";
import { unfinished } from "./unfinished.mjs";

const root = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const LIMIT_MS = 4 * 60_000; // предел одной команды
// срок тестов Go — на минуту раньше предела команды: зависший тест называет себя сам (имя, стеки, «не дождался: …»), а не молчит до снятия
const GO_LIMIT = `${LIMIT_MS / 1000 - 60}s`;
const shard = process.env.SB2_SHARD || "";
const named = process.argv.slice(2);
const unknown = named.filter((n) => !PARTS.includes(n));
if (unknown.length) throw new Error(`нет такой части: ${unknown.join(", ")}; есть: ${PARTS.join(", ")}`);
const parts = PARTS.filter((p) => !named.length || named.includes(p));

const report = [];
let failed = 0;
/** Одна команда части: имя до запуска, строка итога после; сбой — хвост вывода. true — прошла.
 *  live — разбор вывода по ходу (goTest): строки идут в журнал сразу, сбой — его итог вместо хвоста. */
async function check(part, what, cmd, args, cwd, { env, count, tail = -40, live, slow } = {}) {
  console.log(`… ${part} · ${what}`);
  const r = await run(cmd, [...args, ...(slow ? slow.args : [])], cwd, { env: { ...env, ...slow?.env }, limitMs: LIMIT_MS, live: live && ((l) => process.stdout.write(live.line(l))) });
  const line = `${r.code === 0 ? "✓" : "✗"} ${part} · ${what}${count ? " " + (count.exec(r.out)?.[1] ?? "?") : ""} · ${(r.ms / 1000).toFixed(1)} с${slow ? slow.said() : ""}`;
  const why = live ? live.summary() + (r.out.endsWith("предел вышел") ? "\nпредел вышел" : "") : r.out.split("\n").slice(...(tail < 0 ? [tail] : [0, tail])).join("\n");
  const left = slow?.left();
  console.log(r.code === 0 ? line : line + "\n" + why + (left ? "\n" + left : ""));
  report.push(line);
  if (r.code !== 0) failed++;
  return r.code === 0;
}

/** Отчёты прогона vitest для журнала: незаконченное снятого прогона (left) и самый долгий файл и тест — в строку итога (said): предел теста называют от этого числа, а зелёный прогон вывода не печатает.
 *  Времена пишет сам vitest вторым отчётом (json) в файл; файла нет (прогон не дошёл до тестов) — строка без них. */
function slowest(part) {
  const file = path.join(os.tmpdir(), `sb2-tests-${part}-${process.pid}.json`), steps = file + "l";
  const sec = (ms) => `${(ms / 1000).toFixed(1)} с`;
  const top = (list, ms) => list.map((x) => [ms(x), x]).sort((a, b) => b[0] - a[0]).slice(0, 5);
  return {
    args: ["--reporter=default", "--reporter=json", `--reporter=${path.join(root, "tools/test/unfinished.mjs")}`, `--outputFile=${file}`],
    env: { SB2_TESTS_STEPS: steps },
    /** начатые и не конченные файлы: прогон снят пределом — виден виновник */
    left() {
      if (!fs.existsSync(steps)) return "";
      const text = fs.readFileSync(steps, "utf8");
      fs.rmSync(steps);
      return unfinished(text, Date.now());
    },
    said() {
      if (!fs.existsSync(file)) return "";
      const all = JSON.parse(fs.readFileSync(file, "utf8")).testResults;
      fs.rmSync(file);
      const files = top(all, (f) => f.endTime - f.startTime).map(([ms, f]) => `${path.basename(f.name)} ${sec(ms)}`);
      const tests = top(all.flatMap((f) => f.assertionResults.map((t) => ({ ...t, file: path.basename(f.name) }))), (t) => t.duration ?? 0).map(([ms, t]) => `${t.file} «${t.title.slice(0, 60)}» ${sec(ms)}`);
      if (!tests.length) return "";
      // в журнал — пятёрки, в строку итога — первые
      console.log(`  долгие файлы: ${files.join(" · ")}\n  долгие тесты: ${tests.join(" · ")}`);
      return ` · дольше всех: файл ${files[0]}, тест ${tests[0]}`;
    },
  };
}

/** Команды одной части по порядку. */
async function part(p) {
  const dir = path.join(root, p);
  // эталоны инструментов выкладки — встроенным раннером node
  if (p === "tools") {
    if (!(await check(p, "правило импортов", "node", ["tools/gate/gate.mjs"], root))) return;
    await check(p, "линтер", "npm", ["run", "--silent", "lint"], root); // красный линтер тесты не прячет
    return check(p, "тестов", "node", ["--test", '"tools/**/*.test.mjs"'], root, { count: /pass (\d+)/ });
  }
  // события go test идут по ходу: имя начатого теста и стеки вышедшего срока — в журнале сразу, итог сбоя называет упавшие и не кончившиеся
  if (p === "keeper") return (await check(p, "vet", "go", ["vet", "./..."], dir)) && check(p, "тесты", "go", ["test", "-json", "-timeout", GO_LIMIT, "./..."], dir, { live: goTest() });
  // проект памяти: ядро без среды проверяется без типов Node, его тесты и пакет git — с ними
  if (p === "memory") {
    for (const [what, config] of [["типы ядра", "core"], ["типы тестов ядра", "core/tsconfig.test.json"], ["типы git", "git"]]) if (!(await check(p, what, "npx", ["tsc", "--noEmit", "-p", config], dir, { tail: 30 }))) return;
    return check(p, "тестов", "npx", ["vitest", "run"], dir, { count: /Tests\s+(\d+) passed/, slow: slowest(p) });
  }
  // типы пакета — раньше тестов: с ошибкой типов тесты не идут
  if ((!shard || shard.startsWith("1/")) && !(await check(p, "типы", "npx", ["tsc", "--noEmit"], dir, { tail: 30 }))) return;
  await check(p, "тестов", "npm", ["test", "--silent", "--", ...(shard ? [`--shard=${shard}`] : [])], dir, { count: /Tests\s+(\d+) passed/, slow: slowest(p) });
  // страница собирается так же, как для выкладки
  if (p === "web" || p === "web2") await check(p, "сборка страницы", "npx", ["vite", "build"], dir, { env: { VITE_FLEET: "origin" } });
}

const t0 = Date.now();
for (const p of parts) await part(p);
const total = `частей ${parts.length} · ${((Date.now() - t0) / 1000).toFixed(0)} с${failed ? ` · сбоев ${failed}` : ""}`;
console.log(total);
// итог прогона CI: числа «до» следующей работы берутся отсюда
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Проверка · ${process.platform} · ${total}\n\n${report.sort().map((l) => "- " + l).join("\n")}\n`);
process.exit(failed ? 1 : 0);
