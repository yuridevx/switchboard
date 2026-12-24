// Под картой — строками: чем кончились дела за сутки и что в системе стало иначе за неделю. Всё целиком — на своих экранах, отсюда туда ведёт счёт.
import { memo, type ReactNode } from "react";
import { Link } from "react-router";
import { areaPath } from "../../lib/map.ts";
import { back, count, dayWord } from "../../lib/time.ts";
import { docsPath, ticketPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { useCut } from "./Grid.tsx";
import { liveWord, type Shop } from "./model.ts";
import type { Atlas, Feat } from "./useMap.ts";
import { nameParts } from "./words.ts";

type Told = { to: string; name: string; mark?: string | false; words?: string; /** где это: дошло ли до рабочего флота, а нет его — когда */ where: string; page?: string; ticket?: string };
const Rows = ({ title, n, list, children }: { title: string; n: number; list: Told[]; children: ReactNode }) => (
  <section className="nw" aria-label={title}>
    <h2>{title} <b>{n}</b></h2>
    {list.map((x) => <Link key={x.to} to={x.to} data-page={x.page} data-ticket={x.ticket}><b>{x.name}</b><span>{x.mark && <em>{x.mark}</em>}{x.words}</span><small>{x.where}</small></Link>)}
    {children}
  </section>
);

/** Готово за сутки: крупные дела первыми, у каждого — чем кончилось. Вопросы, снятые без его ответа, — следом: на них у него вето. */
export const Over = memo(function Over({ s, home, whole }: { s: Shop; home: string; /** своим списком — все */ whole?: boolean }) {
  const { gone } = s, over = s.over.flatMap((x) => s.items.get(x.id) ?? []), [seen, rest] = useCut(over, whole ? Infinity : 5, whole ? Infinity : 3);
  if (!over.length && !gone.length) return null;
  return (
    <Rows title="Готово за сутки" n={over.length} list={seen.map((x) => ({ to: ticketPath(x.t.id), ticket: x.t.id, name: nameParts(x.t.title)[0], words: x.t.said?.text, where: liveWord(x, s) || back(x.at!, s.now) }))}>
      {rest.length > 0 && <p><Link to={`${home}/boards?p=over`}>ещё {count(rest.length, "дело", "дела", "дел")}</Link></p>}
      {gone.length > 0 && <p>сняли вопросы к вам: {gone.map((x) => <Link key={x.t.id} to={ticketPath(x.t.id)} data-ticket={x.t.id}>{nameParts(x.t.title)[0]}</Link>)}</p>}
    </Rows>
  );
});

/** Новое за неделю: первыми совсем новое и то, чем пользуется сам смотрящий; прочее — счётом по областям, там оно стоит целиком. */
export const News = memo(function News({ map, project, area }: { map: Atlas; project: string; /** только её новое — и всё */ area?: string }) {
  const me = useFleet((f) => f.you?.person), mine = (f: Feat) => f.use?.people.find((p) => p.person === me)?.n ?? 0, born = (f: Feat) => Number(!!f.doc.news!.fresh);
  // счёта пользования у совсем нового ещё нет: отбор по нему спрятал бы самое нужное
  const list = [...map.feats.values()].filter((f) => f.news && (!area || f.area === area)).sort((a, b) => born(b) - born(a) || mine(b) - mine(a) || b.doc.news!.at - a.doc.news!.at), [seen, rest] = useCut(list, area ? Infinity : 8, area ? Infinity : 5);
  if (!list.length) return null;
  return (
    <Rows title="Новое за неделю" n={list.length} list={seen.map((f) => ({ to: docsPath(project, `page/${f.id}`), page: f.id, name: f.doc.title, mark: f.doc.news!.fresh && "впервые", words: f.news, where: f.soon ? "ещё не в проде" : dayWord(f.doc.news!.at) }))}>
      {rest.length > 0 && <p>ещё {rest.length}: {map.areas.map((a) => [a, rest.filter((f) => f.area === a.path).length] as const).filter(([, n]) => n > 0).map(([a, n]) => <Link key={a.path} to={areaPath(project, a.path)}>{a.title} {n}</Link>)}</p>}
    </Rows>
  );
});
