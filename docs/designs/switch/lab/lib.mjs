// Проба смены модели и харнеса на дев-флоте: свои сессии, своя папка; уборка в конце.
import crypto from "node:crypto"; import fs from "node:fs"; import { execFileSync } from "node:child_process";
const W = process.env.HOME + "/vizmem/wt-switch";
const { httpTransport, newId, visible } = await import(W + "/protocol/src/index.ts");
const { fleetEnv, pass } = await import(W + "/tools/dev.mjs");
const FLEET = "test", M = "dev-lin";
const http = httpTransport({ base: fleetEnv.SB2_BASE, key: pass(FLEET, "cli") });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function call(type, f = {}) { for (let i = 0; ; i++) { try { return await http.call({ ...f, type, id: newId("r"), trace: newId("t") }); } catch (e) { if (i > 3) throw e; await sleep(3000); } } }
export async function must(type, f) { for (let i = 0; ; i++) { const r = await call(type, f); if (r.ok) return r.result; const why = `${type}: ${r.error?.word ?? r.word ?? ""} — ${r.error?.why ?? r.why}`; if (i < 40 && /не на связи|shutting|no_proxy/.test(why)) { await sleep(5000); continue; } throw new Error(why); } }
export const rnd = (n = 4) => crypto.randomBytes(n).toString("hex");
export const HAR = { claude: { key: "claude", model: "claude-haiku-5-5" }, codex: { key: "chatgpt", model: "gpt-6.2-sol" }, agy: { key: "gemini", model: "gemini-4-hydrogen-low" } };
export async function put(name, bytes) { const hash = crypto.createHash("sha256").update(bytes).digest("hex"); const l = (await must("files.put", { files: [{ hash, size: bytes.length }] })).upload[hash]; if (l) { const r = await fetch(l, { method: "PUT", body: bytes }); if (!r.ok) throw new Error("put " + r.status); } return { name, hash, size: bytes.length }; }
export async function picture() { const n = String(1000 + crypto.randomInt(9000)), f = `/tmp/swpic-${rnd()}.png`; execFileSync("python3", [process.env.HOME + "/vizmem/work/switch/pic.py", n, f]); const b = fs.readFileSync(f); return { n, file: await put("shot.png", b) }; }
export async function sh(script) { let r = await must("shell.run", { to: "@" + M, script, shell: "bash", wait: 30 }); while (r.state === "running") r = await must("shell.wait", { to: "@" + M, run: r.run, wait: 30 }); return String(r.stdout ?? r.out ?? ""); }
export async function open(name, doc, extra = {}) {
  const cwd = `/tmp/swprobe/${name}`;
  const r = await must("session.open", { to: "@" + M, spec: { name, cwd, project: "live", ...doc, ...extra }, mkdir: true });
  return sess(r.callsign, cwd);
}
export function sess(cs, cwd) {
  const row = async () => (await must("fleet.list", { machine: M, full: true })).sessions.find((x) => x.callsign === cs);
  const raw = async () => { const r = await must("session.watch", { to: cs, after: 0 }); await must("session.unwatch", { to: cs }); return (r.events ?? []).filter((x) => x.kind && x.seq); };
  const idle = async (ms = 240000) => { const e = Date.now() + ms; let x; while (Date.now() < e) { x = await row(); if (["idle", "failed", "stopped"].includes(x?.state) && !(x.later ?? []).includes("key")) return x; await sleep(1500); } throw new Error(`${cs}: не свободна — ${x?.state} later ${x?.later}`); };
  const s = { cs, cwd, row, raw, idle,
    send: (text, more) => must("message", { to: cs, text, ...more }),
    async turn(text, more, ms = 240000) {
      const t0 = Date.now(), { uuid } = await s.send(text, more);
      while (Date.now() - t0 < ms) { await sleep(1500); const all = await raw(), at = all.findIndex((r) => r.kind === "in" && r.id === uuid); if (at < 0) { const x = await row(); if (x?.state === "failed") return { failed: x.error, ms: Date.now() - t0 }; continue; } const after = all.slice(at + 1), e = after.findIndex((r) => r.kind === "end"); if (e < 0) continue; const seg = after.slice(0, e + 1); const outs = seg.filter((r) => r.kind === "out" && !r.under);
        return { text: outs.flatMap((r) => r.parts.filter((p) => p.t === "text").map((p) => p.text)).join("\n"), calls: outs.flatMap((r) => r.parts.filter((p) => p.t === "call")).map((c) => c.tool + " " + JSON.stringify(c.input).slice(0, 160)), end: seg.at(-1), usage: outs.findLast((r) => r.usage)?.usage, model: outs.findLast((r) => r.model)?.model, harness: outs.at(-1)?.harness, ms: Date.now() - t0 }; }
      return { timeout: true, state: (await row())?.state, ms };
    },
    async move(doc) { const t0 = Date.now(), r = await call("session.update", { to: cs, patch: doc }); if (!r.ok) return { refused: `${r.error?.word ?? r.word}: ${r.error?.why ?? r.why}`, ms: Date.now() - t0 }; return { ...r.result, ms: Date.now() - t0 }; },
    act: (method, args) => call("session.call", { to: cs, method, ...(args !== undefined ? { args } : {}) }),
    file: (n) => sh(`cat ${cwd}/${n} 2>/dev/null || true`),
    remove: () => call("session.remove", { to: cs }),
    journal: async (limit = 300) => (await must("machine.journal", { to: "@" + M, session: cs, limit })).lines,
  };
  return s;
}
export const ctxOf = (u) => (u ? (u.in ?? 0) + (u.cached ?? 0) + (u.written ?? 0) : 0);
export const one = (t, n = 260) => String(t ?? "").replace(/\s+/g, " ").slice(0, n);
export const OUT = process.env.HOME + "/vizmem/work/switch/out.jsonl";
export const log = (o) => { fs.appendFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), ...o }) + "\n"); console.log(JSON.stringify(o)); };
