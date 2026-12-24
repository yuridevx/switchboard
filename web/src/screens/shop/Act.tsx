// Что человек делает с тикетом сам, без сессии-посредника: одно поле и кнопки рядом. Набранное — слово к делу, ответ на вопрос или причина
// закрытия.
import { boardDo, CallError, type InputOf, type WsRow } from "@sb/protocol";
import { IconArrowUp, IconCheck, IconFlag, IconFlagFilled, IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { create } from "zustand";
import { act, sayWord } from "../../api.ts";
import { nameOf } from "./words.ts";

type Do = Omit<InputOf<typeof boardDo>, "ticket">;
/** Набранное к тикету, пока служба его не приняла: отказ и уход с экрана его не стирают. */
const useSaid = create<{ said: Record<string, string>; /** дела, чей ответ службы ещё идёт: уход с экрана их не открывает */ sent: Record<string, boolean>; put: (id: string, text: string) => void }>((set) => ({ said: {}, sent: {}, put: (id, text) => set((s) => { const said = { ...s.said, [id]: text }; if (!text) delete said[id]; return { said }; }) }));
/** Между чтением и нажатием тикет закрыли, изменили или слили: карточку обновит кадр, а человеку — что случилось. У слов closed и changed в общем
 *  словаре другой смысл — заметка к тикету и архив, — здесь они о тикете. */
const REFUSED: Record<string, string> = { closed: "Тикет уже закрыт", changed: "Тикет изменился — нажмите ещё раз", no_ticket: sayWord("no_ticket") };
const own = (e: unknown) => (e instanceof CallError ? REFUSED[e.word] : undefined);

/** Сутки сверх названного часа. Служба считает срок от нынешней минуты: «1d» вопрос, у которого впереди три дня, приблизил бы. */
const later24 = (at: number) => `${Math.max(0, Math.round((at - Date.now()) / 60_000)) + 24 * 60}m`;

/** human — тикет ждёт человека: вопрос сессии закрывает слово, дело — «сделано». */
export function Act({ t, human, said }: { t: Pick<WsRow, "id" | "gist" | "asker" | "term" | "urgent" | "holder">; human?: boolean; /** после вопроса сказано ещё: совет в нём мог устареть */ said?: boolean }) {
  const text = useSaid((s) => s.said[t.id] ?? ""), put = useSaid((s) => s.put), waits = useSaid((s) => !!s.sent[t.id]), wait = (on: boolean) => useSaid.setState((s) => ({ sent: { ...s.sent, [t.id]: on } })), line = text.trim(), asked = human && !!t.asker, [why, ask] = useState(false), field = useRef<HTMLInputElement>(null);
  const now = async (f: Do) => { wait(true); if (await act(boardDo, { ticket: t.id, ...f }, own) && f.line) put(t.id, ""); wait(false); };
  const answer = (said: string) => now({ do: "add", line: said });
  const over = (outcome: "done" | "dropped") => now({ do: "close", outcome, ...(line || outcome === "dropped" ? { line: line || "не нужно" } : {}) });
  /** Причину спрашивает то же поле: второе нажатие или Enter — снято, пустое — «не нужно». Набрана заранее — снято сразу. */
  const drop = () => { if (line || why) { ask(false); void over("dropped"); } else { ask(true); field.current!.focus(); } };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (waits) return; if (why) drop(); else if (line) void answer(line); }}>
      <fieldset className="act" disabled={waits}>
        {asked && !said && /рекоменду/i.test(t.gist ?? "") && <button type="button" className="act-yes" onClick={() => void answer("да, как рекомендуете")}>Как рекомендуете</button>}
        <span className="say">
          <input ref={field} value={text} onChange={(e) => put(t.id, e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape") ask(false); }} placeholder={why ? "Почему? Можно без причины" : asked ? (t.term ? "Возразить" : "Ответ — он закроет вопрос") : t.holder ? `Сказать ${nameOf(t.holder)}` : "Сказать об этом деле"} aria-label="Слово к тикету" enterKeyHint="send" />
          <button type="submit" aria-label="Отправить" disabled={!line && !why}><IconArrowUp size={16} stroke={2.2} /></button>
        </span>
        {/* срок вопросу без срока не дать: служба отпустила бы всех, кто ждёт ответа */}
        {asked && t.term && <button type="button" onClick={() => void now({ do: "add", in: later24(t.term!.at), or: t.term!.or })}>Ещё сутки</button>}
        {!human && <button type="button" aria-pressed={!!t.urgent} onClick={() => void now({ do: "urgent", urgent: !t.urgent })}>{t.urgent ? <IconFlagFilled size={15} /> : <IconFlag size={15} stroke={2} />}Срочно</button>}
        {!asked && <button type="button" onClick={() => void over("done")}><IconCheck size={15} stroke={2} />Сделано</button>}
        <button type="button" aria-pressed={why || undefined} onClick={asked ? () => void over("dropped") : drop}><IconX size={15} stroke={2} />{asked ? "Уже не нужно" : "Снять"}</button>
      </fieldset>
    </form>
  );
}
