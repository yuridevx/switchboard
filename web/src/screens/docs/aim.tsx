// «Куда идём»: схема дизайна, которую одобрил человек. Своя бывает у проекта, места и записи; нет её — ведёт ближайшая сверху. Показан только рисунок:
// эталоны, пояснения и порядок работ остаются в дизайне — нажали на схему, и он открыт.
import type { MemoryAim } from "@sb/protocol";
import { IconCheck } from "@tabler/icons-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { aimAt } from "../../lib/map.ts";
import { thumbOf } from "../../lib/thumb.ts";
import { day } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { type FromPage, Part, useDocs } from "./shared.tsx";

/** Главный рисунок дизайна, под ним — куда идём, кто одобрил, его слова и день. of — о чём схема, где место само этого не говорит. */
export function Scheme({ aim, of, project, url }: { aim: MemoryAim; of?: string; project: string; /** страница дизайна */ url?: string }) {
  const frame = useRef<HTMLIFrameElement>(null), [h, setH] = useState(220);
  // рост рисунка называет его страница
  useEffect(() => {
    const on = (e: MessageEvent) => { const m = e.data as FromPage; if (m?.sb === "size" && m.h && e.source === frame.current?.contentWindow) setH(m.h); };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, []);
  return (
    <Link to={docsPath(project, `page/${aim.doc}`)} className="scheme" data-aim={aim.doc}>
      {of && <b className="scheme-of">{of}</b>}
      <span className="scheme-pic"><iframe ref={frame} src={thumbOf(url, "scheme")} title="" tabIndex={-1} aria-hidden="true" loading="lazy" style={{ height: h }} /></span>
      <span className="scheme-say"><b>{aim.say}</b><small><IconCheck size={14} stroke={2.2} role="img" aria-label="одобрена" />{aim.by}: «{aim.text}» · {day(aim.at)}</small></span>
    </Link>
  );
}

/** Она же на экране «Документов»: страницу дизайна знает он. */
export const Drawn = ({ aim, of }: { aim: MemoryAim; of?: string }) => { const t = useDocs(); return <Scheme aim={aim} of={of} project={t.project} url={t.urlOf(t.rows.find((r) => r.id === aim.doc)?.page)} />; };

/** Куда идёт место, а названа page — запись в нём: своя схема, а нет её — фраза той, что ведёт сверху, и чья она. say — фраза всего проекта: она у корня карты.
 *  Не сказано нигде — ничего. */
export function Aim({ place, page, say }: { place: string; page?: string; say?: ReactNode }) {
  const t = useDocs(), a = aimAt(t.aims, place, page), own = a?.page === page && (!!page || a?.place === place);
  return a || say ? <Part title="Куда идём">{say}{a && (own ? <Drawn aim={a} /> : <Link to={docsPath(t.project, `at/${a.place}`)} className="aim-up">{a.say}<small>вся область «{t.titleOf(a.place)}»</small></Link>)}</Part> : null;
}
