// Место проекта в середине экрана «Документы»: его документы карточками и места внутри.
import { under } from "@sb/protocol";
import { Gallery } from "../shop/Gallery.tsx";
import { Crumbs, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** side — справа в шапке: на телефоне — кому идут комментарии. to — куда место карты идёт; under — телефон: «О ней» под документами. */
export function Place({ at, side, to, under: below }: { at: string; side?: React.ReactNode; to?: string; under?: React.ReactNode }) {
  const t = useDocs(), rank = useRank();
  const docs = t.rows.filter((r) => r.place === at).sort((a, b) => rank(a) - rank(b)), kids = t.places.filter((g) => parentOf(g.path) === at);
  const up = at ? ["", ...pathUp(at).slice(0, -1)] : [], about = t.places.find((g) => g.path === at)?.about;
  return (
    <div className="scroll thub" data-at={at || "~"}>
      {/* путь мест над именем — по нему идут вверх */}
      {/* корень — сам проект: его имя стоит в шапке над экраном */}
      <header className={at ? "thead" : "thead narrow-only"}>
        {up.length > 0 && <Crumbs up={up} />}
        <div className="thead-row">{at && <h2>{t.titleOf(at)}</h2>}{side}</div>
        {about && <p className="tdesc">{about}</p>}
        {to && <p className="tto"><small>направление</small> {to}</p>}
      </header>
      <Gallery docs={docs} kinds={t.kinds} project={t.project} urlOf={t.urlOf} />
      {kids.length > 0 && (
        <section className="tkids" aria-label="Внутри">
          {kids.map((g) => {
            const n = t.rows.filter((r) => under(g.path, r.place)).length;
            return (
              <button key={g.path} type="button" className="egroup" data-group={g.path} onClick={() => t.toPlace(g.path)}>
                <span className="tkid trunc">{g.title}</span>
                <span className="ecount">{n > 0 && n}</span>
              </button>
            );
          })}
        </section>
      )}
      {below}
    </div>
  );
}
