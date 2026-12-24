// «О ней» — колонка у записи под корнем карты: сказать о ней слово, что нового, кто ею пользуется, что с ней делается, как решали. Своих чтений у
// неё нет: тикеты и новость складывает карта. Нечего сказать — раздела нет. На телефоне она стоит под страницей, а поле — внизу, на виду.
import { type MemoryDoc, shopPath } from "@sb/protocol";
import type { ReactNode } from "react";
import { TicketsSlim } from "../shop/Row.tsx";
import { useArea, useTickets } from "../shop/useMap.ts";
import { Part, useDocs } from "./shared.tsx";
import { Used } from "./use.tsx";

/** Вид записи-решения: на него запись ссылается, когда говорит, почему так. */
const DESIGN = "design";

/** aim — куда она идёт: первой; на телефоне это стоит над страницей. */
export function About({ row, aim }: { row: MemoryDoc; aim?: ReactNode }) {
  const t = useDocs(), at = useTickets(t.project, row.id);
  const why = t.refs.flatMap((r) => (r.from === row.id && r.to.startsWith("page/") ? t.rows.filter((d) => d.id === r.to.slice(5) && d.kind === DESIGN) : []));
  return (
    <div className="ab">
      {aim}
      {at?.feat?.news && <Part title={at.feat.soon ? "Новое, ещё не в проде" : "Новое за неделю"}><p>{at.feat.news}</p></Part>}
      <Used id={row.id} />
      {!!at?.open.length && <Part title="Что делается"><TicketsSlim list={at.open} s={at.s} /></Part>}
      {!!at?.done.length && <Part title="Сделано за сутки"><TicketsSlim list={at.done} s={at.s} /></Part>}
      {why.length > 0 && <Part title="Как решали">{why.map((d) => <button key={d.id} type="button" className="tlink" data-why={d.id} onClick={() => t.toPage(d.id)}><span className="tlink-t">{d.title}</span></button>)}</Part>}
    </div>
  );
}

/** То же у области карты: вся работа над ней — в руках, стоит, дальше, сделано за сутки. */
export function AboutArea({ at }: { at: string }) {
  const { project } = useDocs(), a = useArea(project, at);
  return <div className="ab">{a?.work.map(([word, list, p]) => list.length > 0 && <Part key={word} title={word}><TicketsSlim list={list} s={a.s} to={`${shopPath(project, "boards")}?${new URLSearchParams({ a: at, ...(p && { p }) })}`} /></Part>)}</div>;
}
