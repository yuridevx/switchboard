// Чтение назад — одно на экраны, где есть «Раньше»: журнал флота, журнал машины и сессии, разговор архива.
import type { InputOf, OutputOf } from "@sb/protocol";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "../api.ts";
import { NONE } from "../common.tsx";
import type { Asked } from "./asks.ts";

/** Страницы чтения, первая — самая свежая. before — чем спросить страницу перед прочитанной; дальше ничего нет — undefined. input: null — не спрашивать.
 *  error — не пришла первая страница. Отказ следующей (refused) прочитанного не прячет: причину называет полоса отказов чтения, «Раньше» просит её снова. */
export function usePages<D extends Asked>(def: D, input: InputOf<D> | null, before: (last: OutputOf<D>) => Partial<InputOf<D>> | undefined) {
  const q = useInfiniteQuery({
    queryKey: [def.name, input, "pages"], enabled: input !== null, retry: false, initialPageParam: {},
    queryFn: ({ pageParam }) => api.call(def, { ...(input as object), ...(pageParam as object) } as InputOf<D>), getNextPageParam: before,
  });
  const pages = q.data?.pages ?? NONE, { fetchNextPage } = q;
  const earlier = useCallback(() => void fetchNextPage(), [fetchNextPage]);
  return { pages, loading: q.isLoading, more: q.hasNextPage, busy: q.isFetchingNextPage, error: q.data ? null : q.error, refused: q.isFetchNextPageError, retry: q.refetch, earlier };
}
