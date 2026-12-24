// «Документы» — чтения экрана: реестр, журнал, поиск и текст записей памяти проекта — папки в git. Их читает и пишет машина проекта,
// спрашивает служба памяти. Реестр есть у проекта, чья запись называет папку. Запись общей папки флота с именем записи проекта не
// видна по той же причине, что и на сайте записей: по адресу отвечает запись проекта.
import { hasWords, memoryBook, memoryGrep, memoryLog, memoryText, type LogEntry, type MemoryDoc, type OutputOf, type Ref } from "@sb/protocol";
import { useDebouncedValue } from "@mantine/hooks";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { getText } from "../../api.ts";
import { useCall } from "../../common.tsx";
import type { DocsCtx } from "./shared.tsx";

type Of = { shared?: boolean };
const same = (a: Of, b: Of) => !!a.shared === !!b.shared;

/** Реестр ответа — тем, что видно: записи проекта, за ними записи общей папки, чьих имён у проекта нет; связи — своей записи. */
export function shownOf(book: OutputOf<typeof memoryBook> | undefined): { rows: MemoryDoc[]; refs: Ref[] } {
  const docs = book?.docs ?? [], own = docs.filter((d) => !d.shared), rows = [...own, ...docs.filter((d) => d.shared && !own.some((o) => o.id === d.id))];
  const mine = (id: string, x: Of) => rows.some((r) => r.id === id && same(r, x));
  return { rows, refs: (book?.refs ?? []).filter((r) => mine(r.from, r)) };
}

/** Реестр проекта. Перечитывается по кадру «изменилось» службы памяти: опросов нет. loaded — служба ответила или отказала. */
export function useBook(project: string | null) {
  const q = useCall(memoryBook, project ? { project } : null);
  const book = useMemo(() => shownOf(q.data), [q.data]);
  return { ...book, /** куда идут места: строки «Направления» */ aims: q.data?.direction?.to, loaded: !!q.data || !!q.error, error: q.error, refetch: () => void q.refetch() };
}

/** Журнал записи (row), места и ниже (place) или всего проекта, новое сверху. */
export function useLog(project: string | null, of: { row: MemoryDoc } | { place: string }) {
  const at = "row" in of ? { record: of.row.id, ...(of.row.shared ? { shared: true } : {}) } : of.place ? { place: of.place } : {};
  const q = useCall(memoryLog, project ? { project, ...at } : null);
  const log = useMemo<LogEntry[]>(() => q.data?.log ?? [], [q.data]);
  return { log, more: q.data?.more, loaded: !!q.data, error: q.error, refetch: () => void q.refetch() };
}

/** Найденная запись и строка, за которую она нашлась. */
export type Found = { row: MemoryDoc; line?: string | null };
/** Записи по словам человека: порядок и строку говорит служба. Её ответа ещё нет — стоят те, чьё имя подошло; нет и таких — undefined. «#тег» — записи с тегом, их знает реестр.
 *  Поиск не состоялся — error: это не «ничего не найдено». */
export function useFound(t: Pick<DocsCtx, "project" | "rows">, find: string): { found?: Found[]; error: unknown; refetch: () => void } {
  const tag = find.startsWith("#") ? find.slice(1) : undefined, [q] = useDebouncedValue(find, 250);
  const call = useCall(memoryGrep, q && !q.startsWith("#") ? { project: t.project, q } : null), said = q === find && tag === undefined ? call.data : undefined;
  const found = useMemo(() => {
    if (said) return said.found.flatMap((f) => t.rows.flatMap((row) => (row.id === f.doc && same(row, f) ? [{ row, line: f.line }] : [])));
    const here = find ? t.rows.filter((r) => (tag === undefined ? hasWords(r.title, find) : r.tags?.some((x) => x.toLowerCase().startsWith(tag)))).map((row) => ({ row, line: row.about })) : [];
    return here.length || tag !== undefined ? here : undefined;
  }, [said, t.rows, find, tag]);
  return { found, error: said || q !== find ? null : call.error, refetch: () => void call.refetch() };
}

/** Адрес файла записи: её страница с .md вместо .html. */
export const fileOf = (page: string) => { const u = new URL(page); u.pathname = u.pathname.replace(/\.html$/, ".md"); return u.href; };

/** Текст записи для агента — сам её файл с сайта записей проекта. Ключ несёт коммит файла: новый коммит читается заново. */
export function useText(t: Pick<DocsCtx, "urlOf">, row: MemoryDoc) {
  const url = row.page ? t.urlOf(row.page) : undefined;
  return useQuery({ queryKey: ["memory.md", url, row.hash], enabled: !!url, retry: false, queryFn: () => getText(fileOf(url!)) });
}

/** Что получит сессия с этими тегами — сообщение «память целиком» текстом. */
export const useMemoryText = (project: string, tags: string[]) => useCall(memoryText, { project, tags });
