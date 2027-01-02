// «Устройство» Верфи: ветки ведущих — справляются ли они, — и строка на цель: кто делает и принимает, что проверяют всегда, сроки. Меняют словом: определение правит ведущая.
import { modelName, PACE, type Pace, type HandDef, SIZE, SIZE_ALL } from "@sb/protocol";
import type { CSSProperties } from "react";
import { Link } from "react-router";
import { ModelIcon } from "../../lib/ModelIcon.tsx";
import { lasts } from "../../lib/time.ts";
import { Safe } from "../shop/Safe.tsx";
import { Say } from "../shop/Say.tsx";
import { Hands } from "./Goals.tsx";
import { led, pathOf } from "./model.ts";
import { goalPath, type YardOn } from "./useYard.ts";

/** Столько решений в сутки ведущая ещё разбирает: полоса полна. Самая занятая на замере — 31, середина — 11 (31 дек. 2026). */
const FULL = 40;
/** Справляется ли ведущая, говорят решения за сутки и то, что её ждёт; число целей на это не влияет. */
function Branches({ on }: { on: YardOn }) {
  const heads = on.y.goals.filter((g) => g.lead || !g.up), first = heads.filter((g) => !g.up), rest = heads.filter((g) => g.up);
  return (
    <div className="gl-list gl-leads"><table><thead><tr><th>ведущая</th><th>целей в ветке</th><th>рук</th><th>решений за сутки</th><th>ждёт её решения</th></tr></thead>
      <tbody>{[...first, ...rest].map((g) => { const mine = led(g), hands = mine.flatMap((x) => x.own).filter((c) => c.state === "go"); return (
        <tr key={g.tag}><th style={{ "--deep": Math.min(pathOf(g).length, 4) } as CSSProperties}><Link to={goalPath(on, g.tag)}>{g.title}</Link></th><td data-name="целей">{mine.length}</td><td data-name="рук">{hands.length > 0 && <Hands of={hands} />}</td>
          <td data-name="решений"><b>{g.day ?? 0}</b><span className="gl-way go"><i style={{ width: `${Math.min(100, ((g.day ?? 0) / FULL) * 100)}%` }} /></span></td><td data-name="ждёт" className={g.waits ? "late" : ""}>{g.waits ? lasts(g.waits, on.now) : ""}</td></tr>
      ); })}</tbody></table></div>
  );
}
const PACES: Array<[Exclude<keyof Pace, "load">, string]> = [["quiet", "тишина"], ["beat", "сводка"], ["early", "ответ"], ["watch", "присмотр"], ["rounds", "круги"], ["size", "рук"]];
const UNIT: Record<string, string> = { s: "с", m: "мин", h: "ч", d: "дн" };
const termWord = (v: string | number | undefined) => (typeof v === "string" ? v.replace(/^(\d+)([smhd])$/, (_, n: string, u: string) => `${n} ${UNIT[u]}`) : v === 0 ? "—" : v);
/** Имя впереди — сессия постоянная. */
const Who = ({ d }: { d?: HandDef }) => (d?.name || d?.model ? <>{d.model && <ModelIcon model={d.model} />}{[d.name, d.model && modelName(d.model), d.effort].filter(Boolean).join(" · ")}</> : null);

export function Rules({ on }: { on: YardOn }) {
  const { y, project, root, now } = on, rows = y.goals.filter((g) => !g.up || g.rules);
  return (
    <div className="gl">
      <Safe project={project} now={now} />
      <Branches on={on} />
      {root && <Say to={root} at={`${project}/setup`} ask={`Поменять словом: «${(y.top.kids[0] ?? y.top).title}» — жди ответа проверки три дня`} head="Устройство" />}
      <div className="gl-list gl-rules"><table><thead><tr><th /><th>делает</th><th>принимает</th>{PACES.map(([k, w]) => <th key={k}>{w}</th>)}</tr></thead>
        <tbody>{rows.map((g) => { const { worker, judge, ready, pace } = g.rules ?? {}, all = { ...PACE, size: g.up ? SIZE : SIZE_ALL }; return (
          <tr key={g.tag} className={g.up ? "" : "root"}><th>{g.up ? <Link to={goalPath(on, g.tag)}>{g.title}</Link> : g.title}{!!ready?.length && <small>{ready.join(" · ")}</small>}{g.load && <small>новых сессий пока нет: {g.load}</small>}</th>
            <td data-name="делает"><Who d={worker} /></td><td data-name="принимает"><Who d={judge} /></td>{/* у верхней — сроки для всех, у цели — только своё */}{PACES.map(([k, w]) => <td key={k} data-name={w}>{termWord(pace?.[k] ?? (g.up ? undefined : all[k]))}</td>)}</tr>
        ); })}</tbody></table></div>
    </div>
  );
}
