// Проба y88, не для слияния: прежний шаг с чужим процессом claude — красный, новый — зелёный, новый со сменой процесса сессии — красный
import { spawn } from "node:child_process";
const { SB2_TAG: _, SB2_STEPS: __, ...env } = process.env;
const run = (name, want) => new Promise((done) => {
  const c = spawn(process.execPath, [`tools/fleet/probe-${name}.mjs`, ...process.argv.slice(2)], { env }); let out = "";
  c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (out += d));
  c.on("close", (code) => { const ok = code === want && (want === 0 || out.includes("процесс сессии сменился: был")); for (const l of out.split("\n").filter(Boolean)) console.log(`✓ [${name}] ${l.replace(/1 раз: место заказано.*?место отпущено · /, "")}`); console.log(`${ok ? "✓" : "✗"} проба ${name}: код ${code}, ждали ${want}`); done(ok); });
});
let good = true;
for (const [name, want] of [["old-stray", 1], ["new-stray", 0], ["new-swap", 1]]) good = (await run(name, want)) && good;
process.exit(good ? 0 : 1);
