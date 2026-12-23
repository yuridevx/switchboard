// «Посмотреть»: что сессии проекта выложили за последние дни — страницы, прототипы, сборки. Одно нажатие — открыто. Читает строки выкладок в истории флота:
// история молчит — полосы нет.
import { logQuery } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { useCall } from "../../common.tsx";
import { lasts } from "../../lib/time.ts";
import { DAY, nameOf } from "./words.ts";

type Made = { site: string; title?: string; url?: string; project?: string };
export function Look({ project, now }: { project: string; now: number }) {
  const since = Math.floor(now / DAY) * DAY - 3 * DAY, lines = useCall(logQuery, { msg: "site_publish", since, limit: 400 }, { quiet: true }).data?.lines ?? [], seen = new Set<string>();
  const list = lines.flatMap((l) => { const m = l.data as Made; return m.project === project && !seen.has(m.site) && seen.add(m.site) ? [{ ...m, at: l.at, by: l.session }] : []; });
  if (!list.length) return null;
  return (
    <section className="look" aria-label="Посмотреть">
      <h2>Посмотреть</h2>
      {list.slice(0, 12).map((x) => <a key={x.site} href={x.url ?? "#"} target="_blank" rel="noreferrer" title={`${x.title ?? x.site}\n${nameOf(x.by)}`} onClick={(e) => { if (!x.url) { e.preventDefault(); notifications.show({ message: "В прототипе адреса страниц скрыты" }); } }}><span className="trunc">{x.title ?? x.site}</span><small>{lasts(x.at, now)}</small></a>)}
    </section>
  );
}
