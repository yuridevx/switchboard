// Эталоны плана выкладки: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { inputs } from "../build/digest.mjs";
import { nextBuild, plan, unproven } from "./plan.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const stands = { platform: "p1", services: "s1", machines: "m1" };

test("нетронутое не выкладывается: изменилась только страница — идут одни службы", () => {
  assert.deepEqual(plan({ ...stands, services: "s2" }, stands), ["services"]);
  assert.deepEqual(plan(stands, stands), []);
});

test("порядок частей: платформа, службы со страницей, машины", () => {
  assert.deepEqual(plan({ machines: "m2", services: "s2", platform: "p2" }, stands), ["platform", "services", "machines"]);
});

test("повтор доводит: выкладка оборвалась после служб — второй запуск выкладывает только машины", () => {
  const tree = { platform: "p2", services: "s2", machines: "m2" };
  assert.deepEqual(plan(tree, { platform: "p2", services: "s2", machines: "m1" }), ["machines"]);
});

test("часть без отпечатка на флоте выкладывается: до первой выкладки отсюда службы о нём не отвечают", () => {
  assert.deepEqual(plan(stands, { machines: "m1" }), ["platform", "services"]);
});

test("договор — часть каждой: общий договор запросов собран в платформу, службы и машины", async () => {
  for (const part of ["platform", "services", "machines"]) {
    const files = await inputs(root, part);
    assert.ok(files.some((f) => f.includes("protocol/src/contracts/")), `в ${part} договора нет`);
  }
});

test("номер сборки — последний в каталоге плюс один", () => {
  assert.equal(nextBuild([{ build: 41 }, { build: 3 }, { build: 40 }]), 42);
  assert.equal(nextBuild([]), 1);
});

// чьё: закреплённое дизайна «непрерываемый флот» — снят хоть один процесс: стоп, на прод сборка не идёт. Факт сверки 22 дек. 2026: повтор
// выкладки после красной пробы видел «выкладывать нечего» и двигал метку дев-флота
test("сборка, не прошедшая пробу: прогон без новой сборки машин красный — и пустой, и с одними службами; машина не встала — проба идёт с повтором", () => {
  const build = { build: 407, commit: "31ed0a2e" };
  const idle = plan(stands, stands), services = plan({ ...stands, services: "s2" }, stands);
  for (const todo of [idle, services]) {
    // проба прошла: коммит сборки накрыт меткой — и машина, отставшая позже, пробы не требует
    assert.deepEqual(unproven({ todo, build, proved: true, late: true }), {});
    // проба красная: все машины стоят на сборке, метка её не накрыла
    assert.match(unproven({ todo, build, proved: false, late: false }).bad, /^сборка 407 \(коммит 31ed0a2e\) стоит на машинах, а пробу процессов не прошла \(или машина встала уже после предела\): нужна новая сборка/);
    // машина не встала: прежний прогон упал раньше пробы — она идёт сейчас
    assert.deepEqual(unproven({ todo, build, proved: false, late: true }), { probe: true });
    // GitHub не ответил: ни «прошла», ни «не прошла»
    assert.match(unproven({ todo, build, proved: null, late: false }).bad, /сверить с меткой fleet\/test не вышло — GitHub не ответил/);
    // сборки или её коммита в каталоге нет: сверять нечем
    assert.deepEqual(unproven({ todo, build: undefined, proved: false, late: false }), {});
  }
  // прогон несёт новую сборку: проба идёт с её выкладкой
  assert.deepEqual(unproven({ todo: ["machines"], build, proved: false, late: false }), {});
});
