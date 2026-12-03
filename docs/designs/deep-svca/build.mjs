// Страница разбора группы из cards.json: node build.mjs <cards.json> <index.html>
import { readFileSync, writeFileSync } from "node:fs";

const [, , src, out] = process.argv;
const c = JSON.parse(readFileSync(src, "utf8"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const HUMAN = {
  "services/factory": "Фабрика", "services/docs": "Документы", "services/keys": "Ключи", "services/strategy": "План подписок", "services/builds": "Выпуски", "services/clock": "Часы",
  "services/sites": "Сайты", "services/hooks": "Входы по адресу", "services/mcp": "Инструменты сессий", "services/core/entrance.ts": "Вход служб", "services/core/index.ts": "Вход Worker'а",
  "host/work": "Host: тикеты", "host/accounts": "Host: аккаунты", "host/docs": "Host: документы", "host/shell": "Host: команды", "host/core/sessions.ts": "Host: сессии",
  "web/Factory": "Экран «Фабрика»", "web/Docs": "Экран документов", "web/docs": "Страницы документов", "web/session": "Экран сессии", "web/fleet": "Экран флота", "web/shell": "Новая сессия",
  "services/analytics": "История флота", "services/github": "GitHub", "services/prefs": "Настройки флота", "services/reach": "Оповещения", "services/files": "Файлы", "services/page": "Проверка страниц",
  "services/ledger": "Журнал флота", "services/obs": "Наблюдение", "services/core/records.ts": "Записи модуля", "services/core/r2.ts": "Хранилище файлов", "services/core/env.ts": "Окружение служб",
  "platform/contract.ts": "Платформа", "protocol/contracts/factory.ts": "Договор", "protocol/contracts/docs.ts": "Договор", "protocol/contracts/services.ts": "Договор", "protocol/frame.ts": "Договор",
  "keeper/link.go": "Keeper", "tools/fleet": "Скрипты флота", "tools/build": "Сборка в CI", "tools/deploy": "Выкладка в CI",
};
const human = (n) => HUMAN[n] ?? n;
const AXES = [["cohesion", "одно дело"], ["clarity", "понятность"], ["dups", "без дублей"], ["dead", "без мёртвого"], ["errors", "ошибки"], ["concurrency", "гонки и пределы"], ["nosnapshot", "без слепков"], ["tests", "тесты"]];
const SEV = { "безопасность": "▲", "потеря данных": "◆", "гонка": "●", "граница": "■", "прочее": "○" };
const key = (m) => m.name.split("/")[1];

/** Пять точек оценки: закрашено столько, сколько баллов. */
const dots = (score, x, y, r = 5, gap = 15) => Array.from({ length: 5 }, (_, i) => `<circle cx="${x + i * gap}" cy="${y}" r="${r}" class="${i < score ? "on" : "off"}"/>`).join("");

/** Подпись в две строки, если длинная. */
function label(text, x, y, max, cls = "") {
  if (text.length <= max) return `<text x="${x}" y="${y}" class="${cls}">${esc(text)}</text>`;
  const words = text.split(" "); let a = "";
  while (words.length && (a + " " + words[0]).trim().length <= max) a = (a + " " + words.shift()).trim();
  return `<text x="${x}" y="${y - 6}" class="${cls}">${esc(a)}</text><text x="${x}" y="${y + 7}" class="${cls}">${esc(words.join(" "))}</text>`;
}

/* ===== Общая схема ===== */
function overview() {
  const pos = { docs: [40, 150], factory: [300, 150], clock: [560, 150], strategy: [40, 290], keys: [300, 290], builds: [560, 290] };
  const W = 160, H = 74;
  const by = Object.fromEntries(c.modules.map((m) => [key(m), m]));
  const node = (k) => {
    const [x, y] = pos[k], m = by[k];
    return `<g class="node" data-tip="${esc(`${human(m.name)} — ${m.score} из 5. ${m.job}. Строк: ${m.lines}. Причины оценки: ${m.reasons.join("; ")}.`)}"><rect x="${x}" y="${y}" width="${W}" height="${H}" rx="10"/>
      <text x="${x + 14}" y="${y + 24}" class="name">${esc(human(m.name))}</text>${dots(m.score, x + 19, y + 42)}
      <text x="${x + 14}" y="${y + 63}" class="sub">${m.lines} строк · задач ${m.tasks.length}</text></g>`;
  };
  const arrow = (pts, tip) => `<g class="edge" data-tip="${esc(tip)}"><polyline points="${pts}" class="hit"/><polyline points="${pts}" marker-end="url(#ar)"/></g>`;
  const top = [["Экраны страницы", 40, "Экраны «Фабрика», документы, флот и выбор модели зовут запросы всех модулей, кроме часов."], ["Host", 300, "Host кладёт и читает документы, берёт значения ключей и окна лимитов, сдаёт тикеты вердиктом; получает от фабрики запрос «дать работу»."], ["Keeper и CI", 560, "Keeper спрашивает план машины при каждом подключении; CI загружает сборку и назначает её флоту — единственный, кто выкладывает."]];
  return `<svg viewBox="0 0 760 390" role="img" aria-label="Шесть модулей группы и кто кем пользуется">
  <defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" class="head"/></marker></defs>
  ${top.map(([t, x, tip]) => `<g class="node out" data-tip="${esc(tip)}"><rect x="${x}" y="20" width="160" height="34" rx="8"/><text x="${x + 14}" y="42" class="sub2">${esc(t)}</text></g>`).join("")}
  ${arrow("120,54 120,148", "Экран документов читает реестр, текст и журнал документов; человек закрепляет секции со своего устройства.")}
  ${arrow("310,54 204,150", "Host кладёт версию документа от имени сессии и получает закреплённое, скилы и индекс по её тегам.")}
  ${arrow("380,54 380,148", "Host сдаёт тикеты вердиктом; фабрика шлёт машине «дать работу», проверку правила и открытие сессии поста.")}
  ${arrow("450,54 480,80 480,262 430,288", "Host берёт у ключей значение ключа для посредника, каталог моделей и сообщает окна лимитов.")}
  ${arrow("710,54 742,80 742,327 722,327", "Keeper спрашивает план машины: какая сборка и откуда скачать. CI загружает файлы сборки и назначает сборку флоту.")}
  ${arrow("200,187 298,187", "Документы берут у фабрики устав проекта и проект запроса и шлют ей события: «закреплено» и «документ положен».")}
  ${arrow("460,187 558,187", "Фабрика ставит на часы срок тикета, срок спящего и расписание правил входа; часы зовут её по сроку.")}
  ${arrow("200,327 298,327", "План подписок читает аккаунты и окно недели у ключей и пишет туда отметку плана и «оплачено до».")}
  ${arrow("120,288 120,256 640,256 640,226", "План подписок держит на часах пустой обработчик прежней сборки — мёртвая связь.")}
  ${Object.keys(pos).map(node).join("")}
  </svg>`;
}

/* ===== Три тяжёлые находки ===== */
const HEAVY = [
  { id: "h1", title: "Документ затирает последний положивший", lines: ["сессия А взяла версию 5", "сессия Б взяла версию 5", "А положила → версия 6", "Б положила → версия 7, текста А нет"], bad: 3, num: "210 из 218", sub: "документов писали две и больше сессий", tip: "Запись версии не называет версию, с которой взят файл: номер считается «прежняя + 1» (документы, docs.ts:327). В журнале машины 1 654 записи документов; 8 раз автор сменился за 10 минут. Замок защищает только закреплённые секции — рабочий текст и предложения теряются молча. Задача: документы № 1." },
  { id: "h2", title: "Тикет «в работе» без срока", lines: ["тикет взят: «в работе»", "запрос машине «дать работу»", "ответа нет, работа после ответа оборвана", "срок на часах не поставлен — ждёт вечно"], bad: 3, num: "120 с", sub: "ждёт машину выдача, которой дано около 30 с", tip: "Срок работы встаёт на часы после ответа машины (фабрика, factory.ts:410). Выдача идёт работой после ответа и по сроку часов; оборвалась до этой строки — тикет остаётся «в работе», его сессия считается занятой, и ничто этого не ловит. Задачи: фабрика № 1 и № 11." },
  { id: "h3", title: "Часы теряют новый срок", lines: ["срок пришёл: правило прочитано", "идёт отправка в очередь", "правило заменили: новый срок", "после отправки запись удалена по имени"], bad: 3, num: "1 имя", sub: "у прежнего и нового срока тикета", tip: "Срабатывание читает пришедшие правила, ждёт отправки в очередь и потом удаляет или сдвигает запись по одному имени, не сверяя, что она та же (часы, clock.ts:92-99). Правило, заменённое в это окно, пропадает: у фабрики имя срока тикета одно на все его выдачи, и тикет остаётся в работе без срока. Задача: часы № 3; рядом № 4 — отправка без предела пачки." },
];
const heavy = (h) => `<figure class="heavy" id="${h.id}" data-tip="${esc(h.tip)}"><svg viewBox="0 0 236 250" role="img" aria-label="${esc(h.title)}">
  ${label(h.title, 10, 24, 24, "name")}
  ${h.lines.map((l, i) => `<g><rect x="10" y="${46 + i * 38}" width="216" height="32" rx="6" class="${i === h.bad ? "bad" : "step"}"/>${label((i === h.bad ? "✕ " : "") + l, 18, 66 + i * 38, 29, "cap")}</g>`).join("")}
  <text x="10" y="220" class="num">${esc(h.num)}</text>${label(h.sub, 10, 240, 36, "sub")}</svg></figure>`;

/* ===== Карточка модуля ===== */
function boundary(m) {
  const L = m.calledBy, R = m.calls.filter((x, i, a) => a.findIndex((y) => human(y) === human(x)) === i);
  const rows = Math.max(L.length, R.length), H = Math.max(rows * 30 + 10, 120), mid = H / 2;
  const box = (n, x, i, total, side) => {
    const y = mid - (total * 30) / 2 + i * 30 + 3;
    const tip = side === "l" ? `${human(n)} зовёт модуль «${human(m.name)}». В коде: ${n}.` : `Модуль «${human(m.name)}» зовёт: ${human(n)}. В коде: ${n}.`;
    return `<g class="node sm" data-tip="${esc(tip)}"><rect x="${x}" y="${y}" width="190" height="24" rx="6"/><text x="${x + 10}" y="${y + 16}" class="cap">${esc(human(n))}</text>
      <line x1="${side === "l" ? x + 190 : 470}" y1="${side === "l" ? y + 12 : mid}" x2="${side === "l" ? 288 : x - 2}" y2="${side === "l" ? mid : y + 12}" marker-end="url(#ar-${key(m)})" class="thin"/></g>`;
  };
  return `<svg viewBox="0 0 760 ${H}" role="img" aria-label="Граница модуля: кто зовёт и кого зовёт">
  <defs><marker id="ar-${key(m)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" class="head"/></marker></defs>
  ${L.map((n, i) => box(n, 20, i, L.length, "l")).join("")}${R.map((n, i) => box(n, 550, i, R.length, "r")).join("")}
  <g class="node core" data-tip="${esc(`Что отдаёт наружу: ${m.gives.join(" · ")}`)}"><rect x="290" y="${mid - 34}" width="180" height="68" rx="10"/><text x="380" y="${mid - 6}" text-anchor="middle" class="name">${esc(human(m.name))}</text><text x="380" y="${mid + 14}" text-anchor="middle" class="sub">отдаёт: ${m.gives.length} · нажми</text></g>
  </svg>`;
}
function axes(m) {
  const row = ([k, name], i) => {
    const a = m.axes[k], x = (i % 2) * 380, y = Math.floor(i / 2) * 34;
    return `<g class="axis" data-tip="${esc(`${name} — ${a.score} из 5. ${a.why} Основание: ${a.where}.`)}"><rect x="${x + 4}" y="${y + 2}" width="368" height="30" rx="6" class="row"/><text x="${x + 16}" y="${y + 22}" class="cap">${esc(name)}</text>${dots(a.score, x + 200, y + 17)}<text x="${x + 290}" y="${y + 22}" class="sub">${a.score} из 5</text></g>`;
  };
  return `<svg viewBox="0 0 760 140" role="img" aria-label="Оценки по восьми осям">${AXES.map(row).join("")}</svg>`;
}
function jobs(m) {
  if (!m.jobs) return "";
  const rows = Math.ceil(m.jobs.length / 2);
  return `<h3>Дела модуля по отдельности</h3><svg viewBox="0 0 760 ${rows * 34 + 4}" role="img" aria-label="Оценка каждого дела модуля">${m.jobs.map((j, i) => {
    const x = (i % 2) * 380, y = Math.floor(i / 2) * 34;
    return `<g class="axis" data-tip="${esc(`${j.name} — ${j.score} из 5. ${j.why} Где: ${j.where}.`)}"><rect x="${x + 4}" y="${y + 2}" width="368" height="30" rx="6" class="row"/><text x="${x + 16}" y="${y + 22}" class="cap">${esc(j.name)}</text>${dots(j.score, x + 250, y + 17, 4.5, 13)}<text x="${x + 322}" y="${y + 22}" class="sub">${j.score} из 5</text></g>`;
  }).join("")}</svg>`;
}
const task = (t, n) => `<div class="task" data-tip="${esc(tipOf(t))}">
  <span class="n">${n}</span><span class="sev" title="${esc(t.severity)}">${SEV[t.severity]}</span><span class="what">${esc(t.title ?? t.what)}</span><span class="size">${t.size}</span><span class="own${t.owner === "свободна" ? "" : " flow"}">${esc(t.owner)}</span></div>`;
const tipOf = (t) => `${t.what}. Где: ${t.where}. Почему: ${t.why}. Как проверить: ${t.check}. Размер ${t.size}, ${t.owner}, ${t.severity}.${t.after.length ? ` Сначала: ${t.after.map((a) => a.replace(/^svca-/, "").replace(/-(\d+)$/, " № $1")).join(", ")}.` : ""}`;
const chip = (t, n) => `<span class="chip${t.owner === "свободна" ? "" : " flow"}" data-tip="${esc(tipOf(t))}">${SEV[t.severity]} ${n} · ${t.size}</span>`;
const violation = (v) => `<div class="viol" data-tip="${esc(`Основание: ${v.where}.`)}"><span class="sev">✕</span><span class="what">${esc(v.what)}</span></div>`;

const card = (m) => `<section data-block id="m-${key(m)}" class="card">
  <h2>${esc(human(m.name))} <svg class="score" viewBox="0 0 84 16" role="img" aria-label="${m.score} из 5">${dots(m.score, 8, 8)}</svg><span class="of">${m.score} из 5</span></h2>
  <p class="job">${esc(m.job)}.</p>
  ${boundary(m)}
  ${m.violations.length ? `<details><summary>Нарушения границы — ${m.violations.length}</summary>${m.violations.map(violation).join("")}</details>` : ""}
  <h3>Качество по осям</h3>${axes(m)}
  ${jobs(m)}
  <h3>Задачи качества — ${m.tasks.length}</h3><div class="chips">${m.tasks.map((t, i) => chip(t, i + 1)).join("")}</div><details><summary>списком</summary>${m.tasks.map((t, i) => task(t, i + 1)).join("")}</details>
</section>`;

function council() {
  const s = c.council.scores, rounds = c.council.rounds;
  if (!rounds) return "";
  const who = [["neon", "Gemini Neon"], ["astra", "GPT Astra"], ["fable", "Fable"]];
  return `<section data-block id="council" class="card"><h2>Совет трёх моделей</h2>
  <svg viewBox="0 0 760 ${40 + who.length * 34}" role="img" aria-label="Оценки совета по кругам">
  <g class="axis" data-tip="${esc([c.council.changes, c.council.dissent && `Несогласие: ${c.council.dissent}`].filter(Boolean).join(" "))}"><rect x="4" y="2" width="752" height="26" rx="6" class="row"/><text x="16" y="20" class="sub">что изменил совет — нажми</text>${Array.from({ length: rounds }, (_, r) => `<text x="${300 + r * 120}" y="20" class="sub">круг ${r + 1}</text>`).join("")}</g>
  ${who.map(([k, name], i) => `<g class="axis" data-tip="${esc(c.council.tips?.[k] ?? name)}"><rect x="4" y="${32 + i * 34}" width="752" height="30" rx="6" class="row"/><text x="16" y="${52 + i * 34}" class="cap">${name}</text>${(s[k] ?? []).map((v, r) => `<text x="${300 + r * 120}" y="${52 + i * 34}" class="name">${v === null ? "нет оценки" : `${v} из 10`}</text>`).join("")}</g>`).join("")}
  </svg></section>`;
}

const total = c.modules.reduce((n, m) => n + m.tasks.length, 0), lines = c.modules.reduce((n, m) => n + m.lines, 0);
const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Разбор вглубь: модули служб — фабрика, документы, ключи, план, выпуски, часы</title>
<meta name="description" content="Шесть модулей служб: дело, граница, оценки по восьми осям и ${total} задач качества">
<style>
:root{--bg:#fbfaf7;--card:#fff;--ink:#1d1c1a;--mute:#6b675f;--line:#dedbd3;--soft:#f3f1ec;--on:#2f5d8a;--off:#d9d6ce;--bad:#b3261e;--badbg:#fbe9e7;--flow:#7a4b00;--flowbg:#fdf1d8}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--card:#1f1e1c;--ink:#ecebe7;--mute:#a09c93;--line:#3a3833;--soft:#262522;--on:#7fb2e0;--off:#45423c;--bad:#ff8a80;--badbg:#3a1f1c;--flow:#f0c36a;--flowbg:#3a2f14}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:20px 12px 80px}h1{font-size:22px;margin:8px 0 4px}h2{font-size:19px;margin:0 0 4px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}h3{font-size:13px;font-weight:600;color:var(--mute);margin:16px 0 6px;text-transform:uppercase;letter-spacing:.04em}
.lead,.job{color:var(--mute);margin:0 0 10px}.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px;margin:16px 0}
svg{width:100%;height:auto;display:block}svg text{fill:var(--ink);font:13px system-ui,sans-serif}svg .name{font-weight:600;font-size:14px}svg .sub{fill:var(--mute);font-size:11.5px}svg .sub2{font-size:12.5px}svg .cap{font-size:12.5px}svg .num{font-size:17px;font-weight:700}
.node rect{fill:var(--card);stroke:var(--line);stroke-width:1.2}.node.out rect,.node.sm rect{fill:var(--soft)}.node.core rect{stroke:var(--on);stroke-width:2}
.edge polyline,.thin{stroke:var(--mute);stroke-width:1.4;fill:none}.thin{stroke-width:1;opacity:.6}.edge .hit{stroke:transparent;stroke-width:14}.head{fill:var(--mute)}
circle.on{fill:var(--on)}circle.off{fill:var(--off)}.row{fill:var(--soft)}.step{fill:var(--soft)}.bad{fill:var(--badbg);stroke:var(--bad)}
[data-tip]{cursor:pointer}[data-tip]:hover rect{stroke:var(--on)}.task:hover,.viol:hover{border-color:var(--on)}
.score{width:84px;height:16px;display:inline-block}.of{font-size:13px;color:var(--mute);font-weight:400}
.heavies{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.heavy{margin:0;border:1px solid var(--line);border-radius:10px;background:var(--card)}
@media (max-width:560px){.heavies{grid-template-columns:1fr}}
.task,.viol{display:flex;gap:8px;align-items:baseline;border:1px solid var(--line);border-radius:8px;padding:6px 10px;margin:4px 0;font-size:13.5px}
.task .n{color:var(--mute);min-width:1.2em}.sev{min-width:1em;text-align:center}.what{flex:1}.size{font-weight:600;color:var(--mute)}.own{font-size:12px;color:var(--mute);white-space:nowrap}.own.flow{color:var(--flow);background:var(--flowbg);border-radius:6px;padding:0 6px}
.viol{border-color:var(--bad);background:var(--badbg)}.viol .sev{color:var(--bad)}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 8px}.chip{border:1px solid var(--line);border-radius:8px;padding:4px 9px;font-size:13px;background:var(--soft)}.chip.flow{color:var(--flow);background:var(--flowbg)}.chip:hover{border-color:var(--on)}details summary{cursor:pointer;color:var(--mute);font-size:13px;margin:6px 0}
.legend{font-size:12.5px;color:var(--mute);display:flex;gap:14px;flex-wrap:wrap;margin:8px 0 0}
</style></head><body><main>
<section data-block id="overview" class="card">
<h1>Разбор вглубь: модули служб</h1>
<p class="lead">Шесть модулей, ${lines} строк прочитано целиком, ${total} задач качества. Нажми на узел, стрелку, ось или задачу — пояснение с основанием в коде.</p>
${overview()}
<div class="legend"><span>●●●○○ оценка из 5</span><span>◆ потеря данных</span><span>● гонка</span><span>■ граница</span><span>○ прочее</span><span>S до 50 строк · M до 300</span><span>жёлтая плашка — задача ведущего потока</span></div>
</section>
<section data-block id="heavy" class="card"><h2>Три самые тяжёлые находки</h2><div class="heavies">${HEAVY.map(heavy).join("")}</div></section>
${council()}
${c.modules.map(card).join("\n")}
</main></body></html>
`;
writeFileSync(out, html);
console.log("ok", html.length);
