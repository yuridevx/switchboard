// Что есть в месте карты — картинками: страницу записи узнают глазами. Под именем — что с записью делают сейчас, а не делают ничего — что в ней нового или
// что это. Нарисованные и те, чем пользуются чаще, — первыми; работа над записью её не двигает.
import type { KindDef, MemoryDoc } from "@sb/protocol";
import { useMemo } from "react";
import { Card } from "./News.tsx";
import { type Feat, levelOf, timesOf, trips, useAtlas, usedWord } from "./useMap.ts";

export function Gallery({ docs, kinds, project, urlOf }: { docs: MemoryDoc[]; kinds: KindDef[]; project: string; urlOf: (page: string) => string | undefined }) {
  const on = useAtlas(project), now = useMemo(() => new Map([...on?.s.items.values() ?? []].filter((x) => x.fate === "work").map((x) => [on!.atlas.at(x).feat, x.t.title])), [on]);
  const list = docs.map((doc): Feat => on?.atlas.feats.get(doc.id) ?? { id: doc.id, area: doc.place, doc }).sort((a, b) => Number(!!b.doc.drawn) - Number(!!a.doc.drawn) || timesOf(b) - timesOf(a));
  // виды — в порядке, в каком их отдал экран места
  return [...new Set(docs.map((d) => d.kind))].map((kind) => {
    const own = list.filter((f) => f.doc.kind === kind), word = kinds.find((k) => k.name === kind)?.title ?? "Записи";
    return (
      <section key={kind} className="gal" aria-label={word}>
        <h3>{word} <b>{own.length}</b></h3>
        <div className="fcs flat">
          {own.map((f) => {
            const busy = now.get(f.id), used = usedWord(f, on?.atlas.of), trip = trips(f) ? " trip" : "";
            return (
              <Card key={f.id} f={f} url={f.doc.page ? urlOf(f.doc.page) : undefined} project={project}>
                {busy ? <span className="fc-new now"><i className="tmk work" />{busy}</span> : f.news ? <span className="fc-new"><i className="tmk done" />{f.news}</span> : f.doc.drawn && <span className="fc-new about">{f.doc.about}</span>}
                {used && <span className={`fc-use${trip}`}><i className={`ft l${levelOf(f)}${trip}`} />{used}</span>}
              </Card>
            );
          })}
        </div>
      </section>
    );
  });
}
