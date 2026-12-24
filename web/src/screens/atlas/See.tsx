// Лист «Вижу так»: нынешний ход части, который человек правит прямо на нём. Кому уходит, что с ответом и какие ходы есть — говорит экран.
import { Textarea } from "@mantine/core";
import { IconArrowBackUp, IconArrowRight, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react";
import { type PointerEvent, type ReactNode, useRef, useState } from "react";
import { after, drop, dropWay, frameOf, join, line, move, name, rows, type Run, SIDE, type Sketch, unlike, wordAt } from "./see.ts";

type Pick = { step?: string; way?: number };
/** Рисунок: чистый — для показа, с pick — под рукой. */
export function Drawn({ k, pick, join: from }: { k: Sketch; pick?: Pick; join?: boolean }) {
  const by = new Map(k.steps.map((s) => [s.id, s]));
  return (
    <>
      {k.ways.map((w, i) => {
        const a = by.get(w.a), b = by.get(w.b);
        if (!a || !b) return null;
        const { d, round } = line(a, b, k.steps);
        // снятую связь, на место которой встал шаг, вокруг него не ведут: она только путала бы
        if (round && (w.cut || a.cut || b.cut)) return null;
        return <g key={i} data-way={i} className={`sk-way ${w.add ? "add" : w.cut || a.cut || b.cut ? "cut" : ""} ${pick?.way === i ? "on" : ""}`}><path className="sk-hit" d={d} /><path d={d} /></g>;
      })}
      {k.steps.map((s) => (
        <g key={s.id} data-step={s.id} className={`sk-step ${s.kind ?? ""} ${s.cut ? "cut" : s.add ? "add" : s.was !== undefined ? "new" : ""} ${pick?.step === s.id ? (from ? "from" : "on") : ""}`}>
          <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={10} />
          {rows(s.t || "новый шаг", s.w).map((t, i, l) => <text key={i} x={s.x + s.w / 2} y={s.y + s.h / 2 + 4.5 + (i - (l.length - 1) / 2) * 15}>{t}</text>)}
          {s.cut && <path className="sk-x" d={`M${s.x + 8} ${s.y + s.h - 6}L${s.x + s.w - 8} ${s.y + 6}`} />}
        </g>
      ))}
      {/* слово стрелки — поверх шагов: между близкими ему тесно */}
      {k.ways.map((w, i) => { const a = by.get(w.a), b = by.get(w.b); if (!w.word || !a || !b) return null; const [x, y] = wordAt(a, b, k.steps); return <text key={`w${i}`} className="sk-word" x={x} y={y}>{w.word}</text>; })}
      {k.ink.map((l, i) => <polyline key={i} points={l.map((p) => p.join(",")).join(" ")} />)}
    </>
  );
}

/** Лист помнит начатое сам: проект под ним живёт, и пришедший тикет или правка записи рисунка не сбрасывают. Другой ход — другой key.
 *  head — шапка экрана; picks — части и ходы, из которых выбирают; note — кто возьмёт и что заденет; send — ушло ли. */
export function See({ run, wait, head, picks, note, send }: { run?: Run; /** ход ещё читается */ wait?: boolean; head: ReactNode; picks: ReactNode; note: ReactNode; send: (k: Sketch | undefined, words: string) => Promise<void> }) {
  const [now, set] = useState(run?.sketch.steps.length ? run.sketch : undefined), [past, setPast] = useState<Sketch[]>([]), [pick, choose] = useState<Pick>({}), [mode, turn] = useState<"join" | "ink">(), [words, say] = useState(""), [busy, setBusy] = useState(false);
  const svg = useRef<SVGSVGElement>(null), hand = useRef<{ id?: string; dx: number; dy: number; from: Sketch; far?: boolean }>(undefined), field = useRef<HTMLInputElement>(null), typed = useRef(false), n = useRef(0);
  const step = now?.steps.find((s) => s.id === pick.step), way = pick.way === undefined ? undefined : now?.ways[pick.way], lines = now ? unlike(now) : [];
  const put = (k: Sketch) => { setPast((p) => [...p, now!]); set(k); };
  const at = (e: PointerEvent) => { const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.current!.getScreenCTM()!.inverse()); return [Math.round(q.x), Math.round(q.y)] as [number, number]; };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    if (!now) return;
    const el = e.target as Element, id = el.closest<SVGElement>("[data-step]")?.dataset.step, w = el.closest<SVGElement>("[data-way]")?.dataset.way, [x, y] = at(e);
    if (mode === "ink") { e.currentTarget.setPointerCapture(e.pointerId); hand.current = { dx: 0, dy: 0, from: now, far: true }; set({ ...now, ink: [...now.ink, [[x, y]]] }); return; }
    if (mode === "join") { if (id && pick.step) put(join(now, pick.step, id)); turn(undefined); return; }
    choose(id ? { step: id } : w ? { way: Number(w) } : {});
    if (id) { const s = now.steps.find((q) => q.id === id)!; e.currentTarget.setPointerCapture(e.pointerId); hand.current = { id, dx: x - s.x, dy: y - s.y, from: now }; }
  };
  const drag = (e: PointerEvent) => {
    const h = hand.current;
    if (!h || !now) return;
    const [x, y] = at(e);
    if (!h.id) { set({ ...now, ink: [...now.ink.slice(0, -1), [...now.ink.at(-1)!, [x, y]]] }); return; }
    const s = h.from.steps.find((q) => q.id === h.id)!;
    // дрогнувший палец шаг не двигает
    if (!h.far && Math.hypot(x - h.dx - s.x, y - h.dy - s.y) < 6) return;
    h.far = true; set(move(h.from, h.id, x - h.dx, y - h.dy));
  };
  const up = () => { const h = hand.current; hand.current = undefined; if (h?.far) setPast((p) => [...p, h.from]); };
  const add = () => { const id = `new${++n.current}`; put(after(now!, step?.cut ? undefined : step, id)); choose({ step: id }); requestAnimationFrame(() => field.current?.focus()); };
  const go = async () => { if (busy || (!lines.length && !words.trim())) return; setBusy(true); await send(lines.length ? now : undefined, words.trim()); setBusy(false); };
  const f = now && frameOf(now);
  return (
    <section className="at-in see" aria-label="Вижу так">
      {head}
      <div className="see-picks">{picks}</div>
      {now && f ? <svg ref={svg} className={`sk ${mode ?? ""}`} viewBox={`${-SIDE} 0 ${f.w + SIDE} ${f.h}`} style={{ maxWidth: f.w * 1.25 }} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}><Drawn k={now} pick={pick} join={mode === "join"} /></svg> : <div className="sk-none">{wait ? "" : "Рисунка нет — скажите словами"}</div>}
      {now && <div className="see-bar">
        {mode === "join" ? <span>Куда ведёт стрелка — нажмите на шаг</span> : mode === "ink" ? <span>Рисуйте прямо на схеме</span> : step ? <>
          <input ref={field} aria-label="Имя шага" placeholder="Что здесь происходит" value={step.t} disabled={step.cut} onBlur={() => { typed.current = false; }} onChange={(e) => { const next = name(now, step.id, e.currentTarget.value); if (typed.current) set(next); else (typed.current = true, put(next)); }} />
          <button type="button" onClick={add} disabled={step.cut}><IconPlus size={16} />Шаг после</button>
          <button type="button" onClick={() => turn("join")} disabled={step.cut}><IconArrowRight size={16} />Стрелка</button>
          <button type="button" className="bad" onClick={() => { put(drop(now, step.id)); if (step.add) choose({}); }}><IconTrash size={16} />{step.cut ? "Вернуть" : "Убрать"}</button>
        </> : way ? <button type="button" className="bad" onClick={() => { put(dropWay(now, pick.way!)); choose({}); }}><IconTrash size={16} />{way.cut ? "Вернуть связь" : "Убрать связь"}</button>
          : <><span>Нажмите на шаг или стрелку</span><button type="button" onClick={add}><IconPlus size={16} />Шаг</button></>}
        <i />
        <button type="button" aria-pressed={mode === "ink"} aria-label="От руки" title="От руки" onClick={() => (choose({}), turn(mode === "ink" ? undefined : "ink"))}><IconPencil size={16} /></button>
        <button type="button" aria-label="Отменить" title="Отменить" disabled={!past.length} onClick={() => { set(past.at(-1)); setPast(past.slice(0, -1)); choose({}); turn(undefined); }}><IconArrowBackUp size={16} /></button>
      </div>}
      {lines.length > 0 && <ul className="see-lines" aria-label="Что меняется">{lines.map((l) => <li key={l}>{l}</li>)}</ul>}
      <form className="see-send" onSubmit={(e) => (e.preventDefault(), void go())}>
        <Textarea autosize minRows={1} maxRows={5} aria-label="Словами" placeholder="Чего на рисунке нет: срок, как часто, о ком, что при отказе" value={words} onChange={(e) => say(e.currentTarget.value)} />
        <button type="submit" disabled={busy || (!lines.length && !words.trim())}>Отправить</button>
        <small>{note}</small>
      </form>
    </section>
  );
}
