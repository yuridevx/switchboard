// Раскладка запусков процессов сессий по причинам: node classify.mjs [prod|test] → печать и out/<флот>/causes.json
import fs from "node:fs";
import path from "node:path";
const fleet = process.argv[2] ?? "prod";
const dir = path.join(import.meta.dirname, "out", fleet);
const read = (n) => (fs.existsSync(path.join(dir, `${n}.jsonl`)) ? fs.readFileSync(path.join(dir, `${n}.jsonl`), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
const ev = [];
for (const n of ["launch", "restart", "update", "model_switch", "session_", "stop", "rewind"]) for (const r of read(n)) ev.push(r);
const hostStarts = read("host_start").filter((r) => r.part === "host").sort((a, b) => a.at - b.at);
const bySession = new Map();
for (const e of ev) {
  if (!e.session) continue;
  if (!bySession.has(e.session)) bySession.set(e.session, []);
  bySession.get(e.session).push(e);
}
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const out = [];
for (const [session, list] of bySession) {
  list.sort((a, b) => a.at - b.at || (a.msg === "launch" ? 1 : -1));
  let lastLaunch = -1;
  list.forEach((e, i) => {
    if (e.msg !== "launch") return;
    const start = e.data?.start;
    const since = list.slice(lastLaunch + 1, i);
    const prev = lastLaunch >= 0 ? list[lastLaunch] : null;
    lastLaunch = i;
    let cause, detail = "";
    const machine = e.machine;
    const hs = hostStarts.filter((h) => h.machine === machine && h.at <= e.at && e.at - h.at < 10 * 60_000).at(-1);
    // после куска о журнале причину несёт сама строка: поле why (и by, keys)
    // в истории флота поле why строки журнала лежит колонкой text, остальное — в data
    const why = e.data?.why ?? e.text;
    if (why) (cause = `why:${why}`), (detail = [e.data.by, ...(e.data.keys ?? [])].filter(Boolean).join(" "));
    else if (start === "attach") cause = "attach";
    else if (start === "spawn" || start === "fork") {
      const crash = since.filter((x) => x.msg === "session_exited").at(-1);
      cause = prev ? (crash ? "crash→spawn" : since.some((x) => x.msg === "restart") ? "restart→spawn" : "respawn") : "open";
    } else {
      const restart = since.filter((x) => x.msg === "restart").at(-1);
      const crash = since.filter((x) => x.msg === "session_exited").at(-1);
      const stop = since.filter((x) => x.msg === "stop").at(-1);
      const rew = since.filter((x) => x.msg === "rewind").at(-1);
      if (restart && e.at - restart.at < 120_000) {
        const upd = since.filter((x) => x.msg === "update" && x.at <= restart.at + 2000);
        const keys = [...new Set(upd.flatMap((x) => x.data?.keys ?? []))];
        const ms = since.filter((x) => x.msg === "model_switch" && x.data?.how === "restart").at(-1);
        if (keys.length) (cause = "restart:update"), (detail = keys.sort().join("+"));
        else if (ms) cause = "restart:model";
        else if (prev?.data?.start === "attach") cause = "restart:after-host-update";
        else cause = "restart:?";
      } else if (crash && e.at - crash.at < 120_000) (cause = "crash"), (detail = (crash.text ?? "").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "<id>").slice(0, 90));
      else if (rew && e.at - rew.at < 120_000) cause = "rewind";
      else if (hs && !prev) cause = "host-start:no-holder";
      else if (hs && (!stop || stop.at < hs.at)) cause = "host-start:no-holder";
      else if (stop) cause = "start-after-stop";
      else if (!prev) cause = "first-seen";
      else cause = "?";
    }
    out.push({ at: e.at, day: day(e.at), session, machine, start, cause, detail });
  });
}
out.sort((a, b) => a.at - b.at);
fs.writeFileSync(path.join(dir, "causes.json"), JSON.stringify(out));
const now = Math.max(...out.map((x) => x.at));
const tab = (rows, key) => {
  const m = new Map();
  for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
};
console.log("== 7 дней, причина:", out.length);
for (const [k, v] of tab(out, (r) => r.cause)) console.log(String(v).padStart(6), k);
console.log("== последние 24 ч");
const d1 = out.filter((r) => r.at > now - 86_400_000);
for (const [k, v] of tab(d1, (r) => r.cause + (r.detail && r.cause.startsWith("restart") ? ` [${r.detail}]` : ""))) console.log(String(v).padStart(6), k);
console.log("== по дням × причина");
const days = [...new Set(out.map((r) => r.day))].sort();
const causes = tab(out, (r) => r.cause).map(([k]) => k);
console.log("день".padEnd(11) + causes.map((c) => c.slice(0, 14).padStart(15)).join(""));
for (const d of days) console.log(d.padEnd(11) + causes.map((c) => String(out.filter((r) => r.day === d && r.cause === c).length).padStart(15)).join(""));
console.log("== restart:update по ключам (7 дней)");
for (const [k, v] of tab(out.filter((r) => r.cause === "restart:update"), (r) => r.detail)) console.log(String(v).padStart(6), k);
console.log("== crash по тексту (7 дней)");
for (const [k, v] of tab(out.filter((r) => r.cause === "crash"), (r) => r.detail).slice(0, 15)) console.log(String(v).padStart(6), k);
console.log("== host_start (host) по машинам и дням");
for (const [k, v] of tab(hostStarts, (r) => `${day(r.at)} ${r.machine} сборка ${r.data?.build}`).sort()) console.log(String(v).padStart(4), k);

// число дизайна: новые процессы живых сессий без просьбы — строки с причиной не из {open, asked, died, boot, attach}
const named = out.filter((r) => r.cause.startsWith("why:"));
console.log("== строк с полем why:", named.length, "· без просьбы (settings, host, dropped):", named.filter((r) => !/^why:(open|asked|died|boot|attach)$/.test(r.cause)).length);
