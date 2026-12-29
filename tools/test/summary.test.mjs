// Эталоны сводки истории прогонов: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { placeOf, render, summarize } from "./summary.mjs";

const step = (place, module, msg, ok) => ({ place, module, msg, ok });
const parts = (web = "success") => [{ name: "web · linux", conclusion: web }, { name: "host · windows", conclusion: "success" }, { name: "проверка", conclusion: web }];

// чьё: факт истории — 8 красных прогонов main из 63 на коде, который только что прошёл в запросе на слияние (17–19 нояб.)
test("плавает: шаг зелёный в запросе на слияние и красный на main при одном дереве кода — назван, с обоими прогонами", () => {
  const sum = summarize([
    { id: 1, workflow: "ci", event: "pull_request", tree: "t1", conclusion: "success", jobs: [...parts(), { name: "коробка 2/2", conclusion: "success" }], steps: [step("коробка linux", "флоу без окон", "1440 · аккаунты и провайдеры — формы на месте", true), step("коробка linux", "запросы", "whoami", true)] },
    { id: 2, workflow: "ci", event: "push", tree: "t1", conclusion: "failure", jobs: [...parts(), { name: "коробка 2/2", conclusion: "failure" }], steps: [step("коробка linux", "флоу без окон", "1440 · аккаунты и провайдеры — формы на месте", false), step("коробка linux", "запросы", "whoami", true)] },
  ]);
  assert.equal(sum.flaky.length, 1);
  assert.deepEqual(sum.flaky[0], { title: "коробка linux · флоу без окон › 1440 · аккаунты и провайдеры — формы на месте", ok: 1, bad: 1, runs: [1, 2] });
  assert.deepEqual(sum.main, { runs: 1, red: 1, redAfterGreen: 1 });
  assert.deepEqual(sum.places["коробка linux"], { jobs: 2, red: 1, steps: 4, redSteps: 1 });
});

// чьё: код — красное на другом дереве плавающим не считается: код изменился
test("другое дерево — не плавает: красный шаг на изменившемся коде остаётся красным шагом, и только", () => {
  const sum = summarize([
    { id: 1, workflow: "ci", event: "pull_request", tree: "t1", conclusion: "success", jobs: [{ name: "коробка 1/2", conclusion: "success" }], steps: [step("коробка linux", "тикеты", "тикет открыт", true)] },
    { id: 2, workflow: "ci", event: "pull_request", tree: "t2", conclusion: "failure", jobs: [{ name: "коробка 1/2", conclusion: "failure" }], steps: [step("коробка linux", "тикеты", "тикет открыт", false)] },
  ]);
  assert.equal(sum.flaky.length, 0);
  assert.equal(sum.places["коробка linux"].redSteps, 1);
  assert.deepEqual(sum.main, { runs: 0, red: 0, redAfterGreen: 0 });
});

// чьё: код — работа тестов части шагов не пишет: её исход и есть шаг
test("части: работа одной части с двумя исходами на одном дереве — плавает; сводная работа и отменённые в счёт не идут", () => {
  const sum = summarize([
    { id: 5, workflow: "ci", event: "pull_request", tree: "t9", conclusion: "failure", jobs: parts("failure"), steps: [] },
    { id: 6, workflow: "ci", event: "pull_request", tree: "t9", conclusion: "success", jobs: [...parts(), { name: "keeper · linux", conclusion: "cancelled" }], steps: [] },
  ]);
  assert.deepEqual(sum.places["части"], { jobs: 4, red: 1, steps: 0, redSteps: 0 });
  assert.deepEqual(sum.flaky.map((f) => f.title), ["части · web · linux"]);
});

// чьё: код — место живого флота называют его строки шагов
// чьё: факт — пять зависаний «keeper · linux» в запросах на слияние (20–30 нояб.): работу снял таймаут, прогон перезапустили — в плавающем их не было
test("перезапуск: попытки одного прогона — два исхода на одном дереве; снятая работа при красной сводной — красная", () => {
  const sum = summarize([
    { id: "7/1", workflow: "ci", event: "pull_request", tree: "t3", conclusion: "cancelled", jobs: [{ name: "keeper · linux", conclusion: "cancelled" }, { name: "проверка", conclusion: "failure" }], steps: [] },
    { id: 7, workflow: "ci", event: "pull_request", tree: "t3", conclusion: "success", jobs: [{ name: "keeper · linux", conclusion: "success" }, { name: "проверка", conclusion: "success" }], steps: [] },
  ]);
  assert.deepEqual(sum.places["части"], { jobs: 2, red: 1, steps: 0, redSteps: 0 });
  assert.deepEqual(sum.flaky, [{ title: "части · keeper · linux", ok: 1, bad: 1, runs: ["7/1", 7] }]);
});

// чьё: код — прогон, вытесненный новым, отменён целиком: его снятые работы — не сбой
test("отменённый прогон: снятые работы в счёт не идут", () => {
  const sum = summarize([{ id: 8, workflow: "ci", event: "pull_request", tree: "t4", conclusion: "cancelled", jobs: [{ name: "keeper · linux", conclusion: "cancelled" }, { name: "web · linux", conclusion: "success" }, { name: "проверка", conclusion: "cancelled" }], steps: [] }]);
  assert.deepEqual(sum.places["части"], { jobs: 1, red: 0, steps: 0, redSteps: 0 });
});

test("места: коробка по названию работы, живой флот — по строкам шагов; сводка называет каждое место строкой", () => {
  assert.equal(placeOf("ci", "коробка · windows 2/3"), "коробка windows");
  assert.equal(placeOf("ci", "коробка 1/2"), "коробка linux");
  assert.equal(placeOf("ci", "host · windows"), "части");
  assert.equal(placeOf("ci", "проверка"), null);
  const sum = summarize([{ id: 7, workflow: "deploy", event: "push", tree: "t3", conclusion: "failure", jobs: [{ name: "fleet", conclusion: "failure" }], steps: [step("флот test", "файлы сессии", "телефон", false)] }]);
  assert.deepEqual(sum.places["флот test"], { jobs: 1, red: 1, steps: 1, redSteps: 1 });
  assert.equal(render(sum), ["флот test · работ 1 · красных 1 · шагов 1 · красных шагов 1", "main · прогонов 0 · красных 0 · красных на дереве зелёного запроса 0", "плавает — один код, одно место, два исхода: 0", "зелёные, а не проверены — модель поступила иначе: 0"].join("\n"));
});

// чьё: факт — выкладка и ручной полный список идут на одном дереве: закрытое окно аккаунта в одном из них о проверке ничего не говорит
test("непроверенный шаг (аккаунт не дал проверить) с зелёным на том же дереве не плавает; в счёте красных шагов места остаётся", () => {
  const runs = (more) => [
    { id: 9, workflow: "deploy", event: "push", tree: "t5", conclusion: "success", jobs: [{ name: "fleet", conclusion: "success" }], steps: [{ ...step("флот test", "смена модели", "ход", false), ...more }] },
    { id: 10, workflow: "deploy", event: "workflow_dispatch", tree: "t5", conclusion: "success", jobs: [{ name: "fleet", conclusion: "success" }], steps: [step("флот test", "смена модели", "ход", true)] },
  ];
  assert.equal(summarize(runs({ unproven: true })).flaky.length, 0);
  assert.equal(summarize(runs({ unproven: true })).places["флот test"].redSteps, 1);
  assert.equal(summarize(runs({})).flaky.length, 1);
});

// чьё: факт — 24–28 дек. 2026 в 36 полных списках дев-флота из 40 были шаги, где модель поступила иначе; сводка считала их зелёными и молчала
test("шаг, где модель поступила иначе, — не зелёный: сводка называет его и долю, а красный на том же дереве плавающим его не делает", () => {
  const run = (id, more) => ({ id, workflow: "deploy", event: "push", tree: "t6", conclusion: "success", jobs: [{ name: "fleet", conclusion: "success" }], steps: [{ ...step("флот test", "поручение: дочь", "вернула", true), ...more }] });
  const sum = summarize([run(11, { strayed: "назван срок" }), run(12, { strayed: "назван срок" }), run(13), run(14, { module: "сейф" })]);
  assert.deepEqual(sum.strayed, [{ title: "флот test · поручение: дочь › вернула", runs: 3, strayed: 2 }]);
  assert.equal(render(sum).split("\n").at(-1), "  флот test · поручение: дочь › вернула · 2 из 3");
  assert.equal(summarize([run(11, { strayed: "назван срок" }), run(12, { ok: false })]).flaky.length, 0);
});
