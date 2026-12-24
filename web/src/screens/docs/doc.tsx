// Документ или обзор в середине экрана «Документы»: шапка, страница, версия для агента, связи и журнал.
import { type MemoryDoc, sessionName } from "@sb/protocol";
import { IconHistory, IconMarkdown, IconMessagePlus, IconPhoto } from "@tabler/icons-react";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router";
import { Failed } from "../../common.tsx";
import { day } from "../../lib/time.ts";
import { useLog, useText } from "./book.ts";
import { MdText, SourceToggle } from "./md.tsx";
import { LogPage, LogRows, SessionPage } from "./pages.tsx";
import { UsePage } from "./use.tsx";
import { Crumbs, follow, type FromPage, type Overview, PhoneBar, useDocs, useStill } from "./shared.tsx";

/** Шапка страницы — одна плоская строка: путь, имя и то, что ставит страница. Не помещается — сжимаются путь и источник. На телефоне путь — строка
 *  вверх (PhoneBar), а имя записи стоит заголовком на самой странице (inside). */
export function PageHead({ up, title, inside, children }: { up: string[]; title: string; inside?: boolean; children?: React.ReactNode }) {
  const bar = useContext(PhoneBar);
  return (
    <header className="tphead">
      {bar ?? <Crumbs up={up} />}
      {!(bar && inside) && <h2>{title}</h2>}
      {children}
    </header>
  );
}

/** Виды документа: страница — для человека; версия для агента — текст; связи и журнал. */
type View = "page" | "agent" | "info";

function Views({ value, pick }: { value: View; pick: (v: View) => void }) {
  return (
    <span className="tforms" role="tablist" aria-label="Вид">
      <button type="button" role="tab" aria-selected={value === "page"} aria-label="Страница" title="Страница — для человека" onClick={() => pick("page")}><IconPhoto size={16} stroke={1.6} /></button>
      <button type="button" role="tab" aria-selected={value === "agent"} aria-label="Версия для агента" title="Версия для агента — текст, который читает сессия" onClick={() => pick("agent")}><IconMarkdown size={16} stroke={1.6} /></button>
      <button type="button" role="tab" aria-selected={value === "info"} aria-label="Связи и журнал" title="Связи и журнал: что показывает, где показан, схема вида, версии, откуда что взялось" onClick={() => pick("info")}><IconHistory size={16} stroke={1.6} /></button>
    </span>
  );
}

/** То, что читает агент: отрисованным Markdown, а по кнопке — исходником, как в редакторе. Человек его только смотрит — говорит он
 *  комментарием на странице. */
const AgentText = ({ id, md }: { id: string; md: string | undefined }) => <div className="scroll tagent"><SourceToggle /><MdText id={id} md={md ?? ""} /></div>;

/** Обзор на месте документа: шапка — только место и имя. Ни версий, ни вида для агента у обзора нет. */
export function OverviewPage({ v }: { v: Overview }) {
  const Body = { log: LogPage, session: SessionPage, use: UsePage }[v.id];
  return (
    <>
      <PageHead up={[""]} title={v.title}>
        <span className="tkindw">обзор</span>
      </PageHead>
      <Body />
    </>
  );
}

/** Связи и журнал записи — сведениями, не картинкой: что это, на что она ссылается и кто на неё, и журнал — её
 *  коммиты. */
function InfoView({ row, head }: { row: MemoryDoc; /** телефон: имя записи — на самой странице */ head: React.ReactNode }) {
  const t = useDocs();
  const log = useLog(t.project, { row });
  const title = (id: string) => t.rows.find((r) => r.id === id)?.title ?? id;
  const to = t.refs.flatMap((r) => (r.from === row.id && r.to ? [r.to] : [])), back = t.refs.filter((r) => r.to === `page/${row.id}`).map((r) => r.from);
  const name = (addr: string) => (addr.startsWith("page/") ? title(addr.slice(5)) : t.pathOf(addr.replace(/^at\/?/, "")));
  const group = (word: string, key: string, rows: React.ReactNode[]) => rows.length > 0 && <div className="tlink-g" data-links={key}><b>{word}</b>{rows}</div>;
  return (
    <div className="scroll tinfo" data-info={row.id}>
      {head}
      {row.about && <p className="tdesc">{row.about}</p>}
      {to.length + back.length > 0 && (
        <section className="tlinks" aria-label="Связи">
          {group("Ссылается на", "to", to.map((a) => <button key={a} type="button" className="tlink" onClick={() => t.toAddr(a)}><span className="tlink-t">{name(a)}</span></button>))}
          {group("На него ссылаются", "back", back.map((id) => <button key={id} type="button" className="tlink" onClick={() => t.toPage(id)}><span className="tlink-t">{title(id)}</span></button>))}
        </section>
      )}
      {log.error ? <Failed error={log.error} retry={log.refetch} /> : log.loaded && <LogRows log={log.log} more={log.more} own />}
    </div>
  );
}

/** Страница записи отстала: новость (news) позже дня, когда её рисовали. Правка текста без новости её не старит. Новость знает день, а страница — час:
 *  сравниваются дни, у часа — день того, кто смотрит. */
const isBehind = (d: MemoryDoc): d is MemoryDoc & { news: NonNullable<MemoryDoc["news"]> } =>
  !!d.drawn && !!d.news && new Date(d.news.at).toISOString().slice(0, 10) > new Date(d.drawn).toLocaleDateString("sv");

/** Документ — визуальная страница: её рисует агент или пульт по данным. Комментарии человек пишет на самой странице, а отправляет их
 *  экран — сессии, которую он выбрал. В шапке — теги и ещё два вида документа: версия для агента и связи с журналом.
 *  bind — страница отдаёт экрану свой вход. */
export function DocView({ row, bind, wrote, sent, unsent, under, say }: { row: MemoryDoc; bind: (tell: ((m: object) => void) | null) => void; /** на странице написан комментарий с этим номером */ wrote: (note: number) => void; /** кому ушёл комментарий, написанный здесь */ sent?: string; /** комментарий ещё не у сессии: выбор, кому его отдать */ unsent?: React.ReactNode; /** телефон: «О ней» — под страницей */ under?: React.ReactNode; /** телефон: поле «Сказать» — внизу, на виду */ say?: React.ReactNode }) {
  const t = useDocs();
  const now = useRef(t);
  now.current = t;
  const among = (useLocation().state as { among?: string[] } | null)?.among;
  const text = useText(t, row);
  const url = row.page ? t.urlOf(row.page) : undefined;
  const frame = useRef<HTMLIFrameElement>(null), version = useStill(frame, row.id, `${row.hash} ${row.drawn ?? ""}`);
  const [view, setView] = useState<View>("page"), [h, setH] = useState(0), [aiming, setAiming] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as FromPage;
      if (!m || !frame.current || e.source !== frame.current.contentWindow) return;
      if (m.sb === "to") follow(now.current, m);
      else if (m.sb === "size" && m.h) setH(m.h);
      // листается колонка, а не рамка: пузырь у места страница сама на вид не подвинет
      else if (m.sb === "see" && box.current) { const at = frame.current.offsetTop, { scrollTop, clientHeight } = box.current, top = at + (m.top ?? 0) - 8, bottom = at + (m.bottom ?? 0) + 8; if (bottom > scrollTop + clientHeight) box.current.scrollTop = bottom - clientHeight; else if (top < scrollTop) box.current.scrollTop = top; }
      else if (m.sb === "note" && m.id) wrote(m.id);
      else if (m.sb === "mode") setAiming(!!m.on);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [row.id, wrote]);
  useEffect(() => {
    if (!url) return;
    bind((m) => frame.current?.contentWindow?.postMessage(m, "*"));
    return () => bind(null);
  }, [url, bind]);
  const i = among?.indexOf(row.id) ?? -1, name = useContext(PhoneBar) && <h1 className="trname">{row.title}</h1>;
  return (
    <>
      <PageHead up={[row.place]} title={row.title} inside>
        <span className="tkindw">{t.kindOf(row)}</span>
        {(row.tags?.length ?? 0) > 0 && <span className="tclip">{row.tags!.slice(0, 3).map((x) => <button key={x} type="button" className="ttag" data-tag={x} title={`Все документы проекта с тегом «${x}»`} onClick={() => t.toTag(x)}>{x}</button>)}</span>}
        <span className="grow" />
        {among && i >= 0 && among.length > 1 && (
          <span className="tpager" role="group" aria-label="Листать">
            <button type="button" aria-label="Предыдущий" disabled={i === 0} onClick={() => t.toPage(among[i - 1], among)}>‹</button>
            <span>{i + 1} из {among.length}</span>
            <button type="button" aria-label="Следующий" disabled={i === among.length - 1} onClick={() => t.toPage(among[i + 1], among)}>›</button>
          </span>
        )}
        {unsent ? <span className="tunsent" role="status">Комментарий не отправлен {unsent}</span> : sent && !aiming && <Link to={`/work/${sent}`} className="tsent" role="status">Ушло, ответит {sessionName(sent)}</Link>}
        {/* то же, что клавиша C и долгое нажатие: следующее нажатие на странице выбирает место */}
        {url && view === "page" && <button type="button" className="tnote" aria-pressed={aiming} aria-label="Комментарий к месту" title="Комментарий к месту на странице — клавиша C" onClick={() => frame.current?.contentWindow?.postMessage({ sb: "c" }, "*")}><IconMessagePlus size={16} stroke={1.6} />{aiming && "выберите место"}</button>}
        <Views value={view} pick={setView} />
      </PageHead>
      {isBehind(row) && view === "page" && <div className="tuse" role="note"><span>С {day(row.news.at)} иначе: {row.news.text}</span><button type="button" className="linkbtn" onClick={() => setView("agent")}>Показать текст</button></div>}
      {/* страница стоит в полный рост: прокрутка одна — у колонки. Высоту называет сама страница; пока не назвала — рамка во всю колонку */}
      <div ref={box} className="scroll trec" hidden={view !== "page"}>
        {name}
        {url && <iframe ref={frame} key={`${url} ${version}`} name="sb-doc" className="siteframe" title={row.title} src={url} style={h ? { height: h } : undefined} />}
        {under}
      </div>
      {view === "agent" && (text.error ? <Failed error={text.error} retry={() => void text.refetch()} /> : <AgentText id={row.id} md={text.data} />)}
      {view === "info" && <InfoView row={row} head={name} />}
      {say}
    </>
  );
}

/** Вход открытой страницы: ей говорят, что комментарии ушли. Клавиши страницы работают и из пульта: C включает комментарий
 *  на открытой странице, Esc выключает — своей панели у страницы в рамке нет. */
export function usePage() {
  const page = useRef<((m: object) => void) | null>(null);
  const bind = useCallback((tell: ((m: object) => void) | null) => void (page.current = tell), []);
  const tell = useCallback((m: object) => page.current?.(m), []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as Element | null;
      if (e.ctrlKey || e.metaKey || e.altKey || el?.closest("input, textarea, select, [contenteditable]")) return;
      if (e.code === "KeyC") tell({ sb: "c" });
      else if (e.key === "Escape") tell({ sb: "c", on: false });
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [tell]);
  return { bind, tell };
}
