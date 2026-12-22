// Флот: чем он платит и на чём стоит — ресурсы с их окнами и машины. Только показывает: настройку меняет сессия по слову человека.
import { type Account, accountList, barsOf, isAccount, keysList, KIND_WORD, KINDS, resourceLabel, strategyGet } from "@sb/protocol";
import { useState } from "react";
import { useRead } from "./api.ts";
import { machineOf, titleOf, useFleet } from "./fleet.ts";
import { Ago, day, LampDot, span, useNow } from "./ui.tsx";

/** Прототип: временная машина в строке картины. asleep — машины у провайдера нет, сессия в облаке; until — конец оплаченного часа. */
export type Temp = { price: number; spent: number; until: number; asleep?: true; rising?: true };
export const tempOf = (m: object) => (m as { temp?: Temp }).temp;
const eur = (v: number) => `€${v.toFixed(2).replace(".", ",")}`;
const WEEK = 7 * 86_400_000;
export function FleetPage() {
  const now = useNow(), [from] = useState(() => now - 86_400_000), f = useFleet();
  const accounts = useRead(accountList, {}).data?.accounts ?? [], plan = useRead(strategyGet, { from, to: from + WEEK }).data?.accounts ?? [], keys = useRead(keysList, {}).data;
  const machines = Object.values(f.machines).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
  return (
    <div className="fleet">
      {KINDS.map((kind) => {
        const mine = accounts.filter((a) => a.kind === kind);
        return mine.length > 0 && <section key={kind}><h2>{KIND_WORD[kind]}</h2>{mine.map((a) => <Resource key={a.name} a={a} now={now} step={plan.find((p) => p.account === a.name)?.steps?.find((s) => s.at > now)} sessions={keys?.keys.find((k) => k.name === a.name)?.sessions} />)}</section>;
      })}
      <section>
        <h2>Машины</h2>
        {machines.filter((m) => !tempOf(m)).map((m) => {
          const seats = Object.values(f.sessions).filter((s) => machineOf(s.callsign) === m.name), busy = seats.filter((s) => s.state === "busy").length;
          return <div key={m.name} className="machine"><LampDot lamp={m.online ? "busy" : "off"} /><b>{m.name}</b><span className="meta">{[m.os, m.build && `сборка ${m.build}`, seats.length && `сессий ${seats.length}`, busy && `работают ${busy}`].filter(Boolean).join(" · ")}</span>{!m.online && <Ago at={m.since} />}</div>;
        })}
      </section>
      <section>
        <h2>Временные машины</h2>
        <div className="resource"><b>Месяц</b><div className="bars"><div className="bar" style={{ "--used": 3.4 / 50, "--pace": 0.68 } as React.CSSProperties}><span>предел €50</span><i role="meter" aria-label="Потрачено за месяц" aria-valuenow={7} aria-valuemin={0} aria-valuemax={100} /><b>€3,40</b><span className="meta">магазин €2,10 · карты €1,30</span></div></div></div>
        {machines.filter(tempOf).map((m) => {
          const t = tempOf(m)!, s = Object.values(f.sessions).find((x) => machineOf(x.callsign) === m.name);
          return <div key={m.name} className="machine"><LampDot lamp={t.asleep ? "off" : t.rising ? "idle" : "busy"} /><b>{s ? titleOf(s) : m.name}</b><span className="meta">{[m.name, t.asleep ? "спит, сессия в облаке" : t.rising ? "поднимается" : `работает · оплачена ещё ${span(t.until - now)}`, `всего ${eur(t.spent)}`].join(" · ")}</span></div>;
        })}
      </section>
    </div>
  );
}

/** Ресурс: полоса на каждое окно. Длина полосы — неделя окна; заливка — потрачено, отметка — сколько должно быть потрачено к этому часу. */
function Resource({ a, now, step, sessions }: { a: Account; now: number; step?: { at: number; tier: string }; sessions?: number }) {
  return (
    <article className="resource" data-shut={!a.ok || undefined}>
      <b>{resourceLabel(a.name)}</b>
      <span className="meta">{[sessions && `сессий ${sessions}`, step && `${step.tier === "10x" ? "повысить до" : "купить"} ${step.tier} ${day(step.at)}`, a.why].filter(Boolean).join(" · ")}</span>
      <div className="bars">{(isAccount(a.kind) ? barsOf(a.kind) : []).map((b) => {
        const w = a.limits.find((l) => l.name === b.name), five = a.limits.find((l) => l.name === b.five), used = Math.min(1, w?.used ?? 0);
        const pace = w?.pace ?? (w?.resets ? 1 - Math.max(0, w.resets - now) / WEEK : undefined);
        return (
          <div key={b.name} className="bar" data-full={used >= 1 || undefined} data-under={(pace !== undefined && used < pace - 0.1) || undefined} style={{ "--used": used, "--pace": pace ?? 0 } as React.CSSProperties}>
            <span>{b.word}</span><i role="meter" aria-label={b.word} aria-valuenow={Math.round(used * 100)} aria-valuemin={0} aria-valuemax={100} /><b>{Math.round(used * 100)} %</b>
            <span className="meta">{w?.resets ? `сброс через ${span(w.resets - now)}` : ""}{five && five.used > 0.5 ? ` · 5 ч: ${Math.round(five.used * 100)} %` : ""}</span>
          </div>
        );
      })}</div>
    </article>
  );
}
