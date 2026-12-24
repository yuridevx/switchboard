// «Куда идём»: схема дизайна, которую одобрил человек. Своя бывает у проекта, области и записи; нет её — ведёт ближайшая сверху. Показан только рисунок:
// эталоны, пояснения и порядок работ остаются в дизайне — нажали на схему, и он открыт.
import type { MemoryDoc } from "@sb/protocol";
import { IconCheck } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { aimAt } from "../../lib/map.ts";
import { schemeOf } from "../../lib/thumb.ts";
import { day } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { type FromPage, Part, useDocs } from "./shared.tsx";

/** Слово «Дизайн» у схемы лишнее: и так видно, что это. */
const nameOf = (title: string) => { const s = title.replace(/^Дизайн[^:]*:\s*/i, ""); return s[0].toUpperCase() + s.slice(1); };

/** Главный рисунок дизайна, под ним — имя, кто одобрил, его слова и день. */
export function Scheme({ doc, of }: { doc: MemoryDoc; /** о чём схема — над ней, где место само этого не говорит */ of?: string }) {
  const t = useDocs(), frame = useRef<HTMLIFrameElement>(null), [size, setSize] = useState<{ h: number; w?: number }>({ h: 220 }), aim = doc.aim!;
  // рост и ширину рисунка называет его страница: в узкой колонке он сжат, в широкой растягивать его незачем
  useEffect(() => {
    const on = (e: MessageEvent) => { const m = e.data as FromPage; if (m?.sb === "size" && m.h && e.source === frame.current?.contentWindow) setSize({ h: m.h, w: m.w }); };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
  return (
    <Link to={docsPath(t.project, `page/${doc.id}`)} className="scheme" data-aim={doc.id}>
      {of && <b className="scheme-of">{of}</b>}
      <span className="scheme-pic" style={size.w ? { maxWidth: Math.round(size.w * 1.12) + 22 } : undefined}><iframe ref={frame} src={schemeOf(doc.page ? t.urlOf(doc.page) : undefined)} title="" tabIndex={-1} aria-hidden="true" loading="lazy" style={{ height: size.h }} /></span>
      <span className="scheme-say"><b>{nameOf(doc.title)}</b><small><IconCheck size={14} stroke={2.2} role="img" aria-label="одобрена" />{aim.by}: «{aim.text}» · {day(aim.at)}</small></span>
    </Link>
  );
}

/** Куда идёт место или запись at (адрес at/…): своя схема, а нет её — фраза той, что ведёт сверху, и чья она. Не сказано нигде — ничего. */
export function Aim({ at }: { at: string }) {
  const t = useDocs(), d = aimAt(t.rows, at);
  if (!d) return null;
  return <Part title="Куда идём">{d.aim!.of === at ? <Scheme doc={d} /> : <Link to={docsPath(t.project, d.aim!.of)} className="aim-up">{d.aim!.say}<small>вся область «{t.titleOf(d.aim!.of.slice(3))}»</small></Link>}</Part>;
}
