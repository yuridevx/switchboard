import { readFileSync } from "node:fs";
const { at, tickets, panel } = JSON.parse(readFileSync("data/poe2-open.json"));
const T = JSON.parse(readFileSync("data/poe2-ticket.json")).filter((l) => /-w\d+$/.test(String(l.data.ticket ?? "")));
const open = new Set(tickets.map((t) => t.id));
const waitsOf = new Map(tickets.map((t) => [t.id, t.links.filter((l) => !l.startsWith("check:") && (!/^poe2-w\d+$/.test(l) || open.has(l)))]));
const cnt = (xs) => Object.entries(xs.reduce((m, x) => { m[x] = (m[x] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]).map(([k, c]) => `${k} ${c}`).join(", ");
const kind = (l) => l.startsWith("number:") ? "число" : l.startsWith("check:") ? "проверка при «сделано»" : l.startsWith("wait:") ? "именное ожидание (скрипт)" : /^poe2-w\d+$/.test(l) ? (open.has(l) ? "открытый тикет" : "закрытый тикет") : /#\d+$/.test(l) ? "запрос" : "другое";
const free = tickets.filter((t) => t.state === "free"), taken = tickets.filter((t) => t.state === "taken");
const live = (t) => t.links.filter((l) => ["открытый тикет", "именное ожидание (скрипт)", "число", "запрос"].includes(kind(l)));
const fw = free.filter((t) => live(t).length), fn = free.filter((t) => !live(t).length);
console.log("открыто", tickets.length, "| свободно", free.length, "| взято", taken.length);
console.log("свободные с открытым ожиданием в ссылках:", fw.length, "| без:", fn.length);
const said = (t) => /жд[уёе]|до бо[её]в|до встреч|до приговор|до набора|до игры|не дошли|до \d+ /i.test(t.last);
console.log("свободные без ссылки-ожидания, но последняя строка «жду/до…»:", fn.filter(said).length, "| совсем без ожидания:", fn.filter((t) => !said(t)).length, "(из них на доске человека:", fn.filter((t) => !said(t) && t.board === "human").length + ")");
console.log("ссылки свободных:", cnt(free.flatMap((t) => t.links.map(kind))));
const tw = taken.filter((t) => (waitsOf.get(t.id) ?? []).length);
console.log("взятые с ожиданием (панель):", tw.length, "из", taken.length, "| виды:", cnt(taken.flatMap((t) => (waitsOf.get(t.id) ?? []).map(kind))));
const named = [...new Set(tickets.flatMap((t) => t.links.filter((l) => l.startsWith("wait:"))))]; console.log("именных ожиданий разных:", named.length, "| с «1-0», «game», «hotfix», «heroes»:", named.filter((n) => /1-0|game|hotfix|hero/.test(n)).length);
// кольца в ссылках открытых
const by = new Map(tickets.map((t) => [t.id, t])); let cyc = 0; const seenC = new Set();
const dfs = (id, path) => { const t = by.get(id); if (!t) return; for (const l of t.links) { if (!by.has(l)) continue; if (path.includes(l)) { const k = [...path.slice(path.indexOf(l)), ].sort().join(">"); if (!seenC.has(k)) { seenC.add(k); cyc++; console.log("  кольцо:", [...path.slice(path.indexOf(l)), l].join(" → ")); } continue; } if (path.length < 8) dfs(l, [...path, l]); } };
for (const t of tickets) dfs(t.id, [t.id]); console.log("колец в открытых сейчас:", cyc);
// снятые из-за круга ссылок
const dr = T.filter((l) => l.kind === "close" && l.data.outcome === "dropped"); console.log("снято:", dr.length, "| со словами «круг/кольц/цикл/друг друга/пересозда»:", dr.filter((l) => /круг ссыл|кольц|цикл|друг друга|пересозда|взаимн/i.test(l.text + " " + (l.data.fact ?? ""))).length);
console.log(dr.filter((l) => /круг ссыл|кольц|цикл|друг друга|пересозда|взаимн/i.test(l.text)).slice(0, 4).map((l) => "  " + l.text.slice(0, 200)).join("\n"));
console.log("снято со словами «нет проверки/без проверки/факта нет»:", dr.filter((l) => /нет проверки|без проверки|нечем закрыть|факта нет|нет факта|проверки нет/i.test(l.text)).length, "| «редк/частот»:", dr.filter((l) => /редк|частот/i.test(l.text)).length);
// приговоры до рубежа (19:00 UTC 11 дек.)
const mark = Date.UTC(2026, 11, 11, 19, 0); const vd = tickets.filter((t) => t.board === "verdicts");
console.log("приговоров открыто:", vd.length, "| заведены до выхода 1.0:", vd.filter((t) => t.since < mark).length, "| из них свободны:", vd.filter((t) => t.since < mark && t.state === "free").length);
console.log("условие «готово, когда» у открытых дел и бед: с числом/порогом:", tickets.filter((t) => ["jobs", "boss", "crowd", "route", "move", "marks", "power"].includes(t.board) && /\d/.test(t.ready) && /не больше|не меньше|≤|≥|<=|>=|ниже|выше|из \d|%|цел/i.test(t.ready)).length, "из", tickets.filter((t) => ["jobs", "boss", "crowd", "route", "move", "marks", "power"].includes(t.board)).length);

