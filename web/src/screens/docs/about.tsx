// «О ней» — колонка у записи под корнем карты: сказать о ней слово, что нового, кто ею пользуется, что с ней делается, как решали. Своих чтений у
// неё нет: тикеты и новость складывает карта. Нечего сказать — раздела нет. На телефоне она стоит под страницей, а поле — внизу, на виду.
import type { MemoryDoc } from "@sb/protocol";
import { TicketsSlim } from "../shop/Row.tsx";
import { useTickets } from "../shop/useMap.ts";
import { Part, useDocs } from "./shared.tsx";
import { Used } from "./use.tsx";

/** Вид записи-решения: на него запись ссылается, когда говорит, почему так. */
const DESIGN = "design";

export function About({ row }: { row: MemoryDoc }) {
  const t = useDocs(), at = useTickets(t.project, row.id, !t.yard);
  const why = t.refs.flatMap((r) => (r.from === row.id && r.to.startsWith("page/") ? t.rows.filter((d) => d.id === r.to.slice(5) && d.kind === DESIGN) : []));
  return (
    <div className="ab">
      {/* чего ещё нет в проде, сказано над самой страницей: она рассказывает об этом как о готовом */}
      {at?.feat?.news && !at.feat.soon && <Part title="Новое за неделю"><p>{at.feat.news}</p></Part>}
      <Used id={row.id} />
      {!!at?.open.length && <Part title="Что делается"><TicketsSlim list={at.open} s={at.s} /></Part>}
      {!!at?.done.length && <Part title="Сделано за сутки"><TicketsSlim list={at.done} s={at.s} /></Part>}
      {why.length > 0 && <Part title="Как решали">{why.map((d) => <button key={d.id} type="button" className="tlink" data-why={d.id} onClick={() => t.toPage(d.id)}><span className="tlink-t">{d.title}</span></button>)}</Part>}
    </div>
  );
}
