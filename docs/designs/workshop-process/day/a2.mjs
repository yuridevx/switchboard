import { readFileSync } from "node:fs";
const T0 = JSON.parse(readFileSync("data/poe2-ticket.json")), W = JSON.parse(readFileSync("data/poe2-wake.json"));
const T = T0.filter((l) => /-w\d+$/.test(String(l.data.ticket ?? "")));
const cnt = (xs, f) => Object.entries(xs.reduce((m, x) => { const k = f(x); m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
const hm = (at) => new Date(at).toISOString().slice(8, 16).replace("T", " ");
const span = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)}с` : ms < 5_400_000 ? `${Math.round(ms / 60_000)}м` : `${(ms / 3_600_000).toFixed(1)}ч`);
const of = Map.groupBy(T, (l) => l.data.ticket);
const tick = [...of.entries()].map(([id, ls]) => { const post = ls.find((l) => l.kind === "post"); const end = ls.findLast((l) => l.kind === "close" || l.kind === "merge"); const board = ls.findLast((l) => l.data.board)?.data.board; return { id, ls, post, end, board, title: post?.text ?? "", key: post?.data.key, by: post?.data.by }; });
// 1. доска человека
console.log("== Ждёт вас"); for (const t of tick.filter((t) => t.board === "human")) console.log(t.id, hm(t.post.at), t.end ? "закрыт" : "ОТКРЫТ", "|", String(t.by).replace(/@.*/, ""), "|", t.title.slice(0, 150));
// 2. числа: сколько раз открывался тикет по одному числу
const num = tick.filter((t) => String(t.key).startsWith("number:"));
console.log("\n== тикеты чисел:", num.length); for (const [k, c] of cnt(num, (t) => t.key)) { const s = num.filter((t) => t.key === k); console.log(` ${c}× ${k} | закрыто ${s.filter((t) => t.end).length} | жизнь: ${s.filter((t) => t.end).map((t) => span(t.end.at - t.post.at)).join(",")}`); }
// 3. хуки: что будит испытателя
const tw = W.filter((l) => l.data.role === "poe2-tester"); console.log("\n== побудки испытателя по виду:", cnt(tw, (l) => l.kind).map(([k, c]) => `${k} ${c}`).join(", "));
console.log(cnt(tw.filter((l) => l.kind === "hook"), (l) => String(l.text).replace(/poe2-w\d+/g, "W").replace(/\d+/g, "N").slice(0, 110)).slice(0, 8).map(([k, c]) => `${c}× ${k}`).join("\n"));
for (const r of ["poe2-job", "poe2-build", "poe2-judge-boss", "poe2-duty"]) { const s = W.filter((l) => l.data.role === r && l.kind === "hook"); console.log(`\n== хуки ${r}: ${s.length}`); console.log(cnt(s, (l) => String(l.text).replace(/poe2-w\d+/g, "W").replace(/[0-9a-f]{7,}/g, "H").replace(/\d+/g, "N").slice(0, 120)).slice(0, 6).map(([k, c]) => `${c}× ${k}`).join("\n")); }
// 4. стук: кто кого
const kn = W.filter((l) => l.kind === "knock"); console.log("\n== стук по ролям:", cnt(kn, (l) => l.data.role).slice(0, 12).map(([k, c]) => `${k.replace("poe2-", "")} ${c}`).join(", "));
console.log(kn.slice(0, 400).filter((_, i) => i % 40 === 0).map((l) => hm(l.at) + " → " + l.data.role + ": " + String(l.text).replace(/\s+/g, " ").slice(0, 200)).join("\n"));
// 5. вид «add»: кто пишет строки
console.log("\n== строки add:", cnt(T.filter((l) => l.kind === "add"), (l) => String(l.data.by).replace(/@.*/, "").replace(/-\d+$/, "")).slice(0, 14).map(([k, c]) => `${k} ${c}`).join(", "));
// 6. тикеты с «1.0» в заголовке
const g = tick.filter((t) => /1\.0/.test(t.title)); console.log("\n== тикеты с «1.0»:", g.length, "закрыто", g.filter((t) => t.end).length, "| по доскам:", cnt(g, (t) => t.board).map(([k, c]) => `${k} ${c}`).join(", "));
// 7. заголовки «всё ещё», «снова», «после правки»
const again = tick.filter((t) => /всё ещё|снова|опять|после правки|повторн|не помогл/i.test(t.title)); console.log("\n== повтор беды новым тикетом:", again.length); for (const t of again.slice(0, 30)) console.log(" ", t.id, hm(t.post.at), t.board, t.end ? (t.end.kind === "merge" ? "дубль" : t.end.data.outcome) : "открыт", "|", t.title.slice(0, 120));
