// Карта — весь экран проекта: слева поле на три уровня (проект, область, ход части), справа разговор с корневой сессией. Она знает место, которое открыто: оно уходит
// первой строкой слова человека и меняется с приближением. Дела, доски и записи — на своих разделах.
import { shopPath } from "@sb/protocol";
import { IconArrowLeft, IconArrowUpRight, IconFileText, IconMessageCircle, IconTarget, IconX } from "@tabler/icons-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { useWide } from "../../common.tsx";
import { areaPath } from "../../lib/map.ts";
import { usePages } from "../../lib/thumb.ts";
import { Chat, docsPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { Field, type Named, type Place } from "../atlas/Field.tsx";
import { runsOf } from "../atlas/flow.ts";
import { type Marks, Signs } from "../atlas/Signs.tsx";
import { useText } from "../docs/book.ts";
import type { Item } from "./model.ts";
import { type Area, type Atlas, trips } from "./useMap.ts";

/** Три счёта — из тех же стопок, что у досок: в работе; ждёт, в том числе рук; стоит. */
const countOf = (list: Item[]): Pick<Marks, "work" | "wait" | "bad"> => { const n = (...f: string[]) => list.filter((x) => f.includes(x.fate)).length; return { work: n("work"), wait: n("wait", "free"), bad: n("stuck") }; };
const FATE = { work: "work", wait: "wait", bad: "stuck" };

export function MapView({ map, project, root, name }: { map: Atlas; project: string; root?: string; name: string }) {
  const wide = useWide(), urlOf = usePages(project), [q] = useSearchParams(), home = shopPath(project), { areas } = map, area = areas.find((a) => a.path === q.get("at")), feat = area?.feats.find((f) => f.id === q.get("part")), [step, setStep] = useState<{ of: string; key: string }>(), [talk, open] = useState(false);
  const boards = (a: Area) => (what: keyof typeof FATE) => `${home}/boards?${new URLSearchParams({ a: a.path, p: FATE[what] })}`, marksOf = (a: Area): Marks => ({ ...countOf(a.open), goal: a.aim?.aim.say, owner: a.owner ?? null, ...(wide && { to: boards(a) }) });
  const partPath = (a: Area, id: string) => `${areaPath(project, a.path)}&${new URLSearchParams({ part: id })}`;
  const places = useMemo(() => areas.map((a): Place => ({ path: a.path, title: a.title, about: a.about, gives: a.gives, marks: marksOf(a), scene: urlOf(a.page), href: areaPath(project, a.path) })), [areas, urlOf, project, wide]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = useMemo(() => area && new Map(area.feats.map((f): [string, Named] => { const own = area.open.filter((x) => map.at(x).feat === f.id), m = countOf(own), trip = trips(f) ? f.use!.stuck : 0; return [f.id, { title: f.doc.title, href: partPath(area, f.id), marks: { ...m, bad: m.bad + Number(trip > 0), why: trip ? `люди спотыкаются: ${trip}` : undefined } }]; })), [area, map, project]); // eslint-disable-line react-hooks/exhaustive-deps
  const back = feat ? areaPath(project, area!.path) : home, here = [area?.title, feat?.doc.title].filter(Boolean) as string[], marks: Marks = feat ? names!.get(feat.id)!.marks : area ? marksOf(area) : countOf([...areas, map.rest].flatMap((a) => a.open));
  const text = useText({ urlOf: (p) => urlOf(p) }, feat?.doc ?? { ...areas[0].feats[0].doc, page: null }), runs = useMemo(() => (feat && text.data !== undefined ? runsOf(text.data, feat.doc.title) : undefined), [feat, text.data]);
  const key = feat && step?.of === feat.id ? step.key : undefined, said = key && runs ? (() => { const [i, id] = key.split(" "), r = runs[Number(i)]; return r && (({ lines, tip }) => ({ step: lines.map((l) => l.t).join(" "), tip }))(r.steps.find((x) => x.id === id) ?? { lines: [], tip: undefined }); })() : undefined;
  const words = [...(here.length ? here : [name]), ...(said?.step ? [said.step] : [])], addr = feat ? `page/${feat.id}` : area ? `at/${area.path}` : undefined, head = `[Карта: ${words.join(" › ")}${addr ? ` · ${addr}` : ""}]`;
  const live = useFleet((f) => !!root && !!f.sessions[root]);
  const chat = live && root && <Chat callsign={root} slot={{
    wrap: (t) => (t.startsWith("/") ? t : `${head}\n${t}`),
    more: wide ? <Link to={`/work/${root}`} className="mv-full" aria-label="Весь разговор" title="Весь разговор"><IconArrowUpRight size={18} stroke={1.6} /></Link> : <button type="button" className="mv-full" aria-label="Закрыть" onClick={() => open(false)}><IconX size={18} /></button>,
    top: <div className="mv-here" data-about={addr}><IconTarget size={15} stroke={1.9} /><span className="trunc">{words.join(" › ")}</span></div>,
  }} />;
  return (
    <div className="mv">
      <section className="mv-map" aria-label="Карта проекта">
        <Field places={places} open={area?.page ? area.path : undefined} part={feat?.id} wide={wide} names={names} runs={runs} step={key} onStep={(k) => setStep(k && feat ? { of: feat.id, key: k } : undefined)} back={back} />
        {(wide || area) && <header className={`mv-top${area ? "" : " far"}`}>{area && <Link to={back} className="mv-back" aria-label="Выше"><IconArrowLeft size={18} stroke={2} /></Link>}{here.length > 0 && <h2>{here.at(-1)}</h2>}<Signs m={marks} />{feat && <Link to={docsPath(project, `page/${feat.id}`)} className="mv-doc" aria-label="Запись целиком"><IconFileText size={17} stroke={1.8} /></Link>}</header>}
        {feat && runs?.length === 0 && <p className="mv-none">Хода у этой части ещё нет</p>}
      </section>
      {wide ? <aside className="mv-chat" aria-label="Разговор о карте">{chat}</aside> : <><div className="mv-foot"><p>{said?.tip ?? ""}</p>{!area && <Signs m={marks} />}{live && <button type="button" className="mv-say" onClick={() => open(true)}><IconMessageCircle size={18} stroke={1.8} /><span className="trunc">{here.at(-1) ?? name}</span></button>}</div>{talk && <aside className="mv-chat up" aria-label="Разговор о карте">{chat}</aside>}</>}
    </div>
  );
}
