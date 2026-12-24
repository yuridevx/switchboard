// Флот в коробке: весь Switchboard на одном компьютере — без Cloudflare, машин флота, ключей и аккаунтов.
//   node tools/box/box.mjs <команда…>   поднять, выполнить команду, снять; код выхода — её
//   node tools/box/box.mjs              поднять и держать: печатает адрес страницы со входом; Ctrl+C — снять
// Что поднимается: платформа и службы (wrangler dev на этом компьютере, свои порты и своя папка данных), страница, собранная в папку коробки,
// хранилище — локальный R2 служб и вход в него по подписанным ссылкам (tools/box/storage),
// машины m1 и m2: сборка уходит в каталог флота шагом «машины» выкладки, ставит и держит Host служба машины из этой же сборки;
// машина для скриптов s1: та же служба машины, в её плане она одна — Host на ней нет;
// провайдер компьютеров — двойник (cloud.mjs): заказанный компьютер — папка на этом диске и свои процессы;
// программы — Node, claude, agy — настоящие и приходят машинам тем же планом, под систему этого компьютера, из кэша сборщика
// (tools/build/programs.mjs); поддельная модель — ключ провайдера «box». У машин включён порт обращений служб компьютера.
// Наружу коробка не ходит: внешний мир — не вход ворот слияния. Программы харнесов, wrangler и браузер сами зовут своих издателей по https, поэтому
// прокси им — сервер коробки, который сразу отказывает. Ответ издателя не нужен ни одной проверке, а его молчание держит запуск программ: откат
// у agy шёл 15 с вместо 3,6 с, и на полном списке три шага вышли за свой предел (опыт 24 дек. 2026).
// Команда получает: SB2_DEV — папка настроек (адрес флота, пропуск устройства cli), SB2_KEY, SB2_MODEL, SB2_SWITCH — ключ и модели коробки,
// SB2_SCRIPTS — имя машины для скриптов.
// Временное за коробкой не остаётся; KEEP=1 — оставить и назвать путь.
// Сбой подъёма или красная команда — хвосты журналов частей. Папка коробки dist/box/<номер процесса> после зелёной команды убирается;
// после красной остаётся для разбора — до следующего запуска коробки этой рабочей копии: он убирает папки вышедших прогонов.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { obsMetrics, openPort } from "@sb/protocol";
import tmpRoot from "../../protocol/testing/tmp-root.ts";
import { buildDir, pageDir } from "../build/out.mjs";
import { buildPage } from "../build/page.mjs";
import * as docs from "./docs.mjs";
import { listen } from "./double.mjs";
import * as github from "./github.mjs";
import { killHolders, killTree } from "./holders.mjs";
import { AGY_MODELS, GPT_MODELS, MODELS, serve } from "./model.mjs";
import * as programs from "./programs.mjs";
import * as telegram from "./telegram.mjs";
import { sweep } from "./sweep.mjs";
import * as socks from "./socks.mjs";
import * as book from "./book.mjs";
import * as cloud from "./cloud.mjs";
import { rooted } from "../fleet/root.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const command = process.argv.slice(2);
// имя флота у каждой коробки своё: по нему продукт узнаёт свои контейнеры на машине с Podman и свои строки в базе истории, а коробок на компьютере
// бывает несколько. Командам коробка — box: настоящее имя подставляют настройки (SB2_FLEET, tools/dev.mjs)
const FLEET = "box" + process.pid, DEVICE = "cli", MACHINES = ["m1", "m2"], SCRIPTS = "s1", KEY = "box";
// чего в коробке нет: проверки и шаги, которым это нужно, на ней не идут (tools/fleet/harness.mjs, lacks)
// история флота — настоящий ClickHouse: коробка его не запускает, а получает адрес в SB2_BOX_CH (http://пользователь:пароль@хост:порт);
// на раннере её поднимает tools/box/images.mjs, у себя — `docker run -p 127.0.0.1:18123:8123 -e CLICKHOUSE_PASSWORD=box clickhouse/clickhouse-server`
const history = process.env.SB2_BOX_CH ? new URL(process.env.SB2_BOX_CH) : null;
// sites — своих поддоменов на одном компьютере нет: сайт флота в коробке выкладывается и хранится (его читает служба документов),
// но адрес его не открывается — шаги, которым нужна страница сайта, здесь не идут
/** есть ли контейнеры без прав root: Podman, которому systemd отдал счёт памяти, и pasta — до петли, на которой живёт коробка */
const podman = process.platform === "linux" && spawnSync("sh", ["-c", "podman info --format '{{.Host.CgroupManager}} {{.Host.CgroupControllers}}' | grep -q 'systemd.*memory' && command -v pasta"], { stdio: "ignore", timeout: 10_000 }).status === 0;
const WITHOUT = ["mind", "push", "sites", ...(history ? [] : ["clickhouse"]), ...(process.platform === "win32" ? ["cloud"] : []), ...(podman ? [] : ["podman"]), ...(ownGroup() === undefined ? ["groups"] : [])].join(" ");
const ACCOUNTS = ["a", "b"];
const DIALECTS = ["openai"];
const UP_MS = 60_000; // предел подъёма одной части
const MACHINES_MS = 5 * 60_000; // предел, за который службы машин ставят Host из сборки и выходят на связь
const win = process.platform === "win32";
const state = path.join(root, "dist", "box", String(process.pid));
/** Программы первой машины — готовыми компьютерам, которые ставят проверки. */
const ready = path.join(state, MACHINES[0], "programs");
const outside = await listen(http.createServer().on("connect", (_req, sock) => sock.on("error", () => {}).end("HTTP/1.1 403 Forbidden\r\n\r\n")), 0);
Object.assign(process.env, { HTTPS_PROXY: `http://127.0.0.1:${outside.address().port}`, NO_PROXY: "127.0.0.1,localhost" });
process.env.SB2_OUT = path.join(state, "out"); // собранное — своё у каждой коробки: его читают и её проверки
// временные папки частей, сессий и проверок — в одной, она уходит с коробкой: части коробка снимает, и убрать за собой они не успевают. Не в
// папке коробки: та внутри репозитория, и сессии проверок прочли бы его устав
const untmp = await tmpRoot();
// папки прежних прогонов этой рабочей копии, чей процесс вышел, убираются: красный прогон оставляет гигабайты (tools/box/sweep.mjs)
const swept = await sweep(path.dirname(state));
fs.mkdirSync(state, { recursive: true });

const t0 = Date.now();
const say = (what) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} с · ${what}`);
if (swept.length) say(`убраны папки прежних прогонов: ${swept.join(", ")}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Порты частям коробки — тем же правилом, что у дверей машины; заняты разом, поэтому разные, и отпущены перед стартом частей. */
const freePorts = async (n) => {
  const held = await Promise.all(Array.from({ length: n }, async () => { const s = net.createServer(); return { s, port: await openPort(s, 0) }; }));
  await Promise.all(held.map(({ s }) => new Promise((done) => s.close(done))));
  return held.map((h) => h.port);
};
async function until(what, fn, ms = UP_MS) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`не дождался за ${ms / 1000} с: ${what}`);
    await sleep(300);
  }
}

/** Части коробки — процессы со своим журналом в папке коробки. */
const parts = [];
function start(name, file, args, env, stdin = "ignore") {
  const log = fs.openSync(path.join(state, name + ".log"), "a");
  const child = spawn(file, args, { cwd: root, stdio: [stdin, log, log], detached: !win, windowsHide: true, env: { ...process.env, ...env } });
  parts.push({ name, child });
  return child;
}
/** Группа ОС, отданная коробке: у того, кто пущен из её подгруппы main. */
function ownGroup() {
  return process.platform === "linux" ? /^0::(.*)\/main$/m.exec(fs.readFileSync("/proc/self/cgroup", "utf8"))?.[1] : undefined;
}
/** Группа ОС службы машины, Linux: как у службы systemd — своя, Keeper в её подгруппе main: у программ машины идёт счёт памяти, ядра делятся
 *  поровну. Коробку для этого запускают из подгруппы main её собственной группы (ci.yml): раздать контроллеры может только группа с пустым
 *  корнем. Запущена иначе — службы машин живут в группе коробки, счёта у них нет. */
function groupOf(name) {
  const own = ownGroup();
  if (own === undefined) return undefined;
  const main = path.join("/sys/fs/cgroup", own, `${path.basename(state)}-${name}`, "main");
  fs.mkdirSync(main, { recursive: true });
  return main;
}
/** Машина ставится командой человека, без службы ОС: приглашение — вводом; пропуск, настройки и свой файл keeper — в её папке. */
const install = (keeper, home, base, invite) => new Promise((done, fail) => {
  fs.chmodSync(keeper, 0o755);
  const child = spawn(keeper, ["install", "--base", base, "--bare"], { stdio: ["pipe", "ignore", "pipe"], windowsHide: true, env: { ...process.env, SB_HOME: home } });
  let said = "";
  child.stderr.on("data", (d) => (said += d));
  child.on("error", fail);
  child.on("close", (code) => (code === 0 ? done() : fail(new Error(`машина в ${home} не поставлена: ${said.trim()}`))));
  child.stdin.end(invite + "\n");
});
/** Служба машины на переднем плане. После обновления себя она выходит с кодом 3: в системе её поднимает ОС, здесь — коробка. */
function keep(name, bin, home, gitconfig) {
  const own = groupOf(name);
  // общий файл настроек git машины — коробки: в нём подмена адреса GitHub на репозиторий с диска
  const child = start("keeper-" + name, ...(own ? ["/bin/sh", ["-c", 'echo $$ > "$0/cgroup.procs" && exec "$@"', own, bin, "run"]] : [bin, ["run"]]), { SB_HOME: home, GIT_CONFIG_GLOBAL: gitconfig });
  child.on("exit", (code) => { if (code === 3 && !down) keep(name, bin, home, gitconfig); });
}
const tails = () => [...new Set(parts.map((p) => p.name)), "model"].filter((name) => fs.existsSync(path.join(state, name + ".log"))).map((name) => `── ${name}\n${fs.readFileSync(path.join(state, name + ".log"), "utf8").split("\n").slice(-12).join("\n")}`).join("\n");

let down = false;
/** Снять коробку: службы машин, всё, что у держателей (Host и процессы сессий), и Worker'ы. */
async function teardown() {
  down = true;
  // сначала службы машин и Worker'ы: живая служба подняла бы снятый Host снова
  await Promise.all(parts.filter(({ child }) => child.exitCode === null).map(({ child }) => killTree(child.pid)));
  await Promise.all([...MACHINES, SCRIPTS].map((m) => killHolders(path.join(state, m))));
  model?.close();
  socksApi?.close();
  githubApi?.close();
  telegramApi?.close();
  await cloudApi?.clear();
  cloudApi?.close();
}

let model, socksApi, githubApi, telegramApi, cloudApi, human;
async function up() {
  const harnesses = programs.spread(root, path.join(state, "programs")).then(() => say("программы харнесов распакованы"));
  // отказ услышит ожидание ниже
  harnesses.catch(() => {});
  buildPage(root);
  say("страница собрана");
  const [pModel, pServices, iServices, pGithub, pTelegram, pSocks] = await freePorts(6);
  model = await serve(pModel, (line) => fs.appendFileSync(path.join(state, "model.log"), line + "\n"));
  // статический прокси аккаунта: двойник SOCKS5, строка на соединение — в socks.log (tools/box/socks.mjs)
  socksApi = await socks.serve(pSocks, (line) => fs.appendFileSync(path.join(state, "socks.log"), line + "\n"));
  const base = `http://127.0.0.1:${pServices}`;

  if (history) await until(`ClickHouse по адресу ${history.origin}`, async () => (await fetch(history.origin + "/ping", { signal: AbortSignal.timeout(3000) })).ok);
  // Вход хранилища по подписанным ссылкам, службы и платформа — один процесс wrangler dev. Бакет у входа и служб общий, локальный R2 (двум
  // процессам на одной базе бакета тесно: «database is locked»), а привязку между процессами wrangler ведёт через новое соединение TCP на
  // каждый вызов — на Windows оно рвалось посреди проверки: «Network connection lost». Первым стоит вход (tools/box/storage):
  // подписанную ссылку принимает сам, заведение флота отдаёт платформе, всё остальное — службам. Настройки из --var доходят только до
  // первого Worker'а, поэтому у служб и платформы — производная настройка: та же, что в репо, с адресами коробки.
  const settings = (part) => {
    const { env: _prod, /* браузер wrangler качает из сети, а коробка наружу не ходит */ browser: _browser, ...local } = JSON.parse(fs.readFileSync(path.join(root, part, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
    return { ...local, main: path.join(root, part, local.main) };
  };
  const product = settings("services"), platform = settings("platform");
  const bucket = product.r2_buckets[0].bucket_name;
  const secret = { R2_ACCESS_KEY_ID: "box", R2_SECRET_ACCESS_KEY: "box-secret-0000" };
  const ch = history ? { CH_URL: history.origin, CH_USER: decodeURIComponent(history.username) || "default", CH_PASSWORD: decodeURIComponent(history.password) } : {};
  fs.writeFileSync(path.join(state, "services.jsonc"), JSON.stringify({ ...product, assets: { ...product.assets, directory: pageDir(root) }, vars: { ...product.vars, SITES_HOST: "-box.sites.test", DIGEST: "box", R2_ENDPOINT: base, GITHUB_API: `http://127.0.0.1:${pGithub}`, TELEGRAM_API: `http://127.0.0.1:${pTelegram}`, ...secret, ...ch } }));
  fs.writeFileSync(path.join(state, "storage.jsonc"), JSON.stringify({ name: "sb2-box-storage", main: path.join(root, "tools/box/storage/worker.js"), compatibility_date: product.compatibility_date, r2_buckets: [{ binding: "FILES", bucket_name: bucket }], services: [{ binding: "SERVICES", service: product.name }, { binding: "PLATFORM", service: platform.name }], vars: { FILES_BUCKET: bucket, ...secret } }));
  fs.writeFileSync(path.join(state, "platform.jsonc"), JSON.stringify({ ...platform, vars: { BOOT: "box", DIGEST: "box" } }));
  start("services", process.execPath, [
    path.join(root, "node_modules/wrangler/bin/wrangler.js"), "dev", ...["storage", "services", "platform"].flatMap((c) => ["-c", path.join(state, c + ".jsonc")]), "--port", String(pServices), "--ip", "127.0.0.1",
    "--inspector-port", String(iServices), "--persist-to", path.join(state, "data"), "--show-interactive-dev-session=false",
  ], { WRANGLER_REGISTRY_PATH: path.join(state, "registry"), WRANGLER_SEND_METRICS: "false", CI: "1" });
  const healthy = (url) => until(url, async () => (await (await fetch(url, { signal: AbortSignal.timeout(3000) })).json()).ok);
  await healthy(base + "/health/platform");
  say("платформа и службы отвечают");

  let n = 0;
  const call = async (type, fields = {}, key = "") => {
    const r = await (await fetch(base + "/call", { method: "POST", headers: { "content-type": "application/json", ...(key ? { authorization: "Bearer " + key } : {}) }, body: JSON.stringify({ type, id: "box" + ++n, ...fields }) })).json();
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.why ?? ""}`);
    return r.result;
  };
  const boot = await (await fetch(base + "/boot", { method: "POST", headers: { authorization: "Bearer box", "content-type": "application/json" }, body: JSON.stringify({ fleet: FLEET, person: "~owner@fleet.test", device: DEVICE }) })).json();
  if (!boot.ok) throw new Error("флот не завёлся: " + JSON.stringify(boot));
  const admin = (await call("redeem", { invite: boot.invite })).key;

  // папка настроек — той же формы, что ~/.switchboard-dev: её читают проверки и инструменты флота, первым — шаг «машины»
  const dev = path.join(state, "dev");
  fs.mkdirSync(dev, { recursive: true });
  fs.writeFileSync(path.join(dev, "v2-fleet.env"), `SB2_BASE=${base}\nSB2_PLATFORM=${base}\nSB2_FLEET=${FLEET}\n`);
  fs.writeFileSync(path.join(dev, `v2-${FLEET}-${DEVICE}.pass`), admin + "\n");
  // Telegram: двойник играет бота и человека (tools/box/telegram.mjs); бот флота ставит вебхук на адрес коробки
  telegramApi = await telegram.serve(pTelegram, (line) => fs.appendFileSync(path.join(state, "telegram.log"), line + "\n"));
  await call("reach.bot", { token: telegram.TOKEN }, admin);
  human = `http://127.0.0.1:${pTelegram}`;
  // GitHub: токены приложения выдаёт двойник, репозиторий проектов — настоящий git на диске коробки (tools/box/github.mjs)
  githubApi = await github.serve(pGithub, (line) => fs.appendFileSync(path.join(state, "github.log"), line + "\n"), state);
  // в том же репозитории — определения мастерских проектов коробки, каждое в своей папке
  const defs = { state, key: KEY, model: MODELS[0].id, machines: MACHINES };
  const gitconfig = github.seed(state, { [`${docs.FOLDER}/workshop.json`]: JSON.stringify(docs.definition(defs), null, 2), ...book.files({ ...defs, history }) });
  // машина из keeper install — служба ОС: подмену адреса она берёт из настроек git пользователя
  await call("github.setup", { code: "box" }, admin);
  await call("repos.set", { repos: [github.REPO] }, admin);
  // сборка идёт в каталог флота тем же шагом, которым её доводит выкладка; машины ставит и держит служба машины из этой сборки
  // шаг идёт рядом, коробку не останавливая: её двойник модели и соединения со службами живут в этом же процессе
  const rolled = await new Promise((done) => spawn(process.execPath, [path.join(root, "tools/deploy/machines.mjs"), FLEET, DEVICE], { cwd: root, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, SB2_DEV: dev } }).on("exit", done));
  if (rolled !== 0) throw new Error(`сборка не дошла до каталога флота: код ${rolled}`);
  const build = (await call("builds.list", {}, admin)).stable;
  say(`сборка ${build} в каталоге флота`);
  await harnesses;
  for (const m of [...MACHINES, SCRIPTS]) {
    const home = path.join(state, m);
    fs.mkdirSync(home, { recursive: true });
    if (m !== SCRIPTS) programs.place(path.join(state, "programs"), home);
    // вид машины называет приглашение: служба и её настройки у машины для скриптов те же
    const { invite } = await call("invite", { addr: "@" + m, ...(m === SCRIPTS ? { kind: "scripts" } : {}) }, admin);
    await install(path.join(buildDir(root, build), win ? "keeper-windows-amd64.exe" : "keeper-linux-amd64"), home, base, invite);
    keep(m, path.join(home, win ? "keeper.exe" : "keeper"), home, gitconfig);
  }
  // обычная машина на связи — её Host сборки; машина для скриптов — её служба
  await until("машины на связи", async () => (await call("fleet.list", {}, admin)).machines.filter((m) => m.online && (m.kind === "scripts" || m.build === build)).length === MACHINES.length + 1, MACHINES_MS);
  say(`машины на связи; планом доставлено программ: ${MACHINES.map((m) => programs.delivered(path.join(state, m))).map((got, i) => `${MACHINES[i]} — ${got.length} (${got.join(", ")})`).join(", ")}`);
  await call("keys.set", { name: KEY, protocol: "anthropic", base: `http://127.0.0.1:${pModel}`, value: "box-key-0000" }, admin);
  // ключ другого языка провайдеров: тот же двойник, запрос и поток между языками переводит посредник
  for (const protocol of DIALECTS) await call("keys.set", { name: `${KEY}-${protocol}`, protocol, base: `http://127.0.0.1:${pModel}/v1`, value: "box-key-0000" }, admin);
  // два аккаунта Claude: их адрес — тот же двойник модели, он узнаёт аккаунт по токену без ключа провайдера
  for (const a of ACCOUNTS) await call("keys.set", { name: `claude/${a}@box.test`, protocol: "claude", base: `http://127.0.0.1:${pModel}`, value: `sk-ant-oat01-box-${a}-0000000000000000` }, admin);
  // два аккаунта Kimi: двойник узнаёт их по началу ключа
  for (const a of ACCOUNTS) await call("keys.set", { name: `kimi/${a}`, protocol: "kimi", base: `http://127.0.0.1:${pModel}`, value: `sk-kimi-box-${a}-0000000000000000` }, admin);
  // два аккаунта Antigravity: вход меняет и вызовы принимает тот же двойник (язык Antigravity), аккаунт он узнаёт по токену
  for (const a of ACCOUNTS) await call("keys.set", { name: `gemini/${a}@agy.test`, protocol: "gemini", base: `http://127.0.0.1:${pModel}`, value: JSON.stringify({ refresh_token: `box-agy-${a}-0000000000000000`, client_id: "box", client_secret: "box" }) }, admin);
  // два аккаунта ChatGPT: вход меняет, каталог отдаёт и вызовы Codex принимает тот же двойник (язык подписки), аккаунт он узнаёт по токену
  for (const a of ACCOUNTS) await call("keys.set", { name: `chatgpt/${a}@gpt.test`, protocol: "chatgpt", base: `http://127.0.0.1:${pModel}/backend-api/codex`, value: `box-gpt-${a}-0000000000000000` }, admin);
  // провайдер компьютеров — двойник (tools/box/cloud.mjs): заказанный компьютер — папка на этом же диске и свои процессы.
  if (!win) {
    cloudApi = await cloud.serve({ dir: path.join(state, "cloud"), fleet: FLEET, place: (home) => programs.place(ready, home), group: groupOf, env: { ...process.env, GIT_CONFIG_GLOBAL: gitconfig }, log: (line) => fs.appendFileSync(path.join(state, "cloud.log"), line + "\n") });
    await call("keys.set", { name: cloud.DRIVER, protocol: "cloud", value: cloud.TOKEN }, admin);
    await call("hire.set", { driver: { name: cloud.DRIVER, def: { kind: "address", url: `http://127.0.0.1:${cloudApi.address().port}/`, key: cloud.DRIVER, step: "hour", sizes: { own: { price: 0, cpu: 2, ram: 4 } } } } }, admin);
  }
  // определение проекта — workshop.json в папке проекта; папку называет запись проекта
  await call("project.set", { project: docs.PROJECT, name: "Документы", members: ["~owner@fleet.test"], repo: `${github.REPO}/${docs.FOLDER}` }, admin);
  // у «Книги» — числа книги метрик; пароль её подключения к ClickHouse коробки — секрет проекта
  await call("project.set", { project: book.PROJECT, name: "Книга", members: ["~owner@fleet.test"], repo: `${github.REPO}/${book.FOLDER}` }, admin);
  if (history) await call("secret.put", { project: book.PROJECT, name: book.KEY, about: "База коробки: чтение", vars: { CH_PASSWORD: "Пароль" }, values: { CH_PASSWORD: decodeURIComponent(history.password) } }, admin);
  // аккаунт сессия получает только через проект: проектам коробки даны все ресурсы
  for (const project of [docs.PROJECT, book.PROJECT]) await call("keys.route", { project, all: true }, admin);
  // корневая проекта — постоянная, до первой пробной сессии: и когда проверку гоняют одну, мимо списка
  await Promise.all([docs.PROJECT, book.PROJECT].map((project) => rooted((type, fields = {}) => call(type, fields, admin), { project, machine: MACHINES[0], key: KEY, model: MODELS[0].id })));
  // первое число машины заводит сверку картины на часах флота. Свой Host шлёт его через минуту после старта, и проверка «часы флота» ждала
  // обе минуты; коробка шлёт первое сама — пропуском машины и по договору, — а минуту сверки часы отсчитывают настоящую
  await call("obs.metrics", obsMetrics.input.parse({ at: Date.now(), sessions: {}, queue: 0, provider: { n: 0, p50: 0, p95: 0, failed: 0, retries: 0 }, crashes: 0, resumes: 0 }), fs.readFileSync(path.join(state, MACHINES[0], "machine.key"), "utf8").trim());
  say(`флот ${FLEET}: машины ${MACHINES.join(", ")}, для скриптов ${SCRIPTS}, ключ ${KEY}, модели ${MODELS.map((m) => m.id).join(", ")}`);

  return { base, dev, admin, call };
}

/** Команда в окружении коробки; код выхода — её. */
const run = (dev) => new Promise((done) => {
  const env = { ...process.env, SB2_BOX_STATE: state, SB2_DEV: dev, SB2_BOX_PROGRAMS: ready, SB2_KEY: KEY, SB2_MODEL: MODELS[0].id, SB2_SWITCH: [KEY, ...DIALECTS.map((d) => `${KEY}-${d}`)].map((k, i) => `${k}/${MODELS[i % MODELS.length].id}`).concat("kimi/k3.2-flash").join(" "), SB2_WITHOUT: WITHOUT, SB2_SCRIPTS: SCRIPTS, SB2_TG_HUMAN: human, SB2_AGY_MODEL: Object.keys(AGY_MODELS)[0], SB2_CODEX_MODEL: GPT_MODELS[0].id, SB2_SOCKS: socksApi.url, ...(cloudApi ? { SB2_CLOUD: `http://127.0.0.1:${cloudApi.address().port}/` } : {}), SB2_SOCKS_LOG: path.join(state, "socks.log") };
  delete env.SB2_ENV;
  const child = spawn(command[0], command.slice(1), { cwd: process.cwd(), stdio: "inherit", env, shell: win });
  child.on("error", (e) => (console.error(`команда не запустилась: ${e.message}`), done(1)));
  child.on("exit", (code) => done(code ?? 1));
});

let code = 1;
try {
  const box = await up();
  if (command.length) code = await run(box.dev);
  else {
    const invite = (await box.call("invite", { addr: "page" + Date.now().toString(36).slice(-4) + "~owner@fleet.test" }, box.admin)).invite;
    console.log(`\nстраница: ${box.base}/#invite=${encodeURIComponent(invite)}\nнастройки для инструментов: SB2_DEV=${box.dev}\nCtrl+C — снять коробку`);
    await new Promise((done) => (process.on("SIGINT", done), process.on("SIGTERM", done)));
    code = 0;
  }
} catch (e) {
  console.error(`коробка не поднялась: ${e.message}\n${tails()}`);
}
await teardown();
await untmp();
// на Windows снятые процессы отпускают свои файлы не сразу: неубранная папка исход команды не меняет
if (code === 0) try { fs.rmSync(state, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) { console.error(`папка коробки осталась: ${state} (${e.code})`); }
else if (command.length) console.error(`\nхвосты журналов частей (целиком — ${state}):\n${tails()}`);
process.exit(code);
