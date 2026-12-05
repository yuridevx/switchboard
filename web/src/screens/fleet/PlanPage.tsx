// «Флот → План»: ресурсы на оси времени. По умолчанию — неделя (вчера и шесть дней вперёд), стрелки листают на неделю назад и вперёд;
// второй масштаб — пять недель: весь цикл подписки от платежа до платежа. Строка — ресурс любого вида, в ней его полосы — те же, что на «Ресурсах»:
// у Claude — окно Fable и неделя, у Gemini — неделя на канал, у ChatGPT — неделя. Блок полосы — окно между двумя сбросами; у идущего окна заливка
// стоит во времени: потрачено 40 % — залито 40 % длины окна от его начала. Заливка левее линии «сейчас» — недобор, правее — опережение.
// Переключателя «в плане» нет: на календаре все ресурсы всегда. У ресурса любого вида с записанным платежом на ленте — «кенсел» (час, до которого оплачено), дни без подписки и «платёж». Нажатие на блок — пояснение под календарём.
// Окна считает служба плана из часа сброса, который называет провайдер; темп — служба ключей: страница их только рисует.
import { CLAUDE, type PlanAccount, type Project, type ProjectRoute } from "@sb/protocol";
import { ActionIcon, Button, FileButton, TextInput, Tooltip } from "@mantine/core";
import { IconChevronLeft, IconChevronRight, IconFileInvoice } from "@tabler/icons-react";
import { useState } from "react";
import { barsOf, type Bar, type Column } from "../../lib/accounts.ts";
import { leftWord } from "../../lib/time.ts";

const HOUR = 60 * 60_000, DAY = 24 * HOUR;
/** Масштабы: неделя — сколько дней на экране и сколько из них позади; пять недель — весь цикл подписки. */
export const SCALES = { week: { days: 7, back: 1, word: "Неделя" }, month: { days: 35, back: 0, word: "5 недель" } } as const;
export type Scale = keyof typeof SCALES;
/** Отрезок календаря: масштаб и сдвиг в его длинах от сегодня. */
export function spanOf(scale: Scale, shift: number, now = Date.now()): { from: number; to: number } {
  const s = SCALES[scale], from = new Date(now).setHours(0, 0, 0, 0) + (shift * s.days - s.back) * DAY;
  return { from, to: from + s.days * DAY };
}
const short = (name: string) => name.slice(0, name.indexOf("@"));
const pct = (x: number) => `${Math.max(0, Math.min(100, x * 100))}%`;
const whenWord = (ms: number) => new Date(ms).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** Длина интервала словами: дни и часы, короткий — часы и минуты. */
const spanWord = (from: number, to: number) => leftWord(to, from);
/** Подпись наведения на блок: что это, от и до с датой и временем, длина интервала — тремя строками. */
const tipWord = (what: string, from: number, to: number, more = "") => `${what}${more}\n${whenWord(from)} — ${whenWord(to)}\n${spanWord(from, to)}`;
const dayWord = (ms: number) => new Date(ms).toLocaleDateString("ru", { day: "numeric", month: "short" });
const TELL = "Конец блока — сброс: счётчик обнуляется, непотраченное сгорает. Заливка левее линии «сейчас» — ресурс недобирает, и флот берёт его раньше; залито до конца — сессии ждут сброса.";
const TELL_CANCEL = "До этого часа подписка оплачена. Кенсел нажат сразу после платежа, поэтому здесь она кончается: последнюю неделю лимита надо выжечь к этому часу.";
const TELL_RENEW = "Подписка продлевается сама в этот день: ресурс работает дальше без перерыва. День называет последний счёт.";
const TELL_DARK = "Подписки нет: ресурс не берёт ни одна сессия. Эти дни не оплачиваются.";
const TELL_PAY = "Оплатить $200 и сразу нажать кенсел. Час стоит за 36 часов до сброса недели: первая неделя нового месяца успевает сгореть целиком, и за месяц выходит шесть недель лимита.";
const TELL_PAID = "Срок называет счёт из биллинга Claude — днём конца его периода — или час платежа: тогда оплачено до того же числа следующего месяца.";
const money = (amount: number, currency: string) => (currency === "USD" ? `$${amount}` : `${amount} ${currency}`);
const TIER = { "5x": "Max 5x", "10x": "Max 20x" };

type Kind = "week" | "cancel" | "dark" | "pay" | "paid" | "renew";
type Sel = { account: string; kind: Kind; from: number; to: number; word?: string };
/** rank — место ресурса в очереди траты своего вида: первого берёт новая сессия. */
type Row = { c: Column; p?: PlanAccount; rank?: number };
/** Группа строк календаря: проект и его ресурсы, «вне проектов» — или все ресурсы одной группой без заголовка. */
type Group = { id: string; title?: string; rows: Row[] };

function Calendar({ groups, admin, from, to, scale, onPaid }: { groups: Group[]; admin: boolean; from: number; to: number; scale: Scale; onPaid: (c: Column, since: number) => void }) {
  const now = Date.now(), n = SCALES[scale].days, rows = groups.flatMap((g) => g.rows);
  const x = (t: number) => (t - from) / (to - from);
  const days = Array.from({ length: n }, (_, i) => from + i * DAY);
  const today = new Date(now).setHours(0, 0, 0, 0);
  const [hover, setHover] = useState<number | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [sel, setSel] = useState<Sel | null>(null);
  const [until, setUntil] = useState("");
  const pick = (s: Sel) => (setSel(s), setUntil(""));
  const move = (e: React.PointerEvent) => {
    const head = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".cal-row.head .cal-lane");
    if (!head) return;
    const r = head.getBoundingClientRect(), f = (e.clientX - r.left) / r.width;
    setHover(f >= 0 && f <= 1 ? from + f * (to - from) : null);
    setOver((e.target as HTMLElement).closest<HTMLElement>("[data-pick]")?.dataset.word ?? null);
    setAt({ x: e.clientX, y: e.clientY });
  };
  const picked = (account: string, f: number, kind: Kind = "week", word?: string) => sel?.account === account && sel.from === f && sel.kind === kind && sel.word === word;
  const selCol = sel && rows.find((r) => r.c.name === sel.account);
  const seen = now >= from && now < to;
  /** Окна одной полосы на отрезке. */
  const lane = (c: Column, p: PlanAccount | undefined, b: Bar, i: number, rank?: number) => {
    const who = short(c.name), used = b.row?.used ?? 0, pace = b.row?.pace;
    return (p?.lanes?.find((l) => l.name === b.name)?.windows ?? []).filter((w) => w.to > from && w.from < to).map((w) => {
      const a = Math.max(w.from, from), z = Math.min(w.to, to), len = w.to - w.from, wide = z - a;
      // подписка кончилась — идущего окна нет: окна после платежа — прогноз
      const live = w.from <= now && w.to > now && !(c.kind === CLAUDE && p?.paid !== undefined && p.paid <= now);
      const wait = live && used >= 1;
      // заливка и черта темпа стоят во времени окна; видна их часть внутри отрезка
      const cut = (t: number) => (Math.max(a, Math.min(z, t)) - a) / wide;
      const fill = cut(w.from + used * len), mark = pace !== undefined ? w.from + pace * len : undefined;
      const word = tipWord(`${who} · ${b.word}`, w.from, w.to, wait ? " · ждёт сброса" : "");
      return (
        <i key={`${b.name}-${w.from}`} role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-span={b.name} data-ch={b.ch}
          className={`gl-win week${live ? " live" : ""}${wait ? " wait" : ""}${w.from < from ? " cut-l" : ""}${w.to > to ? " cut-r" : ""}${picked(c.name, w.from, "week", b.word) ? " sel" : ""}`}
          style={{ left: pct(x(a)), width: `calc(${pct(x(z) - x(a))} + 1px)`, top: 6 + i * 21 }} onClick={() => pick({ account: c.name, kind: "week", from: w.from, to: w.to, word: b.word })}>
          {live && <b className="gl-fill" style={{ width: pct(fill) }} />}
          {live && mark !== undefined && cut(mark) > fill + 0.005 && <b className="gl-lag" data-behind style={{ left: pct(fill), width: pct(cut(mark) - fill) }} />}
          {live && mark !== undefined && mark > a && mark < z && <b className="gl-pace" style={{ left: pct(cut(mark)) }} />}
          {live && i === 0 && rank !== undefined && <b className="gl-rank" data-rank={rank}>{rank}</b>}
          <em>{live ? (wait ? `ждёт ${leftWord(w.to, now)}` : `${Math.round(used * 100)}%`) : ""}</em>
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
        {groups.flatMap((g) => [g.title !== undefined ? <div key={`g-${g.id}`} className="cal-row cal-group" data-group={g.id}><b>{g.title}</b><span /></div> : null, ...g.rows.map(({ c, p, rank }) => {
          const who = short(c.name), on = true, bars = barsOf(c), cancel = c.kind === CLAUDE;
          return (
            <div key={`${g.id}-${c.name}`} className={`cal-row${sel?.account === c.name ? " sel" : ""}`} data-account={c.name} data-kind={c.kind} >
              <span className="cal-name">
                <span className="cal-who">
                  <b className="trunc" title={c.name}>{who}</b>
                  {on && <i role="button" tabIndex={0} data-pick data-paid={p?.paid ? "ok" : "none"} className={`cal-paid${p?.paid ? (cancel && p.paid <= now ? " out" : "") : " none"}${picked(c.name, 0, "paid") ? " sel" : ""}`}
                    onClick={() => pick({ account: c.name, kind: "paid", from: 0, to: p?.paid ?? 0 })}>{p?.paid ? (cancel ? (p.paid <= now ? "кончилась " : "до ") : "продление ") + dayWord(p.paid) : "нужен срок"}</i>}
                </span>
                <span className="cal-words">{bars.map((b) => <i key={b.name} data-ch={b.ch}>{b.word}</i>)}</span>
              </span>
              <span className="cal-lane" style={{ height: 10 + bars.length * 21 }}>
                {days.map((d, i) => <i key={d} className={`cal-cell${[0, 6].includes(new Date(d).getDay()) ? " rest" : ""}`} style={{ left: pct(i / n), width: pct(1 / n) }} />)}
                {bars.map((b, i) => lane(c, p, b, i, rank))}
                {on && p?.paid !== undefined && p.pay !== undefined && Math.max(p.paid, from) < Math.min(p.pay, to) && (() => {
                  const a = Math.max(p.paid, from), z = Math.min(p.pay, to), word = tipWord(`${who} · нет подписки`, p.paid, p.pay);
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-span="dark" className={`gl-dark${picked(c.name, p.paid, "dark") ? " sel" : ""}`} style={{ left: pct(x(a)), width: pct(x(z) - x(a)) }}
                    onClick={() => pick({ account: c.name, kind: "dark", from: p.paid!, to: p.pay! })} />;
                })()}
                {on && !cancel && p?.paid !== undefined && p.paid > from && p.paid < to && (() => {
                  const word = `${who} · продление подписки\n${whenWord(p.paid)}`;
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="renew" className={`gl-mark pay${picked(c.name, p.paid, "renew") ? " sel" : ""}`} style={{ left: pct(x(p.paid)) }}
                    onClick={() => pick({ account: c.name, kind: "renew", from: p.paid!, to: p.paid! })}><b>$</b></i>;
                })()}
                {on && cancel && p?.paid !== undefined && p.paid > from && p.paid < to && (() => {
                  const word = `${who} · кенсел: оплачено до ${whenWord(p.paid)}`;
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="cancel" className={`gl-mark cancel${picked(c.name, p.paid, "cancel") ? " sel" : ""}`} style={{ left: pct(x(p.paid)) }}
                    onClick={() => pick({ account: c.name, kind: "cancel", from: p.paid!, to: p.paid! })}><b>✕</b></i>;
                })()}
                {on && p?.pay !== undefined && p.pay < to && p.pay >= from - DAY && (() => {
                  const late = p.pay <= now, word = `${who} · платёж $200 · ${late ? "пора" : whenWord(p.pay)}`;
                  return <i role="button" tabIndex={0} data-pick data-word={word} aria-label={word} data-mark="pay" className={`gl-mark pay${late ? " late" : ""}${picked(c.name, p.pay, "pay") ? " sel" : ""}`} style={{ left: pct(x(Math.max(p.pay, from))) }}
                    onClick={() => pick({ account: c.name, kind: "pay", from: p.pay!, to: p.pay! })}><b>$</b></i>;
                })()}
                {seen && <i className="cal-now" style={{ left: pct(x(now)) }} />}
                {hover !== null && <i className="cal-cross" style={{ left: pct(x(hover)) }} />}
              </span>
            </div>
          );
        })])}
      </div>
      {hover !== null && at && <i className={`cal-tip${at.x > window.innerWidth - 260 ? " left" : ""}`} data-cross style={{ left: at.x, top: at.y }}>{over ?? whenWord(hover)}</i>}
      <div className="cal-info" data-card="info">
        {sel?.kind === "week" ? (
          <>
            <b>{short(sel.account)} · {sel.word}</b>
            <span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)} · {spanWord(sel.from, sel.to)}{sel.to > now && sel.from <= now ? ` · сброс через ${leftWord(sel.to, now)}` : ""}</span>
            <span>{TELL}</span>
          </>
        ) : sel?.kind === "cancel" ? (
          <><b>{short(sel.account)} · кенсел</b><span className="cal-info-when">оплачено до {whenWord(sel.to)}{sel.to > now ? ` · через ${leftWord(sel.to, now)}` : ""}</span><span>{TELL_CANCEL}</span></>
        ) : sel?.kind === "renew" ? (
          <><b>{short(sel.account)} · продление подписки</b><span className="cal-info-when">{whenWord(sel.to)}{sel.to > now ? ` · через ${leftWord(sel.to, now)}` : ""}</span><span>{TELL_RENEW}</span></>
        ) : sel?.kind === "dark" ? (
          <><b>{short(sel.account)} · нет подписки</b><span className="cal-info-when">{whenWord(sel.from)} — {whenWord(sel.to)} · {spanWord(sel.from, sel.to)}</span><span>{TELL_DARK}</span></>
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
            {selCol?.p?.bill && <span className="cal-info-when" data-bill={selCol.p.bill.invoice}>счёт {selCol.p.bill.invoice} · {TIER[selCol.p.bill.tier]} · {money(selCol.p.bill.amount, selCol.p.bill.currency)} · {dayWord(Date.parse(selCol.p.bill.start))} — {dayWord(Date.parse(selCol.p.bill.end))}</span>}
            <b>платёж был</b>
            <TextInput size="xs" type="datetime-local" aria-label="Платёж был" disabled={!admin} value={until} onChange={(e) => setUntil(e.currentTarget.value)} />
            {admin && selCol && <Button size="compact-xs" data-act="paid-set" disabled={!until || Number.isNaN(Date.parse(until))} onClick={() => (onPaid(selCol.c, Date.parse(until)), setSel(null))}>Записать</Button>}
            <span>{TELL_PAID}</span>
          </>
        ) : (
          <span className="cal-legend">
            <span><i className="gl-win week live"><b className="gl-fill" style={{ width: "55%" }} /></i>потрачено</span><span><b className="gl-rank">1</b>очередь траты</span><span><i className="gl-win week wait" />ждёт сброса</span><span><i className="gl-mark cancel"><b>✕</b></i>оплачено до</span><span><i className="gl-dark" />нет подписки</span><span><i className="gl-mark pay"><b>$</b></i>платёж</span>
          </span>
        )}
      </div>
    </>
  );
}

export function PlanPage({ cols, plans, projects, routes, admin, scale, shift, onView, onPaid, onBill }: {
  cols: Column[]; plans: PlanAccount[]; projects: Project[]; routes: ProjectRoute[]; admin: boolean;
  /** масштаб и сдвиг отрезка от сегодня, в длинах масштаба */ scale: Scale; shift: number; onView: (scale: Scale, shift: number) => void;
  onPaid: (c: Column, since: number) => void; onBill: (file: File) => void;
}) {
  const { from, to } = spanOf(scale, shift);
  // очередь траты — порядок службы внутри вида: столбцы уже стоят в нём
  const rows = cols.filter((c) => c.ok).map((c) => ({ c, p: plans.find((p) => p.account === c.name), rank: cols.filter((x) => x.ok && x.kind === c.kind).indexOf(c) + 1 }));
  /** вид: проекты, под каждым его ресурсы, внизу — вне проектов; или все ресурсы подряд */
  const [view, setView] = useState<"projects" | "all">("projects");
  const names = (id: string) => routes.find((r) => r.project === id)?.accounts ?? [];
  const free = rows.filter((r) => !routes.some((x) => x.accounts.includes(r.c.name)));
  const groups: Group[] = view === "all" ? [{ id: "all", rows }] : [...projects.map((p) => ({ id: p.id, title: p.name, rows: rows.filter((r) => names(p.id).includes(r.c.name)) })), ...(free.length ? [{ id: "", title: "Вне проектов", rows: free }] : [])];
  return (
    <div className="card planpage" data-card="plan" data-view={view}>
      <div className="cp-head">
        <span className="cal-nav">
          <ActionIcon variant="default" size="sm" aria-label="Раньше" onClick={() => onView(scale, shift - 1)}><IconChevronLeft size={15} /></ActionIcon>
          <b data-span-word>{dayWord(from)} — {dayWord(to - DAY)}</b>
          <ActionIcon variant="default" size="sm" aria-label="Позже" onClick={() => onView(scale, shift + 1)}><IconChevronRight size={15} /></ActionIcon>
          {shift !== 0 && <Button variant="default" size="compact-xs" data-act="today" onClick={() => onView(scale, 0)}>Сегодня</Button>}
        </span>
        <span className="cp-acts">
          <span className="uselever order" role="radiogroup" aria-label="Вид">
            <button type="button" role="radio" aria-checked={view === "projects"} onClick={() => setView("projects")}>По проектам</button>
            <button type="button" role="radio" aria-checked={view === "all"} onClick={() => setView("all")}>Все ресурсы</button>
          </span>
          <span className="uselever order" role="radiogroup" aria-label="Масштаб">
            {(Object.keys(SCALES) as Scale[]).map((s) => <button key={s} type="button" role="radio" aria-checked={s === scale} onClick={() => s !== scale && onView(s, 0)}>{SCALES[s].word}</button>)}
          </span>
          {admin && <FileButton accept="application/pdf" onChange={(file) => file && onBill(file)}>{(props) => <Tooltip label="Загрузить счёт"><ActionIcon variant="default" size="sm" aria-label="Загрузить счёт" {...props}><IconFileInvoice size={15} /></ActionIcon></Tooltip>}</FileButton>}
        </span>
      </div>
      {rows.length > 0 && <Calendar groups={groups} admin={admin} from={from} to={to} scale={scale} onPaid={onPaid} />}
    </div>
  );
}
