import fs from "node:fs";
import path from "node:path";
const dir = path.join(import.meta.dirname, "out", process.argv[2] ?? "prod");
const read = (n) => fs.readFileSync(path.join(dir, `${n}.jsonl`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
const c = JSON.parse(fs.readFileSync(path.join(dir, "causes.json"), "utf8"));
const hs = read("host_start").filter((r) => r.part === "host").sort((a, b) => a.at - b.at);
const t = (ms) => new Date(ms).toISOString().slice(5, 19).replace("T", " ");
// двойные: restart:? через <15 с после restart:update той же сессии
const bySess = Map.groupBy(c, (r) => r.session);
let dbl = 0, q = 0, qOther = [];
for (const [s, l] of bySess) l.forEach((r, i) => {
  if (r.cause !== "restart:?") return;
  q++;
  const p = l[i - 1];
  if (p && r.at - p.at < 15_000 && (p.cause === "restart:update" || p.cause === "restart→spawn")) dbl++;
  else qOther.push(`${t(r.at)} ${s} prev=${p?.cause} ${p ? Math.round((r.at - p.at) / 1000) + "s" : ""}`);
});
console.log("restart:? всего", q, "из них второй перезапуск ≤15 с после первого:", dbl);
console.log(qOther.slice(0, 30).join("\n"));
// crash: расстояние до ближайшего предыдущего host_start машины
const sx = read("session_").filter((r) => r.msg === "session_exited");
const near = (r) => { const h = hs.filter((x) => x.machine === r.machine && x.at <= r.at).at(-1); return h ? r.at - h.at : Infinity; };
const buckets = { "≤2 мин после старта Host": 0, "2–10 мин": 0, "позже": 0 };
const kinds = new Map();
for (const r of sx) {
  const d = near(r);
  const b = d <= 120_000 ? "≤2 мин после старта Host" : d <= 600_000 ? "2–10 мин" : "позже";
  buckets[b]++;
  const k = (r.text ?? "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/кусок \d+/g, "кусок N").replace(/\d+/g, "N").slice(0, 150) + " | " + b;
  kinds.set(k, (kinds.get(k) ?? 0) + 1);
}
console.log("session_exited всего", sx.length, buckets);
for (const [k, v] of [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 14)) console.log(String(v).padStart(5), k);
console.log("== session_exited по дням и машинам");
const m = new Map();
for (const r of sx) { const k = new Date(r.at).toISOString().slice(0, 13) + " " + r.machine; m.set(k, (m.get(k) ?? 0) + 1); }
for (const [k, v] of [...m].sort()) console.log(String(v).padStart(5), k);
console.log("== respawn: примеры");
const rs = c.filter((r) => r.cause === "respawn");
const names = new Map();
for (const r of rs) { const k = r.session.replace(/[0-9a-f]{6,}/g, "*").replace(/-\d+@/, "-N@"); names.set(k, (names.get(k) ?? 0) + 1); }
for (const [k, v] of [...names].sort((a, b) => b[1] - a[1]).slice(0, 20)) console.log(String(v).padStart(5), k);
console.log("== session_os_stop / session_failed");
const o = read("session_").filter((r) => r.msg !== "session_exited");
const mm = new Map();
for (const r of o) { const k = r.msg + " | " + (r.text ?? "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").replace(/\d+/g, "N").slice(0, 110); mm.set(k, (mm.get(k) ?? 0) + 1); }
for (const [k, v] of [...mm].sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(String(v).padStart(5), k);
