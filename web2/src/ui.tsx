// Малые части экранов: лампа, имя модели, время, тост, текст ответа.
import { modelFamily, modelVersion, nameOfRow, type SessionRow, works } from "@sb/protocol";
import { Children, isValidElement, lazy, memo, type ReactNode, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { type Lamp, useFleet } from "./fleet.ts";
import { href, useRoute } from "./route.ts";
import { useToast } from "./toast.ts";

const LAMP: Record<Lamp, string> = { ask: "ждёт ответа", fail: "сбой", new: "закончила, не прочитано", busy: "работает", rest: "отдыхает", idle: "свободна", off: "не работает" };
export const LampDot = ({ lamp }: { lamp: Lamp }) => <i className="lamp" data-lamp={lamp} role="img" aria-label={LAMP[lamp]} />;

/** Модель словами: «Opus 5.5», «Astra 6.3», «Neon High 4» — из её имени, без таблицы семейств. */
export function modelWord(model?: string): string {
  if (!model) return "";
  const words = modelFamily(model.split("/").at(-1)!).split("-").filter((w, i, all) => all.length === 1 || !["claude", "gpt", "gemini"].includes(w));
  return [...words.map((w) => w[0].toUpperCase() + w.slice(1)), modelVersion(model).join(".")].filter(Boolean).join(" ");
}

/** Время идёт раз в полминуты — одним таймером на страницу. */
let clock = Date.now();
const ticks = new Set<() => void>();
setInterval(() => ((clock = Date.now()), ticks.forEach((f) => f())), 30_000);
export const useNow = () => useSyncExternalStore((f) => (ticks.add(f), () => void ticks.delete(f)), () => clock);

export function span(ms: number): string {
  const m = Math.round(Math.abs(ms) / 60_000);
  return m < 1 ? `${Math.max(1, Math.round(Math.abs(ms) / 1000))} с` : m < 60 ? `${m} мин` : m < 48 * 60 ? `${Math.round(m / 60)} ч` : `${Math.round(m / 1440)} д`;
}
export const Ago = ({ at }: { at?: number }) => {
  const now = useNow();
  return at ? <time className="meta" dateTime={new Date(at).toISOString()} title={new Date(at).toLocaleString("ru")}>{now - at < 60_000 ? "сейчас" : span(now - at)}</time> : null;
};
/** До какого часа: сегодня — час, иначе с днём. */
const until = (at: number) => (new Date(at).toDateString() === new Date().toDateString() ? new Date(at).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }) : day(at));
/** Чего сессия ждёт сама, без человека: сброса лимита аккаунта или своего часа. */
export const pauseOf = (s: SessionRow): string | undefined => (s.wait ? `ждёт сброса лимита до ${until(s.wait)}` : !works(s) && s.rest ? `отдыхает до ${until(s.rest.until)}${s.rest.text && `: ${s.rest.text}`}` : undefined);
export const day = (at: number) => new Date(at).toLocaleString("ru", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Итог сессии одной строкой без разметки. Машина шлёт его началом ответа в одну строку: заголовки и списки стоят посреди неё, таблица — до конца. */
export const plain = (md: string): string => md
  .replace(/(^|\s)\|(?:[^|]*\|)+.*$/s, "")
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
  .replace(/\*\*|`+/g, "")
  .replace(/(^|\s)\*(\S[^*]*)\*(?=[\s.,;:!?)]|$)/g, "$1$2")
  .replace(/(^|[^\d\s]\s+)(?:#{1,6}|[-*+])\s+/g, "$1")
  // номер пункта — в начале или за концом предложения: «12 из 12. Осталось» — число, а не пункт
  .replace(/(^|[.:;!?]\s+)\d+[.)]\s+/g, "$1")
  .replace(/\s+/g, " ").trim();

/* ===== Тост ===== */
export const Toast = () => {
  const t = useToast();
  return <div className="toast" role="status" data-bad={t?.bad || undefined} hidden={!t}>{t?.text}</div>;
};

/* ===== Целиком ===== */

/** Лист поверх страницы: Esc, «Назад» телефона и нажатие мимо закрывают его средствами самого браузера и диалога. */
export function Sheet({ name, acts, onClose, children }: { name: string; acts?: ReactNode; onClose(): void; children: ReactNode }) {
  return (
    <dialog className="sheet" aria-label={name} ref={(el) => void (el && !el.open && el.showModal())} onClose={onClose} onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
      <header className="head"><h1>{name}</h1>{acts}<form method="dialog"><button aria-label="Закрыть">×</button></form></header>
      <div className="whole">{children}</div>
    </dialog>
  );
}
/** Картинка в ленте: нажатие показывает её целиком. */
export function Zoom({ name, acts, children }: { name: string; acts?: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <><button className="zoom" aria-label={`${name}: целиком`} onClick={() => setOpen(true)}>{children}</button>{open && <Sheet name={name} acts={acts} onClose={() => setOpen(false)}>{children}</Sheet>}</>;
}

/* ===== Текст ===== */

const Mermaid = lazy(() => import("./Mermaid.tsx"));
/** Схема mermaid рисунком; не разобралась — своим текстом. */
export const Scheme = ({ code }: { code: string }) => {
  const plain = <pre>{code}</pre>;
  return <Suspense fallback={plain}><Mermaid code={code} plain={plain} show={(pic) => <Zoom name="Схема">{pic}</Zoom>} /></Suspense>;
};

/** Позывной живой сессии в тексте — ссылка на её разговор; сессии нет — остаётся текстом. */
function Call({ callsign }: { callsign: string }) {
  const s = useFleet().sessions[callsign], r = useRoute();
  return s ? <a href={href({ at: "session", id: callsign, in: r.in })} title={nameOfRow(s)}>{callsign}</a> : <>{callsign}</>;
}
const CALL = /([a-z0-9][a-z0-9_-]*@[a-z0-9][a-z0-9_-]*)(?![\w-]|\.\w)/g;
const linked = (kids: ReactNode): ReactNode => Children.map(kids, (k) => (typeof k === "string" ? k.split(CALL).map((x, i) => (i % 2 ? <Call key={i} callsign={x} /> : x)) : k));

function Pre({ children }: { children?: ReactNode }) {
  const [done, setDone] = useState(false);
  const { children: inner, className } = isValidElement<{ children?: ReactNode; className?: string }>(children) ? children.props : {};
  const code = String(inner ?? "");
  if (className === "language-mermaid") return <Scheme code={code} />;
  return <div className="code"><pre>{children}</pre><button className="quiet" onClick={() => void navigator.clipboard.writeText(code).then(() => (setDone(true), setTimeout(setDone, 1500, false)))}>{done ? "Скопировано" : "Копировать"}</button></div>;
}
export const Prose = memo(({ text }: { text: string }) => (
  <div className="prose">
    <Markdown remarkPlugins={[remarkGfm]} components={{
      p: ({ children }) => <p>{linked(children)}</p>, li: ({ children }) => <li>{linked(children)}</li>, td: ({ children }) => <td>{linked(children)}</td>,
      code: ({ children, className }) => <code className={className}>{className ? children : linked(children)}</code>,
      a: ({ href: to, children }) => <a href={to} target="_blank" rel="noreferrer">{children}</a>, pre: Pre,
      table: ({ children }) => <div className="wide"><table>{children}</table></div>,
    }}>{text}</Markdown>
  </div>
));

/** Поле, которое растёт с текстом. Enter отправляет на клавиатуре; на сенсорном экране Enter — новая строка. */
export function Field({ value, onChange, onSend, label, autoFocus, onPaste }: { value: string; onChange(v: string): void; onSend?(): void; label: string; autoFocus?: boolean; onPaste?: React.ClipboardEventHandler }) {
  return <textarea rows={1} value={value} placeholder={label} aria-label={label} autoFocus={autoFocus} onPaste={onPaste} onChange={(e) => onChange(e.target.value)}
    onKeyDown={(e) => { if (onSend && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(pointer: fine)").matches) (e.preventDefault(), onSend()); }} />;
}

export function useKey(key: string, run: (e: KeyboardEvent) => void): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select");
      if (e.key === key && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) run(e);
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  });
}
