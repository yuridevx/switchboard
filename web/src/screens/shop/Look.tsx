// «Посмотреть»: что сессии проекта выложили за последние дни — страницы, прототипы, сборки. Одно нажатие — открыто.
import { siteList } from "@sb/protocol";
import { notifications } from "@mantine/notifications";
import { useCall } from "../../common.tsx";
import { DAY, long, nameOf } from "./words.ts";

export function Look({ project, now }: { project: string; now: number }) {
  const list = (useCall(siteList, { project }).data?.sites ?? []).filter((x) => x.at! > now - 4 * DAY).sort((a, b) => b.at! - a.at!);
  if (!list.length) return null;
  return (
    <section className="look" aria-label="Посмотреть">
      <h2>Посмотреть</h2>
      <div>{list.slice(0, 12).map((x) => <a key={x.name} href={x.url ?? "#"} target="_blank" rel="noreferrer" title={`${x.title ?? x.name}\n${nameOf(x.by)}`} onClick={(e) => { if (!x.url) { e.preventDefault(); notifications.show({ message: "В прототипе адреса страниц скрыты" }); } }}><span className="clamp1">{x.title ?? x.name}</span><small>{long(x.at!, now)}</small></a>)}</div>
    </section>
  );
}
