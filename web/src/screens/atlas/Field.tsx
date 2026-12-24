// Поле карты: проект → область → часть → её ход, одним приближением. Области стоят на своих местах, вошли — рисунок во всё поле, у предметов имена; подошли к
// предмету — его ход схемой. О тикетах, записях и адресах поле не знает: знаки и ссылки ему отдаёт экран.
import { useComputedColorScheme } from "@mantine/core";
import { IconArrowRight, IconMinus, IconPlus } from "@tabler/icons-react";
import { type CSSProperties, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Flow } from "./Flow.tsx";
import { layOf, type Run } from "./flow.ts";
import { CUT, H, useScene, W } from "./scene.ts";
import { type Marks, Signs } from "./Signs.tsx";
import "./atlas.css";

export type Place = { path: string; title: string; about?: string; marks: Marks; /** адрес страницы со сценой */ scene?: string; /** кому и что даёт */ gives: Array<{ to: string; text: string }>; /** её адрес на карте */ href: string };
/** Предмет сцены — часть: имя, знаки и её адрес на карте. */
export type Named = { title: string; href: string; marks: Marks };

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
type View = { x: number; y: number; k: number };
type Spot = { p: Place; x: number; y: number; w: number; h: number };
type Aim = { x: number; y: number; href: string };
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

function Star({ s, near, open, dim, word, names }: { s: Spot; near: boolean; open: boolean; dim?: boolean; /** что идёт по пути к выбранной */ word?: string; names?: Map<string, Named> }) {
  const { p } = s, scene = useScene(p.scene), dark = useComputedColorScheme("light") === "dark";
  return (
    <article className={`star${dim ? " dim" : ""}${open ? " open" : ""}`} data-place={p.path} style={{ left: s.x, top: s.y, "--w": `${s.w}px`, "--h": `${s.h}px` } as CSSProperties}>
      <div className="star-pic">{scene ? <img src={open ? scene.bare(dark) : scene.paint(dark, near)} alt="" draggable={false} /> : <i />}
        {open && names && scene?.things.filter((t) => names.has(t.id)).map((t) => { const n = names.get(t.id)!; return <Link key={t.id} to={n.href} data-tip={t.tip} className="at-thing" style={{ left: `${(t.x / W) * 100}%`, top: `${((t.y - t.r) / H) * 100}%`, "--dy": `${(t.r / H) * 200}` } as CSSProperties}><i><img src={scene.one(dark, t)} alt="" draggable={false} style={{ width: `${CUT * 100}%`, margin: `${(1 - CUT) * 50}%` }} /></i><span><b>{n.title}</b><Signs m={n.marks} /></span></Link>; })}
      </div>
      <div className="star-say"><Link to={p.href} className="at-name" tabIndex={near ? -1 : undefined}>{p.title}</Link>{word ? <p className="star-word">{word}</p> : <Signs m={p.marks} />}</div>
    </article>
  );
}
/** Сосед открытой области: портрет вместо имени. */
function Portrait({ p, text }: { p: Place; text: string }) { const scene = useScene(p.scene), dark = useComputedColorScheme("light") === "dark"; return <Link to={p.href} data-tip={`${p.title}: ${text}`} aria-label={p.title}>{scene ? <img src={scene.paint(dark, false)} alt="" /> : p.title}</Link>; }

/** Слова о том, что под указателем, — рядом и никогда на рисунке: ближайшее место поля, где они никого не накрывают. Издали рисунки — области с именами, внутри — вся
 *  сцена, у хода — его шаги и слова стрелок. Свободного нет — где накрывают меньше всего. */
type Tip = { text: string; x: number; y: number; w: number };
const BUSY = ".star:not(.open) .star-pic, .star:not(.open) .star-say, .star.open .star-pic, .star.open .at-thing > span, .fl-step rect, .fl-head, .fl-word, .fd-near, .fd-zoom, .mv-top, .mv-chat .dock, .mv-chat .in, .mv-chat .out";
function tipAt(box: HTMLElement, el: Element, text: string): Tip {
  const o = box.getBoundingClientRect(), t = el.getBoundingClientRect(), /* тесно — можно выйти за поле, на пустое место рядом */ edge = innerWidth, near = box.classList.contains("near"), flow = box.classList.contains("in-part");
  const busy = [...box.closest(".mv")!.querySelectorAll(BUSY)].flatMap((e) => { if (flow ? e.closest(".fd-world") : near && e.closest(".star:not(.open)")) return []; const r = e.getBoundingClientRect(); return r.width && r.right > o.left && r.left < edge && r.bottom > o.top && r.top < o.bottom ? [r] : []; });
  const probe = box.querySelector<HTMLElement>(".fd-probe")!; probe.textContent = text;
  let best: (Tip & { cost: number }) | undefined;
  for (const w of text.length > 150 ? [420, 270, 640] : [270, 200, 150]) { probe.style.width = `${w}px`; const h = probe.offsetHeight; for (let y = o.top + 6; y <= o.bottom - h - 6; y += 10) for (let x = o.left + 6; x <= edge - w - 6; x += 12) {
    const gap = Math.hypot(Math.max(t.left - x - w, x - t.right, 0), Math.max(t.top - y - h, y - t.bottom, 0)), over = [...busy, t].reduce((n, r) => n + Math.max(0, Math.min(x + w, r.right + 4) - Math.max(x, r.left - 4)) * Math.max(0, Math.min(y + h, r.bottom + 4) - Math.max(y, r.top - 4)), 0), cost = over * 10 + gap + Math.abs(x + w / 2 - t.x - t.width / 2) * 0.15 + (x + w > o.right ? 60 : 0);
    if (!best || cost < best.cost) best = { text, x, y, w, cost };
  } }
  return best ?? { text, x: o.left + 6, y: o.top + 6, w: 200 };
}

export function Field({ places, open, part, wide, names, runs, step, onStep, back }: { places: Place[]; /** область, в которую вошли */ open?: string; /** часть, в которую вошли */ part?: string; wide: boolean; names?: Map<string, Named>; /** ходы части; ещё читаются — нет */ runs?: Run[]; step?: string; onStep: (key?: string) => void; /** на уровень выше */ back: string }) {
  const box = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null), view = useRef<View>({ x: 0, y: 0, k: 1 }), rest = useRef(0), goal = useRef<{ s: Aim; at: number }>(undefined), go = useNavigate(), [size, setSize] = useState<{ w: number; h: number }>(), [near, setNear] = useState(false), [on, pick] = useState<string>(), [tip, setTip] = useState<Tip>();
  useLayoutEffect(() => { const el = box.current!, see = () => setSize((s) => (s && s.w === el.clientWidth && s.h === el.clientHeight ? s : { w: el.clientWidth, h: el.clientHeight })), eye = new ResizeObserver(see); see(); eye.observe(el); return () => eye.disconnect(); }, []);
  const spots = useMemo(() => (size ? places.map((p, i): Spot => { const [x, y] = slot(i, wide), w = Math.min((size.w * (wide ? PIC.wide : PIC.slim)) / 100, size.h * 0.24) * (i ? 1 : PIC.first); return { p, x: (x * size.w) / 100, y: (y * size.h) / 100 - (wide ? 14 : 12), w, h: (w * H) / W }; }) : []), [places, size, wide]), by = useMemo(() => new Map(spots.map((s) => [s.p.path, s])), [spots]);
  const ties = useMemo(() => places.flatMap((p) => p.gives.flatMap((g): Tie[] => (places.some((o) => o.path === g.to) ? [{ from: p.path, to: g.to, text: g.text }] : []))), [places]);
  // главные: у области посередине — через неё идёт всё; место осталось — другие, если никого не пересекают
  const main = useMemo(() => { const hub = places[0]?.path, keep: Tie[] = []; if (spots.length) for (const t of [...ties].sort((a, b) => Number(b.from === hub || b.to === hub) - Number(a.from === hub || a.to === hub))) if (keep.length < MAIN && !keep.some((o) => cross(o, t, by) || (o.from === t.to && o.to === t.from))) keep.push(t); return keep; }, [ties, spots, by, places]);
  const into = spots.find((s) => s.p.path === open), scene = useScene(into?.p.scene), things = (scene?.things ?? []).filter((t) => names?.has(t.id));
  const tight = Math.min(W, ...things.flatMap((t, i) => things.slice(i + 1).flatMap((o) => (Math.abs(t.y + t.r - o.y - o.r) < 80 ? Math.abs(t.x - o.x) : [])))), full = (s: Spot) => Math.min((size!.w * (wide ? 0.96 : 0.9)) / s.w, (size!.h * 0.86) / s.h);
  const placed = things.map((t): Aim => ({ x: into!.x + (t.x / W - 0.5) * into!.w, y: into!.y + (t.y / H - 0.5) * into!.h, href: names!.get(t.id)!.href })), inPart = !!part && !!into, laid = useMemo(() => (inPart && runs?.length && size ? layOf(runs, { w: size.w * 0.94, h: size.h * 0.84 }, wide) : undefined), [inPart, runs, size, wide]);
  // мельче читать нельзя: ходов много — поле возят
  const fit = laid && size ? Math.max(wide ? 0.94 : 0, Math.min((size.w * 0.94) / laid.w, wide ? (size.h * 0.84) / laid.h : 9, 1.7)) : 1;
  const put = (v: View, fly: boolean) => {
    const deep = !!laid, k = Math.max(deep ? fit * 0.5 : 1, v.k), w = deep ? laid.w : size!.w, h = deep ? laid.h : size!.h, hold = (q: number, box: number, len: number, pad: number) => (len <= box ? (deep ? (box - len) / 2 : 0) : Math.min(pad, Math.max(box - len - pad, q)));
    const x = hold(v.x, size!.w, w * k, deep ? 40 : 0), y = deep && h * k > size!.h * 0.9 ? Math.min(Math.max(80, size!.h * 0.1), Math.max(size!.h * 0.94 - h * k, v.y)) : hold(v.y, size!.h, h * k, 0) + (deep ? size!.h * 0.03 : 0), el = deep ? sheet.current! : world.current!;
    view.current = { x, y, k }; el.classList.toggle("fly", fly); for (const [n, q] of [["--x", `${x}px`], ["--y", `${y}px`], ["--k", `${k}`]]) el.style.setProperty(n, q);
    if (!deep) setNear(k > ENTER);
    if (k > 1.05) pick(undefined);
    setTip(undefined);
  };
  const base = into ? full(into) : 1, whole = (s: Spot): View => { const k = full(s); return { x: size!.w / 2 - s.x * k, y: size!.h * 0.49 - s.y * k, k }; };
  // адрес сменился — поле летит туда; первый показ и новый размер окна — сразу на месте
  const shown = useRef<object>(undefined);
  useLayoutEffect(() => {
    if (!size) return;
    const fly = shown.current === size; shown.current = size; pick(undefined); goal.current = undefined;
    const t = part && placed[things.findIndex((q) => q.id === part)], w = world.current!; w.classList.toggle("deep", !!t);
    if (t) { const k = base * 4; for (const [n, q] of [["--x", `${size.w / 2 - t.x * k}px`], ["--y", `${size.h / 2 - t.y * k}px`], ["--k", `${k}`]]) w.style.setProperty(n, q); w.classList.toggle("fly", fly); setNear(true); } else if (into) put(whole(into), fly); else put({ x: 0, y: 0, k: 1 }, fly);
  }, [open, part, size, !!into, things.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { if (laid) put({ x: 40, y: size!.h, k: fit }, false); }, [laid, fit]); // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (f: number, px: number, py: number, fly = false) => {
    const now = performance.now();
    if (!size || now < rest.current) return;
    const { x, y, k } = view.current, to = k * f, leave = (href: string) => { rest.current = now + REST; goal.current = undefined; void go(href); }, hand = (q: number): View => ({ k: q, x: px - ((px - x) * q) / k, y: py - ((py - y) * q) / k });
    if (part) { if (f < 1 && (!laid || to < fit * LEAVE)) leave(back); else if (laid) put(hand(Math.min(to, fit * 3)), fly); return; }
    if (into && to < base * LEAVE) { leave(back); return; }
    const aims = into ? placed : spots.map((s): Aim => ({ x: s.x, y: s.y, href: s.p.href })), far = (s: Aim) => Math.hypot((px - x) / k - s.x, (py - y) / k - s.y), door = base * (into ? DEEPER : ENTER), top = Math.max(into ? 0 : 1, to);
    if (!aims.length || top <= base) { put(hand(top), fly); return; }
    // куда ведёт движение: то, что было под рукой в его начале. Приближаясь, поле само ставит его посередине — у края оно не обрезается
    if (!goal.current || now - goal.current.at > PAUSE) goal.current = { s: aims.reduce((a, b) => (far(a) < far(b) ? a : b)), at: now };
    goal.current.at = now;
    const { s } = goal.current;
    if (top >= door) { leave(s.href); return; }
    const u = (top - base) / (door - base), mine = hand(top); put({ k: top, x: mine.x * (1 - u) + (size.w / 2 - s.x * top) * u, y: mine.y * (1 - u) + (size.h / 2 - s.y * top) * u }, fly);
  };
  const latest = useRef(zoom), move = useRef((v: View) => put(v, false)); latest.current = zoom; move.current = (v) => put(v, false);
  useEffect(() => {
    const el = box.current!, off = new AbortController(), o = { passive: false, signal: off.signal }; let from: number | undefined, drag: { x: number; y: number; v: View } | undefined;
    const here = (x: number, y: number): [number, number] => { const r = el.getBoundingClientRect(); return [x - r.x, y - r.y]; };
    // колесо от себя — ближе, на себя — дальше
    el.addEventListener("wheel", (e) => { e.preventDefault(); latest.current(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * (e.ctrlKey ? 0.012 : 0.003)), ...here(e.clientX, e.clientY)); }, o);
    const span = ({ touches: [a, b] }: TouchEvent) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    el.addEventListener("touchstart", (e) => { if (e.touches.length === 2) from = span(e); }, { passive: true, signal: off.signal });
    el.addEventListener("touchmove", (e) => { if (e.touches.length !== 2 || !from) return; e.preventDefault(); const d = span(e), [a, b] = e.touches; latest.current(d / from, ...here((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)); from = d; }, o);
    el.addEventListener("pointerdown", (e) => { if (e.isPrimary && !(e.target as Element).closest("button")) drag = { x: e.clientX, y: e.clientY, v: view.current }; }, { signal: off.signal });
    el.addEventListener("pointermove", (e) => { if (!drag || !e.isPrimary || from) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; if (Math.hypot(dx, dy) > 5) { el.classList.add("held"); move.current({ ...drag.v, x: drag.v.x + dx, y: drag.v.y + dy }); } }, { signal: off.signal });
    /* нажатие приходит следом за отпусканием: возили — это не вход */ const up = () => { drag = from = undefined; setTimeout(() => el.classList.remove("held"), 60); };
    for (const n of ["pointerup", "pointercancel", "pointerleave", "touchend"]) el.addEventListener(n, up, { signal: off.signal });
    return () => off.abort();
  }, []);
  const look = ({ target }: { target: EventTarget }) => { const cell = (target as Element).closest<HTMLElement>(".star"); if (wide && !into && view.current.k < 1.05) pick(cell?.dataset.place); }, lit = on ? ties.filter((t) => t.from === on || t.to === on) : [], ways = [...main, ...lit.filter((t) => !main.includes(t))];
  const centre = (f: number) => { rest.current = 0; if (f < 1 && (part || (into && view.current.k <= base * 1.01))) { void go(back); return; } zoom(f, size!.w / 2, size!.h * 0.47, true); };
  // выбранный шаг держит слова у себя, под указателем — пока он там
  const said = (el?: Element | null) => { const t = el?.getAttribute("data-tip"); setTip(t && wide ? tipAt(box.current!, el!.querySelector("i, rect") ?? el!, t) : undefined); };
  const settle = () => said(step === undefined ? undefined : box.current?.querySelector(`[data-step="${CSS.escape(step)}"]`));
  useEffect(settle, [step, laid, open, part]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = into?.p, around = (word: string, l: Array<[Place, string]>) => l.length > 0 && <span className={word}>{l.map(([q, t]) => <Portrait key={q.path} p={q} text={t} />)}</span>;
  return (
    <div className={`fd-box${near ? " near" : ""}${inPart ? " in-part" : ""}`} ref={box} onPointerOver={(e) => { look(e); if (e.pointerType === "mouse") { const el = (e.target as Element).closest("[data-tip]"); if (el) said(el); else settle(); } }} onPointerLeave={() => { pick(undefined); settle(); }} onFocus={look} onBlur={() => pick(undefined)} onDragStart={(e) => e.preventDefault()} onClickCapture={(e) => { if (box.current!.classList.contains("held")) { e.preventDefault(); e.stopPropagation(); } }}>
      <div className="fd-world" ref={world} inert={inPart}>
        {size && spots.length > 0 && <svg className="fd-ways" aria-hidden width={size.w} height={size.h}><defs><marker id="at-tip" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1L9 5L0 9Z" /></marker></defs>{ways.map((t) => <path key={`${t.from} ${t.to}`} className={on ? (lit.includes(t) ? "on" : "off") : ""} d={arc(by.get(t.from)!, by.get(t.to)!)} markerEnd="url(#at-tip)" />)}</svg>}
        <div style={into ? { "--gap": `${(tight / W) * into.w}px` } as CSSProperties : undefined}>{spots.map((s) => { const tie = on && on !== s.p.path ? lit.filter((t) => t.from === s.p.path || t.to === s.p.path) : undefined; return <Star key={s.p.path} s={s} near={near} open={s === into} dim={!!tie && !tie.length} word={tie?.map((t) => t.text).join("; ")} names={s === into ? names : undefined} />; })}</div>
      </div>
      {inPart && laid && runs && <div className="fd-sheet" ref={sheet} key={part}><div className="fd-in"><Flow runs={runs} laid={laid} on={step} pick={onStep} /></div></div>}
      {p && !part && <nav className="fd-near" aria-label="Соседи">{around("in", places.flatMap((o) => o.gives.filter((g) => g.to === p.path).map((g): [Place, string] => [o, g.text])))}<IconArrowRight size={16} /><b className="fd-self" /><IconArrowRight size={16} />{around("out", p.gives.flatMap((g) => { const o = places.find((q) => q.path === g.to); return o ? [[o, g.text] as [Place, string]] : []; }))}</nav>}
      <p className="fd-tip fd-probe" aria-hidden />
      {tip && <p className="fd-tip" role="status" style={{ left: tip.x, top: tip.y, width: tip.w }}>{tip.text}</p>}
      <div className="fd-zoom"><button type="button" aria-label="Ближе" onClick={() => centre(1.5)}><IconPlus size={17} /></button><button type="button" aria-label="Дальше" onClick={() => centre(1 / 1.5)}><IconMinus size={17} /></button></div>
    </div>
  );
}
