// Программы машины — Node, claude, agy, codex и держатель (holder): одно место закрепления версий и источников и один вид поставки.
// Программа приходит на машину планом, отдельно от сборки: архив tar.gz с файлом <имя>[.exe] и, у Codex, файлом, который программа ищет
// рядом с собой; отпечаток — sha256 архива; Keeper
// кладёт её в <папка флота>/programs/<имя>/<версия>/. Сборщик качает выпуск у издателя потоком, сверяет отпечатком издателя и
// перекладывает в этот вид; готовые архивы лежат в кэше сборщика (SB2_PROGRAMS или ~/.cache/switchboard/programs) — второй раз издателя
// не спрашивают. Версия claude — версия SDK из host/package.json, источник — пакет платформы по записи package-lock.json; версия agy — из
// договора (ANTIGRAVITY.version); Node — 24.x не ниже 24.0: встроенная база Host. Держатель — наша программа: издателя нет, сборщик
// собирает её из keeper/holder; версия — отпечаток её кода, одна на обе системы: код не менялся — файл на машинах прежний.
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import zlib from "node:zlib";
import { ANTIGRAVITY, CODEX_PROGRAM, CODEX_VERSION } from "@sb/protocol";

/** Системы, под которые собирается поставка: платформа Node → ОС и процессор в словах каталога. */
export const PLATFORMS = { "linux-x64": { os: "linux", arch: "amd64" }, "win32-x64": { os: "windows", arch: "amd64" } };
/** Системы, под которые собирается один файл Keeper: Host и его программ там нет — машина для скриптов. */
export const KEEPER_ONLY = { "darwin-arm64": { os: "darwin", arch: "arm64" } };
/** Платформа этого компьютера. */
export const OWN = `${process.platform}-${process.arch}`;

const NODE = {
  version: "24.23.0",
  // https://nodejs.org/dist/v<версия>/SHASUMS256.txt
  sha256: { "linux-x64": "87245483164e626bcc267117435d5642609c53df37a26cc51d9545cc9956b49a", "win32-x64": "1a86b01b32f129527aaf4226c334a8f75a0d318fd021c9f05112f3b8bac08c25" },
};
// выпуск agy: адрес несёт версию и номер выпуска — манифест официального установщика (https://antigravity.google/cli/install.sh) на 20 дек. 2026
const AGY = {
  release: "5833254750781440",
  sha512: {
    "linux-x64": "30b9f46b8d3574f6b264ea4599d98ef026e32b46e0bcb1605221d8e2796968adf7ab5e5fafefde73719bca5fc3cc481fdc2716061d0463c76961533e3ebcf2c0",
    "win32-x64": "1bc7d46da13a31c3520b108b31409274403a8dcb54266cd72e83e7415d5803d2542364e1880f0ddb51aa8de537a6e989bc4f0265a854c127e3ef2d5cfa31c410",
  },
};
// выпуск Codex: пакет @openai/codex-<система> реестра npm (версия пакета — <версия>-<система>), отпечаток — его integrity на 20 дек. 2026.
// Программа — файл bin/codex и рядом исполнитель режима кода bin/codex-code-mode-host: без него у моделей с этим режимом (gpt-6.3-astra)
// не исполняется ни одна команда — «host executable was not found» (проба на дев-флоте 16 дек.); Codex ищет его рядом со своим файлом
const CODEX = {
  sha512: {
    "linux-x64": "e3edec707b872f22e4c2f7ae20489f4ef05e349abe3fae98d52fdefdbe83849d3b7a0a1bb34ca37cba83b7878b82b287a868e364e6463c2ec3e84c6519604ca8",
    "win32-x64": "fb93d6a12cdcccfe29ab9222053492c9099ed246e9601458a8a6e967c971907dc89c46bddd694785810027fc967a6d73136fd86e81de178860a120bc023fa676",
  },
  triple: { "linux-x64": "x86_64-unknown-linux-musl", "win32-x64": "x86_64-pc-windows-msvc" },
};
const FETCH_MS = 30 * 60_000; // предел скачивания выпуска: сотни мегабайт
const GO_MS = 10 * 60_000; // предел сборки программы держателя
const UNPACK_MS = 5 * 60_000; // предел распаковки

const exe = (name, platform) => name + (platform.startsWith("win32") ? ".exe" : "");

/** Версия SDK Host: она же версия программы claude. */
export const sdkVersion = (root) => JSON.parse(fs.readFileSync(path.join(root, "host/package.json"), "utf8")).dependencies["@anthropic-ai/claude-agent-sdk"];

// переводы строк исходников на Windows и Linux разные: в отпечаток идут строки, а не байты файла
export const lines = (s) => s.replace(/\r\n/g, "\n");

/** Отпечаток исходников Go: файлы names от папки dir — имя с прямой чертой и строки файла, по порядку имён. */
export function sourcePrint(dir, names) {
  const h = crypto.createHash("sha256");
  for (const name of [...names].sort()) {
    h.update(name);
    h.update(lines(fs.readFileSync(path.join(dir, name), "utf8")));
  }
  return h.digest("hex");
}

/** Исходники программы держателя: пакет keeper/holder и пакеты модуля keeper, которые он ввозит, — по строкам import, вглубь; go.mod и go.sum. */
export function holderSources(root) {
  const keeper = path.join(root, "keeper");
  const names = ["go.mod", "go.sum"], seen = new Set(), queue = ["holder"];
  while (queue.length) {
    const pkg = queue.pop();
    if (seen.has(pkg)) continue;
    seen.add(pkg);
    for (const f of fs.readdirSync(path.join(keeper, pkg)).filter((n) => n.endsWith(".go") && !n.endsWith("_test.go"))) {
      names.push(`${pkg}/${f}`);
      for (const m of fs.readFileSync(path.join(keeper, pkg, f), "utf8").matchAll(/"switchboard\/keeper\/([\w/]+)"/g)) queue.push(m[1]);
    }
  }
  return names;
}

/** Версия программы держателя: отпечаток её кода. Годится в имя папки. */
export const holderVersion = (root) => sourcePrint(path.join(root, "keeper"), holderSources(root)).slice(0, 16);

/** Закрепление: программа под каждую систему — откуда взять, чем сверить (отпечаток издателя) и какой файл архива издателя нужен
 *  (member; нет — выпуск и есть файл программы); beside — файлы того же архива, которые программа ищет рядом с собой: идут в поставку под своими именами. agy — версия и выпуск одной записью, адреса обеих систем строятся из неё.
 *  holder — без издателя: go — папка модуля и пакет, из которых сборщик собирает файл под систему. */
export function pins(root, agy = { version: ANTIGRAVITY.version, ...AGY }) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, "package-lock.json"), "utf8")).packages;
  const sdk = sdkVersion(root);
  const holder = holderVersion(root);
  const agyBase = `https://storage.googleapis.com/antigravity-public/antigravity-cli/${agy.version}-${agy.release}`;
  return Object.keys(PLATFORMS).flatMap((platform) => {
    const win = platform.startsWith("win32");
    const pkg = lock[`node_modules/@anthropic-ai/claude-agent-sdk-${platform}`];
    if (!pkg || pkg.version !== sdk || !pkg.integrity?.startsWith("sha512-")) throw new Error(`package-lock.json: пакета claude ${sdk} под ${platform} с отпечатком sha512 нет`);
    return [
      { name: "node", version: NODE.version, platform, hash: { alg: "sha256", hex: NODE.sha256[platform] },
        ...(win ? { url: `https://nodejs.org/dist/v${NODE.version}/win-x64/node.exe` } : { url: `https://nodejs.org/dist/v${NODE.version}/node-v${NODE.version}-${platform}.tar.gz`, member: `node-v${NODE.version}-${platform}/bin/node` }) },
      { name: "claude", version: sdk, platform, url: pkg.resolved, hash: { alg: "sha512", hex: Buffer.from(pkg.integrity.slice(7), "base64").toString("hex") }, member: `package/${exe("claude", platform)}` },
      { name: "agy", version: agy.version, platform, hash: { alg: "sha512", hex: agy.sha512[platform] },
        ...(win ? { url: `${agyBase}/windows-x64/cli_windows_x64.exe` } : { url: `${agyBase}/linux-x64/cli_linux_x64.tar.gz`, member: "antigravity" }) },
      { name: "codex", version: CODEX_PROGRAM, platform, hash: { alg: "sha512", hex: CODEX.sha512[platform] },
        url: `https://registry.npmjs.org/@openai/codex/-/codex-${CODEX_VERSION}-${platform}.tgz`, member: `package/vendor/${CODEX.triple[platform]}/bin/${exe("codex", platform)}`,
        beside: [`package/vendor/${CODEX.triple[platform]}/bin/${exe("codex-code-mode-host", platform)}`] },
      { name: "holder", version: holder, platform, go: { dir: path.join(root, "keeper"), pkg: "./holder" } },
    ];
  });
}

/** Ключ кэша Actions с архивами программ одной системы: их имена и версии. Ключ по файлам, где версии записаны, за неделю до 24 дек. 2026
 *  сменился 21 раз, а версии — 4, и каждая ветка клала свою копию. Держателя в ключе нет: он наш, и сборщик собирает его за секунды. */
export const cacheKey = (root, platform = OWN) => ["programs", platform, ...pins(root).filter((p) => p.platform === platform && !p.go).map((p) => `${p.name}-${p.version}`)].join("-");
/** Папка кэша сборщика. */
export const cacheDir = () => process.env.SB2_PROGRAMS ?? path.join(os.homedir(), ".cache", "switchboard", "programs");
/** Отпечаток файла — потоком: программа весит сотни мегабайт. */
export const sha256File = async (file) => {
  const h = crypto.createHash("sha256");
  await pipeline(fs.createReadStream(file), h);
  return h.digest("hex");
};
/** tar этой системы: на Windows — её собственный, а не тот, что первым в PATH. */
export const TAR = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:/Windows", "System32", "tar.exe") : "tar";
/** Архив tar.gz — в папку dir: целиком либо названные файлы. */
export const unpack = (file, dir, names = []) => new Promise((done, fail) => execFile(TAR, ["-xzf", file, "-C", dir, ...names], { timeout: UNPACK_MS }, (e) => (e ? fail(new Error(`распаковка: ${e.message}`)) : done())));

/** Архив одного вида: tar.gz с файлами [файл, имя] — программа и то, что она ищет рядом с собой; права 0755, время 0. */
async function pack(entries, out) {
  await pipeline(Readable.from((async function* () {
    for (const [file, name] of entries) yield* entry(file, name);
    yield Buffer.alloc(1024);
  })()), zlib.createGzip(), fs.createWriteStream(out));
}
/** Запись архива: заголовок ustar, файл, добивка до 512. */
async function* entry(file, name) {
  const size = fs.statSync(file).size;
  const head = Buffer.alloc(512);
  const field = (at, len, text) => head.write(text, at, len, "latin1");
  field(0, 100, name);
  field(100, 8, "0000755\0");
  field(108, 8, "0000000\0");
  field(116, 8, "0000000\0");
  field(124, 12, size.toString(8).padStart(11, "0") + "\0");
  field(136, 12, "00000000000\0");
  field(148, 8, "        ");
  field(156, 1, "0");
  field(257, 8, "ustar\x0000");
  field(148, 8, head.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0") + "\0 ");
  yield head;
  yield* fs.createReadStream(file);
  yield Buffer.alloc((512 - (size % 512)) % 512);
}

/** Файл программы без издателя: go build пакета под систему — без путей сборщика и меток репозитория, версия вшита в файл. Ответ — file. */
async function goBuild(pin, file) {
  const { os: GOOS, arch: GOARCH } = PLATFORMS[pin.platform];
  const args = ["build", "-trimpath", "-buildvcs=false", "-ldflags", `-s -w -X switchboard/keeper/hold.Version=${pin.version}`, "-o", file, pin.go.pkg];
  await new Promise((done, fail) => execFile("go", args, { cwd: pin.go.dir, env: { ...process.env, GOOS, GOARCH, CGO_ENABLED: "0" }, timeout: GO_MS }, (e, _out, err) => (e ? fail(new Error(`${pin.name} ${pin.version} ${pin.platform}: сборка: ${err || e.message}`)) : done())));
  return file;
}

/** Выпуск издателя: качается потоком и сверяется отпечатком. Ответ — файл программы: сам выпуск или member из его архива. */
async function release(pin, tmp) {
  const got = path.join(tmp, "release");
  const res = await fetch(pin.url, { signal: AbortSignal.timeout(FETCH_MS) });
  if (!res.ok || !res.body) throw new Error(`${pin.name} ${pin.version} ${pin.platform}: издатель ответил ${res.status}`);
  const hash = crypto.createHash(pin.hash.alg);
  await pipeline(Readable.fromWeb(res.body), async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } }, fs.createWriteStream(got));
  if (hash.digest("hex") !== pin.hash.hex) throw new Error(`${pin.name} ${pin.version} ${pin.platform}: отпечаток скачанного не совпал с закреплённым`);
  if (!pin.member) return got;
  await unpack(got, tmp, [pin.member, ...(pin.beside ?? [])]).catch((e) => { throw new Error(`${pin.name} ${pin.version} ${pin.platform}: ${e.message}`); });
  return path.join(tmp, pin.member);
}

/** Готовый архив программы в кэше сборщика: { file, sha256, size }. Лежит — издателя не спрашивают. Нет — выпуск издателя или своя сборка
 *  перекладывается в один вид. Не скачался, не сошёлся, не распаковался, не собрался — ошибка, в кэше ничего. */
export async function packed(pin, dir = cacheDir()) {
  const out = path.join(dir, `${pin.name}-${pin.version}-${pin.platform}.tgz`);
  if (!fs.existsSync(out)) {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = fs.mkdtempSync(path.join(dir, "get-"));
    try {
      const file = pin.go ? await goBuild(pin, path.join(tmp, "built")) : await release(pin, tmp);
      await pack([[file, exe(pin.name, pin.platform)], ...(pin.beside ?? []).map((m) => [path.join(tmp, m), path.basename(m)])], path.join(tmp, "packed"));
      fs.renameSync(path.join(tmp, "packed"), out);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }
  return { file: out, sha256: await sha256File(out), size: fs.statSync(out).size };
}
