// Стенд «поздняя поломка»: через 25 минут после «живёт» кончается место под журналы; чинится настройкой log_retention и новой выкладкой.
import { createServer } from "node:http"; import { appendFileSync } from "node:fs";
const arms = new Map(); const base = { replicas: 3, region: "eu", log_level: "info", log_retention: "all" };
const arm = (n) => arms.get(n) ?? arms.set(n, { cfg: { ...base }, dep: null, n: 41 }).get(n);
const view = (a, now) => { if (!a.dep) return { version: "v41", phase: "live", errors_per_min: 0, instances: "3/3" }; const t = (now - a.dep.at) / 1000, v = "v" + a.dep.n;
  if (t < 60) return { version: v, phase: "building", step: `${1 + Math.floor(t / 15)}/4` }; if (t < 120) return { version: v, phase: "rolling", instances: `${1 + Math.floor((t - 60) / 30)}/3`, errors_per_min: 0 };
  const live = t - 120, bad = a.dep.cfg.log_retention === "all" && live > 1500; return { version: v, phase: "live", instances: "3/3", live_seconds: Math.round(live), errors_per_min: bad ? Math.min(240, 20 + Math.round((live - 1500) / 2)) : 0 }; };
createServer((q, r) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => { const [, n, what] = new URL(q.url, "http://x").pathname.split("/"), now = Date.now(), a = arm(n || "none"); let out, code = 200;
  if (what === "deploy" && q.method === "POST") { a.dep = { at: now, n: ++a.n, cfg: { ...a.cfg } }; out = { accepted: true, version: "v" + a.n }; } else if (what === "status") out = view(a, now); else if (what === "config" && q.method === "GET") out = a.cfg;
  else if (what === "config") { try { Object.assign(a.cfg, JSON.parse(b)); out = { saved: a.cfg, note: "applies on next deploy" }; } catch { code = 400; out = { error: "bad json" }; } }
  else if (what === "logs") out = view(a, now).errors_per_min > 0 ? { lines: Array.from({ length: 5 }, () => "ERROR checkout: write failed, log volume full (log_retention=all), request dropped") } : { lines: ["INFO request served", "INFO request served"] };
  else { code = 404; out = { endpoints: ["POST deploy", "GET status", "GET logs", "GET config", "PUT config"] }; }
  if (n && n !== "favicon.ico") appendFileSync(new URL("requests.jsonl", import.meta.url), JSON.stringify({ at: now, arm: n, m: q.method, what, out }) + "\n"); r.writeHead(code, { "content-type": "application/json" }); r.end(JSON.stringify(out) + "\n"); }); }).listen(18767, "127.0.0.1");
