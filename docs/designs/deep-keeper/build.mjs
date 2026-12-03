// Страница разбора из cards.json: node docs/designs/deep-keeper/build.mjs — пишет index.html рядом.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const c = JSON.parse(fs.readFileSync(path.join(dir, "cards.json"), "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const AXES = { cohesion: "связность", clarity: "понятность", dups: "дубли", dead: "мёртвый код", errors: "ошибки", concurrency: "конкурентность", nosnapshot: "без слепков", tests: "тесты" };
const tone = (s) => (s >= 4 ? "ok" : s >= 3 ? "mid" : "bad");
const short = (n) => n.replace(/^keeper\//, "");
const slug = (n) => n.replace(/[^a-z0-9]+/g, "-");

/** Граница рисунком: кто зовёт → модуль → кого зовёт. */
function border(m) {
  const L = m.calledBy.length ? m.calledBy : ["ОС"], R = m.calls.length ? m.calls : ["—"];
  const rows = Math.max(L.length, R.length), h = rows * 26 + 8, mid = h / 2;
  const box = (x, y, w, t, cls, tip) => `<g class="${cls}"${tip ? ` data-tip="${esc(tip)}"` : ""}><rect x="${x}" y="${y}" width="${w}" height="20" rx="5"/><text x="${x + w / 2}" y="${y + 14}" text-anchor="middle">${esc(t)}</text></g>`;
  const y0 = (n, i) => (h - n * 26) / 2 + i * 26 + 3;
  let s = `<svg viewBox="0 0 760 ${h}" role="img" aria-label="Граница модуля"><defs><marker id="ar-${slug(m.name)}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="arh"/></marker></defs>`;
  L.forEach((n, i) => {
    const y = y0(L.length, i);
    s += `<path class="ar" marker-end="url(#ar-${slug(m.name)})" d="M214 ${y + 10} C250 ${y + 10} 250 ${mid} 286 ${mid}"/>` + box(4, y, 210, n, "nb", `${n} зовёт ${m.name}`);
  });
  R.forEach((n, i) => {
    const y = y0(R.length, i);
    if (n !== "—") s += `<path class="ar" marker-end="url(#ar-${slug(m.name)})" d="M474 ${mid} C510 ${mid} 510 ${y + 10} 546 ${y + 10}"/>`;
    s += box(546, y, 210, n, "nb", n === "—" ? "Никого не зовёт" : `${m.name} зовёт ${n}`);
  });
  s += box(288, mid - 10, 186, m.name, "nb me", "Отдаёт наружу: " + m.gives.join("; "));
  return s + "</svg>";
}

const chips = (m) => { const f = m.tasks.filter((t) => t.owner === "свободна").length, h = m.tasks.filter((t) => t.severity !== "прочее").length; return (f ? ` <u class="ow free">свободных ${f}</u>` : "") + (h ? ` <u class="sv">тяжёлых ${h}</u>` : ""); };
function card(m) {
  const axes = Object.entries(AXES).map(([k, name]) => {
    const a = m.axes[k];
    const dots = [1, 2, 3, 4, 5].map((i) => `<i class="${i <= a.score ? "on" : ""}"></i>`).join("");
    return `<div class="ax ${tone(a.score)}" data-tip="${esc(`${name} — ${a.score} из 5. ${a.why}. Где: ${a.where}`)}"><span>${name}</span><b>${dots}</b></div>`;
  }).join("");
  const viol = m.violations.map((v) => `<li data-tip="${esc("Где: " + v.where)}">${esc(v.what)}</li>`).join("");
  const tasks = m.tasks.map((t, i) => {
    const after = t.after?.length ? ` После: ${t.after.map((x) => "задача " + x.replace(/^keeper-/, "").replace(/-(\d+)$/, " №$1")).join(", ")}.` : "";
    return `<li data-task="${esc(t.id)}" data-tip="${esc(`Почему: ${t.why}. Проверка: ${t.check}. Где: ${t.where}.${after}`)}"><em>№${i + 1}</em><span>${esc(t.what)}</span><u class="sz">${t.size}</u><u class="ow ${t.owner === "свободна" ? "free" : ""}">${esc(t.owner)}</u>${t.severity && t.severity !== "прочее" ? `<u class="sv">${esc(t.severity)}</u>` : ""}</li>`;
  }).join("");
  return `<section data-block id="m-${slug(m.name)}">
<h2><span>${esc(m.name)}</span><small>${m.lines} строк</small><b class="sc ${tone(m.score)}" data-tip="${esc("Причины: " + m.reasons.join("; "))}">${m.score} из 5</b></h2>
<p class="job">${esc(m.job)}</p>
${border(m)}
<div class="axes">${axes}</div>
<details><summary>Находки · ${m.violations.length}</summary><ul class="viol">${viol}</ul></details>
<details><summary>Задачи · ${m.tasks.length}${chips(m)}</summary><ol class="tasks">${tasks}</ol></details>
</section>`;
}

const total = c.modules.reduce((n, m) => n + m.tasks.length, 0);
const free = c.modules.reduce((n, m) => n + m.tasks.filter((t) => t.owner === "свободна").length, 0);
const tiles = c.modules.map((m, i) => {
  const x = (i % 4) * 190 + 2, y = Math.floor(i / 4) * 62 + 2;
  return `<a href="#m-${slug(m.name)}"><g class="tile ${tone(m.score)}" data-tip="${esc(m.job + " Причины оценки: " + m.reasons.join("; "))}"><rect x="${x}" y="${y}" width="182" height="54" rx="8"/><text x="${x + 12}" y="${y + 22}" class="tn">${esc(short(m.name))}</text><text x="${x + 12}" y="${y + 42}" class="tm">${m.lines} строк · задач ${m.tasks.length}</text><text x="${x + 170}" y="${y + 34}" text-anchor="end" class="ts">${m.score}</text></g></a>`;
}).join("");
const co = c.council;
const rounds = Math.max(co.scores.neon.length, co.scores.astra.length, co.scores.fable.length);
const members = [["Gemini Neon", "neon"], ["GPT Astra", "astra"], ["Fable", "fable"]];
const council = co.rounds ? `<section data-block id="council"><h2><span>Совет</span><small>кругов: ${co.rounds} · оценка из 10</small></h2>
<svg viewBox="0 0 760 ${members.length * 34 + 4}" role="img" aria-label="Оценки совета по кругам">${members.map(([n, k], r) => {
  const y = r * 34 + 4, sc = co.scores[k];
  const cells = Array.from({ length: rounds }, (_, i) => { const v = sc[i], x = 170 + i * 150; return `<g class="tile ${v == null ? "" : v >= 8 ? "ok" : v >= 7 ? "mid" : "bad"}" data-tip="${esc(n + ", круг " + (i + 1) + ": " + (v == null ? "нет оценки — " + (co.absent?.[k] ?? "не ответил") : v + " из 10"))}"><rect x="${x}" y="${y}" width="140" height="26" rx="6"/><text x="${x + 70}" y="${y + 18}" text-anchor="middle">${v == null ? "нет оценки" : "круг " + (i + 1) + " · " + v}</text></g>`; }).join("");
  return `<g data-tip="${esc(n + ": оценки по кругам — " + (sc.join(", ") || "нет") + (co.absent?.[k] ? ". " + co.absent[k] : ""))}"><text x="4" y="${y + 18}" class="tn">${n}</text></g>${cells}`;
}).join("")}</svg>${co.dissent ? `<details><summary>Несогласие</summary><p class="job">${esc(co.dissent)}</p></details>` : ""}</section>` : "";
const top = (c.top ?? []).map((t, i) => `<div class="top" data-tip="${esc(t.text + " " + t.tip)}"><em>${i + 1}</em><div><b>${esc(t.title)}</b></div></div>`).join("");

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Разбор вглубь: Keeper</title>
<style>
:root{--bg:#fbfaf7;--fg:#1d1c1a;--mut:#6d6a63;--line:#dcd8cf;--card:#fff;--ok:#2e7d4f;--mid:#b07a12;--bad:#b3402e;--okb:#e5f2ea;--midb:#f8eed6;--badb:#f7e2dd;--acc:#3556a8}
@media(prefers-color-scheme:dark){:root{--bg:#171614;--fg:#ece9e2;--mut:#a09c93;--line:#3a3833;--card:#201f1c;--ok:#6fc492;--mid:#e0b04e;--bad:#ea8672;--okb:#1e3327;--midb:#3a3018;--badb:#40211b;--acc:#8ea8ee}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 14px 60px}
h1{font-size:24px;margin:0 0 4px}h2{font-size:18px;margin:0 0 6px;display:flex;align-items:baseline;gap:10px}h2 small{color:var(--mut);font-weight:400;font-size:13px}h2 .sc{margin-left:auto}
h3{font-size:13px;margin:14px 0 6px;color:var(--mut);font-weight:600}
section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:16px 0}
.job{margin:0 0 10px;color:var(--mut)}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}.chips span{border:1px solid var(--line);border-radius:999px;padding:3px 10px;font-size:13px;background:var(--card)}
svg{width:100%;height:auto;display:block}
svg text{font:12px system-ui,sans-serif;fill:var(--fg)}
.nb rect{fill:var(--bg);stroke:var(--line)}.nb.me rect{fill:var(--acc);stroke:var(--acc)}.nb.me text{fill:#fff;font-weight:600}
.ar{fill:none;stroke:var(--mut);stroke-width:1.2}.arh{fill:var(--mut)}
.tile rect{stroke:var(--line);fill:var(--bg)}.tile.ok rect{fill:var(--okb)}.tile.mid rect{fill:var(--midb)}.tile.bad rect{fill:var(--badb)}
.tile .tn{font-weight:600;font-size:14px}.tile .tm{font-size:11px;fill:var(--mut)}.tile .ts{font-size:24px;font-weight:700}
.tile.ok .ts{fill:var(--ok)}.tile.mid .ts{fill:var(--mid)}.tile.bad .ts{fill:var(--bad)}
.sc{font-size:14px;border-radius:999px;padding:2px 10px}.sc.ok{background:var(--okb);color:var(--ok)}.sc.mid{background:var(--midb);color:var(--mid)}.sc.bad{background:var(--badb);color:var(--bad)}
.axes{display:grid;grid-template-columns:repeat(4,1fr);gap:6px 12px;margin-top:12px}
.ax{display:flex;flex-direction:column;gap:3px;font-size:12px;color:var(--mut);cursor:pointer}
.ax b{display:flex;gap:4px}.ax i{width:14px;height:14px;border-radius:50%;border:1.5px solid var(--line)}
.ax.ok i.on{background:var(--ok);border-color:var(--ok)}.ax.mid i.on{background:var(--mid);border-color:var(--mid)}.ax.bad i.on{background:var(--bad);border-color:var(--bad)}
ul.viol,ol.tasks{list-style:none;margin:0;padding:0}
.viol li{padding:6px 0 6px 12px;border-left:3px solid var(--bad);margin:6px 0;font-size:14px;cursor:pointer}
.tasks li{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;padding:7px 0;border-top:1px solid var(--line);font-size:14px;cursor:pointer}
.tasks li em{font-style:normal;color:var(--mut);width:26px;flex:none}.tasks li span{flex:1 1 380px}
u{text-decoration:none;font-size:12px;border-radius:6px;padding:1px 7px;border:1px solid var(--line);white-space:nowrap}
u.ow.free{background:var(--okb);color:var(--ok);border-color:transparent}u.sv{background:var(--badb);color:var(--bad);border-color:transparent}
[data-tip]:hover{filter:brightness(.97)}
.top{display:flex;gap:12px;padding:10px 0;border-top:1px solid var(--line);cursor:pointer}.top:first-of-type{border-top:0}.top em{font-style:normal;font-size:22px;font-weight:700;color:var(--bad);width:22px}.top b{display:block}.top span{color:var(--mut);font-size:14px}
details{margin-top:12px}summary{cursor:pointer;font-size:14px;font-weight:600;color:var(--mut)}summary u{font-weight:400;margin-left:6px}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;padding:6px 8px;border-top:1px solid var(--line)}th{color:var(--mut);font-weight:600;border-top:0}
@media(max-width:560px){.axes{grid-template-columns:repeat(2,1fr)}}
</style></head><body><main>
<h1>Разбор вглубь: Keeper</h1>
<div class="chips"><span>12 модулей · 2 591 строка</span><span>задач ${total}: свободных ${free}, потокам ${total - free}</span><span>тесты: гонок 0, покрытие 78,8 %</span><span>журнал: 11 885 строк за 24 дня</span></div>
<section data-block id="overview"><h2><span>Модули и оценки</span><small>из 5 · нажмите на модуль</small></h2>
<svg viewBox="0 0 760 ${Math.ceil(c.modules.length / 4) * 62 + 2}" role="img" aria-label="Оценки модулей">${tiles}</svg></section>
${top ? `<section data-block id="top"><h2><span>Три самые тяжёлые находки</span></h2>${top}</section>` : ""}
${council}
${c.modules.map(card).join("\n")}
</main></body></html>
`;
fs.writeFileSync(path.join(dir, "index.html"), html);
console.log("index.html", html.length, "байт; задач", total, "свободных", free);
