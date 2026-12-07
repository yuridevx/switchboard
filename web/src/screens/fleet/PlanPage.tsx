// «Флот → План»: ресурсы на оси времени, все одним списком. По умолчанию — неделя (вчера и шесть дней вперёд), стрелки листают на длину масштаба;
// второй масштаб — пять недель: весь цикл подписки от платежа до платежа. Строка — ресурс любого вида, в ней его полосы — те же, что на «Ресурсах»:
// у Claude — окно Fable и неделя, у Gemini — неделя на канал, у ChatGPT — неделя. Блок полосы — окно между двумя сбросами, тем же индикатором окна:
// у идущего окна заливка стоит во времени — потрачено 40 % — залито 40 % длины окна от его начала; заливка недели не дошла до линии «сейчас» — недобор.
// Прошлые и будущие окна — без заливки. У Claude на ленте — «кенсел» (час, до которого оплачено), дни без подписки и «платёж» с суммой из счёта;
// у ChatGPT и Gemini подписка продлевается сама — один знак дня продления. Наведение на блок — что это, начало и конец, длина; нажатие — пояснение
// под календарём. Окна считает служба плана из часа сброса, который называет провайдер: страница их только рисует.
import { CLAUDE, resourceLabel, type PlanAccount } from "@sb/protocol";
import { ActionIcon, Button, FileButton, TextInput, Tooltip } from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconFileInvoice } from "@tabler/icons-react";
import { useState } from "react";
import { barRows, isCap, type BarRow, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";
import { KindIcon } from "./Resources.tsx";
import { WindowMeter } from "./WindowMeter.tsx";

const DAY = 24 * 60 * 60_000;
/** Масштабы: сколько дней на экране и сколько из них позади. Неделя — вчера и шесть вперёд; пять недель — весь цикл подписки от сегодня. */
export const SCALES = { week: { days: 7, back: 1, word: "Неделя" }, month: { days: 35, back: 0, word: "5 недель" } } as const;
export type Scale = keyof typeof SCALES;
/** Отрезок календаря — его и называет запрос плана: масштаб и сдвиг в его длинах от сегодня. */
export function spanOf(scale: Scale, shift: number, now = Date.now()): { from: number; to: number } {
  const s = SCALES[scale], from = new Date(now).setHours(0, 0, 0, 0) + (shift * s.days - s.back) * DAY;
  return { from, to: from + s.days * DAY };
}
const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const whenWord = (ms: number) => new Date(ms).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayWord = (ms: number) => new Date(ms).toLocaleDateString("ru", { day: "numeric", month: "short" });
/** Подпись наведения на блок: что это, начало и конец с датой и часом, длина интервала — тремя строками. */
const tipWord = (what: string, from: number, to: number) => `${what}\n${whenWord(from)} — ${whenWord(to)}\n${leftWord(to, from)}`;
const money = (amount: number, currency: string) => (currency === "USD" ? `$${amount}` : `${amount} ${currency}`);
/** Тариф в подписи счёта: у Claude — 5x и 10x; у остальных — строкой, как его назвал продавец. */
const TIER: Record<string, string> = { "5x": "Max 5x", "10x": "Max 10x" };
const TELL = "Конец блока — сброс: счётчик обнуляется, непотраченное сгорает. Заливка не дошла до линии «сейчас» — ресурс недобирает; залито до конца — сессии ждут сброса.";
const TELL_CANCEL = "До этого часа подписка оплачена. Кенсел нажат сразу после платежа, поэтому здесь она кончается: последнюю неделю лимита надо выжечь к этому часу.";
const TELL_RENEW = "Подписка продлевается сама в этот день: ресурс работает дальше без перерыва. День называет последний счёт.";
const TELL_DARK = "Подписки нет: ресурс не берёт ни одна сессия. Эти дни не оплачиваются.";
const TELL_PAY = "Оплатить и сразу нажать кенсел. Час стоит за 36 часов до сброса недели: первая неделя нового месяца успевает сгореть целиком, и за месяц выходит шесть недель лимита.";
const TELL_PAID = "Срок называет счёт — днём конца его периода — или час платежа: тогда оплачено до того же числа следующего месяца.";

type Kind = "window" | "cancel" | "dark" | "pay" | "paid" | "renew";
type Sel = { account: string; kind: Kind; from: number; to: number; /** полоса окна */ bar?: string; word?: string };
type Row = { c: Column; p?: PlanAccount };

/** Календарь ресурсов. Свой компонент: появляется вместе с данными. */
function Calendar({ rows, admin, from, to, scale, onPaid }: { rows: Row[]; admin: boolean; from: number; to: number; scale: Scale; onPaid: (c: Column, since: number) => void }) {
  const now = Date.now(), n = SCALES[scale].days;
  const x = (t: number) => (t - from) / (to - from);
  const days = Array.from({ length: n }, (_, i) => from + i * DAY);
  const today = new Date(now).setHours(0, 0, 0, 0), seen = now >= from && now < to;
  /** наведение: время под указателем и, если указатель на блоке, что это */
  const [hover, setHover] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** где указатель на экране: подпись наведения держится рядом с ним */
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  /** выбор: блок, о котором показано пояснение */
  const [sel, setSel] = useState<Sel | null>(null);
  /** поле «платёж был» в пояснении */
  const [until, setUntil] = useState("");
  const pick = (s: Sel) => (setSel(s), setUntil(""));
  const move = (e: React.PointerEvent) => {
    // палец наведения не даёт: на телефоне блок называет нажатие — пояснением под календарём
    if (e.pointerType === "touch") return;
    const head = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".cal-row.head .cal-lane");
    if (!head) return;
    const r = head.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
    setHover(f >= 0 && f <= 1 ? from + f * (to - from) : null);
    setOver((e.target as HTMLElement).closest<HTMLElement>("[data-pick]")?.dataset.word ?? null);
    setAt({ x: e.clientX, y: e.clientY });
  };
  const picked = (account: string, f: number, kind: Kind, bar?: string) => sel?.account === account && sel.from === f && sel.kind === kind && sel.bar === bar;
  const selRow = sel && rows.find((r) => r.c.name === sel.account);
  /** Окна одной полосы на отрезке: блок стоит на видимой части окна, индикатор в нём — на всей длине окна. */
  const lane = (c: Column, p: PlanAccount | undefined, b: BarRow, i: number) => {
    const who = resourceLabel(c.name), used = b.row?.used ?? 0;
    return (p?.lanes.find((l) => l.name === b.name)?.windows ?? []).filter((w) => w.to > from && w.from < to).map((w) => {
      const a = Math.max(w.from, from), z = Math.min(w.to, to), len = w.to - w.from, wide = z - a;
      // подписка Claude кончилась — идущего окна нет: окна после платежа — прогноз
      const live = w.from <= now && w.to > now && !(c.kind === CLAUDE && p?.paid !== undefined && p.paid <= now);
      const wait = live && used >= 1 && !b.row?.over;
      const what = `${who} · ${b.word}`, word = tipWord(wait ? `${what} · ждёт сброса` : what, w.from, w.to);
      return (
        <i key={`${b.name}-${w.from}`} role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-span={b.name}
          className={`gl-win${live ? " live" : ""}${wait ? " wait" : ""}${w.from < from ? " cut-l" : ""}${w.to > to ? " cut-r" : ""}${picked(c.name, w.from, "window", b.name) ? " sel" : ""}`}
          style={{ left: pct(x(a)), width: `calc(${pct(x(z) - x(a))} + 1px)`, top: 6 + i * 21 }} onClick={() => pick({ account: c.name, kind: "window", from: w.from, to: w.to, bar: b.name, word: b.word })}>
          <span className="gl-meter" style={{ left: `${((w.from - a) / wide) * 100}%`, width: `${(len / wide) * 100}%` }}>
            <WindowMeter used={live ? used : 0} over={b.row?.over} lagTo={live && !isCap(b) ? (now - w.from) / len : undefined} reserve={live ? b.row?.reserve : 0} channel={b.channel} word={what} />
          </span>
          {live && <em>{wait ? `ждёт ${leftWord(w.to, now)}` : `${Math.round(used * 100)}%`}</em>}
        </i>
      );
    });
  };
  return (
    <>
      <div className={`cal ${scale}`} data-card="calendar" data-scale={scale} onPointerMove={move} onPointerLeave={() => (setHover(null), setOver(null), setAt(null))} onClick={(e) => { if (!(e.target as HTMLElement).closest("[data-pick]")) setSel(null); }}>
        <div className="cal-row head">
          <span />
          <span className="cal-lane">
            {days.map((d, i) => <i key={d} className={`cal-day${d === today ? " today" : ""}${new Date(d).getDay() === 1 ? " wk" : ""}${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}${hover !== null && hover >= d && hover < d + DAY ? " over" : ""}`} style={{ left: pct(i / n), width: pct(1 / n) }}><b>{new Date(d).getDate()}</b>{new Date(d).toLocaleDateString("ru", { weekday: "short" })}</i>)}
            {seen && <i className={`cal-nowword${x(now) < 0.08 ? " edge" : ""}`} style={{ left: pct(x(now)) }}>сейчас</i>}
          </span>
        </div>
        {rows.map(({ c, p }) => {
          const who = resourceLabel(c.name), bars = barRows(c), cancel = c.kind === CLAUDE;
          const sum = p?.bill ? ` ${money(p.bill.amount, p.bill.currency)}` : "";
          return (
            <div key={c.name} className={`cal-row${sel?.account === c.name ? " sel" : ""}`} data-account={c.name} data-kind={c.kind}>
              <span className="cal-name">
                <span className="cal-who">
                  <KindIcon c={c} />
                  <b className="trunc" title={c.name}>{who}</b>
                  {/* у Claude срок записывают и руками; у остальных день продления называет только счёт */}
                  {(cancel || p?.paid !== undefined) && <i role="button" tabIndex={0} data-pick data-paid={p?.paid ? "ok" : "none"} className={`cal-paid${p?.paid ? (cancel && p.paid <= now ? " out" : "") : " none"}${picked(c.name, 0, "paid") ? " sel" : ""}`}
                    onClick={() => pick({ account: c.name, kind: "paid", from: 0, to: p?.paid ?? 0 })}>{p?.paid ? (cancel ? (p.paid <= now ? "кончилась " : "до ") : "продление ") + dayWord(p.paid) : "нужен срок"}</i>}
                </span>
                <span className="cal-words">{bars.map((b) => <i key={b.name}>{b.word}</i>)}</span>
              </span>
              <span className="cal-lane" style={{ height: 10 + bars.length * 21 }}>
                {days.map((d, i) => <i key={d} className={`cal-cell${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}`} style={{ left: pct(i / n), width: pct(1 / n) }} />)}
                {bars.map((b, i) => lane(c, p, b, i))}
                {cancel && p?.paid !== undefined && p.pay !== undefined && Math.max(p.paid, from) < Math.min(p.pay, to) && (() => {
                  const a = Math.max(p.paid, from), z = Math.min(p.pay, to), word = tipWord(`${who} · нет подписки`, p.paid, p.pay);
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-span="dark" className={`gl-dark${picked(c.name, p.paid, "dark") ? " sel" : ""}`} style={{ left: pct(x(a)), width: pct(x(z) - x(a)) }}
                    onClick={() => pick({ account: c.name, kind: "dark", from: p.paid!, to: p.pay! })} />;
                })()}
                {!cancel && p?.paid !== undefined && p.paid > from && p.paid < to && (() => {
                  const word = `${who} · продление подписки\n${whenWord(p.paid)}`;
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="renew" className={`gl-mark pay${picked(c.name, p.paid, "renew") ? " sel" : ""}`} style={{ left: pct(x(p.paid)) }}
                    onClick={() => pick({ account: c.name, kind: "renew", from: p.paid!, to: p.paid! })}><b>↻</b></i>;
                })()}
                {cancel && p?.paid !== undefined && p.paid > from && p.paid < to && (() => {
                  const word = `${who} · кенсел: оплачено до\n${whenWord(p.paid)}`;
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="cancel" className={`gl-mark cancel${picked(c.name, p.paid, "cancel") ? " sel" : ""}`} style={{ left: pct(x(p.paid)) }}
                    onClick={() => pick({ account: c.name, kind: "cancel", from: p.paid!, to: p.paid! })}><b>✕</b></i>;
                })()}
                {cancel && p?.pay !== undefined && p.pay < to && (p.pay >= from || (p.pay <= now && seen)) && (() => {
                  const late = p.pay <= now, word = `${who} · платёж${sum}\n${late ? "пора" : whenWord(p.pay)}`;
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="pay" className={`gl-mark pay${late ? " late" : ""}${picked(c.name, p.pay, "pay") ? " sel" : ""}`} style={{ left: pct(x(Math.max(p.pay, from))) }}
                    onClick={() => pick({ account: c.name, kind: "pay", from: p.pay!, to: p.pay! })}><b>$</b></i>;
                })()}
                {seen && <i className="cal-now" style={{ left: pct(x(now)) }} />}
                {hover !== null && <i className="cal-cross" style={{ left: pct(x(hover)) }} />}
              </span>
            </div>
          );
        })}
      </div>
      {hover !== null && at && <i className={`cal-tip${at.x > window.innerWidth - 260 ? " left" : ""}`} data-cross style={{ left: at.x, top: at.y }}>{over ?? whenWord(hover)}</i>}
      <div className="cal-info" data-card="info">
        {sel?.kind === "window" ? (
          <>
            <b>{resourceLabel(sel.account)} · {sel.word}</b>
            <span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)} · {leftWord(sel.to, sel.from)}{sel.to > now && sel.from <= now ? ` · сброс через ${leftWord(sel.to, now)}` : ""}</span>
            <span>{TELL}</span>
          </>
        ) : sel?.kind === "cancel" ? (
          <><b>{resourceLabel(sel.account)} · кенсел</b><span className="cal-info-when">оплачено до {whenWord(sel.to)}{sel.to > now ? ` · через ${leftWord(sel.to, now)}` : ""}</span><span>{TELL_CANCEL}</span></>
        ) : sel?.kind === "renew" ? (
          <><b>{resourceLabel(sel.account)} · продление подписки</b><span className="cal-info-when">{whenWord(sel.to)}{sel.to > now ? ` · через ${leftWord(sel.to, now)}` : ""}</span><span>{TELL_RENEW}</span></>
        ) : sel?.kind === "dark" ? (
          <><b>{resourceLabel(sel.account)} · нет подписки</b><span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)} · {leftWord(sel.to, sel.from)}</span><span>{TELL_DARK}</span></>
        ) : sel?.kind === "pay" ? (
          <>
            <b>{resourceLabel(sel.account)} · платёж{selRow?.p?.bill ? ` ${money(selRow.p.bill.amount, selRow.p.bill.currency)}` : ""}</b>
            <span className="cal-info-when">{sel.to <= now ? "пора" : `${whenWord(sel.to)} · через ${leftWord(sel.to, now)}`}</span>
            {admin && selRow && <Button size="compact-xs" data-act="paid-now" onClick={() => (onPaid(selRow.c, Date.now()), setSel(null))}>Оплатил и отменил</Button>}
            <span>{TELL_PAY}</span>
          </>
        ) : sel?.kind === "paid" ? (
          <>
            <b>{resourceLabel(sel.account)}{sel.to ? ` · ${selRow?.c.kind === CLAUDE ? "оплачено до" : "продление"} ${dayWord(sel.to)}` : ""}</b>
            {selRow?.p?.bill && <span className="cal-info-when" data-bill={selRow.p.bill.invoice ?? ""}>{selRow.p.bill.invoice ? `счёт ${selRow.p.bill.invoice}` : "записано руками"} · {TIER[selRow.p.bill.tier] ?? selRow.p.bill.tier} · {money(selRow.p.bill.amount, selRow.p.bill.currency)} · {dayWord(Date.parse(selRow.p.bill.start))} — {dayWord(Date.parse(selRow.p.bill.end))}</span>}
            {selRow?.c.kind === CLAUDE ? (
              <>
                <b>платёж был</b>
                <TextInput size="xs" type="datetime-local" aria-label="Платёж был" disabled={!admin} value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
                {admin && <Button size="compact-xs" data-act="paid-set" disabled={!until || Number.isNaN(Date.parse(until))} onClick={() => (onPaid(selRow.c, Date.parse(until)), setSel(null))}>Записать</Button>}
                <span>{TELL_PAID}</span>
              </>
            ) : <span>{TELL_RENEW}</span>}
          </>
        ) : (
          <span className="cal-legend">
            <span><i className="gl-win live"><WindowMeter used={0.55} channel="other" word="потрачено" /></i>потрачено</span>
            <span><i className="gl-win live"><WindowMeter used={0.35} lagTo={0.75} channel="other" word="недобор" /></i>недобор до «сейчас»</span>
            <span><i className="gl-win live"><WindowMeter used={1} channel="other" word="ждёт сброса" /></i>ждёт сброса</span>
            <span><i className="gl-mark cancel"><b>✕</b></i>оплачено до</span><span><i className="gl-dark" />нет подписки</span><span><i className="gl-mark pay"><b>$</b></i>платёж</span><span><i className="gl-mark pay"><b>↻</b></i>продление</span>
          </span>
        )}
      </div>
    </>
  );
}

export function PlanPage({ cols, plans, admin, scale, shift, onView, onPaid, onBill }: {
  cols: Column[]; plans: PlanAccount[]; admin: boolean;
  /** масштаб и сдвиг отрезка от сегодня, в длинах масштаба */ scale: Scale; shift: number; onView: (scale: Scale, shift: number) => void;
  /** платёж Claude записан часом */ onPaid: (c: Column, since: number) => void; onBill: (file: File) => void;
}) {
  const { from, to } = spanOf(scale, shift);
  // все ресурсы одним списком, без групп; порядок строк — от службы
  const rows = cols.filter((c) => c.ok).map((c) => ({ c, p: plans.find((p) => p.account === c.name) }));
  return (
    <div className="card planpage" data-card="plan">
      <div className="cp-head">
        <span className="cal-nav">
          <ActionIcon variant="default" size="sm" aria-label="Раньше" onClick={() => onView(scale, shift - 1)}><IconChevronLeft size={15} /></ActionIcon>
          <b data-span-word>{dayWord(from)} — {dayWord(to - DAY)}</b>
          <ActionIcon variant="default" size="sm" aria-label="Позже" onClick={() => onView(scale, shift + 1)}><IconChevronRight size={15} /></ActionIcon>
          {shift !== 0 && <Button variant="default" size="compact-xs" data-act="today" onClick={() => onView(scale, 0)}>Сегодня</Button>}
        </span>
        <span className="cp-acts">
          <span className="uselever order" role="radiogroup" aria-label="Масштаб">
            {(Object.keys(SCALES) as Scale[]).map((s) => <button key={s} type="button" role="radio" aria-checked={s === scale} onClick={() => s !== scale && onView(s, 0)}>{SCALES[s].word}</button>)}
          </span>
          {admin && <FileButton accept="application/pdf" onChange={(file) => file && onBill(file)}>{(props) => <Tooltip label="Загрузить счёт"><ActionIcon variant="default" size="sm" aria-label="Загрузить счёт" {...props}><IconFileInvoice size={15} /></ActionIcon></Tooltip>}</FileButton>}
        </span>
      </div>
      {rows.length > 0 && <Calendar rows={rows} admin={admin} from={from} to={to} scale={scale} onPaid={onPaid} />}
    </div>
  );
}
