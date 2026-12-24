// Карта — весь экран проекта: слева лист, справа разговор с корневой сессией. Лист рисует сессия: рамка сайта записей показывает его целиком, приближает и говорит, куда ведёт
// нажатое. Здесь — где мы (цепочка листов в адресе), живые числа с досок, слово о листе корневой сессии и дорога наверх.
import { useComputedColorScheme } from "@mantine/core";
import { docsSite, type WorkshopDef } from "@sb/protocol";
import { IconArrowLeft, IconArrowUpRight, IconFileText, IconMessageCircle, IconTarget, IconX } from "@tabler/icons-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Failed, useWide } from "../../common.tsx";
import { isAbove, isPlace, leafOf, mapPath, stepsOf, stepTo } from "../../lib/map.ts";
import { usePages } from "../../lib/thumb.ts";
import { Chat, docsPath } from "../../session/index.ts";
import { useFleet } from "../../store/fleet.ts";
import { useNotes } from "../docs/chat.tsx";
import { usePage } from "../docs/doc.tsx";
import { heard, openOut, pathUp, sayTo, useStill } from "../docs/shared.tsx";
import type { Item } from "./model.ts";
import type { Atlas } from "./useMap.ts";

/** Три счёта — из тех же стопок, что у досок: в работе; ждёт, в том числе рук; стоит. */
const countOf = (list: Item[]) => { const n = (...f: string[]) => list.filter((x) => f.includes(x.fate)).length; return { work: n("work"), wait: n("wait", "free"), bad: n("stuck") }; };
/** Что говорит рамка: готова; лист показан, такого нет (title: null) или не прочёлся; открыть другой; выбран элемент; комментарий написан. */
type Said = { sb?: string; page?: string; name?: string; title?: string | null; error?: string; to?: string; href?: string; text?: string; id?: number } | null;

export function MapView({ map, def, project, root, name }: { map: Atlas; def: WorkshopDef; project: string; root?: string; name: string }) {
  const wide = useWide(), go = useNavigate(), [q] = useSearchParams(), chain = q.get("at") ?? "", { place, page: rec, sheet = "" } = leafOf(chain), top = def.map!, urlOf = usePages(project), { docs } = map;
  const homeOf = (at: string) => docs.find((d) => !d.shared && d.place === at && isPlace(d)), doc = rec ? docs.find((d) => d.id === rec) : homeOf(place || top), page = doc?.page ?? undefined, src = urlOf(homeOf(top)?.page ?? page);
  const frame = useRef<HTMLIFrameElement>(null), [ready, setReady] = useState(0), [shown, show] = useState<{ chain: string; title?: string; error?: string }>(), [picked, pick] = useState(""), [talk, open] = useState(false), now = shown?.chain === chain ? shown : undefined;
  const dark = useComputedColorScheme("light", { getInitialValueInEffect: false }) === "dark";
  // страница корня встала, а слова «готова» нет: вместо неё ответ сайта об отказе или разметка без панели. round — открыть её заново
  const [round, again] = useState(0), [loaded, load] = useState(-1), lost = loaded === round && !ready;
  const { bind, tell } = usePage(), version = useStill(frame, chain, `${doc?.hash} ${doc?.drawn}`), titles = new Map(def.places.map((p) => [p.path, p.title])), pathOf = (at: string) => pathUp(at).map((p) => titles.get(p) ?? p).join(" / ") || name;
  const { wrote, unsent, take } = useNotes(docs.length ? docsSite(project) : null, root, docs, pathOf, tell);
  const said = useEffectEvent((m: NonNullable<Said>) => {
    if (m.sb === "ready") setReady((n) => n + 1);
    // выше корня идти некуда: тот же адрес лёг бы в историю второй раз, и «Назад» стояла бы на месте
    else if (m.sb === "to" && m.to) { const to = stepTo(chain, m.to, top); if (to !== chain) go(mapPath(project, to)); }
    else if (m.sb === "to" && m.href) openOut(m.href);
    else if (m.sb === "on") pick(m.text ?? "");
    else if (m.sb === "note" && m.id) wrote(m.id);
    // ответ о прежнем листе опоздал
    else if (m.sb !== "shown" || m.page !== page || (m.name ?? "") !== sheet) return;
    else if (m.title === null && !m.error && doc && chain) go(docsPath(project, `page/${doc.id}`), { replace: true });
    else show({ chain, title: m.title ?? undefined, error: m.error });
  });
  useEffect(() => {
    const on = (e: MessageEvent) => { const m: Said = heard(frame.current, e); if (m) said(m); };
    addEventListener("message", on);
    bind((m) => sayTo(frame.current, m));
    return () => { removeEventListener("message", on); bind(null); };
  }, [bind]);
  // записи не нарисовано ничего — она сама в «Документах»
  useEffect(() => { if (rec && !page) go(docsPath(project, `page/${rec}`), { replace: true }); }, [rec, page, project, go]);
  const was = useRef(chain), leaf = useEffectEvent(() => {
    const back = isAbove(chain, was.current);
    was.current = chain;
    pick("");
    tell({ sb: "sheet", page, name: sheet, ...(back && { back }) });
  });
  useEffect(() => { if (ready && page) leaf(); }, [ready, page, chain, version]);
  const of = useMemo(() => Object.fromEntries([
    [`at/${top}`, countOf([...map.areas.flatMap((a) => a.open), ...map.rest])],
    ...map.areas.flatMap((a) => [[`at/${a.path}`, { ...countOf(a.open), goal: a.aim, owner: a.owner, nobody: !a.owner }], ...a.feats.map((f) => [`page/${f.id}`, countOf(a.open.filter((x) => map.at(x).feat === f.id))])]),
  ]), [map, top]);
  useEffect(() => { if (ready) tell({ sb: "dark", on: dark }); }, [ready, dark, tell]);
  const self = rec ? `page/${rec}` : `at/${place || top}`;
  useEffect(() => { if (ready) tell({ sb: "live", self, of }); }, [ready, self, of, chain, tell]);

  const steps = stepsOf(chain).flatMap((s) => (s[0] === "." ? docs.find((d) => d.id === s.slice(1))?.title ?? s.slice(1) : s[0] === "~" ? [] : titles.get(s) ?? s)).filter(Boolean), title = now?.title ?? (sheet ? "" : steps.at(-1) ?? name), none = !rec && (!page || (!!now && !now.title && !now.error));
  const words = [...(steps.length ? steps : [name]), ...(sheet && title ? [title] : []), ...(picked ? [picked] : [])], addr = chain ? `${self}${sheet && `#${sheet}`}` : undefined, head = `[Карта: ${words.join(" › ")}${addr ? ` · ${addr}` : ""}]`;
  const live = useFleet((f) => !!root && !!f.sessions[root]);
  const chat = live && root && <Chat callsign={root} slot={{
    wrap: (t) => (t.startsWith("/") ? t : `${head}\n${t}`),
    more: wide ? <Link to={`/work/${root}`} className="mv-full" aria-label="Весь разговор" title="Весь разговор"><IconArrowUpRight size={18} stroke={1.6} /></Link> : <button type="button" className="mv-full" aria-label="Закрыть" onClick={() => open(false)}><IconX size={18} /></button>,
    top: <div className="mv-here" data-about={addr}><IconTarget size={15} stroke={1.9} /><span className="trunc">{words.join(" › ")}</span></div>,
  }} />;
  return (
    <div className="mv">
      <section className="mv-map" aria-label="Карта проекта">
        <header className="mv-top">
          {chain && <Link to={mapPath(project, stepTo(chain, "up", top))} className="mv-back" aria-label="Выше"><IconArrowLeft size={18} stroke={2} /></Link>}
          <h2 className="trunc">{title}</h2>
          {root && doc && unsent(doc.id) && <button type="button" className="linkbtn" onClick={take}>Отправить комментарий</button>}
          {doc && <Link to={docsPath(project, `page/${doc.id}`)} className="mv-doc" aria-label="Запись целиком" title="Запись целиком"><IconFileText size={17} stroke={1.8} /></Link>}
          {!wide && live && <button type="button" className="mv-doc" aria-label="Сказать" onClick={() => open(true)}><IconMessageCircle size={18} stroke={1.8} /></button>}
        </header>
        <div className="mv-leaf">
          {/* спрятана, но на своём месте: у рамки без размеров лист мерить нечем, и показанная потом осталась бы пустой */}
          {src && <iframe key={round} ref={frame} name="sb-map" title={title} src={src} onLoad={() => load(round)} style={none || lost ? { visibility: "hidden" } : undefined} />}
          {now?.error && <div className="mv-bad"><Failed error={now.error} say={now.error} retry={() => setReady((n) => n + 1)} /></div>}
          {lost && !none && <div className="mv-bad"><Failed error="no_map" say="страница карты не открылась" retry={() => again((n) => n + 1)} /></div>}
          {none && <p className="mv-none">Здесь ещё ничего не нарисовано</p>}
        </div>
      </section>
      {wide ? chat && <aside className="mv-chat" aria-label="Разговор о карте">{chat}</aside> : talk && <aside className="mv-chat up" aria-label="Разговор о карте">{chat}</aside>}
    </div>
  );
}
