// Эталоны закрепления программ и вида поставки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { packed, pins, PLATFORMS, sdkVersion } from "./programs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("закрепление: три программы под каждую систему; claude — версии SDK, с отпечатком пакета из package-lock.json", () => {
  const all = pins(root);
  assert.deepEqual(all.map((p) => `${p.name} ${p.platform}`).sort(), Object.keys(PLATFORMS).flatMap((p) => ["agy", "claude", "node"].map((n) => `${n} ${p}`)).sort());
  for (const p of all.filter((x) => x.name === "claude")) {
    assert.equal(p.version, sdkVersion(root));
    assert.match(p.url, new RegExp(`claude-agent-sdk-${p.platform}-${p.version.replaceAll(".", "\\.")}\\.tgz$`));
    assert.match(p.hash.hex, /^[0-9a-f]{128}$/);
  }
  // Node — 24.x: встроенная база Host
  for (const p of all.filter((x) => x.name === "node")) assert.match(p.version, /^24\.\d+\.\d+$/);
});

// чьё: задача качества hostcore-agy-1 — версия и выпуск agy заданы одной записью, литералов версии в адресах нет
test("agy: версия и выпуск — одна запись, адреса обеих систем строятся из неё", () => {
  const urls = pins(root, { version: "9.8.7", release: "123", sha512: { "linux-x64": "a", "win32-x64": "b" } }).filter((p) => p.name === "agy").map((p) => [p.version, p.url]);
  assert.deepEqual(urls, [
    ["9.8.7", "https://storage.googleapis.com/antigravity-public/antigravity-cli/9.8.7-123/linux-x64/cli_linux_x64.tar.gz"],
    ["9.8.7", "https://storage.googleapis.com/antigravity-public/antigravity-cli/9.8.7-123/windows-x64/cli_windows_x64.exe"],
  ]);
});

test("поставка: готовый архив в кэше издателя не спрашивает; в архиве один файл программы с правом запуска", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-programs-"));
  try {
    // выпуск «у издателя» — адрес data: сети тест не трогает
    const body = Buffer.from("#!/bin/sh\necho программа\n");
    const pin = { name: "node", version: "0.0.1", platform: "linux-x64", url: "data:application/octet-stream;base64," + body.toString("base64"), hash: { alg: "sha256", hex: (await import("node:crypto")).createHash("sha256").update(body).digest("hex") } };
    const a = await packed(pin, dir);
    assert.equal(path.basename(a.file), "node-0.0.1-linux-x64.tgz");
    assert.equal(a.size, fs.statSync(a.file).size);
    const out = path.join(dir, "out");
    fs.mkdirSync(out);
    execFileSync("tar", ["-xzf", a.file, "-C", out]);
    assert.deepEqual(fs.readdirSync(out), ["node"]);
    assert.deepEqual(fs.readFileSync(path.join(out, "node")), body);
    if (process.platform !== "win32") assert.equal(fs.statSync(path.join(out, "node")).mode & 0o111, 0o111);
    // второй раз — из кэша: издателя с негодным адресом никто не спросил, отпечаток тот же
    assert.deepEqual(await packed({ ...pin, url: "http://127.0.0.1:9/нет" }, dir), a);
    // отпечаток издателя не сошёлся — ошибка, в кэше ничего
    await assert.rejects(packed({ ...pin, version: "0.0.2", hash: { alg: "sha256", hex: "00" } }, dir), /отпечаток скачанного не совпал/);
    assert.equal(fs.existsSync(path.join(dir, "node-0.0.2-linux-x64.tgz")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
