// «Посмотреть»: что сессии проекта выложили за последние дни — страницы, прототипы, сборки. Одно нажатие — открыто. Читает строки выкладок в истории флота:
// история молчит — полосы нет.
import { logQuery } from "@sb/protocol";
import { useCall } from "../../common.tsx";
import { lasts } from "../../lib/time.ts";
import { DAY, nameOf } from "./words.ts";

type Made = { site: string; title?: string; url: string; project?: string };
export function Look({ project, now }: { project: string; now: number }) {
  const since = Math.floor(now / DAY) * DAY - 3 * DAY, on = useCall(logQuery, { msg: "site_publish", since, limit: 400 }, { quiet: true }), seen = new Set<string>();
  const list = (on.data?.lines ?? []).flatMap((l) => { const m = l.data as Made; return m.project === project && !seen.has(m.site) && seen.add(m.site) ? [{ ...m, at: l.at, by: l.session }] : []; });
  // история отвечает секунды: место полосы занято сразу, и экран под ней не прыгает
  if (!on.isPending && !list.length) return null;
  return (
    <section className="look" aria-label="Посмотреть">
      <h2>Посмотреть</h2>
      {list.slice(0, 12).map((x) => <a key={x.site} href={x.url} target="_blank" rel="noreferrer" title={`${x.title ?? x.site}\n${nameOf(x.by)}`}><span className="trunc">{x.title ?? x.site}</span><small>{lasts(x.at, now)}</small></a>)}
    </section>
  );
}
