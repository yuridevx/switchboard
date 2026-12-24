// Карта — весь экран проекта: слева поле: проект, область и листы любой глубины, справа разговор с корневой сессией. Она знает место, которое открыто: оно уходит
// первой строкой слова человека и меняется с приближением. Дела, доски и записи — на своих разделах.
import { shopPath } from "@sb/protocol";
import { IconArrowLeft, IconArrowUpRight, IconFileText, IconMessageCircle, IconTarget, IconX } from "@tabler/icons-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Failed, useWide } from "../../common.tsx";
import { areaPath } from "../../lib/map.ts";
import { usePages } from "../../lib/thumb.ts";
import { Chat, docsPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { Field, type Leaf, type Named, type Picked, type Place } from "../atlas/Field.tsx";
import { runsOf } from "../atlas/flow.ts";
import { type Thing, useScene } from "../atlas/scene.ts";
import { type Marks, Signs } from "../atlas/Signs.tsx";
import { useText } from "../docs/book.ts";
import type { Item } from "./model.ts";
import { type Area, type Atlas, trips } from "./useMap.ts";

/** Три счёта — из тех же стопок, что у досок: в работе; ждёт, в том числе рук; стоит. */
const countOf = (list: Item[]): Pick<Marks, "work" | "wait" | "bad"> => { const n = (...f: string[]) => list.filter((x) => f.includes(x.fate)).length; return { work: n("work"), wait: n("wait", "free"), bad: n("stuck") }; };
/** Отбор досок под каждым счётом: открывается ровно столько, сколько обещано. */
const FATE = { work: "work", wait: "wait free", bad: "stuck" };

export function MapView({ map, project, root, name }: { map: Atlas; project: string; root?: string; name: string }) {
  const wide = useWide(), urlOf = usePages(project), [q] = useSearchParams(), home = shopPath(project), { areas } = map, area = areas.find((a) => a.path === q.get("at")), // путь от области: записи через точку, раздел записи через «~»; нет такой записи в области — путь пуст
    path = (q.get("in") ?? "").match(/[.~]?[\w-]+/g) ?? [], feat = area?.feats.find((f) => f.id === path[0]), [sel, pick] = useState<Picked>(), [talk, open] = useState(false);
  const boards = (a: Area) => (what: keyof typeof FATE) => `${home}/boards?${new URLSearchParams({ a: a.path, p: FATE[what] })}`, marksOf = (a: Area): Marks => ({ ...countOf(a.open), goal: a.aim, owner: a.owner ?? null, ...(wide && { to: boards(a) }) });
  const pathTo = (a: Area, list: string[]) => `${areaPath(project, a.path)}${list.length ? `&${new URLSearchParams({ in: list.join("") })}` : ""}`;
  const places = useMemo(() => areas.map((a): Place => ({ path: a.path, title: a.title, about: a.about, gives: a.gives, marks: marksOf(a), scene: urlOf(a.page), href: areaPath(project, a.path) })), [areas, urlOf, project, wide]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => area && new Map(area.feats.map((f): [string, Named] => { const own = area.open.filter((x) => map.at(x).feat === f.id), m = countOf(own), trip = trips(f) ? f.use!.stuck : 0; return [f.id, { title: f.doc.title, href: pathTo(area, [f.id]), marks: { ...m, bad: m.bad + Number(trip > 0), why: trip ? `люди спотыкаются: ${trip}` : undefined } }]; })), [area, map, project]); // eslint-disable-line react-hooks/exhaustive-deps
  // лист в конце пути: запись, а с «~» — её раздел; рисунок старше хода — если он есть, агент решил, что так понятнее
  const last = path.findLastIndex((t) => !t.startsWith("~")), rec = feat && map.feats.get(path[last].replace(".", "")), section = path.slice(last + 1).at(-1)?.slice(1), page = rec && urlOf(rec.doc.page), drawn = useScene(page, section);
  const text = useText({ urlOf }, rec?.doc), runs = useMemo(() => (!rec ? undefined : !rec.doc.page ? [] : text.data !== undefined ? runsOf(text.data, section) : undefined), [rec, text.data, section]);
  /** Куда ведёт предмет или шаг открытого листа. */
  const deeper = (to?: string) => (!to || !area ? undefined : to.startsWith("#") ? pathTo(area, [...path, `~${to.slice(1)}`]) : map.feats.has(to.replace(/^page\//, "")) ? pathTo(area, [...path, `.${to.replace(/^page\//, "")}`]) : undefined);
  const leaf = useMemo((): Leaf | undefined => (rec && (drawn || (drawn === null && runs)) ? { key: path.join(""), scene: drawn ?? undefined, runs: drawn ? undefined : runs, hrefOf: deeper } : undefined), [rec, drawn, runs, path.join("")]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = useCallback((t: Thing): Named | undefined => { const own = !leaf ? names?.get(t.id) : undefined, f = map.feats.get(t.id); return own ?? (leaf ? { title: f?.doc.title ?? t.title ?? t.id, href: deeper(t.to) } : f && { title: f.doc.title }); }, [leaf, names, map]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Части, которых на рисунке области нет: по нему к ним не попасть. */
  const pic = useScene(area && urlOf(area.page)), bare = pic && !feat ? area!.feats.filter((f) => !pic.things.some((t) => t.id === f.id)) : [];
  const title = section ? drawn?.title ?? runs?.[0]?.title : undefined, up = path.slice(0, -1), back = area && path.length ? pathTo(area, up) : home;
  const here = [area?.title, ...path.slice(0, last + 1).filter((t) => !t.startsWith("~")).map((t) => map.feats.get(t.replace(".", ""))?.doc.title), title].filter(Boolean) as string[], marks: Marks | undefined = section ? undefined : rec ? names?.get(rec.id)?.marks : area ? marksOf(area) : countOf([...areas.flatMap((a) => a.open), ...map.rest]);
  const words = [...(here.length || sel ? here : [name]), ...(sel ? [sel.title] : [])], addr = rec ? `page/${rec.id}${section ? `#${section}` : ""}` : area ? `at/${area.path}` : undefined, head = `[Карта: ${words.join(" › ")}${addr ? ` · ${addr}` : ""}]`;
  const live = useFleet((f) => !!root && !!f.sessions[root]);
  const chat = live && root && <Chat callsign={root} slot={{
    wrap: (t) => (t.startsWith("/") ? t : `${head}\n${t}`),
    more: wide ? <Link to={`/work/${root}`} className="mv-full" aria-label="Весь разговор" title="Весь разговор"><IconArrowUpRight size={18} stroke={1.6} /></Link> : <button type="button" className="mv-full" aria-label="Закрыть" onClick={() => open(false)}><IconX size={18} /></button>,
    top: <div className="mv-here" data-about={addr}><IconTarget size={15} stroke={1.9} /><span className="trunc">{words.join(" › ")}</span></div>,
  }} />;
  return (
    <div className="mv">
      <section className="mv-map" aria-label="Карта проекта">
        <Field places={places} open={area?.path} part={feat?.id} leaf={leaf} wide={wide} nameOf={nameOf} order={area?.feats.map((f) => f.id) ?? []} sel={sel} onPick={pick} back={back} />
        {(wide || area) && <header className={`mv-top${area ? "" : " mv-low"}`}>{area && <Link to={back} className="mv-back" aria-label="Выше"><IconArrowLeft size={18} stroke={2} /></Link>}{here.length > 0 && <h2>{here.at(-1)}</h2>}{marks && <Signs m={marks} />}{rec && <Link to={docsPath(project, `page/${rec.id}`)} className="mv-doc" aria-label="Запись целиком"><IconFileText size={17} stroke={1.8} /></Link>}</header>}
        {bare.length > 0 && <p className="mv-bare">ещё не нарисовано: {bare.map((f) => <Link key={f.id} to={pathTo(area!, [f.id])}>{f.doc.title}</Link>)}</p>}
        {drawn === null && text.error && <Failed error={text.error} retry={() => void text.refetch()} />}
        {(!areas.length || area?.feats.length === 0 || leaf?.runs?.length === 0) && <p className="mv-none">Здесь ещё ничего не нарисовано</p>}
      </section>
      {wide ? chat && <aside className="mv-chat" aria-label="Разговор о карте">{chat}</aside> : <><div className="mv-foot"><p>{sel?.say}</p>{!area && !sel && marks && <Signs m={marks} />}{live && <button type="button" className="mv-say" onClick={() => open(true)}><IconMessageCircle size={18} stroke={1.8} /><span className="trunc">{words.at(-1)}</span></button>}</div>{talk && <aside className="mv-chat up" aria-label="Разговор о карте">{chat}</aside>}</>}
    </div>
  );
}
