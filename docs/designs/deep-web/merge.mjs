// Сводит части карточек в cards.json: node merge.mjs
import fs from "node:fs";
const all = []; for (const p of "abcde") all.push(...JSON.parse(fs.readFileSync(`parts/${p}.json`, "utf8")));
const MAP = { "web/common": "web/main", "web/api": "web/api.ts", "web/docs": "web/Docs", "web/archive": "web/Archive", "web/Archive.tsx": "web/Archive", "web/Docs.tsx": "web/Docs", "web/Work.tsx": "web/Work",
  "web/public/mock-site/stub.js": "web/mock", "web/shots/run.mjs": "web/mock", "platform/fleet.ts": "platform/fleet", "protocol/client.ts": "protocol/client", "protocol/frame.ts": "protocol/frame", "protocol/picture.ts": "protocol/picture" };
const norm = (s) => {
  let n = s.replace(/\s*\(.*$/, "").trim();
  n = n.replace(/^web\/screens\/(docs|archive)$/, (_, x) => "web/" + x[0].toUpperCase() + x.slice(1)).replace(/^web\/screens\//, "web/").replace(/^(protocol\/contracts\/\w+)\.ts$/, "$1");
  n = MAP[n] ?? n;
  return /^(web|protocol|platform|services|host|keeper)\//.test(n) ? n : null;
};
for (const m of all) for (const k of ["calls", "calledBy"]) m[k] = [...new Set(m[k].map(norm).filter((x) => x && x !== m.name))].sort();
const OWN = { "web-session-9": "поток 1", "web-chat-1": "поток 1", "web-shell-5": "свободна" };
for (const m of all) for (const t of m.tasks) if (OWN[t.id]) t.owner = OWN[t.id];

// Важность и порядок задач; дубли между карточками сняты (одна задача — один модуль).
const DROP = new Set(["web-mock-6", "web-Work-2"]); // то же, что web-api-2 + web-speech-1 и web-lib-2
const ids = (mod, ns) => ns.split(" ").map((n) => `web-${mod}-${n}`);
const SEV = {
  "безопасность": [...ids("api", "1 5"), ...ids("_sb", "4")],
  "потеря данных": [...ids("Work", "1"), ...ids("settings", "3"), ...ids("session", "4 15"), ...ids("fleet", "5"), ...ids("_sb", "2"), ...ids("Docs", "1")],
  "гонка": [...ids("fleet", "1"), ...ids("Observe", "3 4"), ...ids("Docs", "7"), ...ids("Archive", "6"), ...ids("Factory", "2"), ...ids("Work", "6"), ...ids("session", "1 3 11 12"), ...ids("speech", "2"), ...ids("mock", "7 8"), ...ids("_sb", "3 6"), ...ids("main", "6")],
  "граница": [...ids("fleet", "3 8"), ...ids("Fleet", "1"), ...ids("settings", "1 2 4 5 8"), ...ids("Settings", "1"), ...ids("Machine", "3"), ...ids("Spend", "1"), ...ids("Docs", "2 3 5 6"), ...ids("Archive", "1 2 3 4 8"), ...ids("Factory", "1 3"), ...ids("session", "5 6 7 9 10"), ...ids("chat", "1 2 3"), ...ids("api", "2"), ...ids("store", "1"), ...ids("lib", "2 3 4 5"), ...ids("shell", "1 2 5"), ...ids("speech", "1"), ...ids("main", "1 3"), ...ids("mock", "1 2 3 4 11"), ...ids("_sb", "5 8")],
};
const AFTER = { "web-Settings-1": ["web-Fleet-1"], "web-Observe-5": ["web-Fleet-1"], "web-Archive-4": ["web-fleet-3"], "web-Machine-3": ["web-fleet-3", "web-Archive-4"], "web-Factory-5": ["web-Factory-1"], "web-Docs-6": ["web-Factory-3"],
  "web-api-5": ["web-api-1"], "web-mock-4": ["web-Spend-1"], "web-mock-1": ["web-mock-2", "web-mock-3", "web-mock-4", "web-mock-5"], "web-mock-10": ["web-mock-9"], "web-session-6": ["web-session-7"], "web-shell-1": ["web-session-7"],
  "web-main-4": ["web-shell-2", "web-lib-4"], "web-Docs-5": ["web-_sb-4"], "web-settings-3": ["web-main-1"] };
const TEXT = { "web-Spend-1": "Убрать с экрана ветку слоёв и приведения типов «as never»: поля split и ответа parts в договоре analytics.query и в службе нет. Слои вернутся отдельной задачей потока 1, когда поле появится в договоре",
  "web-Work-8": "Убрать clampList и его тест" };
const known = new Set(all.flatMap((m) => m.tasks.map((t) => t.id)));
for (const m of all) {
  m.tasks = m.tasks.filter((t) => !DROP.has(t.id));
  for (const t of m.tasks) {
    if (TEXT[t.id]) t.what = TEXT[t.id];
    t.severity = Object.keys(SEV).find((k) => SEV[k].includes(t.id)) ?? "прочее";
    t.after = AFTER[t.id] ?? [];
    for (const a of t.after) if (!known.has(a) || DROP.has(a)) throw new Error(`after: нет задачи ${a}`);
  }
}
for (const k in SEV) for (const id of SEV[k]) if (!known.has(id)) throw new Error(`severity: нет задачи ${id}`);

// Поправки совета, подтверждённые по коду: round1.json, round2.json …
for (const f of fs.readdirSync(".").filter((x) => /^round\d+\.json$/.test(x)).sort()) {
  const r = JSON.parse(fs.readFileSync(f, "utf8"));
  const mod = (n) => { const m = all.find((x) => x.name === n); if (!m) throw new Error(`${f}: нет модуля ${n}`); return m; };
  for (const a of r.axes ?? []) { const x = mod(a.mod).axes[a.axis]; x.score = a.score ?? x.score; if (a.why) x.why = a.why; if (a.add) { x.why = `${a.add}. ${x.why}`; x.where = `${a.where}; ${x.where}`; } }
  for (const v of r.viol ?? []) mod(v.mod).violations.push({ what: v.what, where: v.where });
  for (const [id, e] of Object.entries(r.edits ?? {})) { const t = all.flatMap((m) => m.tasks).find((x) => x.id === id); if (!t) throw new Error(`${f}: нет задачи ${id}`); Object.assign(t, e); }
  for (const id of r.drop ?? []) for (const m of all) m.tasks = m.tasks.filter((t) => t.id !== id);
  for (const a of r.add ?? []) { const m = mod(a.mod), pre = m.tasks[0].id.replace(/-\d+$/, ""), n = Math.max(...m.tasks.map((t) => +t.id.match(/-(\d+)$/)[1])) + 1; m.tasks.push({ id: `${pre}-${n}`, ...a.task }); }
  for (const s of r.scores ?? []) mod(s.mod).score = s.score;
}
const extra = fs.existsSync("council.json") ? JSON.parse(fs.readFileSync("council.json", "utf8")) : {};
const out = { group: "web", commit: "d49dd263d63a4d4ac63834a907e0c64aff76ebee", modules: all, heavy: extra.heavy ?? [], council: extra.council ?? { rounds: 0, scores: { neon: [], astra: [], fable: [] }, dissent: "" } };
fs.writeFileSync("cards.json", JSON.stringify(out, null, 1));
console.log(all.length, all.reduce((a, m) => a + m.tasks.length, 0));
