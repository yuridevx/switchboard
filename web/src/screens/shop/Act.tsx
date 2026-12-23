// Что человек делает с тикетом сам, без сессии-посредника: одно поле и кнопки рядом. Набранное — слово к делу, ответ на вопрос или причина
// закрытия. Ответ и закрытие уходят через пять секунд: столько их можно отменить, как ответ на вопрос в разговоре.
import { boardDo, type InputOf, isQuestion, type WsRow } from "@sb/protocol";
import { IconArrowUp, IconCheck, IconFlag, IconFlagFilled, IconX } from "@tabler/icons-react";
import { useState } from "react";
import { act } from "../../api.ts";
import { later } from "../../common.tsx";
import { nameOf } from "./words.ts";

type Do = Omit<InputOf<typeof boardDo>, "ticket">;
/** human — тикет ждёт человека: его вопрос закрывает слово, его дело — «сделано». */
export function Act({ t, human, auto, done }: { t: Pick<WsRow, "id" | "gist" | "by" | "term" | "urgent" | "holder">; human?: boolean; auto?: boolean; done?: () => void }) {
  const [text, set] = useState(""), line = text.trim(), asked = human && isQuestion(t);
  const now = async (f: Do, word?: string) => { if (await act(boardDo, { ticket: t.id, ...f }, word)) set(""); };
  const soon = (f: Do, label: string) => { later({ key: t.id, label, run: () => act(boardDo, { ticket: t.id, ...f }) }); set(""); done?.(); };
  const answer = (said: string) => soon({ do: "add", line: said }, `Ответ: ${said}`), over = (outcome: "done" | "dropped", word: string) => soon({ do: "close", outcome, ...(line || outcome === "dropped" ? { line: line || "не нужно" } : {}) }, line ? `${word}: ${line}` : word);
  return (
    <form className="act" onSubmit={(e) => { e.preventDefault(); if (line) asked ? answer(line) : void now({ do: "add", line }, "Записано"); }}>
      {asked && /рекоменду/i.test(t.gist ?? "") && <button type="button" className="yes" onClick={() => answer("да, как рекомендуете")}>Как рекомендуете</button>}
      <span className="say">
        <input value={text} onChange={(e) => set(e.currentTarget.value)} placeholder={asked ? (t.term ? "Возразить" : "Ответ — он закроет вопрос") : t.holder ? `Сказать ${nameOf(t.holder)}` : "Сказать об этом деле"} aria-label="Слово к тикету" autoFocus={auto} enterKeyHint="send" />
        <button type="submit" aria-label="Отправить" disabled={!line}><IconArrowUp size={16} stroke={2.2} /></button>
      </span>
      {asked && t.term && <button type="button" onClick={() => void now({ do: "add", in: "1d", or: t.term!.or }, "Час сдвинут на сутки").then(done)}>Ещё сутки</button>}
      {!human && <button type="button" aria-pressed={!!t.urgent} onClick={() => void now({ do: "urgent", urgent: !t.urgent })}>{t.urgent ? <IconFlagFilled size={15} /> : <IconFlag size={15} stroke={2} />}Срочно</button>}
      {!asked && <button type="button" onClick={() => over("done", "Сделано")}><IconCheck size={15} stroke={2} />Сделано</button>}
      <button type="button" onClick={() => over("dropped", "Снято")}><IconX size={15} stroke={2} />{asked ? "Уже не нужно" : "Снять"}</button>
    </form>
  );
}
