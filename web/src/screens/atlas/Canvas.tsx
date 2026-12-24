// Полотно карты: издали области рисунками, рядом слова; навели — видны её пути. Нажали или развели пальцы — рисунок вырастает во всю карту.
// О тикетах, записях и адресах полотно не знает: слова о работе и ссылки ему отдаёт экран.
import { useComputedColorScheme } from "@mantine/core";
import { IconAlertTriangle, IconArrowLeft, IconChevronLeft, IconChevronRight, IconPencil, IconUser, IconUserOff } from "@tabler/icons-react";
import { type CSSProperties, type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { usePinch } from "./pinch.ts";
import { H, useScene, W } from "./scene.ts";
import "./atlas.css";

export type Place = { path: string; title: string; about?: string; /** куда идёт */ goal?: string; /** кто отвечает — имя роли */ owner?: string; /** адрес страницы со сценой */ scene?: string; /** кому и что даёт */ gives: Array<{ to: string; text: string }>; /** её адрес на карте */ href: string };
/** Предмет сцены словами: имя, куда ведёт, что с ним сейчас — и словом под именем. */
export type Named = { title: string; href: string; state?: "work" | "stuck"; word?: string; /** люди на нём спотыкаются: сколько раз — словом */ trip?: string };
type Tie = { from: string; to: string; text: string };

/** Растёт и сходит обратно один рисунок: имя перехода у карты одно. Роутер различает адреса без «?», поэтому, чей это рисунок, помнит полотно. */
const GROWS = "at"; let last: string | undefined;
const grow = (cell?: Element | null) => { for (const e of cell?.parentElement?.querySelectorAll<HTMLElement>(".at-pic") ?? []) e.style.viewTransitionName = cell!.contains(e) ? GROWS : ""; };

const useDark = () => useComputedColorScheme("light") === "dark";
const Owner = ({ of }: { of?: string }) => <span className={`at-who${of ? "" : " none"}`} title="Кто отвечает">{of ? <IconUser size={14} stroke={2.4} /> : <IconUserOff size={14} stroke={2} />}{of ?? "никто"}</span>;

function Cell({ p, children, style, ties }: { p: Place; children?: ReactNode; style?: CSSProperties; /** путь к выбранной области, словами; пусто — его нет; никакая не выбрана или это она — не сказано */ ties?: string[] }) {
  const scene = useScene(p.scene), dark = useDark(), was = p.path === last;
  return (
    <article className={`at-cell${ties && !ties.length ? " dim" : ""}`} data-place={p.path} style={style} onClickCapture={(e) => grow(e.currentTarget)}>
      <Link viewTransition to={p.href} className="at-pic" aria-label={p.title} style={{ viewTransitionName: was ? GROWS : undefined }}>{scene ? <img src={scene.paint(dark, false)} alt="" /> : <i />}</Link>
      <div className="at-say"><Link viewTransition to={p.href} className="at-name">{p.title}</Link>{children}<Owner of={p.owner} /></div>
      {p.about && <p className="at-what">{p.about}{!!ties?.length && <span>{ties.join(" ")}</span>}</p>}
      {p.goal && <p className="at-goal">цель: {p.goal}</p>}
    </article>
  );
}

type Box = { x: number; y: number; w: number; h: number };
/** Путь от рисунка к рисунку: в другой ряд — отвесно и вбок по просвету между рядами, в своём — дугой над словами. Уходит слева, приходит справа. */
function wayOf(a: Box, b: Box): string {
  const x = a.x + a.w * 0.4, to = b.x + b.w * 0.6, up = b.y < a.y, side = Math.abs(a.y - b.y) < a.h / 2, y = side || up ? a.y : a.y + a.h, end = side ? b.y - 4 : up ? b.y + b.h + 4 : b.y - 4, mid = side ? Math.min(a.y, b.y) - 44 : (y + end) / 2;
  return `M${x} ${y}C${x} ${mid} ${to} ${mid} ${to} ${end}`;
}
/** Пути выбранной области: что она даёт и что берёт. */
function Ways({ ties, box }: { ties: Tie[]; box: RefObject<HTMLDivElement | null> }) {
  const [ways, set] = useState<string[]>([]);
  useLayoutEffect(() => {
    const o = box.current!.getBoundingClientRect(), at = (path: string): Box => { const r = box.current!.querySelector(`[data-place="${CSS.escape(path)}"] .at-pic`)!.getBoundingClientRect(); return { x: r.x - o.x, y: r.y - o.y, w: r.width, h: r.height }; };
    set(ties.map((t) => wayOf(at(t.from), at(t.to))));
  }, [ties, box]);
  return <svg className="at-ways" aria-hidden><defs><marker id="at-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9Z" /></marker></defs>{ways.map((d) => <path key={d} d={d} markerEnd="url(#at-tip)" />)}</svg>;
}

/** Общий вид. Порядок областей — словаря: ряды по три, на узком по два, счёт с конца, неполный ряд сверху — новая встаёт в начало, и остальные не сдвигаются.
 *  say — фраза проекта: стоит в свободных клетках первого ряда. Пути видны у области под мышью или в фокусе; на узком (не wide) их нет: связи — словами в самой области. */
export function Canvas({ places, wide, say, facts }: { places: Place[]; wide: boolean; say?: ReactNode; /** слова о работе области */ facts: (p: Place) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), go = useNavigate(), cols = wide ? 3 : 2, free = (cols - (places.length % cols)) % cols, [on, pick] = useState<string>();
  const ties = useMemo(() => (on ? places.flatMap((p) => p.gives.flatMap((g): Tie[] => (p.path === on || g.to === on ? [{ from: p.path, to: g.to, text: g.text }] : []))).filter((t) => places.some((p) => p.path === t.to)) : []), [on, places]);
  const look = ({ target }: { target: EventTarget }) => { const cell = (target as Element).closest<HTMLElement>(".at-cell"); if (wide && cell) pick(cell.dataset.place); };
  usePinch(box, (into) => { const cell = into?.closest<HTMLElement>(".at-cell"), p = places.find((x) => x.path === cell?.dataset.place); if (p) (grow(cell), void go(p.href, { viewTransition: true })); });
  return (
    <div className="at-map" ref={box} style={{ "--cols": cols } as CSSProperties} onPointerOver={look} onPointerLeave={() => pick(undefined)} onFocus={look} onBlur={() => pick(undefined)}>
      {say && <p className="at-vision" style={{ gridColumn: `span ${free || cols}` }}>{say}</p>}
      {places.map((p, i) => <Cell key={p.path} p={p} ties={on && on !== p.path ? ties.flatMap((t) => (t.from === p.path || t.to === p.path ? [t.text] : [])) : undefined} style={i || !free ? undefined : { gridColumnStart: free + 1 }}>{facts(p)}</Cell>)}
      {on && <Ways ties={ties} box={box} />}
    </div>
  );
}

/** Ширина имени под предметом — сколько до соседа той же высоты, но не меньше этого: сцена на узком экране шире его и листается пальцем. */
const WORD = 86;
/** Область: сцена во всю карту. Обход ведёт от предмета к предмету и говорит, что каждый значит. */
export function Region({ p, places, back, names, draw }: { /** лист, где эту область рисуют иначе */ draw: string; p: Place; places: Place[]; back: string; names: Map<string, Named> }) {
  const scene = useScene(p.scene), dark = useDark(), go = useNavigate(), box = useRef<HTMLElement>(null), roll = useRef<HTMLDivElement>(null), [step, turn] = useState<number>();
  const things = (scene?.things ?? []).filter((t) => names.has(t.id)), rest = [...names].filter(([id]) => !things.some((t) => t.id === id)), at = step === undefined ? undefined : things[step], x = (at ?? things[0])?.x;
  const tight = Math.min(W, ...things.flatMap((t, i) => things.slice(i + 1).flatMap((o) => (Math.abs(t.y + t.r - o.y - o.r) < 80 ? Math.abs(t.x - o.x) : [])))), takes = places.filter((o) => o.gives.some((g) => g.to === p.path));
  last = p.path;
  usePinch(box, (into) => { if (!into) void go(back, { viewTransition: true }); });
  useLayoutEffect(() => { const el = roll.current; if (el && x !== undefined) el.scrollTo({ left: (x / W) * el.scrollWidth - el.clientWidth / 2, behavior: step === undefined ? "auto" : "smooth" }); }, [x, step]);
  const Tie = ({ word, of }: { word: string; of: Place[] }) => of.length > 0 && <span>{word} {of.map((o) => { const text = (word === "даёт" ? p : o).gives.find((g) => g.to === (word === "даёт" ? o : p).path)?.text; return <Link viewTransition key={o.path} to={o.href}>{o.title}{text && <small>{text}</small>}</Link>; })}</span>;
  return (
    <section className="at-in" aria-label={p.title} ref={box}>
      <header><Link viewTransition to={back} className="at-back"><IconArrowLeft size={16} stroke={2} />Карта</Link><h2>{p.title}</h2><Owner of={p.owner} /></header>
      <p className="at-lead">{/* первым: слова под ним меняют длину, а кнопка стоит под пальцем */}<Link to={draw} className="at-draw"><IconPencil size={16} stroke={2} />Перерисовать</Link>{things.length > 1 && <span className="at-tour">{at && <button type="button" aria-label="Назад" onClick={() => turn(step ? step - 1 : undefined)}><IconChevronLeft size={18} /></button>}<button type="button" onClick={() => turn(step === undefined ? 0 : step + 1 < things.length ? step + 1 : undefined)}>{at ? <>{step! + 1} из {things.length}<IconChevronRight size={18} /></> : "Обход"}</button></span>}{at ? <><b>{names.get(at.id)!.title}</b> {at.tip}</> : scene?.mark ? <>Это там, где {scene.mark}</> : p.about}</p>
      <div className="at-roll" ref={roll}>
        <div className="at-scene" style={{ minWidth: Math.round((WORD / tight) * W), viewTransitionName: GROWS, "--gap": `${(tight / W) * 100}cqw` } as CSSProperties}>
          {scene && <img src={scene.paint(dark, true)} alt="" />}
          {things.map((t) => { const n = names.get(t.id)!; return <Link key={t.id} to={n.href} title={[t.tip, n.trip].filter(Boolean).join(" · ")} className={`at-thing ${t === at ? "at" : n.state ?? ""}`} style={{ left: `${(t.x / W) * 100}%`, top: `${((t.y - t.r) / H) * 100}%`, "--d": `${(t.r / W) * 200}cqw` } as CSSProperties}><i /><b>{n.title}</b>{n.word && <small>{n.word}</small>}{n.trip && <small className="trip"><IconAlertTriangle size={13} stroke={2.2} />спотыкаются</small>}</Link>; })}
        </div>
      </div>
      {rest.length > 0 && <p className="at-ties">{scene && "Ещё не нарисовано: "}{rest.map(([id, n]) => <Link key={id} to={n.href}>{n.title}</Link>)}</p>}
      <p className="at-ties">{p.goal && <span className="at-goal">цель: {p.goal}</span>}<Tie word="даёт" of={places.filter((o) => p.gives.some((g) => g.to === o.path))} /><Tie word="берёт у" of={takes} /></p>
    </section>
  );
}
