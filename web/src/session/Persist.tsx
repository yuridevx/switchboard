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
import { ago, daysTo, dueDay, duration, hhmm, kilo, resetWord } from "../lib/time.ts";
import { stateOf, wordOf } from "../lib/state.tsx";
import { askWord } from "../lib/work.ts";
import { patchDoc } from "./doc.ts";
import { Linked, Opener } from "./Linked.tsx";
import { Md } from "./Md.tsx";

/** Сроки режима: без срока он не включается. */
export const TERMS = [["8h", "8 часов"], ["24h", "сутки"], ["3d", "трое суток"], ["7d", "неделя"]] as const;
export const termEnd = (term: string): number => Date.now() + termMs(term);

/** Срок у знака: «до чт 18:14»; в узком ряду остаётся главное — сегодня час, дальше завтра «сб», «30 дек.». Завтрашний — с часом и там: вечером
 *  «8 часов» и «сутки» кончаются в один день. */
function Until({ at }: { at: number }) {
  const due = dueDay(at);
  return <span className="w"><span className="more">до </span>{due || hhmm(at)}{due && <span className={daysTo(at) > 1 ? "more" : undefined}> {hhmm(at)}</span>}</span>;
}

/** Знак ∞ в ряду значений документа: чем рисуется и что делает выбор срока. */
export function persistChip(s: SessionRow) {
  const at = s.spec.persist;
  return {
    label: "Непрерывно", word: at ? `до ${resetWord(at)}` : "выключено", options: at ? [...TERMS, ["off", "Выключить"] as const] : TERMS,
    head: at ? `Непрерывно · до ${resetWord(at)}` : undefined,
    onPick: (v: string) => void patchDoc(s, { persist: v === "off" ? null : termEnd(v) }),
    face: <span className={`persist-mark${at ? " on" : ""}`}><IconInfinity size={16} />{at && <Until at={at} />}</span>,
  };
}

/** Что делает непрерывная сессия. Вопрос человеку — раньше всего: до ответа работа стоит. Фраза «сейчас» — с возрастом: её пишет сама сессия, и она
 *  могла устареть. Фон идёт — она работает, а час отдыха стоит рядом. */
function saying(s: SessionRow) {
  if (s.ask) return askWord(s.ask, "ждёт ответа: ");
  // читал ли человек её итог, здесь неважно: состояние — ничьими глазами
  const st = stateOf(s, "");
  // свободна и не отдыхает — её прервали: сама она не продолжит
  if (st === "idle") return "прервана · ждёт сообщения";
  if (st !== "busy" && st !== "back") return wordOf(s, st);
  return `${s.now ? `${s.now.text} · ${ago(s.now.at)}` : wordOf(s, st)}${s.rest ? ` · отдых до ${resetWord(s.rest.until)}` : ""}`;
}

/** Строка над вводом: что сессия делает либо до какого часа отдыхает и сколько ушло. Нажатие раскрывает сводку — ту же, с которой работает сама сессия. */
export function Persisting({ s }: { s: SessionRow }) {
  const [open, setOpen] = useLocal("persist.open", false);
  const on = !!s.spec.persist;
  // своего кадра у сводки нет: сессия правит её в ходе — перечитывается, когда ход кончился
  const sheet = useQuery({ queryKey: [sessionSheet.name, { to: s.callsign }, s.last], queryFn: () => api.call(sessionSheet, { to: s.callsign }), enabled: on && open, retry: false, placeholderData: keepPreviousData });
  if (!on) return null;
  const doing = saying(s);
  return (
    <div className="runs" role="group" aria-label="Непрерывный режим">
      <div className="run-row">
        <Opener className="run-main" open={open} title={open ? "Свернуть сводку" : "Показать сводку"} onToggle={() => setOpen(!open)}><IconInfinity size={15} /><span className="trunc"><Linked text={doing} /></span></Opener>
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
  return <div className="sysline"><IconInfinity size={14} /> <span>отдых {duration(termMs(term))} · <Linked text={text} /></span></div>;
}
