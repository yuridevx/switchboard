// Беды Claude: какое сообщение SDK — беда сессии, какого она уровня и какими словами названа. Таблица одна, на машине:
// строка уровня warn или error уходит в ленту сессии как есть, страница своих слов о бедах не держит.
// У каждого вида сообщения закреплённой версии SDK здесь есть место — в таблице бед или в списке «не беда»: новый вид без места роняет эталон.
import { LIMIT_WORD, utcWord } from "@sb/protocol";

type Msg = Record<string, any>;
export type Line = { level: "info" | "warn" | "error"; msg: string; why: string; [k: string]: unknown };

/** Вид сообщения: type, у системного — «system:subtype». */
export const kindOf = (m: Msg): string => (m.type === "system" ? `system:${m.subtype}` : String(m.type));

/** Вывод хука и текст ошибки в строке журнала — не длиннее. */
const SAID_MAX = 300;
/** Первая строка чужого текста, не длиннее SAID_MAX: однострочный JSON ошибки целиком в журнал и ленту не идёт. */
const first = (v: unknown) => String(v ?? "").split("\n")[0]!.slice(0, SAID_MAX);
/** Пределы хода, о которых SDK говорит видом итога без текста. */
const TURN_LIMITS: Record<string, string> = { error_max_turns: "предел шагов", error_max_budget_usd: "предел бюджета", error_max_structured_output_retries: "предел повторов ответа" };
const DISK: Record<string, string> = { ENOSPC: "диск полон", EDQUOT: "квота диска выбрана" };
const LOST: Record<string, string> = { transcript: "часть разговора", global_config: "настройки claude" };

/** Итог хода, снятого прерыванием: так его называет сам процесс — и по просьбе ядра, и когда снял ход сам ради сообщения «сейчас». */
export const aborted = (m: Msg): boolean => m.terminal_reason === "aborted_streaming" || m.terminal_reason === "aborted_tools";

/** Итог хода — сбой: подтип ошибки — сбой и при is_error: false, is_error — и при подтипе success. */
export const failed = (m: Msg): boolean => m.is_error === true || (typeof m.subtype === "string" && m.subtype !== "success");
/** Что сказал итог-сбой: первая строка его ошибки или текста. Подтип success причиной не бывает — он говорит только, что ход дошёл до итога. */
const said = (m: Msg): string => first(m.errors?.[0] ?? m.result);
/** Причина конца хода со сбоем: слова итога; итог без слов называет подтип ошибки. */
export const failure = (m: Msg): string => said(m) || (m.subtype !== "success" && m.subtype ? String(m.subtype) : "ошибка хода");

/** Чем Claude Code отказывает сжатию, когда дело в самом разговоре: он не помещается в окно целиком, и повтор ничего не даст. Обрыв связи,
 *  прерывание и лимит аккаунта сюда не входят. */
const TOO_BIG = new Set(["too_few_groups", "exhausted"]);
/** Сжать не вышло из-за размера разговора: слово отказа. */
export const unfit = (m: Msg): string | undefined => (kindOf(m) === "system:status" && m.compact_result === "failed" && TOO_BIG.has(m.compact_error) ? (m.compact_error as string) : undefined);

const TROUBLES: Record<string, (m: Msg) => Line[]> = {
  /** Итог хода: подтип ошибки — сбой и при is_error: false. Ход, прерванный человеком, — не беда: итог сам называет прерывание. */
  result(m) {
    if (!failed(m)) return [];
    // прерванный ход — не беда: кто его прервал, знает ядро, и строку о нём пишет оно (turn_stop)
    if (aborted(m)) return [];
    const why = [TURN_LIMITS[m.subtype], said(m)].filter(Boolean).join(" — ");
    return [{ level: "error", msg: "sdk.result", word: m.startup_failure_reason ?? (m.subtype === "success" ? "is_error" : m.subtype), why: `ход остановлен: ${why || "причина не названа"}` }];
  },
  "system:status": (m) => (m.compact_result === "failed" ? [{ level: "error", msg: "sdk.compact", why: `сжатие разговора не удалось: ${first(m.compact_error)}` }] : []),
  rate_limit_event(m) {
    const i = m.rate_limit_info ?? {};
    if (i.status !== "rejected") return [];
    return [{ level: "error", msg: "sdk.rate_limit", word: "rate_limit", why: `лимит аккаунта${i.rateLimitType ? ` (${LIMIT_WORD[i.rateLimitType] ?? i.rateLimitType})` : ""}: отказ${i.resetsAt ? ` до ${utcWord(i.resetsAt * 1000)}` : ""}` }];
  },
  /** init процесса: серверы инструментов, которые не поднялись. Без сервера флота сессия глуха — беда; чужие заводит и гасит их хозяин. */
  "system:init"(m) {
    const down = ((m.mcp_servers ?? []) as Msg[]).filter((x) => x.status === "failed").map((x) => x.name as string);
    const line = (level: Line["level"], mcp: string[]): Line[] => (mcp.length ? [{ level, msg: "sdk.init", word: "mcp_failed", why: `серверы инструментов не поднялись: ${mcp.join(", ")}` }] : []);
    return [...line("error", down.filter((x) => x === "fleet")), ...line("info", down.filter((x) => x !== "fleet"))];
  },
  "system:session_writes_lost": (m) => [{ level: "error", msg: "sdk.writes_lost", word: m.error_code, why: `записи потеряны — ${DISK[m.error_code] ?? m.error_code}: не сохранено ${((m.lost ?? []) as string[]).map((x) => LOST[x] ?? x).join(", ")}` }],
  "system:permission_denied": (m) => [{ level: "warn", msg: "sdk.permission_denied", word: "permission_denied", why: `отклонено правилами: ${m.tool_name} — ${first(m.decision_reason ?? m.message)}` }],
  /** Уведомление Claude высокой важности — его текст как есть: так приходит и сбой проверки цели, без причины. */
  "system:notification": (m) => (m.priority === "high" || m.priority === "immediate" ? [{ level: "warn", msg: "sdk.notification", why: String(m.text) }] : []),
  "system:informational": (m) => (m.level === "warning" ? [{ level: "warn", msg: "sdk.warning", why: first(m.content) }] : []),
  /** Повтор запроса — ход работы: причину даёт строка отказа провайдера. */
  "system:api_retry": (m) => [{ level: "info", msg: "sdk.api_retry", why: `попытка ${m.attempt} из ${m.max_retries}: ${m.error_status ?? "нет ответа"}, пауза ${m.retry_delay_ms / 1000} с` }],
};

/** Виды сообщений, в которых беды нет: разговор и ход работы. */
const CALM = new Set([
  "assistant", "user", "stream_event", "tool_progress", "tool_use_summary", "prompt_suggestion", "conversation_reset",
  "system:compact_boundary", "system:control_request_progress", "system:model_refusal_fallback", "system:model_refusal_no_fallback", "system:local_command_output",
  "system:hook_started", "system:hook_progress", "system:task_notification", "system:task_started", "system:task_updated", "system:task_progress",
  "system:background_tasks_changed", "system:thinking_tokens", "system:session_state_changed", "system:worker_shutting_down", "system:commands_changed",
  "system:memory_recall", "system:elicitation_complete",
  // к Host не приходят: входа, плагинов, хук-событий и облачных файлов он у SDK не просит
  "auth_status", "system:plugin_install", "system:hook_response", "system:files_persisted", "system:mirror_error",
  // Служебные сообщения процесса claude вне объявлений типов SDK (@internal): их форма — в схемах самого claude закреплённой версии.
  // command_lifecycle — путь сообщения ввода по очереди процесса (queued, started, completed, cancelled…): по started движок узнаёт, что ход его взял.
  "command_lifecycle",
  // имя разговора: на старте процесса и после каждой смены — это имя, которое дал сам Host; заголовком владеет ядро и читает его в конце хода
  "system:session_title_changed",
  // команда в shell изменила репозиторий (commit, push, merge, rebase): знак «перечитай» без данных; сам вызов уже в ленте
  "system:vcs_state_changed",
  // SDK 0.3.348 и новее: отправка в git опубликована; проверка разрешения началась или кончилась — её отказ приходит своим сообщением
  "system:code_change_published", "system:permission_check_status",
]);

/** У вида сообщения есть место: таблица бед или «не беда». */
export const named = (kind: string): boolean => kind in TROUBLES || CALM.has(kind);

/** Сообщение SDK → строки журнала о нём: беда с уровнем и причиной или ничего. */
export const troubles = (m: Msg): Line[] => TROUBLES[kindOf(m)]?.(m) ?? [];
