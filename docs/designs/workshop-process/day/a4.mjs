import { readFileSync } from "node:fs";
const T0 = JSON.parse(readFileSync("data/poe2-ticket.json"));
const T = T0.filter((l) => /-w\d+$/.test(String(l.data.ticket ?? "")));
const cnt = (xs, f) => Object.entries(xs.reduce((m, x) => { const k = f(x); m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
const span = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)}с` : ms < 5_400_000 ? `${Math.round(ms / 60_000)}м` : `${(ms / 3_600_000).toFixed(1)}ч`);
const of = Map.groupBy(T, (l) => l.data.ticket);
const tick = [...of.entries()].map(([id, ls]) => { const post = ls.find((l) => l.kind === "post"); const end = ls.findLast((l) => l.kind === "close" || l.kind === "merge"); return { id, ls, post, end, board: ls.findLast((l) => l.data.board)?.data.board, title: post?.text ?? "", key: post?.data.key, by: post?.data.by }; });
// 1. один ключ — несколько тикетов (ключ не пережил слияние)
const keyed = tick.filter((t) => t.key && !String(t.key).startsWith("number:"));
const multi = cnt(keyed, (t) => t.key).filter(([, c]) => c > 1);
console.log("ключей с несколькими тикетами:", multi.length, "| лишних тикетов:", multi.reduce((s, [, c]) => s + c - 1, 0), "из", keyed.length, "постов сторожей");
for (const [k, c] of multi.slice(0, 8)) { const s = keyed.filter((t) => t.key === k); console.log(` ${c}× ${k}: ${s.map((t) => `${t.id}→${t.end ? (t.end.kind === "merge" ? "слит в " + t.end.data.into : t.end.data.outcome) : "открыт"}`).join(", ")}`); }
// 2. исходы постов сторожей (.hooks)
const hk = tick.filter((t) => t.by === ".hooks"); console.log("\nпосты .hooks:", hk.length, cnt(hk, (t) => (t.end ? (t.end.kind === "merge" ? "дубль" : t.end.data.outcome) : "открыт")).map(([k, c]) => `${k} ${c}`).join(", "));
console.log("действий ролей над тикетами .hooks:", hk.reduce((s, t) => s + t.ls.filter((l) => !String(l.data.by).startsWith(".")).length, 0), "| переносов:", hk.reduce((s, t) => s + t.ls.filter((l) => l.kind === "move").length, 0));
// 3. тикеты чисел: закрыты книгой без единого действия роли
const num = tick.filter((t) => String(t.key).startsWith("number:") && t.end);
const untouched = num.filter((t) => !t.ls.some((l) => l.at < t.end.at && ["take", "add", "edit", "move", "give"].includes(l.kind) && !String(l.data.by).startsWith(".")));
console.log("\nтикеты чисел закрыто:", num.length, "| без единого действия роли:", untouched.length, "| только «взял»:", num.filter((t) => t.ls.some((l) => l.kind === "take") && !t.ls.some((l) => l.kind === "add" && !String(l.data.by).startsWith("."))).length);
console.log("  без действия по числам:", cnt(untouched, (t) => t.key.replace("number:", "")).map(([k, c]) => `${k} ${c}`).join(", "));
// 4. приговоры: исходы по тексту факта
const vd = T.filter((l) => l.kind === "close" && l.data.board === "verdicts" && l.data.outcome === "done");
const word = (l) => (String(l.data.fact ?? l.text).match(/прошла: (\w+)/)?.[1] ?? (String(l.data.fact).startsWith("тикеты") ? "ссылки" : String(l.data.fact).startsWith("число") ? "число" : "?"));
console.log("\nприговоров «сделано»:", vd.length, cnt(vd, word).map(([k, c]) => `${k} ${c}`).join(", "));
const vt = tick.filter((t) => t.board === "verdicts" && t.end && t.end.kind === "close"); const life = vt.map((t) => t.end.at - t.post.at).sort((a, b) => a - b);
console.log("приговор заведён→закрыт: мед", span(life[Math.floor(life.length / 2)]), "p90", span(life[Math.floor(life.length * .9)]), "n", life.length);
// 5. дела: закрыты чем
const jd = T.filter((l) => l.kind === "close" && l.data.board === "jobs"); console.log("\nдела закрыты:", jd.length, cnt(jd, (l) => l.data.outcome + ": " + (String(l.data.fact ?? "").startsWith("проверка") ? "проверка «" + (String(l.data.fact).match(/«([^»]+)»/)?.[1] ?? "?").slice(0, 28) + "»" : String(l.data.fact ?? l.text).split(/\s+/).slice(0, 3).join(" "))).map(([k, c]) => `${k} ${c}`).join("; "));
// 6. строки .workshop в тикетах (подсказки, экспозиция)
const ws = T.filter((l) => l.kind === "add" && (l.data.by === ".workshop" || !l.data.by || l.data.by === "")); console.log("\nстрок от службы в хронологии:", ws.length, cnt(ws, (l) => String(l.text).replace(/[0-9a-f]{7,}/g, "H").replace(/[\d,]+/g, "N").slice(0, 60)).slice(0, 6).map(([k, c]) => `${c}× ${k}`).join(" | "));
const perT = cnt(ws, (l) => l.data.ticket); console.log("  в одном тикете до", perT[0]?.[1], "строк; тикетов с ≥5 строк службы:", perT.filter(([, c]) => c >= 5).length);
// 7. give — причины
const gv = T.filter((l) => l.kind === "give"); console.log("\nотдано:", gv.length, "| с «ждёт/жду/до»:", gv.filter((l) => /жд|до приговор|до встреч|до игры|пока/i.test(l.text)).length);
console.log(gv.slice(-40).filter((_, i) => i % 5 === 0).map((l) => " " + String(l.text).slice(0, 170)).join("\n"));
// 8. edit/urgent
console.log("\nпомечено срочным:", T.filter((l) => l.kind === "urgent").length, "| срочных постов:", tick.filter((t) => t.post?.data.urgent).length);
