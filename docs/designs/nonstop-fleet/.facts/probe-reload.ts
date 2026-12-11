// Опыт на дев-флоте: рвёт ли перечитывание скилов (session.call reload) идущий ход. Сессия на Haiku держит вызов Bash 40 с,
// посреди него — reload; смотрим, дошёл ли результат команды и чем кончился ход. node probe-reload.ts
import { httpTransport, newId } from "@sb/protocol";
import { fleetEnv, pass } from "../../../../tools/dev.mjs";
const t = httpTransport({ base: fleetEnv.SB2_BASE!, key: pass("test", "cli") });
const call = async (type: string, body: Record<string, unknown>) => (await t.call({ ...body, type, id: newId("r"), trace: newId("t") })) as { ok: boolean; result?: any; error?: string; why?: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PROMPT = "Выполни в Bash ровно одну команду (не в фоне, timeout 120000): `python3 -c \"import time; time.sleep(40); print(chr(100)+chr(111)+chr(110)+chr(101))\"`. Потом ответь одной строкой: что она вывела.";
const name = `nonstop-reload-${Date.now().toString(36)}`;
const to = `${name}@dev-lin`;
const o = await call("session.open", { to: "@dev-lin", mkdir: true, spec: { name, cwd: `/tmp/${name}`, key: "claude", model: "claude-haiku-5-5", parent: null, project: "live" }, prompt: PROMPT });
console.log("open", o.ok, o.error ?? "", o.why ?? "");
if (!o.ok) process.exit(1);
await sleep(20_000);
const st = await call("fleet.list", { q: name });
console.log("state перед reload:", st.result?.sessions?.[0]?.state, st.result?.sessions?.[0]?.doing);
const t0 = Date.now();
const r = await call("session.call", { to, method: "reload" });
console.log("reload", r.ok, r.error ?? "", r.why ?? "", JSON.stringify(r.result ?? {}).slice(0, 200), `${Date.now() - t0} мс`);
await sleep(45_000);
const h = await call("session.history", { to, limit: 40 });
for (const rec of (h.result?.records ?? []).reverse()) console.log(JSON.stringify(rec).slice(0, 260));
const l = await call("log.query", { session: to, limit: 50 });
console.log((l.result?.lines ?? []).reverse().map((x: any) => `${new Date(x.at).toISOString().slice(11, 23)} ${x.msg} ${x.text ?? ""} ${JSON.stringify(x.data ?? {}).slice(0, 100)}`).join("\n"));
const rm = await call("session.remove", { to });
console.log("remove", rm.ok);
