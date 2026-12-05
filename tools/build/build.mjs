// Сборка v2: части машины — архивы Host и посредника и файлы Keeper — и программы поставки. node tools/build/build.mjs <номер> [--upload <флот> [устройство]] [--own]
// Архив Host готовый: src/main.ts — весь код Host одним файлом вместе с JS-частью SDK; на машине он только распаковывается.
// Часть, чей отпечаток кода уже есть в каталоге флота, не собирается и не грузится: сборка называет прежний файл и номер сборки, где он
// собран, — этот номер вшит в файл Keeper. Программы (tools/build/programs.mjs) берутся из кэша сборщика; каталогу уходят только те версии,
// которых он ещё не знает. --own — Keeper и программы только под систему этого компьютера: так собирает флот в коробке.
// --remake <часть> — собрать часть (host, proxy или keeper) заново и под новым отпечатком, хотя её код не менялся: так живая проверка выкладки
// меняет одну часть машины.
// --upload: загрузить в каталог флота запросом builds.upload пропуском ~/.switchboard-dev/v2-<флот>-<устройство>.pass; файлы идут потоком.
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { digest, hostBundle, prints, proxyBundle } from "./digest.mjs";
import { KEEPER_ONLY, OWN, packed, pins, PLATFORMS } from "./programs.mjs";
import { fleetEnv, pass } from "../dev.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const require = createRequire(path.join(root, "package.json"));
const build = Number(process.argv[2]);
if (!Number.isInteger(build) || build < 1) throw new Error("нужен номер сборки: целое от 1");
const up = process.argv.indexOf("--upload");
const fleet = up > 0 ? process.argv[up + 1] : null, device = (up > 0 && process.argv[up + 2]?.startsWith("--") === false && process.argv[up + 2]) || "cli";
const remake = process.argv.flatMap((a, n) => (a === "--remake" ? [process.argv[n + 1]] : []));
const own = (p) => !process.argv.includes("--own") || p === OWN;
const platforms = Object.keys(PLATFORMS).filter(own);
// файл Keeper собирается и под системы без Host
const KEEPERS = { ...PLATFORMS, ...KEEPER_ONLY };
const out = path.join(root, "dist", "builds", String(build));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const CALL_MS = 60_000; // предел запроса флоту
const PUT_MS = 10 * 60_000; // предел загрузки одного файла: программа — сотни мегабайт
const call = async (type, fields = {}) => {
  const res = await fetch(fleetEnv.SB2_BASE + "/call", { method: "POST", headers: { authorization: "Bearer " + pass(fleet, device), "content-type": "application/json" }, body: JSON.stringify({ type, id: "b" + build, ...fields }), signal: AbortSignal.timeout(CALL_MS) });
  const reply = await res.json();
  if (!reply.ok) throw new Error(`${type}: ${reply.error} ${reply.why ?? ""}`);
  return reply.result;
};
// отметка времени шага в журнал: сколько занял шаг и сколько прошло от старта процесса — по ним видно, какая часть сборки гуляет
let lapAt = 0;
const lap = (what) => {
  const now = performance.now();
  console.log(`· ${what} — ${((now - lapAt) / 1000).toFixed(1)} с (от старта ${(now / 1000).toFixed(1)} с)`);
  lapAt = now;
};
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const keeperName = (platform) => `keeper-${KEEPERS[platform].os}-${KEEPERS[platform].arch}${platform.startsWith("win32") ? ".exe" : ""}`;

// что каталог уже знает: части по отпечатку кода и программы по версии
const catalog = fleet ? await call("builds.list") : { builds: [], programs: [] };
const known = (name, print) => catalog.builds.flatMap((b) => b.parts ?? []).find((f) => f.name === name && f.print === print);
lap("старт и каталог флота");
const print = await prints(root);
lap("отпечатки частей");
for (const name of remake) print[name] += "-" + build;
const all = pins(root).filter((p) => platforms.includes(p.platform));
const needs = [...new Map(all.map((p) => [p.name, { name: p.name, version: p.version }])).values()];
const made = []; // собранное сейчас: файл на диске
const files = [];
const part = (name, print, extra, make) => {
  const old = known(name, print);
  if (old) return void files.push({ ...extra, name, print, build: old.build, sha256: old.sha256, size: old.size });
  const file = make();
  lap(name);
  const f = { ...extra, name, print, build, sha256: sha256(file), size: fs.statSync(file).size };
  files.push(f);
  made.push({ sha256: f.sha256, file });
};

/** Архив части на Node: весь её код одним файлом src/main.ts и package.json. */
const packedPart = (name, title, bundle) => () => {
  const stage = path.join(out, name);
  fs.mkdirSync(path.join(stage, "src"), { recursive: true });
  require("esbuild").buildSync({ ...bundle, outfile: path.join(stage, "src/main.ts"), banner: { js: `// ${title} Switchboard v2, сборка ${build}. Собранный файл: правки — в исходниках ${name}.` } });
  fs.writeFileSync(path.join(stage, "package.json"), JSON.stringify({ name: "sb-" + name, version: "0.0." + build, private: true, type: "module" }, null, 2) + "\n");
  execFileSync(process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:/Windows", "System32", "tar.exe") : "tar", ["-czf", path.join(out, name + ".tgz"), "-C", stage, "src", "package.json"]);
  fs.rmSync(stage, { recursive: true, force: true });
  return path.join(out, name + ".tgz");
};
// порядок файлов — порядок частей плана: служба машины меняет части по одной в этом порядке и ждёт «готов» каждой. Посредник — раньше
// Host: новый Host поднимает сессии и берёт их секреты у посредника — к его запуску посредник уже подменён и готов
// посредник работает на том же Node, что Host, под тем же держателем: других программ ему не нужно
part("proxy.tgz", print.proxy, { needs: needs.filter((n) => ["node", "holder"].includes(n.name)) }, packedPart("proxy", "Посредник", proxyBundle(root)));
part("host.tgz", print.host, { needs }, packedPart("host", "Host", hostBundle(root)));
for (const platform of Object.keys(KEEPERS).filter(own)) {
  part(keeperName(platform), print.keeper, {}, () => {
    const file = path.join(out, keeperName(platform));
    const r = spawnSync("go", ["build", "-trimpath", "-ldflags", `-s -w -X main.build=${build}`, "-o", file, "."], { cwd: path.join(root, "keeper"), env: { ...process.env, GOOS: KEEPERS[platform].os, GOARCH: KEEPERS[platform].arch, CGO_ENABLED: "0" }, stdio: "pipe" });
    if (r.status !== 0) throw new Error(`keeper ${platform} не собран: ${r.stderr}`);
    return file;
  });
}
for (const f of files) console.log(`${f.name} · сборка ${f.build} · ${(f.size / 1024).toFixed(0)} КБ · ${f.sha256.slice(0, 12)}${f.build === build ? "" : " · прежний файл"}`);

// программы: каталог знает версию — её не трогают; нет — архив из кэша сборщика (нет и там — у издателя)
const programs = [];
for (const p of all) {
  const { os, arch } = PLATFORMS[p.platform];
  if (catalog.programs?.some((x) => x.name === p.name && x.version === p.version && x.os === os && x.arch === arch)) continue;
  const a = fleet ? await packed(p) : null;
  lap(`программа ${p.name} ${p.platform}`);
  if (!a) continue;
  programs.push({ name: p.name, version: p.version, os, arch, sha256: a.sha256, size: a.size });
  made.push({ sha256: a.sha256, file: a.file });
  console.log(`${p.name} ${p.version} ${p.platform} · ${(a.size / 1024 / 1024).toFixed(0)} МБ · ${a.sha256.slice(0, 12)}`);
}

if (fleet) {
  let commit;
  try {
    commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: root }).toString().trim();
  } catch {}
  // каталог записывает сборку, когда её файлы лежат в хранилище флота: первый ответ — ссылки на то, чего там нет; после загрузки запрос
  // повторяется, и ссылок в ответе быть не должно
  const input = { build, commit, digest: await digest(root), files, programs };
  lap("отпечаток сборки");
  const { links } = await call("builds.upload", input);
  lap("каталог назвал, чего нет в хранилище");
  for (const [sha, url] of Object.entries(links)) {
    const m = made.find((x) => x.sha256 === sha);
    // файла, который каталог знает, в хранилище нет, а у сборщика его нет тоже: прежняя часть или программа прежней версии
    if (!m) throw new Error(`сборка ${build} не записана: в хранилище флота нет файла ${sha.slice(0, 12)}, который называет каталог (${[...files, ...catalog.programs].find((f) => f.sha256 === sha)?.name ?? "?"}) — часть собрать заново: --remake`);
    const put = await fetch(url, { method: "PUT", body: await fs.openAsBlob(m.file), signal: AbortSignal.timeout(PUT_MS) });
    if (!put.ok) throw new Error(`загрузка ${path.basename(m.file)}: HTTP ${put.status}`);
    lap(`загрузка ${path.basename(m.file)}`);
  }
  const left = Object.keys((await call("builds.upload", input)).links);
  lap("запись сборки в каталог");
  if (left.length) throw new Error(`сборка ${build} не записана: после загрузки в хранилище флота нет ${left.map((sha) => sha.slice(0, 12)).join(", ")}`);
  console.log(`сборка ${build} загружена во флот ${fleet}`);
}
