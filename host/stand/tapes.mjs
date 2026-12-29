// Сверка двух сборок ядра по лентам стенда (tape.ts):
//   node host/stand/tapes.mjs <копия на прежнем коммите> <копия на новом>
// Копия — рабочая папка репозитория: её набор Host пишет ленты в <копия>/dist/tape, обе копии идут разом. Вместо копии можно назвать папку
// готовых лент. SB2_FRONT — команда перед каждым набором: на машине с живыми сессиями — та, что ведёт его в срез сборки.
// Красный эталон идёт заново, до RED раз: на занятой машине он не успевает. Остался красным — лента сверяется, какой вышла, а эталон назван.
// Разошедшиеся эталоны идут заново в обеих копиях, до ROUNDS раз: порядок двух независимых сокетов бывает разным и у одной сборки. Отличие —
// поток, который у новой сборки ни разу не повторил ни одного из видов прежней. Код 1 — отличия есть, 2 — отличий нет, но красное осталось.
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";

const ROUNDS = 4, RED = 3, WORKERS = Math.max(2, Math.min(5, availableParallelism() >> 1));
const FRONT = (process.env.SB2_FRONT ?? "").split(" ").filter(Boolean);
/** Больше стольких разошедшихся эталонов случаем не бывает: заново они не идут. */
const MANY = 150;

/** Потоки, которые на неизменном коде каждый раз другие: эталон (начало пути ленты) · поток (начало имени) · почему. */
const LOOSE = [
  ["wipe/две убранные с одним именем", "службы points.put", "точки двух убранных тёзок архив берёт в порядке их случайных номеров"],
  ["wipe/две убранные с одним именем", "журнал site@laptop host-points", "то же: строка называет точку, которая легла следующей"],
  ["wipe/история не принимает журнал машины", "службы obs.metrics", "тест крутит часы минутами, пока диск не кончит обход: минутных точек — сколько вышло оборотов"],
  ["wipe/копия поднята из точки её программа", "журнал  ", "обход диска и ответ посредника — два независимых дела машины"],
];

const vitest = (copy, dir, args) => new Promise((done) => {
  const [cmd, ...rest] = [...FRONT, "npx", "vitest", "run", `--maxWorkers=${WORKERS}`, ...args];
  const p = spawn(cmd, rest, { cwd: join(copy, "host"), env: { ...process.env, SB2_TAPE: dir, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  for (const s of [p.stdout, p.stderr]) s.on("data", (b) => (out += b));
  p.on("close", (code) => done({ code, out, red: [...new Set([...out.matchAll(/^ FAIL +(test\/\S+\.test\.ts > .+)$/gm)].map((m) => m[1]))] }));
});

/** Файлы и имена эталонов — словами vitest: имя он сверяет с путём до него через пробел, а называет — через « > ». */
const pick = (tests) => [...new Set(tests.map((t) => t.slice(0, t.indexOf(" > ")))), "-t", `^(${tests.map((t) => t.slice(t.indexOf(" > ") + 3).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll(" > ", "(?: > | )")).join("|")})$`];

/** Эталоны, которые у одной из копий так и остались красными: ещё раз ради красного они не идут. */
const failed = new Set();
/** Записать ленты копии: весь набор или эталоны tests — «файл > имя». */
async function record(copy, dir, tests) {
  rmSync(dir, { recursive: true, force: true });
  let r = await vitest(copy, dir, tests ? pick(tests) : []);
  console.log(`${copy}: ${/^ +Tests .*$/m.exec(r.out)?.[0].trim() ?? "итога нет"}`);
  if (r.code !== 0 && !r.red.length) console.log(r.out.slice(-3000)), process.exit(2);
  for (let n = 1; ; n++) {
    const red = r.red.filter((t) => !failed.has(t));
    if (!red.length) break;
    if (n > RED) { red.forEach((t) => failed.add(t)); break; }
    for (const [tape, { test }] of read(dir)) if (red.includes(test)) rmSync(join(dir, tape));
    console.log(`${copy}: красное, ещё раз — ${red.join(" · ")}`);
    r = await vitest(copy, dir, pick(red));
  }
  return dir;
}

/** Ленты папки: путь → имя эталона и потоки; одноимённые потоки — подряд. */
function read(dir) {
  const tapes = new Map();
  for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const at = join(f.parentPath, f.name), streams = new Map();
    let test = "", stream;
    for (const l of readFileSync(at, "utf8").split("\n")) {
      if (l.startsWith("# ")) test = l.slice(2);
      else if (l.startsWith("## ")) streams.set(l.slice(3), (stream = streams.get(l.slice(3)) ?? []));
      else if (l) stream.push(l);
    }
    tapes.set(at.slice(dir.length + 1), { test, streams });
  }
  return tapes;
}

const text = (tape, s) => (tape?.streams.get(s) ?? []).join("\n");
/** Место отличия: полсотни знаков до него и полторы сотни после. */
const near = (l, i) => (l === undefined ? "строки нет" : `${i > 50 ? "…" : ""}${l.slice(Math.max(0, i - 50), i + 150)}`);
function first(was, now) {
  const p = was ? was.split("\n") : [], q = now ? now.split("\n") : [], n = Array.from({ length: Math.max(p.length, q.length) }).findIndex((_, i) => p[i] !== q[i]);
  let i = 0;
  while (p[n]?.[i] !== undefined && p[n][i] === q[n]?.[i]) i++;
  return `строка ${n + 1} из ${p.length}/${q.length}\n    было:  ${near(p[n], i)}\n    стало: ${near(q[n], i)}`;
}

const [a, b] = process.argv.slice(2).map((x) => resolve(x));
if (!a || !b) console.error("node host/stand/tapes.mjs <копия на прежнем коммите> <копия на новом>"), process.exit(2);
const isCopy = (x) => existsSync(join(x, "host", "stand", "tape.ts"));
const tapesOf = async (x) => read(isCopy(x) ? await record(x, join(x, "dist", "tape")) : x);
const [old, fresh] = await Promise.all([a, b].map(tapesOf));

/** Расхождения: лента и поток → виды потока у прежней и у новой сборки. Ленты у одной из них нет — разошлась вся лента. */
const off = new Map(), ALL = "вся лента";
const look = (tapes, tape, s) => (!tapes.has(tape) ? "ленты нет" : s === ALL ? "лента есть" : text(tapes.get(tape), s));
let loose = 0;
for (const tape of new Set([...old.keys(), ...fresh.keys()])) {
  const x = old.get(tape), y = fresh.get(tape), test = (x ?? y).test;
  for (const s of x && y ? new Set([...x.streams.keys(), ...y.streams.keys()]) : [ALL]) {
    const was = look(old, tape, s), now = look(fresh, tape, s);
    if (was === now) continue;
    if (LOOSE.some(([name, stream]) => tape.startsWith(name) && s.startsWith(stream))) loose++;
    else off.set(`${tape}\t${s}`, { tape, s, test, was: new Set([was]), now: new Set([now]) });
  }
}
const shaky = [];
for (let round = 1; round <= ROUNDS && off.size && isCopy(a) && isCopy(b); round++) {
  const tests = [...new Set([...off.values()].map((d) => d.test))];
  if (tests.length > MANY) { console.log(`разошлось эталонов ${tests.length}: заново не идут`); break; }
  const [x, y] = (await Promise.all([a, b].map((c) => record(c, join(c, "dist", "tape-again"), tests)))).map(read);
  const ran = new Set([...x.values(), ...y.values()].map((t) => t.test));
  for (const [k, d] of off) {
    if (!ran.has(d.test)) continue;
    // ленты нет у обеих — её писал не этот эталон: сосед вышел за предел и поднимал свои стенды уже под его именем
    d.was.add(look(x, d.tape, d.s)), d.now.add(look(y, d.tape, d.s));
    if ([...d.now].some((v) => d.was.has(v))) off.delete(k), shaky.push(`  ${d.tape} · ${d.s}`);
  }
}

const apart = new Map();
for (const d of off.values()) apart.set(d.tape, [...(apart.get(d.tape) ?? [`${d.test} · ${d.tape}`]), `  ${d.s} · ${first([...d.was][0], [...d.now][0])}`]);
for (const [, lines] of [...apart].sort(([p], [q]) => (p < q ? -1 : 1))) console.log(lines.join("\n"));
if (shaky.length) console.log(`сошлось повтором:\n${shaky.sort().join("\n")}`);
console.log(`лент ${old.size}: разошлось ${apart.size} · потоков сошлось повтором ${shaky.length}, пропущено по списку ${loose}`);
if (failed.size) console.log(`эталоны красные:\n${[...failed].map((t) => `  ${t}`).join("\n")}`);
process.exit(apart.size ? 1 : failed.size ? 2 : 0);
