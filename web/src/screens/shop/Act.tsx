// Что человек делает с тикетом сам, без сессии-посредника: ответить, сказать, отложить, пометить срочным, закрыть, снять, завести.
import { boardDo, type InputOf, kindOf, type WsRow, type WsTicket } from "@sb/protocol";
import { Popover } from "@mantine/core";
import { IconArrowUp, IconCheck, IconFlag, IconFlagFilled, IconX } from "@tabler/icons-react";
import { type FormEvent, useState } from "react";
import { act } from "../../api.ts";

/** Поле слова: одна строка и «Отправить». */
export function Field({ hint, auto, send, word }: { hint: string; auto?: boolean; /** кнопка словом: действие, а не сообщение; пустая строка ему годится */ word?: string; send: (text: string) => Promise<unknown> }) {
  const [text, set] = useState(""), [busy, wait] = useState(false), on = !!text.trim() || !!word;
  const go = async (e: FormEvent) => { e.preventDefault(); if (!on || busy) return; wait(true); if (await send(text.trim())) set(""); wait(false); };
  return (
    <form className="say" onSubmit={(e) => void go(e)}>
      <input value={text} onChange={(e) => set(e.currentTarget.value)} placeholder={hint} aria-label={hint} autoFocus={auto} enterKeyHint="send" />
      <button type="submit" className={word ? "word" : undefined} aria-label={word ?? "Отправить"} disabled={!on || busy}>{word ?? <IconArrowUp size={16} stroke={2.2} />}</button>
    </form>
  );
}
/** Слово человека к тикету: держатель слышит его сразу. */
export const Say = ({ id, hint, auto }: { id: string; hint: string; auto?: boolean }) => <Field hint={hint} auto={auto} send={(line) => act(boardDo, { do: "add", ticket: id, line })} />;

/** Ответ на вопрос: согласиться с рекомендацией одним нажатием, сдвинуть названный час на завтра или своим словом. Спросила служба — её вопрос
 *  закрывает «сделано», а не слово. */
export function Answer({ t, auto, done }: { t: Pick<WsRow, "id" | "gist" | "by" | "term">; auto?: boolean; done?: () => void }) {
  const send = async (f: Omit<InputOf<typeof boardDo>, "ticket">, word: string) => { const ok = await act(boardDo, { ticket: t.id, ...f }, word); if (ok) done?.(); return ok; }, asked = !!t.by && kindOf(t.by) === "session";
  return (
    <div className="answer">
      {asked && /рекоменду/i.test(t.gist ?? "") && <button type="button" className="yes" onClick={() => void send({ do: "add", line: "да, как рекомендуете" }, "Ответ ушёл: да, как рекомендуете")}>Как рекомендуете</button>}
      {asked && t.term && <button type="button" onClick={() => void send({ do: "add", in: "1d", or: t.term!.or }, "Час сдвинут на завтра")}>Ещё сутки</button>}
      {!asked && <button type="button" className="yes" onClick={() => void send({ do: "close", outcome: "done" }, "Закрыт: сделано")}>Сделано</button>}
      <Field hint={!asked ? "Сказать" : t.term ? "Возразить" : "Ответить"} auto={auto} send={(line) => send({ do: "add", line }, asked ? `Ответ ушёл: ${line}` : "Записано")} />
    </div>
  );
}

/** Закрыть своим словом: слово человека и есть факт. Причина — одной строкой, можно без неё. */
function Close({ id, done }: { id: string; done: boolean }) {
  const [open, set] = useState(false), word = done ? "Сделано" : "Снять", sure = done ? "Да, закрыть" : "Да, снять";
  const send = async (line: string) => { const ok = await act(boardDo, { do: "close", ticket: id, outcome: done ? "done" : "dropped", line: line || (done ? undefined : "не нужно") }, done ? "Закрыт: сделано" : "Снят"); if (ok) set(false); return ok; };
  return (
    <Popover opened={open} onChange={set} position="bottom-end" shadow="md" width={320} withinPortal trapFocus>
      <Popover.Target><button type="button" onClick={() => set(!open)}>{done ? <IconCheck size={15} stroke={2} /> : <IconX size={15} stroke={2} />}{word}</button></Popover.Target>
      <Popover.Dropdown p={8}><Field auto hint={done ? "Чем видно" : "Почему: не нужно"} word={sure} send={send} /></Popover.Dropdown>
    </Popover>
  );
}
/** Действия с тикетом. У вопроса человеку их нет: на него отвечают, и любой ответ его закрывает. */
export function Acts({ t }: { t: WsTicket }) {
  return (
    <span className="acts" role="group" aria-label="Действия">
      <button type="button" aria-pressed={!!t.urgent} onClick={() => void act(boardDo, { do: "urgent", ticket: t.id, urgent: !t.urgent })}>{t.urgent ? <IconFlagFilled size={15} /> : <IconFlag size={15} stroke={2} />}Срочно</button>
      <Close id={t.id} done />
      <Close id={t.id} done={false} />
    </span>
  );
}
