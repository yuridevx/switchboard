// Собирает страницу разбора из cards.json: node docs/designs/deep-web/build.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(fs.readFileSync(path.join(here, "cards.json"), "utf8"));
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/header-390/g, "header\u2011390");
const slug = (s) => s.replace(/[A-Z]/g, (c) => "x" + c.toLowerCase()).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const tone = (n, max = 5) => { const r = n / max; return r >= 0.8 ? "ok" : r >= 0.6 ? "mid" : "bad"; };

const AXES = [["cohesion", "связность"], ["clarity", "понятность"], ["dups", "дубли"], ["dead", "мёртвый код"], ["errors", "ошибки"], ["concurrency", "конкурентность"], ["nosnapshot", "без слепков"], ["tests", "тесты"]];
const mods = data.modules;
const tasks = mods.flatMap((m) => m.tasks.map((t) => ({ ...t, mod: m.name })));
const avg = (mods.reduce((a, m) => a + m.score, 0) / mods.length).toFixed(1);

/** Карта группы: плитка на модуль, цвет — оценка. */
function overview() {
  const cols = 4, w = 182, h = 54, gap = 8;
  const rows = Math.ceil(mods.length / cols);
  const tiles = mods.map((m, i) => {
    const x = (i % cols) * (w + gap), y = Math.floor(i / cols) * (h + gap);
    const tip = `${m.job} Причины оценки: ${m.reasons.join("; ")}`;
    return `<a href="#m-${slug(m.name)}"><g class="tile ${tone(m.score)}" data-tip="${esc(tip)}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8"/><text x="${x + 12}" y="${y + 23}" class="tn">${esc(m.name)}</text><text x="${x + 12}" y="${y + 42}" class="ts">${m.score} из 5 · задач ${m.tasks.length}</text></g></a>`;
  }).join("");
  return `<svg viewBox="0 0 ${cols * (w + gap) - gap} ${rows * (h + gap) - gap}" class="fig" role="img" aria-label="Модули группы и оценки">${tiles}</svg>`;
}

/** Граница модуля: кто зовёт → модуль → кого зовёт. */
function boundary(m) {
  const L = m.calledBy, R = m.calls, bw = 200, bh = 22, gap = 5, W = 760;
  const per = 9; // в столбце — до девяти узлов, остальное одним узлом «ещё N»
  const col = (list) => (list.length > per ? [...list.slice(0, per - 1), `ещё ${list.length - per + 1}`] : list);
  const l = col(L), r = col(R);
  const rowsN = Math.max(l.length, r.length, 2);
  const H = rowsN * (bh + gap) + 6;
  const cy = H / 2;
  const box = (x, i, n, label, full, cls) => {
    const y = (H - n * (bh + gap) + gap) / 2 + i * (bh + gap);
    return { y: y + bh / 2, svg: `<g class="nd ${cls}" data-tip="${esc(full)}"><rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="5"/><text x="${x + bw / 2}" y="${y + 15}" text-anchor="middle">${esc(cut(label, 30))}</text></g>` };
  };
  let out = "";
  const cx = (W - bw) / 2;
  l.forEach((n, i) => { const b = box(0, i, l.length, n, i === per - 1 && L.length > per ? L.slice(per - 1).join(", ") : `${n} зовёт ${m.name}`, "in"); out += b.svg + `<path class="ar" d="M${bw} ${b.y} C ${bw + 40} ${b.y}, ${cx - 40} ${cy}, ${cx - 4} ${cy}" marker-end="url(#ah)"/>`; });
  r.forEach((n, i) => { const b = box(W - bw, i, r.length, n, i === per - 1 && R.length > per ? R.slice(per - 1).join(", ") : `${m.name} зовёт ${n}`, "out"); out += b.svg + `<path class="ar" d="M${cx + bw} ${cy} C ${cx + bw + 40} ${cy}, ${W - bw - 40} ${b.y}, ${W - bw - 4} ${b.y}" marker-end="url(#ah)"/>`; });
  out += `<g class="nd me" data-tip="${esc("Отдаёт наружу: " + m.gives.join("; "))}"><rect x="${cx}" y="${cy - 17}" width="${bw}" height="34" rx="7"/><text x="${W / 2}" y="${cy + 5}" text-anchor="middle">${esc(m.name)}</text></g>`;
  return `<svg viewBox="0 0 ${W} ${H}" class="fig" role="img" aria-label="Граница модуля ${esc(m.name)}"><defs><marker id="ah-${slug(m.name)}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" class="ah"/></marker></defs>${out.replaceAll("url(#ah)", `url(#ah-${slug(m.name)})`)}</svg>`;
}

function axes(m) {
  const cw = 380, rh = 26;
  const rows = AXES.map(([k, label], i) => {
    const a = m.axes[k], x = (i % 2) * cw, y = Math.floor(i / 2) * rh;
    const dots = [1, 2, 3, 4, 5].map((j) => `<circle cx="${x + 150 + j * 18}" cy="${y + 13}" r="5.5" class="${j <= a.score ? "d " + tone(a.score) : "d"}"/>`).join("");
    return `<g class="axg" data-tip="${esc(`${a.why} — ${a.where}`)}"><rect x="${x}" y="${y + 1}" width="${cw - 8}" height="${rh - 2}" rx="5"/><text x="${x + 10}" y="${y + 17}">${label}</text>${dots}<text x="${x + 270}" y="${y + 17}" class="ts">${a.score} из 5</text></g>`;
  }).join("");
  return `<svg viewBox="0 0 760 ${4 * rh}" class="fig" role="img" aria-label="Оси качества модуля ${esc(m.name)}">${rows}</svg>`;
}

const tip = (text, where) => `data-tip="${esc(where ? `${text} — ${where}` : text)}"`;

function card(m) {
  const viol = m.violations.length ? `<details><summary>Нарушения границы: ${m.violations.length}</summary>${m.violations.map((v) => `<div class="v" ${tip("Где", v.where)}><b>✕</b> ${esc(v.what)}</div>`).join("")}</details>` : "";
  const ts = m.tasks.map((t) => `<div class="task" data-task="${esc(t.id)}" ${tip(`Почему: ${t.why}. Проверка: ${t.check}. Где`, t.where)}><span class="sz sz${t.size}">${t.size}</span><span class="tw">${esc(t.what)}</span><span class="own${t.owner === "свободна" ? "" : " st"}">${t.severity !== "прочее" ? `<em class="sev s-${["безопасность", "потеря данных", "гонка", "граница"].indexOf(t.severity)}">${esc(t.severity)}</em> ` : ""}${t.owner === "свободна" ? "" : esc(t.owner)}</span></div>`).join("");
  const hot = m.tasks.filter((t) => ["безопасность", "потеря данных", "гонка"].includes(t.severity)).length;
  return `<section class="card" data-block id="m-${slug(m.name)}">
<header><h2>${esc(m.name)}</h2><span class="score ${tone(m.score)}">${m.score}<small> из 5</small></span><span class="meta">${m.lines} строк</span></header>
<p class="job">${esc(cut(m.job, 170))}</p>
${boundary(m)}
${axes(m)}
<details><summary>Три причины оценки</summary><div class="why">${m.reasons.map((r) => `<span>${esc(r)}</span>`).join("")}</div></details>
${viol}
<details><summary>Задачи: ${m.tasks.length}${hot ? ` · срочных ${hot}` : ""}</summary><div class="tasks">${ts}</div></details>
</section>`;
}

function council() {
  const c = data.council;
  if (!c || !c.rounds) return "";
  const names = [["neon", "Gemini Neon"], ["astra", "GPT Astra"], ["fable", "Fable"]];
  const w = 760, rh = 34;
  const rows = names.map(([k, label], i) => {
    const s = c.scores[k] ?? [];
    const cells = s.map((v, j) => `<g class="tile ${v == null ? "mid" : tone(v, 10)}"><rect x="${220 + j * 120}" y="${i * rh + 4}" width="108" height="${rh - 8}" rx="6"/><text class="tn" x="${274 + j * 120}" y="${i * rh + 22}" text-anchor="middle">${v == null ? "нет оценки" : v + " из 10"}</text></g>`).join("");
    return `<g data-tip="${esc(s.length && s.some((v) => v != null) ? `${label}: оценки по кругам ${s.join(" → ")} из 10` : `${label} недоступен: оценки нет`)}"><text class="lbl" x="0" y="${i * rh + 22}">${label}</text>${cells}</g>`;
  }).join("");
  return `<section class="card" data-block id="council"><header><h2>Совет</h2><span class="meta">кругов: ${c.rounds}</span></header>
<svg viewBox="0 0 ${w} ${names.length * rh}" class="fig" role="img" aria-label="Оценки совета по кругам">${rows}</svg>
${c.dissent ? `<p class="job">Несогласный: ${esc(c.dissent)}</p>` : ""}${c.note ? `<p class="job">${esc(c.note)}</p>` : ""}</section>`;
}

function heavy() {
  if (!data.heavy?.length) return "";
  const h = 44, gap = 8;
  const rows = data.heavy.map((x, i) => `<g class="tile bad" ${tip(x.what, x.where)}><rect x="0" y="${i * (h + gap)}" width="760" height="${h}" rx="8"/><text class="tn" x="16" y="${i * (h + gap) + 27}">${i + 1}</text><text class="lbl" x="40" y="${i * (h + gap) + 27}">${esc(x.title)}</text></g>`).join("");
  return `<section class="card" data-block id="heavy"><header><h2>Три самые тяжёлые находки</h2></header><svg viewBox="0 0 760 ${data.heavy.length * (h + gap) - gap}" class="fig" role="img" aria-label="Три самые тяжёлые находки">${rows}</svg></section>`;
}

const css = fs.readFileSync(path.join(here, "page.css"), "utf8");
const html = `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Разбор вглубь: веб-приложение</title><style>${css}</style></head><body><main>
<section class="card top" data-block id="top"><header><h1>Разбор вглубь: веб-приложение</h1></header>
<div class="nums"><span><b>${mods.length}</b> модулей</span><span><b>${mods.reduce((a, m) => a + m.lines, 0).toLocaleString("ru")}</b> строк</span><span><b>${avg}</b> средняя из 5</span><span><b>${tasks.length}</b> задач</span><span><b>${mods.reduce((a, m) => a + m.violations.length, 0)}</b> нарушений границы</span></div>
${overview()}
<p class="job">Нажатие на плитку, узел, ось или задачу показывает основание и место в коде.</p>
</section>
${heavy()}
${council()}
${mods.map(card).join("\n")}

</main></body></html>`;
fs.writeFileSync(path.join(here, "index.html"), html);
console.log(`modules ${mods.length} tasks ${tasks.length} avg ${avg} bytes ${html.length}`);
