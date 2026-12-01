// Проверка страницы дизайна «Разбор карточками» в jsdom: JSDOM_HOME=<папка с jsdom> node docs/designs/doc-review/verify.mjs
// id блоков не повторяются; у каждого нажимаемого элемента (data-tip) есть пояснение, и нажатие ставит его в свою панель;
// клавиша A ставит и снимает метку «прочитал» у блока под курсором. Каждая проверка может упасть.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// jsdom в репозитории не стоит: путь к папке, где он поставлен, — в переменной JSDOM_HOME
const { JSDOM } = createRequire(path.join(process.env.JSDOM_HOME ?? here, "package.json"))("jsdom");
const html = fs.readFileSync(path.join(here, "index.html"), "utf8");
const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`, { runScripts: "dangerously", url: "https://design.local/" });
const { document, KeyboardEvent, MouseEvent } = dom.window;

let bad = 0, total = 0;
const check = (name, ok, got) => { total++; if (!ok) { bad++; console.log(`  ✗ ${name}: ${JSON.stringify(got) ?? ""}`); } };

const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
check("id не повторяются", new Set(ids).size === ids.length, ids.filter((x, i) => ids.indexOf(x) !== i));
const blocks = [...document.querySelectorAll("[data-block]")];
check("у каждого блока свой id", blocks.length >= 10 && blocks.every((b) => b.id), blocks.length);
const chg = [...document.querySelectorAll(".chg")].map((e) => e.dataset.chg);
check("у каждой жёлтой правки свой data-chg", chg.length > 0 && chg.every(Boolean) && new Set(chg).size === chg.length, chg);
check("есть блоки «Гейт» и «Порядок реализации»", !!document.querySelector("#gate[data-block]") && !!document.querySelector("#order[data-block]"), null);

const tips = [...document.querySelectorAll("[data-tip]")];
const TIPS = dom.window.eval("TIPS");
const none = tips.filter((e) => !TIPS[e.dataset.tip]?.[1]).map((e) => e.dataset.tip);
check("у каждого нажимаемого элемента есть пояснение", tips.length >= 40 && none.length === 0, none);
const unused = Object.keys(TIPS).filter((k) => !tips.some((e) => e.dataset.tip === k));
check("пояснений без элемента нет", unused.length === 0, unused);
let shown = 0;
for (const e of tips) {
  e.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  const box = document.getElementById(e.dataset.box ?? "tip-loop");
  if (box?.querySelector("b")?.textContent === TIPS[e.dataset.tip][0] && e.classList.contains("on")) shown++;
}
check("нажатие ставит пояснение в панель своего блока", shown === tips.length, { shown, all: tips.length });
const calls = tips.filter((e) => /^(a-yes|a-say|t-yes)$/.test(e.dataset.tip));
check("у вызовов — пример JSON", calls.length === 3 && calls.every((e) => TIPS[e.dataset.tip][2]?.includes("{")), calls.map((e) => e.dataset.tip));

const first = blocks[1];
first.dispatchEvent(new MouseEvent("mouseenter"));
document.dispatchEvent(new KeyboardEvent("keydown", { key: "ф", code: "KeyA", bubbles: true }));
const on = first.classList.contains("read");
document.dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", bubbles: true }));
check("клавиша A в любой раскладке ставит и снимает «прочитал»", on && !first.classList.contains("read"), { on });
const scripts = [...document.querySelectorAll("script")];
check("скрипт меток — отдельный последний", scripts.length === 2 && scripts[1].textContent.includes("doc-review.read"), scripts.length);

console.log(`страница: ${total - bad} из ${total} · пояснений ${tips.length}`);
process.exit(bad ? 1 : 0);
