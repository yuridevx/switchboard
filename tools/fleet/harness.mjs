// Обвязка живых проверок: вход check — шаг, ожидание, свои сессии и бюджет.
//   await check(async (t) => {
//     const s = await t.session({ name: "rw" });                    // своя сессия: метка проверки в имени, уборка — обвязки
//     await t.step("ход записал файл", async () => {
//       await s.turn(script(tool("Write", { … }), say("готово")));  // ждёт итог именно этого хода
//       await t.wait("файл на диске", async () => (await t.node(t.machine, "…")) === "три");
//     });
//   });
// У проверки три входа: код, её собственный зафиксированный вход и сигналы системы. Времени, соседей и внешнего мира среди них нет:
//   — состояние страницы ждёт то же t.wait с именем: красный называет, чего страница не показала, и кладёт её снимок fail-N.png;
//   — ожидание кончается по сигналу: кадр картины флота (соединение page общего клиента) или перечитанный факт; пауз и своих пределов у шага нет;
//   — предел один — бюджет проверки: вышел — обвязка сама печатает красный шаг («ждал», «видел»), убирает своё и выходит;
//   — сессии, папки и устройства выдаёт обвязка и убирает их при любом исходе; запрос, задевающий общее, проходит только по объявленной дорожке;
//   — первый красный шаг останавливает проверку: следующие шаги стоят на том, что создал упавший;
//   — красный шаг несёт слово причины обвязки: «модель отказала» (так кончился ход), «провайдер» (в журнале машины — отказы провайдера вызовам модели
//     за время шага: ответы 5xx и 4xx, кроме лимита 429 и негодного токена 401 — с ними вызов уходит на следующий аккаунт), «утверждение» (упало утверждение проверки: throw new Failed(…) или assert), «причина не установлена». «Проверка» или «продукт» — вердикт разбора;
//   — красный шаг оставляет дело — файл рядом со снимками: запросы шага с их trace, свои сессии с хвостом разговора, где стояли страницы.
//     По trace и метке след шага в журналах частей собирает tools/fleet/trace.mjs.
// Название, дорожку и метку проверке даёт список (live.mjs) при запуске; одна своя проверка запускается через него же, по названию.
import { AssertionError } from "node:assert";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyFrame, contract, emptyPicture, httpTransport, isRecord, machineOf, newId, PROC_FILES, visible } from "@sb/protocol";
import { fleetEnv, fleetName, local, pass } from "../dev.mjs";
import { mcp as mcpCall } from "./mcp.mjs";
import { appendSteps, ENVIRONMENT, sealed, UNKNOWN } from "./steps.mjs";
import { mark, said, say, tool, turn as script } from "./turn.mjs";

/** Машина дев-флота (флот test) — умолчание живых проверок. CI называет машины переменной SB2_MACHINES: вторая — через пробел. */
export const MACHINE = "dev-lin";

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { chromium } = createRequire(path.join(root, "package.json"))("playwright-core");

/** Браузер живых сценариев — одна точка запуска. На Windows это свой chrome-headless-shell из Playwright: настоящий Chrome на свежем профиле
 *  проверяет, не пуст ли пароль Windows, входом с пустым паролем; каждый запуск — отказ входа, десять отказов за десять минут блокируют учётную запись. */
/** Ошибка страницы одной строкой: слова, экран и восемь верхних строк стека без адреса сайта. */
export function pageError(e, url) {
  const frames = String(e.stack ?? "").split("\n").slice(1, 9).map((l) => l.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\/(assets\/)?/, ""));
  return `${e.message.split("; visit")[0]} · экран ${url.split("#")[1] ?? ""} · ${frames.join(" < ")}`;
}
export const launchBrowser =() => chromium.launch({ channel: process.platform === "win32" ? undefined : "chrome" });

/** Флот в коробке: проверка, которая меняет сам флот (несёт на него сборку), идёт только на таком. */
export { local };

/** Проект сессий проверок: аккаунт сессия получает только через проект, этому проекту даны все ресурсы.
 *  Заводит его запуск списка (live.mjs), а не проверка: запись — общая для флота. */
export const LIVE_PROJECT = "live";
/** Второй проект проверок, с теми же ресурсами: в нём стоит сессия, которая по проверке чужая сессиям первого (spec.project у t.session). */
export const LIVE_PROJECT_OTHER = "live-other";
/** Метка проверки для имён её сессий, папок и устройств. Случайная: проверки списка стартуют разом, метка из часов у них совпадала. Одни цифры, первая
 *  не ноль: букву рядом с русским словом модель пишет русской — «слово-fff40д» вместо fff40d (дев-флот 23 дек. 2026). */
export const newTag = () => String(crypto.randomInt(100_000, 1_000_000));

/** Объявлен ли инструмент флота модели сразу: отметка договора. */
const atHand = (name) => contract.tools().some((d) => d.atHand && d.name.replaceAll(".", "_") === name);

/** Инструменты харнеса пробных сессий для родов действий — как их называет его движок; харнес — SB2_HARNESS (по умолчанию claude).
 *  asks — действие, на которое харнес в режиме «спрашивать» просит разрешения; fleet — инструмент сервера флота.
 *  written — что окажется в файле после write: заплатка Codex кончает файл переводом строки, остальные пишут содержимое как есть.
 *  question — вопрос модели человеку; helper — запуск субагента: нет поля — в коробке его харнесу не дать, причина — в проверке.
 *  detached — субагент в фоне: вызов отвечает сразу, субагент идёт дальше хода.
 *  background — команда, которая идёт дальше хода; у харнеса без фоновых команд её нет.
 *  У agy команда ждёт конца сама, но не дольше 10 секунд: потом она в фоне, сколько ни назови в WaitMsBeforeAsync (замер 24 дек. 2026, 1.6.1), а пришедшее
 *  сообщение ведёт ход дальше. У инструмента сервера обязательна подпись toolSummary. */
export const HARNESS = {
  claude: {
    // «долгое — сразу в фон» говорит модели промпт машины: команду, на которой проверка держит ход, просят не в фоне
    command: (command) => tool("Bash", { command, run_in_background: false }),
    background: (command) => tool("Bash", { command, run_in_background: true }),
    write: (path, content) => tool("Write", { file_path: path, content }),
    read: (path) => tool("Read", { file_path: path }),
    search: (query, path) => tool("Grep", { pattern: query, path }),
    fleet: (name, fields) => tool(`mcp__fleet__${name}`, fields),
    asks: (path, content) => tool("Write", { file_path: path, content }),
    question: (question, options) => tool("AskUserQuestion", { questions: [{ question, header: "Проверка", options: options.map((label) => ({ label, description: label })), multiSelect: false }] }),
    // без run_in_background: false вызов сразу отвечает «запущен», а слово субагента приходит уведомлением
    helper: (name, prompt) => tool("Agent", { description: name, prompt, subagent_type: "general-purpose", run_in_background: false }),
    detached: (name, prompt) => tool("Agent", { description: name, prompt, subagent_type: "general-purpose", run_in_background: true }),
    written: (content) => content,
  },
  agy: {
    command: (command) => tool("run_command", { toolSummary: "Команда проверки", CommandLine: command, WaitMsBeforeAsync: 3_600_000 }),
    write: (path, content) => tool("write_file", { Path: path, Content: content, Overwrite: true }),
    read: (path) => tool("read_file", { Path: path }),
    search: (query) => tool("search_web", { query }),
    // не отмеченный «под рукой» agy зовёт одним своим инструментом; as — каким вызов стоит в записи разговора
    fleet: (name, fields) => atHand(name) ? tool(`mcp_fleet_${name}`, { ...fields, toolSummary: "Инструмент флота" })
      : { ...tool("call_mcp_tool", { ServerName: "fleet", ToolName: name, Arguments: fields }), as: { tool: `mcp_fleet_${name}`, fields } },
    asks: (path, content) => HARNESS.agy.write(path, content),
    question: (question, options) => tool("ask_question", { questions: [{ question, options }] }),
    written: (content) => content,
  },
};
// Codex: команда — exec_command; правка файла — инструмент свободной формы apply_patch (вход — текст заплатки); чтение и поиск он делает
// командами — род действия движок берёт из разбора команды самим Codex; инструменты сервера — mcp__<сервер>__<имя>
HARNESS.codex = {
  // команда отпускает вызов раньше своего конца: сама — через 10 с, по просьбе — не позже 30. Номер идущей команды модель при этом теряла и кончала
  // ход, который держит проверка (дев-флот 23 дек. 2026): ждать конца её просят словами
  command: (command) => ({ ...tool("exec_command", { cmd: command, yield_time_ms: 30_000 }), note: "Ответ exec_command с session_id значит, что команда ещё идёт: опрашивай её через write_stdin с пустым chars, пока она не кончится, и только потом делай следующий шаг." }),
  // в фон команду уводит срок ожидания вызова: модель получает ответ через секунду, команда идёт дальше
  background: (command) => tool("exec_command", { cmd: command, yield_time_ms: 1000 }),
  write: (path, content) => tool("apply_patch", { input: `*** Begin Patch\n*** Add File: ${path}\n+${content}\n*** End Patch\n` }),
  read: (path) => tool("exec_command", { cmd: `cat ${path}` }),
  search: (query, path) => tool("exec_command", { cmd: `rg -n "${query}" ${path}` }),
  fleet: (name, fields) => tool(`mcp__fleet__${name}`, fields),
  asks: (path, content) => tool("exec_command", { cmd: `node -e "require('fs').writeFileSync('${path}','${content}')"` }),
  helper: (name, prompt) => tool("spawn_agent", { task_name: name, message: prompt, fork_turns: "none" }),
  written: (content) => content + "\n",
  // чтение и поиск Codex делает командами: род чтения и поиска он называет, только когда сам разобрал команду — у оболочки POSIX;
  // на Windows команда идёт в PowerShell и остаётся командой (проба на машине дев-флота 16 дек. 2026: commandActions — unknown)
  shell: true,
};
export const TOOLS = HARNESS[process.env.SB2_HARNESS ?? "claude"];
if (!TOOLS) throw new Error(`харнеса ${process.env.SB2_HARNESS} в таблице инструментов нет: ${Object.keys(HARNESS).join(", ")}`);

/** Чего у флота нет — список в SB2_WITHOUT через пробел. Флот в коробке (tools/box/box.mjs) называет им то, чего на одном компьютере не бывает:
 *  mind — модель, которая понимает прочитанное; claude — аккаунты Claude; clickhouse — история флота; r2 — подписанные ссылки хранилища; sites — свои поддомены сайтов флота;
 *  push — уведомления браузера; github — репозитории проектов; keeper — служба машины со сборками Host; podman — контейнеры без прав root на машине прогона.
 *  Шаг или проверка, которым это нужно, на таком флоте не идут. */
export const lacks = (what) => (process.env.SB2_WITHOUT ?? "").split(" ").includes(what);

/* ===== Вход обвязки ===== */

/** Бюджет проверки, мс — единственный предел ожидания в проверке. Он короче жёсткого выхода списка (LIMIT_MS в live.mjs) на время уборки:
 *  вышел бюджет — обвязка успевает напечатать красный шаг и убрать своё, пока список не снял процесс. */
export const BUDGET_MS = 210_000;
/** Шаг перечитывания факта, о котором флот кадров не шлёт: файл на диске машины, запись истории, строка архива. */
const REREAD_MS = 1000;
/** Страница сдаётся на секунду раньше бюджета: красный шаг называет элемент, которого она ждала, а не один только бюджет. */
const PAGE_EDGE_MS = 1000;
/** Предел сбора дела красного шага: он идёт после бюджета, до жёсткого выхода списка, и оставляет время уборке. */
const CASE_MS = 10_000;

export const QUIET = "тихая", ALONE = "одна";
/** Запросы, которые задевают общее для флота: такой проверке нужна дорожка «одна». Программа машины — тоже общее: каталог моделей и память проекта
 *  служба читает машиной по своему выбору, и перезапуск Host любой из них рвёт чтение соседней проверке (коробка поезда 63, 24 дек. 2026). */
const SHAKES = new Set(["project.set", "project.remove", "people.set", "people.remove", "keys.set", "keys.remove", "strategy.set", "strategy.bill", "github.setup", "reach.bot", "builds.deploy", "part.restart"]);

/** Отказ флота: слово и причина — как в ответе. */
export class Refused extends Error {
  constructor(type, word, why) {
    super(`${type}: ${word}${why ? " " + why : ""}`);
  }
}
/** Ожидание упёрлось в бюджет: чего ждали и что видели последним. */
export class Waited extends Error {
  constructor(what, seen) {
    super(`ждал: ${what} · видел: ${seen ?? "ничего"}`);
  }
}
/** Ход кончился не ответом: модель отказалась (refused) или ход оборвала ошибка (error) — причина словами записи конца хода. */
export class Ended extends Error {
  constructor(callsign, end) {
    super(`${end.stop === "refused" ? "ход" : "ошибка хода"} ${callsign}: ${end.why ?? "причины в записи конца хода нет"}`);
    this.stop = end.stop;
  }
}
/** Утверждение проверки не сошлось: проверка прочла флот и увидела не то, что утверждает. Им проверка и обвязка говорят «не то»;
 *  признак утверждения один — AssertionError, поэтому assert из node:assert значит то же. Ошибка другого рода — брошенный fetch,
 *  отказ запроса флота (Refused), ошибка страницы — не утверждение: по ней обвязка причину не называет. */
export class Failed extends AssertionError {
  constructor(words) {
    super({ message: words });
  }
}
/** Настоящая модель поступила не по просьбе: не позвала инструмент, сделала раньше, не назвала того, что ей дано. Это её поступок, а не свойство
 *  флота: шаг зелёный с заметкой «не проверено» и её поступком, итог списка такие шаги считает. За двойником — красный, как всякое утверждение. */
export class Strayed extends Failed {}
/** Внешний мир не дал проверить один шаг: what — чего не дали, словом и подробностью («история: ClickHouse не ответил»). Шаг «не проверен», проверка идёт
 *  дальше — остальное она обязана пройти; список зовёт такую проверку непроверенной и предупреждает (verdict, steps.mjs). В коробке этот мир свой — красный;
 *  real — часть мира, которая и в коробке настоящая: ядро ОС. */
export class Unproven extends Failed {
  constructor(words, what, { real = false } = {}) {
    super(words);
    this.real = real;
    this.cause = `${ENVIRONMENT} (${what})`;
  }
}
/** Слова причины красного шага — их ставит обвязка по тому, что видит сама: конец хода, журнал машины, своё упавшее утверждение.
 *  «Проверка» или «продукт» — вердикт разбора: упавшее утверждение бывает и тем, и другим. */
export const REFUSED = "модель отказала", PROVIDER = "провайдер", ASSERTED = "утверждение";
/** Этими ответами провайдер говорит «запрос негоден»: виноват не он, а тот, кто запрос собрал, — у чужого протокола это наш переводчик. */
const OURS = [400, 413, 422];
/** История флота не ответила: её сервер лёг или не дождались ответа. Запрос, который сервер принял и отверг (4xx, «Code: …»), и
 *  неподключённая база — не окружение. Не о ней — null. */
const historyDown = (why) =>
  /\banalytics_unavailable\b|ClickHouse ответил 5\d\d/.test(why) && !/ClickHouse ответил 4\d\d|\bCode: \d+|не подключена/.test(why) ? (/ClickHouse ответил \d+/.exec(why)?.[0] ?? "ClickHouse не ответил") : null;
/** Отказы, которые показал экран, — все до одного о том, что история флота не ответила за предел служб. Слова — таблицы договора (SAY, protocol/src/refusals.ts) и среды
 *  Cloudflare; переменятся — раздел станет красным, а не зелёным. */
export const slowHistory = (shown) => shown.length > 0 && shown.every((s) => /Аналитика недоступна: The operation was aborted due to timeout\b/.test(s));
/** Запрос проверки оборвался по дороге: соединение сброшено, закрыто другой стороной или не встало за срок. Код называет отказ провода
 *  (protocol/src/client.ts). Отказ в соединении, ненайденное имя и негодный сертификат — не дорога, а наш адрес: по ним слова нет — null. */
const wireDown = (why) => /\boffline fetch failed: .*?\b(ECONNRESET|EPIPE|ETIMEDOUT|EAI_AGAIN|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT)\b/.exec(why)?.[1] ?? null;
const STOP = Symbol("первый красный шаг останавливает проверку");
const OVER = Symbol("бюджет вышел");
const realClock = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) };
/** Значение одной строкой, не длиннее n знаков, — для слов причины. */
export const short = (v, n = 140) => String(typeof v === "string" ? v : JSON.stringify(v)).replace(/\s+/g, " ").slice(0, n);
/** Начало ответа модели — строкой для причины. */
const quoteOf = (text) => (text ? `ответ модели: «${text.replace(/\s+/g, " ").slice(0, 300)}»` : "ответ модели: текста нет");
/** Текст ответа модели в записях разговора: текстовые части записей ответа основного разговора. */
export const textOf = (records) => records.filter((r) => r.kind === "out" && !r.under).flatMap((r) => r.parts).filter((p) => p.t === "text").map((p) => p.text).join("\n");
/** Вызовы инструментов в записях разговора: части call записей ответа; tool — только этого инструмента (имя у харнеса). */
export const callsOf = (records, tool) => records.filter((r) => r.kind === "out").flatMap((r) => r.parts).filter((p) => p.t === "call" && (!tool || p.tool === tool));
/** Результат вызова инструмента по номеру вызова: запись tool. */
export const resultOf = (records, id) => records.find((r) => r.kind === "tool" && r.id === id);
/** Свой вызов в записях — последний, который подошёл; what — чего просили. Нет его, потому что ход встал на отказе раньше, — красный с шагом сценария и словом
 *  отказа; иначе модель его не сделала — её поступок, и названо, что она сделала вместо. */
export function callOf(records, what, fits) {
  const calls = callsOf(records), call = calls.findLast(fits);
  if (call) return call;
  const no = refusedStep(records);
  if (no) throw new Failed(`шаг ${no.k} отказан: ${no.text.split("\n")[0].slice(0, 160)} — вызова ${what} после него нет`);
  throw new Strayed(`вызова ${what} нет · вызвано: ${calls.map((c) => c.tool).join(", ") || "ничего"} · ${quoteOf(textOf(records))}`);
}
/** Что вернул последний вызов инструмента, чьё имя кончается на tool и чей вход подошёл: сам вызов, текст результата и был ли это отказ. */
export function answerOf(records, tool, fits = () => true) {
  const call = callOf(records, tool, (c) => c.tool.endsWith(tool) && fits(c.input));
  const res = resultOf(records, call.id);
  return { call, text: res?.text ?? "", refused: !!res?.error };
}

/** Последний отказанный вызов разговора: k — какой он по счёту вызов своего хода (шаг сценария), text — слова отказа. */
function refusedStep(records) {
  let k = 0, found = null;
  for (const r of records) {
    if (r.under) continue;
    if (r.kind === "in") k = 0;
    else if (r.kind === "out") for (const p of r.parts) if (p.t === "call") {
      k++;
      const res = resultOf(records, p.id);
      if (res?.error) found = { k, text: String(res.text ?? "") };
    }
  }
  return found;
}
/** Обвязка одной проверки. o: title — название; transport — провод общего клиента; clock — часы; budgetMs; lane — дорожка; part — часть (SB2_PART);
 *  tag — метка; machine, second — машины; base и key — адрес флота и пропуск устройства (серверу инструментов, странице); seat — { key, model } пробных сессий; away — человек проверки не на связи: без соединения картины;
 *  out — куда печатать строки; journal — куда отдать строку шага; leave — куда отдать дело красного шага (по умолчанию — файл рядом со снимками). */
export function kit(o) {
  const clock = o.clock ?? realClock;
  const out = o.out ?? ((l) => console.log(l));
  const journal = o.journal ?? (() => {});
  const leave = o.leave ?? ((c) => fs.writeFileSync(path.join(shots(), `case-${c.tag}.json`), sealed(JSON.stringify(c, null, 1))));
  const tag = mark(o.tag ?? newTag()); // негодная метка — отказ до первого шага
  const lane = o.lane ?? QUIET;
  const budgetMs = o.budgetMs ?? BUDGET_MS;
  const deadline = clock.now() + budgetMs;
  const slug = String(o.slug ?? "check").replace(/[^a-z0-9-]/gi, "").slice(0, 12) || "check";
  let picture = emptyPicture, link = null, linkWhy = null, frames = 0;
  let ok = 0, bad = 0, current = null, over = false, stopped = false;
  let stepAt = clock.now(), fallen = null; // начало идущего шага; первый красный шаг — для дела
  const calls = []; // запросы идущего шага: по их trace шаг находится в журналах частей
  const mine = []; // свои сессии — для дела
  const waiters = new Set();
  const cleanups = [];
  let outside; // бюджет вышел, когда проверка стояла не в ожидании обвязки
  const budget = new Promise((_, rej) => (outside = rej));
  budget.catch(() => {});

  /* --- бюджет: один таймер на проверку --- */
  const asked = []; // ожидания, которые идут сейчас: чего ждут и что видели последним
  const timer = clock.setTimeout(() => {
    over = true;
    // проверка стоит не в ожидании обвязки (читает своё, ждёт страницу): красный называет её последнее ожидание или шаг
    if (!waiters.size) {
      const [what, seen] = asked.length ? [asked.at(-1).what, asked.at(-1).last] : [current ? `шаг «${current}»` : "конец проверки", "проверка стояла вне ожиданий обвязки"];
      // у ожидания страницы предел — длительность от начала шага: начатое позже переживает бюджет и само себя назвать не успевает.
      // Поэтому страницы называют, где стоят: адрес, занят ли экран, открыта ли страница шага — по этому видно, чего шаг не дождался
      void whereOnPages().then((where) => outside(new Waited(what, where ? `${seen}; страница: ${where}` : seen)));
    }
    for (const w of [...waiters]) w.rej(OVER);
  }, budgetMs);
  /** Следующий сигнал: кадр картины или срок перечитывания — что раньше. */
  const signal = () => new Promise((res, rej) => {
    const done = (fn) => (v) => (waiters.delete(w), clock.clearTimeout(tick), fn(v));
    const w = { res: done(res), rej: done(rej) };
    const tick = clock.setTimeout(w.res, REREAD_MS);
    waiters.add(w);
  });
  /** Чужое ожидание (запрос флоту) — не дольше остатка бюджета. Запрос — опрос идущего ожидания (t.wait): красный называет условие ожидания
   *  и его последнее наблюдение, а запрос — следом: опрос отвечал весь шаг, и его имя одно выдавало бы себя за причину. */
  const within = (promise, what) => new Promise((res, rej) => {
    const late = () => {
      const a = asked.at(-1);
      return a ? new Waited(a.what, `${a.last ?? "ничего"}; шёл опрос — ${what}`) : new Waited(what, "ответа нет");
    };
    if (over) return rej(late());
    const w = { res() {}, rej: () => (waiters.delete(w), rej(late())) };
    waiters.add(w);
    promise.then((v) => (waiters.delete(w), res(v)), (e) => (waiters.delete(w), rej(e)));
  });

  /* --- запросы флоту --- */
  const raw = async (type, fields = {}, trace = newId("t")) => o.transport.call({ ...fields, type, id: newId("r"), trace });
  /** Запрос флоту: ответ целиком. Запрос, задевающий общее, проходит только по объявленной дорожке. */
  async function call(type, fields) {
    // имя запроса — словом или определением договора (@sb/protocol)
    if (typeof type !== "string") type = type.name;
    // папка проекта в git — поле записи проекта: состав не меняется, соединений страниц она не рвёт
    const folder = type === "project.set" && Object.keys(fields ?? {}).every((k) => k === "project" || k === "repo");
    if (SHAKES.has(type) && !folder && lane !== ALONE) throw new Error(`запрос ${type} трясёт флот: объявите проверке дорожку «${ALONE}» в списке`);
    // запрос записан до ответа: в деле виден и тот, что не ответил
    const c = { type, trace: newId("t"), at: clock.now() };
    calls.push(c);
    const r = await within(raw(type, fields, c.trace), `ответ на ${type}`);
    Object.assign(c, { ms: clock.now() - c.at, ok: r.ok, ...(r.ok ? {} : { word: r.error }) });
    return r;
  }
  /** Запрос флоту: результат или отказ словом. */
  async function must(type, fields) {
    for (;;) {
      const r = await call(type, fields);
      if (r.ok) return r.result;
      // «не на связи» — адресат запроса не получил: повтор ничего не задваивает. Тем же словом offline платформа отвечает запросу,
      // который машина уже получила, а связь оборвалась до ответа («ушёл со связи», «подключился заново»): исполнен ли он, неизвестно —
      // такой запрос обвязка не повторяет, отказ уходит шагу
      const machine = r.error === "offline" && /не на связи$/.test(r.why ?? "") && typeof fields?.to === "string" ? machineOf(fields.to) : null;
      if (!machine) throw new Refused(typeof type === "string" ? type : type.name, r.error, r.why);
      // связь машины с флотом оборвалась: адресат запроса не получил. Машина переподключается сама — ждём её связь в картине флота
      // и шлём запрос заново; не вернулась — красный называет это ожидание
      // кто из двоих не на связи, называет причина отказа: запрос машине исполняет её Host либо Keeper, и адрес этого не говорит
      const part = String(r.why).startsWith("Keeper") ? "keeper" : "online";
      await wait(`${r.why ?? "адресат не на связи"}: связь в картине флота`, async () => (await machineRow(machine))?.[part]);
    }
  }
  /** Строка машины в картине флота; человек проверки не на связи — запросом. */
  const machineRow = async (name) => {
    if (link) return picture.machines[name];
    const r = await call("fleet.list", { machine: name });
    if (!r.ok) throw new Refused("fleet.list", r.error, r.why);
    return r.result.machines.find((m) => m.name === name);
  };

  /** Запрос мимо флота (сервер инструментов, хранилище по ссылке, двойник службы): тот же fetch, предел — остаток бюджета. */
  const get = (url, init) => within((o.fetch ?? fetch)(url, init), `ответ ${String(url).split("?")[0]}`);
  /** Файл в хранилище флота по хэшу содержимого: запись { name, hash, size } для поля files сообщения. */
  async function put(name, bytes) {
    const hash = crypto.createHash("sha256").update(bytes).digest("hex");
    const link = (await must("files.put", { files: [{ hash, size: bytes.length }] })).upload[hash];
    // ссылки нет — такое содержимое в хранилище уже лежит
    if (link) {
      const r = await get(link, { method: "PUT", body: bytes });
      if (!r.ok) throw new Error(`загрузка ${name}: HTTP ${r.status}`);
    }
    return { name, hash, size: bytes.length };
  }

  /* --- ожидание --- */
  /** Ждать, пока read вернёт значение. Перечитывается на каждом кадре картины и по сроку перечитывания; предел — бюджет проверки.
   *  read бросил — это отказ, а не «ещё нет»: шаг красный сразу. seen — что сказать в «видел».
   *  Состояние страницы ждут так же — чтением без своего ожидания: () => card.isVisible(), () => rows.count(), () => page.evaluate(…).
   *  Ожидания Playwright (waitFor…, expect) в проверке нет: у него нет имени, и красный не называет, чего страница не показала (гейт, правило 10). */
  async function wait(what, read, seen) {
    const me = { what, last: undefined };
    asked.push(me);
    try {
      for (;;) {
        if (over) throw new Waited(what, me.last);
        const at = frames;
        const v = await read();
        if (v) return v;
        me.last = seen ? seen() : (v ?? false) === false ? "ещё нет" : short(v, 160);
        // кадр пришёл, пока читали: прочитанное уже старое — перечитать сразу, а не ждать следующего сигнала
        if (frames !== at) continue;
        try {
          await signal();
        } catch (e) {
          throw e === OVER ? new Waited(what, me.last) : e;
        }
      }
    } finally {
      asked.splice(asked.indexOf(me), 1);
    }
  }

  /* --- шаг --- */
  const words = (e) => (e instanceof Waited ? `${e.message} · бюджет ${Math.round(budgetMs / 1000)} с вышел` : String(e?.message ?? e).split("\n")[0]);
  const red = (label, e) => {
    if (stopped) return;
    stopped = true;
    bad++;
    // слово причины: отказ модели назван концом хода; упавшее утверждение — оно само; всё остальное (ожидание вышло за бюджет, ход оборвала
    // ошибка, запрос проверки не дошёл до флота, флот отказал, страница бросила) — слово ставит сбор дела по журналу машины
    const cause = e instanceof Ended && e.stop === "refused" ? REFUSED : e instanceof AssertionError ? ASSERTED : null;
    fallen = { step: label, why: words(e), cause, from: stepAt, to: clock.now(), calls: calls.slice(-40) };
  };
  /** Строка красного шага — в вывод и в журнал шагов: после сбора дела, со словом причины. */
  const tell = () => {
    const { step: label, why, cause } = fallen;
    out(`✗ ${label} · ${cause} · ${why}`);
    journal({ t: fallen.to, level: "error", part: "check", module: o.title, msg: label, ok: false, cause, why: why.slice(0, 300) });
  };
  /** Шаг: зелёный — строка ✓ с заметкой и временем; красный — строка ✗ с причиной, и проверка дальше не идёт. */
  async function step(label, fn) {
    if (stopped) throw STOP;
    if (over) throw new Waited(`шаг «${label}»`, "бюджет вышел до шага");
    const t0 = (stepAt = clock.now());
    current = label;
    calls.length = 0;
    // ожидания страницы — без своих чисел: предел каждого — остаток бюджета на начало шага; предел стоит на всём окне: его наследуют и вкладки, открытые проверкой
    for (const p of pages) (p.context().setDefaultTimeout(left()), p.context().setDefaultNavigationTimeout(left()));
    try {
      let open;
      const note = await Promise.resolve(fn()).catch((e) => {
        // модель — двойник только в коробке
        if (!(e instanceof Strayed || e instanceof Unproven) || ((o.lacks ?? lacks)("mind") && !e.real)) throw e;
        open = e instanceof Strayed ? { strayed: e.message.slice(0, 300) } : { unproven: true, cause: e.cause, why: e.message.slice(0, 300) };
        return `не проверено: ${open.cause ? `${open.cause} · ` : ""}${e.message}`;
      });
      // бюджет вышел, пока шаг стоял вне ожиданий обвязки: его красная строка уже напечатана
      if (stopped) throw STOP;
      const ms = clock.now() - t0;
      ok++;
      out(`✓ ${label}${note ? ` · ${note}` : ""} · ${ms} мс`);
      journal({ t: clock.now(), level: "info", part: "check", module: o.title, msg: label, ok: true, ms, ...open });
    } catch (e) {
      if (e === STOP) throw e;
      red(label, e);
      throw STOP;
    } finally {
      current = null;
    }
  }
  const skip = async () => {};
  /** Шаги части проверки: идут, когда часть не названа или названа одна из этих. */
  const only = (...parts) => (!o.part || parts.includes(o.part) ? step : skip);

  /* --- свои ресурсы --- */
  /** Убрать за собой при любом исходе: fn(raw) зовёт флот мимо бюджета — он к уборке уже мог выйти. */
  const defer = (what, fn) => cleanups.push({ what, fn });
  /** Запуск скрипта на машине до его конца: fields — поля shell.run (script, shell, cwd…). Запуск дольше ответа — дожидается; ответ — запись запуска. */
  async function shell(machine, fields) {
    let r = await must("shell.run", { to: "@" + machine, wait: 30, ...fields });
    while (r.state === "running") r = await must("shell.wait", { to: "@" + machine, run: r.run, wait: 30 });
    return r;
  }
  /** Скрипт node на машине: что напечатал. */
  async function node(machine, code) {
    const r = await shell(machine, { shell: "node", script: `import fs from "node:fs";import os from "node:os";${code}` });
    if (r.state !== "done") throw new Error(`скрипт на ${machine}: ${r.state} ${String(r.out ?? "").trim().slice(-200)}`);
    return String(r.out ?? "");
  }
  // час запаса — на часы машины, идущие не вровень с часами проверки
  const began = clock.now() - 3_600_000;
  /** Строки журнала машины, новые первыми; о своей сессии — session, её машину называет позывной. Старше самой проверки ей ничего не нужно, а без
   *  начала (since) машина читает файлы за все дни: под полным списком ответ шёл до 25 с (23 дек. 2026). */
  const journalOf = async ({ session, machine = session ? session.slice(session.indexOf("@") + 1) : o.machine, ...q } = {}) => (await must("machine.journal", { to: "@" + machine, since: began, limit: 200, ...(session ? { session } : {}), ...q })).lines;
  /** Правка ключей флота act дошла до посредников машин: каждый перечитал лестницу — строка ladder.read новее прежней. Без этого барьера следующий
   *  вызов сессии успевает уйти по прежней лестнице. Ответ — ответ act. */
  async function reread(act, machines = [o.machine]) {
    const last = async (machine, since) => Math.max(0, ...(await journalOf({ machine, ...(since ? { since } : {}) })).filter((l) => l.msg === "ladder.read").map((l) => l.t));
    const was = await Promise.all(machines.map((m) => last(m))), r = await act();
    await wait("посредники машин перечитали лестницу", async () => (await Promise.all(machines.map((m, i) => last(m, was[i] && was[i] + 1)))).every((x, i) => x > was[i]), () => `строки ladder.read новее ${was} нет`);
    return r;
  }
  /** Память, вставшую во ввод, модель этого хода назвала меткой mark. Не назвала — судит журнал: Host пишет строку «attach» с местом последней записи
   *  разговора в миг, когда ход взял вложение. Отдал до конца хода — модель её видела и не назвала; позже или не отдал — красный. */
  async function saw(s, reply, mark) {
    if (reply.has(mark)) return;
    const at = Math.max(-1, ...(await journalOf({ session: s.callsign })).filter((l) => l.msg === "attach" && l.name === "memory").map((l) => l.seq));
    if (at >= reply.records[0].seq - 1 && at < reply.end.seq) reply.named(mark);
    throw new Failed(`память с «${mark}» ${at < reply.records[0].seq - 1 ? "этому ходу не отдана" : "отдана после хода"} · ${reply.quote}`);
  }
  /** Ворота: команда сценария стоит, пока проверка их не откроет. command(word) — текст команды: ждёт ворота и печатает слово;
   *  ею проверка держит и ход (hold), и фоновую команду, и ход чужой задачи. dir — папка на машине, где встанет файл ворот. Команда — node: её понимает
   *  оболочка любого харнеса. Предел в ней виден: без него модель команду другой сессии не передала (23 дек. 2026). Настоящей модели — 90 с: команду длиннее
   *  пары минут Claude уводит в фон, как велит промпт машины (28 дек. 2026: дочь — 38 раз из 40); ворота стоят до 50 с. Двойнику — больше бюджета проверки. */
  function gate(machine, dir) {
    const id = newId("g"), file = `${dir}/gate-${id}`;
    return { id, command: (word = "отпущено") => `node -e "const fs=require('fs');const end=Date.now()+${(o.lacks ?? lacks)("mind") ? 600 : 90}*1000;(function w(){fs.existsSync('${file}')?console.log('${word}'):Date.now()<end&&setTimeout(w,200)})()"`, open: () => node(machine, `fs.writeFileSync(${JSON.stringify(file)}, "")`) };
  }
  const dirs = new Map();
  /** Своя папка на машине — во временной папке машины под её настоящим именем (на Windows os.tmpdir() бывает коротким: RUNNER~1). */
  async function tmp(machine = o.machine) {
    if (!dirs.has(machine)) {
      const r = await shell(machine, { shell: "node", script: `import fs from "node:fs";import os from "node:os";process.stdout.write(fs.realpathSync.native(os.tmpdir()))` });
      const base = String(r.out ?? "").trim().replaceAll("\\", "/");
      // пустой ответ собрал бы папку от корня диска: сессия работала бы не там, а шаг ждал бы её файл весь бюджет
      if (r.state !== "done" || !base) throw new Error(`временная папка ${machine} не названа: запуск ${r.run} — ${r.state}, код ${r.code ?? "нет"}, вывод ${base ? base.slice(-200) : "пуст"}`);
      dirs.set(machine, `${base}/sb2-${slug}-${tag}`);
    }
    return dirs.get(machine);
  }
  let seat = o.seat;
  /** Провайдер и модель пробных сессий: SB2_KEY и SB2_MODEL; модель не названа — первая из каталога провайдера. Провайдер не назван —
   *  отказ до первого хода: угаданный провайдер ставил первой модель картинок, и ход падал отказом провайдера (дев-флот 17 дек.). */
  async function doc() {
    if (!seat?.key) throw new Failed("провайдер пробных сессий не назван: задайте SB2_KEY и SB2_MODEL, например SB2_KEY=claude SB2_MODEL=claude-opus-5-5");
    if (!seat.model) seat = { key: seat.key, model: (await must("keys.models", { name: seat.key })).models[0].id };
    return seat;
  }
  const rowOf = async (cs) => {
    if (link) return picture.sessions[cs];
    // человек проверки не на связи: картины нет — строка читается запросом
    return (await must("fleet.list", { machine: cs.slice(cs.indexOf("@") + 1), full: true })).sessions.find((s) => s.callsign === cs);
  };

  /** Итог хода: records — записи хода, end — запись конца хода. has(mark) — есть ли в ответе модели метка: своя случайная метка проверки
   *  (без mark — метка проверки t.tag), без учёта регистра и окружающих слов; искать слово целиком («сервер» + метка) незачем — метка уникальна.
   *  named(mark) — метку модель назвала; не назвала — её поступок: дошло ли до неё сказанное, проверка узнаёт раньше — по записям и журналу.
   *  scripted — текст ответа как есть: только за двойником модели, он исполняет сценарий буквально; на настоящей модели — ошибка.
   *  quote — начало ответа строкой для причины отказа шага: «что модель сказала вместо метки»; решений по нему проверка не принимает.
   *  Другого пути к тексту ответа у проверки нет: его не пускает и правило сборки (tools/gate/gate.mjs). */
  function reply(records) {
    const text = textOf(records.slice(0, -1));
    return {
      records, end: records.at(-1),
      has: (mark = tag) => said(text, mark),
      named: (mark = tag) => { if (!said(text, mark)) throw new Strayed(`«${mark}» модель не назвала · ${quoteOf(text)}`); },
      quote: quoteOf(text),
      get scripted() {
        if (!(o.lacks ?? lacks)("mind")) throw new Error("текст ответа настоящей модели проверка не читает: метка — has(), итог инструмента — запись результата в ленте");
        return text;
      },
    };
  }

  /** Своя сессия: имя с меткой проверки, папка — своя; уборка — обвязки. spec — поля документа сессии и:
   *  machine; prompt — первая задача; source — открыть с прошлым другого разговора (копия, перенос, точка архива); place — место в дереве. */
  async function session(spec = {}) {
    const { machine = o.machine, name = slug, cwd: given, prompt, source, place, ...extra } = spec;
    const full = `${name}-${tag}`;
    const cwd = given ?? `${await tmp(machine)}/${full}`;
    const more = { ...(prompt ? { prompt } : {}), ...(source ? { source } : {}), ...(place ? { place } : {}) };
    const seated = extra.key && extra.model ? {} : await doc();
    // сессия встаёт в проект проверок, на каком бы ключе ни открылась: аккаунт дают только сессии проекта, а проверка переводит её на аккаунт и после открытия
    const r = await must("session.open", { to: "@" + machine, spec: { name: full, cwd, ...seated, project: LIVE_PROJECT, ...extra }, mkdir: true, ...more });
    const s = own(r.callsign, cwd);
    // сессия готова: свободна; с первой задачей — кончился её первый ход, его итог — в first
    if (prompt) s.first = await s.ended();
    else await s.idle();
    return s;
  }
  /** Сессия, которую проверка завела не запросом session.open (копия из архива, дочь своей сессии), — тоже своя: уборка — обвязки. */
  function own(cs, cwd) {
    defer(`сессия ${cs}`, (go) => go("session.remove", { to: cs }));
    mine.push(cs);
    return handle(cs, cwd);
  }
  /** Сессия, которую уберут без обвязки: она уйдёт вместе со своим компьютером. */
  function handle(cs, cwd) {
    const machine = cs.slice(cs.indexOf("@") + 1);
    let seen = "строки сессии нет";
    const row = async () => {
      const x = await rowOf(cs);
      if (x?.state === "failed") throw new Error(`${cs}: сессия упала — ${x.error ?? "причина не названа"}`);
      return x;
    };
    /** Записи разговора сессии с начала — хвостом файла разговора её машины: обвязка читает как зритель и сразу уходит, история флота ей не нужна.
     *  Отметки отката и очистки применены правилом договора. Хвоста у машины уже нет (разговор старше суток) — записи из истории флота. */
    const records = async () => {
      const r = await must("session.watch", { to: cs, after: 0 });
      return visible(r.gap ? (await must("session.history", { to: cs, limit: 200 })).records : (r.events ?? []).filter(isRecord));
    };
    /** Итог хода за своим сообщением: записи хода, запись конца хода и ответ. find — где среди записей это сообщение; нет find — первый итог в разговоре.
     *  Ход кончился отказом модели или ошибкой — шаг красный сразу, со словами записи конца хода; fails: true — проверка сама ждёт такой конец и читает его. */
    const endOf = (find, { fails = false } = {}) => wait(`итог хода ${cs}`, async () => {
      const x = await row();
      seen = `строка сессии — ${x?.state ?? "нет"}${x?.wait ? `, годных аккаунтов Claude нет до ${new Date(x.wait).toISOString()}` : ""}`;
      // ход идёт: конца хода среди записей ещё нет — разговор не читаем
      if (x?.state === "busy" || x?.state === "starting") return undefined;
      const all = await records();
      const at = find ? find(all) : -1;
      if (find && at < 0) return void (seen += ", сообщения среди записей ещё нет");
      const after = all.slice(at + 1);
      const end = after.findIndex((r) => r.kind === "end");
      if (end < 0) return void (seen += `, последняя запись — ${after.at(-1)?.kind ?? "своё сообщение"}`);
      if (!fails && (after[end].stop === "refused" || after[end].stop === "error")) throw new Ended(cs, after[end]);
      return reply(after.slice(0, end + 1));
    }, () => seen);
    /** Итог хода за сообщением с номером uuid (без uuid — первый итог в разговоре). */
    const ended = (uuid, how) => endOf(uuid ? (all) => all.findIndex((r) => r.kind === "in" && r.id === uuid) : undefined, how);
    /** Итог хода за сообщением, которое ушло не через обвязку (его отправила страница): последнее входящее с этим текстом. */
    const after = (text, how) => endOf((all) => all.findLastIndex((r) => r.kind === "in" && r.text.includes(text)), how);
    /** Ход за сообщением uuid кончился отказом модели или ошибкой: ждать в нём шага, вызова или вопроса больше нечего — шаг красный сразу,
     *  со словами записи конца хода. Зовётся из ожиданий посреди хода; ход идёт или кончен обычно — молчит. */
    const alive = async (uuid, all) => {
      all ??= await records();
      const at = all.findIndex((r) => r.kind === "in" && r.id === uuid);
      const end = at < 0 ? undefined : all.slice(at + 1).find((r) => r.kind === "end");
      if (end && (end.stop === "refused" || end.stop === "error")) throw new Ended(cs, end);
    };
    const send = async (text, more) => {
      const sent = await must("message", { to: cs, text, ...more });
      if (!sent.uuid) throw new Error(`message: номера сообщения нет — ${JSON.stringify(sent).slice(0, 120)}`);
      return sent.uuid;
    };
    const s = {
      callsign: cs, machine, cwd, row,
      /** Сессия свободна. */
      idle: () => wait(`${cs} свободна`, async () => (await row())?.state === "idle", () => seen),
      /** Записи разговора сессии с начала, по порядку мест. */
      records,
      /** История флота, догнавшая разговор: ответ session.history, когда в ней уже есть запись на месте seq. Записи и строки журнала машина
       *  отправляет одной досылкой: беды до этой записи в ответе тоже есть. Нужен ClickHouse. */
      history(seq, limit = 200) {
        let last = 0;
        return wait(`запись ${seq} разговора ${cs} в истории флота`, async () => {
          const h = await must("session.history", { to: cs, limit });
          last = h.records.at(-1)?.seq ?? 0;
          return last >= seq && h;
        }, () => `последняя запись в истории — ${last || "нет"}`);
      },
      /** Процесс программы сессии — по записи его держателя на машине, а не по словам команды: слово claude есть и у чужих процессов. who — программа,
       *  номер и время запуска: тот же процесс — те же слова; записи нет — who так и говорит, а pid нет. */
      async proc() {
        const { serial } = await row();
        // bash, а не Node: в отдельном месте Node на пути нет. Ключ держателя с машины не уходит
        const { code, out } = await shell(machine, { shell: "bash", script: `f="\${SB_HOME:-\${USERPROFILE:-$HOME}/.switchboard2/${o.fleet}}/procs/${PROC_FILES.record.replace("{id}", serial)}"; if [ -f "$f" ]; then sed -E 's/"key": *"[^"]*"/"key":""/' "$f"; fi` });
        if (code) throw new Failed(`запись о процессе ${cs} не прочитана: ${short(out)}`);
        if (!out) return { who: "процесса нет" };
        const { pid, start, programs } = JSON.parse(out);
        return { pid, who: `${programs.filter((p) => p.name !== "holder").map((p) => `${p.name} ${p.version}`).join(", ")}, процесс ${pid}, запущен ${new Date(start).toISOString()}` };
      },
      /** Содержимое файла папки сессии глазами машины; файла нет — пустая строка. */
      file: (name) => node(machine, `const p=${JSON.stringify(cwd + "/" + name)};process.stdout.write(fs.existsSync(p)?fs.readFileSync(p,"utf8"):"")`),
      /** Сообщение без ожидания: номер сообщения. */
      send,
      /** Ход: сообщение и итог именно этого хода. more — поля сообщения; how — { fails: true }: ход может кончиться отказом или ошибкой. */
      turn: async (text, more, how) => ended(await send(text, more), how),
      /** Ход с одним вызовом, от которого проверка ждёт отказ: слова отказа из записи результата этого вызова. Вызов прошёл — красный.
       *  Ожидаемый отказ читается из записи результата; конца хода проверка не ждёт: что настоящая модель делает после отказа
       *  (кончает ход, зовёт другое, задаёт вопрос человеку), её не касается. Ход останавливает сама обвязка — остановкой сессии,
       *  она годна и свободной, и занятой, и ждущей ответа; затем сессия поднята и свободна, как после обычного хода. */
      async refusal(step) {
        const uuid = await send(script(step, say("отказано"))), name = (step.as ?? step).tool;
        const res = await wait(`запись результата ${name} у ${cs}`, async () => {
          seen = `строка сессии — ${(await row())?.state ?? "нет"}`;
          const all = await records();
          const at = all.findIndex((r) => r.kind === "in" && r.id === uuid);
          if (at < 0) return void (seen += ", сообщения среди записей ещё нет");
          const after = all.slice(at + 1);
          const call = callsOf(after, name)[0];
          const got = call && resultOf(after, call.id);
          if (got) return got;
          // ход кончился, а вызова в нём нет: ждать нечего — причину называет запись конца хода
          const end = after.find((r) => r.kind === "end");
          if (end && (end.stop === "refused" || end.stop === "error")) throw new Ended(cs, end);
          if (end) callOf(after, name, () => false);
          seen += `, ${call ? "вызов сделан, записи результата ещё нет" : "вызова ещё нет"}`;
        }, () => seen);
        await must("session.stop", { to: cs });
        await wait(`${cs} остановлена`, async () => (await row())?.state === "stopped", () => seen);
        await must("session.start", { to: cs });
        await s.idle();
        if (!res.error) throw new Failed(`${name} не отказан: ${String(res.text ?? "").slice(0, 200)}`);
        return String(res.text ?? "");
      },
      ended, after, alive,
      /** «Посреди хода»: ход стоит на первом шаге сценария, пока проверка его не отпустит; then — шаги после (по умолчанию ответ «готово»).
       *  Ответ — still(): ход ещё идёт, иначе красный сразу: модель вправе кончить его, не дождавшись команды; release(): отпустить идущий ход и
       *  дождаться его итога; open() — только открыть ворота: тому, кто ход уже оборвал. */
      async hold(...then) {
        const g = gate(machine, cwd);
        const uuid = await send(script(TOOLS.command(g.command()), ...(then.length ? then : [say("готово")])));
        /** Конец хода, который проверка держит. Кончен обычно, а результата команды нет — модель её не дождалась: её поступок. Вышла сама команда или ход
         *  оборван — не модель. */
        const over = (all) => {
          const turn = all.slice(all.findIndex((r) => r.kind === "in" && r.id === uuid) + 1), end = turn.find((r) => r.kind === "end");
          if (!end) return;
          const mine = callsOf(turn).find((c) => JSON.stringify(c.input).includes(g.id)), res = mine && resultOf(turn, mine.id);
          const why = `ход ${cs} кончился раньше, чем проверка его отпустила: «${String(end.text ?? end.stop).slice(0, 80)}»`;
          throw end.stop === "done" && !String(res?.text ?? "").includes("отпущено") ? new Strayed(why) : new Failed(why);
        };
        await wait(`${cs} стоит на шаге сценария`, async () => {
          const x = await row();
          seen = `строка сессии — ${x?.state ?? "нет"}`;
          const all = await records();
          const at = all.findIndex((r) => r.kind === "in" && r.id === uuid);
          if (at >= 0 && JSON.stringify(all.slice(at + 1).filter((r) => r.kind === "out")).includes(g.id)) return true;
          // ход кончился ошибкой, не дойдя до шага: ждать его весь бюджет незачем
          await alive(uuid, all);
          if (at >= 0) over(all);
        }, () => seen);
        // gate — номер ворот: по нему проверка находит вызов той команды, которую держала, среди других вызовов хода
        const still = async () => over(await records());
        return { uuid, gate: g.id, still, open: g.open, release: async (how) => (await still(), await g.open(), ended(uuid, how)) };
      },
      /** Ход, который оставил после себя фоновую команду: она стоит на воротах, open их открывает; call — её вызов. Просили в фоне, а модель запустила
       *  обычной — её поступок: ход отпускают сразу и просят ещё раз (31 дек. 2026: Haiku сочла команду короткой, и проверка ждала работу весь бюджет). */
      async behind(word = "запустила") {
        for (let left = 2; left; left--) {
          const g = gate(machine, cwd), step = TOOLS.background(g.command()), uuid = await send(script(step, say(word)));
          const call = await wait(`фоновая команда у ${cs}`, async () => {
            const all = await records(), at = all.findIndex((r) => r.kind === "in" && r.id === uuid), turn = all.slice(at + 1), own = (c) => JSON.stringify(c.input).includes(g.id);
            // сообщение ещё в очереди: конец хода в записях — прошлого
            if (at < 0) return void (seen = "сообщения среди записей ещё нет");
            await alive(uuid, all);
            return callsOf(turn).find(own) ?? (turn.some((r) => r.kind === "end") && callOf(turn, "фоновой команды", own));
          }, () => seen);
          if (!step.fields.run_in_background || call.input.background) return (await ended(uuid), { call, open: g.open });
          await g.open();
          await ended(uuid);
        }
        throw new Strayed("команда дважды запущена не в фоне");
      },
      /** Ход, чью правку файлов проверка потом откатывает: вызовы then идут, только когда снимок файлов к этому сообщению сделан. Claude Code
       *  снимает файлы в начале хода и модель не ждёт: двойник отвечает за десятки миллисекунд, и правка попадала в снимок — возвращать было
       *  нечего (CI 22 дек.). Сигнал — показ отката: до снимка он называет причину, почему файлы не вернуть. Ответ — номер сообщения. */
      async edit(...then) {
        const h = await s.hold(...then);
        let why = "";
        await wait(`снимок файлов к сообщению хода ${cs}`, async () => {
          const r = await call("session.rewind", { to: cs, upto: h.uuid, files: true, dry: true });
          // модель уже отвечает, а самого сообщения харнес в файл разговора ещё не дописал: это «ещё нет», а не отказ
          if (!r.ok && r.error !== "not_found") throw new Error(`показ отката: ${r.error} ${r.why ?? ""}`);
          return !(why = r.ok ? (r.result.nofiles ?? "") : (r.why ?? r.error));
        }, () => `показ отката: ${why}`);
        await h.release();
        return h.uuid;
      },
    };
    return s;
  }

  /* --- страница --- */
  const pages = [], pageErrors = [], profiles = [];
  let browser = null, shotDir = null;
  const left = () => Math.max(1, deadline - clock.now() - PAGE_EDGE_MS);
  /** Где стоят страницы проверки — для красной строки бюджета. Страница, которая не отвечает, так и названа; предел ответа — запас страницы. */
  const whereOnPages = async () => (await Promise.all(pages.map((p) => p.locator("html").evaluate(() => {
    const busy = document.querySelector(".screen")?.getAttribute("aria-busy");
    const head = document.querySelector("[data-step] h1, [data-step] h2, h1")?.textContent?.trim() ?? "";
    return `${location.hash || "#"} · экран ${busy === "true" ? "занят чтениями" : busy === "false" ? "свободен" : "не собран"}${document.querySelector("[data-step]") ? " · открыта страница шага" : ""}${head ? ` · «${head.slice(0, 60)}»` : ""}`;
  }, undefined, { timeout: PAGE_EDGE_MS }).catch(() => "не отвечает")))).join(" | ");
  /** Папка снимков проверки. */
  const shots = () => (shotDir ??= (fs.mkdirSync(path.join(root, "dist", "live", slug), { recursive: true }), path.join(root, "dist", "live", slug)));
  /** Страница флота в браузере: своё устройство по приглашению, вход принят. У ожиданий страницы своих чисел нет: предел — остаток бюджета.
   *  Ошибка страницы — красный в конце проверки; console: true — ошибкой считается и строка error консоли.
   *  profile: true — свой браузер настоящего Chrome с профилем на диске: подписка на уведомления живёт только в таком —
   *  у окна без профиля службы пушей нет, у сборки Chromium нет её ключей. Профиль — временная папка Playwright, она уходит с закрытием.
   *  На Windows настоящий Chrome на свежем профиле — отказ входа в систему (см. launchBrowser).
   *  Остальные поля — поля окна браузера (colorScheme, permissions, acceptDownloads…). */
  async function page({ width = 1440, height = 900, console: logs = false, profile = false, ...context } = {}) {
    const me = await must("whoami", {});
    const inv = await must("invite", { addr: `${slug.replaceAll("-", "")}${tag}${pages.length || ""}${me.person}` });
    defer(`приглашение ${inv.kid}`, (go) => go("revoke", { kid: inv.kid }));
    let ctx;
    if (profile) {
      ctx = await chromium.launchPersistentContext("", { channel: "chrome", viewport: { width, height }, ...context });
      profiles.push(ctx);
    } else {
      browser ??= await (o.launch ?? launchBrowser)();
      ctx = await browser.newContext({ viewport: { width, height }, ...context });
    }
    ctx.setDefaultTimeout(left());
    ctx.setDefaultNavigationTimeout(left());
    const p = ctx.pages()[0] ?? (await ctx.newPage());
    pages.push(p);
    // ошибка страницы — со своим местом: экран, на котором страница стояла, и верх стека (файл сборки, строка, столбец):
    // по ним причина находится без повтора
    p.on("pageerror", (e) => pageErrors.push(pageError(e, p.url())));
    if (logs) p.on("console", (m) => m.type() === "error" && pageErrors.push(m.text()));
    await p.goto(`${o.base}/#invite=${encodeURIComponent(inv.invite)}`);
    // вход принят: навигация приложения на месте и адрес от приглашения очищен — переход, начатый раньше, страница перебила бы своим;
    // навигация — видимая: на телефоне панель разделов слева скрыта, видна нижняя
    await wait("вход страницы принят: навигация на месте", () => p.locator("nav a:visible").first().isVisible());
    await wait("адрес страницы очищен от приглашения", () => !new URL(p.url()).hash.includes("invite="));
    return p;
  }

  /* --- соединения страницы --- */
  /** Кадр пришёл: ожидания перечитывают сразу. */
  const wake = () => (frames++, [...waiters].forEach((w) => w.res()));
  const feeds = [];
  /** Своё соединение страницы рядом с соединением картины — ещё одна открытая страница того же устройства. frames — его кадры по порядку прихода;
   *  каждый кадр будит ожидания проверки. Первый кадр — снимок картины: до него соединение флотом не принято, кадров «изменилось» оно не получит.
   *  Закрывает соединение уборка. */
  function feed() {
    const got = [];
    const l = o.transport.open("page", { onFrame: (f) => (got.push(f), wake()) });
    feeds.push(l);
    return { frames: got };
  }

  /* --- начало и конец --- */
  /** Соединение картины: первый кадр — снимок. Человеку проверки нельзя быть на связи (away) — картины нет, строки читаются запросом. */
  async function ready() {
    if (o.away) return;
    link = o.transport.open("page", { onFrame: (f) => {
      const r = applyFrame(picture, f);
      // негодный кадр картины: картина прежняя, отказ — в журнал проверки
      if (r.error) journal({ t: clock.now(), level: "error", part: "check", module: o.title, msg: "кадр картины", ok: false, why: `${r.error}: ${r.why}`.slice(0, 300) });
      picture = r.picture;
      wake();
    }, onState: (s, why) => s === "stopped" && ((linkWhy = why ?? "stopped"), wake()) });
    await wait("картина флота", () => {
      if (linkWhy) throw new Error(`соединение картины закрыто: ${linkWhy}`);
      return picture.you !== null;
    }, () => "кадра картины нет");
  }
  /** Дело красного шага — файл case-<метка>.json рядом со снимками: шаг и причина, окно времени, запросы шага с trace и исходом, свои сессии
   *  (строка и хвост разговора), где стояли страницы. Собирается до уборки: сессии ещё есть. Чтения флота — за один предел. */
  async function leaveCase() {
    /** Последний отказ инструмента в разговоре своей сессии за время шага: имя инструмента и первая строка отказа. */
    const refusal = (cs, all) => {
      const no = all.findLast((r) => r.kind === "tool" && r.error && !r.under && r.at >= fallen.from);
      return no && `отказ инструмента у ${cs}: ${callsOf(all).find((c) => c.id === no.id)?.tool ?? "инструмент"} — ${String(no.text ?? "").split("\n")[0].slice(0, 160)}`;
    };
    const tail = (all) => all.filter(isRecord).slice(-8).map((r) => ({ seq: r.seq, kind: r.kind, ...(r.id ? { id: r.id } : {}), text: String(r.text ?? r.why ?? textOf([r])).slice(0, 160) }));
    // слово причины ещё не названо (ожидание вышло за бюджет, ход оборвала ошибка): одно чтение журнала машины на свою сессию —
    // строки вызовов модели, которым провайдер отказал (5xx и 4xx, кроме лимита 429 и негодного токена 401 у аккаунта: их ведёт выбор
    // аккаунта; у ключа — в строке стоит key — следующего нет, и это тоже отказ провайдера),
    // и строки «годных аккаунтов нет» (account.wait) за время шага. Текст ответа ради причины не разбирается
    const codes = fallen.cause ? [] : Promise.all(mine.map(async (cs) => {
      const j = await raw("machine.journal", { to: cs.slice(cs.indexOf("@")), session: cs, level: "warn", since: fallen.from, limit: 200 });
      return j.ok ? j.result.lines.filter((l) => l.msg === "account.wait" || (l.msg === "call" && l.status >= 400 && (l.key || (l.status !== 401 && l.status !== 429)))) : [];
    }));
    const read = Promise.all([
      Promise.all(mine.map(async (cs) => {
        const h = await raw("session.watch", { to: cs, after: 0 });
        const no = h.ok && refusal(cs, (h.result.events ?? []).filter(isRecord));
        return { callsign: cs, row: (await rowOf(cs).catch(() => undefined)) ?? null, ...(h.ok ? { tail: tail(h.result.events ?? []), ...(no ? { refusal: no } : {}) } : { records: `${h.error} ${h.why ?? ""}`.trim() }) };
      })),
      whereOnPages(),
      codes,
    ]);
    let limit;
    const late = new Promise((res) => (limit = clock.setTimeout(() => res(null), CASE_MS)));
    const got = await Promise.race([read, late]).catch((e) => [[{ error: String(e?.message ?? e).split("\n")[0] }], ""]);
    clock.clearTimeout(limit);
    const [sessions, pagesAt, failed = []] = got ?? [[{ error: `чтения дела не ответили за ${CASE_MS / 1000} с` }], ""];
    const lines = failed.flat();
    const status = [...new Set(lines.filter((l) => l.msg === "call").map((l) => l.status))].sort();
    // шаг не дождался своего (не утверждение): отказ инструмента в разговоре его сессии — в причину; утверждение свой отказ называет само
    if (!fallen.cause) for (const x of sessions) if (x.refusal) fallen.why += ` · ${x.refusal}`;
    // годных аккаунтов нет — вызов до провайдера не дошёл: признак — строка account.wait журнала либо слово отказа посредника no_account
    // в причине шага; он старше ответов 5xx
    const wait = lines.find((l) => l.msg === "account.wait");
    // служба ключей не дождалась каталога моделей от провайдера: её отказ стоит в причине шага этими словами (keys.ts, CATALOG_SAY_MS).
    // Прочие слова catalog_failed и «службы не ответили» — не молчание провайдера: по ним слово не ставится
    const silent = /\bcatalog_failed каталог \S+: ([^:·—]+) не ответил за \d+ с/.exec(fallen.why);
    if (!fallen.cause && silent) fallen.cause = `${ENVIRONMENT} (каталог: ${silent[1]} не ответил)`;
    if (!fallen.cause && (wait || /\bno_account\b/.test(fallen.why))) fallen.cause = `${ENVIRONMENT} (аккаунты${wait?.why ? `: ${String(wait.why).slice(0, 80)}` : ""})`;
    const down = historyDown(fallen.why);
    if (!fallen.cause && down) fallen.cause = `${ENVIRONMENT} (история: ${down})`;
    const cut = wireDown(fallen.why);
    if (!fallen.cause && cut) fallen.cause = `${ENVIRONMENT} (сеть: ${cut})`;
    // чужой бесплатный провайдер: его отказ и пропажа модели — не о нас. Упавшее утверждение при принятых вызовах остаётся красным
    if (!fallen.cause && o.outer) {
      const gone = /\bno_model у провайдера (\S+) нет модели ([^\s;]+)/.exec(fallen.why);
      if (gone) fallen.cause = `${ENVIRONMENT} (каталог: модель ${gone[2]} исчезла из каталога ${gone[1]})`;
      else if (status.length && !status.some((c) => OURS.includes(c))) fallen.cause = `${ENVIRONMENT} (${PROVIDER}: ${status.join(", ")})`;
    }
    fallen.cause ??= status.length ? `${PROVIDER} (${status.join(", ")})` : UNKNOWN;
    leave({ check: o.title, tag, fleet: o.fleet, base: o.base, machines: [o.machine, o.second].filter(Boolean), ...fallen, sessions, pages: pagesAt });
  }

  /** Уборка: сначала сессии и прочее своё, потом папки — процессы сессий к тому времени папки отпустили. */
  async function cleanup() {
    clock.clearTimeout(timer);
    for (const l of feeds) l.close();
    // окна со своим профилем — каждое свой браузер: закрытие уносит и его временный профиль
    for (const ctx of profiles.splice(0)) await ctx.close().catch(() => {});
    await browser?.close().catch(() => {});
    // KEEP=1 — оставить своё для разбора: что осталось, названо строкой
    if (o.keep) return void (out(`оставлено для разбора: ${cleanups.map((c) => c.what).join(", ") || "ничего"}`), link?.close());
    const done = await Promise.allSettled(cleanups.splice(0).reverse().map(async (c) => {
      const r = await c.fn(raw);
      if (r && r.ok === false && r.error !== "not_found") throw new Error(`${c.what} — ${r.error} ${r.why ?? ""}`);
    }));
    for (const d of done) if (d.status === "rejected") out(`уборка не прошла: ${String(d.reason?.message ?? d.reason).split("\n")[0]}`);
    for (const [machine, dir] of dirs) {
      const r = await raw("shell.run", { to: "@" + machine, shell: "node", wait: 30, script: `import fs from "node:fs";fs.rmSync(${JSON.stringify(dir)}, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })` });
      if (!r.ok || r.result?.state !== "done") out(`уборка не прошла: папка ${dir} на ${machine} — ${r.error ?? r.result?.state ?? ""} ${String(r.why ?? r.result?.out ?? "").trim().slice(-120)}`);
    }
    link?.close();
  }

  const t = {
    title: o.title, tag, lane, fleet: o.fleet, device: o.device, machine: o.machine, second: o.second,
    /** Вторая машина для шага, который без неё не проверить: у флота одна — шаг «не проверен». Зовут первой строкой шага. */
    far() { if (!o.second) throw new Unproven("шагу нужна вторая машина", "машины: у флота одна"); return o.second; },
    base: o.base, key: o.key,
    /** Запрос серверу MCP флота пропуском проверки: результат или ошибка его словами. */
    mcp: (method, params) => mcpCall({ base: o.base, key: o.key, fetch: get }, method, params),
    call, must, fetch: get, put, wait, step, only, defer, shell, node, journal: journalOf, reread, saw, tmp, gate, session, own, handle, page, feed, shots, lacks: o.lacks ?? lacks,
    /** Картина флота на сейчас. */
    get picture() { return picture; },
  };
  /** Прогнать проверку: код выхода 0 — все шаги зелёные. */
  t.run = async (body) => {
    try {
      await Promise.race([(async () => (await ready(), await body(t)))(), budget]);
    } catch (e) {
      // красный мимо шагов: до первого шага — проверка не запустилась; бюджет вышел посреди шага — красный этот шаг
      if (e !== STOP) red(current ?? (ok + bad ? "проверка дошла до конца" : "проверка не запустилась"), e);
    }
    // страница, которая бросила ошибку, — красный, даже когда все шаги зелёные
    if (pageErrors.length) red("страница без ошибок", new Error([...new Set(pageErrors)].slice(0, 2).join(" | ").slice(0, 1200)));
    stopped = true;
    if (fallen) {
      // красный со страницей — снимок каждой страницы рядом со снимками проверки: и когда шаг упал сам, и когда бюджет вышел посреди
      // действия страницы. Страница, которая не отвечает, снимка не даёт — предел тот же, что у чтений дела
      for (const [i, p] of pages.entries()) await p.screenshot({ path: path.join(shots(), `fail-${i + 1}.png`), timeout: CASE_MS }).catch(() => {});
      await leaveCase().catch((e) => out(`  дело не записано: ${String(e?.message ?? e).split("\n")[0]}`));
      fallen.cause ??= UNKNOWN;
      tell();
    }
    await cleanup();
    return bad ? 1 : 0;
  };
  return t;
}

/** Вход проверки: node tools/fleet/live-x.mjs <флот> <устройство> <машина> [вторая машина].
 *  Название, дорожку, метку и файл журнала шагов называет список (live.mjs): SB2_CHECK, SB2_LANE, SB2_TAG, SB2_STEPS. */
export async function check(body, more = {}) {
  const [named = "test", device = "cli", machine = MACHINE, second = ""] = process.argv.slice(2), fleet = fleetName(named);
  const key = pass(fleet, device);
  const file = path.basename(process.argv[1] ?? "check").replace(/^live-|\.(mjs|ts)$/g, "");
  const steps = process.env.SB2_STEPS;
  const t = kit({
    title: process.env.SB2_CHECK ?? file, slug: file, transport: httpTransport({ base: fleetEnv.SB2_BASE, key }), base: fleetEnv.SB2_BASE, key, fleet, device, machine, second,
    lane: process.env.SB2_LANE, part: process.env.SB2_PART, tag: process.env.SB2_TAG, away: process.env.SB2_AWAY === "1", outer: process.env.SB2_OUTER === "1", keep: process.env.KEEP === "1",
    seat: { key: process.env.SB2_KEY, model: process.env.SB2_MODEL }, journal: steps ? (line) => appendSteps(steps, [line]) : undefined, ...more,
  });
  process.exit(await t.run(body));
}

