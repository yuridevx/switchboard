// «Посмотреть»: что сессии проекта выложили за последние дни — страницы, прототипы, сборки. Одно нажатие — открыто. Нечего — полосы нет.
import type { OutputOf, sitesFresh } from "@sb/protocol";
import { lasts } from "../../lib/time.ts";
import { nameOf } from "./words.ts";

export function Look({ list, now, me }: { /** ответ ещё идёт — нет */ list?: OutputOf<typeof sitesFresh>["sites"]; now: number; /** кто смотрит */ me?: string }) {
  // пока ответ идёт, место занято: полоса, вставшая позже, сдвинула бы экран под пальцем
  if (list && !list.length) return null;
  return (
    <section className="look" aria-label="Посмотреть">
      <h2>Посмотреть</h2>
      {list?.map((x) => <a key={x.name} href={x.url} target="_blank" rel="noreferrer" title={`${x.title ?? x.name}\n${nameOf(x.by, me)}`}><span className="trunc">{x.title ?? x.name}</span><small>{lasts(x.at, now)}</small></a>)}
    </section>
  );
}
