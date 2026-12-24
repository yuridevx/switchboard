// Эталоны закрепления программ и вида поставки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { cacheKey, holderSources, packed, pins, PLATFORMS, sdkVersion, sourcePrint } from "./programs.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

test("закрепление: пять программ под каждую систему; claude — версии SDK, с отпечатком пакета из package-lock.json", () => {
  const all = pins(root);
  assert.deepEqual(all.map((p) => `${p.name} ${p.platform}`).sort(), Object.keys(PLATFORMS).flatMap((p) => ["agy", "claude", "codex", "holder", "node"].map((n) => `${n} ${p}`)).sort());
  for (const p of all.filter((x) => x.name === "claude")) {
    assert.equal(p.version, sdkVersion(root));
    assert.match(p.url, new RegExp(`claude-agent-sdk-${p.platform}-${p.version.replaceAll(".", "\\.")}\\.tgz$`));
    assert.match(p.hash.hex, /^[0-9a-f]{128}$/);
  }
  // codex — пакет своей системы в реестре npm
  for (const p of all.filter((x) => x.name === "codex")) {
    // версия программы — выпуск и номер поставки; адрес — выпуска
    assert.match(p.version, /^\d+\.\d+\.\d+-\d+$/);
    assert.ok(p.url.endsWith(`codex-${p.version.split("-")[0]}-${p.platform}.tgz`));
    // рядом с программой идёт исполнитель режима кода: без него у настоящих моделей не исполняется ни одна команда
    assert.deepEqual(p.beside.map((m) => m.split("/").at(-1).replace(/\.exe$/, "")), ["codex-code-mode-host"]);
    assert.match(p.member, /^package\/vendor\/[^/]+\/bin\/codex(\.exe)?$/);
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

// чьё: тикет pmx6r0757-w1277 — кэш проверки переполнился копиями одних и тех же архивов
test("ключ кэша CI: версии программ издателей этой системы, держателя в нём нет", () => {
  const of = (name) => pins(root).find((p) => p.name === name).version;
  for (const platform of Object.keys(PLATFORMS)) {
    assert.equal(cacheKey(root, platform), `programs-${platform}-node-${of("node")}-claude-${of("claude")}-agy-${of("agy")}-codex-${of("codex")}`);
  }
});

// чьё: тикет «переход Keeper на держатель-программу» — версия holder — отпечаток кода держателя: правка Keeper её не меняет
test("holder: версия — отпечаток кода держателя, одна на обе системы; в код входят его пакеты, а пакет Keeper — нет", () => {
  const versions = pins(root).filter((p) => p.name === "holder").map((p) => p.version);
  assert.equal(versions.length, 2);
  assert.equal(versions[0], versions[1]);
  assert.match(versions[0], /^[0-9a-f]{16}$/);
  const names = holderSources(root);
  for (const n of ["go.mod", "go.sum", "holder/main.go", "hold/hold.go", "hold/tree_linux.go", "hold/tree_windows.go", "hold/proc_linux.go", "hold/proc_windows.go", "wire/wire_gen.go"]) assert.ok(names.includes(n), n);
  assert.deepEqual(names.filter((n) => !n.includes("/") && n.endsWith(".go")), []);
  assert.deepEqual(names.filter((n) => n.endsWith("_test.go")), []);
  // отпечаток — от строк: перевод строк Windows его не меняет, правка строки — меняет
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-print-"));
  try {
    fs.writeFileSync(path.join(dir, "a.go"), "package a\nvar x = 1\n");
    const one = sourcePrint(dir, ["a.go"]);
    fs.writeFileSync(path.join(dir, "a.go"), "package a\r\nvar x = 1\r\n");
    assert.equal(sourcePrint(dir, ["a.go"]), one);
    fs.writeFileSync(path.join(dir, "a.go"), "package a\nvar x = 2\n");
    assert.notEqual(sourcePrint(dir, ["a.go"]), one);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// чьё: факт пробы на дев-флоте 16 дек. 2026 — Codex ищет исполнитель режима кода рядом со своим файлом
test("поставка: файлы, которые программа ищет рядом с собой, идут в тот же архив под своими именами, с правом запуска", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb-programs-"));
  try {
    const src = path.join(dir, "src");
    fs.mkdirSync(path.join(src, "package", "bin"), { recursive: true });
    fs.writeFileSync(path.join(src, "package", "bin", "tool"), "программа");
    fs.writeFileSync(path.join(src, "package", "bin", "tool-host"), "спутник");
    fs.writeFileSync(path.join(src, "package", "README.md"), "лишнее");
    execFileSync("tar", ["-czf", path.join(dir, "release.tgz"), "-C", src, "package"]);
    const body = fs.readFileSync(path.join(dir, "release.tgz"));
    const pin = { name: "tool", version: "1.0.0-2", platform: "linux-x64", url: "data:application/gzip;base64," + body.toString("base64"), hash: { alg: "sha256", hex: (await import("node:crypto")).createHash("sha256").update(body).digest("hex") }, member: "package/bin/tool", beside: ["package/bin/tool-host"] };
    const a = await packed(pin, path.join(dir, "cache"));
    const out = path.join(dir, "out");
    fs.mkdirSync(out);
    execFileSync("tar", ["-xzf", a.file, "-C", out]);
    assert.deepEqual(fs.readdirSync(out).sort(), ["tool", "tool-host"]);
    assert.deepEqual([fs.readFileSync(path.join(out, "tool"), "utf8"), fs.readFileSync(path.join(out, "tool-host"), "utf8")], ["программа", "спутник"]);
    if (process.platform !== "win32") assert.equal(fs.statSync(path.join(out, "tool-host")).mode & 0o111, 0o111);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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
