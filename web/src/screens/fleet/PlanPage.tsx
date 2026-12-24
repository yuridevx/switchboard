// «Флот → План»: ресурсы на оси времени, все одним списком. По умолчанию — неделя (вчера и шесть дней вперёд), стрелки листают на длину масштаба;
// второй масштаб — пять недель: весь цикл подписки от платежа до платежа. Строка — ресурс любого вида, в ней его полосы — те же, что на «Ресурсах»:
// у Claude — окно Fable и неделя, у Gemini — неделя на канал, у ChatGPT — неделя, у Kimi — месяц. Блок полосы — окно между двумя сбросами, тем же индикатором окна:
// у идущего окна заливка стоит во времени — потрачено 40 % — залито 40 % длины окна от его начала; недобор — от заливки до черты темпа службы, той же, что на «Ресурсах».
// Прошлые и будущие окна — без заливки. У Claude на ленте — шаги цикла оплаты из плана: «5x» в час конца 10x и «10x» в час повышения; окна фазы 5x —
// своим цветом. У ChatGPT, Gemini и Kimi подписка продлевается сама — один знак дня продления. Наведение на блок — что это, начало и конец, длина; нажатие — пояснение
// под календарём. Окна считает служба плана из часа сброса, который называет провайдер: страница их только рисует.
import { CLAUDE, resourceLabel, type PlanAccount, type PlanStep } from "@sb/protocol";
import { ActionIcon, Button, FileButton, TextInput, Tooltip } from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconFileInvoice } from "@tabler/icons-react";
import { useState } from "react";
import { barRows, closedWord, labelOf, type BarRow, type Column } from "../../lib/accounts.ts";
import { day, leftWord } from "../../lib/time.ts";
import { KindIcon, Who } from "./Resources.tsx";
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
/** День из счёта: он назван по UTC, и у любого читателя он тот же. */
const utcDay = (ms: number) => new Date(ms).toLocaleDateString("ru-RU", { day: "numeric", month: "short", timeZone: "UTC" });
/** Срок оплаты днём и часом. Счёт часа не называет: такой срок записан концом дня по UTC и показан самим этим днём. */
const paidDay = (ms: number) => (ms % DAY === 0 ? utcDay(ms - 1) : day(ms)), paidWhen = (ms: number) => (ms % DAY === 0 ? utcDay(ms - 1) : whenWord(ms));
/** Подпись наведения на блок: что это, начало и конец с датой и часом, длина интервала — тремя строками. */
const tipWord = (what: string, from: number, to: number) => `${what}\n${whenWord(from)} — ${whenWord(to)}\n${leftWord(to, from)}`;
const money = (amount: number, currency: string) => (currency === "USD" ? `$${amount}` : `${amount} ${currency}`);
/** Тариф в подписи счёта: у Claude — 5x и 10x; у остальных — строкой, как его назвал продавец. */
const TIER: Record<string, string> = { "5x": "Max 5x", "10x": "Max 10x" };
const TELL = "Конец блока — сброс: счётчик обнуляется, непотраченное сгорает. Янтарное за заливкой — недобор: столько к этому часу уже пора потратить; залито до конца — сессии ждут сброса.";
const TELL_RENEW = "Подписка продлевается сама в этот день: ресурс работает дальше без перерыва. День называет последний счёт.";
const TELL_STEP: Record<PlanStep["tier"], string> = {
  "5x": "Здесь кончается оплаченный 10x: последнюю неделю его лимита надо выжечь к этому часу. Купить 5x и сразу нажать кенсел: у 5x свой счётчик недели, аккаунт работает на нём до повышения.",
  "10x": "Повысить до 10x и сразу нажать кенсел: остаток 5x идёт в зачёт. Час стоит за 36 часов до сброса недели, идущей после той, где кончился прежний 10x: первая неделя нового месяца успевает сгореть целиком, и за месяц выходит шесть недель лимита.",
};
const sumOf = (p?: PlanAccount) => (p?.bill?.tier === "10x" ? ` ${money(p.bill.amount, p.bill.currency)}` : "");
/** Платёж на ленте: how — чем записан; when — оплаченные дни либо час платежа. */
type Pay = { at: number; what: string; tier: string; how: string; when: string; invoice?: string };
/** Платежи отрезка: записи подписки — в дне начала периода; платёж Claude, записанный часом, — в своём часе, суммы у него нет. */
const paysOf = (p?: PlanAccount): Pay[] => [
  ...(p?.bills ?? []).map((b): Pay => ({
    at: Date.parse(b.start), what: `платёж ${money(b.amount, b.currency)}`, tier: TIER[b.tier] ?? b.tier, invoice: b.invoice,
    how: b.invoice ? `счёт ${b.invoice}` : "записано руками", when: `${utcDay(Date.parse(b.start))} — ${utcDay(Date.parse(b.end))}`,
  })),
  ...(p?.pays ?? []).map((h): Pay => ({ at: h.at, what: "платёж", tier: TIER[h.tier], how: "записано часом", when: whenWord(h.at) })),
];
/** Что сделать в час шага. */
const STEP: Record<PlanStep["tier"], string> = { "5x": "купить 5x", "10x": "повысить до 10x" };
const TELL_PAID = "Срок называет счёт — днём конца его периода — или час платежа: тогда оплачено до того же числа следующего месяца.";

type Kind = "window" | "step" | "paid" | "renew" | "bill";
type Tier = PlanStep["tier"];
type Sel = { account: string; kind: Kind; from: number; to: number; /** полоса окна */ bar?: string; word?: string; /** тариф шага или окна фазы 5x */ tier?: Tier };
type Row = { c: Column; p?: PlanAccount };

/** Календарь ресурсов. Свой компонент: появляется вместе с данными. */
function Calendar({ rows, admin, from, to, scale, onPaid }: { rows: Row[]; admin: boolean; from: number; to: number; scale: Scale; onPaid: (c: Column, since: number, tier: Tier) => void }) {
  const now = Date.now(), n = SCALES[scale].days;
  const x = (t: number) => (t - from) / (to - from);
  const days = Array.from({ length: n }, (_, i) => from + i * DAY);
  const today = new Date(now).setHours(0, 0, 0, 0), seen = now >= from && now < to;
  /** наведение: время под указателем и, если указатель на блоке, что это */
  const [hover, setHover] = useState<number | null>(null);
  const [over, setOver] = useState<{ word: string; c?: Column } | null>(null);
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
    const mark = (e.target as HTMLElement).closest<HTMLElement>("[data-pick]"), account = mark?.closest<HTMLElement>("[data-account]")?.dataset.account;
    setOver(mark?.dataset.word ? { word: mark.dataset.word, c: rows.find((r) => r.c.name === account)?.c } : null);
    setAt({ x: e.clientX, y: e.clientY });
  };
  const picked = (account: string, f: number, kind: Kind, bar?: string) => sel?.account === account && sel.from === f && sel.kind === kind && sel.bar === bar;
  const selRow = sel && rows.find((r) => r.c.name === sel.account);
  const selWho = selRow && <Who c={selRow.c} />;
  /** «платёж был»: час платежа руками — записывается с тарифом кнопки */
  const paidForm = (c: Column, tiers: Tier[]) => (
    <>
      <b>платёж был</b>
      <TextInput size="xs" type="datetime-local" aria-label="Платёж был" disabled={!admin} value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
      {admin && tiers.map((t) => <Button key={t} size="compact-xs" data-act="paid-set" data-tier={t} disabled={!until || Number.isNaN(Date.parse(until))} onClick={() => (onPaid(c, Date.parse(until), t), setSel(null))}>Записать {t}</Button>)}
    </>
  );
  /** Подсказка знака под курсором и его подпись для чтения с экрана: в подсказке имя стоит со значком, в подписи — словом. */
  const told = (c: Column, word: string) => ({ "data-word": word, "aria-label": `${labelOf(c)} · ${word}` });
  /** Окна одной полосы на отрезке: блок стоит на видимой части окна, индикатор в нём — на всей длине окна. */
  const lane = (c: Column, p: PlanAccount | undefined, b: BarRow, i: number) => {
    const used = b.row?.used ?? 0, all = p?.lanes.find((l) => l.name === b.name)?.windows ?? [], why = closedWord(c, b);
    if (why && seen && !all.some((w) => w.from <= now && w.to > now)) return <i className={`gl-why${c.ok ? "" : " bad"}`} style={{ left: pct(x(now)), top: 6 + i * 21 }}>{why}</i>;
    return all.filter((w) => w.to > from && w.from < to).map((w) => {
      const a = Math.max(w.from, from), z = Math.min(w.to, to), len = w.to - w.from, wide = z - a;
      // ресурс закрыт или его канал выключен — места нет: в идущем окне вместо чисел причина. Подписка Claude кончилась — идущего окна нет: окна
      // после платежа — прогноз
      const on = w.from <= now && w.to > now, closed = on ? why : undefined;
      const live = on && !closed && !(c.kind === CLAUDE && p?.paid !== undefined && p.paid <= now);
      const wait = live && !!b.row?.full;
      const what = `${b.word}${w.tier ? ` · ${w.tier}` : ""}${closed ? ` · ${closed}` : ""}`, word = tipWord(wait ? `${what} · ждёт сброса` : what, w.from, w.to);
      return (
        <i key={`${b.name}-${w.from}`} role="button" tabIndex={0} data-pick {...told(c, word)} data-span={b.name}
          data-tier={w.tier} className={`gl-win${w.tier === "5x" ? " five" : ""}${live ? " live" : ""}${wait ? " wait" : ""}${closed ? (c.ok ? " closed" : " closed bad") : ""}${w.from < from ? " cut-l" : ""}${w.to > to ? " cut-r" : ""}${picked(c.name, w.from, "window", b.name) ? " sel" : ""}`}
          style={{ left: pct(x(a)), width: `calc(${pct(x(z) - x(a))} + 1px)`, top: 6 + i * 21 }} onClick={() => pick({ account: c.name, kind: "window", from: w.from, to: w.to, bar: b.name, word: closed ? `${b.word} · ${closed}` : b.word, tier: w.tier })}>
          <span className="gl-meter" style={{ left: `${((w.from - a) / wide) * 100}%`, width: `${(len / wide) * 100}%` }}>
            <WindowMeter used={live ? used : 0} full={wait} lagTo={live ? b.row?.pace : undefined} reserve={live ? b.row?.reserve : 0} channel={b.channel} word={`${labelOf(c)} · ${what}`} />
          </span>
          {closed && <em>{closed}</em>}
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
          const bars = barRows(c), cancel = c.kind === CLAUDE, past = p?.paid !== undefined && p.paid <= now;
          const due = p?.paid ? (cancel ? (past ? "кончилась " : "до ") : past ? "продление было " : "продление ") + paidDay(p.paid) : "нужен срок";
          /** ориентир суммы шага «10x» — прошлый платёж за 10x; счёт 5x цену повышения не называет */
          const sum = sumOf(p);
          return (
            <div key={c.name} className={`cal-row${c.ok ? "" : " bad"}${sel?.account === c.name ? " sel" : ""}`} data-account={c.name} data-kind={c.kind} title={c.ok ? undefined : c.why}>
              <span className="cal-name">
                <span className="cal-who">
                  <KindIcon c={c} />
                  <b className="trunc" title={c.name}>{resourceLabel(c.name)}</b>
                  {/* у Claude срок записывают и руками; у остальных день продления называет только счёт */}
                  {(cancel || p?.paid !== undefined) && <i role="button" tabIndex={0} data-pick data-paid={p?.paid ? "ok" : "none"} className={`cal-paid${p?.paid ? (cancel && past ? " out" : "") : " none"}${picked(c.name, 0, "paid") ? " sel" : ""}`}
                    onClick={() => pick({ account: c.name, kind: "paid", from: 0, to: p?.paid ?? 0 })}>{due}</i>}
                </span>
                <span className="cal-words">{bars.map((b) => <i key={b.name}>{b.word}</i>)}</span>
              </span>
              <span className="cal-lane" style={{ height: 10 + bars.length * 21 }}>
                {days.map((d, i) => <i key={d} className={`cal-cell${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}`} style={{ left: pct(i / n), width: pct(1 / n) }} />)}
                {bars.map((b, i) => lane(c, p, b, i))}
                {!cancel && p?.paid !== undefined && p.paid > from && p.paid < to && (() => {
                  const word = `продление подписки\n${paidWhen(p.paid)}`;
                  return <i role="button" tabIndex={0} data-pick {...told(c, word)} data-mark="renew" className={`gl-mark pay${picked(c.name, p.paid, "renew") ? " sel" : ""}`} style={{ left: pct(x(p.paid)) }}
                    onClick={() => pick({ account: c.name, kind: "renew", from: p.paid!, to: p.paid! })}><b>↻</b></i>;
                })()}
                {/* платежи отрезка — знаком в дне начала периода записи подписки или в часе платежа, и на прошлых неделях тоже */}
                {paysOf(p).filter(({ at }) => at >= from && at < to).map(({ at, what, tier, when, invoice }) => {
                  const word = `${what} · ${tier}\n${when}`;
                  return <i key={`${at}-${invoice ?? ""}`} role="button" tabIndex={0} data-pick {...told(c, word)} data-mark="bill" className={`gl-mark bill${picked(c.name, at, "bill") ? " sel" : ""}`} style={{ left: pct(x(at)) }}
                    onClick={() => pick({ account: c.name, kind: "bill", from: at, to: at })}><b>✓</b></i>;
                })}
                {/* шаги цикла: шаг в отрезке стоит в своём часе; прошедший — «пора» — у левого края, пока его не закрыла запись покупки;
                    пришёл и час следующего шага — «пора» только у него: 5x перед самым повышением не покупают */}
                {p?.steps?.filter((st, i, all) => st.at < to && (st.at >= from || (st.at <= now && seen)) && !(all[i + 1] && all[i + 1].at <= now)).map((st) => {
                  const late = st.at <= now, word = `${STEP[st.tier]}${st.tier === "10x" ? sum : ""}\n${late ? "пора" : whenWord(st.at)}\nкенсел сразу`;
                  return <i key={st.tier} role="button" tabIndex={0} data-pick {...told(c, word)} data-mark={st.tier} className={`gl-mark step t${st.tier}${late ? " late" : ""}${picked(c.name, st.at, "step") ? " sel" : ""}`} style={{ left: pct(x(Math.max(st.at, from))) }}
                    onClick={() => pick({ account: c.name, kind: "step", from: st.at, to: st.at, tier: st.tier })}><b>{st.tier}</b></i>;
                })}
                {seen && <i className="cal-now" style={{ left: pct(x(now)) }} />}
                {hover !== null && <i className="cal-cross" style={{ left: pct(x(hover)) }} />}
              </span>
            </div>
          );
        })}
      </div>
      {hover !== null && at && <i className={`cal-tip${at.x > window.innerWidth - 260 ? " left" : ""}`} data-cross style={{ left: at.x, top: at.y }}>{over ? <>{over.c && <><Who c={over.c} /> · </>}{over.word}</> : whenWord(hover)}</i>}
      <div className={`cal-info${sel ? " on" : ""}`} data-card="info">
        {sel?.kind === "window" ? (
          <>
            <b>{selWho} · {sel.word}{sel.tier ? ` · ${sel.tier}` : ""}</b>
            <span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)} · {leftWord(sel.to, sel.from)}{sel.to > now && sel.from <= now ? ` · сброс через ${leftWord(sel.to, now)}` : ""}</span>
            <span>{TELL}</span>
          </>
        ) : sel?.kind === "renew" ? (
          <><b>{selWho} · продление подписки</b><span className="cal-info-when">{paidWhen(sel.to)}{sel.to > now ? ` · через ${leftWord(sel.to, now)}` : ""}</span><span>{TELL_RENEW}</span></>
        ) : sel?.kind === "bill" ? (() => {
          const pay = paysOf(selRow?.p).find((x) => x.at === sel.from);
          return pay ? <><b>{selWho} · {pay.what}</b><span className="cal-info-when" data-bill={pay.invoice ?? ""}>{pay.how} · {pay.tier} · {pay.when}</span></> : null;
        })() : sel?.kind === "step" && sel.tier ? (
          <>
            <b>{selWho} · {STEP[sel.tier]}{sel.tier === "10x" ? sumOf(selRow?.p) : ""}</b>
            <span className="cal-info-when">{sel.to <= now ? "пора" : `${whenWord(sel.to)} · через ${leftWord(sel.to, now)}`} · кенсел сразу</span>
            {admin && selRow && <Button size="compact-xs" data-act="paid-now" onClick={() => (onPaid(selRow.c, Date.now(), sel.tier!), setSel(null))}>Оплатил и отменил</Button>}
            {selRow && paidForm(selRow.c, [sel.tier])}
            <span>{TELL_STEP[sel.tier]}</span>
          </>
        ) : sel?.kind === "paid" ? (
          <>
            <b>{selWho}{sel.to ? ` · ${selRow?.c.kind === CLAUDE ? "оплачено до" : sel.to <= now ? "продление было" : "продление"} ${paidDay(sel.to)}` : ""}</b>
            {selRow?.p?.bill && <span className="cal-info-when" data-bill={selRow.p.bill.invoice ?? ""}>{selRow.p.bill.invoice ? `счёт ${selRow.p.bill.invoice}` : "записано руками"} · {TIER[selRow.p.bill.tier] ?? selRow.p.bill.tier} · {money(selRow.p.bill.amount, selRow.p.bill.currency)} · {utcDay(Date.parse(selRow.p.bill.start))} — {utcDay(Date.parse(selRow.p.bill.end))}</span>}
            {/* шагов нет — тариф или срок ещё не названы: час платежа называет тариф кнопкой; шаги есть — час записывают у знака шага */}
            {selRow?.c.kind === CLAUDE ? (
              <>
                {!selRow.p?.steps && paidForm(selRow.c, ["5x", "10x"])}
                <span>{TELL_PAID}</span>
              </>
            ) : <span>{sel.to <= now ? "Счёта за новый период нет." : TELL_RENEW}</span>}
          </>
        ) : (
          <span className="cal-legend">
            <span><i className="gl-win live"><WindowMeter used={0.55} channel="other" word="потрачено" /></i>потрачено</span>
            <span><i className="gl-win live"><WindowMeter used={0.35} lagTo={0.75} channel="other" word="недобор" /></i>недобор</span>
            <span><i className="gl-win live"><WindowMeter used={1} full channel="other" word="ждёт сброса" /></i>ждёт сброса</span>
            <span><i className="gl-win five" />окно 5x</span>
            <span><i className="gl-mark step t5x"><b>5x</b></i>{STEP["5x"]}</span><span><i className="gl-mark step t10x"><b>10x</b></i>{STEP["10x"]}</span><span><i className="gl-mark pay"><b>↻</b></i>продление</span><span><i className="gl-mark bill"><b>✓</b></i>платёж</span>
          </span>
        )}
      </div>
    </>
  );
}

export function PlanPage({ cols, plans, admin, scale, shift, onView, onPaid, onBill }: {
  cols: Column[]; plans: PlanAccount[]; admin: boolean;
  /** масштаб и сдвиг отрезка от сегодня, в длинах масштаба */ scale: Scale; shift: number; onView: (scale: Scale, shift: number) => void;
  /** покупка Claude записана часом и тарифом */ onPaid: (c: Column, since: number, tier: "5x" | "10x") => void; onBill: (file: File) => void;
}) {
  const { from, to } = spanOf(scale, shift);
  // все ресурсы одним списком, без групп; порядок строк — от службы
  const rows = cols.map((c) => ({ c, p: plans.find((p) => p.account === c.name) }));
  return (
    <div className="card planpage" data-card="plan">
      <div className="cp-head">
        <span className="cal-nav">
          <ActionIcon variant="default" size="sm" aria-label="Раньше" onClick={() => onView(scale, shift - 1)}><IconChevronLeft size={15} /></ActionIcon>
          <b data-span-word>{day(from)} — {day(to - DAY)}</b>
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
