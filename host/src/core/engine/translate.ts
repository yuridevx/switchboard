// Переводчик Claude Code: сообщения Claude Agent SDK → записи разговора и живые куски ленты.
// Форму сообщений Claude Code знает только движок: этот файл — его часть, зовёт его движок на живых сообщениях процесса.
// Место записи в разговоре, время и позывной ставит ядро Host.
import { LIMIT_WORD, MODE_LABEL, modelName, toolWord, type Mode, type Action, type EnginePic, type EngineRecord, type Live, type OutPart, type Usage } from "@sb/protocol";
import { MODES } from "../flags.ts";
import { aborted, failed, failure, kindOf, named } from "./troubles.ts";

type Input = Record<string, unknown>;
type Block = { type?: string; text?: string; thinking?: string; id?: string; name?: string; input?: Input; tool_use_id?: string; content?: unknown; is_error?: boolean };
/** Род действия инструмента Claude Code; чего в таблице нет — other. */
const ACTION: Record<string, Action> = {
  Bash: "command", PowerShell: "command", Edit: "edit", MultiEdit: "edit", Write: "edit", NotebookEdit: "edit", Read: "read",
  Grep: "search", Glob: "search", WebSearch: "search", WebFetch: "fetch", TodoWrite: "todos", Agent: "agent", Task: "agent", AskUserQuestion: "ask", ExitPlanMode: "plan",
};

const given = (o: Input): Input => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Вход инструмента в общих полях его рода: по ним страница рисует карточку, а модуль судит о действии, не зная харнеса. */
function common(kind: Action, i: Input): Input {
  if (kind === "command") return given({ command: i.command, description: i.description, background: i.run_in_background });
  if (kind === "read") return given({ path: i.file_path, offset: i.offset, limit: i.limit });
  if (kind === "fetch") return given({ url: i.url, prompt: i.prompt });
  if (kind === "search") return given({ query: i.pattern ?? i.query, path: i.path, glob: i.glob });
  if (kind === "edit") {
    const edits = Array.isArray(i.edits) ? (i.edits as Input[]).map((e) => given({ old: e.old_string, new: e.new_string })) : undefined;
    return given({ path: i.file_path ?? i.notebook_path, old: i.old_string, new: i.new_string, content: i.content ?? i.new_source, edits, all: i.replace_all });
  }
  return i;
}

/** Вызов инструмента Claude Code — род действия и вход в общих полях рода: одна таблица на запись разговора и на точку хода перед инструментом. */
export const claudeCall = (name: string, input: Input): { kind: Action; input: Input } => {
  const kind = ACTION[name] ?? "other";
  return { kind, input: common(kind, input) };
};

/** Что запишет «разрешать всегда» — словами: действие и его образец, папки, режим. */
export function ruleOf(suggestions: unknown): string | undefined {
  const line = ((suggestions ?? []) as Array<{ type?: string; mode?: string; directories?: string[]; rules?: Array<{ toolName?: string; ruleContent?: string }> }>)
    .map((s) => {
      const mode = (Object.keys(MODES) as Mode[]).find((m) => MODES[m] === s.mode);
      if (s.type === "setMode") return `режим «${mode ? MODE_LABEL[mode] : s.mode}»`;
      if (s.type === "addDirectories") return `папка ${(s.directories ?? []).join(", ")}`;
      return (s.rules ?? []).map((r) => [toolWord(r.toolName ?? "", ACTION[r.toolName ?? ""]), r.ruleContent].filter(Boolean).join(": ")).join(", ");
    })
    .filter(Boolean)
    .join("; ");
  return line || undefined;
}

/** Текст результата инструмента: строка либо текстовые блоки. */
const resultText = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? (content as Block[]).flatMap((b) => (b.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("\n") : "");

/** Картинки результата инструмента: блоки с содержимым; ссылка наружу и обрезанное картинкой не считаются. */
const picsOf = (content: unknown): EnginePic[] =>
  (Array.isArray(content) ? (content as Array<{ type?: string; source?: { type?: string; media_type?: string; data?: unknown } }>) : []).flatMap((b, i) =>
    b.type === "image" && b.source?.type === "base64" && typeof b.source.data === "string" ? [{ name: `image-${i + 1}.${String(b.source.media_type ?? "image/png").split("/")[1]?.replace("jpeg", "jpg") ?? "png"}`, data: b.source.data }] : [],
  );

const usageOf = (u: Record<string, any> | undefined): Usage | undefined => {
  if (!u || typeof u.input_tokens !== "number") return undefined;
  const made = u.cache_creation;
  // срок кэша называет провайдер: часовая запись или пятиминутная
  const ttl = made?.ephemeral_1h_input_tokens > 0 ? 3600 : made?.ephemeral_5m_input_tokens > 0 ? 300 : undefined;
  return { in: u.input_tokens, out: u.output_tokens ?? 0, ...given({ cached: u.cache_read_input_tokens, written: u.cache_creation_input_tokens, ttl }) };
};

/** Номера строк, которыми Claude Code размечает прочитанный файл: в записи результата чтения — текст файла без них. */
const LINE_NUMBER = /^\s*\d+[→\t]/gm;
/** Размечен ли текст: разметка начинается с первой строки; текст без неё (сообщение харнеса, таблица с числами) остаётся как есть. */
const NUMBERED = /^\s*\d+[→\t]/;

/* Служебные вставки Claude Code во вводе: это не реплики разговора. */
const COMMAND = /<command-name>|<command-message>/;
const STDOUT = /^\s*<local-command-stdout>([\s\S]*?)<\/local-command-stdout>/;
const STDERR = /^\s*<local-command-stderr>/;
const TASK_TEXT = /^\s*<task-notification>/;
const INTERRUPT = /^\[Request interrupted by user/;
const SERVICE = /^\s*(<system-reminder>[\s\S]*<\/system-reminder>\s*$|Caveat:)/;

/** Сводка сжатия: только суть, без служебных вставок и обёртки. */
export function summaryText(text: string): string {
  const body = text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>\s*/g, "");
  const at = body.indexOf("Summary:\n");
  return (at >= 0 ? body.slice(at + "Summary:\n".length) : body).replace(/\n(If you need specific details|Please continue|Continue the conversation)[\s\S]*$/, "").trim();
}

const REFUSAL_AREAS: Record<string, string> = { bio: "биология и химия", chem: "химия", weapons: "оружие", self_harm: "самоповреждение", cyber: "кибербезопасность" };
const area = (category: unknown) => (category ? `Область: ${REFUSAL_AREAS[String(category)] ?? String(category)}` : "");
const sentence = (...bits: unknown[]) => bits.filter(Boolean).join(". ");
/** Почему ход отвечает запасная модель: {m} — модель сессии. */
const FALLBACK_WHY: Record<string, string> = {
  model_not_found: "{m} недоступна", permission_denied: "{m} недоступна организации", overloaded: "{m} перегружена",
  server_error: "{m} не ответила (сбой сервера)", last_resort: "{m} не ответила (ошибка)", model_blocked: "{m} временно отключена",
};
/** Чем кончилась работа, словами договора: чего Claude не назвал — работы просто больше нет. */
const TASK_END: Record<string, "done" | "failed" | "stopped"> = { completed: "done", failed: "failed", stopped: "stopped", killed: "stopped" };
const endOf = (status: unknown) => TASK_END[String(status)] ?? "gone";
const over = (status: unknown) => !!status && status !== "running" && status !== "pending";

/** Память переводчика между сообщениями — то, от чего зависят записи следующих: придержанные записи ответов (held), род вызовов до их
 *  результата (kinds), граница сжатия без сводки (compacted), причина отказа модели до конца хода (refused), последние слова модели в ходе (said). Придержанное хранится по потокам — частями
 *  (held у translator); здесь оно лежит только у памяти, записанной сборкой 135 и раньше. v — номер формы. */
export type Kept = { v: 1; held?: Array<[string, Held]>; kinds: Array<[string, Action]>; compacted: { size?: number } | null; refused: string | null; said?: string };
type Out = Extract<EngineRecord, { kind: "out" }>;
export type Held = { id: string; first: Record<string, any> | undefined; rec: Out; after: EngineRecord[]; /** номер субагента, чей это ответ */ agent?: string; /** который по счёту: конец хода отдаёт ответы потоков в этом порядке; у памяти сборки 135 его нет: её ответы — следом, как стоят в списке */ n?: number };
/** Ответ субагента, отданный без счёта: итога вызова среди его сообщений нет. Его дочитывает движок — по номеру субагента и номеру ответа. */
export type Open = Pick<Held, "id" | "first" | "rec" | "agent">;
/** Запись ответа со счётом: начало вызова, поверх — его итог. Размышление называет только итог: в начале ответа его счёт — ноль у любого ответа. */
export function counted(rec: Out, first: Record<string, any> | undefined, final?: Record<string, any>): Out {
  const usage = usageOf(final ? { ...first, ...given(final) } : first), think = final?.output_tokens_details?.thinking_tokens;
  return usage ? { ...rec, usage: { ...usage, ...(typeof think === "number" ? { think } : {}) } } : rec;
}
/** Переводчик одного разговора. sent — номера сообщений, которые ядро Host само положило во ввод: их запись ведёт ядро. now — часы того, кто зовёт.
 *  denied — отклонил ли человек вызов с этим номером и с какой причиной: решение человека знает движок, текст результата о нём не спрашивают. */
export function claudeTranslator(sent: (id: string) => boolean = () => false, now: () => number = Date.now, denied: (id: string) => { why?: string } | undefined = () => undefined, kept?: Kept, filed: (r: EngineRecord) => EngineRecord = (r) => r) {
  /** род вызова по его номеру — до его результата: по роду результат чтения отличается от вывода команды и поиска */
  const kinds = new Map<string, Action>(kept?.kinds);
  /** Последняя запись ответа каждого потока (основной разговор — "", субагент — номер его вызова) ждёт конца вызова модели: итоговые токены вызова
   *  SDK называет после последнего сообщения ответа. id — номер ответа у провайдера; first — счёт токенов из начала ответа; after — результаты
   *  инструментов, пришедшие до конца вызова (процесс исполняет инструмент, не дожидаясь конца ответа): они идут за записью, счёт у ответа один. */
  let next = Math.max(-1, ...(kept?.held ?? []).map(([, h]) => h.n ?? -1)) + 1;
  const held = new Map<string, Held>((kept?.held ?? []).map(([key, h]): [string, Held & { n: number }] => [key, { ...h, after: h.after.map(filed), n: h.n ?? next++ }]).sort(([, a], [, b]) => a.n - b.n));
  /** потоки, чьё придержанное изменилось с прошлого вопроса: работа — на новое, а не на всё, что накопили десятки субагентов */
  const touched = new Set<string>(held.keys());
  /** граница сжатия пришла, сводка ещё нет; size — контекст после сжатия */
  let compacted: { size?: number } | null = kept?.compacted ?? null;
  let refused: string | null = kept?.refused ?? null;
  /** последние слова модели в ходе основного разговора: ход, оконченный вместе с последним вызовом, своих слов в итоге не несёт */
  let said = kept?.said ?? "";
  /** фоновые работы, о которых сказано зрителям: по набору от SDK видно, какая кончилась молча */
  const background = new Set<string>();
  const known = new Set<string>();

  const mark = (text?: string): EngineRecord[] => {
    if (!compacted) return [];
    const { size } = compacted;
    compacted = null;
    return [{ kind: "mark", what: "compact", ...(text ? { text } : {}), ...(size ? { size } : {}) }];
  };
  /** ответы субагентов, отданные этим шагом без счёта */
  let open: Open[] = [];
  /** Отдать придержанную запись ответа потока: со счётом конца вызова, если он пришёл, иначе — начала. Ответ субагента счёта начала не несёт:
   *  конца вызова SDK о нём не говорит никогда, и начало (единицы токенов) сошло бы за итог. */
  const release = (key: string, final?: Record<string, any>): EngineRecord[] => {
    const h = held.get(key);
    if (!h) return [];
    held.delete(key);
    touched.add(key);
    if (final || !key) return [counted(h.rec, h.first, final), ...h.after];
    if (h.first) open.push(h);
    return [h.rec, ...h.after];
  };
  const releaseAll = (): EngineRecord[] => [...held.keys()].flatMap((k) => release(k));

  function assistant(m: any, key: string, under: { under?: string }): EngineRecord[] {
    const blocks: Block[] = Array.isArray(m.message?.content) ? m.message.content : [];
    const parts: OutPart[] = blocks.flatMap((b): OutPart[] => {
      if (b.type === "text" && b.text) return [{ t: "text", text: b.text }];
      if (b.type === "thinking" && b.thinking) return [{ t: "think", text: b.thinking }];
      if ((b.type === "tool_use" || b.type === "server_tool_use" || b.type === "mcp_tool_use") && b.id && b.name) {
        const call = claudeCall(b.name, b.input ?? {});
        kinds.set(b.id, call.kind);
        return [{ t: "call", id: b.id, tool: b.name, ...call }];
      }
      return [];
    });
    if (m.message?.stop_reason === "refusal") refused = area(m.message?.stop_details?.category);
    if (!parts.length) return mark();
    if (!key) said = parts.flatMap((p) => (p.t === "text" ? [p.text] : [])).join("\n") || said;
    const id = String(m.message?.id ?? m.uuid ?? "");
    const was = held.get(key);
    // тот же вызов модели следующим сообщением: счёт токенов уходит с последней его записью; другой вызов — прежний отдан как есть
    const before = was && was.id === id ? (held.delete(key), [was.rec, ...was.after]) : release(key);
    const model = typeof m.message?.model === "string" && m.message.model !== "<synthetic>" ? { model: m.message.model as string } : {};
    touched.add(key);
    held.set(key, { id, first: was && was.id === id ? was.first : m.message?.usage, rec: { kind: "out", harness: "claude", ...model, parts, ...under }, after: [], n: next++, ...(typeof m.agent_id === "string" ? { agent: m.agent_id as string } : {}) });
    return [...mark(), ...before];
  }

  function user(m: any, key: string, under: { under?: string }, live: Live[]): EngineRecord[] {
    const content = m.message?.content;
    if (m.isCompactSummary) return [...release(key), ...mark(summaryText(resultText(content)) || undefined)];
    const results: EngineRecord[] = (Array.isArray(content) ? (content as Block[]) : []).flatMap((b): EngineRecord[] => {
      if (b.type !== "tool_result" || !b.tool_use_id) return [];
      const read = kinds.get(b.tool_use_id) === "read" && !b.is_error;
      kinds.delete(b.tool_use_id);
      const raw = resultText(b.content);
      const text = read && NUMBERED.test(raw) ? raw.replace(LINE_NUMBER, "") : raw;
      // отказ человека — по его решению об этом вызове; остальные ошибки — без него
      const no = b.is_error ? denied(b.tool_use_id) : undefined;
      return [{ kind: "tool", id: b.tool_use_id, text, ...(picsOf(b.content).length ? { pics: picsOf(b.content) } : {}), ...(b.is_error ? { error: true } : {}), ...(no ? { denied: true, ...(no.why ? { why: no.why } : {}) } : {}), ...under }];
    });
    // вызов модели ещё идёт: результат ждёт за записью ответа — следующего её блока или конца вызова
    const open = held.get(key);
    if (results.length && open) return touched.add(key), open.after.push(...mark(), ...results.map(filed)), [];
    if (results.length) return [...mark(), ...results];
    // своё сообщение ядро записывает само; служебные вставки харнеса — не реплики
    if (m.isSynthetic || m.isMeta || (typeof m.uuid === "string" && sent(m.uuid))) return mark();
    const text = resultText(content);
    if (!text.trim() || COMMAND.test(text) || STDERR.test(text) || INTERRUPT.test(text) || SERVICE.test(text)) return mark();
    // вывод команды харнеса — его ответ без вызова модели
    const out = STDOUT.exec(text);
    if (out) return out[1]!.trim() ? [...release(key), ...mark(), { kind: "out", harness: "claude", parts: [{ t: "text", text: out[1]!.trim() }] }] : mark();
    if (TASK_TEXT.test(text)) {
      const tag = (n: string) => new RegExp(`<${n}>([\\s\\S]*?)</${n}>`).exec(text)?.[1];
      const id = tag("task-id");
      if (id) live.push(ended(id, tag("status"), tag("summary")));
      return mark();
    }
    const from = m.origin?.kind === "peer" ? String(m.origin.name ?? m.origin.from ?? "") : "";
    return [...release(key), ...mark(), { kind: "in", ...(typeof m.uuid === "string" ? { id: m.uuid as string } : {}), ...(from ? { from } : {}), text, ...under }];
  }

  const ended = (id: string, status: unknown, text?: unknown): Live => {
    background.delete(id);
    return { t: "task", id, end: endOf(status), ...(typeof text === "string" && text ? { text } : {}) };
  };

  /** Системное сообщение: что оно значит зрителю ленты. Беду сессии называет таблица бед — строкой журнала. */
  function system(m: any, live: Live[]): EngineRecord[] {
    const sub = m.subtype as string;
    if (sub === "compact_boundary") {
      const meta = (m.compact_metadata ?? m.compactMetadata ?? {}) as { post_tokens?: number; postTokens?: number };
      compacted = { size: meta.post_tokens ?? meta.postTokens };
      live.push({ t: "status", compacting: false });
      return releaseAll();
    }
    if (sub === "status") live.push({ t: "status", compacting: m.status === "compacting" });
    if (sub === "thinking_tokens") live.push({ t: "status", thinking: typeof m.estimated_tokens === "number" ? m.estimated_tokens : null });
    if (sub === "api_retry") {
      const bits = [`повтор запроса к API · ${m.attempt} из ${m.max_retries}`, m.error ?? m.error_status, m.retry_delay_ms ? `через ${Math.round(m.retry_delay_ms / 1000)} с` : ""];
      live.push({ t: "note", what: "retry", text: bits.filter(Boolean).join(" · ") });
    }
    if (sub === "model_refusal_fallback") {
      const next = modelName(m.fallback_model);
      const scope = m.scope === "local" ? "Только этот ответ: модель сессии прежняя." : `Дальше сессия идёт на ${next}.`;
      live.push({ t: "note", what: "fallback", text: `${modelName(m.original_model)} отказалась — ответ переписан моделью ${next}`, body: [scope, sentence(area(m.api_refusal_category), m.api_refusal_explanation)].filter(Boolean).join(" ") });
    }
    // отказ без запасной модели: причина уходит в конец хода
    if (sub === "model_refusal_no_fallback") refused = sentence(area(m.api_refusal_category), m.api_refusal_explanation);
    if (sub === "model_fallback") {
      const why = (FALLBACK_WHY[m.trigger] ?? "{m} не ответила").replace("{m}", modelName(m.original_model));
      live.push({ t: "note", what: "fallback", text: `${why} — этот ход отвечает ${modelName(m.fallback_model)}` });
    }
    if (sub === "memory_recall") {
      const names = ((m.memories ?? []) as Array<{ path?: unknown }>).map((x) => String(x.path).split(/[\\/]/).pop());
      if (names.length) live.push({ t: "note", what: "info", text: `Из памяти: ${names.join(", ")}` });
    }
    if (sub === "informational" && m.level !== "warning") live.push({ t: "note", what: "info", text: String(m.content) });
    if (sub === "notification" && m.priority !== "high" && m.priority !== "immediate") live.push({ t: "note", what: "info", text: String(m.text) });
    if (sub === "files_persisted") {
      const saved = ((m.files ?? []) as Array<{ filename?: unknown }>).map((f) => f.filename).join(", ");
      if (saved) live.push({ t: "note", what: "info", text: `Файлы сохранены: ${saved}` });
    }
    if (sub === "local_command_output") {
      const said = String(m.content ?? "").trim();
      if (said) return [...releaseAll(), { kind: "out", harness: "claude", parts: [{ t: "text", text: said }] }];
    }
    if (sub === "task_started" && m.task_id) {
      known.add(m.task_id);
      if (m.is_backgrounded) background.add(m.task_id);
      live.push({ t: "task", id: m.task_id, ...(m.tool_use_id ? { call: m.tool_use_id } : {}), title: String(m.description ?? ""), ...(m.task_type === "local_agent" ? { agent: true } : {}), bg: !!m.is_backgrounded, at: now() });
    }
    if (sub === "task_progress" && m.task_id) live.push({ t: "task", id: m.task_id, ...given({ text: m.summary, last: m.last_tool_name, steps: m.usage?.tool_uses }) });
    if (sub === "task_updated" && m.task_id) {
      const p = (m.patch ?? {}) as { is_backgrounded?: boolean; status?: string };
      if (typeof p.is_backgrounded === "boolean") {
        if (p.is_backgrounded) background.add(m.task_id);
        live.push({ t: "task", id: m.task_id, bg: p.is_backgrounded });
      }
      if (over(p.status)) live.push(ended(m.task_id, p.status));
    }
    if (sub === "task_notification" && m.task_id) live.push(ended(m.task_id, m.status, m.summary));
    // набор фоновых работ от SDK: кого в нём нет, те кончились
    if (sub === "background_tasks_changed") {
      const set = (m.tasks ?? []) as Array<{ task_id: string; description?: string; task_type?: string }>;
      for (const x of set) {
        const fresh = !known.has(x.task_id);
        known.add(x.task_id);
        background.add(x.task_id);
        live.push({ t: "task", id: x.task_id, bg: true, ...(fresh ? { title: String(x.description ?? ""), ...(x.task_type === "local_agent" ? { agent: true } : {}), at: now() } : {}) });
      }
      for (const id of [...background]) if (!set.some((x) => x.task_id === id)) live.push(ended(id, "gone"));
    }
    return [];
  }

  return {
    /** Память переводчика сейчас, без придержанного; хранить нечего — null. Изменилась ли она, сверяет движок: память у него одна. */
    keep: (): Kept | null => (kinds.size || compacted || refused !== null || said ? { v: 1, kinds: [...kinds], compacted, refused, ...(said ? { said } : {}) } : null),
    /** Придержанное потоков, где оно изменилось с прошлого вопроса; null — у потока больше ничего нет. */
    held(): Array<[string, Held | null]> {
      const out = [...touched].map((key): [string, Held | null] => [key, held.get(key) ?? null]);
      touched.clear();
      return out;
    },
    /** Что одно сообщение дало флоту: записи разговора и живые куски ленты. unknown — вид сообщения, которому места нет ни здесь,
     *  ни в таблице бед: оно не переведено, и шаг называет его, чтобы потеря не прошла без следа. open — ответы субагентов среди записей, чей
     *  счёт надо дочитать. */
    step(m: any): { records: EngineRecord[]; live: Live[]; unknown?: string; open?: Open[] } {
      const live: Live[] = [];
      open = [];
      if (!m || typeof m !== "object" || m.isReplay) return { records: [], live };
      if (!named(kindOf(m))) return { records: [], live, unknown: kindOf(m) };
      const key = typeof m.parent_tool_use_id === "string" ? (m.parent_tool_use_id as string) : "";
      const under = key ? { under: key } : {};
      let records: EngineRecord[] = [];
      if (m.type === "assistant") records = assistant(m, key, under);
      else if (m.type === "user") records = user(m, key, under, live);
      else if (m.type === "system") records = system(m, live);
      else if (m.type === "stream_event") {
        const e = m.event ?? {};
        if (e.type === "content_block_delta") {
          const part = e.delta?.type === "text_delta" ? "text" : e.delta?.type === "thinking_delta" ? "think" : null;
          const text = part === "text" ? e.delta.text : part === "think" ? e.delta.thinking : "";
          if (part && text) live.push({ t: "delta", part, text: String(text), ...under });
        }
        // конец вызова модели: итоговые токены — последней записи ответа
        if (e.type === "message_delta") records = release(key, e.usage);
      } else if (m.type === "tool_use_summary") for (const id of (m.preceding_tool_use_ids ?? []) as string[]) live.push({ t: "run", id, note: String(m.summary ?? "") });
      else if (m.type === "prompt_suggestion") live.push({ t: "hint", text: String(m.suggestion ?? "") });
      else if (m.type === "rate_limit_event") {
        // лимит на подходе — ход работы; об исчерпанном лимите говорит строка журнала
        const i = m.rate_limit_info ?? {};
        if (i.status === "allowed_warning") live.push({ t: "note", what: "limit", text: i.rateLimitType ? (LIMIT_WORD[i.rateLimitType] ?? String(i.rateLimitType)) : "", ...(i.resetsAt ? { at: i.resetsAt * 1000 } : {}) });
      } else if (m.type === "result") {
        // прерванный ход называет сам итог: процесс снимает ход и без просьбы ядра, а просьба ядра может застать уже следующий ход
        const stop = aborted(m) ? "interrupted" : refused !== null ? "refused" : failed(m) ? "error" : "done";
        const why = stop === "error" ? failure(m) : stop === "refused" ? refused || undefined : undefined;
        const text = m.terminal_reason === "hook_stopped" ? said : m.result;
        refused = null;
        said = "";
        live.push({ t: "status", compacting: false, thinking: null });
        records = [...releaseAll(), ...mark(), { kind: "end", stop, ...(typeof text === "string" && text ? { text } : {}), ...(why ? { why } : {}), ...(typeof m.duration_ms === "number" ? { ms: m.duration_ms as number } : {}) }];
      }
      return { records, live, ...(open.length ? { open } : {}) };
    },
  };
}
