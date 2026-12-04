// Данные страницы «API» прототипа «Документы» (web/public/mock-site/api.html) из настоящего договора:
// имена запросов, их хозяева и схемы ввода и ответа. node tools/build/docs-contract.mjs [--check]
// --check — ничего не пишет: файл в репо отличается от договора — выход 1. Ту же сверку держит тест рядом.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contract, z } from "../../protocol/src/index.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const FILE = "web/public/mock-site/data/sb-contract.json";

/** Закреплённые части, которые стоят на запросах. */
const SAID = { "doc.say": "say-human" };
const schema = (t) => { try { const { $schema: _, ...s } = z.toJSONSchema(t, { unrepresentable: "any", io: "input" }); return s; } catch { return {}; } };

export function generate() {
  const requests = contract.all().filter((d) => d.kind === "request").map((d) => ({
    name: d.name, owner: d.owner, target: d.target, ...(d.tool ? { tool: true } : {}), ...(d.reads ? { reads: true } : {}), ...(d.admin ? { admin: true } : {}),
    ...(SAID[d.name] ? { st: SAID[d.name] } : {}), ...(d.example !== undefined ? { example: d.example } : {}), input: schema(d.input), output: schema(d.output),
  }));
  return JSON.stringify({ requests });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = path.join(root, FILE), text = generate();
  const stale = !fs.existsSync(at) || fs.readFileSync(at, "utf8") !== text;
  if (process.argv.includes("--check")) {
    if (stale) { console.error(`${FILE} отстал от договора protocol — запусти node tools/build/docs-contract.mjs`); process.exit(1); }
  } else if (stale) fs.writeFileSync(at, text);
  console.log(`запросов: ${JSON.parse(text).requests.length}${stale ? " · записано" : " · без изменений"}`);
}
