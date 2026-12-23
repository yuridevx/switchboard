// «О ней» — колонка у записи под корнем карты: сказать о ней слово, что нового, кто ею пользуется, что с ней делается, как решали. Своих чтений у
// неё нет: тикеты и новость складывает карта. Нечего сказать — раздела нет. На телефоне она стоит под страницей, а поле — внизу, на виду.
import { message, sessionName, type MemoryDoc } from "@sb/protocol";
import { Textarea } from "@mantine/core";
import { IconArrowUp } from "@tabler/icons-react";
import { useState, type ReactNode } from "react";
import { act } from "../../api.ts";
import { TicketsSlim } from "../shop/Row.tsx";
import { useTickets } from "../shop/useMap.ts";
import { Part, useDocs } from "./shared.tsx";
import { Used } from "./use.tsx";

/** Вид записи-решения: на него запись ссылается, когда говорит, почему так. */
const DESIGN = "design";

/** Слово об открытой записи: уходит корневой сессии проекта сообщением, адрес записи — первой строкой (head), как у комментария. */
export function Say({ to, about, head, pick }: { to?: string; about: string; head: string; /** говорить некому — выбрать сессию */ pick: ReactNode }) {
  const [text, set] = useState(""), [busy, setBusy] = useState(false);
  if (!to) return <div className="ab-say">{pick}</div>;
  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await act(message, { to, text: `[${head}]\n${text.trim()}` }, `Ушло: ${sessionName(to)}`)) set("");
    setBusy(false);
  };
  return (
    <form className="ab-say" onSubmit={(e) => (e.preventDefault(), void send())}>
      <Textarea autosize minRows={1} maxRows={6} style={{ flex: 1 }} aria-label={`Сказать о «${about}»`} placeholder={`Сказать о «${about}»`} enterKeyHint="send" value={text} onChange={(e) => set(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), void send()); }} />
      <button type="submit" className="ab-send" aria-label="Отправить" disabled={!text.trim() || busy}><IconArrowUp size={18} stroke={2.2} /></button>
    </form>
  );
}

export function About({ row }: { row: MemoryDoc }) {
  const t = useDocs(), at = useTickets(t.project, row.id);
  const why = t.refs.flatMap((r) => (r.from === row.id && r.to.startsWith("page/") ? t.rows.filter((d) => d.id === r.to.slice(5) && d.kind === DESIGN) : []));
  return (
    <div className="ab">
      {at?.news && <Part title="Новое за неделю"><p>{at.news}</p></Part>}
      <Used id={row.id} />
      {!!at?.open.length && <Part title="Что делается"><TicketsSlim list={at.open} s={at.s} /></Part>}
      {!!at?.done.length && <Part title="Сделано за сутки"><TicketsSlim list={at.done} s={at.s} /></Part>}
      {why.length > 0 && <Part title="Как решали">{why.map((d) => <button key={d.id} type="button" className="tlink" data-why={d.id} onClick={() => t.toPage(d.id)}><span className="tlink-t">{d.title}</span></button>)}</Part>}
    </div>
  );
}
