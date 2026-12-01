// «Флот → План»: календарь подписок Claude на две недели. Столбец — день; строка — аккаунт Claude.
// Строка — сплошная лента окон аккаунта с чёткими границами: окно — отрезок между двумя обнулениями счётчика. Окно 10x — светлый блок,
// дни на 5x — низкий блок. Граница блока и есть сброс. У идущего окна залито потраченное; у аккаунта в плане на нём ещё черта темпа и недобор до неё —
// те же, что в строке аккаунта на вкладке «Claude», — и номер: место аккаунта в очереди траты.
// События — флажки на границах: ▲ ваш апгрейд, ◆ откат в день оплаты; подпись со временем — в своей полосе над лентой, при тесноте — под лентой.
// Наведение: вертикальная линия через все строки, подпись рядом с указателем — время, а на блоке или флажке — что это. Нажатие — пояснение под календарём.
// Выключатель у имени — «в плане»: аккаунт вне плана остаётся строкой на своём месте со всеми окнами, приглушённо; аккаунт без счёта — строка с загрузкой счёта.
// Окна и шаги считает служба стратегии, темп — машина: страница их только рисует.
import { type PlanAccount, type PlanStep, type PlanWindow } from "@sb/protocol";
import { ActionIcon, FileButton, Switch, Tooltip } from "@mantine/core";
import { useElementSize } from "@mantine/hooks";
import { IconFileInvoice } from "@tabler/icons-react";
import { useState } from "react";
import { meterOf, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";

const DAY = 24 * 60 * 60_000;
/** Горизонт календаря: ближайшие две недели — дальше ключевых точек не показываем. */
const DAYS = 14;
const short = (name: string) => name.slice(0, name.indexOf("@"));
const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const hm = (ms: number) => new Date(ms).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
const whenWord = (ms: number) => new Date(ms).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const GLYPH: Record<string, string> = { up: "▲", down: "◆" };
const WORD: Record<string, string> = { up: "апгрейд", down: "откат", week: "окно 10x", low: "на 5x" };
const TELL: Record<string, string> = {
  up: "Ваш шаг: нажать апгрейд на 10x в биллинге Claude, сразу поставить откат на конец цикла и загрузить счёт.",
  down: "День оплаты: срабатывает откат на 5x, счётчик недели обнуляется.",
  week: "Окно на 10x. Конец блока — счётчик обнуляется, непотраченное сгорает: чем меньше осталось часов на остаток, тем раньше флот берёт этот аккаунт.",
  low: "Дни на 5x: от отката до вашего апгрейда. Сессии тратят лимит 5x.",
};
/** Ширина подписи в пикселях — оценка по числу знаков: по ней подписи расходятся, не накрывая друг друга. */
const labelWidth = (text: string) => text.length * 6.4 + 18;
const kindOf = (w: PlanWindow) => (w.tier === "5x" ? "low" : "week");

type Sel = { account: string; kind: string; from: number; to?: number };
/** rank — место аккаунта в очереди траты плана: первого берёт новая сессия; у аккаунта вне плана его нет. */
type Row = { c: Column; p?: PlanAccount; rank?: number };

/** Загрузка счёта: у аккаунта, чей счёт устарел или которого нет. */
function BillInput({ word, state, admin, onBill }: { word: string; state?: string; admin: boolean; onBill: (file: File) => void }) {
  return <label className="needbill" data-needbill={state}><IconFileInvoice size={13} />{word}<input type="file" accept="application/pdf" hidden disabled={!admin} onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ""; if (file) onBill(file); }} /></label>;
}

/** Календарь аккаунтов. Свой компонент: появляется вместе с данными, и замер ширины дорожки начинается с его появления. */
function Calendar({ rows, admin, onPlan, onBill }: { rows: Row[]; admin: boolean; onPlan: (c: Column, on: boolean) => void; onBill: (file: File) => void }) {
  const now = Date.now();
  const start = new Date(now).setHours(0, 0, 0, 0), end = start + DAYS * DAY;
  const x = (t: number) => (t - start) / (end - start);
  const days = Array.from({ length: DAYS }, (_, i) => start + i * DAY);
  const { ref: lane, width } = useElementSize();
  /** наведение: время под указателем и, если указатель на блоке или флажке, что это */
  const [hover, setHover] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** где указатель на экране: подпись наведения держится рядом с ним */
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  /** выбор: блок или флажок, о котором показано пояснение */
  const [sel, setSel] = useState<Sel | null>(null);
  const flags = (p?: PlanAccount): PlanStep[] => (p?.steps ?? []).filter((s) => s.at > start && s.at < end);
  const first = (p?: PlanAccount) => flags(p).find((s) => s.at > now)?.at ?? Infinity;
  // строки — по времени ближайшего события; «в плане» место строки не меняет
  const list = [...rows].sort((a, b) => first(a.p) - first(b.p) || a.c.name.localeCompare(b.c.name));
  const move = (e: React.PointerEvent) => {
    const head = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".cal-row.head .cal-lane");
    if (!head) return;
    const r = head.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
    setHover(f >= 0 && f <= 1 ? start + f * (end - start) : null);
    setOver((e.target as HTMLElement).closest<HTMLElement>("[data-pick]")?.dataset.word ?? null);
    setAt({ x: e.clientX, y: e.clientY });
  };
  const picked = (account: string, kind: string, from: number) => sel?.account === account && sel.kind === kind && sel.from === from;
  const selPlan = sel && rows.find((r) => r.c.name === sel.account)?.p;
  return (
        <>
          <div className="cal" data-card="calendar" onPointerMove={move} onPointerLeave={() => (setHover(null), setOver(null), setAt(null))} onClick={(e) => { if (!(e.target as HTMLElement).closest("[data-pick]")) setSel(null); }}>
            <div className="cal-row head">
              <span />
              <span className="cal-lane" ref={lane}>
                {days.map((d, i) => <i key={d} className={`cal-day${i === 0 ? " today" : ""}${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}${hover !== null && hover >= d && hover < d + DAY ? " over" : ""}`} style={{ left: pct(i / DAYS), width: pct(1 / DAYS) }}><b>{new Date(d).getDate()}</b>{new Date(d).toLocaleDateString("ru", { weekday: "short" })}</i>)}
                <i className={`cal-nowword${x(now) < 0.08 ? " edge" : ""}`} style={{ left: pct(x(now)) }}>сейчас</i>
              </span>
            </div>
            {list.map(({ c, p, rank }) => {
              const who = short(c.name), on = !!p?.on, spent = meterOf(c.limits).week?.used ?? 0;
              // подписи флажков: над лентой; если рядом с предыдущей не помещается — под лентой
              let above = -Infinity, below = -Infinity;
              const labels = flags(p).map((s) => {
                const text = `${WORD[s.kind]} ${hm(s.at)}`, w = labelWidth(text), px = x(s.at) * width;
                const flip = px + w > width;
                const from = Math.max(0, flip ? px - w : px), to = from + w;
                const low = from < above + 6 && from >= below + 6;
                if (low) below = to; else above = Math.max(above, to);
                return { s, text, flip, low };
              });
              return (
                <div key={c.name} className={`cal-row${on ? "" : " off"}${sel?.account === c.name ? " sel" : ""}`} data-account={c.name} data-plan={on ? "on" : "off"}>
                  <span className="cal-name">
                    <Switch size="xs" checked={on} disabled={!admin || !p || p.bill === "missing"} aria-label={`${who}: в плане`} onChange={() => onPlan(c, !on)} />
                    <b className="trunc" title={c.name}>{who}</b>
                    {p && p.bill !== "ok" && <BillInput word="счёт" state={p.bill} admin={admin} onBill={onBill} />}
                  </span>
                  <span className="cal-lane">
                    {days.map((d, i) => <i key={d} className={`cal-cell${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}`} style={{ left: pct(i / DAYS), width: pct(1 / DAYS) }} />)}
                    {(p?.windows ?? []).filter((w) => w.to > start && w.from < end).map((w) => {
                      const kind = kindOf(w), a = Math.max(w.from, start), b = Math.min(w.to, end), px = (x(b) - x(a)) * width;
                      const live = w.from <= now && w.to > now;
                      // темп идущего окна — итог правила машины; он о сроке, который машине назвала стратегия, поэтому есть только у аккаунта в плане
                      const pace = live && c.led && c.pace !== undefined ? c.pace : undefined;
                      const word = `${who} · ${WORD[kind]} · до ${whenWord(w.to)}`;
                      return (
                        <i key={w.from} role="button" tabIndex={0} data-pick data-word={word} aria-label={word} className={`gl-win ${kind}${live ? " live" : ""}${w.from < start ? " cut-l" : ""}${w.to > end ? " cut-r" : ""}${picked(c.name, kind, w.from) ? " sel" : ""}`}
                          data-span={kind === "low" ? "5x" : kind} style={{ left: pct(x(a)), width: `calc(${pct(x(b) - x(a))} + 1px)` }} onClick={() => setSel({ account: c.name, kind, from: w.from, to: w.to })}>
                          {live && <b className="gl-fill" style={{ width: pct(spent) }} />}
                          {pace !== undefined && pace - spent > 0.005 && <b className="gl-lag" data-behind style={{ left: pct(spent), width: pct(pace - spent) }} />}
                          {pace !== undefined && <b className="gl-pace" style={{ left: pct(pace) }} />}
                          {live && rank !== undefined && <b className="gl-rank" data-rank={rank}>{rank}</b>}
                          <em>{px > 62 ? (live ? `${Math.round(spent * 100)}%` : kind === "low" ? "5x" : "") : ""}</em>
                        </i>
                      );
                    })}
                    {labels.map((l) => {
                      const word = `${who} · ${WORD[l.s.kind]} · ${whenWord(l.s.at)}`;
                      return (
                        <i key={l.s.at + l.s.kind} role="button" tabIndex={0} data-pick data-word={word} aria-label={word}
                          className={`cal-point k-${l.s.kind}${l.s.kind === "up" ? " you" : ""}${l.low ? " low" : ""}${l.flip ? " flip" : ""}${picked(c.name, l.s.kind, l.s.at) ? " sel" : ""}`} data-point={l.s.kind} style={{ left: pct(x(l.s.at)) }}
                          onClick={() => setSel({ account: c.name, kind: l.s.kind, from: l.s.at })}>
                          <b>{GLYPH[l.s.kind]}</b><span className="gl-label">{l.text}</span>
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
            {sel && selPlan ? (
              <>
                <b>{short(sel.account)} · {WORD[sel.kind]}</b>
                <span className="cal-info-when">{whenWord(sel.from)}{sel.to ? ` — ${whenWord(sel.to)}` : ""}{sel.from > now ? ` · через ${leftWord(sel.from, now)}` : ""}</span>
                <span>{TELL[sel.kind]}</span>
                {selPlan.check && <span className="cal-info-when">{selPlan.check}</span>}
                {sel.kind === "up" && <BillInput word="загрузить счёт" admin={admin} onBill={onBill} />}
              </>
            ) : (
              <span className="cal-legend">
                <span><i className="gl-win week" />окно 10x</span><span><i className="gl-win low" />дни на 5x</span><span><b className="gl-rank">1</b>очередь траты</span>
                <span><b className="you">▲</b>ваш апгрейд</span><span><b>◆</b>откат в день оплаты</span>
              </span>
            )}
          </div>
        </>
  );
}

export function PlanPage({ cols, plans, admin, onPlan, onBill }: {
  cols: Column[]; plans: PlanAccount[]; admin: boolean;
  onPlan: (c: Column, on: boolean) => void; onBill: (file: File) => void;
}) {
  // очередь траты плана — порядок машины среди аккаунтов, которые ведёт стратегия: столбцы уже стоят в нём
  const queue = cols.filter((c) => c.ok && c.led).map((c) => c.name);
  const rows = cols.filter((c) => c.ok).map((c) => ({ c, p: plans.find((p) => p.account === c.name), ...(c.led ? { rank: queue.indexOf(c.name) + 1 } : {}) }));
  return (
    <div className="card planpage" data-card="plan">
      <div className="cp-head">
        <b>План подписок Claude</b>
        {admin && <FileButton accept="application/pdf" onChange={(file) => file && onBill(file)}>{(props) => <Tooltip label="Загрузить счёт"><ActionIcon variant="default" size="sm" aria-label="Загрузить счёт" {...props}><IconFileInvoice size={15} /></ActionIcon></Tooltip>}</FileButton>}
      </div>
      {rows.length > 0 && <Calendar rows={rows} admin={admin} onPlan={onPlan} onBill={onBill} />}
    </div>
  );
}
