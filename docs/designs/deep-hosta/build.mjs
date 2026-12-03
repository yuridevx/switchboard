// Страница разбора группы hosta из cards.json: node build.mjs → index.html рядом.
import { readFileSync, writeFileSync } from "node:fs";

const here = new URL(".", import.meta.url);
const c = JSON.parse(readFileSync(new URL("cards.json", here), "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const TITLE = { "host/accounts": "Аккаунты", "host/proxy": "Посредник вызовов", "host/proxy-muse": "Переводчик протокола", "host/machine": "Машина", "host/shell": "Скрипты", "host/files": "Файлы" };
const ID = (m) => m.name.replace("host/", "");
const AXES = [["cohesion", "одно дело"], ["clarity", "понятность"], ["dups", "без дублей"], ["dead", "без мёртвого"], ["errors", "ошибки"], ["concurrency", "пределы и гонки"], ["nosnapshot", "без слепков"], ["tests", "тесты"]];
const WHO = [
  [/^host\/accounts$/, "аккаунты"], [/^host\/proxy$/, "посредник"], [/^host\/proxy-muse$/, "переводчик"], [/^host\/chat$/, "чат"], [/^host\/work$/, "работы и тикеты"],
  [/^host\/docs$/, "документы"], [/^host\/points$/, "точки архива"], [/^host\/machine$/, "машина"], [/^host\/files$/, "файлы"],
  [/^host\/core\/contract/, "договор ядра"], [/^host\/core\/engine/, "движок харнеса"], [/^host\/core\/(clock|meter|paths)/, "ядро мимо договора"], [/^host\/core/, "ядро Host"],
  [/^services\/keys$/, "служба ключей"], [/^services\/analytics$/, "история флота"], [/^services\/factory$/, "фабрика проекта"], [/^services\/prefs$/, "настройки флота"],
  [/^services\/obs$/, "наблюдение"], [/^services\/files$/, "хранилище файлов"], [/^services\/sites$/, "служба сайтов"], [/^services\/mcp$/, "инструменты флота"],
  [/^web\//, "страница"], [/^protocol\//, "общий договор"],
];
const who = (n) => WHO.find(([re]) => re.test(n))?.[1] ?? n;
const uniq = (list) => [...new Map(list.map((n) => [who(n), n])).keys()];
const tone = (s) => (s >= 4 ? "good" : s === 3 ? "mid" : "bad");
const dots = (s) => `<span class="dots ${tone(s)}" aria-label="${s} из 5">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= s ? "on" : ""}"></i>`).join("")}</span>`;
const SEV = { "безопасность": "bad", "потеря данных": "bad", "гонка": "mid", "граница": "mid", "прочее": "mute" };

function boundary(m) {
  const L = uniq(m.calledBy), R = uniq(m.calls);
  const rows = Math.max(L.length, R.length, 2), H = rows * 34 + 6, mid = H / 2;
  const y = (i, n) => (H - n * 34) / 2 + i * 34 + 3;
  const box = (x, yy, label, tip, cls = "n") => `<g data-tip="${esc(tip)}"><rect class="${cls}" x="${x}" y="${yy}" width="196" height="28" rx="8"/><text x="${x + 98}" y="${yy + 18}" text-anchor="middle" class="s2">${esc(label)}</text></g>`;
  let s = `<svg viewBox="0 0 728 ${H}" role="img" aria-label="Граница модуля"><defs><marker id="ar-${ID(m)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="var(--mute)"/></marker></defs>`;
  L.forEach((l, i) => {
    s += box(0, y(i, L.length), l, `Зовёт модуль «${TITLE[m.name]}»: ${l}.`);
    s += `<path class="a" marker-end="url(#ar-${ID(m)})" d="M196 ${y(i, L.length) + 14}L264 ${mid}"/>`;
  });
  R.forEach((r, i) => {
    const off = r === "ядро мимо договора";
    s += box(532, y(i, R.length), r, off ? "Импорт из ядра не через его договор: часы, счётчики или пути берутся прямо из файлов ядра." : `Модуль «${TITLE[m.name]}» зовёт: ${r}.`, off ? "n warn" : "n");
    s += `<path class="a" marker-end="url(#ar-${ID(m)})" d="M464 ${mid}L532 ${y(i, R.length) + 14}"/>`;
  });
  s += `<g data-tip="${esc(m.job)}"><rect class="n core" x="266" y="${mid - 22}" width="196" height="44" rx="10"/><text x="364" y="${mid + 5}" text-anchor="middle" class="t">${esc(TITLE[m.name])}</text></g></svg>`;
  return s;
}

const axes = (m) => `<div class="axes">${AXES.map(([k, label]) => { const a = m.axes[k]; return `<div class="axis" data-tip="${esc(`${a.why} Основание: ${a.where}.`)}"><span>${label}</span>${dots(a.score)}<b>${a.score}</b></div>`; }).join("")}</div>`;
const jobs = (m) => !m.jobs ? "" : `<details><summary>Дела по отдельности · ${m.jobs.length}</summary><div class="jobs">${m.jobs.map((j) => `<div class="job" data-tip="${esc(`${j.why}. Граница: ${j.boundary}. Где: ${j.where}.`)}"><span>${esc(j.name)}</span>${dots(j.score)}<b>${j.score}</b></div>`).join("")}</div></details>`;
const short = (t) => { const cut = t.split(/[:—]/)[0].trim(); return cut.length > 64 ? cut.slice(0, 61) + "…" : cut; };
const violations = (m) => `<h3>Нарушения границы</h3><div class="chips">${m.violations.map((v) => `<span class="chip bad" data-tip="${esc(`${v.what}. Где: ${v.where}.`)}">${esc(short(v.what))}</span>`).join("")}</div>`;
const tasks = (m) => `<details><summary>Задачи качества · ${m.tasks.length}</summary><div class="tasks">${m.tasks.map((t) => `<div class="task" data-tip="${esc(`Почему: ${t.why}. Проверка: ${t.check}. Где: ${t.where}.${t.after.length ? ` После задач: ${t.after.map((a) => "№ " + a.split("-").pop()).join(", ")}.` : ""}`)}"><i class="sev ${SEV[t.severity]}"></i><div><p>${esc(t.what)}</p><small>№ ${t.id.split("-").pop()} · ${esc(t.severity)}</small></div><span class="chip">${t.size}</span><span class="chip">${esc(t.owner)}</span></div>`).join("")}</div></details>`;

const card = (m) => `<section data-block id="m-${ID(m)}"><h2><span class="num ${tone(m.score)}">${m.score}</span>${esc(TITLE[m.name])}<small>${m.lines} строк</small></h2>
${boundary(m)}${axes(m)}${jobs(m)}${violations(m)}${tasks(m)}</section>`;

const total = c.modules.reduce((n, m) => n + m.tasks.length, 0);
const overview = `<section data-block id="overview"><h2>Шесть модулей, из пяти</h2><div class="jobs">${c.modules.map((m) => `<a class="job" href="#m-${ID(m)}" data-tip="${esc(m.reasons.join(". ") + ".")}"><span>${esc(TITLE[m.name])}</span>${dots(m.score)}<b>${m.score}</b><em>${m.tasks.length} задач</em></a>`).join("")}</div>
<div class="legend"><span><i class="good"></i>4–5: оставить, правки точечные</span><span><i class="mid"></i>3: чинится на месте</span><span><i class="bad"></i>1–2: резать</span></div></section>`;

const j = c.journal;
const num = (n) => n.toLocaleString("ru-RU");
const HEAVY = [
  { id: "h1", title: "Аккаунты: двенадцать дел в одном замыкании", tiles: [["12", "дел в одном файле", "Токены аккаунтов, ключи провайдеров, окна, выбор, вердикт, вызовы в полёте, пробы, побудка, привязка, пара и смена модели, кэш и сжатие, список для страницы."], ["18", "общих таблиц состояния", "Любая правка одного дела видит таблицы остальных девяти."], ["5", "дел пишут одну запись сессии", "Привязка, ожидание, пара, кэш и сверка модели лежат в одной записи; смена модели заменяет её целиком и стирает чужое."]], why: "Правка выбора аккаунта задевает кэш разговора и смену модели. Режется на три: аккаунты, пара «провайдер · модель», кэш и сжатие." },
  { id: "h2", title: "Копии, которые не знают, что устарели", tiles: [["0", "перечтений после обрыва связи", "Правила замены текста и значения ключей провайдеров после обрыва связи не перечитываются; токен аккаунта со сменившимся хвостом заново не берётся."], ["∞", "живёт запись пары в сессии", "Адрес, окружение, настройки и окно ключа читаются из записи сессии, пока провайдер и модель те же."], ["1", "раз спрашивается версия клиента Meta", "На всю жизнь Host."]], why: "Заменённый токен аккаунта не берётся, пока не придёт кадр о смене: вызовы идут старым, провайдер отвечает отказом, аккаунт выбывает с ложной причиной." },
  { id: "h3", title: "Отказ и сбой выглядят не тем, что они есть", tiles: [["1 → все", "отказ в одном токене", "Служба ключей отказала в токене одного аккаунта — чтение всех аккаунтов сорвано, без аккаунта остаются и чужие сессии."], ["«готово»", "на оборванный поток", "Поток перевода оборвался без завершающего события — программа модели получает законченный ответ."], ["529", "ответ на постоянный отказ", "Ключа нет, модели нет, провайдер не назван — программа модели получает «перегружено» и повторяет вызов минутами."]], why: "Сбой одного выглядит отказом всех, оборванный ответ — законченным, постоянный отказ — перегрузкой." },
];
const heavy = HEAVY.map((h, i) => `<section data-block id="${h.id}"><h2><span class="num bad">${i + 1}</span>${esc(h.title)}</h2><div class="tiles">${h.tiles.map(([b, s, tip]) => `<div class="tile" data-tip="${esc(tip)}"><b>${b}</b><span>${esc(s)}</span></div>`).join("")}</div><p class="why">${esc(h.why)}</p></section>`).join("");

const co = c.council;
const members = [["neon", "Gemini Neon"], ["astra", "GPT Astra"], ["fable", "Fable"]];
const council = `<section data-block id="council"><h2>Совет</h2>${co.rounds ? `<div class="tiles">${members.map(([k, name]) => `<div class="tile" data-tip="${esc(`${name}: оценки по кругам — ${co.scores[k].map((s) => (s == null ? "нет оценки" : `${s} из 10`)).join(", ")}.`)}"><b>${co.scores[k].map((s) => s ?? "—").join(" → ")}</b><span>${name}, из 10</span></div>`).join("")}</div><p class="why g" data-tip="${esc(`${co.dissent} ${co.notes || ""}`)}">Два круга, двое из трёх: Neon недоступен.</p>` : `<p class="lead">Совет ещё смотрит.</p>`}</section>`;

const facts = `<section data-block id="facts"><h2>Живой журнал машины, 24 дня</h2><div class="tiles">
<div class="tile" data-tip="Строки о вызовах модели в журнале рабочей машины с 10 ноября по 3 декабря."><b>${num(j.calls)}</b><span>вызовов модели</span></div>
<div class="tile" data-tip="Вид отказа «аккаунт полон» и вид «короткая пауза» за это время не встретились ни разу."><b>0</b><span>отказов «аккаунт полон»</span></div>
<div class="tile" data-tip="Файлы журнала Host и Keeper: ни один не убран. Полный проход с разбором строк занял ${j.fullScanMs} мс."><b>${j.megabytes} МБ</b><span>журнал в ${j.files} файлах</span></div>
<div class="tile" data-tip="Самая большая выкладка сайта: ${num(j.sitePublish.maxFiles)} файл, ${Math.round(j.sitePublish.maxBytes / 1e6)} МБ; самая долгая — ${Math.round(j.sitePublish.maxMs / 1000)} с."><b>${Math.round(j.sitePublish.maxBytes / 1e6)} МБ</b><span>читает и хэширует одна выкладка сайта</span></div>
<div class="tile" data-tip="Запусков скриптов за 24 дня; самый большой вывод — ${Math.round(j.runMaxOutputBytes / 1000)} КБ."><b>${num(j.runs)}</b><span>запусков скриптов</span></div>
<div class="tile" data-tip="Модель ответила не та, что в документе сессии, ${j.modelDrift} раз; ${j.eventsWithoutRule} событий не нашли правила проекта и остались строкой журнала."><b>${j.eventsWithoutRule} из ${j.modelDrift}</b><span>событий «не та модель» без правила</span></div>
</div></section>`;

const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Разбор вглубь: модули Host, группа A</title>
<style>
:root{--bg:#fbfaf7;--ink:#1d1c1a;--mute:#6b6862;--line:#d9d5cc;--card:#fff;--soft:#f1eee7;--bad:#b3402e;--mid:#a8741a;--good:#2e8b6a}
@media (prefers-color-scheme:dark){:root{--bg:#171614;--ink:#ece9e2;--mute:#a09c93;--line:#3a3833;--card:#1f1e1b;--soft:#272520;--bad:#e07a66;--mid:#d9a64a;--good:#5fc09c}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 16px 60px}h1{font-size:24px;margin:0 0 4px}
h2{font-size:18px;margin:0 0 8px;display:flex;align-items:center;gap:10px}h2 small{font-size:12px;font-weight:400;color:var(--mute);margin-left:auto}
details{margin-top:12px}summary{font-size:13px;color:var(--mute);font-weight:600;cursor:pointer;padding:4px 0}h3{font-size:13px;margin:16px 0 6px;color:var(--mute);font-weight:600}
.lead{color:var(--mute);margin:0 0 12px}section{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px;margin:14px 0}
svg{width:100%;height:auto;display:block}svg text{font-family:inherit;fill:var(--ink)}
.n{fill:var(--card);stroke:var(--line);stroke-width:1.2}.n.core{fill:var(--soft);stroke:var(--ink)}.n.warn{stroke:var(--bad);stroke-dasharray:4 3}
.a{stroke:var(--mute);stroke-width:1.2;fill:none}.t{font-size:14px;font-weight:600}.s2{font-size:12px}
[data-tip]{cursor:pointer}[data-tip]:hover .n{stroke:var(--ink)}
.num{display:inline-flex;width:26px;height:26px;border-radius:50%;color:#fff;font-weight:700;font-size:14px;align-items:center;justify-content:center;flex:none}
.num.bad{background:var(--bad)}.num.mid{background:var(--mid)}.num.good{background:var(--good)}
.dots{display:inline-flex;gap:3px}.dots i{width:10px;height:10px;border-radius:50%;border:1.5px solid var(--line)}
.dots.good i.on{background:var(--good);border-color:var(--good)}.dots.mid i.on{background:var(--mid);border-color:var(--mid)}.dots.bad i.on{background:var(--bad);border-color:var(--bad)}
.axes{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin-top:12px}
.axis,.job{display:flex;align-items:center;gap:8px;font-size:13px;padding:4px 6px;border-radius:6px;color:inherit;text-decoration:none}
.axis span,.job span:first-child{flex:1;min-width:0}.axis b,.job b{width:10px;font-size:12px}.job em{font-style:normal;font-size:12px;color:var(--mute);width:62px;text-align:right}
.axis:hover,.job:hover,.task:hover,.tile:hover{background:var(--soft)}
.chips{display:flex;flex-wrap:wrap;gap:6px}.chip{font-size:12px;border:1px solid var(--line);border-radius:999px;padding:2px 9px;white-space:nowrap;flex:none}
.chips .chip{white-space:normal;border-radius:10px}.chip.bad{border-color:var(--bad)}
.task{display:flex;align-items:flex-start;gap:8px;padding:7px 6px;border-top:1px solid var(--line);font-size:13px}
.task div{flex:1;min-width:0}.task p{margin:0}.task small{color:var(--mute);font-size:11px}
.sev{width:9px;height:9px;border-radius:50%;margin-top:6px;flex:none;background:var(--line)}.sev.bad{background:var(--bad)}.sev.mid{background:var(--mid)}
.tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:0 0 10px}.tile{background:var(--soft);border-radius:10px;padding:10px 10px 8px}
.tile b{display:block;font-size:21px;line-height:1.1}.tile span{font-size:12px;color:var(--mute)}
.why{margin:0;padding:8px 10px;border-left:3px solid var(--bad);background:var(--soft);border-radius:0 8px 8px 0;font-size:13px}.why.g{border-left-color:var(--good)}
.legend{display:flex;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--mute);margin:10px 0 0}.legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px}
.legend i.good{background:var(--good)}.legend i.mid{background:var(--mid)}.legend i.bad{background:var(--bad)}
@media (max-width:520px){.tiles{grid-template-columns:1fr 1fr}.axes{grid-template-columns:1fr}}
</style></head><body><main>
<h1>Разбор вглубь: модули Host, группа A</h1>
<p class="lead">Шесть модулей машины прочитаны построчно: ${num(c.modules.reduce((n, m) => n + m.lines, 0))} строк. На каждый — дело, граница, восемь осей и задачи: всего ${total}. Нажатие на узел, ось или задачу показывает основание.</p>
${overview}${council}${heavy}${facts}${c.modules.map(card).join("\n")}
</main></body></html>
`;
writeFileSync(new URL("index.html", here), html);
console.log("index.html", html.length, "байт; задач", total);
