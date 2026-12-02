// Разговор точки архива лежит файлом разговора Claude Code. Лента у страницы одна — записями разговора:
// архив переводит файл в записи общим переводчиком договора и отдаёт их той же свёртке.
import { claudeTranslator, type EngineRecord, type FeedEvent, type SdkEvent, type TalkRecord } from "@sb/protocol";

type Line = SdkEvent & { timestamp?: string; parent_tool_use_id?: string };
type From = { uuid?: string; at: number };

/** События файла разговора → события ленты. talk — номер сессии архива, session — её позывной; место записи — по порядку, время — из события.
 *  В файле нет двух вещей, которые у живой сессии записывает ядро Host: кто написал сообщение и где кончился ход. Здесь они ставятся по файлу:
 *  ввод без отправителя — слова хозяина сессии owner; ход кончился там, где за ответом пришёл новый ввод.
 *  places — места записей каждого события файла: по ним лента находит запись, в которой нашлось слово поиска. */
export function recordsOf(events: readonly SdkEvent[], talk: string, session: string, owner?: string): { events: FeedEvent[]; places: Map<string, number[]> } {
  const to = claudeTranslator();
  const out: FeedEvent[] = [];
  const places = new Map<string, number[]>();
  /** ответ, который переводчик придержал до конца вызова модели: поток (основной — "") → событие, из которого он сложен */
  const held = new Map<string, From>();
  let seq = 0, at = 0;
  /** был ответ в основном разговоре, а конца хода после него нет */
  let open = false;
  const put = (r: EngineRecord, from: From) => {
    const main = !r.under;
    if (main && r.kind === "in" && open) (out.push({ kind: "end", stop: "done", talk, session, seq: ++seq, at: from.at }), (open = false));
    if (main && r.kind === "out") open = true;
    if (main && r.kind === "end") open = false;
    // картинка результата инструмента лежит в файле содержимым; файлом флота её делает ядро Host — в архиве от неё остаётся имя
    const pics = r.kind === "tool" && r.pics ? { pics: r.pics.map(({ name }) => ({ name })) } : {};
    out.push({ ...r, ...pics, ...(main && r.kind === "in" && !r.from && owner ? { from: owner } : {}), talk, session, seq: ++seq, at: from.at } as TalkRecord);
    if (from.uuid) places.set(from.uuid, [...(places.get(from.uuid) ?? []), seq]);
  };
  const source = (r: EngineRecord): From | undefined => {
    const key = r.under ?? "", from = r.kind === "out" ? held.get(key) : undefined;
    if (from) held.delete(key);
    return from;
  };
  for (const e of events as readonly Line[]) {
    at = e.timestamp ? Date.parse(e.timestamp) : at;
    const here: From = { uuid: e.uuid, at };
    const step = to.step(e);
    for (const r of step.records) put(r, source(r) ?? here);
    if (e.type === "assistant") held.set(e.parent_tool_use_id ?? "", here);
    out.push(...step.live);
  }
  for (const r of to.rest()) put(r, source(r) ?? { at });
  return { events: out, places };
}
