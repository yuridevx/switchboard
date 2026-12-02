// Движок Claude Code, переводчик: сообщения Claude Agent SDK → записи разговора. Форму сообщений SDK для истории знает только этот файл;
// место записи в разговоре, время и позывной ставит ядро.
import type { Action, EngineRecord, OutPart, Usage } from "@sb/protocol";

type Input = Record<string, unknown>;
type Block = { type?: string; text?: string; thinking?: string; id?: string; name?: string; input?: Input; tool_use_id?: string; content?: unknown; is_error?: boolean };

/** Род действия инструмента Claude Code; чего в таблице нет — other. */
const ACTION: Record<string, Action> = {
  Bash: "command", PowerShell: "command", Edit: "edit", MultiEdit: "edit", Write: "edit", NotebookEdit: "edit", Read: "read",
  Grep: "search", Glob: "search", WebSearch: "search", WebFetch: "fetch", TodoWrite: "todos", Agent: "agent", Task: "agent", AskUserQuestion: "ask", ExitPlanMode: "plan",
};

const given = (o: Input): Input => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/** Вход инструмента в общих полях его рода: по ним страница рисует карточку, а модуль судит о действии, не зная харнеса. */
function common(tool: string, kind: Action, i: Input): Input {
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

/** Текст результата инструмента: строка либо текстовые блоки. */
const resultText = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? (content as Block[]).flatMap((b) => (b.type === "text" && typeof b.text === "string" ? [b.text] : [])).join("\n") : "");

const usageOf = (u: Record<string, any> | undefined): Usage | undefined => {
  if (!u || typeof u.input_tokens !== "number") return undefined;
  const made = u.cache_creation;
  // срок кэша называет провайдер: часовая запись или пятиминутная
  const ttl = made?.ephemeral_1h_input_tokens > 0 ? 3600 : made?.ephemeral_5m_input_tokens > 0 ? 300 : undefined;
  return { in: u.input_tokens, out: u.output_tokens ?? 0, ...given({ cached: u.cache_read_input_tokens, written: u.cache_creation_input_tokens, ttl }) } as Usage;
};

/** Переводчик одного процесса сессии. sent — номера сообщений, которые ядро само положило во ввод: их запись уже сделана при вводе. */
export function claudeTranslator(sent: (id: string) => boolean) {
  /** ответ, чьи токены уже записаны: SDK отдаёт один вызов модели несколькими сообщениями с одним номером */
  let counted = "";
  /** граница сжатия пришла, сводка ещё нет */
  let compacted = false;
  let refused = false;
  let interrupted = false;
  const flush = (text?: string): EngineRecord[] => {
    if (!compacted) return [];
    compacted = false;
    return [{ kind: "mark", what: "compact", ...(text ? { text } : {}) }];
  };
  return {
    /** Ядро прервало ход: его конец — «прерван», а не ошибка. */
    interrupt(): void {
      interrupted = true;
    },
    records(m: any): EngineRecord[] {
      if (!m || typeof m !== "object" || m.isReplay) return [];
      const under = typeof m.parent_tool_use_id === "string" ? { under: m.parent_tool_use_id as string } : {};
      if (m.type === "system" && m.subtype === "compact_boundary") {
        compacted = true;
        return [];
      }
      if (m.type === "assistant") {
        const blocks: Block[] = Array.isArray(m.message?.content) ? m.message.content : [];
        const parts: OutPart[] = blocks.flatMap((b): OutPart[] => {
          if (b.type === "text" && b.text) return [{ t: "text", text: b.text }];
          if (b.type === "thinking" && b.thinking) return [{ t: "think", text: b.thinking }];
          if ((b.type === "tool_use" || b.type === "server_tool_use" || b.type === "mcp_tool_use") && b.id && b.name) {
            const kind = ACTION[b.name] ?? "other";
            return [{ t: "call", id: b.id, tool: b.name, kind, input: common(b.name, kind, b.input ?? {}) }];
          }
          return [];
        });
        if (m.message?.stop_reason === "refusal") refused = true;
        if (!parts.length) return flush();
        const id = String(m.message?.id ?? m.uuid ?? "");
        const usage = id && id === counted ? undefined : usageOf(m.message?.usage);
        counted = id;
        const model = typeof m.message?.model === "string" && m.message.model !== "<synthetic>" ? { model: m.message.model as string } : {};
        return [...flush(), { kind: "out", harness: "claude", ...model, parts, ...(usage ? { usage } : {}), ...under }];
      }
      if (m.type === "user") {
        const content = m.message?.content;
        if (m.isCompactSummary) return flush(resultText(content) || undefined);
        const results: EngineRecord[] = (Array.isArray(content) ? (content as Block[]) : []).flatMap((b): EngineRecord[] =>
          b.type === "tool_result" && b.tool_use_id ? [{ kind: "tool", id: b.tool_use_id, text: resultText(b.content), ...(b.is_error ? { error: true } : {}), ...under }] : [],
        );
        if (results.length) return [...flush(), ...results];
        // своё сообщение ядро записало при вводе; служебные вставки харнеса — не реплики
        if (m.isSynthetic || m.isMeta || (typeof m.uuid === "string" && sent(m.uuid))) return flush();
        const text = resultText(content);
        return text ? [...flush(), { kind: "in", ...(typeof m.uuid === "string" ? { id: m.uuid as string } : {}), text, ...under }] : flush();
      }
      if (m.type === "result") {
        const failed = m.is_error === true || (typeof m.subtype === "string" && m.subtype !== "success");
        const stop = interrupted ? "interrupted" : refused ? "refused" : failed ? "error" : "done";
        const why = stop === "error" ? String((Array.isArray(m.errors) && m.errors[0]) || m.subtype || "ошибка хода") : undefined;
        interrupted = refused = false;
        return [...flush(), { kind: "end", stop, ...(typeof m.result === "string" && m.result ? { text: m.result as string } : {}), ...(why ? { why } : {}), ...(typeof m.duration_ms === "number" ? { ms: m.duration_ms as number } : {}) }];
      }
      return [];
    },
  };
}
export type Translator = ReturnType<typeof claudeTranslator>;
