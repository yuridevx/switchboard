// Полоса отказов: действия, которое не вышло, — одной строкой (useRefused), и чтений. Экран читает данные, чтение не прошло, а своего блока с причиной у экрана нет — строка наверху: чего нет, у кого и почему. Имя запроса — в журнале.
// Своего списка у полосы нет: она показывает кэш чтений страницы — запросы в отказе, у которых есть читатель, которому ответ нужен (не QUIET). Чтение прошло или экран закрыт — строки нет.
// Отказ, чья причина уже стоит на экране блоком «Повторить», полоса не повторяет; когда связи нет, говорит полоса связи — одна на всё. Доски проекта на Верфи — не отказ: так страница узнаёт, что спрашивать её.
import { CallError } from "@sb/protocol";
import { CloseButton } from "@mantine/core";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useSyncExternalStore } from "react";
import { sayError, sayRefused, useRefused } from "../api.ts";
import { useInPlace } from "../common.tsx";
import { askSays } from "../lib/asks.ts";
import { onYard } from "../lib/boards.ts";

/** Полоса с действиями: слова слева, кнопки справа. look: bad — отказ, over — приходит и уходит сама: стоит над экраном и его не сдвигает. */
export const Bar = ({ text, role = "status", look, children }: { text: string; role?: "status" | "alert"; look?: "over" | "bad"; children: ReactNode }) => <div className={`banner ${look ?? ""}`} role={role} style={{ display: "flex", alignItems: "center", gap: 10 }}><span style={{ flex: 1, minWidth: 0 }}>{text}</span>{children}</div>;

/** Строки полосы: по одной на отказавшее чтение. */
export function failedReads(qc: QueryClient, inPlace: readonly unknown[]): string[] {
  const rows = qc
    .getQueryCache()
    .findAll({ predicate: (q) => q.state.status === "error" && q.observers.some((o) => !o.options.meta?.quiet) })
    .filter((q) => !inPlace.includes(q.state.error) && !onYard(q.state.error) && !(q.state.error instanceof CallError && q.state.error.word === "offline"))
    .map((q) => `${askSays(q.queryKey[0], q.queryKey[1])} — ${sayError(q.state.error)}`);
  return [...new Set(rows)];
}

export function FailedBar() {
  const qc = useQueryClient();
  const inPlace = useInPlace((s) => s.errors);
  const rows = useSyncExternalStore((on) => qc.getQueryCache().subscribe(on), () => JSON.stringify(failedReads(qc, inPlace)));
  const { text } = useRefused();
  return <>{text && <Bar text={text} role="alert" look="bad"><CloseButton size="sm" aria-label="Скрыть" onClick={() => sayRefused("")} /></Bar>}{(JSON.parse(rows) as string[]).map((row) => <div key={row} className="banner bad" role="alert">Не загрузилось: {row}</div>)}</>;
}
