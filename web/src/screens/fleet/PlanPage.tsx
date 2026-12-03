// «Флот → План»: календарь недель лимита аккаунтов Claude на две недели. Столбец — день; строка — аккаунт Claude.
// Аккаунт в плане — на $200 весь месяц: шагов в биллинге на странице нет. Строка — сплошная лента окон: окно — неделя лимита, отрезок между двумя
// сбросами счётчика; граница блока и есть сброс. У идущего окна залито потраченное, черта темпа и недобор до неё — те же, что в строке аккаунта
// на вкладке «Аккаунты»; у аккаунта в плане — ещё номер: место в очереди траты плана. Неделя выжжена — блок помечен: сессии ждут сброса.
// Наведение: вертикальная линия через все строки, подпись рядом с указателем — время, а на блоке — что это. Нажатие — пояснение под календарём.
// Выключатель у имени — «в плане»: аккаунт вне плана остаётся строкой на своём месте со всеми окнами, приглушённо.
// Окна считает служба плана из часа сброса, который называет Claude; темп — машина: страница их только рисует.
import { type PlanAccount } from "@sb/protocol";
import { Switch } from "@mantine/core";
import { useState } from "react";
import { meterOf, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";

const DAY = 24 * 60 * 60_000;
/** Горизонт календаря: ближайшие две недели. */
const DAYS = 14;
const short = (name: string) => name.slice(0, name.indexOf("@"));
const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const whenWord = (ms: number) => new Date(ms).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const WORD = "неделя лимита";
const TELL = "Неделя лимита на $200. Конец блока — сброс: счётчик обнуляется, непотраченное сгорает. Чем меньше осталось часов на остаток, тем раньше флот берёт этот аккаунт; лимит выжжен — сессии ждут сброса.";

type Sel = { account: string; from: number; to: number };
/** rank — место аккаунта в очереди траты плана: первого берёт новая сессия; у аккаунта вне плана его нет. */
type Row = { c: Column; p?: PlanAccount; rank?: number };

/** Календарь аккаунтов. Свой компонент: появляется вместе с данными, и замер ширины дорожки начинается с его появления. */
function Calendar({ rows, admin, onPlan }: { rows: Row[]; admin: boolean; onPlan: (c: Column, on: boolean) => void }) {
  const now = Date.now();
  const start = new Date(now).setHours(0, 0, 0, 0), end = start + DAYS * DAY;
  const x = (t: number) => (t - start) / (end - start);
  const days = Array.from({ length: DAYS }, (_, i) => start + i * DAY);
  /** наведение: время под указателем и, если указатель на блоке, что это */
  const [hover, setHover] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** где указатель на экране: подпись наведения держится рядом с ним */
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  /** выбор: блок, о котором показано пояснение */
  const [sel, setSel] = useState<Sel | null>(null);
  const first = (p?: PlanAccount) => p?.windows.find((w) => w.to > now)?.to ?? Infinity;
  // строки — по времени ближайшего сброса; «в плане» место строки не меняет
  const list = [...rows].sort((a, b) => first(a.p) - first(b.p) || a.c.name.localeCompare(b.c.name));
  const move = (e: React.PointerEvent) => {
    const head = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".cal-row.head .cal-lane");
    if (!head) return;
    const r = head.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
    setHover(f >= 0 && f <= 1 ? start + f * (end - start) : null);
    setOver((e.target as HTMLElement).closest<HTMLElement>("[data-pick]")?.dataset.word ?? null);
    setAt({ x: e.clientX, y: e.clientY });
  };
  const picked = (account: string, from: number) => sel?.account === account && sel.from === from;
  return (
        <>
          <div className="cal" data-card="calendar" onPointerMove={move} onPointerLeave={() => (setHover(null), setOver(null), setAt(null))} onClick={(e) => { if (!(e.target as HTMLElement).closest("[data-pick]")) setSel(null); }}>
            <div className="cal-row head">
              <span />
              <span className="cal-lane">
                {days.map((d, i) => <i key={d} className={`cal-day${i === 0 ? " today" : ""}${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}${hover !== null && hover >= d && hover < d + DAY ? " over" : ""}`} style={{ left: pct(i / DAYS), width: pct(1 / DAYS) }}><b>{new Date(d).getDate()}</b>{new Date(d).toLocaleDateString("ru", { weekday: "short" })}</i>)}
                <i className={`cal-nowword${x(now) < 0.08 ? " edge" : ""}`} style={{ left: pct(x(now)) }}>сейчас</i>
              </span>
            </div>
            {list.map(({ c, p, rank }) => {
              const who = short(c.name), on = !!p?.on, week = meterOf(c.limits).week, spent = week?.used ?? 0;
              return (
                <div key={c.name} className={`cal-row${on ? "" : " off"}${sel?.account === c.name ? " sel" : ""}`} data-account={c.name} data-plan={on ? "on" : "off"}>
                  <span className="cal-name">
                    <Switch size="xs" checked={on} disabled={!admin || !p} aria-label={`${who}: в плане`} onChange={() => onPlan(c, !on)} />
                    <b className="trunc" title={c.name}>{who}</b>
                  </span>
                  <span className="cal-lane">
                    {days.map((d, i) => <i key={d} className={`cal-cell${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}`} style={{ left: pct(i / DAYS), width: pct(1 / DAYS) }} />)}
                    {(p?.windows ?? []).filter((w) => w.to > start && w.from < end).map((w) => {
                      const a = Math.max(w.from, start), b = Math.min(w.to, end);
                      const live = w.from <= now && w.to > now;
                      // выжжено — сессии ждут сброса этой недели
                      const wait = live && spent >= 1;
                      // черта темпа и номер — у аккаунта в плане: страница показывает очередь траты плана
                      const pace = live && c.led ? week?.pace : undefined;
                      const word = `${who} · ${WORD} · до ${whenWord(w.to)}${wait ? " · ждёт сброса" : ""}`;
                      return (
                        <i key={w.from} role="button" tabIndex={0} data-pick data-word={word} aria-label={word} className={`gl-win week${live ? " live" : ""}${wait ? " wait" : ""}${w.from < start ? " cut-l" : ""}${w.to > end ? " cut-r" : ""}${picked(c.name, w.from) ? " sel" : ""}`}
                          data-span="week" style={{ left: pct(x(a)), width: `calc(${pct(x(b) - x(a))} + 1px)` }} onClick={() => setSel({ account: c.name, from: w.from, to: w.to })}>
                          {live && <b className="gl-fill" style={{ width: pct(spent) }} />}
                          {pace !== undefined && pace - spent > 0.005 && <b className="gl-lag" data-behind style={{ left: pct(spent), width: pct(pace - spent) }} />}
                          {pace !== undefined && <b className="gl-pace" style={{ left: pct(pace) }} />}
                          {live && rank !== undefined && <b className="gl-rank" data-rank={rank}>{rank}</b>}
                          <em>{live ? (wait ? `ждёт ${leftWord(w.to, now)}` : `${Math.round(spent * 100)}%`) : ""}</em>
                        </i>
                      );
                    })}
                    <i className="cal-now" style={{ left: pct(x(now)) }} />
                    {hover !== null && <i className="cal-cross" style={{ left: pct(x(hover)) }} />}
                  </span>
                </div>
              );
            })}
          </div>
          {hover !== null && at && <i className={`cal-tip${at.x > window.innerWidth - 260 ? " left" : ""}`} data-cross style={{ left: at.x, top: at.y }}>{over ?? whenWord(hover)}</i>}
          <div className="cal-info" data-card="info">
            {sel ? (
              <>
                <b>{short(sel.account)} · {WORD}</b>
                <span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)}{sel.to > now && sel.from <= now ? ` · сброс через ${leftWord(sel.to, now)}` : ""}</span>
                <span>{TELL}</span>
              </>
            ) : (
              <span className="cal-legend">
                <span><i className="gl-win week" />неделя лимита</span><span><b className="gl-rank">1</b>очередь траты</span><span><i className="gl-win week wait" />выжжено: ждёт сброса</span>
              </span>
            )}
          </div>
        </>
  );
}

export function PlanPage({ cols, plans, admin, onPlan }: { cols: Column[]; plans: PlanAccount[]; admin: boolean; onPlan: (c: Column, on: boolean) => void }) {
  // очередь траты плана — порядок машины среди аккаунтов плана: столбцы уже стоят в нём
  const queue = cols.filter((c) => c.ok && c.led).map((c) => c.name);
  const rows = cols.filter((c) => c.ok).map((c) => ({ c, p: plans.find((p) => p.account === c.name), ...(c.led ? { rank: queue.indexOf(c.name) + 1 } : {}) }));
  return (
    <div className="card planpage" data-card="plan">
      <div className="cp-head"><b>План подписок Claude</b></div>
      {rows.length > 0 && <Calendar rows={rows} admin={admin} onPlan={onPlan} />}
    </div>
  );
}
