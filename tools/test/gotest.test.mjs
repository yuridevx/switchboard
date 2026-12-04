// Эталон разбора go test -json: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import { test } from "node:test";
import { goTest } from "./gotest.mjs";

const ev = (o) => JSON.stringify({ Package: "switchboard/keeper", ...o });

// чьё: факт — работа «keeper · windows» снята пределом без имени теста (прогоны 47205663768, 47356822100, 47359508545): вывод шёл в журнал только по концу команды
test("строки тестов идут в журнал по ходу; итог называет упавший тест и тест без конца", () => {
  const go = goTest();
  const text = [
    ev({ Action: "start" }),
    ev({ Action: "run", Test: "TestOk" }),
    ev({ Action: "output", Test: "TestOk", Output: "=== RUN   TestOk\n" }),
    ev({ Action: "pass", Test: "TestOk" }),
    ev({ Action: "run", Test: "TestBad" }),
    ev({ Action: "output", Test: "TestBad", Output: "    x_test.go:3: отказа нет\n" }),
    ev({ Action: "fail", Test: "TestBad" }),
    ev({ Action: "run", Test: "TestHung" }),
    ev({ Action: "output", Test: "TestHung", Output: "=== RUN   TestHung\n" }),
    "go: не событие",
  ].map((l) => go.line(l));
  assert.equal(text.join(""), "=== RUN   TestOk\n    x_test.go:3: отказа нет\n=== RUN   TestHung\ngo: не событие\n");
  assert.equal(go.summary(), "упали: TestBad\nне кончились: TestHung");
});
