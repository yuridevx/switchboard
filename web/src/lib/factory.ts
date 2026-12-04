// «Фабрика»: слова и отображение экрана. Правил здесь нет: сколько ждёт в очереди поста и что можно сделать с тикетом, отвечают службы
// (очереди — в load ответа factory.get, действия — в acts тикета, спрошенного по номеру).
import { under, type FactoryDef, type FactoryState, type RuleDef, type Ticket, type TicketState, type Verdict } from "@sb/protocol";

export const VERDICT_WORD: Record<Verdict, string> = { done: "сдал", back: "вернул", stop: "стоп" };
export const STATE_WORD: Record<TicketState, string> = { ready: "в очереди", work: "в работе", wait: "спит", stop: "стоп", done: "закрыт" };
/** Состояние тикета словом: снятый без работы — «снят». */
export const stateWord = (t: Pick<Ticket, "state" | "dropped">): string => (t.dropped ? "снят" : STATE_WORD[t.state]);
/** Лампа плашки тикета — те же цвета, что у сессий: работает, ждёт, сбой. */
export const STATE_LAMP: Record<TicketState, string> = { ready: "off", work: "busy", wait: "waiting", stop: "failed", done: "idle" };

/** Тикет ждёт человека: так говорит его строка. Правило — у служб: вставший тикет, которым занят надзиратель, человека не ждёт. */
export const needsHuman = (t: Pick<Ticket, "human">): boolean => t.human === true;
/** Номер тикета без проекта — для тесной плашки: «#12». */
const short = (id: string) => "#" + id.slice(id.lastIndexOf("-") + 1);
/** Чего ждёт спящий тикет: названных тикетов и (или) своего срока; left — слово срока, его считает экран. */
export const sleepWord = (t: Pick<Ticket, "after">, left?: string): string =>
  [t.after?.length ? `ждёт ${t.after.map(short).join(", ")}` : "", left ? (t.after?.length ? `не дольше ${left}` : `спит ещё ${left}`) : ""].filter(Boolean).join(" · ") || "спит";
/** Тикет, которым занята сессия поста помимо его очереди: отданный ей по позывному. */
export const postStep = (name: string, call: string, tickets: Ticket[]): Ticket | undefined => tickets.find((t) => t.state === "work" && t.session === call && t.to !== name);
/** Открытые тикеты в порядке выдачи: в работе — первыми, потом вставшие, за ними очередь так, как её раздают службы (срочные, потом старшие), спящие — последними. */
export function inOrder(tickets: Ticket[]): Ticket[] {
  const rank = (t: Ticket) => (t.state === "work" ? 0 : t.state === "stop" ? 1 : t.state === "wait" ? 4 : t.first ? 2 : 3);
  return tickets.filter((t) => t.state !== "done").sort((a, b) => rank(a) - rank(b) || a.since - b.since);
}
/** Тикеты исполнителя в порядке показа — порядке выдачи. */
export const ofDoer = (to: string, tickets: Ticket[]): Ticket[] => inOrder(tickets.filter((t) => t.to === to));
/** Линия с работой у поста с корнем линий: счёт — из ответа фабрики (load.lines), страница его не считает. title — заголовок места из
 *  определения; now — тикет, который линия сдаёт сейчас: его название берётся из списка тикетов по сессии, которую назвала фабрика. */
export type LineRow = { line: string; title: string; work: string[]; now?: Ticket; ready: number; wait: number };
/** Линии проекта для карточки «Линии»: rows — линии, где есть работа (пустые не показываются), triage — сколько линий ждут разбора находок. */
export function lineRows(f: FactoryState, tickets: Ticket[]): { rows: LineRow[]; triage: number } {
  const all = Object.entries(f.load).flatMap(([post, l]) => Object.entries(l.lines ?? {}).map(([line, n]) => ({ post, line, ...n })));
  const rows = all.filter((x) => x.work.length || x.ready || x.wait).map(({ post, line, work, ready, wait }) => {
    const now = tickets.find((t) => t.state === "work" && t.to === post && !!t.session && work.includes(t.session) && t.key !== undefined && under(line, t.key));
    return { line, title: f.def.places.find((p) => p.path === line)?.title ?? line, work, ...(now ? { now } : {}), ready, wait };
  });
  return { rows, triage: all.filter((x) => x.triage).length };
}
/** Вход правила словами: срок или адрес с секретом; без входа правило зовут по имени. */
export const ruleWord = (r: RuleDef): string => (r.hook ? "адрес с секретом" : r.every ? `каждые ${r.every}` : r.cron ? `${r.cron}${r.tz ? ` · ${r.tz}` : ""}` : "по имени");
/** Куда можно назначить тикет с экрана: посты проекта. */
export const targetsOf = (def: FactoryDef): { value: string; label: string }[] => Object.entries(def.posts).map(([name, p]) => ({ value: name, label: p.title ?? name }));
