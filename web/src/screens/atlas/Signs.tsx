// Знаки карты — одни на всех её уровнях: что в работе, чего ждут, где беда, кто отвечает, есть ли цель. Число — рядом со знаком, слова — под указателем.
import { IconAlertTriangleFilled, IconClock, IconFlagFilled, IconPlayerPlayFilled, IconUserFilled, IconUserOff } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { plural } from "../../lib/time.ts";

export type Marks = { work: number; wait: number; bad: number; /** почему беда — словами */ why?: string; goal?: string; /** хозяин; нет его — null; уровень, где его не бывает, — не сказано */ owner?: string | null; /** к тикетам */ to?: (what: "work" | "wait" | "bad") => string };
/** Знаки словами — у выбранного: наведение на карте ничего не показывает. */
export const marksSay = (m: Marks): string => [m.work > 0 && `${m.work} в работе`, m.wait > 0 && `${m.wait} ${plural(m.wait, "ждёт", "ждут", "ждут")}`, m.bad > 0 && (m.why ?? `${m.bad} ${plural(m.bad, "стоит", "стоят", "стоят")}`), m.goal && `цель: ${m.goal}`, m.owner !== undefined && (m.owner ? `отвечает ${m.owner}` : "никто не отвечает")].filter(Boolean).join(" · ");
export function Signs({ m, className = "" }: { m: Marks; className?: string }) {
  const one = (what: "work" | "wait" | "bad", icon: ReactNode, title: string) => { const n = m[what], to = m.to?.(what), body = <>{icon}<b>{n}</b></>; return n > 0 && (to ? <Link key={what} to={to} className={`sg ${what}`} aria-label={title}>{body}</Link> : <span key={what} className={`sg ${what}`} aria-label={title}>{body}</span>); };
  return (
    <span className={`sgs ${className}`}>
      {one("work", <IconPlayerPlayFilled size={13} />, `${m.work} в работе`)}
      {one("wait", <IconClock size={14.5} stroke={2.3} />, `${m.wait} ${plural(m.wait, "ждёт", "ждут", "ждут")}`)}
      {one("bad", <IconAlertTriangleFilled size={14} />, m.why ?? `${m.bad} ${plural(m.bad, "стоит", "стоят", "стоят")}`)}
      {m.goal && <span className="sg goal" aria-label={`Цель: ${m.goal}`}><IconFlagFilled size={13} /></span>}
      {m.owner !== undefined && <span className={`sg who${m.owner ? "" : " none"}`} aria-label={m.owner ?? "никто"}>{m.owner ? <IconUserFilled size={13} /> : <IconUserOff size={14} stroke={2} />}</span>}
    </span>
  );
}
