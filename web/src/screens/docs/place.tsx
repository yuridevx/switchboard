// Место проекта в середине экрана «Документы»: его документы карточками и места внутри.
import { under } from "@sb/protocol";
import { Fragment, useLayoutEffect, useRef } from "react";
import { Gallery } from "../shop/Gallery.tsx";
import { Aim, Scheme } from "./aim.tsx";
import { Crumbs, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** Где листали последнее место: открыли запись и вернулись любой дорогой — список стоит там же. */
let left = { at: "", top: 0 };
/** vision — корень карты: куда идёт весь проект, фразой «Направления»; under — телефон: «О ней» под документами. */
export function Place({ at, vision, under: below }: { at: string; vision?: string; under?: React.ReactNode }) {
  const t = useDocs(), rank = useRank(), box = useRef<HTMLDivElement>(null), here = `${t.project}/${at}`;
  useLayoutEffect(() => { if (left.at === here) box.current!.scrollTop = left.top; }, [here]);
  const docs = t.rows.filter((r) => r.place === at).sort((a, b) => rank(a) - rank(b));
  // схему одобрили раньше кода: записи, о которой она, ещё нет
  const named = (id: string) => t.rows.find((r) => r.id === id)?.title, soon = t.aims.filter((a) => a.page && a.place === at && !named(a.page));
  // места внутри — те, где есть записи
  const kids = t.places.filter((g) => parentOf(g.path) === at).map((g) => ({ ...g, n: t.rows.filter((r) => under(g.path, r.place)).length })).filter((g) => g.n), about = t.places.find((g) => g.path === at)?.about;
  return (
    <div ref={box} className="scroll thub" data-at={at || "~"} onScroll={(e) => { left = { at: here, top: e.currentTarget.scrollTop }; }}>
      {/* путь мест над именем — по нему идут вверх; корень — сам проект: его имя стоит в шапке над экраном */}
      {at && <header className="thead">
        <Crumbs up={["", ...pathUp(at).slice(0, -1)]} />
        <h2>{t.titleOf(at)}</h2>
        {about && <p className="tdesc">{about}</p>}
      </header>}
      <Aim place={at} say={vision && <button type="button" className="aim-say" onClick={() => t.toPage("direction")}>{vision}</button>} />
      <Gallery docs={docs} kinds={t.kinds} project={t.project} urlOf={t.urlOf} />
      {soon.length > 0 && <section className="soon" aria-label="Будет"><h3>Будет <b>{soon.length}</b></h3><div className="aims">{soon.map((a) => <Scheme key={a.doc} aim={a} />)}</div></section>}
      {kids.length > 0 && (
        <section className="tkids" aria-label="Внутри">
          {kids.map((g) => { /* своя — первой */ const own = t.aims.filter((a) => a.place === g.path).sort((a, b) => Number(!!a.page) - Number(!!b.page)); return <Fragment key={g.path}><button type="button" className="egroup" data-group={g.path} onClick={() => t.toPlace(g.path)}><span className="tkid trunc">{g.title}</span><span className="ecount">{g.n}</span></button>{own.length > 0 && <div className="aims">{own.map((a) => <Scheme key={a.doc} aim={a} of={a.page ? named(a.page) ?? "Будет" : "Вся область"} />)}</div>}</Fragment>; })}
        </section>
      )}
      {below}
    </div>
  );
}
