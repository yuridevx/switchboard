// Непрерывный режим на странице: знак ∞ со сроком под полем ввода, строка со сводкой над ним, отдых в ленте. Режим одинаков у любой модели:
// срок стоит в документе сессии, отдых и счёт токенов ведёт её машина, сводку пишет сама сессия.
import { sessionRest, sessionSheet, termMs, type InputOf, type SessionRow } from "@sb/protocol";
import { IconInfinity } from "@tabler/icons-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";
import { Failed } from "../common.tsx";
import type { Tool } from "../chat/fold.ts";
import { answer } from "../chat/tools.ts";
import { useLocal } from "../lib/local.ts";
import { ago, duration, kilo, resetWord } from "../lib/time.ts";
import { phaseWord } from "../lib/work.ts";
import { phaseOf } from "../store/fleet.ts";
import { patchDoc } from "./doc.ts";
import { Md } from "./Md.tsx";

/** Сроки режима, часы: без срока он не включается. */
export const TERMS = [["8", "8 часов"], ["24", "сутки"], ["72", "трое суток"], ["168", "неделя"]] as const;
export const termEnd = (hours: string): number => Date.now() + Number(hours) * 3_600_000;

/** Знак ∞ в ряду значений документа: чем рисуется и что делает выбор срока. */
export function persistChip(s: SessionRow) {
  const at = s.spec.persist;
  return {
    label: "Непрерывно", word: at ? `до ${resetWord(at)}` : "выключено", options: at ? [...TERMS, ["off", `Выключить · стоит до ${resetWord(at)}`] as const] : TERMS,
    onPick: (v: string) => void patchDoc(s, { persist: v === "off" ? null : termEnd(v) }),
    face: <span className={`persist-mark${at ? " on" : ""}`}><IconInfinity size={16} />{at && <span className="w">до {resetWord(at)}</span>}</span>,
  };
}

/** Что делает непрерывная сессия. Вопрос человеку — раньше всего: до ответа работа стоит. Фраза «сейчас» — с возрастом: её пишет сама сессия, и она
 *  могла устареть. Фон идёт — она работает, а час отдыха стоит рядом. */
function saying(s: SessionRow) {
  if (s.ask) return `ждёт ответа: ${s.ask.text}`;
  const word = phaseWord(s);
  if (phaseOf(s) !== "works") return word ?? "прервана · ждёт сообщения";
  return `${s.now ? `${s.now.text} · ${ago(s.now.at)}` : word ?? "работает"}${s.rest ? ` · отдых до ${resetWord(s.rest.until)}` : ""}`;
}

/** Строка над вводом: что сессия делает либо до какого часа отдыхает и сколько ушло. Нажатие раскрывает сводку — ту же, с которой работает сама сессия. */
export function Persisting({ s }: { s: SessionRow }) {
  const [open, setOpen] = useLocal("persist.open", false);
  const on = !!s.spec.persist;
  // своего кадра у сводки нет: сессия правит её в ходе — перечитывается, когда ход кончился или сменился отдых
  const sheet = useQuery({ queryKey: [sessionSheet.name, { to: s.callsign }, s.last, s.rest?.until], queryFn: () => api.call(sessionSheet, { to: s.callsign }), enabled: on && open, retry: false, placeholderData: keepPreviousData });
  if (!on) return null;
  const doing = saying(s);
  return (
    <div className="runs" role="group" aria-label="Непрерывный режим">
      <div className="run-row">
        <button type="button" className="run-main" aria-expanded={open} title={open ? "Свернуть сводку" : "Показать сводку"} onClick={() => setOpen(!open)}><IconInfinity size={15} /><span className="trunc">{doing}</span></button>
        {s.spent !== undefined && <span className="muted run-n" title="Токенов с включения">{kilo(s.spent)}</span>}
      </div>
      {open && <div className="run-steps">{sheet.error ? <Failed error={sheet.error} retry={sheet.refetch} /> : sheet.data && <Md text={sheet.data.text || "Сводки ещё нет"} />}</div>}
    </div>
  );
}

/** Отдых в ленте: вызов, которым сессия его назвала. Отказ и вызов без ответа — обычной строкой вызова. */
export function restOf(call: Tool | undefined) {
  if (!call || !answer<{ until?: number }>(call)?.until) return null;
  const { in: term, text } = call.input as InputOf<typeof sessionRest>;
  return <div className="sysline"><IconInfinity size={14} /> отдых {duration(termMs(term))} · {text}</div>;
}
