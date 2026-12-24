// Что есть в месте — карточками: нарисованную страницу узнают глазами, у остальных стоит, о чём запись и когда её правили. Под именем — что с записью делают
// сейчас, а не делают ничего — что в ней нового. Нарисованные и те, чем пользуются чаще, — первыми; работа над записью её не двигает.
import type { KindDef, MemoryDoc } from "@sb/protocol";
import { IconSitemap } from "@tabler/icons-react";
import { type ReactNode, useMemo } from "react";
import { Link } from "react-router";
import { thumbOf } from "../../lib/thumb.ts";
import { ago } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { type Feat, levelOf, timesOf, trips, useAtlas, usedWord } from "./useMap.ts";

/** Карточка записи: страница уменьшенной, имя и одна строка под ним. */
const Card = ({ f, url, project, aimed, children }: { f: Feat; url?: string; project: string; /** у неё своя одобренная схема */ aimed?: boolean; children?: ReactNode }) => (
  <Link to={docsPath(project, `page/${f.id}`)} className="fc" data-page={f.id}>
    <span className="fc-pic">{f.doc.drawn && url ? <iframe src={thumbOf(url)} title="" tabIndex={-1} aria-hidden="true" loading="lazy" /> : <span className="fc-none">{f.doc.about}</span>}</span>
    <b>{f.doc.title}{aimed && <IconSitemap size={14} stroke={1.8} role="img" aria-label="есть схема, куда идём" />}</b>
    {children}
  </Link>
);

export function Gallery({ docs, kinds, project, urlOf }: { docs: MemoryDoc[]; kinds: KindDef[]; project: string; urlOf: (page: string) => string | undefined }) {
  const on = useAtlas(project), now = useMemo(() => new Map([...on?.s.items.values() ?? []].filter((x) => x.fate === "work").map((x) => [on!.atlas.at(x).feat, x.t.title])), [on]);
  const list = docs.map((doc): Feat => on?.atlas.feats.get(doc.id) ?? { id: doc.id, area: doc.place, doc }).sort((a, b) => Number(!!b.doc.drawn) - Number(!!a.doc.drawn) || timesOf(b) - timesOf(a));
  // виды — в порядке, в каком их отдал экран места. Записей почти столько же, сколько видов, — заголовки только раздвинули бы карточки: вид стоит словом на каждой
  const all = [...new Set(docs.map((d) => d.kind))], few = all.length > 1 && docs.length < all.length * 3, named = (name: string) => kinds.find((k) => k.name === name);
  return (few ? ["few"] : all).map((kind) => {
    const own = few ? list : list.filter((f) => f.doc.kind === kind), word = named(kind)?.title ?? "Записи";
    return (
      <section key={kind} className="gal" aria-label={word}>
        {!few && <h3>{word} <b>{own.length}</b></h3>}
        <div className="fcs">
          {own.map((f) => {
            const busy = now.get(f.id), used = usedWord(f, on?.atlas.of), trip = trips(f) ? " trip" : "", foot = [few && named(f.doc.kind)?.one, !f.doc.drawn && f.doc.at && ago(f.doc.at)].filter(Boolean);
            return (
              <Card key={f.id} f={f} url={f.doc.page ? urlOf(f.doc.page) : undefined} project={project} aimed={on?.aims.has(`at/${f.doc.place}/${f.id}`)}>
                {busy ? <span className="fc-new now"><i className="tmk work" />{busy}</span> : f.news ? <span className="fc-new"><b>{f.doc.news!.fresh ? "впервые" : "новое"}</b> {f.news}</span> : f.doc.drawn && <span className="fc-new about">{f.doc.about}</span>}
                {foot.length > 0 && <small className="fc-use">{foot.join(" · ")}</small>}
                {used && <span className={`fc-use${trip}`}><i className={`ft l${levelOf(f)}${trip}`} />{used}</span>}
              </Card>
            );
          })}
        </div>
      </section>
    );
  });
}
