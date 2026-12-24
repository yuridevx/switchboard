// Новое за неделю — под картой: у каких записей что-то стало иначе. Уменьшенную страницу узнают глазами; у кого её нет — словами, о чём запись.
import { docsSite, siteGet } from "@sb/protocol";
import { Fragment, memo, useLayoutEffect, useRef } from "react";
import { Link } from "react-router";
import { useCall } from "../../common.tsx";
import { thumbOf } from "../../lib/thumb.ts";
import { byDay } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { type Atlas, type Feat, timesOf } from "./useMap.ts";

/** Адрес страниц записей проекта: у них свой сайт. Не ответил — страниц нет, имена и слова на месте. */
export function usePageUrl(project: string, on: boolean): (page?: string | null) => string | undefined {
  const url = useCall(siteGet, on ? { name: docsSite(project) } : null, { quiet: true }).data?.url;
  return (page) => (url && page ? new URL(page, new URL(url, location.href)).href : undefined);
}
/** Карточка записи: страница уменьшенной, имя и одна строка под ним. */
export const Card = ({ f, url, project, children }: { f: Feat; url?: string; project: string; children?: React.ReactNode }) => (
  <Link to={docsPath(project, `page/${f.id}`)} className="fc" data-page={f.id}>
    <span className="fc-pic">{f.doc.drawn && url ? <iframe src={thumbOf(url)} title="" tabIndex={-1} aria-hidden="true" loading="lazy" /> : <span className="fc-none">{f.doc.about}</span>}</span>
    <b>{f.doc.title}</b>
    {children}
  </Link>
);
/** Карточки записей; на телефоне — лентой с остановками. Порядок сменился — пришёл счёт пользования — лента снова с начала: остановка держит карточку, что
 *  стояла первой, и увела бы ленту за ней в середину. */
export function Cards({ list, children }: { list: Feat[]; children: (f: Feat) => React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null), order = list.map((f) => f.id).join();
  useLayoutEffect(() => { ref.current!.scrollLeft = 0; }, [order]);
  return <div ref={ref} className="fcs">{list.map(children)}</div>;
}
export const News = memo(function News({ map, project }: { map: Atlas; project: string }) {
  // свежее первым: что уже видели вчера, сегодня листать не нужно
  const list = [...map.feats.values()].filter((f) => f.news).sort((a, b) => b.doc.news!.at - a.doc.news!.at || Number(!!b.doc.drawn) - Number(!!a.doc.drawn) || timesOf(b) - timesOf(a)), url = usePageUrl(project, list.length > 0);
  if (!list.length) return null;
  return (
    <section className="nw" aria-label="Новое за неделю">
      <h2>Новое за неделю <b>{list.length}</b></h2>
      {byDay(list, (f) => f.doc.news!.at).map(([day, l]) => <Fragment key={day}><h3>{day} <b>{l.length}</b>{l.every((f) => f.soon) && <small>ещё не в проде</small>}</h3><Cards list={l}>{(f) => <Card key={f.id} f={f} url={url(f.doc.page)} project={project}><span className="fc-new">{f.news}</span></Card>}</Cards></Fragment>)}
    </section>
  );
});
