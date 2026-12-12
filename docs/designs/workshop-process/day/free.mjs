// Свободные тикеты: у кого открыты ссылки (ждёт), у кого нет (можно брать); взятые — по панели. Только чтение.
import path from "node:path"; import { pathToFileURL } from "node:url"; import { readFileSync, writeFileSync } from "node:fs";
const [r0, project] = process.argv.slice(2); const root = path.resolve(r0);
const imp = (p) => import(pathToFileURL(path.join(root, p)).href);
const P = await imp("protocol/src/index.ts"); const { fleetEnv, pass } = await imp("tools/dev.mjs");
const api = P.createApi(P.httpTransport({ base: fleetEnv.SB2_BASE.replace(/\/$/, ""), key: pass("prod", "cli") }));
const B = (await api.call(P.boardGet, { project })).boards; const all = B.flatMap((b) => b.tickets.map((t) => ({ ...t, board: b.name })));
const open = new Set(all.map((t) => t.id)); const out = [];
for (const t of all) { const d = (await api.call(P.boardGet, { project, ticket: t.id })).ticket; out.push({ id: t.id, board: t.board, state: t.state, since: t.since, moved: t.moved, urgent: !!t.urgent, title: t.title, links: d.links ?? [], ready: d.ready ?? "", lines: (d.lines ?? []).length, last: (d.lines ?? []).at(-1)?.text ?? "" }); }
const panel = { workers: [] };
writeFileSync(`data/${project}-open.json`, JSON.stringify({ at: Date.now(), tickets: out, panel }));
console.log("открыто", out.length);
