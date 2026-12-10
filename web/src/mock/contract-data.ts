// Данные страницы «API» прототипа «Документы» (web/public/mock-site/api.html) из настоящего договора:
// имена запросов, их хозяева и схемы ввода и ответа. В git не лежат: их отдаёт сборка страницы (vite.config.ts).
import { contract, z } from "@sb/protocol";

/** Адрес, по которому страница «API» читает данные. */
export const CONTRACT_URL = "/mock-site/data/sb-contract.json";

/** Закреплённые части, которые стоят на запросах. */
const SAID: Record<string, string> = { "doc.say": "say-human" };
const schema = (t: z.ZodType) => { try { const { $schema: _, ...s } = z.toJSONSchema(t, { unrepresentable: "any", io: "input" }); return s; } catch { return {}; } };

export function contractData(): string {
  const requests = contract.all().filter((d) => d.kind === "request").map((d) => ({
    name: d.name, owner: d.owner, target: d.target, ...(d.tool ? { tool: true } : {}), ...(d.reads ? { reads: true } : {}), ...(d.admin ? { admin: true } : {}),
    ...(SAID[d.name] ? { st: SAID[d.name] } : {}), ...(d.example !== undefined ? { example: d.example } : {}), input: schema(d.input), output: schema(d.output),
  }));
  return JSON.stringify({ requests });
}
