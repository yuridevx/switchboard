// Словарь тегов проекта — из определения его мастерской: по тегам сессия получает из памяти
// закреплённое, записи и индекс. Определение не применено — словарь пуст: это ответ, а не сбой чтения.
import { workDictionary, type TagDef } from "@sb/protocol";
import { useCall } from "../common.tsx";

export const useTags = (project: string | undefined): TagDef[] => useCall(workDictionary, project ? { project } : null).data?.tags ?? [];
