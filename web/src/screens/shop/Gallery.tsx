// Что есть в месте — карточками: нарисованную страницу узнают глазами, у остальных стоит, о чём запись и когда её правили. Нарисованные — первыми.
import type { KindDef, MemoryDoc } from "@sb/protocol";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { thumbOf } from "../../lib/thumb.ts";
import { ago } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";

/** Карточка записи: страница уменьшенной, имя и одна строка под ним. */
const Card = ({ doc, url, project, children }: { doc: MemoryDoc; url?: string; project: string; children?: ReactNode }) => (
  <Link to={docsPath(project, `page/${doc.id}`)} className="fc" data-page={doc.id}>
    <span className="fc-pic">{doc.drawn && url ? <iframe src={thumbOf(url)} title="" tabIndex={-1} aria-hidden="true" loading="lazy" /> : <span className="fc-none">{doc.about}</span>}</span>
    <b>{doc.title}</b>
    {children}
  </Link>
);

export function Gallery({ docs, kinds, project, urlOf }: { docs: MemoryDoc[]; kinds: KindDef[]; project: string; urlOf: (page?: string | null) => string | undefined }) {
  const list = [...docs].sort((a, b) => Number(!!b.drawn) - Number(!!a.drawn));
  // виды — в порядке, в каком их отдал экран места. Записей почти столько же, сколько видов, — заголовки только раздвинули бы карточки: вид стоит словом на каждой
  const all = [...new Set(docs.map((d) => d.kind))], few = all.length > 1 && docs.length < all.length * 3, named = (name: string) => kinds.find((k) => k.name === name);
  return (few ? ["few"] : all).map((kind) => {
    const own = few ? list : list.filter((d) => d.kind === kind), word = named(kind)?.title ?? "Записи";
    return (
      <section key={kind} className="gal" aria-label={word}>
        {!few && <h3>{word} <b>{own.length}</b></h3>}
        <div className="fcs">
          {own.map((d) => {
            const foot = [few && named(d.kind)?.one, !d.drawn && d.at && ago(d.at)].filter(Boolean);
            return (
              <Card key={d.id} doc={d} url={urlOf(d.page)} project={project}>
                {d.drawn && <span className="fc-new about">{d.about}</span>}
                {foot.length > 0 && <small className="fc-use">{foot.join(" · ")}</small>}
              </Card>
            );
          })}
        </div>
      </section>
    );
  });
}
