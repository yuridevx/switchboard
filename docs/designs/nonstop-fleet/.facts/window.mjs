// Строки истории флота в окне: node window.mjs '<ISO с>' '<ISO по>' [машина] [сессия] — счёт по именам и строки без шума
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const [a, b, machine, session] = process.argv.slice(2);
const q = { since: Date.parse(a), before: Date.parse(b), limit: 1000, ...(machine && machine !== "-" ? { machine } : {}), ...(session ? { session } : {}) };
const f = path.join(os.tmpdir(), `sbwin-${process.pid}.json`);
const fd = fs.openSync(f, "w");
spawnSync("node", ["tools/fleet/call.ts", process.env.SB2_ENV === "prod" ? "prod" : "test", "cli", "log.query", JSON.stringify(q)], { cwd: path.join(import.meta.dirname, "../../../.."), stdio: ["ignore", fd, "inherit"], env: process.env });
const res = JSON.parse(fs.readFileSync(f, "utf8")).result;
fs.rmSync(f);
const r = res.lines.reverse();
const m = new Map();
for (const l of r) m.set(`${l.part} ${l.msg}`, (m.get(`${l.part} ${l.msg}`) ?? 0) + 1);
console.log("cut:", res.cut, [...m].sort((x, y) => y[1] - x[1]).map(([k, v]) => `${v} ${k}`).join(" · "));
const skip = new RegExp(process.env.SKIP ?? "^(call|route|frame|request)$");
for (const l of r.filter((l) => !skip.test(l.msg)).slice(0, Number(process.env.N ?? 40))) console.log(new Date(l.at).toISOString().slice(11, 23), l.machine, l.part, l.level[0], l.msg, l.session ?? "", (l.text ?? "").slice(0, 150), JSON.stringify(l.data ?? {}).slice(0, 170));
