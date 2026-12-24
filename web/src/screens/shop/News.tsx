// Новое за неделю — под картой, строками: первыми совсем новое и то, чем пользуется сам смотрящий; прочее — счётом по областям, там оно стоит у своей карточки.
import { memo } from "react";
import { Link } from "react-router";
import { dayWord } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { useNear } from "./Grid.tsx";
import type { Atlas, Feat } from "./useMap.ts";
import { NARROW } from "./words.ts";

/** Сколько строк видно: больше не читают, дальше — области. */
const CAP = 8, CAP_PHONE = 5;
export const News = memo(function News({ map, project }: { map: Atlas; project: string }) {
  const me = useFleet((f) => f.you?.person), cap = useNear() === NARROW ? CAP_PHONE : CAP, mine = (f: Feat) => f.use?.people.find((p) => p.person === me)?.n ?? 0, born = (f: Feat) => Number(!!f.doc.news!.fresh);
  // счёта пользования у совсем нового ещё нет: отбор по нему спрятал бы самое нужное
  const list = [...map.feats.values()].filter((f) => f.news).sort((a, b) => born(b) - born(a) || mine(b) - mine(a) || b.doc.news!.at - a.doc.news!.at), rest = list.slice(cap);
  if (!list.length) return null;
  return (
    <section className="nw" aria-label="Новое за неделю">
      <h2>Новое за неделю <b>{list.length}</b></h2>
      {list.slice(0, cap).map((f) => <Link key={f.id} to={docsPath(project, `page/${f.id}`)} data-page={f.id}><b>{f.doc.title}</b><span>{f.doc.news!.fresh && <em>впервые</em>}{f.news}</span><small>{f.soon ? "ещё не в проде" : dayWord(f.doc.news!.at)}</small></Link>)}
      {rest.length > 0 && <p>ещё {rest.length}: {map.areas.map((a) => [a, rest.filter((f) => f.area === a.path).length] as const).filter(([, n]) => n > 0).map(([a, n]) => <Link key={a.path} to={docsPath(project, `at/${a.path}`)}>{a.title} {n}</Link>)}</p>}
    </section>
  );
});
