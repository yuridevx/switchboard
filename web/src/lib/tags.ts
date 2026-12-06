// Словарь тегов проекта — из его устава: по тегам сессия получает от документов закреплённое, заметки и индекс.
import { CallError, factoryGet, type OutputOf, type TagDef } from "@sb/protocol";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";

/** Словарь из ответа о фабрике проекта. У проекта без определения фабрики словаря нет: это ответ, а не сбой чтения — полосе отказов он не нужен. */
export const tagsOf = (read: Promise<OutputOf<typeof factoryGet>>): Promise<TagDef[]> =>
  read.then((r) => r.factory?.def.tags ?? [], (e: unknown) => {
    if (e instanceof CallError && e.word === "no_factory") return [];
    throw e;
  });

export function useTags(project: string | undefined): TagDef[] {
  // имя запроса — первым в ключе: по нему чтение перечитывается, когда фабрика проекта сменилась
  return useQuery({ queryKey: [factoryGet.name, { project, tags: true }], queryFn: () => tagsOf(api.call(factoryGet, { project: project! })), enabled: !!project, retry: false }).data ?? [];
}
