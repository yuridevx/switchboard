// Память треда Codex страницами. Весь разговор одним ответом не читается: у живых разговоров он весил 41 и 54 МиБ (замер 22 дек. 2026,
// codex 0.179.0), а один ход — до 27 МиБ, и строка такой длины снимает процесс (HOLD.lineMax). Страница ходов несёт у хода первое
// сообщение человека и последнее слово модели; остальные сообщения — страницами элементов хода, без вывода команд и картинок.
import { Refusal } from "@sb/protocol";
import { Unable, type Cut } from "./engine.ts";

type Call = (method: string, params: Record<string, unknown>) => Promise<any>;
type Item = { type?: string; clientId?: string | null; content?: Array<{ text?: string }> };
/** Ход в памяти Codex; у сообщения человека clientId — номер сообщения флота. */
type Turn = { id: string; status?: string; items?: Item[] };

const TURNS = 20, ITEMS = 50;

async function* pages<T>(call: Call, method: string, params: Record<string, unknown>): AsyncGenerator<T> {
  for (let cursor: string | undefined; ; ) {
    const r = await call(method, { ...params, ...(cursor ? { cursor } : {}) });
    yield* (r?.data ?? []) as T[];
    if (!r?.nextCursor) return;
    cursor = r.nextCursor;
  }
}

/** Ходы треда по порядку. */
export async function turnsOf(call: Call, threadId: string): Promise<Turn[]> {
  const all: Turn[] = [];
  for await (const t of pages<Turn>(call, "thread/turns/list", { threadId, limit: TURNS, sortDirection: "asc", deferImages: true })) all.push(t);
  return all;
}

/** Последний конченный ход; идёт в треде не больше одного. */
export async function lastDone(call: Call, threadId: string): Promise<Turn | undefined> {
  const r = await call("thread/turns/list", { threadId, limit: 2, sortDirection: "desc", itemsView: "notLoaded" });
  return ((r?.data ?? []) as Turn[]).find((t) => t.status !== "inProgress");
}

/** Сообщения хода: слова человека и модели. */
async function messagesOf(call: Call, threadId: string, turnId: string): Promise<Item[]> {
  const all: Item[] = [];
  for await (const { item } of pages<{ item: Item }>(call, "thread/items/list", { threadId, turnId, limit: ITEMS, deferImages: true, deferOutput: { commandExecution: true, mcpToolCall: true } })) if (item.type === "userMessage" || item.type === "agentMessage") all.push(item);
  return all;
}

/** Место отката и копии: сообщение флота стоит в памяти под своим номером, место — граница его хода. Без названного сообщения уходит весь
 *  разговор; с ним — его ход и все после: память кончится ходом перед ним (kept — номер этого хода; перед первым ходом памяти нет —
 *  разговор начинается заново). */
export async function cutOf(call: Call, threadId: string, at?: string): Promise<Cut> {
  const turns = await turnsOf(call, threadId);
  const first = (t?: Turn) => (t?.items ?? []).find((i) => i.type === "userMessage");
  const from = at === undefined ? 0 : turns.findIndex((t) => first(t)?.clientId === at);
  if (from < 0) {
    for (const t of turns) if ((await messagesOf(call, threadId, t.id)).some((i) => i.clientId === at)) throw new Unable("Codex откатывает разговор по границе хода: это сообщение пришло посреди хода — откатите к сообщению, которым ход начат");
    throw new Refusal("not_found", `сообщения ${at} в разговоре нет`);
  }
  let gone = 0;
  for (const t of turns.slice(from)) gone += (await messagesOf(call, threadId, t.id)).length;
  const text = at === undefined ? undefined : (first(turns[from])?.content ?? []).map((c) => c.text ?? "").join("");
  return { gone, ...(from > 0 ? { kept: turns[from - 1]!.id } : {}), ...(text ? { text } : {}) };
}
