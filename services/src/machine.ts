// Запрос машине от имени службы: мимо входа служб — адрес части машины по цели запроса ставится здесь тем же правилом.
// Правило одно для служб, которые сами зовут машины: фабрики и мастерской.
import { CALL_MS, contract, deliverTo, errFields, newId, Refusal, within } from "@sb/protocol";
import type { Outside } from "./env.ts";

/** Запрос машине от имени службы from: ответ или слова отказа. */
export async function ask(w: Pick<Outside, "platform">, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<{ ok: true; result?: unknown } | { ok: false; why: string }> {
  try {
    const to = deliverTo(contract.request(frame.type)?.target ?? "machine", frame.to);
    const r = await within(w.platform.deliver(fleet, { ...frame, to, id: newId("r"), trace, from }), CALL_MS, "машина не ответила");
    return r && !r.ok ? { ok: false, why: `${r.error}${r.why ? `: ${r.why}` : ""}` } : { ok: true, result: r?.result };
  } catch (e) {
    return { ok: false, why: e instanceof Refusal ? `${e.word}${e.why ? `: ${e.why}` : ""}` : errFields(e).why ?? String(e) };
  }
}
