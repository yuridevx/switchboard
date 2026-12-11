// «Документы» — два источника одним списком. Пока проект переносят в git, текст проекта лежит в двух местах: документы прежнего
// реестра (служба документов) и записи памяти проекта — папки в git (их читает и пишет машина проекта, спрашивает служба памяти).
// Экран показывает оба реестра одним списком: что лежит в каждом сейчас, то и видно; признака «проект на памяти» нет — реестр
// памяти читается у проекта, чья запись называет папку в git. Здесь — единственное место, где источники сходятся и расходятся:
// реестр, журнал, поиск, текст для агента, «что получит сессия» и слово человека. Остальной экран источника не знает — строка
// несёт пометку git, и только адрес секции на странице (onPage) и ключ рамки (verOf) смотрят на неё.
// Имя занято в обоих источниках — видна запись из git: её перенесли, документ ждёт удаления. Запись общей папки флота с именем
// записи проекта не видна по той же причине, что и на сайте записей: по адресу отвечает запись проекта.
import { docBook, docGet, docGrep, docLog, docSay, projectBook, projectGrep, projectLog, projectSay, projectText, type LogEntry, type OutputOf, type Ref, type Say } from "@sb/protocol";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { act, api, getText } from "../../api.ts";
import { useCall } from "../../common.tsx";
import type { DocsCtx, Row, Sec } from "./shared.tsx";

type Source = Pick<DocsCtx, "project" | "git">;
/** Чья строка: запись папки проекта, запись общей папки флота или документ прежнего реестра. */
const srcOf = (x: { git?: true; shared?: boolean }) => (x.git ? (x.shared ? "fleet" : "git") : "doc");

/** Два реестра — одним списком: записи папки проекта, за ними записи общей папки флота, за ними документы; имя, занятое раньше,
 *  второй раз не встаёт. Секции и связи идут за своей строкой. */
export function merge(doc: OutputOf<typeof docBook> | undefined, mem: OutputOf<typeof projectBook> | undefined): { rows: Row[]; said: Sec[]; refs: Ref[] } {
  const git = <T extends object>(x: T) => ({ ...x, git: true as const });
  const records = (mem?.docs ?? []).map(git);
  const won = new Map<string, string>(), rows: Row[] = [];
  for (const r of [...records.filter((d) => !d.shared), ...records.filter((d) => d.shared), ...(doc?.docs ?? [])] as Row[]) {
    if (won.has(r.id)) continue;
    won.set(r.id, srcOf(r));
    rows.push(r);
  }
  const mine = (id: string, x: { git?: true; shared?: boolean }) => won.get(id) === srcOf(x);
  return {
    rows,
    said: [...(mem?.parts ?? []).map(git), ...(doc?.parts ?? [])].filter((p: Sec) => mine(p.doc, p)),
    refs: ([...(mem?.refs ?? []).map(git), ...(doc?.refs ?? [])] as Array<Ref & { git?: true; shared?: boolean }>).filter((r) => mine(r.from, r)).map(({ from, part, to }) => ({ from, ...(part ? { part } : {}), ...(to ? { to } : {}) })),
  };
}

/** Реестр проекта из обоих источников. Оба чтения перечитываются по кадру «изменилось» своей службы: опросов нет.
 *  Источники независимы, и отказ каждого виден у своего: error — отказ реестра документов, без него показывать нечего; memError —
 *  отказ реестра памяти (нет машины на связи, машина не ответила): документы службы от машин не зависят — их строки остаются на экране,
 *  человек открывает их и говорит им «Да». loaded — документы ответили, а память ответила либо отказала. */
export function useBook(project: string | undefined, on: boolean, git: boolean) {
  const docs = useCall(docBook, project && on ? { project } : null);
  const mem = useCall(projectBook, project && on && git ? { project } : null);
  const book = useMemo(() => merge(docs.data, mem.data), [docs.data, mem.data]);
  return { ...book, loaded: !!docs.data && (!git || !!mem.data || !!mem.error), error: docs.error, memError: git ? mem.error : null, refetch: () => void (docs.refetch(), git && mem.refetch()) };
}

/** Журнал: одной строки (row) — у её источника; места и ниже (place; корень — весь проект) — обоих источников, новое сверху.
 *  Отказ памяти журнала документов не прячет: строки ответившего источника видны; error — отказ источника строки либо документов;
 *  memError — у журнала места и проекта память не ответила: её строк в журнале нет, и это сказано над ним.
 *  loaded — спрошенные ответили; пока никого не спросили (словарь проекта ещё не пришёл), журнал не прочитан. */
export function useLog(t: Source, of: { row: Row } | { place: string }, on = true) {
  const row = "row" in of ? of.row : undefined, place = "place" in of ? of.place : undefined;
  const docs = useCall(docLog, on && !row?.git ? { project: t.project, ...(row ? { doc: row.id } : { place }) } : null);
  const mem = useCall(projectLog, on && (row ? row.git : t.git) ? { project: t.project, ...(row ? { record: row.id, ...(row.shared ? { shared: true } : {}) } : place ? { place } : {}) } : null);
  const log = useMemo<LogEntry[]>(() => [...(docs.data?.log ?? []), ...(mem.data?.log ?? [])].sort((a, b) => b.at - a.at), [docs.data, mem.data]);
  const asked = [docs, mem].filter((q) => q.fetchStatus !== "idle" || q.data || q.error);
  return { log, more: (docs.data?.more ?? 0) + (mem.data?.more ?? 0) || undefined, loaded: asked.length > 0 && asked.every((q) => !!q.data || !!q.error), error: row?.git ? mem.error : docs.error, memError: row ? null : mem.error, refetch: () => asked.forEach((q) => void q.refetch()) };
}

/** Строки, в тексте которых служба нашла шаблон: обоих источников. Пока ответа нет — undefined. */
export function useFound(t: Source & Pick<DocsCtx, "rows">, pattern: string): Row[] | undefined {
  const docs = useCall(docGrep, pattern ? { project: t.project, pattern, mode: "docs" } : null);
  const mem = useCall(projectGrep, pattern && t.git ? { project: t.project, pattern, mode: "docs" } : null);
  return useMemo(() => {
    if (!docs.data || (t.git && !mem.data && !mem.error)) return undefined;
    const hit = (id: string, x: { git?: true; shared?: boolean }) => t.rows.find((r) => r.id === id && srcOf(r) === srcOf(x)) ?? [];
    return [...(mem.data?.found ?? []).flatMap((f) => hit(f.doc, { git: true, ...(f.shared ? { shared: true } : {}) })), ...docs.data.found.flatMap((f) => hit(f.doc, {}))];
  }, [docs.data, mem.data, mem.error, t.rows, t.git]);
}

/** Адрес файла записи: её страница с .md вместо .html. */
const fileOf = (page: string) => { const u = new URL(page); u.pathname = u.pathname.replace(/\.html$/, ".md"); return u.href; };

/** Текст строки для агента целиком. У записи из git — сам её файл с сайта записей проекта; у документа — текст, который
 *  складывает служба: она отдаёт его частями в пределе ответа, экран дочитывает по «дальше с». rev — прежняя версия документа. */
export function useText(t: Source & Pick<DocsCtx, "urlOf">, row: Row | null, rev?: number) {
  const url = row?.git && row.page ? t.urlOf(row.page) : undefined;
  return useQuery({
    // текст записи — не копия записей службы: ключ несёт коммит её файла, и новый коммит читается заново
    queryKey: row?.git ? ["memory.md", url, row.hash] : [docGet.name, row && { project: t.project, doc: row.id, ...(rev ? { rev } : {}) }],
    enabled: row !== null && (!row.git || !!url), retry: false,
    queryFn: async () => {
      if (row!.git) return getText(fileOf(url!));
      const md: string[] = [];
      for (let from: number | undefined = 1; from !== undefined;) {
        const got: { md: string; next?: number } = await api.call(docGet, { project: t.project, doc: row!.id, ...(rev ? { rev } : {}), from });
        md.push(got.md);
        from = got.next;
      }
      return md.join("\n");
    },
  });
}

/** Что получит сессия на памяти проекта с этими тегами — сообщение «память целиком» текстом. У проекта без папки в git не спрашивается. */
export const useMemoryText = (t: Source, tags: string[]) => useCall(projectText, t.git ? { project: t.project, tags } : null);

/** Слово человека о секциях и документах целиком — каждому источнику своим запросом: записям из git — слово памяти (один вызов —
 *  один коммит от имени человека), документам — doc.say. Отказ любого виден человеку словами там же, где отказ doc.say.
 *  Ответ — сказано ли всё. */
export async function sayBoth(t: Source & Pick<DocsCtx, "rows" | "said">, says: Array<{ part?: string; doc?: string; word: Say }>): Promise<boolean> {
  const docs: typeof says = [], mem: Array<{ record: string; section?: string; whole?: true; shared?: boolean; word: Say }> = [];
  for (const s of says) {
    const p = s.part ? t.said.find((x) => x.id === s.part) : undefined, r = t.rows.find((x) => x.id === (p?.doc ?? s.doc));
    // слово без секции — о записи целиком (замок шапки, «Снять» у записи, закреплённой целиком)
    if (r?.git) mem.push({ record: r.id, ...(p?.name ? { section: p.name } : { whole: true }), ...(r.shared ? { shared: true } : {}), word: s.word });
    else docs.push(s);
  }
  const a = !docs.length || !!(await act(docSay, { project: t.project, says: docs }));
  const b = !mem.length || !!(await act(projectSay, { project: t.project, says: mem }));
  return a && b;
}
