// Место проекта в середине экрана «Документы»: его документы и места внутри. У места карты документы стоят картинками: страницу узнают глазами.
import { type MemoryDoc, under } from "@sb/protocol";
import { ago } from "../../lib/time.ts";
import { Gallery } from "../shop/Gallery.tsx";
import { Crumbs, DocRow, parentOf, pathUp, useDocs, useRank } from "./shared.tsx";

/** Сколько документов места встаёт строками: дальше — счёт. */
const SHOWN = 300;

/** Документ места строкой: превью, имя, описание одной строкой и вид. */
function DocCard({ v }: { v: MemoryDoc }) {
  const t = useDocs();
  return (
    <DocRow doc={v} cls="vcard" attrs={{ "data-view": v.id }} open={() => t.toPage(v.id)} sub={v.about}>
      <span className="vkind">{t.kindOf(v)}</span>
      <span className="twhen">{v.at ? ago(v.at) : ""}</span>
    </DocRow>
  );
}

/** side — справа в шапке: на телефоне — кому идут комментарии. mapped — место стоит на карте; to — куда оно идёт; under — телефон: «О ней» под документами. */
export function Place({ at, side, mapped, to, under: below }: { at: string; side?: React.ReactNode; mapped?: boolean; to?: string; under?: React.ReactNode }) {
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
      {mapped ? <Gallery docs={docs} kinds={t.kinds} project={t.project} urlOf={t.urlOf} /> : docs.length > 0 && (
        <div className="drows tdocs" role="list" aria-label="Документы места">
          {docs.slice(0, SHOWN).map((v) => <DocCard key={v.id} v={v} />)}
          {docs.length > SHOWN && <span className="muted">и ещё {docs.length - SHOWN}</span>}
        </div>
      )}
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
