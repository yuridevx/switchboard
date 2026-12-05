// Словарь тегов проекта — из его устава: по тегам сессия получает от документов закреплённое, заметки и индекс.
import { factoryGet, type TagDef } from "@sb/protocol";
import { useCall } from "../common.tsx";

export function useTags(project: string | undefined): TagDef[] {
  return useCall(factoryGet, project ? { project } : null).data?.factory?.def.tags ?? [];
}
