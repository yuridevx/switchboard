// Уменьшенная страница записи — одна на списки «Документов» и карту проекта.
import { docsSite, siteGet } from "@sb/protocol";
import { useCallback } from "react";
import { useCall } from "../common.tsx";

/** Адрес страницы записи на сайте записей проекта: в реестре она названа именем файла. Адреса сайта ещё нет — нет и её. project — null: спрашивать не о чем. */
export function usePages(project: string | null): (page?: string | null) => string | undefined {
  const site = useCall(siteGet, project ? { name: docsSite(project) } : null).data?.url;
  return useCallback((page) => (site && page ? new URL(page, new URL(site, location.href)).href : undefined), [site]);
}
/** Адрес миниатюры страницы: та же страница с thumb=1 — панель сайта показывает её без кнопок; thumb=scheme — один её главный рисунок. */
export const thumbOf = (url: string | undefined, what = "1") => { if (!url) return undefined; const u = new URL(url); u.searchParams.set("thumb", what); return u.href; };
