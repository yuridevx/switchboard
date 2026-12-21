// Усилие словом и ступеньками. Какие уровни есть у модели, говорит её каталог — правилом договора effortsOf.
import { CLAUDE } from "@sb/protocol";
import { useEfforts } from "./ModelPicker.tsx";

/** Слова уровней усилия. Какие уровни есть у модели, говорит её каталог (effortsOf); незнакомый уровень — словом провайдера. */
const EFFORT_WORD: Record<string, string> = { minimal: "минимальное", low: "низкое", medium: "среднее", high: "высокое", xhigh: "очень высокое", max: "предельное", ultra: "ультра", persistent: "непрерывное" };
export const effortWord = (level: string) => EFFORT_WORD[level] ?? level;
/** Усилие ступеньками: ступенек — сколько уровней у модели, закрашено — до выбранного; ни одной — как у модели. */
export function EffortBars({ level, of }: { level: number; of: number }) {
  const w = of * 4 - 1;
  return (
    <svg className="effort" width={w} height="12" viewBox={`0 0 ${w} 12`} aria-hidden="true">
      {Array.from({ length: of }, (_, i) => <rect key={i} x={i * 4} y={11 - Math.round(((i + 1) * 11) / of)} width="3" height={Math.round(((i + 1) * 11) / of)} rx="1" className={i < level ? "on" : undefined} />)}
    </svg>
  );
}
/** Усилие субагента — теми же ступеньками, что у сессии: только когда сессия назвала его во входе вызова (effort). Ступеньки — уровни
 *  модели субагента из каталога Claude. Не названо, модели нет в каталоге или уровня у неё нет — ничего: ни прочерка, ни серых ступенек. */
export function AgentEffort({ effort, model }: { effort: unknown; model?: string }) {
  const { levels } = useEfforts(CLAUDE, model);
  const at = levels.findIndex((l) => l.level === effort);
  if (at < 0) return null;
  const word = effortWord(levels[at]!.level);
  return <span className="effortmark" role="img" aria-label={`усилие ${word}`} title={`усилие ${word}`}><EffortBars level={at + 1} of={levels.length} /></span>;
}
