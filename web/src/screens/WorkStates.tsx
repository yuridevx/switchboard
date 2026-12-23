// Прототип: лист всех состояний одной сессии — той же строкой, что в списке. На рабочую страницу не едет.
import { type SessionRow, type WsRow } from "@sb/protocol";
import { type ReactNode } from "react";
import { Row, type RowActs, saysOf, type St, stateOf, timeOf } from "./WorkRow.tsx";

const T = Date.now(), MIN = 60_000, ME = "~me@example.com", nope = () => {};
const on: RowActs = { open: nope, fold: nope, grab: nope, go: nope, shift: nope, place: nope, root: nope, name: nope, drop: nope, folder: nope };
const one = (p: Partial<SessionRow> & { persist?: number } = {}): SessionRow => { const { persist, ...r } = p; return { callsign: "stock-dock@server", serial: "s-00000000-0000-4000-8000-00000000d0c0", state: "idle", by: ME, since: T - 9e6, last: T - 3 * MIN, spec: { name: "stock-dock", cwd: "~/stock", key: "claude", model: "claude-opus-5-5", ...(persist ? { persist } : {}) }, ...r } as SessionRow; };
const ask = (text: string, to = ME, kind = "question") => ({ id: "q", kind, text, at: T, to, seen: [] }) as unknown as SessionRow["ask"];
const tk = (n = 1) => Array.from({ length: n }, (_, i) => ({ id: `stock-w${i + 1}`, title: "Метка печатается на пустой полке", state: "taken", board: "work", since: T, moved: T }) as unknown as WsRow);
const now = (text: string) => ({ text, at: T - 2 * MIN });
type Item = { cap: string; why: string; s: SessionRow; link?: "off" | "asleep"; more?: Partial<Parameters<typeof Row>[0]>; cls?: string };
const SHEET: Array<[string, Item[]]> = [
  ["Зовут вас", [
    { cap: "вопрос вам", why: "ход стоит, пока вы не ответите", s: one({ state: "waiting", ask: ask("Закрыть третьи ворота?"), last: T - 4 * MIN }) },
    { cap: "разрешение или план", why: "тот же знак: от вас нужно слово", s: one({ state: "waiting", ask: ask("git push origin dock", ME, "permission"), last: T - 9 * MIN }) },
    { cap: "сбой", why: "сама не поднимется", s: one({ state: "failed", error: "второй сбой до готовности", last: T - 50 * MIN }) },
    { cap: "закончила, вы не читали", why: "откроете — знак уйдёт", s: one({ unread: [ME], result: "Метка печатается, 40 из 40", last: T - 14 * MIN }) },
  ]],
  ["В деле", [
    { cap: "ход идёт", why: "рядом с именем — её фраза «сейчас»", s: one({ state: "busy", now: now("сверяю метки за ночь"), last: T - MIN }) },
    { cap: "ход кончен, фон идёт", why: "ждёт свой прогон", s: one({ background: true, now: now("жду прогон, 3 из 5"), last: T - 6 * MIN }) },
    { cap: "сжимает контекст", why: "", s: one({ state: "busy", compacting: true, last: T - MIN }) },
    { cap: "запускается", why: "", s: one({ state: "starting", last: T }) },
    { cap: "останавливается", why: "", s: one({ state: "stopping", last: T }) },
  ]],
  ["Ждут не вас", [
    { cap: "вопрос другому", why: "спросила другого человека", s: one({ state: "waiting", ask: ask("Какая полка свободна?", "~anya@example.com"), last: T - 12 * MIN }) },
    { cap: "лимит аккаунта", why: "справа — час, когда продолжит", s: one({ state: "busy", wait: T + 95 * MIN }) },
    { cap: "отдыхает до часа", why: "непрерывный режим; справа — час", s: one({ rest: { until: T + 190 * MIN, text: "проверю ночной прогон" }, persist: T + 9e7 }) },
  ]],
  ["Стоят", [
    { cap: "свободна", why: "молчит и не светится", s: one({ last: T - 5 * 60 * MIN }) },
    { cap: "остановлена", why: "процесса нет", s: one({ state: "stopped", last: T - 3 * 1440 * MIN }) },
    { cap: "компьютер спит", why: "сообщение его разбудит", s: one({ last: T - 26 * 60 * MIN }), link: "asleep" },
    { cap: "нет связи", why: "до машины не достать", s: one({ last: T - 3 * 60 * MIN }), link: "off" },
  ]],
  ["Знаки поверх любого состояния", [
    { cap: "держит тикет", why: "", s: one({ last: T - 40 * MIN }), more: { holds: tk() } },
    { cap: "работа по тикету стоит", why: "", s: one({ last: T - 11 * 60 * MIN }), more: { stuck: tk(2) } },
    { cap: "непрерывный режим", why: "", s: one({ state: "busy", now: now("круг 7: дубли в разборе меток"), last: T - MIN, persist: T + 9e7 }) },
    { cap: "есть тёзка", why: "чем отличается имя", s: one({ last: T - 33 * MIN }), more: { tag: "#2" } },
  ]],
  ["Под рукой", [
    { cap: "открыта", why: "", s: one({ last: T - 3 * MIN }), more: { selected: true } },
    { cap: "под мышью", why: "одна кнопка: потянуть или нажать", s: one({ last: T - 3 * MIN }), more: { acts: true }, cls: "force" },
    { cap: "её несут", why: "", s: one({ last: T - 3 * MIN }), more: { dragging: true } },
    { cap: "на неё кладут", why: "отпустите — встанет под неё", s: one({ last: T - 3 * MIN }), more: { target: true } },
  ]],
  ["Когда под ней стоят другие", [
    { cap: "раскрыта", why: "", s: one({ state: "busy", now: now("сверяю метки"), last: T - MIN }), more: { under: ["busy", "idle", "idle"], shut: false } },
    { cap: "свёрнута, под ней тихо", why: "справа — сколько под ней", s: one({ last: T - 3 * MIN }), more: { under: ["idle", "idle", "idle", "stopped"], shut: true } },
    { cap: "свёрнута, под ней зовут", why: "первый знак — кто зовёт, второй — работают", s: one({ last: T - 3 * MIN }), more: { under: ["ask", "done", "busy", "busy", "back", ...Array<St>(17).fill("idle")], shut: true } },
    { cap: "папка", why: "сессия, которую не запускали", s: one({ state: "stopped" }), more: { under: ["busy", "idle", "idle"], shut: true, label: "Кодеры приёмки" } },
  ]],
];
export function WorkStates(): ReactNode {
  return (
    <div className="states">
      <h1>Одна сессия — все состояния</h1>
      {SHEET.map(([title, items]) => (
        <section key={title}>
          <h2>{title}</h2>
          {items.map(({ cap, why, s, link, more, cls }) => { const st = stateOf(s, ME, link); return (
            <div key={cap} className={`sh${cls ? ` ${cls}` : ""}`}>
              <span className="cap">{cap}</span>
              <div className="cell"><Row s={s} st={st} label="кодер: приёмка" depth={0} says={saysOf(s, st)} time={timeOf(s, st)} shows={{ doing: true, ticket: true, model: true, when: true, call: false }} on={on} {...more} /></div>
              <span className="why">{why}</span>
            </div>); })}
        </section>
      ))}
    </div>
  );
}
