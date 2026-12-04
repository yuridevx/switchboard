// Эталоны следа красного шага: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileLines, parseLine, render, tracesOf, trail } from "./trace.mjs";

const T = 1_796_112_000_000;
const dealt = {
  check: "оповещение о сбое", step: "оповещение админу показано уведомлением", why: "ждал: уведомление с меткой проверки · видел: уведомлений с меткой нет (всего 0)", tag: "c7912c",
  fleet: "test", machines: ["devbox"], from: T, to: T + 210_000,
  calls: [{ type: "ledger.add", trace: "t0k5", at: T - 500, ms: 120, ok: true }, { type: "whoami", trace: "t9zz", at: T + 10, ms: 30, ok: false, word: "bad_key" }, { type: "message", trace: "t7aa", at: T + 20 }],
  sessions: [{ callsign: "al-c7912c@devbox", row: { state: "idle" }, tail: [{ seq: 1, kind: "in" }, { seq: 2, kind: "end" }] }],
};
const line = (t, part, msg, more = {}) => ({ t, level: "info", part, msg, ...more });

// чьё: факт 1 дек. 2026 — красный «оповещение админу показано уведомлением» (deploy 46603060134): причину назвала одна строка журнала служб
// с trace запроса проверки: «оповещение о сбое», sent 4 — пуши приняты, не дошло снаружи
test("след: строки запросов шага по trace из всех частей и строки с меткой в окне шага — по времени; чужое и вне окна не идёт", () => {
  const got = trail(dealt, [
    line(T + 400, "services", "оповещение о сбое", { level: "warn", trace: "t0k5", sent: 4 }),
    line(T - 480, "platform", "запрос объекту флота", { trace: "t0k5" }),
    line(T - 60_000, "services", "запрос", { trace: "t0k5", type: "ledger.add" }),
    line(T + 900, "host", "request", { trace: "tother", callsign: "al-c7912c@devbox" }),
    line(T + 1000, "host", "session_failed", { level: "error", trace: "tother2" }),
    line(T + 1100, "host", "request", { trace: "tother3", callsign: "чужая@devbox" }),
    line(T - 60_000, "host", "session_failed", { level: "error", trace: "tother4" }),
    line(T + 400, "services", "оповещение о сбое", { level: "warn", trace: "t0k5", sent: 4 }),
  ]);
  assert.deepEqual(got.map((l) => [l.part, l.msg, l.trace]), [
    ["services", "запрос", "t0k5"], ["platform", "запрос объекту флота", "t0k5"], ["services", "оповещение о сбое", "t0k5"],
    ["host", "request", "tother"],
  ]);
});

// чьё: код — журнал Worker'ов спрашивается запросом на trace: первыми идут запросы с отказом и без ответа
test("по каким trace спрашивать: отказ и запрос без ответа — первыми, остальные — с конца, без повторов", () => {
  assert.deepEqual(tracesOf(dealt), ["t9zz", "t7aa", "t0k5"]);
  assert.deepEqual(tracesOf(dealt, 1), ["t9zz"]);
});

// чьё: факт — wrangler dev в коробке ставит перед строкой журнала имя Worker'а
test("строка файла журнала: JSON общей формы, с именем части перед ним; прочее — не строка журнала", () => {
  assert.equal(parseLine('[sb2-services] {"type":"redeem","trace":"box1","t":1796112768298,"level":"info","part":"services","msg":"запрос"}').trace, "box1");
  assert.equal(parseLine("[wrangler:info] Ready on http://127.0.0.1:8787"), null);
  assert.equal(parseLine('{"не":"журнал"}'), null);
});

// чьё: слово пользователя 1 дек. 2026 — красный «чётко ясный и прослеживается»: в следе причина, запросы с исходом, сессии и то, что не прочитано
test("след словами: причина, запросы шага с исходом и trace, свои сессии, непрочитанный источник назван", () => {
  const text = render(dealt, [line(T + 400, "services", "оповещение о сбое", { level: "warn", trace: "t0k5", sent: 4 })], ["журнал машины devbox — offline"]);
  assert.match(text, /^оповещение о сбое · ✗ оповещение админу показано уведомлением\nпричина: ждал: уведомление/);
  assert.match(text, /  ledger\.add · ok · 120 мс · t0k5\n  whoami · bad_key · 30 мс · t9zz\n  message · ответа нет · t7aa/);
  assert.match(text, /  al-c7912c@devbox · idle · хвост: in end/);
  assert.match(text, /не прочитано: журнал машины devbox — offline/);
  assert.match(text, /services warn · оповещение о сбое \{"trace":"t0k5","sent":4\}$/);
});

// чьё: факт 4 дек. 2026 — красный «сверка картины идёт по часам флота» (ci 47334084093, коробка · windows): obs.health получил голый HTTP 500
// от сервера разработки wrangler (ProxyWorker потерял соединение с Worker'ом и POST не повторил) — до нашего входа запрос не дошёл,
// строки с его trace в журнале нет; причину называла одна строка самого wrangler, которой в следе не было
test("ошибка сервера разработки в журнале части коробки идёт в след в окне шага — со временем строки перед ней; вне окна — нет", () => {
  const err = "\x1b[31mX \x1b[41;31m[\x1b[41;97mERROR\x1b[41;31m]\x1b[0m \x1b[1mError inside ProxyWorker (the affected request failed; the dev server continues): POST http://127.0.0.1:28748/call (failed after 1 attempt): internal error; reference = kajinr110sdnm7rp2j52636a\x1b[0m";
  const row = (t) => `[sb2-services] ${JSON.stringify(line(t, "services", "запрос", { trace: "tother" }))}`;
  const lines = fileLines([err, row(T - 60_000), err, "[wrangler:info] POST /call 200 OK (54ms)", row(T + 500), err, ""].join("\n"), "services");
  // до первой строки журнала времени взять неоткуда — такой ошибки в строках нет
  assert.deepEqual(lines.filter((l) => l.stand).map((l) => l.t), [T - 60_000, T + 500]);
  const got = trail(dealt, lines);
  assert.deepEqual(got.map((l) => [l.t, l.part, l.level, l.msg]), [[T + 500, "services", "error", "стенд: wrangler dev"]]);
  assert.match(got[0].why, /^Error inside ProxyWorker .*POST http:\/\/127\.0\.0\.1:28748\/call \(failed after 1 attempt\): internal error/);
});
