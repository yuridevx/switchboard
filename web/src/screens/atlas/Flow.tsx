// Ходы части схемой: вопрос, удача и отказ — знаком и цветом; нажали на шаг — он скажет о себе и станет местом разговора.
import { type Laid, type Run } from "./flow.ts";

const SIGN = { ask: "?", good: "✓", bad: "×" };
export function Flow({ runs, laid, on, pick }: { runs: Run[]; laid: Laid; /** выбранный шаг: ход и он сам */ on?: string; pick: (key?: string) => void }) {
  return (
    <svg className="fl" width={laid.w} height={laid.h} viewBox={`0 0 ${laid.w} ${laid.h}`} onClick={() => pick(undefined)}>
      <defs><marker id="fl-tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" /></marker></defs>
      {runs.map((r, i) => (
        <g key={i} transform={`translate(${laid.at[i].x} ${laid.at[i].y})`}>
          <text className="fl-head" x={r.w / 2} y={-14}>{r.title}</text>
          {r.ways.map((w, n) => <path key={n} className={`fl-way${w.dash ? " dash" : ""}`} d={w.d} markerEnd="url(#fl-tip)" />)}
          {r.steps.map((s) => { const key = `${i} ${s.id}`; return (
            <g key={s.id} className={`fl-step ${s.kind ?? ""}${on === key ? " on" : ""}`} data-step={key} data-tip={s.tip} role="button" tabIndex={0} aria-label={s.lines.map((l) => l.t).join(" ")} onClick={(e) => { e.stopPropagation(); pick(on === key ? undefined : key); }} onKeyDown={(e) => { if (e.key === "Enter") pick(key); }}>
              <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.kind === "ask" ? Math.min(s.h / 2, 24) : 10} />
              {s.lines.map((l, n) => <text key={n} x={l.x} y={l.y}>{l.t}</text>)}
              {s.kind && <><circle className="fl-dot" cx={s.x + 3} cy={s.y + 3} r={9} /><text className="fl-sign" x={s.x + 3} y={s.y + 7.5}>{SIGN[s.kind]}</text></>}
            </g>
          ); })}
          {r.ways.flatMap((w, n) => w.words.map((t, m) => <text key={`${n} ${m}`} className="fl-word" x={t.x} y={t.y}>{t.t}</text>))}
        </g>
      ))}
    </svg>
  );
}
