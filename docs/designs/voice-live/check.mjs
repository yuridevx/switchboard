// Проверка страницы дизайна перед публикацией: node docs/designs/voice-live/check.mjs
// id не повторяются; у каждого блока, стрелки и полосы шкалы есть пояснение; метка «прочитал» ставится клавишей A.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
// jsdom в репо не стоит: папка, где он поставлен, — в JSDOM_FROM (npm i jsdom в любой временной папке)
const { JSDOM } = createRequire(path.join(process.env.JSDOM_FROM ?? path.join(here, "../../../web"), "package.json"))("jsdom");
const html = fs.readFileSync(path.join(here, "index.html"), "utf8");
const errors = [];
const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, { runScripts: "dangerously", url: "https://design.test/" });
dom.window.addEventListener("error", (e) => errors.push("ошибка скрипта: " + e.message));
const d = dom.window.document;
const click = (el) => el.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));

const ids = [...d.querySelectorAll("[id]")].map((e) => e.id);
for (const id of new Set(ids)) if (ids.filter((x) => x === id).length > 1) errors.push("id повторяется: " + id);
const chg = [...d.querySelectorAll("[data-chg]")].map((e) => e.dataset.chg);
for (const c of new Set(chg)) if (chg.filter((x) => x === c).length > 1) errors.push("data-chg повторяется: " + c);

let said = 0;
for (const el of d.querySelectorAll("[data-i]")) {
  const say = el.closest("section").querySelector(".say");
  say.innerHTML = "";
  click(el);
  if (!say.textContent.trim()) errors.push("нет пояснения: " + el.dataset.i);
  else said++;
}
for (const b of d.querySelectorAll("#t-pick [data-sc]")) {
  click(b);
  const parts = [...d.querySelectorAll("#t-svg .tb")];
  if (!parts.length) errors.push("шкала пуста: " + b.dataset.sc);
  for (const g of parts) {
    const say = d.querySelector("#time .say");
    say.innerHTML = "";
    click(g);
    if (!say.textContent.trim()) errors.push(`нет пояснения на шкале ${b.dataset.sc}: ${g.dataset.k}`);
    else said++;
  }
}
for (const img of d.querySelectorAll("img")) if (!fs.existsSync(path.join(here, img.getAttribute("src")))) errors.push("нет снимка: " + img.getAttribute("src"));

const sec = d.querySelector("[data-block]");
sec.dispatchEvent(new dom.window.MouseEvent("mouseenter"));
d.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ф", code: "KeyA", bubbles: true }));
if (!sec.classList.contains("read")) errors.push("метка «прочитал» не ставится");

console.log(`блоков ${d.querySelectorAll("[data-block]").length} · пояснений ${said} · id ${ids.length} · ошибок ${errors.length}`);
for (const e of errors) console.log("✗ " + e);
process.exit(errors.length ? 1 : 0);
