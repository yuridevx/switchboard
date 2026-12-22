// Память треда Codex страницами. Весь разговор одним ответом не читается: у живых разговоров он весил 41 и 54 МиБ (замер 22 дек. 2026,
// codex 0.179.0), и строка такой длины снимает процесс (HOLD.lineMax). Страница ходов несёт у хода только первое сообщение человека и
// последнее слово модели — месту отката хватает. Элементы ходов не читаются и страницами: у того же разговора это 47 МиБ, а ответы идут
// одним выводом с ходом — посреди фразы модели или при открытом вопросе они не подтверждаются и заняли бы буфер держателя (HOLD.bufferMax).
import { Refusal } from "@sb/protocol";
import type { Cut } from "./engine.ts";

type Call = (method: string, params: Record<string, unknown>) => Promise<any>;
type Item = { type?: string; clientId?: string | null; content?: Array<{ text?: string }> };
/** Ход в памяти Codex; у сообщения человека clientId — номер сообщения флота. */
type Turn = { id: string; status?: string; items?: Item[] };

const TURNS = 20;

/** Страница ходов. Тред без единого хода Codex читать отказывается — памяти на диске у него ещё нет (проба 22 дек. 2026, codex 0.179.0): ходов ноль.
 *  Кода у этого отказа своего нет, поэтому он узнаётся по словам; другой отказ остаётся отказом. */
const page = (call: Call, params: Record<string, unknown>): Promise<any> =>
  call("thread/turns/list", params).catch((e: unknown) => { if (/is not materialized yet/.test((e as Error)?.message ?? "")) return { data: [] }; throw e; });

/** Ходы треда по порядку. */
export async function turnsOf(call: Call, threadId: string): Promise<Turn[]> {
  const all: Turn[] = [];
  for (let cursor: string | undefined; ; ) {
    const r = await page(call, { threadId, limit: TURNS, sortDirection: "asc", deferImages: true, ...(cursor ? { cursor } : {}) });
    all.push(...((r?.data ?? []) as Turn[]));
    if (!r?.nextCursor) return all;
    cursor = r.nextCursor;
  }
}

/** Последний конченный ход; идёт в треде не больше одного. */
export async function lastDone(call: Call, threadId: string): Promise<Turn | undefined> {
  const r = await page(call, { threadId, limit: 2, sortDirection: "desc", itemsView: "notLoaded" });
  return ((r?.data ?? []) as Turn[]).find((t) => t.status !== "inProgress");
}

/** Место отката и копии: сообщение флота стоит в памяти под своим номером, место — граница его хода. Без названного сообщения уходит весь
 *  разговор; с ним — его ход и все после: память кончится ходом перед ним (kept — номер этого хода; перед первым ходом памяти нет —
 *  разговор начинается заново). head — сообщение, которым начат идущий ход: пока Codex сжимает память перед ходом (у большого разговора —
 *  минуты), ход стоит в списке без него (проба 22 дек. 2026, codex 0.179.0). */
export async function cutOf(call: Call, threadId: string, at?: string, head?: string): Promise<Cut> {
  const turns = await turnsOf(call, threadId);
  const first = (t?: Turn) => (t?.items ?? []).find((i) => i.type === "userMessage");
  let from = at === undefined ? 0 : turns.findIndex((t) => first(t)?.clientId === at);
  // место идущего хода без сообщения — он сам; в списке его ещё нет — конец списка. Идёт ход с другим сообщением — места нет
  const tail = turns.at(-1);
  if (from < 0 && at === head) from = tail?.status !== "inProgress" ? turns.length : first(tail) ? -1 : turns.length - 1;
  if (from < 0) throw new Refusal("not_found", `Codex режет разговор по границе хода, а сообщения ${at} среди начал его ходов нет: оно пришло посреди хода либо его нет в разговоре`);
  const text = at === undefined ? undefined : (first(turns[from])?.content ?? []).map((c) => c.text ?? "").join("");
  return { gone: turns.length - from, ...(from > 0 ? { kept: turns[from - 1]!.id } : {}), ...(text ? { text } : {}) };
}
