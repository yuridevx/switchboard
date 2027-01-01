// Проект на Верфи: под общей шапкой — карта со словами целей, цели и «Устройство»; «Документы» — свой экран. Чтения на весь экран одни (useYard).
import { type Dictionary, memoryBook, type Project } from "@sb/protocol";
import { useMemo } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Failed, useCall } from "../../common.tsx";
import { mapPath } from "../../lib/map.ts";
import { YardHead } from "../shop/Head.tsx";
import { MapView } from "../shop/MapView.tsx";
import { usePlace } from "../shop/usePlace.ts";
import { Asked, Goals, Num } from "./Goals.tsx";
import { marksBy, marksOf, onMap, seatOf } from "./marks.ts";
import { type Goal, numberWord } from "./model.ts";
import { Rules } from "./Rules.tsx";
import { goalPath, useWords, useYard, type YardOn } from "./useYard.ts";
import "../shop/shop.css";
import "./yard.css";

export function Yard({ project, own, tab, words }: { project: string; own: Project; tab: string; words: Dictionary }) {
  const { on, root, error, retry } = useYard(own, words.map !== undefined), atMap = !tab && words.map !== undefined, place = usePlace(tab, !!on);
  const body = () => {
    if (atMap) return <YardMap project={project} own={own} words={words} on={on} root={root} />;
    if (error) return <Failed error={error} retry={retry} />;
    if (!on) return <div className="sh-wait" />;
    return tab === "setup" ? <Rules on={on} /> : <Goals on={on} map={words.map} />;
  };
  return (
    <div className={atMap ? "mv-out" : "scroll"} {...place}>
      <div>
        <div className={atMap ? "shop mv-page" : "page shop"}>
          <YardHead project={project} tab={tab} map={words.map !== undefined} />
          {body()}
        </div>
      </div>
    </div>
  );
}

/** Цель открытого места — на свободном месте заголовка листа: карте она не стоит ничего. full — слова ведущей видны и на телефоне. */
function Here({ on, g, full }: { on: YardOn; g: Goal; full: boolean }) {
  const words = useWords(on, g);
  return <Link to={goalPath(on, g.tag)} className={`gl-here ${g.state}${full ? " full" : ""}`}><Num g={g} /><span className="gl-talk">{words}</span></Link>;
}
function YardMap({ project, own, words, on, root }: { project: string; own: Project; words: Dictionary; /** цели ещё читаются — листы видны и без них */ on?: YardOn; root?: string }) {
  const book = useCall(memoryBook, { project }), [q] = useSearchParams(), go = useNavigate(), top = words.map!, chain = q.get("at") ?? "", y = on?.y;
  // выбранная цель живёт в адресе: «Назад» возвращает прежний вид карты
  const by = chain ? undefined : y?.of.get(q.get("by") ?? ""), here = by ?? y?.goals.find((g) => (chain ? g.place === chain : !g.up));
  const of = useMemo(() => (!y ? {} : by ? marksBy(y, top, by) : marksOf(y, top, chain)), [y, top, by, chain]), asks = y ? (here && (by || chain) ? y.asks.filter((a) => a.tag === here.tag) : y.asks) : [];
  if (book.error) return <Failed error={book.error} retry={() => void book.refetch()} />;
  if (!book.data) return <div className="sh-wait" />;
  const press = (tag: string) => { const g = y?.of.get(tag); if (on && g) void go(g !== by && onMap(g) ? `${mapPath(project)}?by=${encodeURIComponent(tag)}` : goalPath(on, tag)); };
  return <MapView docs={book.data.docs} top={top} places={words.places} of={of} project={project} root={root} name={own.name} onBy={press}
    over={on && asks[0] && <Asked key={asks[0].question} on={on} a={asks[0]} more={asks.length - 1} here={!!(by || chain)} />} here={on && here && (numberWord(here) || here.lead || here.own.length > 0) && <Here on={on} g={here} full={!!by} />}
    by={by && { title: by.title, back: mapPath(project, by.place && seatOf(by.place, top).leaf), words: `${by.title}: ${by.holds.length && !by.number ? "кого держит" : "что держит"}` }} />;
}
