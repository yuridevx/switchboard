import { it } from "vitest";
import { make as chat } from "../src/modules/chat/chat.ts";
import { crashed, FakeHolders, stand, type FakeProc, type Stand } from "../stand/index.ts";
const rnd = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const CS = "site@laptop", PULT = "pult~yuri@example.com";
const txt = (p: FakeProc) => p.inputs.map((i) => ({ uuid: i.uuid as string, text: typeof i.message.content === "string" ? i.message.content : (i.message.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n") }));
const S: Record<string, number> = {}; const bump = (k: string, n = 1) => (S[k] = (S[k] ?? 0) + n);
it("случайные смерти", { timeout: 1_500_000 }, async () => {
  const wrong: string[] = [], FROM = Number(process.env.FROM ?? 1);
  for (let seed = FROM; seed < FROM + Number(process.env.SEEDS ?? 60) && wrong.length < 8; seed++) {
    const r = rnd(seed), trail: string[] = [], holders = new FakeHolders(), all: Stand[] = []; let st = await stand({ holders, modules: [chat()] }); all.push(st);
    await st.open("site"); const procs = new Set<FakeProc>(), taken = new WeakMap<FakeProc, number>(); const said: Array<{ m: string; uuid: string }> = []; let n = 0, u = 0;
    const tick = async (k: number) => { for (let i = 0; i < k; i++) await new Promise((x) => setImmediate(x)); };
    const s = () => st.kernel.sessions.get(CS), proc = () => { const p = holders.procs.get(CS); if (p) procs.add(p); return p; };
    const ask = async (type: string, f: object) => { let done: any; void st.request(type, { to: CS, ...f }, PULT).then((x) => (done = x), (e) => (done = { ok: false, error: e.message })); for (let i = 0; i < 400 && !done; i++) { await tick(2); if (i > 60) st.clock.advance(3_000); if (i % 20 === 19 && type === "session.stop") { const p = proc(); if (p?.alive) p.exit(0); } } return done ?? { ok: false, error: "нет ответа" }; };
    for (let i = 0; i < 26; i++) {
      proc(); const x = r(), p = proc();
      if (x < 0.34) { const m = `М${++n}ц`, a = await ask("message", { text: m, ...(r() < 0.2 ? { priority: "now" } : {}) }); trail.push(`${m}${a.ok ? "" : "✕" + a.error}`); if (a.ok) said.push({ m, uuid: a.result.uuid }); }
      else if (x < 0.52 && p?.alive && p.inputs.length > (taken.get(p) ?? 0)) { const from = taken.get(p) ?? 0, k = 1 + Math.floor(r() * (p.inputs.length - from)); p.send({ type: "system", subtype: "session_state_changed", state: "running" }); p.send({ type: "assistant", uuid: `11111111-1111-4111-8111-${String(++u).padStart(12, "0")}`, user_message_uuids: p.inputs.slice(from, from + k).map((q) => q.uuid), message: { content: [] } }); taken.set(p, from + k); trail.push(`взял ${k}`); }
      else if (x < 0.62 && p?.alive) { p.send({ type: "result", subtype: "success", result: "готово", session_id: "s" }); p.send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" }); trail.push("конец хода"); }
      else if (x < 0.74 && p?.alive) { p.exit(null, "", "SIGKILL"); bump("убит процесс"); trail.push("УБИТ"); }
      // ход, который начал сам процесс: работа кончилась, ответ модели без номеров сообщений (w933)
      else if (x < 0.78 && p?.alive && s()?.state === "idle" && !s()!.rec.turn) { const id = `own-${u++}`; p.send({ type: "system", subtype: "task_started", task_id: id, description: "фон" }); p.send({ type: "system", subtype: "task_notification", task_id: id, status: "completed", summary: "готово" }); p.send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" }); const heard = r() < 0.6; if (heard) p.send({ type: "assistant", uuid: `own-a-${u}`, message: { id: `m-${u}`, role: "assistant", content: [{ type: "text", text: "беру итог" }] } }); await tick(20); trail.push(heard ? "свой ход" : "свой ход без ответа"); if (r() < 0.5 && s()?.state === "busy") { p.exit(null, "", "SIGKILL"); bump("убит в своём ходе"); trail.push("УБИТ в своём"); let next: FakeProc | undefined; for (let i = 0; i < 400 && s()?.state !== "failed"; i++) { await new Promise((x) => setTimeout(x, 5)); next = proc(); if (next && next !== p && next.inputs.length) break; } const words = next && next !== p ? txt(next).map((i) => i.text).join("\n") : ""; if (s()?.state === "failed") bump("второй сбой подряд"); else if (/посреди хода|Итога фоновых/.test(words)) bump("свой ход продолжен"); else wrong.push(`seed ${seed}: свой ход пропал молча, state ${s()?.state} | ${trail.join(" ")}`); } }
      else if (x < 0.8 && p?.alive) { p.send({ type: "system", subtype: "task_started", task_id: `bg-${u++}`, description: "фон" }); trail.push("фон"); }
      else if (x < 0.88) { bump("Host упал"); trail.push("HOST УПАЛ"); try { st = await crashed(st, { modules: [chat()] }); all.push(st); } catch (e) { wrong.push(`seed ${seed}: Host не встал ${(e as Error).message.slice(0, 160)} | ${trail.join(" ")}`); break; } }
      else if (x < 0.93) { if (p?.alive) p.exit(0, "", null, true); await tick(20); await holders.reboot(); bump("перезагрузка"); trail.push("ПЕРЕЗАГРУЗКА"); try { st = await crashed(st, { modules: [chat()] }); all.push(st); } catch (e) { wrong.push(`seed ${seed}: Host не встал после перезагрузки ${(e as Error).message.slice(0, 160)}`); break; } }
      else if (x < 0.96) { const a = await ask("session.stop", {}); trail.push(`стоп${a.ok ? "" : "✕"}`); }
      else { const a = await ask("session.start", {}); trail.push(`старт${a.ok ? "" : "✕" + a.error}`); }
      await tick(Math.floor(r() * 30)); if (r() < 0.12) st.clock.advance(31_000);
    }
    await tick(60); proc();
    const talk = st.talk(), rec = s()?.rec, queue = rec ? JSON.stringify(st.kernel.disk.inputs(rec.serial)) : "", lost = JSON.stringify(rec?.broken ?? {}); bump("сообщений", said.length);
    for (const { m, uuid } of said) {
      const ins = talk.filter((q) => q.kind === "in" && q.id === uuid).length, drop = talk.filter((q) => q.kind === "mark" && q.what === "dropped" && (q as any).id === uuid).length, wait = queue.includes(`"${uuid}"`) || queue.includes(m);
      const given = [...procs].filter((q) => txt(q).some((i) => i.uuid === uuid)).length, named = [...procs].some((q) => txt(q).some((i) => i.uuid !== uuid && i.text.includes(m)));
      bump(ins ? "в ходе" : drop ? (named ? "отметка и названо" : "отметка") : wait ? "в очереди" : "ПРОПАЛО");
      if (!ins && !drop && !wait) wrong.push(`seed ${seed}: ${m} ПРОПАЛО (broken ${lost.slice(0, 120)}) | ${trail.join(" ")}`);
      if (ins > 1) wrong.push(`seed ${seed}: ${m} в разговоре дважды | ${trail.join(" ")}`);
      if (given > 1) { bump("отдано двум процессам"); wrong.push(`seed ${seed}: ${m} отдано ${given} процессам (в ходе ${ins}, отметка ${drop}) | ${trail.join(" ")}`); }
      if (drop && ins) wrong.push(`seed ${seed}: ${m} и в ходе, и «не дошло» | ${trail.join(" ")}`);
    }
    bump(`конец: ${s()?.state}`); bump("прогонов");
    for (const x of all) { let over = false; void x.stop().finally(() => (over = true)); for (let i = 0; !over && i < 3000; i++) { await tick(2); if (i > 40) x.clock.advance(1_000); } }
  }
  throw new Error(`ИТОГ ${JSON.stringify(S)}\nПЛОХО ${wrong.length}\n${wrong.join("\n").slice(0, 7000)}`);
});
