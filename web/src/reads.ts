// Кэш чтений страницы: копии ответов флота. У копий один хозяин — этот файл: он узнаёт, что копия устарела.
// Хозяин записей сказал «изменилось» (кадр changed) — устарели чтения его модуля; снимок картины пришёл повторно —
// связь рвалась, кадры могли пройти мимо — устарели все чтения договора. Открытые чтения перечитываются сами, обычным запросом:
// на странице, которую видно, — сразу, а в скрытой вкладке — когда её снова откроют: забытая на ночь перечитывала бы доски на каждую правку.
import { boardGet, changedKind, contract, type Frame, passes, type RequestDef, serviceOf, yardGet } from "@sb/protocol";
import { type Query, QueryClient } from "@tanstack/react-query";

export const reads = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, refetchOnWindowFocus: false } } });

/** Запрос договора, чьим ответом живёт чтение: ключ чтения начинается с его имени. Чтение вне договора (байты файла) — не копия записей. */
const defOf = (q: Query): RequestDef | undefined => (typeof q.queryKey[0] === "string" ? contract.request(q.queryKey[0]) : undefined);

/** Проект, который чтение назвало во вводе. */
const projectOf = (q: Query): string | undefined => (q.queryKey[1] as { project?: string } | null | undefined)?.project;

/** Копии устарели. Запрос, который уже идёт, мог уйти до записи: его ответ не годится — он снимается и чтение берётся заново
 *  (первую загрузку кэш иначе не перезапускает: «перечитай» присоединяется к идущему запросу). */
const stale = (predicate: (q: Query) => boolean): void => void reads.cancelQueries({ predicate, fetchStatus: "fetching" }).then(() => reads.invalidateQueries({ predicate, refetchType: hidden() ? "none" : "active" }));
const hidden = (): boolean => document.visibilityState === "hidden";
document.addEventListener("visibilitychange", () => void (hidden() || reads.refetchQueries({ type: "active", predicate: (q) => q.state.isInvalidated })));

/** Кадр соединения страницы → кэш. again — картина у страницы уже была: этот снимок повторный. */
export function staleBy(f: Frame, again: boolean): void {
  if (f.type === "changed") {
    const module = serviceOf(f.from), what = changedKind(f.what);
    // присутствие — не записи: устарело «на связи» у пропусков и отказ того, на что отвечает машина, — она могла вернуться
    if (what?.kind === "presence") return stale((q) => q.queryKey[0] === passes.name || (q.state.status === "error" && !["service", "fleet"].includes(defOf(q)?.target ?? "service")));
    // мастерская или Верфь назвала проект — сменились его тикеты или дела: устарели они, а у других проектов они прежние; чтение, которое проекта не
    // называет, устаревает как раньше. Определение, словарь и пауза меняются редко — о них кадр без проекта, как у прочих служб
    if (what?.kind === "workshop" || what?.kind === "yard") return stale((q) => q.queryKey[0] === (what.kind === "yard" ? yardGet : boardGet).name && [undefined, what.name].includes(projectOf(q)));
    // проект перешёл на другую модель: прежние ответы о его работе — не его
    if (what?.kind === "model") return stale((q) => projectOf(q) === what.name && ["work", "workshop", "yard", "book"].includes(defOf(q)?.owner ?? ""));
    if (module) stale((q) => { const d = defOf(q); return !!d && (d.owner === module || !!d.uses?.includes(module)); });
  } else if (f.type === "roster" && again) stale((q) => !!defOf(q));
}
