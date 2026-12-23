// Что человек делает с тикетом сам, без сессии-посредника: ответить, сказать, отложить, пометить срочным, закрыть, снять, завести.
import { boardDo, type WsTicket } from "@sb/protocol";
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
/** Слово человека к тикету; у вопроса человеку оно же — ответ. */
export const Say = ({ id, hint, auto }: { id: string; hint: string; auto?: boolean }) => <Field hint={hint} auto={auto} send={(line) => act(boardDo, { do: "add", ticket: id, line })} />;

/** Быстрый ответ на вопрос: согласиться, отказать, вернуться к нему завтра. */
export function Quick({ t }: { t: Pick<WsTicket, "id" | "gist" | "term"> }) {
  const say = (line: string) => void act(boardDo, { do: "add", ticket: t.id, line }), told = /рекоменду/i.test(t.gist);
  return (
    <span className="quick">
      <button type="button" className="yes" onClick={() => say(told ? "да, как рекомендуете" : "да")}>{told ? "Как рекомендуете" : "Да"}</button>
      <button type="button" onClick={() => say("нет")}>Нет</button>
      <button type="button" onClick={() => void act(boardDo, { do: "add", ticket: t.id, in: "1d", or: t.term?.or ?? "спросим ещё раз" }, "Отложен до завтра")}>Завтра</button>
    </span>
  );
}

/** Закрыть своим словом: слово человека и есть факт. Причина — одной строкой, можно без неё. */
function Close({ id, done }: { id: string; done: boolean }) {
  const [open, set] = useState(false), word = done ? "Сделано" : "Снять";
  const send = async (line: string) => { const ok = await act(boardDo, { do: "close", ticket: id, outcome: done ? "done" : "dropped", line: line || (done ? undefined : "не нужно") }, done ? "Закрыт: сделано" : "Снят"); if (ok) set(false); return ok; };
  return (
    <Popover opened={open} onChange={set} position="bottom-end" shadow="md" width={320} withinPortal trapFocus>
      <Popover.Target><button type="button" onClick={() => set(!open)}>{done ? <IconCheck size={15} stroke={2} /> : <IconX size={15} stroke={2} />}{word}</button></Popover.Target>
      <Popover.Dropdown p={8}><Field auto hint={done ? "Чем видно" : "Почему: не нужно"} word={word} send={send} /></Popover.Dropdown>
    </Popover>
  );
}
export function Acts({ t, human }: { t: WsTicket; /** вопрос человеку: на него отвечают, срочным его не делают */ human: boolean }) {
  return (
    <span className="acts" role="group" aria-label="Действия">
      {!human && <button type="button" aria-pressed={!!t.urgent} onClick={() => void act(boardDo, { do: "urgent", ticket: t.id, urgent: !t.urgent })}>{t.urgent ? <IconFlagFilled size={15} /> : <IconFlag size={15} stroke={2} />}Срочно</button>}
      {!human && <Close id={t.id} done />}
      <Close id={t.id} done={false} />
    </span>
  );
}
