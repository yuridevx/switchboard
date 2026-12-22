// Дорога к машине одна: любой кадр служб машине уходит отсюда — и запрос, который принял вход, и просьба самой службы (мастерская, память
// проекта, ключи, книга, ответ человека из Telegram). Здесь же адрес части машины по цели запроса и предел ожидания.
import { CALL_MS, contract, deliverTo, errFields, type Frame, newId, Refusal, type Reply, within } from "@sb/protocol";
import type { Outside } from "./env.ts";

type To = Pick<Outside, "platform">;

/** Кадр машине и её ответ; кадру без ответа — null. Запрос Keeper идёт её Keeper, какой бы адрес машины ни назвал вызывающий. */
export const send = (w: To, fleet: string, frame: Frame & { to: string }): Promise<Reply | null> =>
  within(w.platform.deliver(fleet, { ...frame, to: deliverTo(contract.request(frame.type)?.target ?? "machine", frame.to) }), CALL_MS, "машина не ответила");

/** Запрос машине от имени службы from, когда ответ идёт спросившему как есть: ответ машины или её отказ тем же словом. */
export async function relay(w: To, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<unknown> {
  const r = await send(w, fleet, { ...frame, id: newId("r"), trace, from });
  if (r && !r.ok) throw new Refusal(r.error ?? "error", r.why ?? "");
  return r?.result;
}

/** Машина, которую служба просит о своём: на связи и с Host — машина для скриптов его не держит. Первой — та, что подошла под first; иначе та,
 *  что дольше всех на связи. Читается картина флота в момент вопроса. Ни одной — отказ offline со словами why. */
export async function standing(w: To, fleet: string, first: (machine: string) => boolean, why: string): Promise<string> {
  const machines = await within(w.platform.machines(fleet), CALL_MS, "платформа не назвала машины");
  const up = machines.filter((m) => m.online && m.kind !== "scripts").sort((a, b) => a.since - b.since);
  const m = up.find((x) => first(x.name)) ?? up[0];
  if (!m) throw new Refusal("offline", why);
  return `@${m.name}`;
}

/** Запрос машине от имени службы from: ответ или слова отказа. */
export async function ask(w: To, fleet: string, trace: string, from: string, frame: Record<string, unknown> & { type: string; to: string }): Promise<{ ok: true; result?: unknown } | { ok: false; why: string }> {
  try {
    return { ok: true, result: await relay(w, fleet, trace, from, frame) };
  } catch (e) {
    return { ok: false, why: e instanceof Refusal ? `${e.word}${e.why ? `: ${e.why}` : ""}` : errFields(e).why ?? String(e) };
  }
}
