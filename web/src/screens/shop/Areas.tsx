// Карта — первый экран проекта: первой строкой — весь проект, под ней области рисунками (atlas/Canvas.tsx), последней — то, что вне областей; дела стоят рядом
// (Deeds.tsx). Здесь — слова о работе и адреса: полотно о тикетах не знает.
import { docsSite, siteGet } from "@sb/protocol";
import { memo, type ReactNode, useMemo } from "react";
import { Link } from "react-router";
import { useCall, useWide } from "../../common.tsx";
import { count, plural } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { Canvas, type Named, type Place, Region } from "../atlas/Canvas.tsx";
import { Head } from "./Grid.tsx";
import { type Fate, isOut, type Shop } from "./model.ts";
import { Row } from "./Road.tsx";
import { type Area, type Atlas, REST, trips } from "./useMap.ts";
import { DAY, nameOf } from "./words.ts";

/** Над чем в области работают, что стоит и где спотыкаются люди — по её записям; остальные — просто именем. */
const namesOf = (a: Area, map: Atlas, project: string) => new Map(a.feats.map((f): [string, Named] => {
  const mine = a.open.filter((x) => map.at(x).feat === f.id), held = mine.filter((x) => x.fate === "work"), stuck = mine.some((x) => x.fate === "stuck");
  return [f.id, { title: f.doc.title, href: docsPath(project, `page/${f.id}`), trip: trips(f) ? `споткнулись ${count(f.use!.stuck, "раз", "раза", "раз")}` : undefined, ...(held.length ? { state: "work", word: `${nameOf(held[0].t.holder)}${held.length > 1 ? ` +${held.length - 1}` : ""}` } : stuck && { state: "stuck", word: "стоит" }) }];
}));

export const Areas = memo(function Areas({ s, map, home, project, open }: { s: Shop; map: Atlas; home: string; project: string; /** область, в которую вошли */ open?: Area }) {
  const wide = useWide(), site = useCall(siteGet, { name: docsSite(project) }, { quiet: true }).data?.url, { areas, rest } = map, line = (id: string, title: string, { done, open: o }: Pick<Area, "done" | "open">) => ({ id, title, done, open: o });
  const places = useMemo(() => areas.map((a): Place => ({ path: a.path, title: a.title, about: a.about, goal: a.to, owner: wide ? a.owner : a.owner?.split(":")[0], gives: a.gives, scene: a.page && site ? new URL(a.page, site).href : undefined, href: `${home}?${new URLSearchParams({ at: a.path })}` })), [areas, site, home, wide]);
  const all = line("all", "Весь проект", { done: [...areas, rest].flatMap((a) => a.done), open: [...areas, rest].flatMap((a) => a.open) }), most = Math.max(1, all.done.filter((x) => x.at! > s.now - DAY).length), same = { s, most, home, whole: true, slim: true };
  /** Что в руках, чего ждут и что сделано за сутки — у каждой области; ведут к её тикетам. */
  const facts = (p: Place): ReactNode => {
    const a = areas.find((x) => x.path === p.path)!, day = a.done.filter((x) => x.at! > s.now - DAY), out = day.filter((x) => isOut(x, s)).length, to = (c: string, n: number, word: string, q: Record<string, string>) => n > 0 && <Link key={word} className={c} to={`${home}/boards?${new URLSearchParams({ a: a.path, ...q })}`}><b>{n}</b> {word}</Link>;
    const is = (f: Fate, one: string, many = one) => { const n = a.open.filter((x) => x.fate === f).length; return to(f, n, plural(n, one, many, many), { p: f }); };
    const made = (n: number, word: string, q: Record<string, string>) => n > 0 && <Link to={`${home}/boards?${new URLSearchParams({ a: a.path, p: "done", ...q })}`}>{word}<b>{n}</b></Link>;
    return <><span className="ar-n">{is("work", "в работе")}{is("stuck", "стоит", "стоят")}{is("wait", "ждёт", "ждут")}{is("free", "не взят", "не взяты")}</span>{/* выложенное в «за сутки» не входит: те же два числа, что у всего проекта */}{day.length > 0 && <span className="ar-n day">за сутки:{made(day.length - out, "", s.prod === undefined ? {} : { d: "made" })}{made(out, "в проде ", { d: "live" })}</span>}</>;
  };
  if (open) return <div className="road"><Region p={places.find((p) => p.path === open.path)!} places={places} back={home} names={namesOf(open, map, project)} draw={`${home}?${new URLSearchParams({ at: open.path, see: "" })}`} /></div>;
  return (
    <div className={`road areas${s.prod === undefined ? "" : " has-live"}`} aria-label="Карта проекта">
      <Head prod={s.prod} day say={areas.some((a) => a.feats.some((f) => f.use)) && <Link to={docsPath(project, "page/use")}>чем пользуются</Link>} />
      <Row l={all} {...same} />
      <Canvas places={places} wide={wide} say={wide ? undefined : map.vision} facts={facts} />
      {rest.open.length > 0 && <Row l={line("rest", "Вне областей", rest)} {...same} area={REST} />}
    </div>
  );
});
