// Что гонять запросу на слияние — по изменённым файлам: части проверки, коробка, Keeper на macOS. Зовёт работа «изменённое» (ci.yml).
//   node tools/test/changed.mjs <основа>  запрос: только тронутое с основы
//   node tools/test/changed.mjs           push в main: все части и коробка — прогон main мог пропустить прежние слияния, и судить по одному
//     последнему нельзя
// Keeper на macOS идёт только у запроса, который тронул его код или эталон кадров: раннера там ждут до 20 минут, а порой не дают вовсе.
// Кто от кого зависит — из package.json пакетов (tools/gate/packages.mjs). Файл, которого правила не знают, — всё целиком: пропустить нужное хуже,
// чем прогнать лишнее. Часть tools идёт всегда: правило импортов читает весь код, эталоны инструментов — договор и Keeper.
// Ставить пакеты до запуска не нужно.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PACKAGES, PARTS, usesOf } from "../gate/packages.mjs";

/** Части, чей код зависит от системы: идут ещё и на Windows. Память — её Host зовёт там с настоящим git. */
const WINDOWS = ["host", "proxy", "keeper", "memory"];
/** Части, чей набор долгий: его доли идут своими работами, разом. */
const SHARDS = { services: ["1/4", "2/4", "3/4", "4/4"] };
/** Что входит в коробку: код этих частей и инструменты, которыми она собирается, ставится и проверяется. */
const BOX = ["protocol", "platform", "services", "host", "proxy", "web", "memory", "keeper"], BOX_TOOLS = /^tools\/(box|fleet|build|deploy|dev\.mjs)(\/|$)/;
/** Ни одна часть этого не читает, кроме tools. */
const QUIET = /^(docs\/|\.claude\/|(STATUS|CLAUDE)\.md$|\.gitignore$|\.oxlintrc\.json$|tools\/(gate|cost|send)\/)/;
/** Тесты и стенд части: в сборку не идут и другим частям не видны. */
const OWN = /^[^/]+\/(test|stand|shots)\/|\.test\.\w+$/;

/** Кого трогает правка кода пакета: сам пакет и все, кто берёт его прямо или через других. */
function users(pkg, seen = new Set()) {
  if (seen.has(pkg)) return seen;
  seen.add(pkg);
  for (const p of PACKAGES) if (usesOf(p).includes(pkg)) users(p, seen);
  return seen;
}
/** Части, которые трогает файл пакета. Файл рядом с пакетами памяти — общий для них. */
const touched = (file, part) => PACKAGES.filter((p) => file.startsWith(p + "/") || (p.startsWith(part + "/") && !PACKAGES.some((x) => file.startsWith(x + "/")))).flatMap((p) => [...users(p)]).map((p) => p.split("/")[0]);

/** Файлы изменения → что гонять: parts — части по порядку, box — коробка, macos — Keeper на macOS. */
export function selected(files) {
  const parts = new Set(["tools"]);
  let box = false, macos = false, all = false;
  for (const f of files) {
    const top = f.split("/")[0];
    if (QUIET.test(f)) continue;
    if (BOX_TOOLS.test(f)) box = true;
    else if (top === "tools" || !PARTS.includes(top)) all = true;
    else if (OWN.test(f)) {
      parts.add(top);
      if (top === "keeper") macos = true;
    } else {
      for (const p of [top, ...touched(f, top)]) parts.add(p);
      if (BOX.includes(top)) box = true;
      // эталон кадров договора читают и тесты Keeper
      if (top === "keeper" || f.startsWith("protocol/golden/")) {
        parts.add("keeper");
        macos = true;
      }
    }
  }
  return { parts: all ? PARTS : PARTS.filter((p) => parts.has(p)), box: all || box, macos };
}

/** Проверка main: все части и коробка. */
export const MAIN = { parts: PARTS, box: true, macos: false };

/** Строки матрицы CI: каждая часть на Linux, долгая — долями (shard), зависящая от системы — ещё и на Windows. */
export const matrix = (parts) => [...parts.flatMap((part) => SHARDS[part]?.map((shard) => ({ part, os: "ubuntu-latest", shard })) ?? [{ part, os: "ubuntu-latest" }]), ...parts.filter((p) => WINDOWS.includes(p)).map((part) => ({ part, os: "windows-latest" }))];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const base = process.argv[2];
  // переименование — два пути: часть, из которой файл ушёл, тронута тоже
  const { parts, box, macos } = base ? selected(execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", base, "HEAD"], { encoding: "utf8" }).split("\0").filter(Boolean)) : MAIN;
  const rows = matrix(parts);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `parts=${JSON.stringify(rows)}\nbox=${box}\nkeeper-macos=${macos}\n`);
  const idle = PARTS.filter((p) => !parts.includes(p));
  const said = `Идут: ${rows.map((r) => r.part + (r.shard ? " " + r.shard : "") + (r.os.startsWith("windows") ? " · windows" : "")).join(", ")}${box ? ", коробка" : ""}${macos ? ", keeper · macos" : ""}.${idle.length || !box ? ` Не тронуто: ${[...idle, ...(box ? [] : ["коробка"])].join(", ")}.` : ""}`;
  console.log(said);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, said + "\n");
}
