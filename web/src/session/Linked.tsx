// Адреса в тексте — ссылками: документ, место, сессия флота и тикет. В разметке их ставит Markdown.tsx, в простом тексте — Linked; правило, что адрес, — addr.ts.
import { type ReactNode, useContext, useId, useMemo } from "react";
import { useFleet } from "../store/fleet.ts";
import { ADDR, AddrOpen, aimOf, hrefOf, isAddr } from "./addr.ts";

/** Ссылка на документ или место: открывает его экран, а не новую вкладку. */
export function Addr({ addr, children }: { addr: string; children: ReactNode }) {
  const open = useContext(AddrOpen);
  if (!open) return <>{children}</>;
  return <a className="addr" href={addr} data-addr={addr} onClick={(e) => { e.preventDefault(); open(addr, e.currentTarget); }}>{children}</a>;
}

const Go = ({ aim, children }: { aim: string; children: ReactNode }) => <a className="addr" href={hrefOf(aim)} data-addr={aim}>{children}</a>;
/** Сессия, которая есть во флоте, хоть бы и остановленная, — ссылкой на её разговор, номер тикета — на его страницу. Сессии нет — остаётся текстом. */
export function Named({ word, children }: { word: string; children: ReactNode }) {
  const aim = useFleet((f) => aimOf(f.sessions, word));
  return aim ? <Go aim={aim}>{children}</Go> : <>{children}</>;
}

/** Простой текст, в котором адреса — ссылки; разметку не разбирает. Подписка на картину одна на весь текст: в выводе команды слов с дефисом тысячи. */
export function Linked({ text }: { text: string }) {
  const found = useMemo(() => [...text.matchAll(ADDR)].map((m) => [m.index, m[0]] as const), [text]);
  const to = useFleet((f) => found.map(([, w]) => (isAddr(w) ? w : aimOf(f.sessions, w))).join("\n")).split("\n");
  const out: ReactNode[] = [];
  let at = 0;
  for (const [i, [from, word]] of found.entries()) {
    if (!to[i]) continue;
    out.push(text.slice(at, from), isAddr(word) ? <Addr key={from} addr={word}>{word}</Addr> : <Go key={from} aim={to[i]}>{word}</Go>);
    at = from + word.length;
  }
  return <>{out}{text.slice(at)}</>;
}

/** Строка, которую нажатие раскрывает, со ссылками внутри: вложить ссылку в кнопку нельзя, поэтому нажатие ловит вся строка, а кнопка в ней — для клавиш
 *  и чтения вслух. */
export function Opener({ open, onToggle, className, title, children }: { open: boolean; onToggle(): void; className: string; title?: string; children: ReactNode }) {
  const id = useId();
  return (
    <div id={id} className={`opener ${className}`} title={title} onClick={(e) => void ((e.target as Element).closest("a") || onToggle())}>
      <button type="button" aria-expanded={open} aria-labelledby={id} />{children}
    </div>
  );
}
