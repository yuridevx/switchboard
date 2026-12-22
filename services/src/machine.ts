// Запрос машине от имени службы: мимо входа служб — адрес части машины по цели запроса ставится здесь тем же правилом.
// Правило одно для служб, которые сами зовут машины: мастерской, памяти проекта и ключей.
import { CALL_MS, contract, deliverTo, errFields, newId, Refusal, within } from "@sb/protocol";
import type { Outside } from "./env.ts";

/** Запрос машине от имени службы from, когда ответ идёт спросившему как есть: ответ машины или её отказ тем же словом. */
export async function relay(w: Pick<Outside, "platform">, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<unknown> {
  const to = deliverTo(contract.request(frame.type)?.target ?? "machine", frame.to);
  const r = await within(w.platform.deliver(fleet, { ...frame, to, id: newId("r"), trace, from }), CALL_MS, "машина не ответила");
  if (r && !r.ok) throw new Refusal(r.error ?? "error", r.why ?? "");
  return r?.result;
}

/** Машина, которую служба просит о своём: на связи и с Host — машина для скриптов его не держит. Первой — та, что подошла под first; иначе та,
 *  что дольше всех на связи. Читается картина флота в момент вопроса. Ни одной — отказ offline со словами why. */
export async function standing(w: Pick<Outside, "platform">, fleet: string, first: (machine: string) => boolean, why: string): Promise<string> {
  const machines = await within(w.platform.machines(fleet), CALL_MS, "платформа не назвала машины");
  const up = machines.filter((m) => m.online && m.kind !== "scripts").sort((a, b) => a.since - b.since);
  const m = up.find((x) => first(x.name)) ?? up[0];
  if (!m) throw new Refusal("offline", why);
  return `@${m.name}`;
}

/** Запрос машине от имени службы from: ответ или слова отказа. */
export async function ask(w: Pick<Outside, "platform">, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<{ ok: true; result?: unknown } | { ok: false; why: string }> {
  try {
    return { ok: true, result: await relay(w, fleet, trace, from, frame) };
  } catch (e) {
    return { ok: false, why: e instanceof Refusal ? `${e.word}${e.why ? `: ${e.why}` : ""}` : errFields(e).why ?? String(e) };
  }
}
