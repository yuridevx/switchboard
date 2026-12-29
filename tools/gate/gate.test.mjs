// Эталоны правила сборки «проверка не ждёт времени сама»: node tools/test/run.mjs tools
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check, CORE } from "./gate.mjs";

/** Дерево репо во временной папке: файлы по относительным путям. */
function tree(files) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "sb2-gate-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
    fs.writeFileSync(path.join(base, rel), text);
  }
  return base;
}
/** package.json пакета: имя и зависимости, которые он объявил. */
const pkg = (name, ...uses) => JSON.stringify({ name, dependencies: Object.fromEntries(uses.map((u) => [u, "*"])) });

// чьё: устав — гейт проверяет устройство кода; дизайн «Тесты без случайности», эталон «Таймер в тесте»
test("таймер в проверке: подложенный вызов таймера и своё число предела — правило красное и называет файл и строку", () => {
  const base = tree({
    "tools/fleet/live-x.mjs": ['import { check } from "./harness.mjs";', "await check(async (t) => {", "  await new Promise((r) => setTimeout(r, 100));", "  await page.waitForTimeout(3000);", "  await page.locator(\"nav\").waitFor({ timeout: 8000 });", "});", ""].join("\n"),
    "tools/fleet/smoke.ts": "const r: Response = await fetch(url, { signal: AbortSignal.timeout(60_000) });\n",
  });
  assert.deepEqual(check(base), [
    "tools/fleet/live-x.mjs:3: таймер в проверке (setTimeout) — ждите сигнал через обвязку",
    "tools/fleet/live-x.mjs:4: таймер в проверке (page.waitForTimeout) — ждите сигнал через обвязку",
    "tools/fleet/live-x.mjs:5: ожидание страницы без имени (waitFor) — ждите t.wait обвязки: имя ожидания и чтение состояния страницы",
    "tools/fleet/live-x.mjs:5: своё число предела (timeout: 8000) — предел один, бюджет обвязки",
    "tools/fleet/smoke.ts:1: таймер в проверке (AbortSignal.timeout) — ждите сигнал через обвязку",
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: код — таймер у обвязки и её эталонов законен; слово «setTimeout» в тексте сценария — не вызов
test("обвязка и текст не в счёт: таймер в обвязке, слово в строке сценария и ожидание без числа правило не трогают", () => {
  const base = tree({
    "tools/fleet/harness.mjs": "export const realClock = { setTimeout: (fn, ms) => setTimeout(fn, ms) };\n",
    "tools/fleet/harness.test.mjs": "await new Promise((r) => setTimeout(r, 5));\n",
    "tools/fleet/live-y.mjs": ['const command = \'node -e "setTimeout(() => console.log(1), 30000)"\';', "await t.wait(\"навигация на странице\", () => page.locator(\"nav\").isVisible());", "await t.wait(\"файл на диске\", () => read());", ""].join("\n"),
  });
  assert.deepEqual(check(base), []);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: правило живых проверок — отдельно приходящее состояние ждёт t.wait с именем; факт: выкладка 47264494503, шаг «телефон: файл 10 МиБ…»
// стоял 2,5 минуты в card.waitFor() и событии download — красный не назвал, чего страница не показала
test("ожидание страницы без имени в проверке: waitFor, waitForFunction, waitForEvent, waitForURL и expect — правило красное; t.wait с чтением страницы и ожидание в обвязке — нет", () => {
  const base = tree({
    "tools/fleet/live-x.mjs": [
      'import { check } from "./harness.mjs";',
      "await check(async (t) => {",
      "  await card.waitFor();",
      "  await page.waitForFunction(() => !document.querySelector(\"[data-step]\"));",
      "  const got = page.waitForEvent(\"download\");",
      "  await page.waitForURL((u) => u.pathname === \"/callback\");",
      "  await expect(card).toBeVisible();",
      "  await t.wait(\"карточка файла на странице\", () => card.isVisible());",
      "});",
      "",
    ].join("\n"),
    "tools/fleet/harness.mjs": "export const entered = (p) => p.locator(\"nav\").waitFor();\n",
  });
  const how = "ждите t.wait обвязки: имя ожидания и чтение состояния страницы";
  assert.deepEqual(check(base), ["waitFor", "waitForFunction", "waitForEvent", "waitForURL", "expect"].map((name, i) => `tools/fleet/live-x.mjs:${i + 3}: ожидание страницы без имени (${name}) — ${how}`));
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: дизайн «Тесты без случайности» — тест части не ждёт времени сам: таймер — у стенда, моков и часов теста;
// поле timeout в данных запроса или сценария — данные (host/test/iter1.test.ts, web/src/session/screens.test.tsx), а не ожидание
test("тест части: настоящий таймер и предел ожидания — красные; стенд, мок, часы теста и поле timeout в данных — нет", () => {
  const base = tree({
    "host/test/x.test.ts": ["await new Promise((r) => setTimeout(r, 50));", 'await call("shell.run", { script: "x", timeout: 1, wait: 40 });', ""].join("\n"),
    "web/src/y.test.tsx": ["await vi.waitFor(() => seen(), { timeout: 500 });", 'const step = { tool: "Bash", input: { command: "ls", timeout: 5 } };', ""].join("\n"),
    "platform/src/z.test.ts": "const s = AbortSignal.timeout(1000);\n",
    "host/stand/clock.ts": "export const real = (fn, ms) => setTimeout(fn, ms);\n",
    "platform/test/kit.ts": "setTimeout(() => reject(new Error('кадр не пришёл')), ms);\n",
    "services/test/stand.ts": "setInterval(tick, 10);\n",
    "web/src/mock/fleet.ts": "setTimeout(push, 0);\n",
    "web/src/test-clock.ts": "export const later = (fn) => setTimeout(fn, 0);\n",
  });
  assert.deepEqual(check(base), [
    "platform/src/z.test.ts:1: таймер в тесте (AbortSignal.timeout) — ждите сигнал или часы теста",
    "host/test/x.test.ts:1: таймер в тесте (setTimeout) — ждите сигнал или часы теста",
    "web/src/y.test.tsx:1: своё число предела (timeout: 500) — ждите сигнал или часы теста",
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: слово пользователя 2 дек. — «юнификация, чтобы переиспользовать код модулей без дубликации»; дизайн «Gemini во флоте», шаг «Точки ядра для модулей»: хуков SDK в модулях 0
test("хуки харнеса вне движка: модуль Host с ключом hooks во вкладе и имя хука SDK в коде Host — правило красное; движок, точки модуля, комментарий и своё слово hooks — нет", () => {
  const base = tree({
    "host/src/core/engine/claude.ts": "export const hooks = { PreToolUse: [], Stop: [] };\n",
    "host/src/core/kernel.ts": 'export const first = (event: string) => event === "UserPromptSubmit";\n',
    "host/src/modules/docs/docs.ts": ["// перед ходом — точка turn: у Claude Code её даёт хук UserPromptSubmit, это знает движок", 'export const make = () => ({ compose: () => ({ points: { turn: () => ["заметка"] } }) });', ""].join("\n"),
    "host/src/modules/profiles/view.ts": ["const has: Record<string, number> = {};", "has.hooks = 1;", "export function hooks(file: { hooks?: unknown[] }) {", "  return file.hooks ?? has;", "}", ""].join("\n"),
    "host/src/modules/work/work.ts": ["export const make = () => ({", "  compose: () => ({ hooks: { PreToolUse: [] } }),", "});", ""].join("\n"),
    "host/test/points.test.ts": 'export const event = "PreToolUse";\n',
  });
  assert.deepEqual(check(base), [
    "host/src/core/kernel.ts:1: имя хука UserPromptSubmit — хуки харнеса знает только его движок (host/src/core/engine/)",
    "host/src/modules/work/work.ts:2: ключ hooks — хуков харнеса модуль не отдаёт: на ход он подписан точками ядра (поле points вклада)",
    "host/src/modules/work/work.ts:2: имя хука PreToolUse — хуки харнеса знает только его движок (host/src/core/engine/)",
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: дизайн «Машины и места» (d-machines-places): сообщения служб машине идут одной дорогой
test("кадр машине мимо общей дороги: deliver в службах вне machine.ts — правило красное; сама дорога, тест и платформа — нет", () => {
  const base = tree({
    "services/src/machine.ts": "export const send = (p, fleet, frame) => p.deliver(fleet, frame);\n",
    "services/src/machine.test.ts": "export const quiet = (p) => p.deliver(1, 2);\n",
    "services/src/modules/reach/reach.ts": ["// deliver зовёт только дорога", "export const press = (platform, frame) => platform.deliver(\"home\", frame);", ""].join("\n"),
    "platform/src/fleet.ts": "export const pass = (hub, frame) => hub.deliver(frame);\n",
  });
  assert.deepEqual(check(base), ["services/src/modules/reach/reach.ts:2: кадр машине мимо общей дороги (deliver) — зови services/src/machine.ts"]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: дизайн «Правило живых проверок» (совет 3 дек. 2026), блок «Чем держится»: гейт не пускает сравнение текста ответа мимо помощника обвязки.
// Поля text у итога хода обвязка не даёт — к тексту ведёт один её сборщик textOf
test("сборщик текста ответа textOf в проверке — правило красное; метка, запись результата, текст за двойником и сама обвязка — зелёные", () => {
  const base = tree({
    "tools/fleet/live-x.mjs": ['import { textOf } from "./harness.mjs";', "await check(async (t) => {", '  const reply = await (await t.session({ name: "x" })).turn("раз");', "  console.log(textOf(reply.records));", "});", ""].join("\n"),
    "tools/fleet/live-y.ts": ['import { answerOf, check } from "./harness.mjs";', "await check(async (t: any) => {", '  const reply = await (await t.session({ name: "y" })).turn("раз");', '  const put = answerOf(reply.records, "doc_put");',
      '  if (!reply.has("слово") || put.refused || !put.text.includes("rev")) throw new Error(put.text);', '  if (t.lacks("mind") && reply.scripted !== "раз") throw new Error(reply.scripted);', "});", ""].join("\n"),
    "tools/fleet/harness.mjs": "export const textOf = (records) => records.map((r) => r.text).join(\"\");\n",
  });
  const how = "сборщик текста ответа textOf в проверке — метку ищет has(), итог инструмента — запись результата (answerOf), дословный текст — scripted за двойником модели";
  assert.deepEqual(check(base), [`tools/fleet/live-x.mjs:1: ${how}`, `tools/fleet/live-x.mjs:4: ${how}`]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: тикет plat-troubles-1 программы «качество по модулям» — образцы для тестов не едут в боевые сборки
test("вход для тестов: боевой файл, который зовёт @sb/protocol/testing или папку protocol/testing, — правило красное; тест, стенд и мок — зелёные", () => {
  const take = 'import { TROUBLE_SAMPLES } from "@sb/protocol/testing";\nexport const n = TROUBLE_SAMPLES.length;\n';
  const base = tree({
    "host/package.json": pkg("@sb/host", "@sb/protocol"),
    "web/package.json": pkg("@sb/web", "@sb/protocol"),
    "protocol/testing/index.ts": 'export * from "./troubles.ts";\n',
    "protocol/testing/troubles.ts": "export const TROUBLE_SAMPLES = [];\n",
    "protocol/src/index.ts": 'export * from "../testing/index.ts";\n',
    "protocol/src/x.test.ts": 'import { TROUBLE_SAMPLES } from "../testing/index.ts";\nexport const n = TROUBLE_SAMPLES.length;\n',
    "host/src/core/engine/claude.ts": take,
    "web/src/chat/Feed.tsx": take,
    "host/test/errors.test.ts": take,
    "host/stand/sdk.ts": take,
    "web/src/mock/fleet.ts": take,
    "web/src/chat/errors.test.ts": take,
  });
  const why = "вход для тестов @sb/protocol/testing в боевом файле — его берут только тесты, стенды и моки";
  assert.deepEqual(check(base).sort(), [`host/src/core/engine/claude.ts: ${why}`, `protocol/src/index.ts: ${why}`, `web/src/chat/Feed.tsx: ${why}`]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: код — граница папки session страницы: соседи берут её общий вход
test("вход папки session: импорт внутрь папки из соседней — правило красное; через вход, изнутри папки и из теста — зелёные", () => {
  const base = tree({
    "web/src/session/index.ts": 'export { Rows } from "./Feed.tsx";\n',
    "web/src/session/Feed.tsx": 'import { placed } from "./talk.ts";\nexport const Rows = placed;\n',
    "web/src/session/talk.ts": "export const placed = 1;\n",
    "web/src/screens/Archive.tsx": 'import { Rows } from "../session/Feed.tsx";\nexport const a = Rows;\n',
    "web/src/screens/docs/md.tsx": 'const M = () => import("../../session/Markdown.tsx");\nexport default M;\n',
    "web/src/screens/Work.tsx": 'import { Rows } from "../session/index.ts";\nexport const w = Rows;\n',
    "web/src/screens/archive.test.tsx": 'import "../session/Feed.tsx";\n',
  });
  assert.deepEqual(check(base), [
    "web/src/screens/Archive.tsx: импорт внутрь web/src/session мимо входа (web/src/session/Feed.tsx) — зови web/src/session/index.ts",
    "web/src/screens/docs/md.tsx: импорт внутрь web/src/session мимо входа (web/src/session/Markdown.tsx) — зови web/src/session/index.ts",
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: слово владельца 10 дек. — пакеты памяти выделены в отдельный проект, чтобы взять его в другой сетап; дизайн «память проекта — папка в git»
test("проект памяти: импорт Switchboard по имени и по пути наружу, обратная стрелка и чужая часть — красные; объявленное в зависимостях — нет", () => {
  const clean = {
    "protocol/package.json": pkg("@sb/protocol"),
    "protocol/src/index.ts": "export const frame = 1;\n",
    "memory/core/package.json": pkg("@memory/core"),
    "memory/core/src/index.ts": 'export { parse } from "./record.ts";\n',
    "memory/core/src/record.ts": "export const parse = 1;\n",
    "memory/git/package.json": pkg("@memory/git", "@memory/core"),
    "host/package.json": pkg("@sb/host", "@sb/protocol", "@memory/core", "@memory/git"),
    "services/package.json": pkg("@sb/services", "@sb/protocol", "@memory/core"),
    "web/package.json": pkg("@sb/web", "@sb/protocol"),
    "memory/git/src/index.ts": 'import { parse } from "@memory/core";\nexport const copy = parse;\n',
    "host/src/modules/memory/memory.ts": 'import { parse } from "@memory/core";\nimport { copy } from "@memory/git";\nexport const m = [parse, copy];\n',
    "services/src/modules/pages/pages.ts": 'import { parse } from "@memory/core";\nexport const p = parse;\n',
  };
  const base = tree(clean);
  assert.deepEqual(check(base), []);
  fs.rmSync(base, { recursive: true, force: true });
  const bad = tree({
    ...clean,
    "memory/core/src/a.ts": 'import { frame } from "@sb/protocol";\nexport const a = frame;\n',
    "memory/core/src/b.ts": 'import { frame } from "../../../protocol/src/index.ts";\nexport const b = frame;\n',
    "memory/core/src/c.ts": 'import { copy } from "@memory/git";\nexport const c = copy;\n',
    "memory/git/src/d.ts": 'import { parse } from "../../core/src/record.ts";\nexport const d = parse;\n',
    "web/src/e.ts": 'import { parse } from "@memory/core";\nexport const e = parse;\n',
    "services/src/f.ts": 'import { copy } from "@memory/git";\nexport const f = copy;\n',
    "host/src/h.ts": 'import { parse } from "../../memory/core/src/record.ts";\nexport const h = parse;\n',
  });
  assert.deepEqual(check(bad).sort(), [
    "host/src/h.ts: относительный импорт в чужой пакет memory/core/src/record.ts — зови @memory/core",
    "memory/core/src/a.ts: проект памяти не знает Switchboard — импорт @sb/protocol",
    "memory/core/src/b.ts: проект памяти не знает Switchboard — импорт по пути наружу из memory/ (protocol/src/index.ts)",
    "memory/core/src/c.ts: memory/core не может зависеть от @memory/git",
    "memory/git/src/d.ts: относительный импорт в чужой пакет memory/core/src/record.ts — зови @memory/core",
    "services/src/f.ts: services не может зависеть от @memory/git",
    "web/src/e.ts: web не может зависеть от @memory/core",
  ]);
  fs.rmSync(bad, { recursive: true, force: true });
});

// чьё: дизайн d-usage, условие «новое действие без фичи не проходит проверку кода»
test("таблица «действие → фича»: запрос страницы и метка data-use без строки и строка без вызова — красные; null, тест и мок — зелёные", () => {
  const base = tree({
    "protocol/src/contracts/analytics.ts": 'export const USES = {\n  "a.do": "x", "a.do:part": "y", "a.read": null, "tap:focus": "z",\n  "a.gone": "x",\n} as const satisfies Record<string, unknown>;\n',
    "protocol/src/contracts/a.ts": 'export const aDo = request("a.do", {});\nexport const aRead = request("a.read", {});\nexport const aNew = request("a.new", {});\nexport const aGone = request("a.gone", {});\n',
    "web/src/screens/A.tsx": 'import { aDo, aRead, aNew as fresh } from "@sb/protocol";\nexport const A = () => <><b data-use="tap:focus" /><b data-use="tap:none" /><b data-use={fresh.name} /></>;\nvoid [aDo, aRead];\n',
    "web/src/screens/a.test.tsx": 'import { aGone } from "@sb/protocol";\nvoid aGone;\n',
    "web/src/mock/a.ts": 'import { aGone } from "@sb/protocol";\nvoid aGone;\n',
  });
  assert.deepEqual(check(base).filter((b) => b.includes("USES") || b.includes("лишняя")).map((b) => b.replace(/ \(.*$/, "")), [
    "web/src/screens/A.tsx:1: запроса a.new нет в таблице «действие → фича»",
    "web/src/screens/A.tsx:2: метки data-use tap:none нет в таблице «действие → фича»",
    "web/src/screens/A.tsx:2: метки data-use не строкой нет в таблице «действие → фича»",
    "protocol/src/contracts/analytics.ts:3: строка a.gone лишняя — страница этого запроса не зовёт",
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: факт 23 дек. — дата в «Документах» держалась на .fwhen «Мастерской», а счётчик в разговоре красило .steps экранов: перепишут один экран — поедет другой
test("чужой класс: css другого модуля красит его сам, хотя бы свой его и поминал, или своего нет вовсе — правило красное; свой, общий, сравнение и чужое внутри чужого же блока — нет", () => {
  const base = tree({
    "web/package.json": pkg("@sb/web"),
    "web/src/styles.css": ".trunc { overflow: hidden; }\n",
    "web/src/screens/shop/shop.css": "/* .note */ .fwhen { font-size: 12px; }\n.wrow .n, .wrow :is(.x, .tag, .y) { color: red; }\n.wrow.only { color: red; }\n",
    "web/src/screens/docs/docs.css": ".drow .fwhen { margin: 0; }\n@media (max-width: 860px) { .drow .n, .drow .tag { margin: 0; } }\n",
    "web/src/screens/docs/place.tsx": 'export const A = ({ s }: { s: string }) => <div className={`drow trunc${s === "only" ? " only" : ""}`}>\n  <span className="fwhen" /><b className="n tag note" />\n</div>;\n',
    "web/src/screens/shop/Shop.tsx": 'export const B = () => <span className="wrow fwhen" />;\n',
    "web/src/lib/new.css": ".q { color: red; }\n",
  });
  assert.deepEqual(check(base), [
    "web/src/lib/new.css: чьи это стили, не сказано — впиши хозяина в STYLES",
    "web/src/screens/docs/place.tsx:1: класс only — из чужих стилей web/src/screens/shop/shop.css: заведи свой или перенеси общее в web/src/styles.css",
    "web/src/screens/docs/place.tsx:2: класс fwhen — из чужих стилей web/src/screens/shop/shop.css: заведи свой или перенеси общее в web/src/styles.css",
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: замер 24 дек. (w1341) — пять таких правил «Мастерской» стоили 144 мс на каждую букву в разговоре, где их блока нет
test("счёт мест внутри :has — правило красное, на любой глубине; :has с классом, счёт мест снаружи и в примечании — нет", () => {
  const base = tree({
    "web/package.json": pkg("@sb/web"),
    "web/src/styles.css": "/* .p:has(> :nth-child(4)) */ .a:has(> .b:hover) > :nth-child(2) { color: red; }\n.p:not(:has(> :nth-child(4))), .p:has(:is(.x, :not(:first-child))) { color: red; }\n",
  });
  assert.deepEqual(check(base).map((b) => b.split(" — ")[0]), ["web/src/styles.css: :has(> :nth-child(4))", "web/src/styles.css: :has(:is(.x, :not(:first-child)))"]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: слово владельца 23 дек. — «переопределение границ апи и модульности»; факт: лист страницы лежал в оболочке, и шесть папок замкнулись в кольцо
test("порядок папок страницы: нижняя зовёт верхнюю — правило красное; верхняя нижнюю, тест, мок и сборка страницы — нет", () => {
  const imp = (...to) => to.map((x) => `import "${x}";`).join("\n") + "\n";
  const base = tree({
    "web/package.json": pkg("@sb/web"),
    "web/src/common.tsx": imp("./shell/Page.tsx", "./lib/time.ts"),
    "web/src/lib/time.ts": imp("../screens/Work.tsx"),
    "web/src/session/Composer.tsx": imp("../shell/nav.ts", "../common.tsx"),
    "web/src/shell/NewSession.tsx": imp("../session/index.ts", "../screens/Work.tsx"),
    "web/src/screens/Work.tsx": imp("../shell/nav.ts", "../session/index.ts", "../common.tsx"),
    "web/src/lib/Page.test.tsx": imp("../shell/Find.tsx"),
    "web/src/test-fleet.tsx": imp("./shell/Find.tsx"),
    "web/src/mock/fleet.ts": imp("../shell/nav.ts"),
    "web/src/main.tsx": imp("./screens/Work.tsx", "./shell/Shell.tsx"),
  });
  const why = "порядок: общее, разговор, оболочка, экраны; общее для обоих — в web/src/lib или common.tsx";
  assert.deepEqual(check(base).sort(), [
    `web/src/common.tsx: зовёт верхнюю папку (web/src/shell/Page.tsx) — ${why}`,
    `web/src/lib/time.ts: зовёт верхнюю папку (web/src/screens/Work.tsx) — ${why}`,
    `web/src/session/Composer.tsx: зовёт верхнюю папку (web/src/shell/nav.ts) — ${why}`,
    `web/src/shell/NewSession.tsx: зовёт верхнюю папку (web/src/screens/Work.tsx) — ${why}`,
  ]);
  fs.rmSync(base, { recursive: true, force: true });
});

// чьё: дизайн d-session-core, раздел «Предел роста»; факт: состояния у сессии было 28 полей 1 дек. и 63 — 29 дек.
test("ядро сессии: лишнее поле в классе, в его типе или в записи, ввоз сессии в часть и правка записи мимо типа — красные; ровно предел, своя правка и посадка — нет", () => {
  const n = (k, how) => Array.from({ length: k }, (_, i) => how(i)).join(" ");
  const { Session, Inputs, MemoryPlace } = CORE;
  const clean = {
    [Session.file]: `type Run = { kind: string; wire?: string };\nexport class Session { ${n(Session.max - 6, (i) => `private f${i} = 0;`)}\n  edit() { this.own.by = "x"; Object.assign(this.run, { kind: "x" }); }\n}\n`,
    [Inputs.file]: `export class Inputs { ${n(Inputs.max - 1, (i) => `private f${i} = 0;`)}\n  edit(id) { Object.assign(this.own.get(id)!, { at: 1 }); }\n}\n`,
    [MemoryPlace.file]: `import type { Own } from "../store.ts";\nexport class MemoryPlace { ${n(MemoryPlace.max - 2, (i) => `private f${i} = 0;`)} }\n`,
    "host/src/core/store.ts": 'export type CoreRecord = { by: string; turn?: Turn; old?: string; view?: string };\nexport type Owner = { place: "old" | "view" };\nexport type Turn = { since?: number };\nexport type Waiting = { at: number };\nconst read = (t) => JSON.parse(t) as CoreRecord;\n',
    "host/src/core/broken.ts": "export type Broken = { why: string };\n",
    "host/src/core/engine/codex.ts": "type Turn = { id: string; status: string };\n",
    "host/src/core/sessions.ts": 'export const seen = (s) => Object.assign({}, s.rec);\n',
  };
  const red = (rel, from, to) => {
    const base = tree({ ...clean, [rel]: clean[rel].replace(from, to) }), bad = check(base);
    fs.rmSync(base, { recursive: true, force: true });
    return bad;
  };
  const over = ({ file, max }, name) => [`${file}: состояния у ${name} — ${max + 1}, предел ${max}: новое поле — в свою часть, предел поднимают тем же слиянием, с причиной`];
  assert.deepEqual(red(Session.file, "", ""), []);
  assert.deepEqual(red(Session.file, "Session {", "Session { readonly x = new Map();"), over(Session, "Session"));
  assert.deepEqual(red(Session.file, "wire?", "handed?: Set<string>; wire?"), over(Session, "Session"));
  assert.deepEqual(red("host/src/core/store.ts", "by: string;", "by: string; fresh?: true;"), over(Session, "Session"));
  assert.deepEqual(red("host/src/core/store.ts", "at: number", "at: number; cmd?: true"), over(Inputs, "Inputs"));
  assert.deepEqual(red(MemoryPlace.file, "MemoryPlace {", "MemoryPlace { private x?: string;"), over(MemoryPlace, "MemoryPlace"));
  const brings = (rel, to) => [`${rel}: часть сессии ввозит host/src/core/${to} — что ей нужно, сессия отдаёт аргументом`];
  assert.deepEqual(red(MemoryPlace.file, "import type { Own }", 'import type { Session } from "../session.ts";\nimport type { Own }'), brings(MemoryPlace.file, "session.ts"));
  assert.deepEqual(red(Inputs.file, "export", 'type K = import("./kernel.ts").Kernel;\nexport'), brings(Inputs.file, "kernel.ts"));
  const assign = "Object.assign в запись сессии — чьё поле, компилятор тут не проверяет: пиши поля по одному";
  assert.deepEqual(red(Session.file, 'this.own.by = "x"', "Object.assign(this.own, { broken })"), [`${Session.file}:3: ${assign}`]);
  assert.deepEqual(red("host/src/core/sessions.ts", "{}, s.rec", "s.rec.turn!, {}"), [`host/src/core/sessions.ts:1: ${assign}`]);
  assert.deepEqual(red("host/src/core/sessions.ts", "Object.assign({}, s.rec)", "(s.rec as unknown as CoreRecord)"), ["host/src/core/sessions.ts:1: приведение к CoreRecord — запись правит хозяин поля, а не приведение типа"]);
  assert.deepEqual(red(Session.file, "class Session", "class Other"), [`${Session.file}: состояния класса Session не видно — поправь CORE в tools/gate/gate.mjs`]);
});
