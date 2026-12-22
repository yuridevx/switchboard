// Чьё: тикет «Тесты Host на Windows упираются в предел и не говорят, что не кончилось» — 21 дек. прогон снят на 240-й секунде, идущие файлы не названы.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { unfinished } from "./unfinished.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

test("настоящий vitest снят посреди файла: назван идущий файл с его тестом; конченый не назван", { timeout: 60_000 }, async (t) => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "sb2-steps-")));
  const steps = path.join(dir, "steps.jsonl");
  fs.writeFileSync(path.join(dir, "quick.test.mjs"), `it("быстрый", () => {});`);
  // события теста vitest 4.1.12 копит на 100 мс, и таймер, сработавший ровно в срок, пачку не отдаёт и заново не ставится: последние события
  // висящего файла не дошли бы никогда. Сосед кончается позже этого срока — его событие отдаёт всю пачку
  fs.writeFileSync(path.join(dir, "stuck.test.mjs"), `it.concurrent("висит", () => new Promise(() => {}), 0);\nit.concurrent("прошёл", () => new Promise((r) => setTimeout(r, 300)));`);
  // рабочих процессов два при любом числе ядер: в одном висящий файл встал бы первым, и быстрый не начался бы никогда
  const child = spawn(process.execPath, [path.join(here, "../../node_modules/vitest/vitest.mjs"), "run", "--globals", "--maxWorkers=2", "--root", dir, `--reporter=${path.join(here, "unfinished.mjs")}`], { cwd: dir, stdio: "ignore", env: { ...process.env, SB2_TESTS_STEPS: steps } });
  const read = () => (fs.existsSync(steps) ? fs.readFileSync(steps, "utf8") : "");
  const gone = new Promise((r) => child.on("exit", r));
  // тест не дождался своего — процесс снят и прогон не держит, а отчёт, как он есть, виден в журнале
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) (child.kill("SIGKILL"), t.diagnostic(`отчёт: ${read() || "пуст"}`));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // сигнал — сам отчёт: висящий тест начат, сосед и быстрый файл кончены
  const ready = new Promise((r) => { const tick = setInterval(() => /"ev":"case".*"висит"/.test(read()) && /"ev":"done".*"прошёл"/.test(read()) && /"ev":"end","file":"quick/.test(read()) && (clearInterval(tick), r()), 20); void gone.then(() => (clearInterval(tick), r())); });
  await ready;
  child.kill("SIGKILL");
  await gone;
  assert.match(unfinished(read(), Date.now()), /^не кончились:\n {2}stuck\.test\.mjs · [\d.]+ с · тест «висит»$/);
});

test("не начатые файлы названы отдельно; кончилось всё — пусто", () => {
  const line = (ev, file, more) => JSON.stringify({ ev, file, at: 1000, ...more });
  assert.equal(unfinished([line("queued", "a"), line("queued", "b"), line("start", "a")].join("\n") + "\n", 3000), "не кончились:\n  a · 2.0 с\nне начаты (1): b");
  assert.equal(unfinished([line("queued", "a"), line("start", "a"), line("end", "a"), ""].join("\n"), 3000), "");
  // прогон снят посреди записи строки: оборванная не читается, остальное названо
  assert.equal(unfinished(line("start", "a") + "\n" + line("end", "a").slice(0, 9), 3000), "не кончились:\n  a · 2.0 с");
});
