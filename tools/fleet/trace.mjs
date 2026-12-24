// След красного шага: node tools/fleet/trace.mjs [метка проверки…]
// Красный шаг оставляет дело (case-<метка>.json рядом со снимками, tools/fleet/harness.mjs): запросы шага с их trace, метка проверки, окно времени.
// trace связывает строки одного запроса во всех частях (protocol/src/log.ts) — по нему и по метке след собирает строки журналов:
//   флот в коробке — файлы журналов частей и машин в папке коробки (dist/box);
//   живой флот — журнал Worker'ов у Cloudflare (Workers Logs) и журналы машин запросом machine.journal.
// След — файл trail-<метка>.txt рядом с делом: строки всех частей по времени. Список (live.mjs) собирает его сам для каждой красной проверки.
// Источник не ответил — в следе строка с причиной: след остаётся с тем, что прочитано.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { httpTransport, newId } from "@sb/protocol";
import { cloudflareFile, dev, fleetEnv, pass, readSecret } from "../dev.mjs";
import { sealed } from "./steps.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const CALL_MS = 30_000; // предел одного чтения
const EDGE_MS = 5000; // поле окна шага: строка части пишется чуть раньше запроса и чуть позже ответа
const TRACES = 8; // по скольким trace спрашивать журнал Worker'ов: запрос на trace
const HEAD = 40; // сколько строк следа печатать в журнал прогона

/** Строка журнала из строки файла: JSON общей формы, перед ним может стоять имя части (wrangler dev). Не строка журнала — null. */
export function parseLine(text) {
  const at = text.indexOf("{");
  if (at < 0) return null;
  try {
    const l = JSON.parse(text.slice(at));
    return typeof l?.t === "number" && typeof l.msg === "string" ? l : null;
  } catch {
    return null;
  }
}

/** Ошибка сервера разработки wrangler в журнале части коробки: строка «[ERROR] …» — её пишет сам стенд, а не наш код. Не она — null. */
export function standError(text) {
  const m = /\[ERROR\]\s*(.+)/.exec(text.replace(/\x1b\[[0-9;]*m/g, ""));
  return m ? m[1].trim() : null;
}

/** Строки журнала одного файла части. Ошибка стенда времени не несёт — берёт время строки журнала перед ней: файл пишется по порядку. */
export function fileLines(text, part) {
  const out = [];
  let last = 0;
  for (const row of text.split("\n")) {
    const l = parseLine(row);
    if (l) out.push(l), (last = l.t);
    else if (last && standError(row)) out.push({ t: last, level: "error", part, msg: "стенд: wrangler dev", stand: true, why: standError(row) });
  }
  return out;
}

/** trace, по которым спрашивают источник с запросом на ключ: сначала запросы с отказом и без ответа, потом последние. */
export const tracesOf = (c, n = TRACES) => [...new Set([...c.calls.filter((q) => q.ok !== true), ...c.calls.toReversed()].map((q) => q.trace))].slice(0, n);

/** Строки следа дела из строк журналов: строка запроса шага (по trace) — в любое время; строка с меткой проверки (её сессии, папки,
 *  устройства) и ошибка стенда — в окне шага: сервер разработки перед Worker'ом коробки отвечает HTTP 500 сам, до нашего входа, и строки
 *  запроса тогда нет. Чужие предупреждения в след не идут: соседние проверки шумят своими. По времени, без повторов. */
export function trail(c, lines) {
  const traces = new Set(c.calls.map((q) => q.trace));
  const inside = (l) => l.t >= c.from - EDGE_MS && l.t <= c.to + EDGE_MS;
  const seen = new Set();
  return lines
    .filter((l) => traces.has(l.trace) || (inside(l) && (l.stand || JSON.stringify(l).includes(c.tag))))
    .sort((a, b) => a.t - b.t)
    .filter((l) => { const k = JSON.stringify(l); return seen.has(k) ? false : (seen.add(k), true); });
}

/** Строка следа словами: время, часть, уровень, имя строки и её поля. */
export function words(l) {
  const { t, level, part, msg, ...rest } = l;
  return `${new Date(t).toISOString().slice(11, 23)} ${part ?? "?"}${level && level !== "info" ? " " + level : ""} · ${msg} ${JSON.stringify(rest).slice(0, 400)}`;
}

/** След словами: шапка дела, запросы шага, строки журналов. notes — что не прочитано. */
export function render(c, lines, notes = []) {
  const calls = c.calls.map((q) => `  ${q.type} · ${q.ok === undefined ? "ответа нет" : q.ok ? "ok" : q.word}${q.ms === undefined ? "" : ` · ${q.ms} мс`} · ${q.trace}`);
  const sessions = (c.sessions ?? []).map((s) => `  ${s.callsign ?? "?"} · ${s.error ?? s.row?.state ?? "строки нет"}${s.tail ? ` · хвост: ${s.tail.map((r) => r.kind).join(" ")}` : s.records ? ` · записи: ${s.records}` : ""}`);
  return [
    `${c.check} · ✗ ${c.step}`, `причина: ${c.why}`, `метка ${c.tag} · окно ${new Date(c.from).toISOString()} — ${new Date(c.to).toISOString()}`,
    ...(c.pages ? [`страницы: ${c.pages}`] : []), `запросы шага: ${calls.length}`, ...calls, ...(sessions.length ? [`свои сессии: ${sessions.length}`, ...sessions] : []),
    ...notes.map((n) => `не прочитано: ${n}`), `строк журналов: ${lines.length}`, ...lines.map(words),
  ].join("\n");
}

/* ===== Источники ===== */

/** Флот в коробке: файлы журналов частей и машин своей коробки — папка настроек лежит в ней; рядом может идти другая. */
function boxLines() {
  const box = path.dirname(dev), files = (dir, end) => (fs.existsSync(dir) ? fs.readdirSync(dir) : []).filter((n) => n.endsWith(end)).map((n) => path.join(dir, n));
  const machines = fs.readdirSync(box).filter((n) => n.startsWith("m"));
  return [...files(box, ".log"), ...machines.flatMap((m) => files(path.join(box, m, "journal"), ".jsonl"))]
    .flatMap((f) => fileLines(fs.readFileSync(f, "utf8"), path.basename(f).replace(/\.[^.]+$/, "")));
}

/** Журнал Worker'ов живого флота у Cloudflare: строки, в которых есть слово, за окно. */
async function workerLines(fleet, needle, from, to) {
  // ключ Cloudflare — тот же, что у выкладки: окружение или файл настроек разработки (у CI его пишет tools/deploy/settings.mjs)
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = readSecret(cloudflareFile);
  if (!account || !token) throw new Error("нет ключа Cloudflare: ни в окружении, ни в настройках (v2-cloudflare.secret)");
  const out = [];
  for (const worker of ["sb2-services", "sb2-platform"].map((w) => (fleet === "prod" ? w + "-prod" : w))) {
    const body = {
      queryId: "sb2-trail", timeframe: { from, to }, view: "events", limit: 100, dry: true,
      parameters: { datasets: ["cloudflare-workers"], filters: [{ key: "$workers.scriptName", operation: "eq", type: "string", value: worker }], needle: { value: needle, isRegex: false, matchCase: true }, calculations: [], groupBys: [] },
    };
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/observability/telemetry/query`, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(CALL_MS) });
    if (!r.ok) throw new Error(`Cloudflare ответил ${r.status} на журнал ${worker}`);
    for (const e of (await r.json()).result?.events?.events ?? []) if (typeof e.source?.t === "number" && typeof e.source.msg === "string") out.push(e.source);
  }
  return out;
}

/** Журналы машины живого флота: последние строки Host и службы машины. */
async function machineLines(c, device, machine) {
  const key = pass(c.fleet, device);
  const t = httpTransport({ base: fleetEnv.SB2_BASE, key });
  const out = [];
  for (const part of ["host", "keeper"]) {
    const r = await Promise.race([t.call({ type: "machine.journal", id: newId("r"), trace: newId("t"), to: "@" + machine, part, limit: 400 }), new Promise((_, rej) => setTimeout(() => rej(new Error(`машина ${machine} не ответила за ${CALL_MS / 1000} с`)), CALL_MS).unref())]);
    if (!r.ok) throw new Error(`machine.journal @${machine} ${part}: ${r.error} ${r.why ?? ""}`);
    out.push(...r.result.lines);
  }
  return out;
}

/** Собрать след одного дела: файл рядом с делом; ответ — текст следа. device — устройство, чьим пропуском читать журналы машин живого флота. */
export async function collect(file, device = "cli") {
  const c = JSON.parse(fs.readFileSync(file, "utf8"));
  const lines = [], notes = [];
  const from = async (what, read) => {
    try {
      lines.push(...(await read()));
    } catch (e) {
      notes.push(`${what} — ${String(e?.message ?? e).split("\n")[0]}`);
    }
  };
  if (/^http:\/\/127\.0\.0\.1[:/]/.test(c.base ?? "")) await from("журналы коробки", boxLines);
  else {
    // журнал Worker'ов: строки с меткой за окно шага и строки запросов шага по trace
    await from("журнал служб по метке", () => workerLines(c.fleet, c.tag, c.from - EDGE_MS, c.to + EDGE_MS));
    await Promise.all(tracesOf(c).map((trace) => from(`журнал служб по ${trace}`, () => workerLines(c.fleet, trace, c.from - EDGE_MS, c.to + EDGE_MS))));
    await Promise.all(c.machines.map((m) => from(`журнал машины ${m}`, () => machineLines(c, device, m))));
  }
  // след качает любой: журналы машин называют аккаунты почтами
  const text = sealed(render(c, trail(c, lines), notes));
  fs.writeFileSync(path.join(path.dirname(file), `trail-${c.tag}.txt`), text + "\n");
  return text;
}

/** Дела проверок с этими метками (без меток — все): файлы в папке снимков. */
export function casesOf(tags = []) {
  const base = path.join(root, "dist", "live");
  return (fs.existsSync(base) ? fs.readdirSync(base, { recursive: true }) : []).map(String).filter((f) => /case-[0-9a-f]+\.json$/.test(f) && (!tags.length || tags.some((t) => f.endsWith(`case-${t}.json`)))).map((f) => path.join(base, f));
}

/** Следы красных проверок в журнал прогона: первые строки каждого; целиком — в файле следа. */
export async function trails(tags, device, print = console.log) {
  for (const file of casesOf(tags)) {
    const lines = (await collect(file, device)).split("\n");
    print(`\n== след: ${lines.slice(0, HEAD).join("\n")}${lines.length > HEAD ? `\n… ещё строк ${lines.length - HEAD}: ${path.relative(root, file).replaceAll("\\", "/").replace("case-", "trail-").replace(".json", ".txt")}` : ""}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await trails(process.argv.slice(2), process.env.SB2_DEVICE);
