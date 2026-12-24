// @ts-nocheck — прототип: прежний вид области, в продукте уйдёт
// Карта — первый экран проекта: первой строкой — весь проект, под ней области рисунками (atlas/Canvas.tsx), последней — то, что вне областей; дела стоят рядом
// (Deeds.tsx). Здесь — слова о работе и адреса: полотно о тикетах не знает.
import { type KindDef, shopPath } from "@sb/protocol";
import { memo, type ReactNode, useMemo } from "react";
import { Link } from "react-router";
import { useWide } from "../../common.tsx";
import { areaPath } from "../../lib/map.ts";
import { usePages } from "../../lib/thumb.ts";
import { count, plural } from "../../lib/time.ts";
import { docsPath } from "../../session/index.ts";
import { Field, type Named, type Place } from "../atlas/Field.tsx";
import { Region } from "../atlas/Canvas.tsx";
import { Scheme } from "../docs/aim.tsx";
import { Part } from "../docs/shared.tsx";
import { Gallery } from "./Gallery.tsx";
import { Head } from "./Grid.tsx";
import { type Fate, isOut, type Shop } from "./model.ts";
import { Row } from "./Road.tsx";
import { TicketsSlim } from "./Row.tsx";
import { Say } from "./Say.tsx";
import { type Area, type Atlas, type Plan, REST, trips, workIn } from "./useMap.ts";
import { DAY, nameOf } from "./words.ts";

/** Над чем в области работают, что стоит и где спотыкаются люди — по её записям; остальные — просто именем. */
const namesOf = (a: Area, map: Atlas, project: string) => new Map(a.feats.map((f): [string, Named] => {
  const mine = a.open.filter((x) => map.at(x).feat === f.id), held = mine.filter((x) => x.fate === "work"), stuck = mine.some((x) => x.fate === "stuck");
  return [f.id, { title: f.doc.title, href: docsPath(project, `page/${f.id}`), trip: trips(f) ? `споткнулись ${count(f.use!.stuck, "раз", "раза", "раз")}` : undefined, ...(held.length ? { state: "work", word: `${nameOf(held[0].t.holder)}${held.length > 1 ? ` +${held.length - 1}` : ""}` } : stuck && { state: "stuck", word: "стоит" }) }];
}));

export const Areas = memo(function Areas({ s, map, home, project, kinds, vision, open }: { s: Shop; map: Atlas; home: string; project: string; kinds: KindDef[]; /** фраза «Направления»: на телефоне она стоит на карте */ vision?: string; /** область, в которую вошли */ open?: Area }) {
  const wide = useWide(), urlOf = usePages(project), { areas, rest } = map, line = (id: string, title: string, { done, open: o }: Pick<Area, "done" | "open">) => ({ id, title, done, open: o });
  const places = useMemo(() => areas.map((a): Place => ({ path: a.path, title: a.title, about: a.about, goal: a.aim?.aim.say, owner: wide ? a.owner : a.owner?.split(":")[0], gives: a.gives, stuck: a.open.some((x) => x.fate === "stuck"), scene: urlOf(a.page), href: areaPath(project, a.path) })), [areas, urlOf, project, wide]);
  const all = line("all", "Весь проект", { done: [...areas, rest].flatMap((a) => a.done), open: [...areas, rest].flatMap((a) => a.open) }), most = Math.max(1, all.done.filter((x) => x.at! > s.now - DAY).length), same = { s, most, home, whole: true, slim: true };
  /** Что в руках, чего ждут и что сделано за сутки — у каждой области; ведут к её тикетам. */
  const facts = (p: Place): ReactNode => {
    const a = areas.find((x) => x.path === p.path)!, day = a.done.filter((x) => x.at! > s.now - DAY), out = day.filter((x) => isOut(x, s)).length, to = (c: string, n: number, word: string, q: Record<string, string>) => n > 0 && <Link key={word} className={c} to={`${home}/boards?${new URLSearchParams({ a: a.path, ...q })}`}><b>{n}</b> {word}</Link>;
    const is = (f: Fate, one: string, many = one) => { const n = a.open.filter((x) => x.fate === f).length; return to(f, n, plural(n, one, many, many), { p: f }); };
    const made = (n: number, word: string, q: Record<string, string>) => n > 0 && <Link to={`${home}/boards?${new URLSearchParams({ a: a.path, p: "done", ...q })}`}>{word}<b>{n}</b></Link>;
    return <><span className="ar-n">{is("work", "в работе")}{is("stuck", "стоит", "стоят")}{is("wait", "ждёт", "ждут")}{is("free", "не взят", "не взяты")}</span>{/* выложенное в «за сутки» не входит: те же два числа, что у всего проекта */}{day.length > 0 && <span className="ar-n day">за сутки:{made(day.length - out, "", s.prod === undefined ? {} : { d: "made" })}{made(out, "в проде ", { d: "live" })}</span>}</>;
  };
  // сцены нет — внутрь не приблизиться: записи карточками
  if (open && !open.page) return <div className="road"><Region p={places.find((p) => p.path === open.path)!} places={places} back={home} names={namesOf(open, map, project)}><Gallery docs={open.feats.map((f) => f.doc)} kinds={kinds} project={project} urlOf={urlOf} /></Region></div>;
  return (
    <div className={`road areas${s.prod === undefined ? "" : " has-live"}`} aria-label="Карта проекта">
      {!open && <Head prod={s.prod} day say={areas.some((a) => a.feats.some((f) => f.use)) && <Link to={docsPath(project, "page/use")}>чем пользуются</Link>} />}
      {!open && <Row l={all} {...same} />}
      <Field places={places} open={open?.path} wide={wide} say={wide ? undefined : vision} facts={facts} names={open && namesOf(open, map, project)} back={home} />
      {!open && rest.open.length > 0 && <Row l={line("rest", "Вне областей", rest)} {...same} area={REST} />}
    </div>
  );
});

/** Колонка области: сказать о ней, куда она идёт — одобренной схемой, и работа над ней по порядку. */
export function AreaSide({ a, s, project, to }: { a: Area; s: Shop; project: string; /** корневая сессия */ to?: string }) {
  const urlOf = usePages(project), at = `at/${a.path}`, drawn = ({ aim, page }: Plan) => <Scheme key={aim.doc} aim={aim} project={project} url={urlOf(page)} />;
  return (
    <div className="ar-side">
      <Say project={s.boards.length ? project : undefined} to={to} at={`${project}/${at}`} ask={`Сказать о «${a.title}»`} head={`${a.title} · ${at}`} about={at} />
      {a.aim && <Part title="Куда идём">{drawn(a.aim)}</Part>}
      {workIn(a, s.now).map(([word, list, p]) => list.length > 0 && <Part key={word} title={word}><TicketsSlim list={list} s={s} to={`${shopPath(project, "boards")}?${new URLSearchParams({ a: a.path, ...(p && { p }) })}`} /></Part>)}
      {a.soon.length > 0 && <Part title="Будет">{a.soon.map(drawn)}</Part>}
    </div>
  );
}
