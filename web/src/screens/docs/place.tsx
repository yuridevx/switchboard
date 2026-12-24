// Место проекта в середине экрана «Документы»: его документы карточками и места внутри.
import { under } from "@sb/protocol";
import { Fragment, useLayoutEffect, useRef } from "react";
import { Gallery } from "../shop/Gallery.tsx";
import { Aim, Scheme } from "./aim.tsx";
import { atOf, Crumbs, parentOf, Part, pathUp, useDocs, useRank } from "./shared.tsx";

/** Где листали последнее место: открыли запись и вернулись любой дорогой — список стоит там же. */
let left = { at: "", top: 0 };
/** vision — корень карты: куда идёт весь проект, фразой «Направления»; under — телефон: «О ней» под документами. */
export function Place({ at, vision, under: below }: { at: string; vision?: string; under?: React.ReactNode }) {
  const t = useDocs(), rank = useRank(), box = useRef<HTMLDivElement>(null), here = `${t.project}/${at}`;
  useLayoutEffect(() => { if (left.at === here) box.current!.scrollTop = left.top; }, [here]);
  const docs = t.rows.filter((r) => r.place === at).sort((a, b) => rank(a) - rank(b));
  // схемы, которые ведут здешние места и записи; на одно место — одна, это решила машина
  const aims = t.rows.flatMap((d) => (d.aim ? [{ d, to: d.aim.of.slice(3) }] : [])), isPlace = (path: string) => t.places.some((g) => g.path === path), named = (path: string) => t.rows.find((r) => atOf(r) === `at/${path}`)?.title;
  /** Схемы места и всего, что в нём: своя — первой. */
  const inside = (g: string) => aims.filter((x) => under(g, x.to)).sort((a, b) => Number(isPlace(b.to)) - Number(isPlace(a.to)));
  // схему одобрили раньше кода: записи по её адресу ещё нет
  const soon = aims.filter((x) => parentOf(x.to) === at && !isPlace(x.to) && !named(x.to));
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
      <Aim at={`at/${at}`} />
      {vision && <Part title="Куда идём"><button type="button" className="aim-say" onClick={() => t.toPage("direction")}>{vision}</button></Part>}
      <Gallery docs={docs} kinds={t.kinds} project={t.project} urlOf={t.urlOf} />
      {soon.length > 0 && <section className="soon" aria-label="Будет"><h3>Будет <b>{soon.length}</b></h3><div className="aims">{soon.map((x) => <Scheme key={x.to} doc={x.d} />)}</div></section>}
      {kids.length > 0 && (
        <section className="tkids" aria-label="Внутри">
          {kids.map((g) => { const own = inside(g.path); return <Fragment key={g.path}><button type="button" className="egroup" data-group={g.path} onClick={() => t.toPlace(g.path)}><span className="tkid trunc">{g.title}</span><span className="ecount">{g.n}</span></button>{own.length > 0 && <div className="aims">{own.map((x) => <Scheme key={x.to} doc={x.d} of={isPlace(x.to) ? undefined : named(x.to) ?? "Будет"} />)}</div>}</Fragment>; })}
        </section>
      )}
      {below}
    </div>
  );
}
