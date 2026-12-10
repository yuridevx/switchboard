// Запрос машине от имени службы — мимо входа служб: фабрика так шлёт команду проверки и ввод сессии, книга метрик — команду меры.
import { CALL_MS, contract, deliverTo, errFields, newId, Refusal, within } from "@sb/protocol";
import type { Outside } from "./env.ts";

/** Запрос машине от службы from: ответ или слова отказа. Адрес части машины по цели запроса ставится здесь тем же правилом, что у входа служб. */
export async function toMachine(w: Outside, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<{ ok: true; result?: unknown } | { ok: false; why: string }> {
  try {
    const to = deliverTo(contract.request(frame.type)?.target ?? "machine", frame.to);
    const r = await within(w.platform.deliver(fleet, { ...frame, to, id: newId("r"), trace, from }), CALL_MS, "машина не ответила");
    return r && !r.ok ? { ok: false, why: `${r.error}${r.why ? `: ${r.why}` : ""}` } : { ok: true, result: r?.result };
  } catch (e) {
    return { ok: false, why: e instanceof Refusal ? `${e.word}${e.why ? `: ${e.why}` : ""}` : errFields(e).why ?? String(e) };
  }
}
