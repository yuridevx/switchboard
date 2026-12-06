// «Флот → План»: календарь недель лимита аккаунтов Claude на две недели. Столбец — день; строка — аккаунт Claude.
// Аккаунт в плане платит $200 за месяц и сразу отменяет подписку: на ленте — «кенсел» (час, до которого оплачено: подписка кончается),
// дни без подписки и «платёж» — час следующей оплаты; у имени — до какого числа оплачено. Строка — сплошная лента окон: окно — неделя лимита, отрезок между двумя
// сбросами счётчика; граница блока и есть сброс. У идущего окна залито потраченное, черта темпа и недобор до неё — те же, что в строке аккаунта
// на вкладке «Аккаунты»; у аккаунта в плане — ещё номер: место в очереди траты плана. Неделя выжжена — блок помечен: сессии ждут сброса.
// Наведение: вертикальная линия через все строки, подпись рядом с указателем — время, а на блоке — что это. Нажатие — пояснение под календарём.
// Выключатель у имени — «в плане»: аккаунт вне плана остаётся строкой на своём месте со всеми окнами, приглушённо.
// Окна считает служба плана из часа сброса, который называет Claude; темп — машина: страница их только рисует.
import { WINDOWS, type PlanAccount, type PlanWindow } from "@sb/protocol";
import { ActionIcon, Button, FileButton, Switch, TextInput, Tooltip } from "@mantine/core";
import { IconFileInvoice } from "@tabler/icons-react";
import { useState } from "react";
import { meterOf, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";

const DAY = 24 * 60 * 60_000;
/** Горизонт календаря: пять недель — весь цикл подписки от платежа до платежа. */
const DAYS = 35;
/** Отрезок календаря — его и называет запрос плана: от начала сегодняшнего дня на DAYS дней. */
export const planSpan = (now = Date.now()): { from: number; to: number } => { const from = new Date(now).setHours(0, 0, 0, 0); return { from, to: from + DAYS * DAY }; };
/** Недели лимита аккаунта Claude — полоса недели его плана. */
export const weeksOf = (p?: PlanAccount): PlanWindow[] => p?.lanes.find((l) => l.name === WINDOWS.other.week)?.windows ?? [];
const short = (name: string) => name.slice(0, name.indexOf("@"));
const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const whenWord = (ms: number) => new Date(ms).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const WORD = "неделя лимита";
const TELL = "Неделя лимита на $200. Конец блока — сброс: счётчик обнуляется, непотраченное сгорает. Чем меньше осталось часов на остаток, тем раньше флот берёт этот аккаунт; лимит выжжен — сессии ждут сброса.";

const dayWord = (ms: number) => new Date(ms).toLocaleDateString("ru", { day: "numeric", month: "short" });
const TELL_CANCEL = "До этого часа подписка оплачена. Кенсел нажат сразу после платежа, поэтому здесь она кончается: последнюю неделю лимита надо выжечь к этому часу.";
const TELL_DARK = "Подписки нет: аккаунт не берёт ни одна сессия. Эти дни не оплачиваются.";
const TELL_PAY = "Оплатить $200 и сразу нажать кенсел. Час стоит за 36 часов до сброса недели: первая неделя нового месяца успевает сгореть целиком, и за месяц выходит шесть недель лимита.";
const TELL_PAID = "Срок называет счёт из биллинга Claude — днём конца его периода — или час платежа: тогда оплачено до того же числа следующего месяца.";
const money = (amount: number, currency: string) => (currency === "USD" ? `$${amount}` : `${amount} ${currency}`);
const TIER: Record<string, string> = { "5x": "Max 5x", "10x": "Max 20x" };

type Kind = "week" | "cancel" | "dark" | "pay" | "paid";
type Sel = { account: string; kind: Kind; from: number; to: number };
/** rank — место аккаунта в очереди траты плана: первого берёт новая сессия; у аккаунта вне плана его нет. */
type Row = { c: Column; p?: PlanAccount; rank?: number };

/** Календарь аккаунтов. Свой компонент: появляется вместе с данными, и замер ширины дорожки начинается с его появления. */
function Calendar({ rows, admin, onPlan, onPaid }: { rows: Row[]; admin: boolean; onPlan: (c: Column, on: boolean) => void; onPaid: (c: Column, since: number) => void }) {
  const now = Date.now();
  const { from: start, to: end } = planSpan(now);
  const x = (t: number) => (t - start) / (end - start);
  const days = Array.from({ length: DAYS }, (_, i) => start + i * DAY);
  /** наведение: время под указателем и, если указатель на блоке, что это */
  const [hover, setHover] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** где указатель на экране: подпись наведения держится рядом с ним */
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  /** выбор: блок, о котором показано пояснение */
  const [sel, setSel] = useState<Sel | null>(null);
  /** поле «оплачено до» в пояснении */
  const [until, setUntil] = useState("");
  const pick = (s: Sel) => (setSel(s), setUntil(""));
  const first = (p?: PlanAccount) => weeksOf(p).find((w) => w.to > now)?.to ?? Infinity;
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
  const picked = (account: string, from: number, kind: Kind = "week") => sel?.account === account && sel.from === from && sel.kind === kind;
  const selCol = sel && rows.find((r) => r.c.name === sel.account);
  return (
        <>
          <div className="cal" data-card="calendar" onPointerMove={move} onPointerLeave={() => (setHover(null), setOver(null), setAt(null))} onClick={(e) => { if (!(e.target as HTMLElement).closest("[data-pick]")) setSel(null); }}>
            <div className="cal-row head">
              <span />
              <span className="cal-lane">
                {days.map((d, i) => <i key={d} className={`cal-day${i === 0 ? " today" : ""}${new Date(d).getDay() === 1 ? " wk" : ""}${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}${hover !== null && hover >= d && hover < d + DAY ? " over" : ""}`} style={{ left: pct(i / DAYS), width: pct(1 / DAYS) }}><b>{new Date(d).getDate()}</b>{new Date(d).toLocaleDateString("ru", { weekday: "short" })}</i>)}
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
                    {on && <i role="button" tabIndex={0} data-pick data-paid={p?.paid ? "ok" : "none"} className={`cal-paid${p?.paid ? (p.paid <= now ? " out" : "") : " none"}${picked(c.name, 0, "paid") ? " sel" : ""}`}
                      onClick={() => pick({ account: c.name, kind: "paid", from: 0, to: p?.paid ?? 0 })}>{p?.paid ? (p.paid <= now ? "кончилась " : "до ") + dayWord(p.paid) : "нужен срок"}</i>}
                  </span>
                  <span className="cal-lane">
                    {days.map((d, i) => <i key={d} className={`cal-cell${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}`} style={{ left: pct(i / DAYS), width: pct(1 / DAYS) }} />)}
                    {weeksOf(p).filter((w) => w.to > start && w.from < end).map((w) => {
                      const a = Math.max(w.from, start), b = Math.min(w.to, end);
                      // подписка кончилась — идущего окна нет: окна после платежа — прогноз
                      const live = w.from <= now && w.to > now && !(on && p?.paid !== undefined && p.paid <= now);
                      // выжжено — сессии ждут сброса этой недели
                      const wait = live && spent >= 1;
                      // черта темпа и номер — у аккаунта в плане: страница показывает очередь траты плана
                      const pace = live && c.led ? week?.pace : undefined;
                      const word = `${who} · ${WORD} · до ${whenWord(w.to)}${wait ? " · ждёт сброса" : ""}`;
                      return (
                        <i key={w.from} role="button" tabIndex={0} data-pick data-word={word} aria-label={word} className={`gl-win week${live ? " live" : ""}${wait ? " wait" : ""}${w.from < start ? " cut-l" : ""}${w.to > end ? " cut-r" : ""}${picked(c.name, w.from) ? " sel" : ""}`}
                          data-span="week" style={{ left: pct(x(a)), width: `calc(${pct(x(b) - x(a))} + 1px)` }} onClick={() => pick({ account: c.name, kind: "week", from: w.from, to: w.to })}>
                          {live && <b className="gl-fill" style={{ width: pct(spent) }} />}
                          {pace !== undefined && pace - spent > 0.005 && <b className="gl-lag" data-behind style={{ left: pct(spent), width: pct(pace - spent) }} />}
                          {pace !== undefined && <b className="gl-pace" style={{ left: pct(pace) }} />}
                          {live && rank !== undefined && <b className="gl-rank" data-rank={rank}>{rank}</b>}
                          <em>{live ? (wait ? `ждёт ${leftWord(w.to, now)}` : `${Math.round(spent * 100)}%`) : ""}</em>
                        </i>
                      );
                    })}
                    {on && p?.paid !== undefined && p.pay !== undefined && Math.max(p.paid, start) < Math.min(p.pay, end) && (() => {
                      const a = Math.max(p.paid, start), b = Math.min(p.pay, end), word = `${who} · нет подписки · до ${whenWord(p.pay)}`;
                      return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-span="dark" className={`gl-dark${picked(c.name, p.paid, "dark") ? " sel" : ""}`} style={{ left: pct(x(a)), width: pct(x(b) - x(a)) }}
                        onClick={() => pick({ account: c.name, kind: "dark", from: p.paid!, to: p.pay! })} />;
                    })()}
                    {on && p?.paid !== undefined && p.paid > start && p.paid < end && (() => {
                      const word = `${who} · кенсел: оплачено до ${whenWord(p.paid)}`;
                      return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="cancel" className={`gl-mark cancel${picked(c.name, p.paid, "cancel") ? " sel" : ""}`} style={{ left: pct(x(p.paid)) }}
                        onClick={() => pick({ account: c.name, kind: "cancel", from: p.paid!, to: p.paid! })}><b>✕</b></i>;
                    })()}
                    {on && p?.pay !== undefined && p.pay < end && (() => {
                      const late = p.pay <= now, word = `${who} · платёж $200 · ${late ? "пора" : whenWord(p.pay)}`;
                      return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="pay" className={`gl-mark pay${late ? " late" : ""}${picked(c.name, p.pay, "pay") ? " sel" : ""}`} style={{ left: pct(x(Math.max(p.pay, start))) }}
                        onClick={() => pick({ account: c.name, kind: "pay", from: p.pay!, to: p.pay! })}><b>$</b></i>;
                    })()}
                    <i className="cal-now" style={{ left: pct(x(now)) }} />
                    {hover !== null && <i className="cal-cross" style={{ left: pct(x(hover)) }} />}
                  </span>
                </div>
              );
            })}
          </div>
          {hover !== null && at && <i className={`cal-tip${at.x > window.innerWidth - 260 ? " left" : ""}`} data-cross style={{ left: at.x, top: at.y }}>{over ?? whenWord(hover)}</i>}
          <div className="cal-info" data-card="info">
            {sel?.kind === "week" ? (
              <>
                <b>{short(sel.account)} · {WORD}</b>
                <span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)}{sel.to > now && sel.from <= now ? ` · сброс через ${leftWord(sel.to, now)}` : ""}</span>
                <span>{TELL}</span>
              </>
            ) : sel?.kind === "cancel" ? (
              <><b>{short(sel.account)} · кенсел</b><span className="cal-info-when">оплачено до {whenWord(sel.to)}{sel.to > now ? ` · через ${leftWord(sel.to, now)}` : ""}</span><span>{TELL_CANCEL}</span></>
            ) : sel?.kind === "dark" ? (
              <><b>{short(sel.account)} · нет подписки</b><span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)}</span><span>{TELL_DARK}</span></>
            ) : sel?.kind === "pay" ? (
              <>
                <b>{short(sel.account)} · платёж $200</b>
                <span className="cal-info-when">{sel.to <= now ? "пора" : `${whenWord(sel.to)} · через ${leftWord(sel.to, now)}`}</span>
                {admin && selCol && <Button size="compact-xs" data-act="paid-now" onClick={() => (onPaid(selCol.c, Date.now()), setSel(null))}>Оплатил и отменил</Button>}
                <span>{TELL_PAY}</span>
              </>
            ) : sel?.kind === "paid" ? (
              <>
                <b>{short(sel.account)}{sel.to ? ` · оплачено до ${dayWord(sel.to)}` : ""}</b>
                {selCol?.p?.bill && <span className="cal-info-when" data-bill={selCol.p.bill.invoice}>{selCol.p.bill.invoice ? `счёт ${selCol.p.bill.invoice}` : "записано руками"} · {TIER[selCol.p.bill.tier] ?? selCol.p.bill.tier} · {money(selCol.p.bill.amount, selCol.p.bill.currency)} · {dayWord(Date.parse(selCol.p.bill.start))} — {dayWord(Date.parse(selCol.p.bill.end))}</span>}
                <b>платёж был</b>
                <TextInput size="xs" type="datetime-local" aria-label="Платёж был" disabled={!admin} value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
                {admin && selCol && <Button size="compact-xs" data-act="paid-set" disabled={!until || Number.isNaN(Date.parse(until))} onClick={() => (onPaid(selCol.c, Date.parse(until)), setSel(null))}>Записать</Button>}
                <span>{TELL_PAID}</span>
              </>
            ) : (
              <span className="cal-legend">
                <span><i className="gl-win week" />неделя лимита</span><span><b className="gl-rank">1</b>очередь траты</span><span><i className="gl-win week wait" />выжжено: ждёт сброса</span><span><i className="gl-mark cancel"><b>✕</b></i>кенсел: оплачено до</span><span><i className="gl-dark" />нет подписки</span><span><i className="gl-mark pay"><b>$</b></i>платёж</span>
              </span>
            )}
          </div>
        </>
  );
}

export function PlanPage({ cols, plans, admin, onPlan, onPaid, onBill }: { cols: Column[]; plans: PlanAccount[]; admin: boolean; onPlan: (c: Column, on: boolean) => void; onPaid: (c: Column, since: number) => void; onBill: (file: File) => void }) {
  // очередь траты плана — порядок машины среди аккаунтов плана: столбцы уже стоят в нём
  const queue = cols.filter((c) => c.ok && c.led).map((c) => c.name);
  const rows = cols.filter((c) => c.ok).map((c) => ({ c, p: plans.find((p) => p.account === c.name), ...(c.led ? { rank: queue.indexOf(c.name) + 1 } : {}) }));
  return (
    <div className="card planpage" data-card="plan">
      <div className="cp-head">
        <b>План подписок Claude</b>
        {admin && <FileButton accept="application/pdf" onChange={(file) => file && onBill(file)}>{(props) => <Tooltip label="Загрузить счёт"><ActionIcon variant="default" size="sm" aria-label="Загрузить счёт" {...props}><IconFileInvoice size={15} /></ActionIcon></Tooltip>}</FileButton>}
      </div>
      {rows.length > 0 && <Calendar rows={rows} admin={admin} onPlan={onPlan} onPaid={onPaid} />}
    </div>
  );
}
