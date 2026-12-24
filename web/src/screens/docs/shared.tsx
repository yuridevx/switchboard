import { thumbOf } from "../../lib/thumb.ts";
// «Документы» — общее для экрана и его страниц: контекст экрана, строка документа в списке, обзоры и разговор со страницей в рамке.
import type { KindDef, MemoryDoc, PlaceDef, Ref, TagDef } from "@sb/protocol";
import { IconPhoto } from "@tabler/icons-react";
import { createContext, useContext, useEffect, useRef, useState } from "react";

/** Слово человека из строки поиска — шаблоном для службы: знаки шаблона в нём — просто знаки. */
export const asPattern = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const onKey = (run: () => void) => (e: React.KeyboardEvent) => e.key === "Enter" && e.target === e.currentTarget && run();
/** Место выше по дереву: «fight/dodge» → «fight», у места верхнего уровня — корень. */
export const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** Обзор — страница, которую пульт собирает сам: журнал, счёт действий, память сессии. В реестре документов её нет. */
export type Overview = { id: "log" | "use" | "session"; title: string; about: string };
/** Вид записи о фиче системы: у проекта, где они есть, — обзор «Чем пользуются люди» и строка счёта в самой записи. */
export const FEATURE = "feature";
export const overviewsOf = (rows: MemoryDoc[]): Overview[] => [
  { id: "log", title: "Журнал", about: "Кто и когда записал или убрал документ" },
  ...(rows.some((r) => r.kind === FEATURE) ? [{ id: "use" as const, title: "Чем пользуются люди", about: "Кто какой фичей пользуется и где спотыкается" }] : []),
  { id: "session", title: "Сессия", about: "Что получит сессия с выбранными тегами: сообщение памяти — текстом, как его получит модель" },
];
/** Значок документа в структуре. */
export const Glyph = () => <IconPhoto size={15} stroke={1.6} className="tglyph" />;


/** Документ в любом списке — строкой с превью своей страницы: слева превью (грузится, когда строка на виду; новая версия записи — новое), имя и
 *  одна строка «что это», справа — что о нём важно. Так стоят документы места и найденные по тегу. */
export function DocRow({ doc, cls = "", open, sub, attrs, children }: { doc: MemoryDoc; cls?: string; open: () => void; sub?: React.ReactNode; attrs?: Record<string, string | undefined>; children?: React.ReactNode }) {
  const t = useDocs();
  return (
    <div className={`drow${cls ? ` ${cls}` : ""}`} role="button" tabIndex={0} {...attrs} onClick={open} onKeyDown={onKey(open)}>
      <div className="vthumb">{doc.page && <iframe key={doc.hash} className="vframe" src={thumbOf(t.urlOf(doc.page))} tabIndex={-1} aria-hidden="true" title="" loading="lazy" />}</div>
      <div className="drow-b"><b>{doc.title}</b>{sub != null && sub !== "" && <span className="vabout">{sub}</span>}</div>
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
  views: Overview[]; kinds: KindDef[];
  /** словарь тегов из устава проекта: их выбирает сессия */
  tagDefs: TagDef[];
  /** связи: на что ссылаются записи */
  refs: Ref[];
  toPlace: (place: string) => void;
  /** открыть адрес документа («page/имя») или места («at/путь») */
  toAddr: (addr: string) => void;
  /** among — список, из которого открыт документ: по нему его листают */
  toPage: (id: string, among?: string[]) => void;
  /** все документы проекта с этим тегом */
  toTag: (tag: string) => void;
  /** разговор, в котором сессия положила документ; talks — разговоры, которые можно открыть */
  toTalk: (session: string) => void; talks: string[];
  titleOf: (place: string) => string;
  /** путь места словами: «Бой / Уклонение» */
  pathOf: (place: string) => string;
  urlOf: (page: string) => string | undefined;
  /** слово вида документа: «дизайн», «срез» */
  kindOf: (e: MemoryDoc) => string;
};
const Ctx = createContext<DocsCtx | null>(null);

/** Что страница документа в рамке говорит экрану. */
export type FromPage = { sb?: string; to?: string; href?: string; /** высота страницы целиком */ h?: number; /** что должно быть на виду: пузырь у места */ top?: number; bottom?: number; /** комментарий пишут — или кончили; место для него выбирают — или нет */ on?: boolean; /** номер написанного */ id?: number } | null;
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
 *  Комментарий ушёл или пузырь закрыли — встаёт нынешняя. of — чья рамка: другой документ встаёт сразу. */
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
  }, [frame, of]);
  return shown;
}
/** Телефон: строка над записью и местом — вверх, структура, возврат в работу. На большом экране её нет. */
export const PhoneBar = createContext<React.ReactNode>(null);
export const DocsProvider = Ctx.Provider;
export const useDocs = (): DocsCtx => useContext(Ctx)!;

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
/** Раздел колонки «О ней»: имя и то, что под ним. Пустого раздела нет — его не рисует тот, кому сказать нечего. */
export const Part = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="ab-part"><h3>{title}</h3>{children}</section>;
