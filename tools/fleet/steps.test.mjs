// Эталоны журнала шагов: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { BOX, FLEET, PROD } from "./list.mjs";
import { causes, missing, readSteps, sealed, stamp, verdict } from "./steps.mjs";

const ctx = { t: 1795262131000, place: "коробка linux", commit: "cd023190", run: 44585875108 };
/** Строка шага, какой её пишет проверка (вход check обвязки). */
const step = (msg, ok, more = {}) => ({ t: 1795262130000, level: ok ? "info" : "error", part: "check", module: "откат разговора", msg, ok, ...more });

// чьё: слово пользователя — наблюдаемость первой (15 нояб.); дизайн «Тесты без случайности», эталон «Строка шага»
test("строка шага: проверка из трёх шагов, один красный — три строки общей формы с проверкой, шагом, исходом, временем, местом и коммитом", () => {
  const told = [step("сессия открыта", true, { ms: 3100 }), step("три хода правят один файл", false, { why: 'файл после трёх ходов: ""' }), step("показ: записи и файлы до отката, ничего не тронуто", true, { ms: 461 })];
  // файл строк проверки читается обратно теми же строками; чужая строка пропускается
  const read = readSteps(told.map((l) => JSON.stringify(l)).join("\n") + "\nне строка\n");
  assert.deepEqual(read, told);
  const lines = stamp("откат разговора", read, 1, "", ctx);
  assert.equal(lines.length, 3);
  assert.deepEqual(lines[0], { t: 1795262130000, level: "info", part: "check", module: "откат разговора", msg: "сессия открыта", ok: true, ms: 3100, place: "коробка linux", commit: "cd023190", run: 44585875108 });
  assert.deepEqual(lines[1], { t: 1795262130000, level: "error", part: "check", module: "откат разговора", msg: "три хода правят один файл", ok: false, place: "коробка linux", commit: "cd023190", run: 44585875108, why: 'файл после трёх ходов: ""' });
  assert.equal(lines[2].msg, "показ: записи и файлы до отката, ничего не тронуто");
});

// чьё: факт истории — «разделы страницы» дважды роняли main, не назвав красного шага (18 нояб., прогоны 44268467035 и 44268574923)
test("проверка упала мимо шагов: красная строка о самой проверке — со словами ошибки; не отдала ни строки или снята по пределу — тоже", () => {
  const thrown = stamp("разделы страницы", [step("/work", true)], 1, "TimeoutError: page.goto: Timeout 30000ms exceeded.", ctx);
  assert.equal(thrown.length, 2);
  assert.deepEqual({ module: thrown[1].module, msg: thrown[1].msg, ok: thrown[1].ok, why: thrown[1].why }, { module: "разделы страницы", msg: "проверка дошла до конца", ok: false, why: "TimeoutError: page.goto: Timeout 30000ms exceeded." });
  // ни одной строки и не ноль — красная строка о проверке
  const silent = stamp("серверные функции", [], 1, "Error: Cannot find module", ctx);
  assert.deepEqual(silent.map((l) => [l.msg, l.ok, l.why]), [["проверка дошла до конца", false, "Error: Cannot find module"]]);
  const killed = stamp("файлы сессии", [], null, "", ctx);
  assert.deepEqual({ msg: killed[0].msg, ok: killed[0].ok, why: killed[0].why }, { msg: "проверка дошла до конца", ok: false, why: "предел проверки вышел" });
  // красный шаг уже есть — второй красной строки о проверке нет
  assert.equal(stamp("тикеты", [step("тикет встал", false, { why: "не дождался" })], 1, "", ctx).length, 1);
  // зелёная проверка — только её шаги
  assert.equal(stamp("запросы", [step("whoami", true), step("картина", true)], 0, "", ctx).length, 2);
});

// чьё: слово пользователя 4 дек. — текст отказа красного шага прода идёт в журнал запуска как есть; секреты и пропуска в него не попадают
test("причина отказа в строке есть и на проде; секрет пропуска срезан", () => {
  const prod = { ...ctx, place: "флот prod" };
  const [line] = stamp("разделы страницы", [step("/work", false, { cause: "утверждение", why: "полоса «.banner.bad»: ждал 0, видел 1" })], 1, "", prod);
  assert.deepEqual([line.ok, line.cause, line.why], [false, "утверждение", "полоса «.banner.bad»: ждал 0, видел 1"]);
  // пропуск и приглашение — флот и номер остаются, секрет срезан; и в строке о самой проверке
  const [pass] = stamp("страница в браузере", [step("вход по приглашению", false, { why: "пропуск home:k3j9x2aa:9f8e7d6c5b4a39281706 не принят" })], 1, "", prod);
  assert.equal(pass.why, "пропуск home:k3j9x2aa:… не принят");
  const [past] = stamp("страница в браузере", [], 1, "page.goto: https://f.example/#invite=home%3Ak3j9x2aa%3A9f8e7d6c5b4a39281706 отказ", prod);
  assert.equal(past.why, "page.goto: https://f.example/#invite=home%3Ak3j9x2aa%3A… отказ");
  // обычный текст с двоеточиями и временем не тронут
  assert.equal(sealed("ждал: итог хода rw-abc123@m1 · 20:50:11 · http://127.0.0.1:8787/work"), "ждал: итог хода rw-abc123@m1 · 20:50:11 · http://127.0.0.1:8787/work");
});

// чьё: находка code-chief 22 дек. — репозиторий открыт, а журнал выкладки и следы печатали аккаунты почтами; домены выдуманные, но не зарезервированные
test("почты в журнале нет: вместо неё метка — у одной почты одна, у разных разная; чужое похожее цело", () => {
  const [anna, oleg] = ["anna.ex@mail-one.com", "boleg.ex@mail-one.com"];
  const line = sealed(`claude/${anna}: 429 → claude/${oleg}; человек ~${anna}, «сводка для ${oleg}»`);
  assert.doesNotMatch(line, /mail-one|anna|oleg/);
  const [a, b] = [...line.matchAll(/claude\/(…[0-9a-f]{4})/g)].map((m) => m[1]);
  assert.notEqual(a, b);
  assert.equal(line, `claude/${a}: 429 → claude/${b}; человек ~${a}, «сводка для ${b}»`);
  // в адресе страницы, в тексте JSON и обрезанное проверкой посередине
  for (const text of [`#/fleet/accounts?a=claude%2Fanna.ex%40mail-one.com`, JSON.stringify({ account: `gemini/${anna}`, by: "~" + oleg }), `сессия на chatgpt/anna.ex@mail-o`]) assert.doesNotMatch(sealed(text), /mail-o|anna|oleg/);
  // строка журнала шагов: закрыто каждое слово, а не одна причина
  const [kept] = stamp("аккаунты и модели", [step(`${anna}: кэш тёплый`, false, { cause: `окружение (${oleg})`, why: `сессия на ${anna}` })], 1, "", ctx);
  assert.doesNotMatch(JSON.stringify(kept), /mail-one|anna|oleg/);
  // адреса сессий и машин, выдуманные почты коробки и адрес git — не почты людей
  for (const text of ["cm-lead-17bc43@m1 → .keeper@dev-lin", "claude/a@box.test и ~owner@fleet.test", "yuri@example.com", "git@github.com:team/roles.git", "@anthropic-ai/claude-agent-sdk@0.3.353"]) assert.equal(sealed(text), text);
});

// чьё: дизайн «Правило живых проверок» (совет 3 дек. 2026), правило 6 — в итоге прогона у красного шага слово причины обвязки
test("счёт красных по словам причины: код провайдера в счёт не идёт; красная строка о самой проверке — «причина не установлена»", () => {
  const red = (cause) => step("шаг", false, cause ? { cause } : {});
  const killed = stamp("файлы сессии", [], null, "", ctx);
  assert.equal(killed[0].cause, "причина не установлена");
  assert.equal(causes([red("провайдер (503)"), red("утверждение"), red("провайдер (503, 529)"), step("зелёный", true), ...killed]), "провайдер 2 · утверждение 1 · причина не установлена 1");
  assert.equal(causes([step("зелёный", true)]), "");
});

// чьё: факт истории — 17–22 дек. 2026 красных выкладок на дев-флот 56 из 89: 41 с закрытым окном аккаунта, по вине кода — ни одной
test("исход проверки: аккаунт не дал проверить на тестовом флоте — «не проверена»; любой другой красный, предел, коробка и прод — красная", () => {
  const closed = step("ход", false, { cause: "окружение (аккаунты: окно Fable закрыто)" });
  const red = (cause) => step("ход", false, cause ? { cause } : {});
  assert.equal(verdict(1, [step("сессия открыта", true), closed], FLEET), "не проверена");
  for (const other of [red("утверждение"), red("провайдер (400)"), red("модель отказала"), red()]) {
    assert.equal(verdict(1, [closed, other], FLEET), "красная");
    assert.equal(verdict(1, [other], FLEET), "красная");
  }
  assert.equal(verdict(null, [closed], FLEET), "красная"); // процесс снят по пределу
  for (const place of [BOX, PROD]) assert.equal(verdict(1, [closed], place), "красная");
  assert.equal(verdict(0, [step("сессия открыта", true)], FLEET), "прошла");
  // красных нет, а один шаг внешний мир проверить не дал — «не проверена» и на проде: метку она не держит
  const shut = step("/spend", true, { unproven: true, cause: "окружение (история: ClickHouse не ответил за предел)" });
  for (const place of [FLEET, PROD]) assert.equal(verdict(0, [shut, step("/fleet", true)], place), "не проверена");
  assert.equal(verdict(1, [shut, red("утверждение")], PROD), "красная");
});

// чьё: решение оркестратора уборки 22 дек. 2026 — по числу молчаний каталога решают, возвращаться ли к правке продукта: оно видно отдельно
test("непроверенное словами итога: аккаунты и каталог — каждый со своим числом, у каждой проверки её причина", () => {
  assert.equal(missing([]), "");
  assert.equal(missing([
    { title: "аккаунты и модели", cause: "окружение (аккаунты: ближайший сброс в 10:00)" },
    { title: "движок codex: жизнь процесса", cause: "окружение (каталог: GitHub не ответил)" },
    { title: "смена модели", cause: "окружение (аккаунты)" },
  ]), "не проверено 3 (аккаунты 2, каталог 1): аккаунты и модели — окружение (аккаунты: ближайший сброс в 10:00); движок codex: жизнь процесса — окружение (каталог: GitHub не ответил); смена модели — окружение (аккаунты)");
});
