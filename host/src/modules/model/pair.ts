// Пара «провайдер · модель» глазами процесса: имя, которое получает Claude Code, окружение запуска и срок кэша ответа.
// Имя модели процессу идёт как в каталоге, вместе с окном: знак широкого окна к имени ставит движок харнеса, которому он нужен.
import { AGY, CLAUDE, contextOf, harnessOf, latestModels, type Model, modelFits, type Protocol, type Usage } from "@sb/protocol";

/** Что машина знает о паре документа: из каталога провайдера и из его ключа. Пишется при смене и при запуске процесса. */
export type Pair = {
  key: string; model: string; protocol: Protocol;
  /** окно контекста модели по каталогу, токены */
  window?: number;
  /** окружение сессии на этом ключе; у Kimi — её модели под именами Claude */
  env?: Record<string, string>;
};

/** Модели Kimi под именами Claude: так помощники сессии и фоновые вызовы Claude Code называют модели сами — haiku, sonnet, opus, fable. Имён моделей
 *  здесь нет: малые — flash каталога, большие — pro. Одной такой в каталоге нет — имя остаётся Claude, и посредник ставит на его место модель сессии. */
export function namesOf(models: Model[]): Record<string, string> {
  return Object.fromEntries(([["flash", "HAIKU", "SONNET"], ["pro", "OPUS", "FABLE"]] as const).flatMap(([word, ...names]) => {
    const last = latestModels(models.filter((m) => modelFits(word, m.id)).map((m) => ({ key: "", model: m.id })));
    return last.length === 1 ? names.map((n) => [`ANTHROPIC_DEFAULT_${n}_MODEL`, last[0]!.model]) : [];
  }));
}

/** Суффикс Claude Code у имени модели в каталоге провайдера: знак широкого окна. */
const WIDE = "[1m]";
/** Окно, по которому Claude Code сжимает разговор, шире не бывает: порог он ставит сам, на 33 тысячи раньше. Меньше число — сжатие чаще. */
const COMPACT_WINDOW = 1_000_000;
/** Сжатие при простое: за столько до конца срока кэша; разговор от стольких токенов. */
export const COMPACT_BEFORE_MS = 6 * 60_000, COMPACT_FROM = 200_000;
/** Срок кэша Claude, когда ответ его не назвал: пять минут. */
const SHORT_MS = 300_000;

/** Имя модели для провайдера. Суффикс «[1m]» в имени каталога — знак широкого окна для Claude Code: сам Claude Code в запросе его не шлёт,
 *  и провайдер знает модель без него (факт живой проверки: OpenRouter на имя с суффиксом отвечает 404). */
export const wireModel = (model: string): string => (model.endsWith(WIDE) ? model.slice(0, -WIDE.length) : model);

/** Окно модели при запуске — всегда, когда каталог его назвал: с названным Claude Code сжимает разговор заранее. Имя, которого он не знает (модель
 *  вышла позже него), без этого окна растёт до отказа провайдера, а узкому имени он даёт миллион; знакомому окно назначает сервер Anthropic, без его
 *  настроек — 400 тысяч (пробы 23 дек. 2026: 2.1.353 и 2.1.357, w1003). Не снимать и с выпуском, который все нынешние модели знает. Codex и Antigravity
 *  окно модели знают сами: предел процессу не нужен, и смена модели нового процесса не ждёт. compact — окно уже, которое назвал проект. */
export const capOf = (p: Pick<Pair, "key" | "window">, compact = COMPACT_WINDOW): number | undefined => (harnessOf(p.key) !== CLAUDE || p.window === undefined ? undefined : Math.min(p.window, compact, COMPACT_WINDOW));

/** Окружение запуска, которое зависит от пары и проекта: предел окна и окружение ключа. У agy порог — само число, и он только ниже своего. Процесс с другим окружением перезапускают после хода. */
export function launchEnv(p: Pair, compact?: number): Record<string, string> {
  const cap = capOf(p, compact);
  return { ...p.env, ...(cap ? { CLAUDE_CODE_AUTO_COMPACT_WINDOW: String(cap) } : {}), ...(compact && harnessOf(p.key) === AGY ? { AGY_CLI_AUTO_COMPACT_OVERRIDE: String(compact) } : {}) };
}

/** Подпись окружения запуска: по ней видно, поднят ли процесс с тем, что нужно паре. Она лежит в записях живых сессий, и форма её постоянна
 *  вместе с пустым местом в конце: с другой формой первая смена модели у каждой из них ждала бы нового процесса. */
export const launchSig = (p: Pair, compact?: number): string => JSON.stringify([Object.entries(launchEnv(p, compact)).sort(), {}]);

/** Процесс поднят с запретом широкого окна (окружение его ключа): имя модели Claude с «[1m]» он отвергает сам, провайдера не спросив, а без суффикса берёт
 *  сразу (проба 1 янв. 2027 на настоящей программе). Читается из подписи его запуска. */
export const isNarrow = (sig: string | undefined): boolean => !!sig?.includes('["CLAUDE_CODE_DISABLE_1M_CONTEXT",');

/** Запись кэша разговора: о модели, которая ответила. ttl — срок, мс: нет — провайдер его не называет. */
export type Cache = { at: number; size: number; share: number; ttl?: number; model: string };

/** Кэш после ответа модели: размер разговора, доля прочитанного из кэша и срок. Срок называет только Claude. Доля — от отправленного в том же счёте,
 *  а не от размера: у agy счёт — сумма всех вызовов хода, и к размеру разговора она не относится. */
export function cacheOf(u: Usage, model: string, key: string, was: Cache | undefined, at: number): Cache {
  const read = u.cached ?? 0, sent = u.in + read + (u.written ?? 0);
  // срок кэша называет запись ответа, если его назвал провайдер; ответ без записи в кэш срока не называет: у той же модели он прежний
  const said = u.ttl ? u.ttl * 1000 : was?.model === model ? was.ttl : undefined;
  const ttl = key === CLAUDE ? (said ?? SHORT_MS) : undefined;
  return { at, size: contextOf(u), share: sent ? read / sent : 0, ...(ttl ? { ttl } : {}), model };
}

/** Разговор большой: при простое его стоит сжать. */
const big = (c: Cache): boolean => c.size >= COMPACT_FROM;

/** До какого времени кэш тёплый и когда сжать разговор при простое: оба часа считаются здесь. */
export function hours(c: Cache): { until?: number; compact?: number } {
  if (!c.ttl) return {};
  const until = c.at + c.ttl;
  return { until, ...(big(c) && c.ttl > COMPACT_BEFORE_MS ? { compact: until - COMPACT_BEFORE_MS } : {}) };
}
