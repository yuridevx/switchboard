import { readFileSync } from "node:fs";
const T0 = JSON.parse(readFileSync("data/poe2-ticket.json")), W = JSON.parse(readFileSync("data/poe2-wake.json"));
const T = T0.filter((l) => /-w\d+$/.test(String(l.data.ticket ?? "")));
const cnt = (xs, f) => Object.entries(xs.reduce((m, x) => { const k = f(x); m[k] = (m[k] ?? 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
const hh = (at) => new Date(at).toISOString().slice(8, 13).replace("T", " ");
const span = (ms) => (ms < 90_000 ? `${Math.round(ms / 1000)}с` : ms < 5_400_000 ? `${Math.round(ms / 60_000)}м` : `${(ms / 3_600_000).toFixed(1)}ч`);
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const tm = (xs) => xs.length ? `мед ${span(q(xs, .5))} · p90 ${span(q(xs, .9))} · макс ${span(Math.max(...xs))} (n=${xs.length})` : "нет";
console.log("отрезок:", new Date(T[0].at).toISOString(), "—", new Date(T.at(-1).at).toISOString());
console.log("виды:", cnt(T, (l) => l.kind).map(([k, c]) => `${k} ${c}`).join(", "));
// по часам
const hours = [...new Set(T.map((l) => hh(l.at)))];
console.log("\nчас | заведено | взято | закрыто(сделано/снято/ложн) | слито | повтор | отдано | ушёл");
for (const h of hours) { const s = T.filter((l) => hh(l.at) === h); const c = (k, f = () => true) => s.filter((l) => l.kind === k && f(l)).length;
  console.log(h, "|", c("post"), "|", c("take"), "|", `${c("close")} (${c("close", (l) => l.data.outcome === "done")}/${c("close", (l) => l.data.outcome === "dropped")}/${c("close", (l) => l.data.outcome === "false")})`, "|", c("merge"), "|", c("repeat"), "|", c("give"), "|", c("gone")); }
// по доскам
const of = Map.groupBy(T, (l) => l.data.ticket);
const tick = [...of.entries()].map(([id, ls]) => { const post = ls.find((l) => l.kind === "post"); const end = ls.findLast((l) => l.kind === "close" || l.kind === "merge"); const board = ls.findLast((l) => l.data.board)?.data.board; return { id, ls, post, end, board, title: post?.text ?? "", key: post?.data.key, by: post?.data.by, urgent: ls.some((l) => l.data.urgent) }; });
console.log("\nтикетов:", tick.length, "с постом в отрезке:", tick.filter((t) => t.post).length, "закрыто:", tick.filter((t) => t.end).length);
console.log("доска | заведено | закрыто сделано/снято/ложн/дубль | открыто");
for (const [b] of cnt(tick, (t) => t.board)) { const s = tick.filter((t) => t.board === b); const o = (x) => s.filter((t) => t.end && (t.end.kind === "merge" ? "dup" : t.end.data.outcome) === x).length;
  console.log(b, "|", s.filter((t) => t.post).length, "|", `${o("done")}/${o("dropped")}/${o("false")}/${o("dup")}`, "|", s.filter((t) => !t.end).length); }
// кто заводит
console.log("\nкто заводит:", cnt(tick.filter((t) => t.post), (t) => String(t.by).replace(/@.*/, "").replace(/-\d+$/, "")).map(([k, c]) => `${k} ${c}`).join(", "));
// факты закрытия
const done = T.filter((l) => l.kind === "close" && l.data.outcome === "done");
const head = (f) => { const s = String(f ?? ""); if (!s) return "(нет факта)"; if (s.startsWith("проверка")) return "проверка " + (s.match(/«([^»]+)»/)?.[1] ?? "?"); return s.split(/\s+/).slice(0, 3).join(" "); };
console.log("\n«сделано»", done.length, ":", cnt(done, (l) => head(l.data.fact)).map(([k, c]) => `${k} ${c}`).join("; "));
console.log("снято:", T.filter((l) => l.kind === "close" && l.data.outcome === "dropped").length, "ложн:", T.filter((l) => l.kind === "close" && l.data.outcome === "false").length);
// времена
const free = [], held = [], life = [];
for (const t of tick) { let freed, taken; for (const l of t.ls) { if (["post", "give", "gone"].includes(l.kind)) { if (taken !== undefined && l.kind !== "post") held.push(l.at - taken); freed = l.at; taken = undefined; } else if (l.kind === "take") { if (freed !== undefined) free.push(l.at - freed); taken = l.at; freed = undefined; } else if (l.kind === "close" || l.kind === "merge") { if (taken !== undefined) held.push(l.at - taken); freed = taken = undefined; } }
  if (t.post && t.end) life.push(t.end.at - t.post.at); }
console.log("\nсвободен→взят:", tm(free)); console.log("взят→отдан/закрыт:", tm(held)); console.log("заведён→закрыт:", tm(life));
// ушедшие держатели
console.log("\nушёл:", cnt(T.filter((l) => l.kind === "gone"), (l) => l.text).map(([k, c]) => `${c}× ${k}`).join("; "));
// ключи
console.log("\nключи постов:", cnt(tick.filter((t) => t.key), (t) => String(t.key).split(":")[0]).map(([k, c]) => `${k} ${c}`).join(", "));
console.log("повторы по ключу:", cnt(T.filter((l) => l.kind === "repeat"), (l) => String(l.data.key).split(":")[0]).map(([k, c]) => `${k} ${c}`).join(", "));
// побудки
const sent = W.filter((l) => l.kind !== "failed");
console.log("\nпобудки:", sent.length, cnt(sent, (l) => l.kind).map(([k, c]) => `${k} ${c}`).join(", "), "| в очередь:", sent.filter((l) => l.data.queued).length);
const acts = T.filter((l) => !["gone", "fact", "repeat"].includes(l.kind));
const idle = sent.filter((w, i) => { const next = sent.find((x, j) => j > i && x.data.worker === w.data.worker)?.at ?? Date.now(); return !acts.some((a) => a.data.by === w.data.worker && a.at >= w.at && a.at < next); });
console.log("без действия с тикетом:", idle.length, cnt(idle, (l) => l.kind).map(([k, c]) => `${k} ${c}`).join(", "));
console.log("побудок на роль:", cnt(sent, (l) => l.data.role).map(([k, c]) => `${k.replace("poe2-", "")} ${c}`).join(", "));
console.log("пустых на роль:", cnt(idle, (l) => l.data.role).map(([k, c]) => `${k.replace("poe2-", "")} ${c}`).join(", "));
