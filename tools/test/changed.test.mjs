// Эталоны «что гонять запросу». чьё: слово code-chief 22 дек. — «запрос гоняет только тронутые части; main проверяется целиком».
import assert from "node:assert";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PARTS } from "../gate/packages.mjs";
import { MAIN, matrix, selected } from "./changed.mjs";

const of = (...files) => selected(files);

test("правка части: она сама, все, кто её берёт прямо и через других, и коробка", () => {
  assert.deepEqual(of("services/src/index.ts"), { parts: ["services", "tools"], box: true, macos: false });
  assert.deepEqual(of("platform/src/fleet.ts").parts, ["platform", "services", "tools"]);
  assert.deepEqual(of("memory/core/src/check.ts").parts, ["services", "host", "memory", "tools"]);
  assert.deepEqual(of("memory/git/src/index.ts").parts, ["host", "memory", "tools"]);
  assert.deepEqual(of("memory/tsconfig.base.json").parts, ["services", "host", "memory", "tools"]);
  assert.deepEqual(of("protocol/src/log.ts"), { parts: PARTS.filter((p) => p !== "memory" && p !== "keeper"), box: true, macos: false });
  assert.deepEqual(of("keeper/hold/hold.go"), { parts: ["tools", "keeper"], box: true, macos: true });
  assert.deepEqual(of("protocol/golden/wire.json"), { parts: PARTS.filter((p) => p !== "memory"), box: true, macos: true });
});

test("вторая страница, документы и правило импортов коробку не поднимают; часть tools идёт всегда", () => {
  assert.deepEqual(of("web2/src/app.tsx"), { parts: ["web2", "tools"], box: false, macos: false });
  assert.deepEqual(of("docs/a/index.html", ".claude/skills/design/SKILL.md", "STATUS.md", "CLAUDE.md", ".gitignore", "tools/gate/gate.mjs"), { parts: ["tools"], box: false, macos: false });
  assert.deepEqual(of(), { parts: ["tools"], box: false, macos: false });
});

test("инструменты коробки и живого списка: коробка идёт, частей сверх tools нет", () => {
  for (const f of ["tools/box/box.mjs", "tools/fleet/list.mjs", "tools/build/build.mjs", "tools/deploy/machines.mjs", "tools/dev.mjs"]) assert.deepEqual(of(f), { parts: ["tools"], box: true, macos: false }, f);
});

test("тесты и стенд части — только она сама: в сборку они не идут; мок страницы — её код, вход договора для тестов — общий", () => {
  assert.deepEqual(of("host/test/core.test.ts", "host/stand/sdk.ts"), { parts: ["host", "tools"], box: false, macos: false });
  assert.deepEqual(of("services/src/modules/docs.test.ts", "services/test/stand.ts"), { parts: ["services", "tools"], box: false, macos: false });
  assert.deepEqual(of("keeper/keeper_test.go").macos, true);
  assert.equal(of("web/src/mock/fleet.ts").box, true);
  assert.ok(of("protocol/testing/index.ts").parts.includes("host"));
});

test("общее для пакетов, запуск проверки, ci.yml и незнакомый файл — все части и коробка; macOS зовут только код Keeper и эталон кадров", () => {
  for (const f of ["package.json", "package-lock.json", "tsconfig.base.json", "tools/test/run.mjs", ".github/workflows/ci.yml", ".gitattributes", "нечто/новое.ts", "tools/new/x.mjs"]) assert.deepEqual(of("docs/a.md", f), MAIN, f);
  assert.deepEqual(of("package.json", "keeper/go.mod"), { ...MAIN, macos: true });
});

test("матрица: часть на Linux, долгая — долями, зависящая от системы — ещё и на Windows", () => {
  assert.deepEqual(matrix(["host", "tools"]), [{ part: "host", os: "ubuntu-latest" }, { part: "tools", os: "ubuntu-latest" }, { part: "host", os: "windows-latest" }]);
  assert.deepEqual(matrix(["services"]), [{ part: "services", os: "ubuntu-latest", shard: "1/2" }, { part: "services", os: "ubuntu-latest", shard: "2/2" }]);
  assert.equal(matrix(PARTS).length, 15);
});

test("каждый файл репозитория правилам известен: «всё целиком» — только у названного общим", () => {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  const whole = files.filter((f) => selected([f]).parts.length === PARTS.length && !f.startsWith("protocol/"));
  assert.deepEqual([...new Set(whole.map((f) => (f.startsWith("tools/test/") ? "tools/test" : f)))].sort(), [".gitattributes", ".github/workflows/ci.yml", ".github/workflows/deploy-web2.yml", ".github/workflows/deploy.yml", "package-lock.json", "package.json", "tools/test", "tsconfig.base.json"]);
});
