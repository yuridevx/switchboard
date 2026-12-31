// Словарь проекта — из определения его работы: теги, места, корень карты и на какой модели проект. Определение не применено — словарь пуст: это ответ, а не сбой чтения.
import { workDictionary, type TagDef } from "@sb/protocol";
import { useCall } from "../common.tsx";

export const useDict = (project: string | undefined) => useCall(workDictionary, project ? { project } : null, { quiet: true });
/** Теги: по ним сессия получает из памяти записи и индекс. */
export const useTags = (project: string | undefined): TagDef[] => useCall(workDictionary, project ? { project } : null).data?.tags ?? [];
