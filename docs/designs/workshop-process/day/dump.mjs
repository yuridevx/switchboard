// Сырьё суток мастерской: строки истории флота «ticket» и «wake» проекта за отрезок — в файлы (только чтение).
// Запуск: SB2_ENV=prod node --experimental-strip-types dump.mjs <корень репозитория> <проект> <часов> <папка>
import path from "node:path"; import { pathToFileURL } from "node:url"; import { writeFileSync } from "node:fs";
const [r0, project, hours = "24", out = "."] = process.argv.slice(2); const root = path.resolve(r0);
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const P = await imp("protocol/src/index.ts"); const { fleetEnv, pass } = await imp("tools/dev.mjs");
const api = P.createApi(P.httpTransport({ base: fleetEnv.SB2_BASE.replace(/\/$/, ""), key: pass("prod", "cli") }));
const until = Date.now(), since = until - Number(hours) * 3_600_000;
async function read(msg) { const all = []; for (let before = until; ;) { const r = await api.call(P.logQuery, { msg, since, before, limit: 200 });
  all.push(...r.lines.filter((l) => l.msg === msg && l.data?.project === project)); if (!r.cut || !r.lines.length) break; const last = r.lines.at(-1).at; before = last < before ? last : before - 1; } return all.sort((a, b) => a.at - b.at); }
for (const msg of ["ticket", "wake"]) { const lines = await read(msg); writeFileSync(path.join(out, `${project}-${msg}.json`), JSON.stringify(lines)); console.log(msg, lines.length, lines[0] ? new Date(lines[0].at).toISOString() : ""); }
writeFileSync(path.join(out, `${project}-span.json`), JSON.stringify({ since, until }));
