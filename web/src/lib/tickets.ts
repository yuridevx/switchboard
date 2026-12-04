// Тикеты проекта для экрана: запрос на каждое состояние, а не весь проект одним списком. Список служб несёт не больше 500 строк,
// новые первыми: у проекта с тысячами закрытых тикетов общий список вытеснял бы старые открытые и вставшие — по состоянию
// они приходят все, а усечённое служба называет числом more.
import { type OutputOf, type Ticket, ticketList, TicketState } from "@sb/protocol";
import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { api } from "../api.ts";

export type Tickets = {
  tickets: Ticket[];
  /** сколько строк не вошло в ответы служб: open — не закрытых, done — закрытых */
  more: { open: number; done: number };
  /** все состояния пришли */
  ready: boolean;
  error: Error | null;
  refetch(): void;
};

const STATES = TicketState.options;
const num = (id: string) => Number(id.slice(id.lastIndexOf("-") + 1));
/** Ответы по состояниям — одним списком, новые первыми, как их отдаёт служба. */
const join = (qs: UseQueryResult<OutputOf<typeof ticketList>>[]): Tickets => ({
  tickets: qs.flatMap((q) => q.data?.tickets ?? []).sort((a, b) => num(b.id) - num(a.id)),
  more: { open: qs.reduce((n, q, i) => n + (STATES[i] === "done" ? 0 : q.data?.more ?? 0), 0), done: qs[STATES.indexOf("done")]?.data?.more ?? 0 },
  ready: qs.every((q) => q.data !== undefined),
  error: qs.find((q) => q.error)?.error ?? null,
  refetch: () => qs.forEach((q) => void q.refetch()),
});

export function useTickets(project: string | null, refetch: number): Tickets {
  return useQueries({
    queries: STATES.map((state) => ({ queryKey: [ticketList.name, { project, state }], queryFn: () => api.call(ticketList, { project: project!, state }), enabled: project !== null, refetchInterval: refetch, retry: false })),
    combine: join,
  });
}
