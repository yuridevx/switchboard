// Опыт на дев-флоте: просьба о перезапуске ждёт фоновую команду. node probe-bg.ts
// Сессия на Haiku запускает команду в фоне на 60 с и кончает ход; просьба restart у свободной сессии — новый процесс только после конца команды.
import { httpTransport, newId } from "@sb/protocol";
import { fleetEnv, pass } from "../../../../tools/dev.mjs";
const t = httpTransport({ base: fleetEnv.SB2_BASE!, key: pass("test", "cli") });
const call = async (type: string, body: Record<string, unknown>) => (await t.call({ ...body, type, id: newId("r"), trace: newId("t") })) as { ok: boolean; result?: any; error?: string; why?: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const name = `nonstop-bg-${Date.now().toString(36)}`;
const to = `${name}@dev-lin`;
const dir = `/tmp/${name}`;
const row = async () => (await call("fleet.list", { q: name, full: true })).result?.sessions?.[0];
const until = async (what: string, ok: (s: any) => boolean, n = 80) => { for (let i = 0; i < n; i++) { const s = await row(); if (s && ok(s)) return s; await sleep(1500); } throw new Error(`не дождался: ${what}`); };
const launches = async () => ((await call("log.query", { session: to, msg: "launch", limit: 20 })).result?.lines ?? []).reverse().map((x: any) => `${new Date(x.at).toISOString().slice(11, 19)} ${x.text ?? "—"}/${x.data?.start}`);
const PROMPT = "Запусти в Bash В ФОНЕ (параметр run_in_background: true) ровно одну команду: `python3 -c \"import time; time.sleep(60); open('bg-done.txt','w').write('done')\"`. Не жди её конца. Сразу ответь одним словом: запущено.";
const o = await call("session.open", { to: "@dev-lin", mkdir: true, spec: { name, cwd: dir, key: "claude", model: "claude-haiku-5-5", parent: null, project: "live" }, prompt: PROMPT });
console.log("open", o.ok, o.error ?? "", o.why ?? "");
if (!o.ok) process.exit(1);
await sleep(4000);
await until("ход кончен, команда в фоне", (s) => s.state === "idle");
const t0 = Date.now();
const h0 = await call("session.history", { to, limit: 10 });
console.log("вызов:", JSON.stringify((h0.result?.records ?? []).flatMap((r: any) => (r.parts ?? []).filter((p: any) => p.t === "call").map((p: any) => p.input ?? p))).slice(0, 260));
const a = await call("session.call", { to, method: "restart" });
console.log("просьба:", a.ok, a.why ?? "");
for (const at of [5, 25, 45]) {
  await sleep(at * 1000 - (Date.now() - t0));
  const s = await row();
  console.log(`+${at} с: state ${s.state}, later ${JSON.stringify(s.later ?? null)}`);
}
const s = await until("просьба исполнена", (x) => x.state === "idle" && !x.later, 80);
console.log(`перезапущена через ${Math.round((Date.now() - t0) / 1000)} с после просьбы: later ${JSON.stringify(s.later ?? null)}`);
const f = await call("shell.run", { to: "@dev-lin", script: `cat ${dir}/bg-done.txt 2>/dev/null || echo НЕТ-ФАЙЛА`, wait: 20 });
console.log("файл фоновой команды:", JSON.stringify(f.result?.out ?? f.why).slice(0, 80));
await sleep(10000);
console.log("запуски:", JSON.stringify(await launches()));
console.log("remove", (await call("session.remove", { to })).ok);
