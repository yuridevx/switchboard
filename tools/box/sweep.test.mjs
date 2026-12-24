// Эталоны уборки папок прежних прогонов коробки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { test } from "node:test";
import { alive, killHolders, killTree } from "./holders.mjs";
import { sweep } from "./sweep.mjs";

// чьё: факт 16 дек. 2026 — шесть красных прогонов подряд заняли 16 ГБ на машине прода; просьба: при старте убирать папки прежних
// прогонов своей копии, папку живого процесса не трогать
test("уборка: папки прогонов вышедших процессов убраны, идущего прогона и своя — на месте; чужое в папке не тронуто", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-box-sweep-"));
  const live = 4242, dead = [111, 222];
  for (const pid of [live, process.pid, ...dead]) {
    fs.mkdirSync(path.join(dir, String(pid), "m1", "procs"), { recursive: true });
    fs.writeFileSync(path.join(dir, String(pid), "model.log"), "строка\n");
  }
  fs.mkdirSync(path.join(dir, "заметки"));
  const gone = await sweep(dir, (pid) => pid === live);
  assert.deepEqual(gone.sort(), dead);
  assert.deepEqual(fs.readdirSync(dir).sort(), [String(live), String(process.pid), "заметки"].sort());
  // второй проход убирать нечего
  assert.deepEqual(await sweep(dir, (pid) => pid === live), []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("уборка: папки коробки ещё нет — убирать нечего", async () => {
  assert.deepEqual(await sweep(path.join(os.tmpdir(), "sb-box-sweep-нет-" + process.pid)), []);
});

// чьё: факт 24 дек. 2026 — «заказанный компьютер» краснел раз из десятков: снятие убивало программу, её держатель жил и дописывал журнал в папку,
// которую под ним убирали, — и следующий компьютер под тем же именем вставал на чужое
test("снятие машины: держатель уходит вместе с программой, и к ответу оба вышли", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sb-box-holders-"));
  fs.mkdirSync(path.join(home, "procs"));
  const run = () => spawn(process.execPath, ["-e", "process.stdin.resume()"], { detached: true, stdio: ["pipe", "ignore", "ignore"], windowsHide: true }).pid;
  const holder = run(), pid = run();
  fs.writeFileSync(path.join(home, "procs", "host.json"), JSON.stringify({ id: "host", holder, pid }));
  // запись, которую ещё дописывают, и запись без программы уборке не мешают
  fs.writeFileSync(path.join(home, "procs", "half.json"), '{"holder":');
  fs.writeFileSync(path.join(home, "procs", "early.json"), JSON.stringify({ id: "early", pid: 0 }));
  assert.deepEqual([alive(holder), alive(pid)], [true, true]);
  await killHolders(home);
  assert.deepEqual([alive(holder), alive(pid)], [false, false]);
  fs.rmSync(home, { recursive: true, force: true });
});

// чьё: просьба хозяйки проверок 24 дек. 2026 — после перезагрузки номер из старой папки может достаться чужой живой сессии
test("снятие машины: запись старше загрузки компьютера не трогает того, кому достался её номер", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sb-box-holders-")), file = path.join(home, "procs", "host.json");
  fs.mkdirSync(path.dirname(file));
  const stranger = spawn(process.execPath, ["-e", "process.stdin.resume()"], { detached: true, stdio: ["pipe", "ignore", "ignore"], windowsHide: true }).pid;
  fs.writeFileSync(file, JSON.stringify({ id: "host", holder: stranger, pid: stranger }));
  const before = Date.now() / 1000 - os.uptime() - 60;
  fs.utimesSync(file, before, before);
  await killHolders(home);
  assert.equal(alive(stranger), true);
  await killTree(stranger);
  fs.rmSync(home, { recursive: true, force: true });
});
