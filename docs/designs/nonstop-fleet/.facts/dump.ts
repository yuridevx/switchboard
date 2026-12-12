// Выгрузка строк истории флота по именам: node docs/designs/nonstop-fleet/.facts/dump.ts <дней> <имя>... → facts/out/<имя>.jsonl
// Только чтение (log.query). Флот — SB2_ENV=prod.
import fs from "node:fs";
import path from "node:path";
import { httpTransport, newId } from "@sb/protocol";
import { fleetEnv, pass } from "../../../../tools/dev.mjs";

const [days, ...names] = process.argv.slice(2);
const fleet = process.env.SB2_ENV === "prod" ? "prod" : "test";
const t = httpTransport({ base: fleetEnv.SB2_BASE!, key: pass(fleet, "cli") });
const out = path.join(import.meta.dirname, "out", fleet);
fs.mkdirSync(out, { recursive: true });
const now = Date.now();
const since = now - Number(days) * 86_400_000;
for (const msg of names) {
  const seen = new Set<string>();
  const rows: unknown[] = [];
  let before = now + 1;
  for (;;) {
    const r = (await t.call({ type: "log.query", id: newId("r"), trace: newId("t"), msg, since, before, limit: 1000 })) as { ok: boolean; result?: { lines: Array<{ at: number }>; cut: boolean }; error?: unknown };
    if (!r.ok) throw new Error(`${msg}: ${JSON.stringify(r.error)}`);
    for (const l of r.result!.lines) {
      const k = JSON.stringify(l);
      if (!seen.has(k)) (seen.add(k), rows.push(l));
    }
    if (!r.result!.cut || !r.result!.lines.length) break;
    before = r.result!.lines.at(-1)!.at + 1;
  }
  fs.writeFileSync(path.join(out, `${msg}.jsonl`), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
  console.log(msg, rows.length);
}
