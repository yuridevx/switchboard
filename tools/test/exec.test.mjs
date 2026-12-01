// Эталон команды с пределом: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { run } from "./exec.mjs";

// чьё: факт — пять зависаний тестов службы машины на Linux (20–30 нояб.): предел команды снимал только оболочку, внук держал вывод,
// команда молчала до таймаута работы CI
test("команда за предел снята со всем деревом: внук вывод не держит, в выводе «предел вышел»", async () => {
  const idle = "setTimeout(()=>{},60000)";
  // процесс печатает слово, запускает внука с тем же выводом, и оба живут минуту
  const code = `console.log('started');require('child_process').spawn(process.execPath,['-e','${idle}'],{stdio:'inherit'});${idle}`;
  const r = await run(`"${process.execPath}"`, ["-e", `"${code}"`], process.cwd(), { limitMs: 2000 });
  assert.match(r.out, /started/);
  assert.match(r.out, /предел вышел$/);
  assert.notEqual(r.code, 0);
  // команда кончилась по пределу, а не по концу внука
  assert.ok(r.ms < 30_000, `команда шла ${r.ms} мс`);
});
