// Точное имя модели по словам её семейства и уровню усилия: им открывают работников мастерская и Верфь.
import { effortPick, effortsOf, latestModels, type Model, modelFamily, modelFits, modelVersion, say } from "@sb/protocol";
import type { Env, Outside } from "../../env.ts";
import { modelsOf } from "./catalog.ts";

/** Точное имя модели — оно встаёт в документ сессии. Имя с числами версии — точное: роль держит эту версию, каталог не нужен.
 *  Слова без чисел — семейство: его последняя модель по каталогу провайдера роли, правилом договора. why — точного имени нет: каталог не
 *  ответил; bad — каталог ответил, а слова негодны: им не подошла ни одна модель или подошли модели разных семейств — либо такого уровня у модели нет.
 *  effort — уровень роли параметром; у линии Antigravity уровень — сама модель, и параметра нет. */
export type Exact = { model: string; effort: string | undefined } | { why: string; bad?: "model" | "effort" };
export async function exact({ env, w, fleet, models = new Map() }: { env: Env; w: Outside; fleet: string; /** каталоги, спрошенные этим действием: каждый — раз */ models?: Map<string, Promise<Model[]>> }, r: { key: string; model: string; effort?: string }): Promise<Exact> {
  const whole = modelVersion(r.model).length > 0;
  if (whole && !r.effort) return { model: r.model, effort: undefined };
  let list: Model[];
  try {
    list = await (models.get(r.key) ?? models.set(r.key, modelsOf(env, w, fleet, r.key)).get(r.key)!);
  } catch (e) {
    // любой сбой каталога — отказ словом или обрыв ответа провайдера: побудка, которая уже взяла строки работника, из-за него не теряется
    return { why: `каталог ${r.key} не ответил — ${say(e)}` };
  }
  const named = list.filter((m) => m.id === r.model);
  if (whole) return leveled(list, r.model, r);
  // имя модели без чисел версии называют целиком: оно выигрывает у слов; среди моделей линии уровень роли выбирает одну
  const fits = named.length ? named : list.filter((m) => modelFits(r.model, m.id) && (!r.effort || !m.line || m.line.level === r.effort));
  const found = latestModels(fits.map((m) => ({ key: r.key, model: m.id })));
  // одна версия семейства записана в каталоге дважды (имя и оно же с датой выпуска) — это одна модель: берётся короткое имя,
  // а из имён равной длины — с поздней датой
  if (found.length && new Set(found.map((o) => modelFamily(o.model))).size === 1) return leveled(list, found.map((o) => o.model).sort((a, b) => a.length - b.length || (b < a ? -1 : b > a ? 1 : 0))[0]!, r);
  if (!found.length) return { why: `словам «${r.model}»${r.effort ? ` с уровнем ${r.effort}` : ""} в каталоге ${r.key} не подошла ни одна модель`, bad: "model" };
  return { why: `словам «${r.model}» в каталоге ${r.key} подошли модели разных семейств: ${found.map((o) => o.model).join(", ")} — уточните слова`, bad: "model" };
}
/** Модель роли с её уровнем — правилом договора (effortPick); чужой уровень — отказ с уровнями модели. */
function leveled(list: Model[], model: string, r: { key: string; effort?: string }): Exact {
  if (!r.effort) return { model, effort: undefined };
  const at = effortPick(list, model, r.effort);
  if (at) return { model, effort: undefined, ...at };
  const levels = effortsOf(list, model).map((l) => l.level);
  return { why: levels.length ? `у ${model} уровни: ${levels.join(", ")} — ${r.effort} нет` : list.some((m) => m.id === model) ? `у ${model} уровней усилия нет` : `модели ${model} в каталоге ${r.key} нет`, bad: "effort" };
}
