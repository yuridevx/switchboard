// «Документы» — общее для экрана и его страниц: строка части документа и слово человека о ней.
// Часть документа закреплена (замок), предложена (жёлтая, ждёт слова) или свободна. Слово человека — «да», «нет», «снять» — не
// уходит сразу: оно копится в изменениях рабочей сессии (words) и применяется разом. Говорит он его у элемента страницы
// документа; здесь — то же слово в строках пульта: в закреплённом места и в списках. Слова состояний части — из договора.
import { HELD_WORD, PART_WORD, under, type EntityState, type KindDef, type LogEntry, type MemoryDoc, type MemoryPart, type PartState, type PlaceDef, type Ref, type Say, type TagDef } from "@sb/protocol";
import { IconLayoutList, IconPhoto } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";

/** Порядок состояний в списках: сначала то, что требует внимания. */
export const ORDER: EntityState[] = ["ask", "bad", "work", "none", "ok"];
export const WORD: Record<EntityState, string> = { ok: "в порядке", bad: "не в порядке", ask: "ждёт слова", work: "в работе", none: "не оценено" };
/** Порядок частей: что ждёт слова, закреплённое — от нарушенного к тому, что держится, . */
const PARTS: PartState[] = ["ask", "bad", "work", "none", "ok"];
/** Слово человека из строки поиска — шаблоном для службы: знаки шаблона в нём — просто знаки. */
export const asPattern = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const stateWord = (k: KindDef | undefined, s: EntityState) => k?.states?.[s] ?? WORD[s];
export const byState = <T extends { state: EntityState }>(a: T, b: T) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state);
/** Слово человека — запись запроса: о секции записи либо о записи целиком. */
export type Said = { record: string; section?: string; whole?: true; shared?: boolean; word: Say };
const ofRow = (r: { shared?: boolean }) => (r.shared ? { shared: true } : {});
/** Слово о секции: у записи, закреплённой целиком, — о записи. */
export const sayOf = (s: MemoryPart, word: Say): Said => ({ record: s.doc, ...(s.whole ? { whole: true } : { section: s.name }), ...ofRow(s), word });
/** Слово о записи целиком — замок в её шапке. */
export const sayAll = (r: MemoryDoc, word: Say): Said => ({ record: r.id, whole: true, ...ofRow(r), word });
/** Имя секции на странице записи: у закреплённой целиком — имя записи. */
export const onPage = (s: MemoryPart) => s.name || s.doc;
export const byPart = (a: MemoryPart, b: MemoryPart) => PARTS.indexOf(a.state) - PARTS.indexOf(b.state);
export const onKey = (run: () => void) => (e: React.KeyboardEvent) => e.key === "Enter" && e.target === e.currentTarget && run();
export const Tile = ({ state }: { state: EntityState }) => <i className={`etile ${state}`} />;
/** Место выше по дереву: «fight/dodge» → «fight», у места верхнего уровня — корень. */
export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Обзор — страница, которую пульт собирает сам из реестра документов: что ждёт слова, журнал, карта мест, документы на ревью.
 *  Своего содержания у обзора нет, в реестре документов его нет, закрепить в нём нечего: ни замка, ни версий, ни вида для
 *  агента. В структуре обзор стоит рядом с документами своего места и есть в каждом проекте. */
export type ListSpec = { view: "list"; state?: PartState[]; kind?: string; thumbs?: boolean };
export type Overview = MemoryDoc & { spec: ListSpec | { view: "map" } | { view: "log" } | { view: "session" } };
export const OVERVIEW = "~overview";
export function overviewsOf(rows: MemoryDoc[], kinds: KindDef[], places: PlaceDef[]): Overview[] {
  const one = (id: string, place: string, title: string, about: string, spec: Overview["spec"]): Overview => ({ id, place, kind: OVERVIEW, title, about, state: "ok", spec });
  return [
    one("wait", "", "Ждёт слова", "Всё, что ждёт вашего слова, по местам", { view: "list", state: ["ask"] }),
    one("log", "", "Журнал", "Кто, когда и каким словом закрепил, снял или перерисовал", { view: "log" }),
    one("map", "", "Карта проекта", "Места проекта на два уровня с погружением", { view: "map" }),
    one("session", "", "Сессия", "Что получит сессия с выбранными тегами: сообщение памяти — текстом, как его получит модель", { view: "session" }),
    // у места первого уровня — документы вида «сотнями», которые ждут слова: их проходят подряд
    ...kinds.filter((k) => k.many).flatMap((k) => places.filter((g) => !g.path.includes("/") && rows.some((r) => r.kind === k.name && r.state === "ask" && under(g.path, r.place)))
      .map((g) => one(`review-${k.name}-${g.path}`, g.path, `${k.title} на ревью`, `${k.title} места «${g.title}», которые ждут слова`, { view: "list", state: ["ask"], kind: k.name, thumbs: true }))),
  ];
}
/** Значок в структуре: документ — страница-картинка, обзор — список. */
export const Glyph = ({ data }: { data?: boolean }) => { const I = data ? IconLayoutList : IconPhoto; return <I size={15} stroke={1.6} className="tglyph" />; };

/** Адрес миниатюры страницы: та же страница с thumb=1 — панель сайта показывает её без кнопок. */
export const thumbOf = (url: string | undefined) => { if (!url) return undefined; const u = new URL(url); u.searchParams.set("thumb", "1"); return u.href; };

/** Документ в любом списке — строкой с превью своей страницы: слева превью (грузится, когда строка на виду), имя и одна строка
 *  «что это», справа — что о нём важно. Так стоят документы места, документы вида «сотнями», найденные по тегу и те, что ждут
 *  слова. mark — знак перед именем (состояние, замок); sub — вторая строка; thumb — своё превью вместо страницы. */
export function DocRow({ doc, cls = "", open, mark, sub, thumb, fresh, attrs, children }: {
  doc: MemoryDoc; cls?: string; open: () => void; mark?: React.ReactNode; sub?: React.ReactNode; thumb?: React.ReactNode;
  /** превью перечитывается, когда это значение меняется */ fresh?: string; attrs?: Record<string, string | undefined>; children?: React.ReactNode;
}) {
  const t = useDocs();
  return (
    <div className={`drow${cls ? ` ${cls}` : ""}`} role="button" tabIndex={0} {...attrs} onClick={open} onKeyDown={onKey(open)}>
      <div className="vthumb">{thumb ?? (doc.page && <iframe key={fresh} className="vframe" src={thumbOf(t.urlOf(doc.page))} tabIndex={-1} aria-hidden="true" title="" loading="lazy" />)}</div>
      <div className="drow-b"><b>{mark}{doc.title}</b>{sub != null && sub !== "" && <span className="vabout">{sub}</span>}</div>
      <div className="vmeta">{children}</div>
    </div>
  );
}

/** Комментарий человека к элементу страницы, который он ещё не отправил сессии: строка базы сайта. */
export type Note = { id: number; page: string; label: string; text: string };
export type DocsCtx = {
  project: string;
  /** документы проекта и его места — места называет словарь проекта */
  rows: MemoryDoc[]; places: PlaceDef[];
  /** обзоры проекта: их собирает пульт, в реестре документов их нет */
  views: Overview[];
  /** закреплённые и предложенные части всех документов проекта */
  said: MemoryPart[]; kinds: KindDef[];
  /** словарь тегов из устава проекта: их выбирает сессия */
  tagDefs: TagDef[];
  /** связи: на что ссылаются записи */
  refs: Ref[];
  /** журнал проекта: что рисовали, предлагали и закрепляли */
  log: LogEntry[];
  /** комментарий к документу ещё не дошёл до рабочей сессии */
  unsent: (doc: string) => boolean;
  /** слово человека о секции или о документе целиком — применяется сразу */
  say: (says: Said[]) => void;
  toPlace: (place: string) => void;
  /** открыть адрес документа («page/имя») или места («at/путь») */
  toAddr: (addr: string) => void;
  /** among — список, из которого открыт документ: по нему его листают; sel — часть, которую показать на его странице */
  toPage: (id: string, among?: string[], sel?: string) => void;
  /** все документы проекта с этим тегом */
  toTag: (tag: string) => void;
  /** разговор, в котором сказано слово: сессия и её сообщение; talks — разговоры, которые можно открыть */
  toTalk: (session: string) => void; talks: string[];
  titleOf: (place: string) => string;
  /** путь места словами: «Бой / Уклонение» */
  pathOf: (place: string) => string;
  urlOf: (page: string) => string | undefined;
  /** слово вида документа: «дизайн», «срез» */
  kindOf: (e: MemoryDoc) => string;
  /** документов этого вида сотни: в структуре они не стоят по одному */
  many: (kind: string) => boolean;
};
const Ctx = createContext<DocsCtx | null>(null);

/** Что страница документа в рамке говорит экрану. */
export type FromPage = { sb?: string; id?: string | null; to?: string; href?: string; word?: Say | null; /** комментарий добавлен */ new?: boolean; /** комментарий пишут — или кончили */ on?: boolean } | null;
/** Одна ли это страница сайта: тот же файл и то же имя страницы в адресе. */
const samePage = (a: URL, b: URL) => a.pathname === b.pathname && (a.searchParams.get("page") ?? a.search) === (b.searchParams.get("page") ?? b.search);
/** Страница ведёт вглубь ({sb: "to"}): разговор, документ, место или обычная ссылка на другую страницу того же сайта —
 *  она открывается документом реестра, незнакомая — в новой вкладке. */
export function follow(t: DocsCtx, m: NonNullable<FromPage>) {
  if (m.to?.startsWith("talk/")) t.toTalk(m.to.slice(5));
  else if (m.to) t.toAddr(m.to);
  else if (m.href) {
    const to = new URL(m.href), hit = t.rows.find((r) => { const u = r.page ? t.urlOf(r.page) : undefined; return !!u && samePage(new URL(u), to); });
    if (hit) t.toPage(hit.id); else window.open(m.href, "_blank", "noopener");
  }
}
/** Что стоит в рамке. Пока человек пишет на странице комментарий, рамка держит прежнюю версию: новая перезагрузила бы её и стёрла набранное.
 *  Комментарий ушёл или пузырь закрыли — встаёт нынешняя. of — чья рамка: другой документ или карточка встают сразу. */
export function useStill<T>(frame: React.RefObject<HTMLIFrameElement | null>, of: string | undefined, src: T): T {
  const [held, hold] = useState<{ of: string | undefined; src: T } | null>(null);
  const shown = held && held.of === of ? held.src : src, now = useRef({ of, src: shown });
  now.current = { of, src: shown };
  useEffect(() => {
    const on = (e: MessageEvent) => {
      const m = e.data as FromPage;
      if (m?.sb === "write" && frame.current && e.source === frame.current.contentWindow) hold(m.on ? now.current : null);
    };
    addEventListener("message", on);
    return () => { removeEventListener("message", on); hold(null); };
  }, [of]); // eslint-disable-line react-hooks/exhaustive-deps
  return shown;
}
export const DocsProvider = Ctx.Provider;
export const useDocs = (): DocsCtx => useContext(Ctx)!;

const stop = (run: () => void) => (e: React.MouseEvent) => { e.stopPropagation(); run(); };


/** Часть документа строкой пульта. Закреплённая — с замком в цвет состояния, словом состояния и тем, чем держится;
 *  у неблагополучной — что видит проверка. Предложенная — жёлтая, с тем, кто предложил. where — её документ. */
export function Line({ s, open, where }: { s: MemoryPart; open?: () => void; where?: { title: string; go: () => void } }) {
  const whole = !!s.whole && s.state !== "ask";
  return (
    <div className={`gline ${s.state}${open ? " link" : ""}`} data-part={s.id} role={open ? "button" : "listitem"} tabIndex={open ? 0 : undefined} onClick={open} onKeyDown={open && onKey(open)}>
      <span className="gmark">{s.state === "ask" ? <i className="tmark ask" /> : <span className="tlock" />}</span>
      <div className="gbody">
        <p className="gtext">{s.title}</p>
        <div className="gmeta">
          <b>{whole ? "закреплён целиком" : PART_WORD[s.state]}</b>
          {s.held && !whole && <span>{HELD_WORD[s.held]}</span>}
          {s.state === "ask" && s.src && <span className="mono">{s.src.who}</span>}
          {s.note && s.state !== "ok" && s.state !== "ask" && <span>{s.note}</span>}
          {where && <button type="button" className="gwhere" onClick={stop(where.go)}>{where.title}</button>}
        </div>
      </div>
    </div>
  );
}

/** Место и все места над ним, от верхнего: «fight/dodge» → «fight», «fight/dodge». */
export const pathUp = (place: string) => (place ? place.split("/").map((_, i, a) => a.slice(0, i + 1).join("/")) : []);

/** Документы места по порядку видов — как их назвал словарь проекта. */
export const useRank = () => {
  const { kinds } = useDocs();
  return (e: MemoryDoc) => { const i = kinds.findIndex((k) => k.name === e.kind); return i >= 0 ? i : 99; };
};

/** Путь мест над именем — по нему идут вверх. */
export function Crumbs({ up }: { up: string[] }) {
  const t = useDocs();
  return <nav className="tcrumbs" aria-label="Выше">{up.map((p) => <button key={p || "~"} type="button" onClick={() => t.toPlace(p)}>{t.titleOf(p)}</button>)}</nav>;
}
/** Знаки у имени места и документа: нарушено, ждёт слова, есть закреплённое. */
export const Marks = ({ bad, ask, lock }: { bad: boolean; ask: boolean; lock: boolean }) => <>{bad && <i className="tmark bad" />}{ask && <i className="tmark ask" />}{lock && <span className="tlock" />}</>;
