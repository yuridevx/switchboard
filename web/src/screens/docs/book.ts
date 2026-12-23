// «Документы» — чтения экрана: реестр, журнал, поиск и текст записей памяти проекта — папки в git. Их читает и пишет машина проекта,
// спрашивает служба памяти. Реестр есть у проекта, чья запись называет папку. Запись общей папки флота с именем записи проекта не
// видна по той же причине, что и на сайте записей: по адресу отвечает запись проекта.
import { projectBook, projectGrep, projectLog, projectText, type LogEntry, type MemoryDoc, type MemoryPart, type OutputOf, type Ref } from "@sb/protocol";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { getText } from "../../api.ts";
import { useCall } from "../../common.tsx";
import type { DocsCtx } from "./shared.tsx";

type Of = { shared?: boolean };
const same = (a: Of, b: Of) => !!a.shared === !!b.shared;

/** Реестр ответа — тем, что видно: записи проекта, за ними записи общей папки, чьих имён у проекта нет; секции и связи — своей записи. */
export function shownOf(book: OutputOf<typeof projectBook> | undefined): { rows: MemoryDoc[]; said: MemoryPart[]; refs: Ref[] } {
  const docs = book?.docs ?? [], own = docs.filter((d) => !d.shared), rows = [...own, ...docs.filter((d) => d.shared && !own.some((o) => o.id === d.id))];
  const mine = (id: string, x: Of) => rows.some((r) => r.id === id && same(r, x));
  return { rows, said: (book?.parts ?? []).filter((p) => mine(p.doc, p)), refs: (book?.refs ?? []).filter((r) => mine(r.from, r)) };
}

/** Реестр проекта. Перечитывается по кадру «изменилось» службы памяти: опросов нет. loaded — служба ответила или отказала. */
export function useBook(project: string | null) {
  const q = useCall(projectBook, project ? { project } : null);
  const book = useMemo(() => shownOf(q.data), [q.data]);
  return { ...book, loaded: !!q.data || !!q.error, error: q.error, refetch: () => void q.refetch() };
}

/** Журнал записи (row), места и ниже (place) или всего проекта, новое сверху. */
export function useLog(project: string | null, of: { row: MemoryDoc } | { place: string }) {
  const at = "row" in of ? { record: of.row.id, ...(of.row.shared ? { shared: true } : {}) } : of.place ? { place: of.place } : {};
  const q = useCall(projectLog, project ? { project, ...at } : null);
  const log = useMemo<LogEntry[]>(() => q.data?.log ?? [], [q.data]);
  return { log, more: q.data?.more, loaded: !!q.data, error: q.error, refetch: () => void q.refetch() };
}

/** Записи, в тексте которых служба нашла шаблон; пока ответа нет — undefined. Поиск не состоялся — error: это не «ничего не найдено». */
export function useFound(t: Pick<DocsCtx, "project" | "rows">, pattern: string): { found?: MemoryDoc[]; error: unknown; refetch: () => void } {
  const q = useCall(projectGrep, pattern ? { project: t.project, pattern, mode: "docs" } : null);
  const found = useMemo(() => q.data?.found.flatMap((f) => t.rows.find((r) => r.id === f.doc && same(r, f)) ?? []), [q.data, t.rows]);
  return { found, error: found ? null : q.error, refetch: () => void q.refetch() };
}

/** Адрес файла записи: её страница с .md вместо .html. */
const fileOf = (page: string) => { const u = new URL(page); u.pathname = u.pathname.replace(/\.html$/, ".md"); return u.href; };

/** Текст записи для агента — сам её файл с сайта записей проекта. Ключ несёт коммит файла: новый коммит читается заново. */
export function useText(t: Pick<DocsCtx, "urlOf">, row: MemoryDoc) {
  const url = row.page ? t.urlOf(row.page) : undefined;
  return useQuery({ queryKey: ["memory.md", url, row.hash], enabled: !!url, retry: false, queryFn: () => getText(fileOf(url!)) });
}

/** Что получит сессия с этими тегами — сообщение «память целиком» текстом. */
export const useMemoryText = (project: string, tags: string[]) => useCall(projectText, { project, tags });
