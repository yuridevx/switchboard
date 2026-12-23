// Живая проверка флота — один список: node tools/fleet/live.mjs <флот> <устройство> [машина] [вторая машина]
// Строки и выбор — tools/fleet/list.mjs; здесь только запуск выбранного. Место прогона: флот в коробке — коробка (CI до слияния, весь список);
// SB2_ENV=prod — прод; иначе живой флот: после каждого слияния идут швы, SB2_ALL=1 — весь список (ручной запуск выкладки, list=весь).
// Сессия у себя запускает одну свою проверку — через список, по названию:
//   SB2_ONLY="смена модели" node tools/box/box.mjs node tools/fleet/live.mjs box cli m1 m2
// Новая функция добавляет свою проверку строкой в list.mjs — и та идёт на каждом слиянии в коробке.
// Проверки идут одновременно, у каждой свои пробные сессии: сначала дорожка «одна» по одной, потом тихие разом рядом с очередью шумных и со ждущими.
// Модель сессий проверок — SB2_KEY и SB2_MODEL; пары «ключ/модель» для смены модели — SB2_SWITCH через пробел;
// «ключ/модель» чужого провайдера — SB2_FOREIGN.
// Выход 0 — красных нет. Проверку, которой на тестовом флоте не дали годного аккаунта или каталога моделей, список зовёт «не проверена» (verdict, steps.mjs): прогон она
// не красит. Так же — проверку, у которой внешний мир не дал проверить один шаг, на любом живом флоте. Её название и причина — в итоге и предупреждением прогона CI; перед советом о проде такие строки запускаются снова.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import os from "node:os";
import { httpTransport, newId } from "@sb/protocol";
import { fleetEnv, pass } from "../dev.mjs";
import { lacks, LIVE_PROJECT, LIVE_PROJECT_OTHER, local, MACHINES, newTag } from "./harness.mjs";
import { PROJECT as BOOK } from "../box/book.mjs";
import { FOLDER, PROJECT as DOCS } from "../box/docs.mjs";
import { ALONE, BOX, FLEET, HEAVY, NOISY, PROD, QUIET, rows, select, skipped, WAITING } from "./list.mjs";
import { watchLoad } from "./load.mjs";
import { rooted } from "./root.mjs";
import { trails } from "./trace.mjs";
import { appendSteps, causes, missing, PASSED, readSteps, RED, sealed, stamp, UNPROVEN, verdict } from "./steps.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const [fleet = "test", device = "cli", machine = MACHINES[0], second = MACHINES[1]] = process.argv.slice(2);
// одна проверка списка — по названию: SB2_ONLY="смена модели"
const only = process.env.SB2_ONLY ?? "";
const prod = process.env.SB2_ENV === "prod";
const place = local() ? BOX : prod ? PROD : FLEET;
const LIMIT_MS = 4 * 60_000; // предел одной проверки

/** Одна проверка отдельным процессом: вывод целиком, код выхода, время; предел вышел — процесс снят, код null. */
const run = (file, args, env = {}) => new Promise((done) => {
  const t0 = Date.now();
  const child = spawn(process.execPath, [path.join(here, file), ...args], { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  child.stdout.on("data", (d) => (stdout += d));
  child.stderr.on("data", (d) => (stderr += d));
  const timer = setTimeout(() => child.kill("SIGKILL"), LIMIT_MS);
  child.on("close", (status) => (clearTimeout(timer), done({ status, stdout, stderr, ms: Date.now() - t0 })));
});

// доля списка: SB2_SHARD=номер/всего. Работа CI делит список между коробками — каждая на своём раннере, проверкам не тесно
const [shard, shards] = (process.env.SB2_SHARD ?? "1/1").split("/").map(Number);
const pairs = (process.env.SB2_SWITCH ?? "").split(" ").filter(Boolean);
// install — служба ОС ставится на этом компьютере: только раннер CI (SB2_INSTALL=1)
const lacking = (what) => (what === "install" ? process.env.SB2_INSTALL !== "1" : lacks(what));
const ALL = rows({ fleet, device, machine, second, pairs, foreign: process.env.SB2_FOREIGN, bigMb: process.env.SB2_BIG_MB }), AT = { place, only, lacks: lacking, all: process.env.SB2_ALL === "1" };
const LIST = select(ALL, { ...AT, shard, shards });
// чего нет у самого компьютера, называет одна доля — первая; на Windows контейнеров места не бывает вовсе
const absent = shard === 1 && process.platform === "linux" ? skipped(ALL, AT) : [];
if (only && !LIST.length && !absent.length) throw new Error(`в списке нет проверки «${only}» — или у этого флота нет того, что ей нужно`);

// журнал шагов: строка общей формы на каждый шаг — в файл SB2_STEPS; работа CI сохраняет его при прогоне, читает tools/test/history.mjs
const STEPS = process.env.SB2_STEPS;
const journal = { place: place === BOX ? `коробка ${process.platform === "win32" ? "windows" : "linux"}` : `флот ${fleet}`, commit: process.env.GITHUB_SHA, run: Number(process.env.GITHUB_RUN_ID) || undefined };

const t00 = Date.now();
const table = [];
let failed = 0, okAll = 0, badAll = 0, strayedAll = 0;
const tags = []; // метки всех проверок: они стоят в именах заведённого ими
const fell = []; // метки красных проверок: по ним собираются следы
const reds = []; // шаги красных проверок: счёт по словам причины — в итог
const unproven = [...absent]; // непроверенные проверки: название и причина
const MARK = { [PASSED]: "✓", [UNPROVEN]: "○", [RED]: "✗" };
for (const x of absent) table.push(`| ${MARK[UNPROVEN]} | ${x.title} | — | — | ${x.cause} |`);
/** Проверка от запуска до своего блока в журнале: блок печатается целиком, когда она кончилась. */
async function check([title, file, args, env, , laneOf]) {
  // название, дорожку, метку и файл для шагов проверке называет список: проверка на входе check (harness.mjs) отдаёт шаги строками журнала
  const tag = newTag();
  tags.push(tag);
  const own = path.join(os.tmpdir(), `sb2-steps-${process.pid}-${tag}.jsonl`);
  const r = await run(file, args, { ...env, SB2_CHECK: title, SB2_LANE: laneOf, SB2_TAG: tag, SB2_STEPS: own });
  const told = fs.existsSync(own) ? readSteps(fs.readFileSync(own, "utf8")) : [];
  fs.rmSync(own, { force: true });
  // слова ошибки упавшей проверки — без строк стека: слова идут первыми, стек — последним
  const words = r.status !== 0 && r.stderr ? r.stderr.split("\n").filter((l) => l.trim() && !/^\s+at /.test(l)).slice(-6).join("\n") : "";
  const out = r.stdout + (words ? "\n" + words : "");
  // шаги — строки журнала самой проверки; не отдала ни одной и кончилась не нулём — красная строка о ней самой
  const steps = stamp(title, told, r.status, words, { ...journal, t: Date.now() });
  const end = verdict(r.status, steps, place);
  // пометка строки шага: разбор истории (tools/test/summary.mjs) не зовёт такой шаг плавающим
  if (end === UNPROVEN) for (const s of steps) if (!s.ok) s.unproven = true;
  if (STEPS) appendSteps(STEPS, steps);
  const lines = out.split("\n").filter((l) => /^[✓✗]/.test(l));
  const ok = steps.filter((s) => s.ok && !s.unproven).length, bad = steps.length - ok, shut = steps.filter((s) => s.unproven);
  const sec = (r.ms / 1000).toFixed(0);
  const why = end === PASSED ? "" : end === UNPROVEN ? " · " + UNPROVEN : r.status === null ? " · предел проверки вышел" : " · код " + r.status;
  const block = [`\n== ${title}: ${ok} из ${ok + bad} · ${sec} с${why}`];
  // журнал прогона открыт всем: строки идут на любом флоте, без секретов пропусков и почт
  for (const l of lines) block.push(sealed(l).slice(0, 260));
  if (r.status !== 0 && (!lines.length || !lines.some((l) => l.startsWith("✗")))) block.push(sealed(out.split("\n").slice(-8).join("\n")));
  // процесс снят жёстко — своё проверка убрать не успела: агент находит остатки по метке
  if (r.status === null) block.push(`проверка снята по пределу: её сессии и папки с меткой ${tag} могли остаться на флоте`);
  console.log(block.join("\n"));
  okAll += ok;
  strayedAll += steps.filter((s) => s.strayed).length;
  badAll += bad;
  if (end === RED) (failed++, fell.push(tag), reds.push(...steps.filter((s) => !s.ok)));
  if (end === UNPROVEN) unproven.push({ title: r.status === 0 ? `${title}: ${shut.map((s) => s.msg).join(", ")}` : title, cause: sealed(shut[0].cause) });
  table.push(`| ${MARK[end]} | ${title} | ${ok} из ${ok + bad} | ${sec} с | ${steps.filter((s) => !s.ok || s.unproven).map((s) => s.cause).join(", ")} |`);
}
/** Сколько ядер у машины проверок: спрашивается у неё самой. */
let cores;
/** Пропуска, которые проверки завели и не отозвали: в имени — метка проверки. */
let unrevoked;
// проект сессий проверок на аккаунтах флота: проекту даны все ресурсы; участников у него нет — на страницах людей он не появляется. Запись общая для флота и одна на все
// проверки, поэтому её ставит запуск списка, до первой проверки; повтор ничего не меняет
{
  const transport = httpTransport({ base: fleetEnv.SB2_BASE, key: pass(fleet, device) });
  const must = async (type, fields = {}) => {
    const r = await transport.call({ ...fields, type, id: newId("r") });
    if (!r.ok) throw new Error(`проект проверок: ${type} — ${r.error} ${r.why ?? ""}`);
    return r.result;
  };
  cores = async () => {
    const r = await must("shell.run", { to: "@" + machine, shell: "node", wait: 30, script: 'import os from "node:os";process.stdout.write(String(os.availableParallelism()))' }), n = Number(r.out);
    if (!(n > 0)) throw new Error(`ядра машины ${machine}: ответ «${r.out}»`);
    return n;
  };
  unrevoked = async () => (await must("passes")).passes.filter((p) => tags.some((tag) => p.addr.includes(tag))).map((p) => p.addr.replace(/~.*/, ""));
  // второй проект — для сессий, чужих первому: без ресурса проекта сессия на аккаунт не встанет
  for (const [project, name] of [[LIVE_PROJECT, "Живые проверки"], [LIVE_PROJECT_OTHER, "Живые проверки: чужие"]]) {
    await must("project.set", { project, name, members: [] });
    await must("keys.route", { project, all: true });
  }
  // проект docs — та же общая запись: папка его памяти и применённое определение мастерской. Их читают проверки памяти
  // проекта, поручения, точки хода и действия над разговором сьюта движка; ставит и применяет запуск списка, сами проверки — нет
  if (LIST.some((c) => /^live-(memory-|errand)/.test(c[1]) || ["acts", "points"].includes(c[3]?.SB2_PART))) {
    const repo = (await must("repos.get")).repos[0];
    if (repo) {
      await must("project.set", { project: DOCS, repo: `${repo}/${FOLDER}` });
      await must("workshop.apply", { project: DOCS });
    }
  }
  // проекты памяти и книги есть не на каждом флоте: их заводит коробка и агент дев-флота
  const there = (await must("people.list")).projects.map((p) => p.id);
  for (const project of [LIVE_PROJECT, LIVE_PROJECT_OTHER, DOCS, BOOK].filter((p) => there.includes(p))) await rooted(must, { project, machine, key: process.env.SB2_KEY, model: process.env.SB2_MODEL });
}
const lane = (name) => LIST.filter((c) => c[5] === name);
const load = watchLoad();
const inTurn = async (checks) => { for (const c of checks) await check(c); };
await inTurn(lane(ALONE));
/** Строки дорожки разом, но не больше width: взявший строку кончил — берёт следующую. */
const crowd = (name, width = Infinity) => { const rest = lane(name); return Promise.all(Array.from({ length: Math.min(width, rest.length) }, async () => { for (let c; (c = rest.shift());) await check(c); })); };
// тяжёлые открывают по нескольку сессий каждая на одной машине: разом — не больше, чем у неё ядер. Все сразу не помещаются нигде: 22 дек. в
// коробке Windows память сессии готовилась 11 с вместо 0,6, 23 дек. на дев-флоте 41 запуск за десять секунд дал шесть отказов в открытии
const HEAVY_WIDTH = lane(HEAVY).length ? await cores() : 0;
await Promise.all([crowd(QUIET).then(() => crowd(HEAVY, HEAVY_WIDTH)), inTurn(lane(NOISY)), crowd(WAITING)]);

// чьё: на дев-флоте с 10 по 20 нояб. 2026 проверки оставили 379 пропусков устройств — каждый открывал флот
const kept = await unrevoked(), open = kept.length ? `✗ не отозвано пропусков проверок: ${kept.length} — ${kept.slice(0, 10).join(", ")}` : "";
const tight = load();
const total = `живых шагов ${okAll} из ${okAll + badAll} · проверок ${LIST.length + absent.length - failed - unproven.length} из ${LIST.length + absent.length} · ${((Date.now() - t00) / 60_000).toFixed(1)} мин`;
// красные — по словам причины обвязки: сколько от провайдера, сколько упавших утверждений, сколько без установленной причины
const why = reds.length ? `красных шагов ${reds.length}: ${causes(reds)}` : "";
const missed = missing(unproven);
// зелёные шаги, в которых модель поступила по-своему: свойства флота они не проверили
const strayed = strayedAll ? `из зелёных шагов не проверено ${strayedAll}: поступок модели` : "";
console.log(`\n${[total, failed ? `проверок со сбоями: ${failed}` : missed || open ? "" : "живой флот прошёл весь список", open, missed, strayed, why].filter(Boolean).join(" · ")}\n${tight}`);
if (missed && process.env.GITHUB_ACTIONS) console.log(`::warning title=живой список::${missed}`);
// красная проверка оставила дело — след её шага в журналах частей собирается сразу: причина читается из журнала прогона, без повтора
if (fell.length && !prod) await trails(fell, device);
// итог прогона CI: одна сводка на странице прогона
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Живая проверка · флот ${fleet}\n\n${[total, open, missed && `**${missed}**`, strayed, why, tight].filter(Boolean).join("\n\n")}\n\n| | проверка | шагов | время | причина красного |\n|---|---|---|---|---|\n${table.join("\n")}\n`);
// выход — концом скрипта: process.exit обрывает итог, который ещё не ушёл в канал журнала CI
process.exitCode = failed || open ? 1 : 0;
