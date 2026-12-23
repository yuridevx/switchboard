// «Документы» — разбор: всё, что ждёт слова человека, карточками — по одной на документ: его ждущие секции стоят на карточке
// сверху вниз, в порядке страницы; над ними — о чём документ и слова человека, с которых предложения начались. Документ, у которого
// ждёт больше CARD_MAX секций, идёт несколькими карточками. Колода идёт по порядку: от корня проекта вглубь, в месте — от старшего
// предложения. Главное место разбора — телефон, и там он устроен как колода знакомств: карточку ведут пальцем — вправо «Да», влево
// «Не закреплять», — под ней ряд круглых кнопок. На большом экране — та же карточка и тот же ряд, а слова говорятся клавишами под
// левой рукой: A — назад, S — не закреплять, D — перерисовать, F — да, G — дальше. Слово под карточкой — о всех её ждущих секциях:
// «Да» закрепляет их, «Перерисовать» и «Не закреплять» — готовые комментарии к каждой. Слово об одной секции человек говорит
// у неё самой: «Сказать своё» (клавиша C) включает на странице карточки выбор места, как на странице документа, — комментарий
// называет секцию. Комментарий идёт тем же путём: строка базы сайта, сообщение рабочей сессии. Секция, о которой человек сказал,
// уходит из разбора до новой версии её документа — она у агента; вернулась с новой версией — снова ждёт слова.
// Полоса сверху — колода плиткой в её порядке: что ждёт, что у агента; плитка открывает свою карточку.
import { PART_WORD, fixed, type MemoryDoc, type MemoryPart } from "@sb/protocol";
import { IconArrowBackUp, IconBrush, IconCheck, IconLockOpen, IconMessage, IconPlayerSkipForward, IconX } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocal } from "../../lib/local.ts";
import { listOf } from "./pages.tsx";
import { follow, onPage, sayOf, useDocs, useStill, type FromPage, type ListSpec } from "./shared.tsx";

/** Готовые слова о секции: комментарий, который человек иначе писал бы руками. */
const REDRAW = "перерисуй визуально: смысл тот же, вместо текста — рисунок и короткие подписи";
const FREE = "не закрепляй: оставь секцию рабочей";
/** Насколько карточку надо увести вбок, чтобы это было словом, точек: ближе — она возвращается на место. */
const PULL = 90;
/** Сколько секций одного документа встаёт на одну карточку: больше человек с одного взгляда не закрепляет (дизайн «Карточка на слово человека»). */
const CARD_MAX = 6;

/** Карточка разбора: документ и его секции из отбора, в порядке реестра. id — имя документа, у второй и следующих — с номером. */
export type Card = { id: string; doc: string; parts: MemoryPart[] };
const depth = (place: string) => (place ? place.split("/").length : 0);
/** Колода из отбора: документ — карточка (по CARD_MAX секций); порядок — от корня проекта вглубь, в месте — от старшего предложения. */
export function cardsOf(list: MemoryPart[]): Card[] {
  const by = new Map<string, MemoryPart[]>();
  for (const s of list) by.set(s.doc, [...(by.get(s.doc) ?? []), s]);
  const since = (ps: MemoryPart[]) => Math.min(...ps.map((s) => s.src?.at ?? Infinity));
  return [...by].sort(([, a], [, b]) => depth(a[0].place) - depth(b[0].place) || a[0].place.localeCompare(b[0].place) || since(a) - since(b))
    .flatMap(([doc, ps]) => Array.from({ length: Math.ceil(ps.length / CARD_MAX) }, (_, n) => ({ id: n ? `${doc}:${n + 1}` : doc, doc, parts: ps.slice(n * CARD_MAX, (n + 1) * CARD_MAX) })));
}

export function Deck({ spec, row, bind }: { spec: ListSpec; row: MemoryDoc; bind: (tell: ((m: object) => void) | null) => void }) {
  const t = useDocs();
  const now = useRef(t);
  now.current = t;
  const cards = useMemo(() => cardsOf(listOf(t, spec, row)), [t.said, t.rows, spec, row.place]); // eslint-disable-line react-hooks/exhaustive-deps
  const docOf = (id: string) => t.rows.find((r) => r.id === id);
  // у агента: человек сказал о секции, и новой версии её документа с тех пор не было — хранится версия, при которой сказано
  const [sent, setSent] = useLocal<Record<string, number>>(`docs.sent.${t.project}`, {});
  const away = (s: MemoryPart) => sent[s.id] === (docOf(s.doc)?.rev ?? 1);
  /** Секции карточки, что ждут слова; but — о которых только что сказано. */
  const waits = (c: Card | undefined, but: string[] = []) => (c?.parts ?? []).filter((s) => s.state === "ask" && !away(s) && !but.includes(s.id));
  // на виду — карточка по имени: колода считается из реестра, место в ней не хранится
  const [on, setOn] = useState("");
  const found = cards.findIndex((c) => c.id === on), first = cards.findIndex((c) => waits(c).length > 0);
  const at = found >= 0 ? found : first >= 0 ? first : 0;
  const cur = cards[at], doc = cur && docOf(cur.doc), whole = !!cur?.parts[0]?.whole;
  // плитка карточки, что на виду, — в полосе на виду: на телефоне полоса идёт одной строкой и листается
  const strip = useRef<HTMLElement>(null);
  useEffect(() => { strip.current?.querySelector(".cur")?.scrollIntoView?.({ block: "nearest", inline: "center" }); }, [at, cards.length]);

  /** Дальше — к следующей карточке, где что-то ждёт слова; дальше таких нет — к первой такой. done — секции, о которых только что сказано. */
  const step = (done: string[] = []) => {
    const next = [...cards.slice(at + 1), ...cards.slice(0, at)].find((c) => waits(c, done).length > 0);
    if (next) setOn(next.id);
  };

  const frame = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(0);
  const tell = useCallback((m: object) => frame.current?.contentWindow?.postMessage(m, "*"), []);
  const fresh = useMemo(() => {
    const base = doc?.page ? t.urlOf(doc.page) : undefined;
    if (!base || !cur) return undefined;
    const u = new URL(base);
    // страница показывает названные секции, в своём порядке; документ целиком — без имён
    if (!whole) for (const s of cur.parts) u.searchParams.append("part", onPage(s));
    return u.href;
  }, [doc?.page, cur?.id, cur?.parts.map((s) => s.id).join(), whole, t.urlOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const { url, hash } = useStill(frame, cur?.id, { url: fresh, hash: doc?.hash });
  useEffect(() => { setH(0); if (!url) return; bind(tell); return () => bind(null); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  /** «Да» — всем ждущим секциям карточки одним словом. */
  const yes = () => { const w = waits(cur); if (!w.length) return; t.say(w.map((s) => sayOf(s, "yes"))); step(w.map((s) => s.id)); };
  /** Готовое слово — комментарий к каждой ждущей секции карточки: страница пишет его в базу сайта и говорит о нём, как о любом другом. */
  const note = (words: string) => { for (const s of waits(cur)) tell({ sb: "note", id: s.whole ? null : onPage(s), text: words }); };
  /** На карточке появился комментарий — готовое слово или свои слова у элемента: секция у агента; на карточке больше ничто
   *  не ждёт — разбор идёт дальше. part — секция, которую назвала страница; не назвала — сказано о карточке. */
  const said = (part?: string) => {
    if (!cur) return;
    const done = waits(cur).filter((s) => !part || onPage(s) === part);
    if (!done.length) return;
    setSent({ ...sent, ...Object.fromEntries(done.map((s) => [s.id, docOf(s.doc)?.rev ?? 1])) });
    if (!waits(cur, done.map((s) => s.id)).length) step(done.map((s) => s.id));
  };
  /** «Сказать своё»: страница карточки включает выбор места — как клавиша C; следующее касание называет секцию. */
  const own = () => tell({ sb: "c" });

  /* Карточку ведут пальцем вбок: вправо — «Да», влево — «Не закреплять». Палец стоит либо на самой карточке, либо на её
     странице в рамке — тогда страница говорит, насколько её увели. Вверх и вниз — обычная прокрутка секции. */
  const card = useRef<HTMLElement>(null);
  const lean = (dx: number) => {
    const el = card.current;
    if (!el) return;
    el.style.transform = dx ? `translateX(${dx}px) rotate(${dx / 24}deg)` : "";
    el.style.setProperty("--pull", String(Math.max(-1, Math.min(1, dx / PULL))));
  };
  /** Палец отпущен: карточка, уведённая дальше порога, улетает, и слово сказано; ближе — возвращается на место. */
  const drop = (dx: number) => {
    const el = card.current, word = waits(cur).length ? (dx > PULL ? "yes" : dx < -PULL ? "free" : null) : null;
    if (!el) return;
    const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches, was = el.style.transform || "none";
    if (!word) {
      lean(0);
      if (!quiet) el.animate?.([{ transform: was }, { transform: "none" }], { duration: 140, easing: "ease-out" });
      return;
    }
    lean(word === "yes" ? PULL : -PULL);
    const out = `translateX(${word === "yes" ? 130 : -130}%) rotate(${word === "yes" ? 14 : -14}deg)`;
    const fly = quiet ? undefined : el.animate?.([{ transform: was }, { transform: out, opacity: 0 }], { duration: 170, easing: "ease-in", fill: "forwards" });
    void (fly ? fly.finished : Promise.resolve()).then(word === "yes" ? yes : () => note(FREE));
  };
  /** Клавиши разбора — буквы под пальцами левой руки, в том же порядке, что кнопки под карточкой. */
  const key = (code: string): boolean => {
    if (code === "KeyF") yes();
    else if (code === "KeyD") note(REDRAW);
    else if (code === "KeyS") note(FREE);
    else if (code === "KeyA") { if (at > 0) setOn(cards[at - 1].id); }
    else if (code === "KeyG") { if (at < cards.length - 1) setOn(cards[at + 1].id); }
    else return false;
    return true;
  };
  // то, что зовут слушатели, — всегда нынешнее
  /** Пишут комментарий — карточка остаётся на виду, какой бы порядок ни пришёл с новым реестром. */
  const stay = () => { if (cur) setOn(cur.id); };
  const live = useRef({ key, said, lean, drop, stay });
  live.current = { key, said, lean, drop, stay };
  // Палец на самой карточке (не на её странице). Жест вбок экран забирает у браузера: иначе тот счёл бы его прокруткой
  // и съел следующее касание кнопки как её остановку.
  const stage = useRef<HTMLDivElement>(null);
  const shown = !!(cur && doc);
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    let f: { x: number; y: number; pull: boolean; dx: number } | null = null;
    const start = (e: TouchEvent) => { const p = e.touches[0]; f = e.touches.length === 1 && p ? { x: p.screenX, y: p.screenY, pull: false, dx: 0 } : null; };
    const move = (e: TouchEvent) => {
      const p = e.touches[0];
      if (!f || !p) return;
      const dx = p.screenX - f.x, dy = p.screenY - f.y;
      if (!f.pull && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) f.pull = true;
      if (!f.pull) return;
      if (e.cancelable) e.preventDefault();
      live.current.lean((f.dx = dx));
    };
    const end = () => { const g = f; f = null; if (g?.pull) live.current.drop(g.dx); };
    el.addEventListener("touchstart", start, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", end);
    el.addEventListener("touchcancel", end);
    return () => { el.removeEventListener("touchstart", start); el.removeEventListener("touchmove", move); el.removeEventListener("touchend", end); el.removeEventListener("touchcancel", end); };
  }, [shown]);
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      const m = e.data as (FromPage & { h?: number; code?: string; new?: boolean; dx?: number; part?: string }) | null;
      if (!m || !frame.current || e.source !== frame.current.contentWindow) return;
      if (m.sb === "size" && m.h) setH(m.h);
      else if (m.sb === "notes" && m.new) live.current.said(m.part);
      else if (m.sb === "write" && m.on) live.current.stay();
      else if (m.sb === "key" && m.code) live.current.key(m.code);
      else if (m.sb === "drag") live.current.lean(m.dx ?? 0);
      else if (m.sb === "drop") live.current.drop(m.dx ?? 0);
      else if (m.sb === "to") follow(now.current, m);
    };
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as Element | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, button, a, [contenteditable]")) return;
      // свою клавишу разбор забирает раньше остальных: у оболочки G начинает переход по разделам (G, потом A — «Архив»),
      // и «дальше, назад» увело бы с экрана
      if (live.current.key(e.code)) e.stopPropagation();
    };
    addEventListener("message", onMsg);
    addEventListener("keydown", onKey, true);
    return () => { removeEventListener("message", onMsg); removeEventListener("keydown", onKey, true); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!cards.length) return <div className="hole" data-list>Здесь ничто не ждёт слова.</div>;
  // нажатая кнопка не держит фокус: следующая клавиша — снова слово о карточке
  const press = (run: () => void) => (e: React.MouseEvent<HTMLButtonElement>) => { e.currentTarget.blur(); run(); };
  const tileOf = (c: Card) => (waits(c).length ? "ask" : c.parts.some((s) => s.state === "ask") ? "work" : c.parts[0].state);
  // слова человека, с которых начались предложения карточки: одна фраза — одна строка
  const words = cur ? [...new Set(cur.parts.flatMap((s) => (s.src?.words ? [s.src.words] : [])))] : [];
  const ready = waits(cur).length;
  // за карточкой видна следующая — пока есть что разбирать дальше
  const more = cards.some((c) => c !== cur && waits(c).length > 0);
  const titleOf = (c: Card) => { const d = docOf(c.doc); return d ? `${d.title}${c.parts.length > 1 ? ` · секций: ${c.parts.length}` : ""}` : c.doc; };
  return (
    <div className="tdeck" data-list data-deck={cur?.id ?? ""}>
      <nav ref={strip} className="dkstrip etiles" aria-label="Разбор">
        {cards.map((c, n) => <button key={c.id} type="button" className={`etile ${tileOf(c)}${n === at ? " cur" : ""}`} data-tile={c.id} title={titleOf(c)} aria-label={titleOf(c)} aria-current={n === at} onClick={press(() => setOn(c.id))} />)}
      </nav>
      {cur && doc ? (
        <div ref={stage} className="scroll dkbody">
          {more && <div className="dknext" aria-hidden="true" />}
          <article key={cur.id} ref={card} className={`dkcard${whole ? " whole" : ""}`} data-card={cur.id} data-parts={cur.parts.map((s) => s.id).join(" ")} data-state={tileOf(cur)}>
            <header className="dkhead">
              <button type="button" className="gwhere" data-open-doc={doc.id} title="Открыть документ целиком" onClick={() => t.toPage(doc.id, undefined, cur.parts[0].id)}>{t.pathOf(doc.place)} / {doc.title}</button>
              <span className="grow" />
              {ready ? null : cur.parts.some((s) => s.state === "ask") ? (t.unsent(cur.doc) ? <span className="schip ask">не отправлено</span> : <span className="schip work">у агента</span>) : <span className={`schip ${cur.parts[0].state}`}>{PART_WORD[cur.parts[0].state]}</span>}
            </header>
            {(doc.about || words.length > 0) && (
              <div className="dkabout" data-about>
                {doc.about && <p>{doc.about}</p>}
                {words.map((w) => <p key={w} className="dkwords" data-words>«{w}»</p>)}
              </div>
            )}
            <div className="dkpage">
              {url && <iframe ref={frame} key={`${url}#${hash}`} name="sb-card" className="dkframe" title={doc.title} src={url} style={whole ? undefined : { height: h || 120 }} />}
            </div>
            {/* печать слова проступает, пока карточку ведут: по ней видно, что скажет жест */}
            <span className="dkstamp yes" aria-hidden="true">Да</span>
            <span className="dkstamp free" aria-hidden="true">Не закреплять</span>
          </article>
        </div>
      ) : <div className="hole dkbody" data-deck-done>Здесь ничто не ждёт слова.</div>}
      {/* слова о карточке: назад, не закреплять, перерисовать, сказать своё, да, дальше; на большом экране у кнопки — её клавиша */}
      <footer className="dkbar">
        <button type="button" data-go="prev" aria-label="Назад" title="Предыдущая карточка — A" disabled={at <= 0} onClick={press(() => setOn(cards[at - 1].id))}><IconArrowBackUp size={22} stroke={2} /><kbd className="wide-only">A</kbd></button>
        <button type="button" data-say="free" aria-label="Не закреплять" title="Не закреплять: оставить секции рабочими — S" disabled={!ready} onClick={press(() => note(FREE))}><IconX size={32} stroke={2.6} /><kbd className="wide-only">S</kbd></button>
        <button type="button" data-say="redraw" aria-label="Перерисовать" title="Перерисовать визуально — D" disabled={!ready} onClick={press(() => note(REDRAW))}><IconBrush size={24} stroke={2} /><kbd className="wide-only">D</kbd></button>
        <button type="button" data-say="own" aria-label="Сказать своё" title="Сказать своё: затем коснитесь секции — C" disabled={!cur} onClick={press(own)}><IconMessage size={24} stroke={2} /><kbd className="wide-only">C</kbd></button>
        {cur && !ready && cur.parts.every(fixed)
          ? <button type="button" data-word="drop" aria-label="Снять" title="Снять закреплённое" onClick={press(() => t.say(cur.parts.map((s) => sayOf(s, "drop"))))}><IconLockOpen size={26} stroke={2} /></button>
          : <button type="button" data-word="yes" aria-label="Да" title={ready > 1 ? `Да: закрепить секции (${ready}) — F` : "Да: закрепить — F"} disabled={!ready} onClick={press(yes)}>{ready > 1 ? <b className="dkcount">{ready}</b> : null}<IconCheck size={32} stroke={2.6} /><kbd className="wide-only">F</kbd></button>}
        <button type="button" data-go="next" aria-label="Дальше" title="Дальше без слова — G" disabled={at >= cards.length - 1} onClick={press(() => setOn(cards[at + 1].id))}><IconPlayerSkipForward size={20} stroke={2} /><kbd className="wide-only">G</kbd></button>
      </footer>
    </div>
  );
}
