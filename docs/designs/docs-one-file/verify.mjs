// Проверка страницы дизайна в jsdom: id не повторяются, у каждого узла и стрелки есть пояснение, клик его показывает, клавиша A ставит метку.
// node docs/designs/docs-one-file/verify.mjs
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
// jsdom в репозитории не стоит: путь к папке, где он поставлен, — в переменной JSDOM_HOME
const { JSDOM } = createRequire(path.join(process.env.JSDOM_HOME ?? here, "package.json"))("jsdom");
const html = fs.readFileSync(path.join(here, "index.html"), "utf8");
const dom = new JSDOM(`<!doctype html><html><head></head><body>${html}</body></html>`, { runScripts: "dangerously", url: "https://x.test/" });
const d = dom.window.document;
let bad = 0;
const check = (name, ok, got) => { if (!ok) { bad++; console.log(`✗ ${name}: ${JSON.stringify(got)}`); } };
const ids = [...d.querySelectorAll("[id]")].map((e) => e.id), dup = ids.filter((x, i) => ids.indexOf(x) !== i);
check("id не повторяются", dup.length === 0, dup);
const keys = [...d.querySelectorAll("[data-i]")].map((e) => e.dataset.i), dupI = keys.filter((x, i) => keys.indexOf(x) !== i);
check("имена пояснений не повторяются", dupI.length === 0, dupI);
let shown = 0;
for (const el of d.querySelectorAll("[data-i]")) {
  const say = el.closest("section").querySelector(".say");
  try { el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); } catch (e) { check(`пояснение ${el.dataset.i}`, false, String(e)); continue; }
  if (el.classList.contains("on") && say.querySelector("b")?.textContent.length > 1 && say.textContent.length > 20) shown++; else check(`пояснение ${el.dataset.i}`, false, say.textContent.slice(0, 60));
}
check("блоки «Гейт» и «Порядок реализации» есть", d.querySelector("#gate[data-block]") && d.querySelector("#order[data-block]"), null);
const sec = d.querySelector("#map");
sec.dispatchEvent(new dom.window.MouseEvent("mouseenter"));
d.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ф", bubbles: true }));
check("клавиша А (русская) ставит метку", sec.classList.contains("read"), sec.className);

console.log(`пояснения: ${shown} из ${keys.length} · блоков ${d.querySelectorAll("[data-block]").length} · ${Math.round(html.length / 1024)} КБ`);
process.exit(bad ? 1 : 0);
