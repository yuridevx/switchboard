// Место проекта в середине экрана «Документы»: его документы карточками и места внутри.
import { under } from "@sb/protocol";
import { useLayoutEffect, useRef } from "react";
import { Gallery } from "../shop/Gallery.tsx";
import { Crumbs, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** Где листали последнее место: открыли запись и вернулись любой дорогой — список стоит там же. */
let left = { at: "", top: 0 };
/** to — куда место карты идёт; under — телефон: «О ней» под документами. */
export function Place({ at, to, under: below }: { at: string; to?: string; under?: React.ReactNode }) {
  const t = useDocs(), rank = useRank(), box = useRef<HTMLDivElement>(null), here = `${t.project}/${at}`;
  useLayoutEffect(() => { if (left.at === here) box.current!.scrollTop = left.top; }, [here]);
  const docs = t.rows.filter((r) => r.place === at).sort((a, b) => rank(a) - rank(b));
  // места внутри — те, где есть записи
  const kids = t.places.filter((g) => parentOf(g.path) === at).map((g) => ({ ...g, n: t.rows.filter((r) => under(g.path, r.place)).length })).filter((g) => g.n), about = t.places.find((g) => g.path === at)?.about;
  return (
    <div ref={box} className="scroll thub" data-at={at || "~"} onScroll={(e) => { left = { at: here, top: e.currentTarget.scrollTop }; }}>
      {/* путь мест над именем — по нему идут вверх; корень — сам проект: его имя стоит в шапке над экраном */}
      {at && <header className="thead">
        <Crumbs up={["", ...pathUp(at).slice(0, -1)]} />
        <h2>{t.titleOf(at)}</h2>
        {about && <p className="tdesc">{about}</p>}
        {to && <p className="tto"><small>направление</small> {to}</p>}
      </header>}
      <Gallery docs={docs} kinds={t.kinds} project={t.project} urlOf={t.urlOf} />
      {kids.length > 0 && (
        <section className="tkids" aria-label="Внутри">
          {kids.map((g) => <button key={g.path} type="button" className="egroup" data-group={g.path} onClick={() => t.toPlace(g.path)}><span className="tkid trunc">{g.title}</span><span className="ecount">{g.n}</span></button>)}
        </section>
      )}
      {below}
    </div>
  );
}
