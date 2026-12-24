// Полотно карты: издали области рисунками, рядом слова; навели — видны её пути. Нажали или развели пальцы — рисунок вырастает во всю карту.
// О тикетах, записях и адресах полотно не знает: слова о работе и ссылки ему отдаёт экран.
import { useComputedColorScheme } from "@mantine/core";
import { IconAlertTriangle, IconArrowLeft, IconChevronLeft, IconChevronRight, IconUser, IconUserOff } from "@tabler/icons-react";
import { type CSSProperties, type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState, ViewTransition } from "react";
import { Link, useNavigate } from "react-router";
import { usePinch } from "./pinch.ts";
import { H, useScene, W } from "./scene.ts";
import "./atlas.css";

export type Place = { path: string; title: string; about?: string; /** куда идёт */ goal?: string; /** кто отвечает — имя роли */ owner?: string; /** в ней что-то стоит: отвечать некому — беда */ stuck?: boolean; /** адрес страницы со сценой */ scene?: string; /** кому и что даёт */ gives: Array<{ to: string; text: string }>; /** её адрес на карте */ href: string };
/** Предмет сцены словами: имя, куда ведёт, что с ним сейчас — и словом под именем. */
export type Named = { title: string; href: string; state?: "work" | "stuck"; word?: string; /** люди на нём спотыкаются: сколько раз — словом */ trip?: string };
type Tie = { from: string; to: string; text: string };

/** Рисунок области на карте и её сцена — одно: он вырастает в сцену и сходит обратно. n — которая она на карте. */
const Grows = ({ n, children }: { n: number; children: ReactNode }) => <ViewTransition name={`at-${n}`} share="at-grows" default="none">{children}</ViewTransition>;

const useDark = () => useComputedColorScheme("light") === "dark";
const Owner = ({ of: p }: { of: Place }) => { const of = p.owner; return <span className={`at-who${of ? "" : p.stuck ? " none alone" : " none"}`} title="Кто отвечает">{of ? <IconUser size={14} stroke={2.4} /> : <IconUserOff size={14} stroke={2} />}{of ?? "никто"}</span>; };

function Cell({ p, n, pics, children, ties }: { p: Place; n: number; pics: boolean; children?: ReactNode; /** путь к выбранной области, словами; пусто — его нет; никакая не выбрана или это она — не сказано */ ties?: string[] }) {
  const scene = useScene(p.scene), dark = useDark();
  return (
    <article className={`at-cell${ties && !ties.length ? " dim" : ""}`} data-place={p.path}>
      {pics && <Grows n={n}><div className="at-pic">{scene ? <img src={scene.paint(dark, false)} alt="" /> : <i />}</div></Grows>}
      <div className="at-say">{/* ссылка — вся карточка, числа поверх неё ведут к своим тикетам */}<Link to={p.href} className="at-name">{p.title}</Link>{children}<Owner of={p} /></div>
      {(p.goal || p.about) && <p className="at-what">{p.goal ? <i className="at-goal">цель: {p.goal}</i> : <i>{p.about}</i>}{!!ties?.length && <span>{ties.join(" ")}</span>}</p>}
    </article>
  );
}

type Box = { cell: DOMRect; pic: DOMRect };
/** Половина просвета между колонками и между рядами (atlas.css): по нему и идут пути — ни одного слова они не пересекают. */
const SIDE = 8, ROW = 8;
/** Путь от рисунка к рисунку: из левого края — в просвет слева от колонки, по просвету между рядами, вниз или вверх к другой колонке и в её рисунок. lane — своя
 *  дорожка тем, что выходят, и тем, что входят. */
function wayOf(a: Box, b: Box, o: DOMRect, lane: number): string {
  const x = a.cell.x - SIDE + lane, to = b.cell.x - SIDE + lane, from = a.pic.y + a.pic.height * 0.4, end = b.pic.y + b.pic.height * 0.6, row = b.cell.y < a.cell.y - 1 ? b.cell.bottom + ROW + lane : b.cell.y - ROW + lane;
  const at = (l: number[][]) => l.map(([px, py]) => `${Math.round(px - o.x)} ${Math.round(py - o.y)}`).join("L");
  return `M${at([[a.pic.x, from], [x, from], ...(Math.abs(x - to) < 2 ? [] : [[x, row], [to, row]]), [to, end], [b.pic.x, end]])}`;
}
/** Пути выбранной области: что она даёт и что берёт. */
function Ways({ on, ties, box }: { on: string; ties: Tie[]; box: RefObject<HTMLDivElement | null> }) {
  const [ways, set] = useState<string[]>([]);
  useLayoutEffect(() => {
    const o = box.current!.getBoundingClientRect(), at = (path: string): Box => { const cell = box.current!.querySelector(`[data-place="${CSS.escape(path)}"]`)!; return { cell: cell.getBoundingClientRect(), pic: (cell.querySelector(".at-pic") ?? cell.querySelector(".at-name")!).getBoundingClientRect() }; };
    set(ties.map((t) => wayOf(at(t.from), at(t.to), o, t.from === on ? -2.5 : 2.5)));
  }, [on, ties, box]);
  return <svg className="at-ways" aria-hidden><defs><marker id="at-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 1L9 5L0 9Z" /></marker></defs>{ways.map((d) => <path key={d} d={d} markerEnd="url(#at-tip)" />)}</svg>;
}

/** Общий вид. Порядок областей — словаря, сверху слева; новую вписывают в конец, и прежние не сдвигаются. say — фраза проекта: своей строкой над ними. Пути видны
 *  у области под мышью или в фокусе; на узком (не wide) их нет: связи — словами в самой области. */
export function Canvas({ places, wide, pics, say, facts }: { places: Place[]; wide: boolean; /** сцена есть хоть у одной; нет ни у одной — карточки из слов: ряд пустых кругов читали бы поломкой */ pics: boolean; say?: ReactNode; /** слова о работе области */ facts: (p: Place) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), go = useNavigate(), [on, pick] = useState<string>();
  const ties = useMemo(() => (on ? places.flatMap((p) => p.gives.flatMap((g): Tie[] => (p.path === on || g.to === on ? [{ from: p.path, to: g.to, text: g.text }] : []))).filter((t) => places.some((p) => p.path === t.to)) : []), [on, places]);
  const look = ({ target }: { target: EventTarget }) => { const cell = (target as Element).closest<HTMLElement>(".at-cell"); if (wide && cell) pick(cell.dataset.place); };
  usePinch(box, (into) => { const cell = into?.closest<HTMLElement>(".at-cell"), p = places.find((x) => x.path === cell?.dataset.place); if (p) void go(p.href); });
  return (
    <div className={`at-map${pics ? "" : " bare"}`} ref={box} onPointerOver={look} onPointerLeave={() => pick(undefined)} onFocus={look} onBlur={() => pick(undefined)}>
      {say && <p className="at-vision">{say}</p>}
      {places.map((p, i) => <Cell key={p.path} p={p} n={i} pics={pics} ties={on && on !== p.path ? ties.flatMap((t) => (t.from === p.path || t.to === p.path ? [t.text] : [])) : undefined}>{facts(p)}</Cell>)}
      {on && <Ways on={on} ties={ties} box={box} />}
    </div>
  );
}

/** Ширина имени под предметом — сколько до соседа той же высоты, но не меньше этого: сцена на узком экране шире его и листается пальцем. */
const WORD = 86;
/** Область: сцена во всю карту. Обход ведёт от предмета к предмету и говорит, что каждый значит. */
export function Region({ p, places, back, names, children }: { p: Place; places: Place[]; back: string; names: Map<string, Named>; /** что стоит вместо сцены, пока её не нарисовали */ children?: ReactNode }) {
  const scene = useScene(p.scene), dark = useDark(), go = useNavigate(), box = useRef<HTMLElement>(null), roll = useRef<HTMLDivElement>(null), [step, turn] = useState<number>();
  const things = (scene?.things ?? []).filter((t) => names.has(t.id)), rest = [...names].filter(([id]) => !things.some((t) => t.id === id)), at = step === undefined ? undefined : things[step], x = (at ?? things[0])?.x;
  const tight = Math.min(W, ...things.flatMap((t, i) => things.slice(i + 1).flatMap((o) => (Math.abs(t.y + t.r - o.y - o.r) < 80 ? Math.abs(t.x - o.x) : [])))), takes = places.filter((o) => o.gives.some((g) => g.to === p.path));
  usePinch(box, (into) => { if (!into) void go(back); });
  useLayoutEffect(() => { const el = roll.current; if (el && x !== undefined) el.scrollTo({ left: (x / W) * el.scrollWidth - el.clientWidth / 2, behavior: step === undefined ? "auto" : "smooth" }); }, [x, step]);
  const Tie = ({ word, of }: { word: string; of: Place[] }) => of.length > 0 && <span>{word} {of.map((o) => { const text = (word === "даёт" ? p : o).gives.find((g) => g.to === (word === "даёт" ? o : p).path)?.text; return <Link key={o.path} to={o.href}>{o.title}{text && <small>{text}</small>}</Link>; })}</span>;
  return (
    <section className="at-in" aria-label={p.title} ref={box}>
      <header><Link to={back} className="at-back"><IconArrowLeft size={16} stroke={2} />Карта</Link><h2>{p.title}</h2><Owner of={p} /></header>
      <p className="at-lead">{/* первым: слова под ним меняют длину, а кнопка стоит под пальцем */}{things.length > 1 && <span className="at-tour">{at && <button type="button" aria-label="Назад" onClick={() => turn(step ? step - 1 : undefined)}><IconChevronLeft size={18} /></button>}<button type="button" onClick={() => turn(step === undefined ? 0 : step + 1 < things.length ? step + 1 : undefined)}>{at ? <>{step! + 1} из {things.length}<IconChevronRight size={18} /></> : "Обход"}</button></span>}{at ? <><b>{names.get(at.id)!.title}</b> {at.tip}</> : scene?.mark ? <>Это там, где {scene.mark}</> : p.about}</p>
      {children || <><div className="at-roll" ref={roll}>
        <Grows n={places.indexOf(p)}><div className="at-scene" style={{ minWidth: Math.round((WORD / tight) * W), "--gap": `${(tight / W) * 100}cqw` } as CSSProperties}>
          {scene && <img src={scene.paint(dark, true)} alt="" />}
          {things.map((t) => { const n = names.get(t.id)!; return <Link key={t.id} to={n.href} title={[t.tip, n.trip].filter(Boolean).join(" · ")} className={`at-thing ${t === at ? "at" : n.state ?? ""}`} style={{ left: `${(t.x / W) * 100}%`, top: `${((t.y - t.r) / H) * 100}%`, "--d": `${(t.r / W) * 200}cqw` } as CSSProperties}><i /><b>{n.title}</b>{n.word && <small>{n.word}</small>}{n.trip && <small className="trip"><IconAlertTriangle size={13} stroke={2.2} />спотыкаются</small>}</Link>; })}
        </div></Grows>
      </div>
      {rest.length > 0 && <p className="at-ties">{scene && "Ещё не нарисовано: "}{rest.map(([id, n]) => <Link key={id} to={n.href}>{n.title}</Link>)}</p>}</>}
      <p className="at-ties"><Tie word="даёт" of={places.filter((o) => p.gives.some((g) => g.to === o.path))} /><Tie word="берёт у" of={takes} /></p>
    </section>
  );
}
