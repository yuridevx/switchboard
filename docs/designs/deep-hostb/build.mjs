// Страница разбора группы из cards.json: node build.mjs — пишет index.html рядом с собой.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const d = JSON.parse(fs.readFileSync(path.join(here, "cards.json"), "utf8"));
const raw = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** Видимый текст: имена инструментов — человеческими словами. */
const esc = (s) => raw(String(s).replace(/ticket_set done/g, "вердиктом «сдал»").replace(/ticket_set/g, "вердикт тикета"));
const slug = (n) => n.replace(/[^a-z]+/g, "-");
const short = (n) => n.replace(/^host\//, "");
const AXES = { cohesion: "одно дело", clarity: "понятность", dups: "дубли", dead: "мёртвый код", errors: "ошибки", concurrency: "конкурентность", nosnapshot: "без слепков", tests: "тесты" };
const SEV = { "безопасность": "sev-a", "потеря данных": "sev-a", "гонка": "sev-b", "граница": "sev-c", "прочее": "sev-d" };
const tone = (s) => (s <= 2 ? "bad" : s === 3 ? "mid" : "good");
const dots = (s) => `<span class="dots ${tone(s)}" aria-label="${s} из 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= s ? "on" : ""}"></i>`).join("")}</span>`;
/** Подпись узла рисунка: не длиннее n знаков. */
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/** Граница рисунком: кто зовёт → модуль → кого зовёт. */
function boundary(m) {
  const L = m.calledBy, R = m.calls, rows = Math.max(L.length, R.length, 1), h = rows * 30 + 20, mid = h / 2;
  const y = (i, n) => mid - ((n - 1) * 30) / 2 + i * 30;
  const box = (x, yy, w, label, tip, cls = "") => `<g class="node ${cls}" data-tip="${esc(tip)}"><rect x="${x}" y="${yy - 12}" width="${w}" height="24" rx="6"/><text x="${x + w / 2}" y="${yy + 4}" text-anchor="middle">${esc(cut(label, Math.floor(w / 7)))}</text></g>`;
  const arrow = (x1, y1, x2, y2, tip) => `<path class="edge" d="M${x1} ${y1} C${(x1 + x2) / 2} ${y1} ${(x1 + x2) / 2} ${y2} ${x2 - 6} ${y2}" marker-end="url(#ah-${slug(m.name)})" data-tip="${esc(tip)}"/>`;
  return `<svg class="bound" viewBox="0 0 720 ${h}" role="img" aria-label="Граница модуля ${esc(short(m.name))}">
<defs><marker id="ah-${slug(m.name)}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="ahead"/></marker></defs>
${L.map((n, i) => arrow(200, y(i, L.length), 280, mid, `${n} зовёт ${short(m.name)}`)).join("")}
${R.map((n, i) => arrow(440, mid, 520, y(i, R.length), `${short(m.name)} зовёт ${n}`)).join("")}
${L.map((n, i) => box(20, y(i, L.length), 180, n, `Зовёт модуль: ${n}`)).join("")}
${box(280, mid, 160, short(m.name), m.job, "self")}
${R.map((n, i) => box(520, y(i, R.length), 180, n, `Модуль зовёт: ${n}`)).join("")}
</svg>`;
}

function card(m) {
  const id = slug(m.name);
  return `<section class="card" data-block id="m-${id}">
<header><h2>${esc(short(m.name))}</h2>${dots(m.score)}<span class="num">${m.score} из 5</span><span class="meta">${m.lines} строк · задач ${m.tasks.length}</span></header>
<p class="job">${esc(m.job)}</p>
${boundary(m)}
<details><summary>Что отдаёт наружу: ${m.gives.length}</summary><div class="chips">${m.gives.map((g) => `<span class="chip" data-tip="${esc(g)}">${esc(cut(g, 58))}</span>`).join("")}</div></details>
<h3>Оси качества</h3>
<div class="axes">${Object.entries(m.axes).map(([k, a]) => `<div class="axis" data-tip="${esc(`${a.why} — ${a.where}`)}"><span class="an">${AXES[k]}</span>${dots(a.score)}</div>`).join("")}</div>
${m.jobs ? `<h3>Дела по отдельности</h3><div class="axes">${m.jobs.map((j) => `<div class="axis" data-tip="${esc(`${j.why} — ${j.where}`)}"><span class="an">${esc(j.name)}</span>${dots(j.score)}</div>`).join("")}</div>` : ""}
<details><summary>Причины оценки: ${m.reasons.length}</summary><ol class="why">${m.reasons.map((r) => `<li>${esc(r)}</li>`).join("")}</ol></details>
<details><summary>Нарушения границы: ${m.violations.length}</summary><ul class="viol">${m.violations.map((v) => `<li data-tip="${esc(v.where)}">${esc(v.what)}</li>`).join("")}</ul></details>
<details><summary>Задачи: ${m.tasks.length}</summary><div class="tasks">${m.tasks.map((t, i) => `<div class="task" data-task="${esc(t.id)}" data-tip="${esc(`Почему: ${t.why}. Проверка: ${t.check}. Где: ${t.where}`)}"><span class="size">${t.size}</span><span class="sev ${SEV[t.severity] ?? "sev-d"}">${esc(t.severity ?? "")}</span><span class="own">${esc(t.owner)}</span><p><b>${i + 1}.</b> ${esc(t.what)}</p><p class="chk">${esc(t.check)}</p></div>`).join("")}</div></details>
</section>`;
}

/** Карта группы: модули и связи по имени. */
function map() {
  const pos = { "host/chat": [250, 40], "host/chat-ask": [470, 40], "host/work": [30, 130], "host/docs": [470, 130], "host/points": [30, 220], "host/profiles": [470, 220], "host/modules-index": [250, 220], "host/files": [250, 130] };
  const mods = Object.fromEntries(d.modules.map((m) => [m.name, m]));
  const links = [
    ["M450 62 L464 62", "chat отдаёт вопросы человеку своему файлу ask"],
    ["M350 84 L350 124", "chat кладёт файлы сообщения через модуль файлов — сосед берётся по имени"],
    ["M230 152 L244 152", "work кладёт файлы тикета через модуль файлов — сосед берётся по имени"],
    ["M470 152 L456 152", "docs кладёт и берёт файл документа через модуль файлов — сосед берётся по имени"],
    ["M130 130 C130 62 190 62 244 62", "work спрашивает у chat, кто дал задачу и начал ли ход человек, — по таблицам в памяти chat"],
    ["M570 130 C570 100 440 110 422 90", "docs берёт у chat слово человека идущего хода — по таблицам в памяти chat"],
    ["M230 232 C270 232 300 210 318 180", "points зовёт функции обмена с хранилищем из договора модуля файлов"],
  ];
  const node = (n) => {
    const m = mods[n], [x, y] = pos[n];
    return m
      ? `<a href="#m-${slug(n)}"><g class="node ${tone(m.score)}" data-tip="${esc(`${m.job}. Оценка ${m.score} из 5, задач ${m.tasks.length}`)}"><rect x="${x}" y="${y}" width="200" height="44" rx="8"/><text x="${x + 100}" y="${y + 19}" text-anchor="middle">${esc(short(n))}</text><text class="sub" x="${x + 100}" y="${y + 35}" text-anchor="middle">${m.score} из 5 · задач ${m.tasks.length}</text></g></a>`
      : `<g class="node out" data-tip="Модуль файлов — сосед из другой группы: его зовут три модуля этой"><rect x="${x}" y="${y}" width="200" height="44" rx="8"/><text x="${x + 100}" y="${y + 27}" text-anchor="middle">${esc(short(n))} (сосед)</text></g>`;
  };
  return `<svg class="map" viewBox="0 0 700 290" role="img" aria-label="Карта группы">
<defs><marker id="am" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="ahead"/></marker></defs>
${links.map(([p, tip]) => `<path class="edge" d="${p}" marker-end="url(#am)" data-tip="${esc(tip)}"/>`).join("")}
${Object.keys(pos).map(node).join("")}
</svg>`;
}

const total = d.modules.reduce((n, m) => n + m.tasks.length, 0);
const C = d.council, names = { neon: "Gemini Neon", astra: "GPT Astra", fable: "Fable" };
const council = C.rounds
  ? `<section class="card" data-block id="council"><header><h2>Совет</h2><span class="meta">кругов: ${C.rounds}</span></header>
<div class="axes">${Object.entries(names).map(([k, n]) => `<div class="crow"><span class="an">${n}</span><span class="aw">${C.scores[k].every((s) => s === null) ? esc(C.neonPath ?? "нет оценки") : C.scores[k].map((s, i) => `круг ${i + 1}: ${s === null ? "нет оценки" : `${s} из 10`}`).join(" · ")}</span></div>`).join("")}</div>
${C.dissent ? `<p class="job">Несогласие: ${esc(C.dissent)}</p>` : ""}${C.taken ? `<details><summary>Принято от совета</summary><ul class="viol">${C.taken.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}${C.declined ? `<details><summary>Не принято</summary><ul class="viol">${C.declined.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}</section>`
  : "";

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Разбор вглубь: модули Host — разговор, тикеты, документы, точки, кусочки</title>
<style>
:root{--bg:#fff;--fg:#1c1e21;--mut:#6b7280;--line:#d9dde3;--card:#f7f8fa;--good:#2e8b57;--mid:#c58a00;--bad:#c0392b;--acc:#2f6fde}
@media (prefers-color-scheme:dark){:root{--bg:#15171a;--fg:#e6e8eb;--mut:#9aa3ae;--line:#30353c;--card:#1d2025;--good:#58b684;--mid:#e0ad3a;--bad:#e8695c;--acc:#7aa7f5}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:24px;margin:0 0 6px}h2{font-size:19px;margin:0}h3{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--mut);margin:18px 0 6px}
.lead{color:var(--mut);margin:0 0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:16px 0}
.card header{display:flex;flex-wrap:wrap;align-items:center;gap:10px}.num{font-weight:600}.meta{color:var(--mut);font-size:13px;margin-left:auto}
.job{margin:8px 0 10px}
svg{width:100%;height:auto;display:block}
.node rect{fill:var(--bg);stroke:var(--line);stroke-width:1.5}.node text{font-size:13px;fill:var(--fg)}.node .sub{font-size:11px;fill:var(--mut)}
.node.self rect{stroke:var(--acc);stroke-width:2}.node.bad rect{stroke:var(--bad);stroke-width:2}.node.mid rect{stroke:var(--mid);stroke-width:2}.node.good rect{stroke:var(--good);stroke-width:2}.node.out rect{stroke-dasharray:4 3}
.node:hover rect,.axis:hover,.task:hover,.chip:hover{filter:brightness(.96)}
.edge{fill:none;stroke:var(--mut);stroke-width:1.5}.edge:hover{stroke:var(--acc);stroke-width:2.5}.ahead{fill:var(--mut)}
.dots{display:inline-flex;gap:3px}.dots i{width:10px;height:10px;border-radius:50%;border:1.5px solid var(--line)}
.dots.good i.on{background:var(--good);border-color:var(--good)}.dots.mid i.on{background:var(--mid);border-color:var(--mid)}.dots.bad i.on{background:var(--bad);border-color:var(--bad)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.chip{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:2px 9px;background:var(--bg)}
.axes{display:grid;grid-template-columns:1fr 1fr;gap:2px 16px}.axis{display:grid;grid-template-columns:1fr 74px;gap:8px;align-items:center;padding:4px 6px;border-radius:6px;cursor:pointer}
.an{font-size:13px}.aw{font-size:12px;color:var(--mut)}
.crow{display:grid;grid-template-columns:150px 1fr;gap:8px;padding:4px 6px}
details{margin:10px 0 0}summary{cursor:pointer;font-size:13px;color:var(--mut)}details[open]>summary{margin-bottom:8px}
.why{margin:0;padding-left:20px}.why li{margin:3px 0}
.viol{margin:0;padding-left:18px}.viol li{margin:6px 0}
code{display:block;font:11px/1.4 ui-monospace,monospace;color:var(--mut);overflow-wrap:anywhere}
.tasks{display:grid;gap:8px}.task{background:var(--bg);border:1px solid var(--line);border-radius:8px;padding:8px 10px;cursor:pointer}
.task p{margin:4px 0}.chk{font-size:12px;color:var(--mut)}
.size,.sev,.own{display:inline-block;font-size:11px;border-radius:4px;padding:1px 6px;margin-right:6px;border:1px solid var(--line)}
.size{font-weight:700}.sev-a{color:var(--bad);border-color:var(--bad)}.sev-b{color:var(--mid);border-color:var(--mid)}.sev-c{color:var(--acc);border-color:var(--acc)}
.rows{display:grid;gap:4px}.row{display:grid;grid-template-columns:150px 74px 1fr;gap:8px;align-items:center;text-decoration:none;color:inherit;padding:3px 6px;border-radius:6px}.row:hover{background:var(--bg)}
.top li{margin:8px 0}
@media (max-width:560px){.axes{grid-template-columns:1fr}.row{grid-template-columns:112px 70px 1fr}}
</style></head><body><main>
<h1>Разбор вглубь: модули Host, группа вторая</h1>
<p class="lead">Разговор, вопросы человеку, тикеты, документы, точки архива, кусочки профиля и список модулей. Прочитано целиком 2 359 строк на коммите ${esc(d.commit.slice(0, 8))}; числа — журнал машины за 14 дней. Нажатие на узел, ось или задачу показывает основание с местом в коде.</p>

<section class="card" data-block id="map"><header><h2>Карта группы</h2><span class="meta">модулей ${d.modules.length} · задач ${total}</span></header>
${map()}
<div class="rows">${d.modules.map((m) => `<a class="row" href="#m-${slug(m.name)}"><span class="an">${esc(short(m.name))}</span>${dots(m.score)}<span class="aw">задач ${m.tasks.length}</span></a>`).join("")}</div>
</section>

<section class="card" data-block id="top"><header><h2>Три самые тяжёлые находки</h2></header>
<ol class="top">${d.top.map((t) => `<li data-tip="${esc(`${t.text}. Где: ${t.where}`)}"><details><summary><b>${esc(t.title)}</b></summary>${esc(t.text)}</details></li>`).join("")}</ol>
</section>
${council}
${d.modules.map(card).join("\n")}
</main></body></html>
`;
fs.writeFileSync(path.join(here, "index.html"), html);
console.log("index.html", html.length);
