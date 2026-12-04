// Документ «API» прототипа «Документы»: данные его страницы (web/public/mock-site/api.html) строятся из настоящего договора —
// имён запросов, их хозяев и схем ввода и ответа. Поменялся договор — перезапусти.
// Запуск: node docs/designs/docs/contract.mjs
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const { contract } = await import(pathToFileURL(root + "protocol/src/index.ts").href);
const { z } = createRequire(root + "protocol/package.json")("zod");

/** Закреплённые части, которые стоят на запросах. */
const SAID = { "doc.say": "say-human" };
const schema = (t) => { try { const { $schema: _, ...s } = z.toJSONSchema(t, { unrepresentable: "any", io: "input" }); return s; } catch { return {}; } };
const requests = contract.all().filter((d) => d.kind === "request").map((d) => ({
  name: d.name, owner: d.owner, target: d.target, ...(d.tool ? { tool: true } : {}), ...(d.reads ? { reads: true } : {}), ...(d.admin ? { admin: true } : {}),
  ...(SAID[d.name] ? { st: SAID[d.name] } : {}), ...(d.example !== undefined ? { example: d.example } : {}), input: schema(d.input), output: schema(d.output),
}));
writeFileSync(root + "web/public/mock-site/data/sb-contract.json", JSON.stringify({ requests }));
console.log(`запросов: ${requests.length}, хозяев: ${new Set(requests.map((r) => r.owner)).size}`);
