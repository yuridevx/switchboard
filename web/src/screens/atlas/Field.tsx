// Поле карты: проект → область → лист → лист глубже, одним приближением и без предела глубины. Области стоят на своих местах, вошли — рисунок во всё поле, у
// предметов имена; подошли к предмету — его лист: рисунок или ход схемой, а в нём любой предмет или шаг может раскрыться дальше. О тикетах, записях и адресах поле не знает: знаки и ссылки ему отдаёт экран.
import { useComputedColorScheme } from "@mantine/core";
import { IconArrowRight, IconMinus, IconPlus } from "@tabler/icons-react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Flow } from "./Flow.tsx";
import { type Laid, layOf, type Run } from "./flow.ts";
import { CUT, H, plainOf, type Scene, type Thing, useScene, W } from "./scene.ts";
import { type Marks, marksSay, Signs } from "./Signs.tsx";
import "./atlas.css";

export type Place = { path: string; title: string; about?: string; marks: Marks; /** адрес страницы со сценой */ scene?: string; /** кому и что даёт */ gives: Array<{ to: string; text: string }>; /** её адрес на карте */ href: string };
/** Предмет сцены — часть: имя, знаки и её адрес на карте. */
export type Named = { title: string; /** открывается свой лист */ href?: string; marks?: Marks };
/** Лист глубже области: рисунок или ходы. Форма одна на любой глубине — что понятнее, решает рисующий. */
export type Leaf = { /** путь к нему от области */ key: string; scene?: Scene; runs?: Run[]; /** куда ведёт шаг хода */ hrefOf: (open?: string) => string | undefined };

/** Места поля — доли его ширины и высоты: где область по счёту словаря, там она и стоит всегда; первая — посередине и крупнее, новая берёт следующее место, и прежние не
 *  сдвигаются. Ряды не ровные: по ровной сетке место не запоминают. */
const WIDE: Array<[number, number]> = [[50, 47], [13, 15], [36, 13], [64, 14], [87, 17], [11, 48], [88, 50], [14, 80], [37, 82], [63, 81], [86, 83]];
const SLIM: Array<[number, number]> = [[50, 41], [18, 13], [50, 11], [82, 14], [16, 39], [84, 42], [17, 65], [50, 70], [83, 67], [32, 89], [69, 90]];
const slot = (i: number, wide: boolean): [number, number] => (wide ? WIDE : SLIM)[i] ?? [12 + ((i * 37) % 76), 14 + ((i * 53) % 72)];
/** Ширина рисунка издали — доля поля. */
const PIC = { wide: 14.5, slim: 23, first: 1.32 };
/** Подошли во столько раз — вошли: в область, в часть. Отошли от вплотную до такой доли — вышли. Сколько после этого не слушать хвост того же движения и сколько
 *  молчать, чтобы движение считалось новым. */
const ENTER = 2.2, DEEPER = 1.7, LEAVE = 0.74, REST = 650, PAUSE = 500;
/** Главных путей на весь проект: больше — уже путаница, остальные видны у своей области. */
const MAIN = 6;
/** Выбранное на карте — одно: область, часть, шаг хода или сосед. say — слова о нём; href — куда ведёт второе нажатие, у шага дальше идти некуда. */
export type Picked = { key: string; title: string; say: string; href?: string };
type View = { x: number; y: number; k: number };
type Spot = { p: Place; x: number; y: number; w: number; h: number };
type Aim = { x: number; y: number; r: number; id: string; /** раскрывается свой лист */ href?: string };
type Tie = { from: string; to: string; text: string };

/** Путь от рисунка к рисунку: от края до края, чуть выгнут. */
function arc(a: Spot, b: Spot): string {
  const dx = b.x - a.x, dy = b.y - a.y, bow = 0.06, cx = (a.x + b.x) / 2 - dy * bow, cy = (a.y + b.y) / 2 + dx * bow;
  const edge = (s: Spot, gap: number) => { const ux = cx - s.x, uy = cy - s.y, r = 1 / Math.hypot(ux / (s.w * 0.54 + gap), uy / (s.h * 0.56 + gap)); return `${(s.x + ux * r).toFixed(1)} ${(s.y + uy * r).toFixed(1)}`; };
  return `M${edge(a, 0)}Q${cx.toFixed(1)} ${cy.toFixed(1)} ${edge(b, 6)}`;
}
/** Пересекаются ли два пути — по прямым между рисунками; общий конец не в счёт. */
function cross(a: Tie, b: Tie, by: Map<string, Spot>): boolean {
  if (new Set([a.from, a.to, b.from, b.to]).size < 4) return false;
  const [p, q, r, s] = [a.from, a.to, b.from, b.to].map((x) => by.get(x)!), side = (m: Spot, n: Spot, o: Spot) => Math.sign((n.x - m.x) * (o.y - m.y) - (n.y - m.y) * (o.x - m.x));
  return side(p, q, r) !== side(p, q, s) && side(r, s, p) !== side(r, s, q);
}

/** Предметы рисунка: каждый отдельной картинкой — выделяется сам. */
function Things({ scene, nameOf, picked, deep }: { scene: Scene; nameOf: (t: Thing) => Named | undefined; picked?: string; /** лист глубже области: раскрывается не каждый предмет — у таких уголок, как у шага хода */ deep?: boolean }) {
  const dark = useComputedColorScheme("light") === "dark";
  return scene.things.map((t) => {
    const n = nameOf(t);
    if (!n) return null;
    const src = scene.one(dark, t), body = <><i>{src ? <img src={src} alt="" draggable={false} style={{ width: `${CUT * 100}%`, margin: `${(1 - CUT) * 50}%` }} /> : <b className="at-dot" />}</i><span><b>{n.title}{deep && n.href && <i className="at-more" />}</b>{n.marks && <Signs m={n.marks} />}</span></>, own = { "data-part": t.id, className: `at-thing${picked === t.id ? " on" : ""}`, style: { left: `${(t.x / W) * 100}%`, top: `${((t.y - t.r) / H) * 100}%`, "--dy": `${(t.r / H) * 200}` } as CSSProperties };
    return n.href ? <Link key={t.id} to={n.href} {...own}>{body}</Link> : <div key={t.id} role="button" tabIndex={0} {...own}>{body}</div>;
  });
}
/** Рисунок листом: глубже области он лежит на своём поле. */
function Drawn({ scene, nameOf, picked, gap }: { scene: Scene; nameOf: (t: Thing) => Named | undefined; picked?: string; gap: number }) {
  const dark = useComputedColorScheme("light") === "dark";
  return <div className="lf" style={{ width: W, height: H, "--w": `${W}px`, "--gap": `${gap}px` } as CSSProperties}><img src={scene.bare(dark)} alt="" draggable={false} /><Things scene={scene} nameOf={nameOf} picked={picked} deep /></div>;
}

function Star({ s, near, on, picked, scene, nameOf }: { s: Spot; near: boolean; /** выбрана она */ on: boolean; /** выбрана её часть */ picked?: string; /** в неё вошли: её рисунок с предметами */ scene?: Scene; nameOf: (t: Thing) => Named | undefined }) {
  const { p } = s, own = useScene(p.scene), dark = useComputedColorScheme("light") === "dark", src = scene ? scene.bare(dark) : own?.paint(dark, near);
  return (
    <article className={`star${on ? " on" : ""}${scene ? " open" : ""}`} data-place={p.path} style={{ left: s.x, top: s.y, "--w": `${s.w}px`, "--h": `${s.h}px` } as CSSProperties}>
      <div className="star-pic">{src ? <img src={src} alt="" draggable={false} /> : !scene && <i />}{scene && <Things scene={scene} nameOf={nameOf} picked={picked} />}</div>
      <div className="star-say"><Link to={p.href} className="at-name" tabIndex={near ? -1 : undefined}>{p.title}</Link><Signs m={p.marks} /></div>
    </article>
  );
}
/** Сосед открытой области: портрет вместо имени. */
function Portrait({ p, on }: { p: Place; on: boolean }) { const scene = useScene(p.scene), dark = useComputedColorScheme("light") === "dark"; return <Link to={p.href} data-near={p.path} className={on ? "on" : undefined} aria-label={p.title}>{scene ? <img src={scene.paint(dark, false)} alt="" /> : p.title}</Link>; }

/** Слова о том, что под указателем, — вплотную к нему: выбранного рисунка и его имени они не закрывают, побледневших соседей — можно, но где есть пустое место рядом, туда. */
type Tip = { text: string; x: number; y: number; w: number };
const SOFT = ".star-pic, .star-say, .star.open .at-thing > span, .star.open .at-thing > i, .fl-step rect, .fl-head, .fl-word", HARD = ".fd-near, .fd-zoom, .mv-top";
function tipAt(box: HTMLElement, el: Element, text: string): Tip {
  const o = box.getBoundingClientRect(), q = el.getBoundingClientRect(), /* рисунок части выходит за свой круг */ out = el.closest(".at-thing") ? Math.min(14, q.width * 0.18) : 0, t = new DOMRect(q.x - out, q.y - out, q.width + 2 * out, q.height + 2 * out), flow = box.classList.contains("in-part"), near = box.classList.contains("near"), own = el.closest(".at-thing, .fl-step, [data-near]") ?? el.closest(".star:not(.open)") ?? el;
  const rects = (from: Element, q: string) => [...from.querySelectorAll(q)].flatMap((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > o.left && r.left < o.right && r.bottom > o.top && r.top < o.bottom ? [{ e, r }] : []; });
  // своё — рисунок и имя выбранного; их и кнопки поля закрывать нельзя
  const hard = [t, ...rects(own, "i, .star-pic, .star-say, span, rect").map((x) => x.r), ...rects(box.parentElement!, HARD).map((x) => x.r)], soft = rects(box, SOFT).filter(({ e }) => !own.contains(e) && (flow ? !e.closest(".fd-world") : !near || !!e.closest(".star.open .at-thing"))).map((x) => x.r);
  const probe = box.querySelector<HTMLElement>(".fd-probe")!; probe.textContent = text;
  const over = (list: DOMRect[], x: number, y: number, w: number, h: number) => list.reduce((n, r) => n + Math.max(0, Math.min(x + w, r.right + 3) - Math.max(x, r.left - 3)) * Math.max(0, Math.min(y + h, r.bottom + 3) - Math.max(y, r.top - 3)), 0);
  let best: (Tip & { cost: number }) | undefined;
  for (const w of text.length > 150 ? [420, 300] : [270, 200, 150]) { probe.style.width = `${w}px`; const h = probe.offsetHeight; for (let y = Math.max(o.top + 6, t.top - h - 90); y <= Math.min(o.bottom - h - 6, t.bottom + 90); y += 5) for (let x = Math.max(o.left + 6, t.left - w - 90); x <= Math.min(o.right - w - 6, t.right + 90); x += 6) {
    const gap = Math.hypot(Math.max(t.left - x - w, x - t.right, 0), Math.max(t.top - y - h, y - t.bottom, 0)), cost = over(hard, x, y, w, h) * 10 + over(soft, x, y, w, h) * 0.008 + gap * 1.6 + Math.abs(x + w / 2 - t.x - t.width / 2) * 0.1;
    if (!best || cost < best.cost) best = { text, x, y, w, cost };
  } }
  return best ?? { text, x: o.left + 6, y: o.top + 6, w: 200 };
}

/** Нажали с клавиатуры — считается середина предмета. */
const centreOf = (el: Element) => { const r = (el.querySelector("i") ?? el).getBoundingClientRect(); return { clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }; };

const tightOf = (things: Thing[]) => Math.min(W, ...things.flatMap((t, i) => things.slice(i + 1).flatMap((o) => (Math.abs(t.y + t.r - o.y - o.r) < 80 ? Math.abs(t.x - o.x) : []))));
export function Field({ places, open, part, leaf, wide, nameOf, order, sel, onPick, back }: { places: Place[]; /** область, в которую вошли */ open?: string; /** её часть, в которую вошли */ part?: string; /** открытый лист глубже области; ещё читается — нет */ leaf?: Leaf; wide: boolean; nameOf: (t: Thing) => Named | undefined; /** части открытой области: места тем, кого не нарисовали */ order: string[]; sel?: Picked; onPick: (p?: Picked) => void; /** на лист выше */ back: string }) {
  const box = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null), view = useRef<View>({ x: 0, y: 0, k: 1 }), rest = useRef(0), goal = useRef<{ s: Aim; at: number }>(undefined), go = useNavigate(), [size, setSize] = useState<{ w: number; h: number }>(), [near, setNear] = useState(false), [tip, setTip] = useState<Tip>();
  useLayoutEffect(() => { const el = box.current!, see = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight })), eye = new ResizeObserver(see); see(); eye.observe(el); return () => eye.disconnect(); }, []);
  const spots = useMemo(() => (size ? places.map((p, i): Spot => { const [x, y] = slot(i, wide), w = Math.min((size.w * (wide ? PIC.wide : PIC.slim)) / 100, size.h * 0.24) * (i ? 1 : PIC.first); return { p, x: (x * size.w) / 100, y: (y * size.h) / 100 - (wide ? 14 : 12), w, h: (w * H) / W }; }) : []), [places, size, wide]), by = useMemo(() => new Map(spots.map((s) => [s.p.path, s])), [spots]);
  const ties = useMemo(() => places.flatMap((p) => p.gives.flatMap((g): Tie[] => (places.some((o) => o.path === g.to) ? [{ from: p.path, to: g.to, text: g.text }] : []))), [places]);
  // главные: у области посередине — через неё идёт всё; место осталось — другие, если никого не пересекают
  const main = useMemo(() => { const hub = places[0]?.path, keep: Tie[] = []; if (spots.length) for (const t of [...ties].sort((a, b) => Number(b.from === hub || b.to === hub) - Number(a.from === hub || a.to === hub))) if (keep.length < MAIN && !keep.some((o) => cross(o, t, by) || (o.from === t.to && o.to === t.from))) keep.push(t); return keep; }, [ties, spots, by, places]);
  const into = spots.find((s) => s.p.path === open), drawn = useScene(into?.p.scene), scene = useMemo(() => (into ? drawn ?? (drawn === null ? plainOf(order) : undefined) : undefined), [!!into, drawn, order.join()]), things = (scene?.things ?? []).filter((t) => nameOf(t)); // eslint-disable-line react-hooks/exhaustive-deps
  // вплотную — рисунок целиком; именам предметов места столько, сколько до соседа той же высоты
  const tight = tightOf(things), full = (s: Spot) => Math.min((size!.w * (wide ? 0.96 : 0.9)) / s.w, (size!.h * 0.86) / s.h);
  const placed = things.flatMap((t): Aim[] => [{ x: into!.x + (t.x / W - 0.5) * into!.w, y: into!.y + (t.y / H - 0.5) * into!.h, r: (t.r / W) * into!.w, id: t.id, href: nameOf(t)!.href }]), inPart = !!part && !!into;
  const laid = useMemo((): Laid | undefined => (!inPart || !leaf || !size ? undefined : leaf.scene ? { w: W, h: H, at: [] } : leaf.runs?.length ? layOf(leaf.runs, { w: size.w * 0.94, h: size.h * 0.84 }, wide) : undefined), [inPart, leaf, size, wide]);
  // мельче читать нельзя: ходов много — поле возят
  const fit = laid && size ? Math.max(wide && !leaf!.scene ? 0.94 : 0, Math.min((size.w * (leaf!.scene && !wide ? 0.9 : 0.94)) / laid.w, wide || leaf!.scene ? (size.h * 0.84) / laid.h : 9, leaf!.scene ? 9 : 1.7)) : 1;
  /** Что на листе раскрывается дальше и где стоит. */
  const inner = leaf?.scene ? leaf.scene.things.flatMap((t): Aim[] => { const n = nameOf(t); return n ? [{ x: t.x, y: t.y, r: t.r, id: t.id, href: n.href }] : []; }) : laid && leaf?.runs ? leaf.runs.flatMap((r, i) => r.steps.map((s): Aim => ({ x: laid.at[i].x + s.x + s.w / 2, y: laid.at[i].y + s.y + s.h / 2, r: s.w / 2, id: `${i} ${s.id}`, href: leaf.hrefOf(s.open) }))) : [];
  // слова едут за выбранным вместе с полем; остановилось — встают заново
  const place = (key = sel?.key) => { const own = key === undefined ? undefined : box.current?.querySelector(`[data-step="${CSS.escape(key)}"], [data-part="${CSS.escape(key)}"], .star:not(.open)[data-place="${CSS.escape(key)}"], [data-near="${CSS.escape(key.replace(/^near /, ""))}"]`); return own?.querySelector(".star-pic, i, rect") ?? own ?? undefined; };
  const settled = useRef(0), follow = (fly: boolean) => { if (!sel) return; clearTimeout(settled.current); setTip(undefined); settled.current = window.setTimeout(() => put2.current(), fly ? 600 : 130); }, put2 = useRef(() => {});
  put2.current = () => { const el = place(); setTip(el && sel?.say && wide ? tipAt(box.current!, el, sel.say) : undefined); };
  const put = (v: View, fly: boolean) => {
    const deep = !!laid, k = Math.max(deep ? fit * 0.5 : 1, v.k), w = deep ? laid.w : size!.w, h = deep ? laid.h : size!.h, hold = (q: number, box: number, len: number, pad: number) => (len <= box ? (deep ? (box - len) / 2 : 0) : Math.min(pad, Math.max(box - len - pad, q)));
    const x = hold(v.x, size!.w, w * k, deep ? 40 : 0), y = deep && h * k > size!.h * 0.9 ? Math.min(Math.max(80, size!.h * 0.1), Math.max(size!.h * 0.94 - h * k, v.y)) : hold(v.y, size!.h, h * k, 0) + (deep ? size!.h * 0.03 : 0), el = deep ? sheet.current! : world.current!;
    view.current = { x, y, k }; el.classList.toggle("fly", fly); for (const [n, q] of [["--x", `${x}px`], ["--y", `${y}px`], ["--k", `${k}`]]) el.style.setProperty(n, q);
    if (!deep) setNear(k > ENTER);
    follow(fly);
  };
  const base = into ? full(into) : 1, whole = (s: Spot): View => { const k = full(s); return { x: size!.w / 2 - s.x * k, y: size!.h * 0.49 - s.y * k, k }; };
  // адрес сменился — поле летит туда; первый показ и новый размер окна — сразу на месте
  const shown = useRef<object>(undefined);
  useLayoutEffect(() => {
    if (!size) return;
    const fly = shown.current === size; shown.current = size; goal.current = undefined;
    const t = part && into && (placed.find((q) => q.id === part) ?? /* на рисунке её нет — лист открывается из середины */ into), w = world.current!; w.classList.toggle("deep", !!t);
    if (t) { const k = base * 4; for (const [n, q] of [["--x", `${size.w / 2 - t.x * k}px`], ["--y", `${size.h / 2 - t.y * k}px`], ["--k", `${k}`]]) w.style.setProperty(n, q); w.classList.toggle("fly", fly); setNear(true); } else if (into) put(whole(into), fly); else put({ x: 0, y: 0, k: 1 }, fly);
  }, [open, part, size, !!into, things.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (laid) put({ x: 40, y: size!.h, k: fit }, false); }, [laid, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (f: number, px: number, py: number, fly = false) => {
    const now = performance.now();
    if (!size || now < rest.current) return;
    const { x, y, k } = view.current, to = k * f, leave = (href: string) => { rest.current = now + REST; goal.current = undefined; void go(href); }, hand = (q: number): View => ({ k: q, x: px - ((px - x) * q) / k, y: py - ((py - y) * q) / k });
    if (part && (!laid || (f < 1 && to < fit * LEAVE))) { if (f < 1) leave(back); return; }
    if (into && !part && to < base * LEAVE) { leave(back); return; }
    const floor = part ? fit : base, aims = part ? inner.filter((a) => a.href) : into ? placed.filter((a) => a.href) : spots.map((s): Aim => ({ x: s.x, y: s.y, r: s.w / 2, id: s.p.path, href: s.p.href })), far = (s: Aim) => Math.hypot((px - x) / k - s.x, (py - y) / k - s.y), door = floor * (into ? DEEPER : ENTER), top = Math.max(into ? 0 : 1, to);
    const mine = hand(Math.min(top, part ? floor * 3 : Infinity)), s0 = aims.length ? aims.reduce((a, b) => (far(a) < far(b) ? a : b)) : undefined;
    // на листе, который читают, приближают и просто так: раскрывается то, что под рукой
    if (!s0 || top <= floor || (part && !(goal.current && now - goal.current.at <= PAUSE) && far(s0) > s0.r * 1.3)) { put(mine, fly); return; }
    // куда ведёт движение: то, что было под рукой в его начале. Приближаясь, поле само ставит его посередине — у края оно не обрезается
    if (!goal.current || now - goal.current.at > PAUSE) goal.current = { s: s0, at: now };
    goal.current.at = now;
    const { s } = goal.current;
    if (sel && sel.href !== s.href) onPick(undefined);
    if (top >= door) { leave(s.href!); return; }
    const u = (top - floor) / (door - floor); put({ k: top, x: mine.x * (1 - u) + (size.w / 2 - s.x * top) * u, y: mine.y * (1 - u) + (size.h / 2 - s.y * top) * u }, fly);
  };
  const latest = useRef(zoom), move = useRef((v: View) => put(v, false)); latest.current = zoom; move.current = (v) => put(v, false);
  useEffect(() => {
    const el = box.current!, off = new AbortController(), o = { passive: false, signal: off.signal }; let from: number | undefined, drag: { x: number; y: number; v: View } | undefined;
    const here = (x: number, y: number): [number, number] => { const r = el.getBoundingClientRect(); return [x - r.x, y - r.y]; };
    // колесо от себя — ближе, на себя — дальше
    el.addEventListener("wheel", (e) => { e.preventDefault(); latest.current(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.003)), ...here(e.clientX, e.clientY)); }, o);
    const span = ({ touches: [a, b] }: TouchEvent) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    el.addEventListener("touchstart", (e) => { if (e.touches.length === 2) from = span(e); }, { passive: true, signal: off.signal });
    el.addEventListener("touchmove", (e) => { if (e.touches.length !== 2 || !from) return; e.preventDefault(); el.classList.add("held"); const d = span(e), [a, b] = e.touches; latest.current(d / from, ...here((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)); from = d; }, o);
    el.addEventListener("pointerdown", (e) => { if (e.isPrimary && !(e.target as Element).closest("button")) drag = { x: e.clientX, y: e.clientY, v: view.current }; }, { signal: off.signal });
    el.addEventListener("pointermove", (e) => { if (!drag || !e.isPrimary || from) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 5) { el.classList.add("held"); move.current({ ...drag.v, x: drag.v.x + dx, y: drag.v.y + dy }); } }, { signal: off.signal });
    /* нажатие приходит следом за отпусканием: возили — это не вход */ const up = () => { drag = from = undefined; setTimeout(() => el.classList.remove("held"), 60); };
    for (const n of ["pointerup", "pointercancel", "pointerleave", "touchend"]) el.addEventListener(n, up, { signal: off.signal });
    return () => off.abort();
  }, []);
  const on = !into && sel ? sel.key : undefined, lit = on ? ties.filter((t) => t.from === on || t.to === on) : [], ways = [...main, ...lit.filter((t) => !main.includes(t))];
  /** «Ближе» ведёт к выбранному, а не выбрано ничего — в середину. */
  const centre = (f: number) => {
    rest.current = 0;
    if (f < 1 && (part || (into && view.current.k <= base * 1.01))) { void go(back); return; }
    const { x, y, k } = view.current, a = f > 1 && sel?.href ? (part ? inner : into ? placed : spots.map((s): Aim => ({ x: s.x, y: s.y, r: 0, id: s.p.path, href: s.p.href }))).find((q) => q.id === sel.key) : undefined;
    if (a) goal.current = { s: a, at: performance.now() };
    zoom(f, a ? x + a.x * k : size!.w / 2, a ? y + a.y * k : size!.h * 0.47, true);
  };
  /** Что под нажатием: имя — своё, рисунок — ближайший из тех, на чьё место попали; земля области не выбирается. */
  const hit = (e: { target: EventTarget; clientX: number; clientY: number }): Picked | undefined => {
    const el = e.target as Element, o = box.current!.getBoundingClientRect(), { x, y, k } = view.current, px = (e.clientX - o.x - x) / k, py = (e.clientY - o.y - y) / k, about = (say: string | undefined, m?: Marks) => [say, m && marksSay(m)].filter(Boolean).join(". ");
    const next = el.closest<HTMLElement>("[data-near]")?.dataset.near, q = next && places.find((o) => o.path === next);
    if (q) return { key: `near ${q.path}`, title: q.title, say: `${q.title}: ${[...q.gives.filter((g) => g.to === open), ...places.find((o) => o.path === open)!.gives.filter((g) => g.to === q.path)].map((g) => g.text).join("; ")}`, href: q.href };
    if (inPart && leaf?.runs) { const key = el.closest<SVGElement>("[data-step]")?.dataset.step; if (!key) return undefined; const [i, id] = key.split(" "), s = leaf.runs[Number(i)].steps.find((t) => t.id === id)!; return { key, title: s.title, say: s.tip ?? "", href: leaf.hrefOf(s.open) }; }
    if (into) {
      const list = inPart ? inner : placed, own = inPart ? leaf?.scene?.things ?? [] : things, named = el.closest(".at-thing > span")?.parentElement?.dataset.part, near = list.map((a) => ({ a, d: Math.hypot(px - a.x, py - a.y) / a.r })).sort((a, b) => a.d - b.d)[0];
      // чужое имя легло на середину рисунка — нажимали рисунок
      const id = near && (near.d <= 0.5 || (!named && near.d <= 1.3)) ? near.a.id : named, t = own.find((q) => q.id === id), n = t && nameOf(t);
      return n && { key: t.id, title: n.title, say: about(t.tip, n.marks), href: n.href };
    }
    const named = el.closest<HTMLElement>(".star-say .at-name, .star-say .sgs")?.closest<HTMLElement>(".star")?.dataset.place, s = spots.find((c) => c.p.path === named) ?? spots.filter((c) => Math.abs(px - c.x) < c.w / 2 && py > c.y - c.h / 2 && py < c.y + c.h / 2 + 44).sort((a, b) => Math.hypot(px - a.x, py - a.y) - Math.hypot(px - b.x, py - b.y))[0];
    return s && { key: s.p.path, title: s.p.title, say: about(s.p.about, s.p.marks), href: s.p.href };
  };
  /** Первое нажатие выбирает, второе по тому же ведёт внутрь, мимо — снимает. Пока поле летит или его везут, нажатия нет. */
  const press = (e: React.MouseEvent) => {
    const el = e.target as Element;
    if (el.closest(".fd-zoom") || e.ctrlKey || e.metaKey) return;
    const h = box.current!.classList.contains("held") || performance.now() < rest.current ? sel : hit(e.detail ? e : { target: el, ...centreOf(el) });
    if (h && h.key === sel?.key && h !== sel && el.closest("a.sg")) return; // знак выбранной области ведёт к её тикетам
    e.preventDefault(); e.stopPropagation();
    if (h === sel) return;
    if (h && h.key === sel?.key) { if (h.href) { rest.current = performance.now() + REST; void go(h.href); } else onPick(undefined); } else onPick(h);
  };
  // выбор живёт, пока открыт его лист: ушли, вернулись — чисто
  const level = `${open} ${leaf?.key ?? part}`, was = useRef(level);
  useLayoutEffect(() => { if (was.current !== level) { was.current = level; onPick(undefined); } }, [level]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { clearTimeout(settled.current); put2.current(); }, [sel?.key, sel?.say, laid, size]);
  useEffect(() => { const off = new AbortController(); addEventListener("keydown", (e) => { if (e.key === "Escape" && sel && !(e.target as Element).closest?.("textarea, input, [role=dialog]")) onPick(undefined); }, { signal: off.signal }); return () => off.abort(); }, [sel, onPick]);
  const p = into?.p, from = p ? places.filter((o) => o.gives.some((g) => g.to === p.path)) : [], next = p ? places.filter((o) => p.gives.some((g) => g.to === o.path)) : [], around = (word: string, l: Place[]) => l.length > 0 && <span className={word}>{l.map((q) => <Portrait key={q.path} p={q} on={sel?.key === `near ${q.path}`} />)}</span>;
  return (
    <div className={`fd-box${near ? " near" : ""}${inPart ? " in-part" : ""}`} ref={box} onDragStart={(e) => e.preventDefault()} onClickCapture={press} onKeyDown={(e) => { if (e.key === "Enter" && (e.target as Element).closest("[data-step]")) onPick(hit({ target: e.target, clientX: 0, clientY: 0 })); }}>
      <div className="fd-world" ref={world} inert={inPart}>
        {size && spots.length > 0 && <svg className="fd-ways" aria-hidden width={size.w} height={size.h}><defs><marker id="at-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1L9 5L0 9Z" /></marker></defs>{ways.map((t) => <path key={`${t.from} ${t.to}`} className={lit.includes(t) ? "on" : ""} d={arc(by.get(t.from)!, by.get(t.to)!)} markerEnd="url(#at-tip)" />)}</svg>}
        <div style={into ? { "--gap": `${(tight / W) * into.w}px` } as CSSProperties : undefined}>{spots.map((s) => <Star key={s.p.path} s={s} near={near} on={!into && sel?.key === s.p.path} picked={s === into && !part ? sel?.key : undefined} scene={s === into ? scene : undefined} nameOf={nameOf} />)}</div>
      </div>
      {inPart && laid && leaf && <div className="fd-sheet" ref={sheet} key={leaf.key}><div className="fd-in">{leaf.scene ? <Drawn scene={leaf.scene} nameOf={nameOf} picked={sel?.key} gap={tightOf(leaf.scene.things)} /> : <Flow runs={leaf.runs!} laid={laid} on={sel?.key} />}</div></div>}
      {!part && from.length + next.length > 0 && <nav className="fd-near" aria-label="Соседи">{around("in", from)}{from.length > 0 && <IconArrowRight size={16} />}<b className="fd-self" />{next.length > 0 && <IconArrowRight size={16} />}{around("out", next)}</nav>}
      <p className="fd-tip fd-probe" aria-hidden />
      {tip && <p className="fd-tip" role="status" style={{ left: tip.x, top: tip.y, width: tip.w }}>{tip.text}</p>}
      <div className="fd-zoom"><button type="button" aria-label="Ближе" onClick={() => centre(1.5)}><IconPlus size={17} /></button><button type="button" aria-label="Дальше" onClick={() => centre(1 / 1.5)}><IconMinus size={17} /></button></div>
    </div>
  );
}
