// Документ или обзор в середине экрана «Документы»: шапка, страница, версия для агента, связи и журнал.
import { fixed, type MemoryDoc } from "@sb/protocol";
import { IconHistory, IconLock, IconLockOpen, IconMarkdown, IconPhoto } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router";
import { Failed } from "../../common.tsx";
import { useLog, useText } from "./book.ts";
import { Deck } from "./deck.tsx";
import { MdText, SourceToggle } from "./md.tsx";
import { LogPage, LogRows, MapPage, SessionPage } from "./pages.tsx";
import { UseLine, UsePage, UsePeriod } from "./use.tsx";
import { Crumbs, FEATURE, follow, type FromPage, onPage, type Overview, sayAll, sayOf, stateWord, useDocs, useStill } from "./shared.tsx";

/** Шапка страницы — одна плоская строка: путь, имя и то, что ставит страница. Не помещается — сжимаются путь и источник. */
export function PageHead({ up, title, lead, children }: { up: string[]; title: string; /** стоит первым: возврат в работу */ lead?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="tphead">
      {lead}
      <Crumbs up={up} />
      <h2>{title}</h2>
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

/** То, что читает агент: отрисованным Markdown, а по кнопке — исходником, как в редакторе. Человек его только смотрит — слово он
 *  говорит на странице. */
const AgentText = ({ id, md }: { id: string; md: string | undefined }) => <div className="scroll tagent"><SourceToggle /><MdText id={id} md={md ?? ""} /></div>;

/** Обзор на месте документа: шапка — только место и имя. Ни замка, ни версий, ни вида для агента у обзора нет. */
export function OverviewPage({ v, bind, side }: { v: Overview; bind: (tell: ((m: object) => void) | null) => void; /** справа в шапке: на телефоне — кому идут слова человека */ side?: React.ReactNode }) {
  return (
    <>
      <PageHead up={[v.place]} title={v.title}>
        <span className="tkindw">обзор{v.spec.view === "use" && <UsePeriod />}</span>
        <span className="grow" />
        {side}
      </PageHead>
      {v.spec.view === "list" ? <Deck spec={v.spec} row={v} bind={bind} /> : v.spec.view === "map" ? <MapPage row={v} /> : v.spec.view === "session" ? <SessionPage /> : v.spec.view === "use" ? <UsePage /> : <LogPage row={v} />}
    </>
  );
}

/** Связи и журнал записи — сведениями, не картинкой: что это, на что она ссылается и кто на неё, и журнал — коммиты,
 *  предложения и слова человека. */
function InfoView({ row }: { row: MemoryDoc }) {
  const t = useDocs();
  const log = useLog(t.project, { row });
  const title = (id: string) => t.rows.find((r) => r.id === id)?.title ?? id;
  const to = t.refs.flatMap((r) => (r.from === row.id && r.to ? [r.to] : [])), back = t.refs.filter((r) => r.to === `page/${row.id}`).map((r) => r.from);
  const name = (addr: string) => (addr.startsWith("page/") ? title(addr.slice(5)) : t.pathOf(addr.replace(/^at\/?/, "")));
  const group = (word: string, key: string, rows: React.ReactNode[]) => rows.length > 0 && <div className="tlink-g" data-links={key}><b>{word}</b>{rows}</div>;
  return (
    <div className="scroll tinfo" data-info={row.id}>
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

/** Документ — визуальная страница: её рисует агент или пульт по данным. Части документа стоят на ней выносками; всё о части
 *  страница узнаёт у службы сама, а слово человека о ней передаёт экрану, и оно применяется сразу. Экран говорит странице
 *  только то, что знает он один: какие слова уже сказаны и какие разговоры можно открыть. Комментарии человек пишет на
 *  странице, а отправляет их экран — сессии, которую он выбрал. В шапке — теги, замок «целиком» и ещё два вида
 *  документа: версия для агента и связи с журналом.
 *  bind — страница отдаёт экрану свой вход. */
export function DocView({ row, bind, back }: { row: MemoryDoc; bind: (tell: ((m: object) => void) | null) => void; /** возврат к рабочей сессии: на телефоне её ленты на экране нет */ back?: React.ReactNode }) {
  const t = useDocs();
  const now = useRef(t);
  now.current = t;
  const from = useLocation().state as { among?: string[]; sel?: string } | null, among = from?.among;
  const text = useText(t, row);
  const url = row.page ? t.urlOf(row.page) : undefined;
  const frame = useRef<HTMLIFrameElement>(null), version = useStill(frame, row.id, row.hash);
  const [view, setView] = useState<View>("page");
  // часть, с которой документ открыт (из закреплённого места, списка или журнала): страница покажет её, как только расставит выноски
  const want = useRef(from?.sel);
  const tell = (m: object) => frame.current?.contentWindow?.postMessage(m, "*");
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as FromPage;
      if (!m || !frame.current || e.source !== frame.current.contentWindow) return;
      const { say, said } = now.current;
      if (m.sb === "ready") {
        // секцию страница знает под своим именем — именем секции в файле записи
        if (want.current) { const p = said.find((s) => s.id === want.current); tell({ sb: "sel", id: p ? onPage(p) : want.current }); want.current = undefined; }
      }
      else if (m.sb === "word" && m.id && m.word) { const p = said.find((s) => s.doc === row.id && onPage(s) === m.id); if (p) say([sayOf(p, m.word)]); }
      else if (m.sb === "to") follow(now.current, m);
    };
    addEventListener("message", on);
    return () => removeEventListener("message", on);
  }, [row.id]);
  useEffect(() => {
    if (!url) return;
    bind(tell);
    return () => bind(null);
  }, [url, bind]);
  // страница узнаёт, что закреплённое или связи изменились
  useEffect(() => tell({ sb: "fresh" }), [t.said, t.refs]);

  const k = t.kinds.find((x) => x.name === row.kind), i = among?.indexOf(row.id) ?? -1;
  const mine = t.said.filter((s) => s.doc === row.id);
  const asks = mine.filter((s) => s.state === "ask");
  // замок «целиком»: документ — источник, агент его только уточняет
  const locked = mine.some((s) => s.whole && fixed(s));
  const lock = () => t.say([sayAll(row, locked ? "drop" : "yes")]);
  return (
    <>
      <PageHead up={[row.place]} title={row.title} lead={back}>
        {mine.some(fixed) && <span className="tlock" role="img" aria-label="Есть закреплённое" title="В документе есть закреплённое" />}
        <span className="tkindw">{t.kindOf(row)}</span>
        {k?.states && <span className={`tstate ${row.state}`}>{stateWord(k, row.state)}</span>}
        {(row.tags?.length ?? 0) > 0 && <span className="tclip">{row.tags!.slice(0, 3).map((x) => <button key={x} type="button" className="ttag" data-tag={x} title={`Все документы проекта с тегом «${x}»`} onClick={() => t.toTag(x)}>{x}</button>)}</span>}
        <span className="grow" />
        {among && i >= 0 && among.length > 1 && (
          <span className="tpager" role="group" aria-label="Листать">
            <button type="button" aria-label="Предыдущий" disabled={i === 0} onClick={() => t.toPage(among[i - 1], among)}>‹</button>
            <span>{i + 1} из {among.length}</span>
            <button type="button" aria-label="Следующий" disabled={i === among.length - 1} onClick={() => t.toPage(among[i + 1], among)}>›</button>
          </span>
        )}
        {asks.length > 1 && <button type="button" className="tall" onClick={() => t.say(asks.map((s) => sayOf(s, "yes")))}>Да на все: {asks.length}</button>}
        <button type="button" className="twhole" aria-pressed={locked} aria-label={locked ? "Снять замок с документа" : "Закрепить документ целиком"} title={locked ? "Документ закреплён целиком: агент его только уточняет. Нажмите, чтобы снять" : "Закрепить документ целиком: агент сможет только уточнять"} onClick={lock}>{locked ? <IconLock size={16} stroke={1.7} /> : <IconLockOpen size={16} stroke={1.6} />}</button>
        <Views value={view} pick={setView} />
      </PageHead>
      {row.kind === FEATURE && <UseLine id={row.id} />}
      {!url ? <div className="hole" hidden={view !== "page"} />
        : <iframe ref={frame} key={`${url} ${version}`} name="sb-doc" className="siteframe" title={row.title} src={url} hidden={view !== "page"} />}
      {view === "agent" && (text.error ? <Failed error={text.error} retry={() => void text.refetch()} /> : <AgentText id={row.id} md={text.data} />)}
      {view === "info" && <InfoView row={row} />}
    </>
  );
}

/** Вход открытой страницы: ей говорят, что комментарии ушли и что закреплено. Клавиши страницы работают и из пульта: C включает комментарий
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
