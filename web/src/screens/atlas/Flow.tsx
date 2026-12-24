// Ходы схемой: вопрос, конец и тупик — знаком и цветом; у шага со своим листом — уголок. Выбирает шаг поле — оно же говорит о нём.
import { type Laid, type Run } from "./flow.ts";

const SIGN = { ask: "?", good: "✓", stop: "–" };
export function Flow({ runs, laid, on }: { runs: Run[]; laid: Laid; /** выбранный шаг: ход и он сам */ on?: string }) {
  return (
    <svg className="fl" width={laid.w} height={laid.h} viewBox={`0 0 ${laid.w} ${laid.h}`}>
      <defs><marker id="fl-tip" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" /></marker></defs>
      {runs.map((r, i) => (
        <g key={i} transform={`translate(${laid.at[i].x} ${laid.at[i].y})`}>
          <text className="fl-head" x={r.w / 2} y={-14}>{r.title}</text>
          {r.ways.map((w, n) => <path key={n} className="fl-way" d={w.d} markerEnd="url(#fl-tip)" />)}
          {r.steps.map((s) => { const key = `${i} ${s.id}`; return (
            <g key={s.id} className={`fl-step ${s.kind ?? ""}${on === key ? " on" : ""}`} data-step={key} role="button" tabIndex={0} aria-label={s.title}>
              <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={s.kind === "ask" ? Math.min(s.h / 2, 24) : 10} />
              {s.lines.map((l, n) => <text key={n} x={s.x + s.w / 2} y={s.y + s.h / 2 + 4.5 + (n - (s.lines.length - 1) / 2) * 16}>{l}</text>)}
              {s.kind && <><circle className="fl-dot" cx={s.x + 3} cy={s.y + 3} r={9} /><text className="fl-sign" x={s.x + 3} y={s.y + 7.5}>{SIGN[s.kind]}</text></>}
              {s.open && <path className="fl-more" d={`M${s.x + s.w - 17} ${s.y + s.h}L${s.x + s.w} ${s.y + s.h - 17}V${s.y + s.h - 8}Q${s.x + s.w} ${s.y + s.h} ${s.x + s.w - 8} ${s.y + s.h}Z`} />}
            </g>
          ); })}
          {r.ways.map((w, n) => w.word && <text key={n} className="fl-word" x={w.word.x} y={w.word.y}>{w.word.t}</text>)}
        </g>
      ))}
    </svg>
  );
}
