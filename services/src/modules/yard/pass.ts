// Проход Верфи: прочесть мир, решить (decide.ts), записать одной пачкой и разослать обращения. Идёт он от часов — правило у проекта одно, — а не внутри запроса: после
// ответа Worker живёт полминуты, а машина вправе молчать две. Записи или определение с чтения сменились — не пишет ничего и зовёт себя снова: два прохода разом рук сверх предела не
// откроют, а решённое по прежним условиям не ляжет под новые.
import { YARD } from "@sb/protocol";
import { on } from "../clock/contract.ts";
import { active } from "../work/contract.ts";
import { BUMP, callOut, callPass, EVERY_MS, history, NAME, PASS, placeOf, type Place, quietly, said } from "./base.ts";
import { decide } from "./decide.ts";
import { drain } from "./events.ts";
import { worldOf } from "./world.ts";

export async function pass(p: Place, now = Date.now()): Promise<void> {
  const y = await quietly(p, "проход Верфи не прошёл");
  if (!y) return;
  await drain(y);
  const w = await worldOf(y, now), { ops, calls, logs, till } = decide(w);
  const r = await p.d.batchUnless(["SELECT 1 FROM rev, def WHERE rev.n <> ? OR def.at <> ?", w.rev, y.row.at], ops.length ? [...ops, BUMP] : []);
  if ("stopped" in r) return callPass(p);
  await callOut(p, calls, now);
  // решено — смотреть снова: новые задачи везёт следующий проход, он видит их уже в записях
  await callPass(p, ops.length > calls.length ? now : Math.min(till, now + EVERY_MS));
  if (ops.length > calls.length) await said(p);
  for (const l of logs) await history(p, { msg: "case", kind: l.kind, n: l.n, who: YARD, text: l.text, data: l.data });
}
on(PASS, async (env, fleet, input, w) => {
  const { project } = input as { project: string };
  if ((await active(env, fleet, project)) === NAME) await pass(placeOf(env, w, fleet, project), w.now);
});
