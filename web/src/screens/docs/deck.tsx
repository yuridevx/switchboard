// «Документы» — разбор: всё, что ждёт слова человека, карточками по одной секции, в случайном порядке. Главное место разбора —
// телефон: карточка во всю ширину, слова человека — под большим пальцем. На карточке — сама секция страницы документа
// (страница с part=имя в адресе показывает только её), под ней — слово одним нажатием или клавишей: «Да» закрепляет;
// «Перерисовать» и «Не закреплять» — готовые комментарии к секции. Свои слова человек говорит у самого элемента секции:
// долгим нажатием пальцем или клавишей C — так же, как на странице документа. Комментарий идёт тем же путём: строка базы
// сайта, сообщение рабочей сессии. Секция, о которой человек сказал, уходит из разбора до новой версии её документа — она
// у агента; вернулась с новой версией — снова ждёт слова.
// Полоса сверху — весь разбор плиткой в его порядке: что ждёт, что у агента, что закреплено; плитка открывает свою карточку.
import { PART_WORD, fixed, type Entity, type Part } from "@sb/protocol";
import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocal } from "../../lib/local.ts";
import { listOf } from "./pages.tsx";
import { follow, useDocs, type FromPage, type ListSpec } from "./shared.tsx";

/** Готовые слова о секции: комментарий, который человек иначе писал бы руками. */
const REDRAW = "перерисуй визуально: смысл тот же, вместо текста — рисунок и короткие подписи";
const FREE = "не закрепляй: оставь секцию рабочей";

const shuffle = <T,>(list: T[]): T[] => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j]!, a[i]!]; }
  return a;
};

/** bind — карточка отдаёт экрану вход своей страницы: клавиши C и A пульта идут ей; onNotes — комментарии изменились. */
export function Deck({ spec, row, bind, onNotes }: { spec: ListSpec; row: Entity; bind: (tell: ((m: object) => void) | null) => void; onNotes: () => void }) {
  const t = useDocs();
  const now = useRef(t);
  now.current = t;
  const list = listOf(t, spec, row);
  const byId = useMemo(() => new Map(t.said.map((s) => [s.id, s])), [t.said]);
  const docOf = (s: Part) => t.rows.find((r) => r.id === s.doc);
  // у агента: человек сказал о секции, и новой версии её документа с тех пор не было — хранится версия, при которой сказано
  const [sent, setSent] = useLocal<Record<string, number>>(`docs.sent.${t.project}`, {});
  const away = (s: Part) => sent[s.id] === (docOf(s)?.rev ?? 1);
  const waits = (id: string | undefined, but?: string) => { const s = id ? byId.get(id) : undefined; return !!s && id !== but && s.state === "ask" && !away(s); };
  // порядок разбора — случайный, один на проход; новое встаёт в конец
  const [order, setOrder] = useState<string[]>([]);
  const [at, setAt] = useState(0);
  const ids = list.map((s) => s.id).join();
  useEffect(() => {
    const add = list.filter((s) => !order.includes(s.id)).map((s) => s.id);
    if (!add.length) return;
    const next = [...order, ...shuffle(add)];
    setOrder(next);
    if (!order.length) setAt(Math.max(0, next.findIndex((id) => waits(id))));
  }, [ids]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = byId.get(order[at] ?? ""), doc = cur && docOf(cur);
  // карточка вернулась от агента, а разбор стоял в конце — она встаёт на вид
  const first = order.findIndex((id) => waits(id));
  useEffect(() => { if (!cur && first >= 0) setAt(first); }, [cur, first]);
  // плитка карточки, что на виду, — в полосе на виду: на телефоне полоса идёт одной строкой и листается
  const strip = useRef<HTMLElement>(null);
  useEffect(() => { strip.current?.querySelector(".cur")?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [at, order]);

  /** Дальше — к следующей секции, что ждёт слова; круг пройден — оставшиеся заново, в новом порядке. done — секция, о которой только что сказано. */
  const step = (done?: string) => {
    const j = order.findIndex((id, n) => n > at && waits(id, done));
    if (j >= 0) return setAt(j);
    const again = shuffle(order.filter((id) => byId.has(id))), k = again.findIndex((id) => waits(id, done));
    setOrder(again);
    setAt(k >= 0 ? k : again.length);
  };

  const frame = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(0);
  const tell = useCallback((m: object) => frame.current?.contentWindow?.postMessage(m, "*"), []);
  const url = useMemo(() => {
    const base = doc?.page ? t.urlOf(doc.page) : undefined;
    if (!base || !cur) return undefined;
    const u = new URL(base);
    if (!cur.whole) u.searchParams.set("part", cur.id);
    return u.href;
  }, [doc?.page, cur?.id, cur?.whole, t.urlOf]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setH(0); if (!url) return; bind(tell); return () => bind(null); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  const part = cur && (cur.whole ? { doc: cur.doc } : { part: cur.id });
  const yes = () => { if (!cur || cur.state !== "ask") return; t.say([{ ...part!, word: "yes" }]); step(cur.id); };
  /** Готовое слово — комментарий к секции: страница карточки пишет его в базу сайта и говорит о нём, как о любом другом. */
  const note = (words: string) => { if (cur) tell({ sb: "note", id: cur.whole ? null : cur.id, text: words }); };
  /** На карточке появился комментарий — готовое слово или свои слова у элемента: секция у агента, разбор идёт дальше. */
  const said = () => {
    onNotes();
    if (!cur) return;
    setSent({ ...sent, [cur.id]: docOf(cur)?.rev ?? 1 });
    step(cur.id);
  };
  const key = (code: string) => {
    if (code === "Enter" || code === "NumpadEnter") yes();
    else if (code === "KeyR") note(REDRAW);
    else if (code === "KeyN") note(FREE);
    else if (code === "ArrowRight") step();
    else if (code === "ArrowLeft") setAt(Math.max(0, at - 1));
  };
  // то, что зовут слушатели, — всегда нынешнее
  const live = useRef({ key, said });
  live.current = { key, said };
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data as (FromPage & { h?: number; code?: string; new?: boolean }) | null;
      if (!m || !frame.current || e.source !== frame.current.contentWindow) return;
      if (m.sb === "size" && m.h) setH(m.h);
      else if (m.sb === "notes") (m.new ? live.current.said() : onNotes());
      else if (m.sb === "key" && m.code) live.current.key(m.code);
      else if (m.sb === "to") follow(now.current, m);
    };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as Element | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, button, a, [contenteditable]")) return;
      live.current.key(e.code);
    };
    addEventListener("message", onMsg);
    addEventListener("keydown", onKey);
    return () => { removeEventListener("message", onMsg); removeEventListener("keydown", onKey); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!list.length && !order.length) return <div className="hole" data-list>Здесь ничто не ждёт слова.</div>;
  // нажатая кнопка не держит фокус: следующая клавиша — снова слово о карточке
  const press = (run: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.blur(); run(); };
  const tileOf = (s: Part) => (s.state === "ask" ? (away(s) ? "work" : "ask") : s.state);
  const signs = cur && doc ? (doc.notes ?? []).filter((n) => n.part === cur.id) : [];
  return (
    <div className="tdeck" data-list data-deck={cur?.id ?? ""}>
      <nav ref={strip} className="dkstrip etiles" aria-label="Разбор">
        {order.flatMap((id, n) => { const s = byId.get(id); return s ? [<button key={id} type="button" className={`etile ${tileOf(s)}${n === at ? " cur" : ""}`} data-tile={id} title={s.title} aria-label={s.title} aria-current={n === at} onClick={press(() => setAt(n))} />] : []; })}
      </nav>
      {cur && doc ? (
        <div className="scroll dkbody">
          <article className={`dkcard${cur.whole ? " whole" : ""}`} data-part={cur.id} data-state={tileOf(cur)}>
            <header className="dkhead">
              <button type="button" className="gwhere" data-open-doc={doc.id} title="Открыть документ целиком" onClick={() => t.toPage(doc.id, undefined, cur.id)}>{t.pathOf(doc.place)} / {doc.title}</button>
              <span className="grow" />
              {signs.map((n) => <span key={n.sign} className="schip bad" title={n.text}>{n.sign}</span>)}
              {cur.state !== "ask" ? <span className={`schip ${cur.state}`}>{PART_WORD[cur.state]}</span> : away(cur) && <span className="schip work">у агента</span>}
            </header>
            {url && <iframe ref={frame} key={`${url}#${doc.rev ?? 1}`} name="sb-doc" className="dkframe" title={cur.title} src={url} style={cur.whole ? undefined : { height: h || 120 }} />}
          </article>
        </div>
      ) : <div className="hole dkbody" data-deck-done>Здесь ничто не ждёт слова.</div>}
      <footer className="dkbar">
        {cur && fixed(cur)
          ? <button type="button" data-word="drop" onClick={press(() => t.say([{ ...part!, word: "drop" }]))}>Снять</button>
          : <button type="button" className="dkyes" data-word="yes" title="Закрепить — Enter" disabled={!cur} onClick={press(yes)}>Да</button>}
        <button type="button" data-say="redraw" title="Перерисовать визуально — R" disabled={!cur} onClick={press(() => note(REDRAW))}>Перерисовать</button>
        <button type="button" data-say="free" title="Оставить рабочей секцией — N" disabled={!cur} onClick={press(() => note(FREE))}>Не закреплять</button>
        <span className="grow" />
        <span className="tpager" role="group" aria-label="Листать">
          <button type="button" data-go="prev" aria-label="Предыдущая" title="Предыдущая — ←" disabled={at <= 0} onClick={press(() => setAt(Math.max(0, at - 1)))}><IconChevronLeft size={18} stroke={1.8} /></button>
          <button type="button" data-go="next" aria-label="Дальше" title="Дальше без слова — →" disabled={!cur} onClick={press(() => step())}><IconChevronRight size={18} stroke={1.8} /></button>
        </span>
      </footer>
    </div>
  );
}
