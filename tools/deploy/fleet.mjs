// Выкладка на флот одной командой: node tools/deploy/fleet.mjs <флот> [устройство] [--plan]
// Запускает CI: на флот идёт только отсюда, по одной выкладке на флот (очередь держит GitHub). SB2_ENV=prod — прод.
// Собирает страницу, считает отпечатки трёх частей дерева, спрашивает флот об отпечатках того, что стоит, и выкладывает
// только несовпавшее, в порядке: платформа, службы со страницей, машины. Повторный запуск доводит оборванную выкладку.
// --plan — только назвать, что было бы выложено. Отказ любого шага — выход с кодом 1 и причиной; уже выложенное остаётся.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { digests } from "../build/digest.mjs";
import { buildPage } from "../build/page.mjs";
import { fleetEnv, local } from "../dev.mjs";
import { exec, fleetCall, fleetMust, pinnedAway, rollBad, rollLine, rollMachines, standAgain, standWait, Unmet } from "./machines.mjs";
import { probeCheck, probeStart } from "./probe.mjs";
import { plan, unproven } from "./plan.mjs";
import { ensureQueues, queuesOf, wranglerConf } from "./queues.mjs";
import { named, settleWait } from "./settle.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [fleet, device = "ci"] = args;
if (!fleet) throw new Error("нужно: <флот> [устройство] [--plan]");
const only = process.argv.includes("--plan");
const prod = process.env.SB2_ENV === "prod";
const probed = !prod && !local(); // проба процессов идёт только на дев-флоте: в коробке модель — двойник, на прод идёт коммит, прошедший дев-флот
const base = fleetEnv.SB2_BASE;
const STEP_MS = 15 * 60_000; // предел одной команды выкладки

const sh = async (cmd, cmdArgs, opts = {}) => {
  const r = await exec(cmd, cmdArgs, { cwd: root, timeout: STEP_MS, ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${cmdArgs.slice(0, 3).join(" ")}: ${r.status === null ? "предел вышел" : "код " + r.status}`);
  return r;
};
const node = (file, fileArgs, opts) => sh(process.execPath, [path.join(root, file), ...fileArgs], opts);
// запрос флоту пропуском устройства — общий вход инструментов: результат или отказ словом
const call = fleetMust(fleet, device);
// до первой выкладки отсюда служба об отпечатке не отвечает: ответа-JSON нет — отпечатка нет, часть выкладывается
const health = async (p) => (await (await fetch(base + p, { signal: AbortSignal.timeout(30_000) })).json().catch(() => ({}))).digest;
const HEALTH = { platform: "/health/platform", services: "/health" };
// кто исполняет код части и называет его отпечаток: у служб — Worker; у платформы — ещё объект флота и объект каждой машины, по своим адресам
const answering = async (part) => [HEALTH[part], ...(part === "platform" ? [`/f/${fleet}`, ...(await call("fleet.list")).machines.map((m) => `/m/${fleet}/${m.name}`)] : [])];
/** Версия Worker'а, которая стоит сейчас: номер для отката. */
const version = async (part) => {
  const r = await exec(process.execPath, [path.join(here, "wrangler.mjs"), part, "deployments", "status", "--json", ...(prod ? ["--env", "prod"] : [])], { cwd: root, stdio: ["ignore", "pipe", "ignore"], timeout: STEP_MS });
  return /"version_id":\s*"([^"]+)"/.exec(r.stdout ?? "")?.[1] ?? "нет";
};

// страница — часть служб: её отдаёт тот же Worker, поэтому собирается до отпечатков; режим комментариев к странице — только на тестовом флоте
buildPage(root, { prod });
const tree = await digests(root);
const catalog = await call("builds.list");
const stands = { platform: await health(HEALTH.platform), services: await health(HEALTH.services), machines: catalog.builds.find((b) => b.build === catalog.stable)?.digest };
const todo = plan(tree, stands);
const short = (d) => (d ?? "нет").slice(0, 12);
for (const part of Object.keys(tree)) console.log(`${todo.includes(part) ? "→" : "="} ${part}: в дереве ${short(tree[part])}, на флоте ${short(stands[part])}`);
// метка флота значит «на машинах флота, кроме закреплённых, стоит этот коммит». Закрепление ставит человек или ведущая выкладки —
// это и есть слово «эту машину не трогать»: выкладку и метку оно не держит. Закреплённые на другой сборке названы в конце каждого
// прогона по свежей картине — и когда выкладывать нечего: забытое закрепление видно в каждом итоге
const pinned = async () => {
  const [{ machines }, builds] = await Promise.all([call("fleet.list"), call("builds.list")]);
  const away = pinnedAway(machines, builds);
  if (!away.length) return;
  const line = `закреплены на другой сборке, выкладка их не трогает: ${away.map((m) => `${m.name} — ${m.build}`).join(", ")}`;
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n\n`);
};
if (!todo.length) console.log("выкладывать нечего: на флоте то же, что в дереве");
if (only) {
  if (todo.length) console.log(`было бы выложено: ${todo.join(", ")}`);
  process.exit(0);
}
/** Коммит накрыт меткой дев-флота: он сама метка или её предок. GitHub не ответил — null. */
const marked = async (commit) => {
  const r = await fetch(`https://api.github.com/repos/${process.env.GITHUB_REPOSITORY}/compare/${commit}...fleet/test`, { headers: { authorization: `Bearer ${process.env.GH_TOKEN}`, "user-agent": "sb2-deploy" }, signal: AbortSignal.timeout(30_000) }).catch(() => null);
  return r?.ok ? ["ahead", "identical"].includes((await r.json()).status) : null;
};
/** Прогон без новой сборки машин: стоящая обязана пройти пробу, отставшая машина — встать; метку двигает только это. */
const standing = async () => {
  const ask = fleetCall(fleet, device), build = catalog.builds.find((b) => b.build === catalog.stable);
  const late = () => standWait(call, ask, { limit: -1 }).then(() => false, (e) => { if (!(e instanceof Unmet)) throw e; return true; });
  const proved = !probed || !build?.commit || (await marked(build.commit));
  const { bad, probe } = unproven({ todo, build, proved, late: proved === false && (await late()) });
  if (bad) throw new Error(bad);
  // прошедшую сборку прогон с одними службами не сверяет
  if (!probe && todo.length) return;
  // машина могла сборку ещё не исполнить: закрепление сняли или прежний прогон упал на её сбое. Не исполнила — назначение повторяется
  const started = probe && (await probeStart(fleet, device, build.at));
  const r = await standAgain(call, ask);
  if (r.again) console.log(`машины отстали от сборки флота: она назначена снова, ревизия ${r.again}`);
  console.log(`машины на сборке флота: ${r.on.join(", ") || "ни одной"}`);
  if (started) console.log("✓ " + (await proven(started)));
};
/** Сверить пробу после подмены: ответ — строка итога; не прошла — отказ. */
const proven = async (started) => {
  const p = await probeCheck(started);
  if (p.bad) throw new Error(`проба выкладки: ${p.bad}`);
  return p.line;
};

const done = [];
for (const part of todo) {
  if (part === "machines") {
    // пробные сессии с ходом и фоновой работой идут через подмену — сборка, которая снимает процессы, на прод не идёт
    let probe;
    const r = await rollMachines(fleet, device, probed ? { before: async () => void (probe = await probeStart(fleet, device)) } : {});
    done.push(rollLine(r));
    const bad = rollBad(r);
    if (bad) throw new Error(`после подмены Host: ${bad}`);
    if (probe) done.push(await proven(probe));
  } else {
    // очереди, которые называет настройка части, — до её выкладки: без очереди Cloudflare выкладку не принимает
    const queue = async (verb, name) => (await exec(process.execPath, [path.join(here, "wrangler.mjs"), part, "queues", verb, name], { cwd: root, stdio: ["ignore", "ignore", "inherit"], timeout: STEP_MS })).status === 0;
    const made = await ensureQueues(queuesOf(wranglerConf(root, part), prod), { has: (name) => queue("info", name), create: (name) => queue("create", name) });
    if (made.length) console.log(`очереди созданы: ${made.join(", ")}`);
    const back = await version(part), who = await answering(part);
    await node("tools/deploy/wrangler.mjs", [part, "deploy", "--var", `DIGEST:${tree[part]}`, ...(prod ? ["--env", "prod"] : [])]);
    // новую версию Cloudflare разносит секунды, запросы в это время делят обе: следующий шаг и проверки после выкладки идут по устоявшейся.
    // Запрос, который не дошёл, — «ещё нет», а не сбой шага. Машины — по картине до выкладки: объекты те же
    const volleys = await settleWait(async () => named(await Promise.all(who.map(async (p) => [p, await health(p).catch(() => undefined)]))), tree[part]);
    done.push(`${part} — версия ${await version(part)} (откат ${back}), устоялась за ${volleys} залпов`);
  }
  console.log("✓ " + done.at(-1));
}
if (todo.length) console.log(`флот ${fleet}: выложено ${done.length} из 3 частей`);
// итог прогона CI: что выложено и номера для отката
if (todo.length && process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Выкладка · флот ${fleet}\n\n${done.map((d) => "- " + d).join("\n")}\n\n`);
await pinned();
if (!todo.includes("machines")) await standing();
