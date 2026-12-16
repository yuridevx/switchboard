// Словарь тегов проекта — из определения системы, которая ведёт проект (фабрика или мастерская): по тегам сессия получает из памяти
// закреплённое, записи и индекс. Определение не применено — словарь пуст: это ответ, а не сбой чтения.
import { workDictionary, type TagDef } from "@sb/protocol";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api.ts";

export function useTags(project: string | undefined): TagDef[] {
  // имя запроса — первым в ключе: по нему чтение перечитывается, когда определение проекта сменилось
  return useQuery({ queryKey: [workDictionary.name, { project, tags: true }], queryFn: async () => (await api.call(workDictionary, { project: project! })).tags, enabled: !!project, retry: false }).data ?? [];
}
