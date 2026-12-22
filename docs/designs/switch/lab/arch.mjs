import { HAR, open, sess, rnd, log, one, sleep, call, must } from "./lib.mjs";
const [kind] = process.argv.slice(2), tag = rnd(3), word = "квант" + rnd(2), ASK = "Без инструментов: какое кодовое слово этого разговора? Не знаешь — ответь «не знаю».";
const s = await open(`swa-${kind}-${tag}`, HAR.claude); let k;
try {
  await s.turn(`Кодовое слово этого разговора: ${word}. Ответь: готово.`);
  if (kind === "clear") { await s.move(HAR.codex); const c = await call("session.rewind", { to: s.cs }); await sleep(3000); await s.idle(); const t = await s.turn(ASK); log({ probe: "arch-clear", clear: c.ok, why: c.why ?? c.error?.why, "пришло после очистки": !!t.text?.includes(word), text: one(t.text, 80) }); }
  if (kind === "rewind") { await s.move(HAR.codex); const q = await s.turn("Ответь: первый."); const first = (await s.raw()).findLast((r) => r.kind === "in"); const c = await call("session.rewind", { to: s.cs, upto: first.id }); await sleep(3000); await s.idle(); const t = await s.turn(ASK); log({ probe: "arch-rewind", first: q.end?.stop, rewind: c.ok ? c.result : c.why, "факт до смены помнит": !!t.text?.includes(word), text: one(t.text, 80), marks: (await s.raw()).filter((r) => r.kind === "mark").map((r) => r.what) }); }
  if (kind === "copy") { const r = await must("session.open", { to: "@dev-lin", spec: { name: `swa-kid-${tag}`, parent: null }, source: { session: s.cs } }); k = sess(r.callsign, s.cwd); await k.idle(); const t0 = await k.turn("Ответь: копия."); const m = await k.move(HAR.codex); const t = await k.turn(ASK); log({ probe: "arch-copy", own: t0.end?.stop, move: m.refused ?? "ок", "факт источника помнит": !!t.text?.includes(word), text: one(t.text, 80) }); }
} catch (e) { log({ probe: "arch-" + kind, error: e.message }); } finally { await s.remove(); if (k) await k.remove(); }
process.exit(0);
