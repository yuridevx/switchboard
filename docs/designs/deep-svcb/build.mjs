// Сборка cards.json и index.html из data.mjs и council.json: node docs/designs/deep-svcb/build.mjs
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { commit, group, modules } from "./data.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const council = existsSync(join(here, "council.json")) ? JSON.parse(readFileSync(join(here, "council.json"), "utf8")) : { rounds: 0, scores: { neon: [], astra: [], fable: [] }, dissent: "" };

/** Тяжесть и порядок задач: чего нет в таблице — «прочее» и без условий. */
const SEVERITY = {
  безопасность: ["archive-1", "sites-1", "ledger-2", "prefs-1", "files-1", "core-index-1"],
  "потеря данных": ["analytics-2", "sites-3", "records-1"],
  гонка: ["sites-2", "sites-4", "reach-3", "oauth-1"],
  граница: ["mcp-2", "analytics-3", "archive-2", "archive-5", "hooks-1", "entrance-1", "entrance-2", "prefs-2", "env-1", "env-2", "index-1", "github-3", "obs-1", "records-2"],
};
const AFTER = {
  "mcp-3": ["mcp-1"], "reach-5": ["reach-1", "reach-2", "reach-3", "reach-4"], "archive-4": ["r2-2"], "obs-3": ["obs-1", "obs-2"],
  "github-3": ["hooks-1"], "entrance-3": ["entrance-1", "entrance-2", "archive-2"], "r2-2": ["r2-1"],
};
const sevOf = (id) => Object.entries(SEVERITY).find(([, ids]) => ids.includes(id.replace("svcb-", "")))?.[0] ?? "прочее";
for (const m of modules) for (const k of m.tasks) { k.severity = sevOf(k.id); k.after = (AFTER[k.id.replace("svcb-", "")] ?? []).map((x) => `svcb-${x}`); }

writeFileSync(join(here, "cards.json"), JSON.stringify({ group, commit, modules, council }, null, 1) + "\n");

/* ===== страница ===== */
const HUMAN = {
  "services/mcp": "Сервер инструментов", "services/reach": "Связь с людьми", "services/analytics": "История флота", "services/archive": "Архив точек",
  "services/sites": "Сайты флота", "services/obs": "Наблюдение", "services/github": "Приложение GitHub", "services/hooks": "Входы снаружи",
  "services/page": "Меры страницы", "services/ledger": "Журнал флота", "services/prefs": "Настройки", "services/files": "Файлы",
  "services/index": "Список модулей", "services/core/entrance": "Вход служб", "services/core/records": "Записи модуля", "services/core/r2": "Хранилище файлов",
  "services/core/oauth": "Вход OAuth", "services/core/env": "Окружение", "services/core/index": "Точка входа",
  "services/factory": "Фабрика", "services/docs": "Документы", "services/clock": "Часы", "services/keys": "Ключи", "services/builds": "Сборки", "services/strategy": "План аккаунтов",
  "services/stand": "Стенд тестов", "platform/contract": "Платформа", "host/core/kernel": "Ядро Host", "host/core/journal": "Журнал Host", "host/core/sessions": "Сессии Host",
  "host/points": "Точки Host", "host/files": "Файлы Host", "host/profiles": "Профили Host", "host/machine": "Числа машины", "host/proxy": "Посредник Host", "keeper/link": "Keeper",
  "web/screens": "Экраны страницы", "web/shell": "Оболочка страницы", "web/session": "Экран сессии", "web/api": "Клиент страницы", "web/common": "Страница", "web/lib": "Панель сайта",
  "protocol/define": "Договор запросов", "protocol/tools": "Описания инструментов", "protocol/frame": "Кадр", "protocol/log": "Журнал одной формы",
  "protocol/contracts/talk": "Договор разговора", "protocol/contracts/note": "Договор замечаний",
};
const human = (n) => HUMAN[n] ?? n;
const AXES = [["cohesion", "связность"], ["clarity", "понятность"], ["dups", "дубли"], ["dead", "мёртвый код"], ["errors", "ошибки"], ["concurrency", "конкурентность"], ["nosnapshot", "без слепков"], ["tests", "тесты"]];
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const tone = (n) => (n >= 4 ? "ok" : n === 3 ? "mid" : "bad");
const slug = (n) => n.replace(/[^a-z0-9]+/g, "-");
const idOf = (id) => id.replace(/^svcb-/, "").replace(/-(\d+)$/, " №$1");
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function border(m) {
  const L = m.calledBy.slice(0, 7), R = m.calls.slice(0, 7), rows = Math.max(L.length, R.length, 1), h = rows * 28 + 16, mid = h / 2;
  const box = (x, y, w, label, tip, cls = "") => `<g class="node ${cls}" data-tip="${esc(tip)}"><rect x="${x}" y="${y}" width="${w}" height="22" rx="5"/><text x="${x + w / 2}" y="${y + 15}" text-anchor="middle">${esc(cut(label, 26))}</text></g>`;
  const yOf = (i, n) => mid - (n * 28) / 2 + i * 28 + 3;
  let out = "";
  L.forEach((n, i) => { const y = yOf(i, L.length); out += box(4, y, 200, human(n), `Зовёт модуль: ${n}`) + `<path class="arrow" data-tip="${esc(human(n))} зовёт «${esc(human(m.name))}»" d="M204 ${y + 11} L262 ${mid}" marker-end="url(#ah)"/>`; });
  R.forEach((n, i) => { const y = yOf(i, R.length); out += box(516, y, 200, human(n), `Модуль зовёт: ${n}`) + `<path class="arrow" data-tip="«${esc(human(m.name))}» зовёт: ${esc(human(n))}" d="M458 ${mid} L514 ${y + 11}" marker-end="url(#ah)"/>`; });
  out += box(264, mid - 11, 192, human(m.name), `${m.name} · ${m.lines} строк. Отдаёт: ${m.gives.join("; ")}`, "self");
  const more = (list) => (list.length > 7 ? ` и ещё ${list.length - 7}` : "");
  return `<svg viewBox="0 0 720 ${h}" role="img" aria-label="Граница модуля">${out}</svg>` + (more(m.calledBy) || more(m.calls) ? `<p class="more">слева${more(m.calledBy) || " — все"}, справа${more(m.calls) || " — все"}</p>` : "");
}

function axes(m) {
  let out = "";
  AXES.forEach(([key, label], i) => {
    const x = (i % 4) * 180, y = Math.floor(i / 4) * 44, a = m.axes[key];
    let dots = "";
    for (let d = 0; d < 5; d++) dots += `<circle cx="${x + 10 + d * 16}" cy="${y + 30}" r="5.5" class="${d < a.score ? "on " + tone(a.score) : "off"}"/>`;
    out += `<g class="node axis" data-tip="${esc(`${label}: ${a.score} из 5. ${a.why} — ${a.where}`)}"><rect x="${x}" y="${y}" width="172" height="40" rx="5" class="hit"/><text x="${x + 4}" y="${y + 14}">${label}</text>${dots}<text x="${x + 96}" y="${y + 34}" class="num">${a.score}</text></g>`;
  });
  return `<svg viewBox="0 0 720 88" role="img" aria-label="Оси качества">${out}</svg>`;
}

const SEV_TONE = { безопасность: "bad", "потеря данных": "bad", гонка: "mid", граница: "mid", прочее: "off" };
function card(m) {
  const tasks = m.tasks.map((k) => `<li><b>${idOf(k.id)}</b> · ${k.size} · ${k.severity} · ${k.owner}${k.after.length ? ` · после ${k.after.map(idOf).join(", ")}` : ""}<br>${esc(k.what)}<br><i>где:</i> ${esc(k.where)}<br><i>почему:</i> ${esc(k.why)}<br><i>проверка:</i> ${esc(k.check)}</li>`).join("");
  const viol = m.violations.map((x) => `<li>${esc(x.what)} — ${esc(x.where)}</li>`).join("");
  const chips = Object.entries(m.tasks.reduce((c, k) => ((c[k.severity] = (c[k.severity] ?? 0) + 1), c), {})).map(([s, n]) => `<span class="chip ${SEV_TONE[s]}">${s} · ${n}</span>`).join("");
  return `<section data-block id="m-${slug(m.name)}" class="card">
<h2><span class="score ${tone(m.score)}" data-tip="${esc(`Оценка ${m.score} из 5. ${m.reasons.join("; ")}.`)}">${m.score}</span>${esc(human(m.name))}</h2>
<p class="job">${esc(m.job)}</p>
${border(m)}
${axes(m)}
<p class="chips">${chips}</p>
<details><summary>Нарушения границы · ${m.violations.length}</summary><ul>${viol || "<li>не найдено</li>"}</ul></details>
<details><summary>Задачи · ${m.tasks.length}</summary><ul>${tasks}</ul></details>
</section>`;
}

function overview() {
  const w = 138, h = 54, per = 5;
  let out = "";
  modules.forEach((m, i) => {
    const x = (i % per) * (w + 7) + 2, y = Math.floor(i / per) * (h + 8) + 2;
    out += `<a href="#m-${slug(m.name)}"><g class="node tile ${tone(m.score)}" data-tip="${esc(`${m.name}: ${m.score} из 5, задач ${m.tasks.length}. ${m.reasons[0]}.`)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7"/><text x="${x + 8}" y="${y + 20}">${esc(cut(human(m.name), 17))}</text><text x="${x + 8}" y="${y + 42}" class="big">${m.score}</text><text x="${x + w - 8}" y="${y + 42}" text-anchor="end" class="sub">задач ${m.tasks.length}</text></g></a>`;
  });
  const rows = Math.ceil(modules.length / per);
  return `<svg viewBox="0 0 720 ${rows * (h + 8)}" role="img" aria-label="Оценки модулей">${out}</svg>`;
}

const all = modules.flatMap((m) => m.tasks);
const bySev = (s) => all.filter((k) => k.severity === s).length;
const HEAVY = [
  ["Хозяина можно подставить", "Три запроса верят слову звонящего или не спрашивают прав: перенос сессии архива проходит с чужим именем владельца, адрес документов проекта стирает любой участник, сбой части объявляет любой участник.", "svcb-archive-1, svcb-sites-1, svcb-ledger-2, svcb-prefs-1"],
  ["Хранилище по адресу без входа", "Три адреса без пропуска принимают любое имя флота, и первый же запрос заводит под него объект с таблицами — до проверки секрета или подписи.", "svcb-core-index-1"],
  ["Слепок позывного и потерянная страница", "Запись сайта помнит позывной автора на момент выкладки и пишется без условия: тикет с комментариями уходит убранной сессии, а из двух одновременных записей страниц одна пропадает.", "svcb-sites-2, svcb-sites-3"],
];
const heavy = HEAVY.map(([title, text, ids], i) => `<g class="node heavy" data-tip="${esc(`${text} Задачи: ${ids.split(", ").map(idOf).join(", ")}.`)}"><rect x="${i * 242 + 2}" y="2" width="232" height="58" rx="7"/><text x="${i * 242 + 12}" y="24" class="n">${i + 1}</text><text x="${i * 242 + 30}" y="24">${esc(cut(title, 27))}</text><text x="${i * 242 + 12}" y="46" class="sub">${ids.split(", ").length} ${ids.split(", ").length === 1 ? "задача" : "задачи"} · нажми</text></g>`).join("");

const who = [["neon", "Gemini Neon"], ["astra", "GPT Astra"], ["fable", "Fable"]];
const rounds = Math.max(council.rounds, 1);
let councilSvg = "";
who.forEach(([k, label], r) => {
  councilSvg += `<text x="6" y="${r * 30 + 22}">${label}</text>`;
  for (let c = 0; c < rounds; c++) { const sc = council.scores[k][c]; councilSvg += `<g class="node" data-tip="${esc(`${label}, круг ${c + 1}: ${sc ?? "нет оценки"}${sc ? " из 10" : ""}`)}"><rect x="${150 + c * 90}" y="${r * 30 + 5}" width="80" height="24" rx="5"/><text x="${190 + c * 90}" y="${r * 30 + 22}" text-anchor="middle">${sc ?? "—"}</text></g>`; }
});

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Разбор вглубь: модули служб и ядро служб</title>
<style>
:root{--bg:#fbfaf7;--ink:#1f2328;--mut:#6a737d;--line:#d8d4c8;--box:#fff;--ok:#2e7d4f;--mid:#b7791f;--bad:#c0392b;--self:#e7eefc;--tip:#1f2328;--tipink:#fff}
@media (prefers-color-scheme:dark){:root{--bg:#16181c;--ink:#e6e6e6;--mut:#9aa3ad;--line:#3a3f47;--box:#1f2329;--ok:#5fbf86;--mid:#e0a94a;--bad:#ef7b6c;--self:#27324a;--tip:#e6e6e6;--tipink:#16181c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:16px 20px 80px}h1{font-size:22px;margin:8px 0 4px}h2{font-size:17px;margin:0 0 6px;display:flex;align-items:center;gap:10px}
p{margin:6px 0}.lead{color:var(--mut)}svg{width:100%;height:auto;display:block;margin:8px 0;font-size:12px}
svg text{fill:var(--ink)}svg .sub{fill:var(--mut);font-size:11px}svg .big{font-size:18px;font-weight:700}svg .num{font-size:11px;fill:var(--mut)}svg .n{font-weight:700}
.node rect{fill:var(--box);stroke:var(--line)}.node.self rect{fill:var(--self);stroke:var(--ink)}.node .hit{fill:transparent;stroke:none}.node{cursor:pointer}.node:hover rect{stroke:var(--ink)}
.arrow{stroke:var(--mut);stroke-width:1.2;fill:none;cursor:pointer}.arrow:hover{stroke:var(--ink);stroke-width:2}
circle.off{fill:none;stroke:var(--line)}circle.on.ok{fill:var(--ok)}circle.on.mid{fill:var(--mid)}circle.on.bad{fill:var(--bad)}
.tile.ok rect{stroke:var(--ok)}.tile.mid rect{stroke:var(--mid);stroke-width:1.6}.tile.bad rect{stroke:var(--bad);stroke-width:2}.heavy rect{stroke:var(--bad)}
.card{border-top:1px solid var(--line);padding:18px 0 6px;margin-top:14px}.job{color:var(--mut)}.more{color:var(--mut);font-size:12px;margin:0}
.score{display:inline-flex;width:28px;height:28px;border-radius:50%;align-items:center;justify-content:center;color:#fff;font-size:15px;cursor:pointer}
.score.ok{background:var(--ok)}.score.mid{background:var(--mid)}.score.bad{background:var(--bad)}
.chip{display:inline-block;border:1px solid var(--line);border-radius:10px;padding:1px 9px;margin:0 6px 4px 0;font-size:12px}.chip.bad{border-color:var(--bad)}.chip.mid{border-color:var(--mid)}
details{margin:6px 0}summary{cursor:pointer;color:var(--mut)}details ul{padding-left:18px;margin:6px 0}details li{margin:0 0 10px;overflow-wrap:anywhere}
#tip{position:absolute;max-width:340px;background:var(--tip);color:var(--tipink);padding:8px 10px;border-radius:7px;font-size:13px;line-height:1.35;z-index:9;display:none;overflow-wrap:anywhere}
#tip:after{content:"";position:absolute;left:var(--ax,20px);border:6px solid transparent}#tip.up:after{top:100%;border-top-color:var(--tip)}#tip.down:after{bottom:100%;border-bottom-color:var(--tip)}
</style></head><body><main>
<svg width="0" height="0" style="position:absolute"><defs><marker id="ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="currentColor"/></marker></defs></svg>
<section data-block id="top">
<h1>Разбор вглубь: модули служб и ядро служб</h1>
<p class="lead">${modules.length} карточек · ${modules.reduce((n, m) => n + m.lines, 0)} строк кода прочитано целиком · ${all.length} задач качества. Нажми на узел — пояснение с местом в коде.</p>
${overview()}
</section>
<section data-block id="heavy" class="card">
<h2>Три самые тяжёлые находки</h2>
<svg viewBox="0 0 728 64" role="img" aria-label="Тяжёлые находки">${heavy}</svg>
<p class="chips"><span class="chip bad">безопасность · ${bySev("безопасность")}</span><span class="chip bad">потеря данных · ${bySev("потеря данных")}</span><span class="chip mid">гонка · ${bySev("гонка")}</span><span class="chip mid">граница · ${bySev("граница")}</span><span class="chip">прочее · ${bySev("прочее")}</span></p>
</section>
${modules.map(card).join("\n")}
<section data-block id="council" class="card">
<h2>Совет</h2>
<p class="job">Кругов: ${council.rounds}.${council.dissent ? " Несогласный: " + esc(council.dissent) : ""}</p>
<svg viewBox="0 0 720 100" role="img" aria-label="Оценки совета">${councilSvg}</svg>
<details><summary>Откуда числа</summary><ul><li>Код читался на коммите ${commit.slice(0, 8)} ветки main.</li><li>Журнал прода: 201 отказ запросам за 2,6 суток, из них приём журналов — 7, чтение истории — 3; 5 отказов записи документа 30 нояб. со словом сбоя хранилища при нарушении ключа.</li><li>Архив прода: 41 сессия, 476 точек, 2 290 блоков, 1,14 ГБ; у одной машины 313 точек и 1 668 блоков.</li></ul></details>
</section>
</main><div id="tip"></div>
<script>
(function(){var tip=document.getElementById("tip"),cur=null;
function hide(){tip.style.display="none";cur=null}
document.addEventListener("click",function(e){var el=e.target.closest("[data-tip]");if(!el||el===cur){hide();return}
cur=el;tip.textContent=el.getAttribute("data-tip");tip.style.display="block";
var r=el.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight,x=Math.max(8,Math.min(r.left+r.width/2-w/2,document.documentElement.clientWidth-w-8)),up=r.top>h+12;
tip.className=up?"up":"down";tip.style.left=x+window.scrollX+"px";tip.style.top=(up?r.top-h-8:r.bottom+8)+window.scrollY+"px";
tip.style.setProperty("--ax",Math.max(10,Math.min(r.left+r.width/2-x-6,w-22))+"px")});
window.addEventListener("scroll",hide,{passive:true})})();
</script>
</body></html>
`;
writeFileSync(join(here, "index.html"), html);
console.log(`модулей ${modules.length}, задач ${all.length}, строк ${modules.reduce((n, m) => n + m.lines, 0)}`);
