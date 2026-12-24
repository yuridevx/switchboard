// Поле карты: области стоят на своих местах, пути между ними видны сразу. Колесо, щипок и «+ −» приближают плавно; подошли к области вплотную — вошли: её рисунок
// во всё поле, у предметов — имена. О тикетах, записях и адресах поле не знает: слова о работе и ссылки ему отдаёт экран.
import { useComputedColorScheme } from "@mantine/core";
import { IconAlertTriangle, IconArrowLeft, IconChevronLeft, IconChevronRight, IconMinus, IconPlus, IconUser, IconUserOff } from "@tabler/icons-react";
import { type CSSProperties, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { H, useScene, W } from "./scene.ts";
import "./atlas.css";

export type Place = { path: string; title: string; about?: string; /** куда идёт */ goal?: string; /** кто отвечает — имя роли */ owner?: string; /** в ней что-то стоит: отвечать некому — беда */ stuck?: boolean; /** адрес страницы со сценой */ scene?: string; /** кому и что даёт */ gives: Array<{ to: string; text: string }>; /** её адрес на карте */ href: string };
/** Предмет сцены словами: имя, куда ведёт, что с ним сейчас — и словом под именем. */
export type Named = { title: string; href: string; state?: "work" | "stuck"; word?: string; /** люди на нём спотыкаются: сколько раз — словом */ trip?: string };

/** Места поля — доли его ширины и высоты: где область по счёту словаря, там она и стоит всегда; первая — посередине и крупнее, новая берёт следующее место, и прежние не
 *  сдвигаются. Ряды не ровные: по ровной сетке место не запоминают. */
const WIDE: Array<[number, number]> = [[50, 44], [12, 12], [33, 10], [66, 11], [88, 13], [11, 46], [88, 47], [13, 76], [34, 75.5], [65, 75], [88, 78]];
const SLIM: Array<[number, number]> = [[50, 34], [17, 9], [50, 7], [83, 10], [16, 36], [84, 38], [17, 61], [50, 63], [83, 63], [31, 86], [69, 87]];
const slot = (i: number, wide: boolean): [number, number] => (wide ? WIDE : SLIM)[i] ?? [12 + ((i * 37) % 76), 14 + ((i * 53) % 72)];
/** Ширина рисунка издали — доля поля. */
const PIC = { wide: 12, slim: 22, first: 1.32 };
type View = { x: number; y: number; k: number };
type Spot = { p: Place; x: number; y: number; w: number; h: number };
type Tie = { from: string; to: string; text: string };

const Owner = ({ of: p }: { of: Place }) => <span className={`at-who${p.owner ? "" : p.stuck ? " none alone" : " none"}`} title="Кто отвечает">{p.owner ? <IconUser size={14} stroke={2.4} /> : <IconUserOff size={14} stroke={2} />}{p.owner ?? "никто"}</span>;

/** Дуга от рисунка к рисунку: от края до края, чуть выгнута — встречные не сливаются. */
function arc(a: Spot, b: Spot): { d: string; mid: [number, number] } {
  const dx = b.x - a.x, dy = b.y - a.y, far = Math.hypot(dx, dy), nx = -dy / far, ny = dx / far, bow = far * 0.1, cx = (a.x + b.x) / 2 + nx * bow, cy = (a.y + b.y) / 2 + ny * bow;
  const edge = (s: Spot, gap: number): [number, number] => { const ux = cx - s.x, uy = cy - s.y, r = 1 / Math.hypot(ux / (s.w * 0.5 + gap), uy / (s.h * 0.5 + gap)); return [s.x + ux * r, s.y + uy * r]; };
  const [ax, ay] = edge(a, 0), [bx, by] = edge(b, 5);
  return { d: `M${ax.toFixed(1)} ${ay.toFixed(1)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`, mid: [(ax + 2 * cx + bx) / 4, (ay + 2 * cy + by) / 4] };
}

function Star({ s, near, open, dim, word, at, names, children }: { s: Spot; near: boolean; open: boolean; dim?: boolean; /** что идёт по пути к выбранной */ word?: string; /** предмет обхода */ at?: string; names?: Map<string, Named>; children?: ReactNode }) {
  const { p } = s, scene = useScene(p.scene), dark = useComputedColorScheme("light") === "dark";
  return (
    <article className={`star${dim ? " dim" : ""}${open ? " open" : ""}`} data-place={p.path} style={{ left: s.x, top: s.y, "--w": `${s.w}px`, "--h": `${s.h}px` } as CSSProperties}>
      <div className="star-pic">{scene ? <img src={scene.paint(dark, near)} alt="" draggable={false} /> : <i />}
        {open && names && scene?.things.filter((t) => names.has(t.id)).map((t) => { const n = names.get(t.id)!; return <Link key={t.id} to={n.href} title={[t.tip, n.trip].filter(Boolean).join(" · ")} className={`at-thing ${t.id === at ? "at" : n.state ?? ""}`} style={{ left: `${(t.x / W) * 100}%`, top: `${((t.y - t.r) / H) * 100}%`, "--d": `${(t.r / W) * 200}%`, "--dy": `${(t.r / H) * 200}` } as CSSProperties}><i /><span><b>{n.title}</b>{n.word && <small>{n.word}</small>}{n.trip && <small className="trip"><IconAlertTriangle size={13} stroke={2.2} />спотыкаются</small>}</span></Link>; })}
      </div>
      <div className="star-say">{/* ссылка — вся область, числа поверх неё ведут к своим тикетам */}<Link to={p.href} className="at-name" tabIndex={near ? -1 : undefined}>{p.title}</Link>{children}<Owner of={p} />{word ? <p className="star-word">{word}</p> : p.goal && <p className="at-goal">цель: {p.goal}</p>}</div>
    </article>
  );
}

/** Подошли во столько раз — вошли; отошли от вплотную до такой доли — вышли; сколько после этого не слушать хвост того же движения и сколько молчать, чтобы
 *  движение считалось новым. */
const ENTER = 2.2, LEAVE = 0.74, REST = 650, PAUSE = 500;
export function Field({ places, open, wide, say, facts, names, back }: { places: Place[]; /** область, в которую вошли */ open?: string; wide: boolean; say?: ReactNode; /** слова о работе области */ facts: (p: Place) => ReactNode; names?: Map<string, Named>; back: string }) {
  const box = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null), view = useRef<View>({ x: 0, y: 0, k: 1 }), rest = useRef(0), go = useNavigate(), [size, setSize] = useState<{ w: number; h: number }>(), [near, setNear] = useState(false), [on, pick] = useState<string>(), [step, turn] = useState<number>();
  useLayoutEffect(() => { const el = box.current!, see = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight })), eye = new ResizeObserver(see); see(); eye.observe(el); return () => eye.disconnect(); }, []);
  const spots = useMemo(() => (size ? places.map((p, i): Spot => { const [x, y] = slot(i, wide), w = (size.w * (wide ? PIC.wide : PIC.slim) * (i ? 1 : PIC.first)) / 100; return { p, x: (x * size.w) / 100, y: (y * size.h) / 100, w, h: (w * H) / W }; }) : []), [places, size, wide]);
  const ties = useMemo(() => places.flatMap((p) => p.gives.flatMap((g): Tie[] => (places.some((o) => o.path === g.to) ? [{ from: p.path, to: g.to, text: g.text }] : []))), [places]);
  const into = spots.find((s) => s.p.path === open), scene = useScene(into?.p.scene), things = (scene?.things ?? []).filter((t) => names?.has(t.id)), at = step === undefined ? undefined : things[step];
  // вплотную — рисунок целиком; именам предметов места столько, сколько до соседа той же высоты
  const tight = Math.min(W, ...things.flatMap((t, i) => things.slice(i + 1).flatMap((o) => (Math.abs(t.y + t.r - o.y - o.r) < 80 ? Math.abs(t.x - o.x) : [])))), full = (s: Spot) => Math.min((size!.w * (wide ? 0.98 : 0.94)) / s.w, (size!.h * 0.94) / s.h);
  const put = (v: View, fly: boolean) => {
    const k = Math.max(1, v.k), x = Math.min(0, Math.max(size!.w * (1 - k), v.x)), y = Math.min(0, Math.max(size!.h * (1 - k), v.y)), el = world.current!;
    view.current = { x, y, k }; el.classList.toggle("fly", fly); for (const [n, q] of [["--x", `${x}px`], ["--y", `${y}px`], ["--k", `${k}`]]) el.style.setProperty(n, q);
    setNear(k > ENTER); if (k > 1.05) pick(undefined);
  };
  // адрес сменился — поле летит туда; первый показ и новый размер окна — сразу на месте
  const shown = useRef<{ open?: string; size: object }>(undefined);
  useLayoutEffect(() => { if (!size) return; const fly = !!shown.current && shown.current.size === size; shown.current = { open, size }; turn(undefined); pick(undefined); if (!into) put({ x: 0, y: 0, k: 1 }, fly); else { const k = full(into); put({ x: size.w / 2 - into.x * k, y: size.h * 0.49 - into.y * k, k }, fly); } }, [open, size, !!into, into ? tight : 0]); // eslint-disable-line react-hooks/exhaustive-deps
  // куда ведёт движение: область, что была под рукой в его начале. Приближаясь, поле само ставит её посередине — у края она не обрезается
  const goal = useRef<{ s: Spot; at: number }>(undefined);
  const zoom = (f: number, px: number, py: number, fly = false) => {
    if (!size || performance.now() < rest.current) return;
    const { x, y, k } = view.current, to = Math.max(1, k * f), now = performance.now(), far = (s: Spot) => Math.hypot((px - x) / k - s.x, (py - y) / k - s.y);
    if (into) { const whole = full(into); if (to < whole * LEAVE) { rest.current = now + REST; goal.current = undefined; void go(back); return; } const top = Math.min(to, whole * (wide ? 1 : 1.6)); put({ k: top, x: px - ((px - x) * top) / k, y: py - ((py - y) * top) / k }, fly); return; }
    if (!goal.current || now - goal.current.at > PAUSE) goal.current = { s: spots.reduce((a, b) => (far(a) < far(b) ? a : b)), at: now };
    goal.current.at = now;
    const { s } = goal.current;
    if (to >= ENTER) { rest.current = now + REST; goal.current = undefined; void go(s.p.href); return; }
    const u = (to - 1) / (ENTER - 1), mix = (hand: number, centre: number) => hand * (1 - u) + centre * u;
    put({ k: to, x: mix(px - ((px - x) * to) / k, size.w / 2 - s.x * to), y: mix(py - ((py - y) * to) / k, size.h / 2 - s.y * to) }, fly);
  };
  const latest = useRef(zoom); latest.current = zoom;
  useEffect(() => {
    const el = box.current!, off = new AbortController(), o = { passive: false, signal: off.signal }; let from: { d: number } | undefined, drag: { x: number; y: number; v: View } | undefined;
    const here = (x: number, y: number): [number, number] => { const r = el.getBoundingClientRect(); return [x - r.x, y - r.y]; }, inside = () => view.current.k > 1.001;
    // колесо от себя — ближе; на себя — дальше, а когда дальше некуда, листает страницу
    el.addEventListener("wheel", (e) => { /* хвост того же движения: вошли или вышли — ни поле, ни страница за ним не едут */ if (performance.now() < rest.current) { e.preventDefault(); return; } const deep = inside(), page = el.closest(".scroll"); if (!e.ctrlKey && !deep && (e.deltaY > 0 || (page && page.scrollTop > 2))) return; e.preventDefault(); latest.current(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.003)), ...here(e.clientX, e.clientY)); }, o);
    const span = ({ touches: [a, b] }: TouchEvent) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    el.addEventListener("touchstart", (e) => { if (e.touches.length === 2) from = { d: span(e) }; }, { passive: true, signal: off.signal });
    el.addEventListener("touchmove", (e) => { if (e.touches.length !== 2 || !from) return; e.preventDefault(); const d = span(e), [a, b] = e.touches; latest.current(d / from.d, ...here((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)); from.d = d; }, o);
    el.addEventListener("pointerdown", (e) => { if (inside() && e.isPrimary && !(e.target as Element).closest("button")) drag = { x: e.clientX, y: e.clientY, v: view.current }; }, { signal: off.signal });
    el.addEventListener("pointermove", (e) => { if (!drag || !e.isPrimary || from) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 5) { el.classList.add("held"); move.current({ ...drag.v, x: drag.v.x + dx, y: drag.v.y + dy }); } }, { signal: off.signal });
    const up = () => { drag = from = undefined; /* нажатие приходит следом за отпусканием: возили — это не вход */ setTimeout(() => el.classList.remove("held"), 60); };
    for (const n of ["pointerup", "pointercancel", "pointerleave", "touchend"]) el.addEventListener(n, up, { signal: off.signal });
    return () => off.abort();
  }, []);
  const move = useRef((v: View) => put(v, false)); move.current = (v) => put(v, false);
  const mine = (t: Tie) => !on || t.from === on || t.to === on, look = ({ target }: { target: EventTarget }) => { const cell = (target as Element).closest<HTMLElement>(".star"); if (wide && view.current.k < 1.05) pick(cell?.dataset.place); };
  const by = new Map(spots.map((s) => [s.p.path, s])), centre = (f: number) => { rest.current = 0; const s = into; zoom(f, s ? size!.w / 2 : view.current.k > 1.01 ? size!.w / 2 : spots[0].x, s ? size!.h / 2 : view.current.k > 1.01 ? size!.h / 2 : spots[0].y, true); };
  const p = into?.p, takes = p ? places.filter((o) => o.gives.some((g) => g.to === p.path)) : [], gives = p ? places.filter((o) => p.gives.some((g) => g.to === o.path)) : [];
  const Ties = ({ word, of }: { word: string; of: Place[] }) => of.length > 0 && <span>{word} {of.map((o) => { const text = (word === "даёт" ? p! : o).gives.find((g) => g.to === (word === "даёт" ? o : p!).path)?.text; return <Link key={o.path} to={o.href}>{o.title}{text && <small>{text}</small>}</Link>; })}</span>;
  return (
    <section className={`fd${p ? " at-in" : ""}`} aria-label={p?.title ?? "Поле"}>
      {p && <header><Link to={back} className="at-back"><IconArrowLeft size={16} stroke={2} />Карта</Link><h2>{p.title}</h2><Owner of={p} /></header>}
      {p && <p className="at-lead">{things.length > 1 && <span className="at-tour">{at && <button type="button" aria-label="Назад" onClick={() => turn(step ? step - 1 : undefined)}><IconChevronLeft size={18} /></button>}<button type="button" onClick={() => turn(step === undefined ? 0 : step + 1 < things.length ? step + 1 : undefined)}>{at ? <>{step! + 1} из {things.length}<IconChevronRight size={18} /></> : "Обход"}</button></span>}{at ? <><b>{names!.get(at.id)!.title}</b> {at.tip}</> : scene?.mark ? <>Это там, где {scene.mark}</> : p.about}</p>}
      {!p && say && <p className="at-vision">{say}</p>}
      <div className={`fd-box${near ? " near" : ""}`} style={into ? { "--gap": `${(tight / W) * into.w}px` } as CSSProperties : undefined} ref={box} onPointerOver={look} onPointerLeave={() => pick(undefined)} onFocus={look} onBlur={() => pick(undefined)} onDragStart={(e) => e.preventDefault()} onClickCapture={(e) => { if (box.current!.classList.contains("held")) { e.preventDefault(); e.stopPropagation(); } }}>
        <div className="fd-world" ref={world}>
          {size && <svg className="fd-ways" aria-hidden width={size.w} height={size.h}><defs><marker id="at-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1L9 5L0 9Z" /></marker></defs>{spots.length > 0 && ties.map((t) => <path key={`${t.from} ${t.to}`} className={on ? (mine(t) ? "on" : "off") : ""} d={arc(by.get(t.from)!, by.get(t.to)!).d} markerEnd="url(#at-tip)" />)}</svg>}
          {spots.map((s) => { const tie = on && on !== s.p.path ? ties.filter((t) => (t.from === on && t.to === s.p.path) || (t.to === on && t.from === s.p.path)) : undefined; return <Star key={s.p.path} s={s} near={near} open={s === into} dim={!!tie && !tie.length} word={tie?.map((t) => t.text).join("; ")} at={at?.id} names={s === into ? names : undefined}>{facts(s.p)}</Star>; })}
        </div>
        <div className="fd-zoom"><button type="button" aria-label="Ближе" onClick={() => centre(1.9)} disabled={!!into}><IconPlus size={17} /></button><button type="button" aria-label="Дальше" onClick={() => (into ? void go(back) : centre(1 / 1.9))}><IconMinus size={17} /></button></div>
      </div>
      {p && <p className="at-ties"><Ties word="даёт" of={gives} /><Ties word="берёт у" of={takes} /></p>}
    </section>
  );
}
