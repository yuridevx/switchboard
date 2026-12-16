// Эталоны уборки папок прежних прогонов коробки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { sweep } from "./sweep.mjs";

// чьё: факт 16 дек. 2026 — шесть красных прогонов подряд заняли 16 ГБ на машине прода; просьба: при старте убирать папки прежних
// прогонов своей копии, папку живого процесса не трогать
test("уборка: папки прогонов вышедших процессов убраны, идущего прогона и своя — на месте; чужое в папке не тронуто", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-box-sweep-"));
  const live = 4242, dead = [111, 222];
  for (const pid of [live, process.pid, ...dead]) {
    fs.mkdirSync(path.join(dir, String(pid), "m1", "procs"), { recursive: true });
    fs.writeFileSync(path.join(dir, String(pid), "model.log"), "строка\n");
  }
  fs.mkdirSync(path.join(dir, "заметки"));
  const gone = sweep(dir, (pid) => pid === live);
  assert.deepEqual(gone.sort(), dead);
  assert.deepEqual(fs.readdirSync(dir).sort(), [String(live), String(process.pid), "заметки"].sort());
  // второй проход убирать нечего
  assert.deepEqual(sweep(dir, (pid) => pid === live), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("уборка: папки коробки ещё нет — убирать нечего", () => {
  assert.deepEqual(sweep(path.join(os.tmpdir(), "sb-box-sweep-нет-" + process.pid)), []);
});
