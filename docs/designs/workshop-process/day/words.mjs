// Слова людей в разговорах сессий проекта за отрезок: только чтение истории (talk_find + session_history people).
import path from "node:path"; import { pathToFileURL } from "node:url"; import { writeFileSync } from "node:fs";
const [r0, project, hours = "30"] = process.argv.slice(2); const root = path.resolve(r0);
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const P = await imp("protocol/src/index.ts"); const { fleetEnv, pass } = await imp("tools/dev.mjs");
const api = P.createApi(P.httpTransport({ base: fleetEnv.SB2_BASE.replace(/\/$/, ""), key: pass("prod", "cli") }));
const since = Date.now() - Number(hours) * 3_600_000;
const cat = await api.call(P.talkFind, { project, limit: 400 });
const talks = (cat.talks ?? cat.items ?? []);
console.error("ключи каталога:", Object.keys(cat).join(","), "разговоров:", talks.length, "пример:", JSON.stringify(talks[0]).slice(0, 400));
const out = [];
for (const t of talks) {
  const last = t.at ?? t.last ?? t.until ?? 0; if (last && last < since) continue;
  let recs = [], before;
  for (let i = 0; i < 6; i++) { let r; try { r = await api.call(P.sessionHistory, { talk: t.talk ?? t.id, people: true, limit: 200, ...(before ? { before } : {}) }); } catch (e) { console.error("отказ", t.session ?? t.callsign, String(e).slice(0, 100)); break; }
    recs.push(...r.records); if (!r.cut || !r.records.length || r.records[0].at < since) break; before = r.records[0].pos ?? r.records[0].id; if (before === undefined) break; }
  for (const x of recs) if (x.at >= since && x.kind === "in") out.push({ at: x.at, session: t.session ?? t.callsign ?? t.name, from: x.from, text: x.text, keys: Object.keys(x).join(",") });
}
out.sort((a, b) => a.at - b.at); writeFileSync(`data/${project}-words.json`, JSON.stringify(out, null, 1)); console.log("записей людей:", out.length, "| сессий:", new Set(out.map((o) => o.session)).size);
