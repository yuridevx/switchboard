// Что человек делает с тикетом сам, без сессии-посредника: одно поле и кнопки рядом. Набранное — слово к делу, ответ на вопрос или причина
// закрытия. Ответ и закрытие уходят через пять секунд: столько их можно отменить, как ответ на вопрос в разговоре.
import { boardDo, CallError, type InputOf, type WsRow } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { IconArrowUp, IconCheck, IconFlag, IconFlagFilled, IconX } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { create } from "zustand";
import { act, sayWord } from "../../api.ts";
import { later, usePending } from "../../common.tsx";
import { nameOf } from "./words.ts";

type Do = Omit<InputOf<typeof boardDo>, "ticket">;
/** Набранное к тикету, пока служба его не приняла: отмена, отказ и уход с экрана его не стирают. */
const useSaid = create<{ said: Record<string, string>; put: (id: string, text: string) => void }>((set) => ({ said: {}, put: (id, text) => set((s) => { const said = { ...s.said, [id]: text }; if (!text) delete said[id]; return { said }; }) }));
/** Между чтением и нажатием тикет закрыли, изменили или слили: карточку обновит кадр, а человеку — что случилось. У слов closed и changed в общем
 *  словаре другой смысл — заметка к тикету и архив, — здесь они о тикете. */
const REFUSED: Record<string, string> = { closed: "Тикет уже закрыт", changed: "Тикет изменился — нажмите ещё раз", no_ticket: sayWord("no_ticket") };
const told = (e: unknown) => { const say = e instanceof CallError ? REFUSED[e.word] : undefined; if (say) notifications.show({ message: say, color: "red", autoClose: 7000 }); return !!say; };

/** Сутки сверх названного часа. Служба считает срок от нынешней минуты: «1d» вопрос, у которого впереди три дня, приблизил бы. */
const later24 = (at: number) => `${Math.max(0, Math.round((at - Date.now()) / 60_000)) + 24 * 60}m`;

/** human — тикет ждёт человека: вопрос сессии закрывает слово, дело — «сделано». */
export function Act({ t, human, said }: { t: Pick<WsRow, "id" | "gist" | "asker" | "term" | "urgent" | "holder">; human?: boolean; /** после вопроса сказано ещё: совет в нём мог устареть */ said?: boolean }) {
  const text = useSaid((s) => s.said[t.id] ?? ""), put = useSaid((s) => s.put), waits = usePending((p) => t.id in p.items), line = text.trim(), asked = human && !!t.asker, [why, ask] = useState(false), field = useRef<HTMLInputElement>(null);
  const now = async (f: Do, word?: string) => { const ok = await act(boardDo, { ticket: t.id, ...f }, word, told); if (ok && f.line) put(t.id, ""); return ok; };
  const soon = (f: Do, label: string) => later({ key: t.id, label, run: () => now(f) });
  const answer = (said: string) => soon({ do: "add", line: said }, `Ответ: ${said}`);
  const over = (outcome: "done" | "dropped", word: string) => soon({ do: "close", outcome, ...(line || outcome === "dropped" ? { line: line || "не нужно" } : {}) }, line ? `${word}: ${line}` : word);
  /** Причину спрашивает то же поле: второе нажатие или Enter — снято, пустое — «не нужно». Набрана заранее — снято сразу. */
  const drop = () => { if (line || why) { ask(false); over("dropped", "Снято"); } else { ask(true); field.current!.focus(); } };
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (waits) return; if (why) drop(); else if (line) asked ? answer(line) : void now({ do: "add", line }, t.holder && !t.holder.startsWith("~") ? `Ушло, прочтёт ${nameOf(t.holder)}` : "Записано"); }}>
      <fieldset className="act" disabled={waits}>
        {asked && !said && /рекоменду/i.test(t.gist ?? "") && <button type="button" className="act-yes" onClick={() => answer("да, как рекомендуете")}>Как рекомендуете</button>}
        <span className="say">
          <input ref={field} value={text} onChange={(e) => put(t.id, e.currentTarget.value)} onKeyDown={(e) => { if (e.key === "Escape") ask(false); }} placeholder={why ? "Почему? Можно без причины" : asked ? (t.term ? "Возразить" : "Ответ — он закроет вопрос") : t.holder ? `Сказать ${nameOf(t.holder)}` : "Сказать об этом деле"} aria-label="Слово к тикету" enterKeyHint="send" />
          <button type="submit" aria-label="Отправить" disabled={!line && !why}><IconArrowUp size={16} stroke={2.2} /></button>
        </span>
        {/* срок вопросу без срока не дать: служба отпустила бы всех, кто ждёт ответа */}
        {asked && t.term && <button type="button" onClick={() => void now({ do: "add", in: later24(t.term!.at), or: t.term!.or }, "Час сдвинут на сутки")}>Ещё сутки</button>}
        {!human && <button type="button" aria-pressed={!!t.urgent} onClick={() => void now({ do: "urgent", urgent: !t.urgent })}>{t.urgent ? <IconFlagFilled size={15} /> : <IconFlag size={15} stroke={2} />}Срочно</button>}
        {!asked && <button type="button" onClick={() => over("done", "Сделано")}><IconCheck size={15} stroke={2} />Сделано</button>}
        <button type="button" aria-pressed={why || undefined} onClick={asked ? () => over("dropped", "Снято") : drop}><IconX size={15} stroke={2} />{asked ? "Уже не нужно" : "Снять"}</button>
      </fieldset>
    </form>
  );
}
