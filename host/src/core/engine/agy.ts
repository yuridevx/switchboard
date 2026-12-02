// Движок agy: официальный агент Google Antigravity в режиме сервера ACP (Agent Client Protocol — JSON-RPC строками по stdio).
// Единственное место Host, которое знает события ACP и запуск agy: события процесса → шаги для ядра (engine.ts) — записи разговора и то, что они
// значат для сессии. Программу флот не меняет: закреплённая версия, самообновление выключено, папка данных — внутри папки Host.
// Вызовы модели agy шлёт прокси машины: адрес с позывным сессии в пути — своих заголовков сессии у agy нет.
// Чего agy не несёт: хуки, плагины и настройки Claude Code из вкладов модулей; копию своей памяти под новым номером; смену серверов
// инструментов у живого процесса; откат до сообщения. Запрос об этом получает отказ словом.
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { HISTORY_HEAD, Refusal, type Action, type EngineRecord, type Live, type OutPart, type Usage } from "@sb/protocol";
import type { Hold } from "../holders.ts";
import type { Engine, Input, StartOpts, Step, Wire } from "./engine.ts";
import type { Line } from "./troubles.ts";

export const AGY = "agy";

/** bin — файл agy закреплённой версии на машине (нет — запуск отказывает словом); dir — папка данных agy внутри папки Host: его разговоры,
 *  настройки и запись входа; stub — класть ли запись-заглушку входа файлом (Linux и WSL: вход agy там — файл в папке данных). */
export type AgyOpts = { bin: () => string | undefined; dir: string; stub: boolean };

/** Род действия по виду инструмента ACP; остальные — «прочее»: имя и вход как у харнеса. */
const KINDS: Record<string, Action> = { execute: "command", edit: "edit", read: "read", search: "search", fetch: "fetch" };
/** Вход вызова в общих полях рода — из полей инструментов agy. */
function inputOf(kind: Action, a: Record<string, unknown>): Record<string, unknown> {
  if (kind === "command" && typeof a.CommandLine === "string") return { command: a.CommandLine };
  if (kind === "read" && typeof a.Path === "string") return { path: a.Path };
  if (kind === "edit" && typeof a.Path === "string") return typeof a.Target === "string" ? { path: a.Path, old: a.Target, new: a.Replacement } : { path: a.Path, content: a.Content };
  if (kind === "search" && typeof a.query === "string") return { query: a.query };
  return a;
}
/** Чем кончился ход — по причине остановки ACP. */
const STOPS: Record<string, "done" | "interrupted" | "refused" | "error"> = { end_turn: "done", cancelled: "interrupted", refusal: "refused" };

/** Запись входа для процесса agy: без неё он не стартует, а с настоящим входом ходил бы к Google мимо прокси. В ней нет refresh-токена —
 *  обновлять agy нечего (с ним он идёт обновлять вход сам и перестаёт работать: опыт 2 дек.); настоящий токен ставит прокси машины. */
const STUB = { token: { access_token: "fleet", token_type: "Bearer", expiry: "2099-01-01T00:00:00Z", expires_in: 0 }, auth_method: "consumer", id_token_email: "fleet@stub" };

/** Серверы инструментов в форме ACP: по HTTP — адрес и заголовки списком; по stdio — команда. */
function serversOf(servers: Record<string, unknown>): unknown[] {
  return Object.entries(servers).flatMap(([name, v]): unknown[] => {
    const s = v as { type?: string; url?: string; headers?: Record<string, string>; command?: string; args?: string[]; env?: Record<string, string> };
    if (s.url) return [{ type: s.type === "sse" ? "sse" : "http", name, url: s.url, headers: Object.entries(s.headers ?? {}).map(([n, value]) => ({ name: n, value })) }];
    if (s.command) return [{ name, command: s.command, args: s.args ?? [], env: Object.entries(s.env ?? {}).map(([n, value]) => ({ name: n, value })) }];
    return [];
  });
}
/** Ввод сессии блоками ACP: текст и картинки; остальное agy не принимает. */
function promptOf(content: unknown): unknown[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  return (Array.isArray(content) ? content : []).flatMap((b: { type?: string; text?: string; source?: { data?: string; media_type?: string } }): unknown[] =>
    b?.type === "text" && typeof b.text === "string" ? [{ type: "text", text: b.text }]
    : b?.type === "image" && b.source?.data ? [{ type: "image", data: b.source.data, mimeType: b.source.media_type ?? "image/png" }]
    : []);
}
/** Текст итога инструмента: вывод команды, строка ошибки или текстовые блоки. */
function outputOf(u: { rawOutput?: unknown; content?: Array<{ content?: { type?: string; text?: string } }> }): string {
  const raw = u.rawOutput;
  if (typeof raw === "string") return raw;
  if (raw && typeof (raw as { output?: unknown }).output === "string") return (raw as { output: string }).output;
  const text = (u.content ?? []).map((c) => c.content?.text ?? "").filter(Boolean).join("\n");
  return text || (raw === undefined ? "" : JSON.stringify(raw));
}

/** Соединение JSON-RPC по stdio держателя: запросы с ответами, уведомления и запросы самого агента. */
function connect(hold: Hold, on: { note(method: string, params: any): void; ask(method: string, params: any): Promise<unknown>; orphan(result: any): void }) {
  const waits = new Map<number, { done(v: any): void; fail(e: Error): void }>();
  const decoder = new StringDecoder("utf8");
  let n = 0, buf = "";
  const send = (m: unknown) => void hold.stdin.write(JSON.stringify(m) + "\n");
  hold.stdout.on("data", (d: Buffer) => {
    buf += decoder.write(d);
    for (let at = buf.indexOf("\n"); at >= 0; at = buf.indexOf("\n")) {
      const line = buf.slice(0, at).trim();
      buf = buf.slice(at + 1);
      let m: any;
      try {
        m = JSON.parse(line);
      } catch {
        continue;
      }
      if (m.method && m.id !== undefined) void on.ask(m.method, m.params).then((result) => send({ jsonrpc: "2.0", id: m.id, result }), (e: Error) => send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: e.message } }));
      else if (m.method) on.note(m.method, m.params);
      else if (waits.has(m.id)) {
        const w = waits.get(m.id)!;
        waits.delete(m.id);
        if (m.error) w.fail(new Error(String(m.error.message ?? "ошибка agy")));
        else w.done(m.result);
        // ответ на запрос прежнего Host: процесс пережил его подмену посреди хода
      } else if (m.result) on.orphan(m.result);
    }
  });
  // процесса больше нет — ждать ответа некому
  void hold.exited.then(() => { for (const w of waits.values()) w.fail(new Error("процесс agy вышел")); waits.clear(); });
  return {
    call: (method: string, params: unknown) => new Promise<any>((done, fail) => { waits.set(++n, { done, fail }); send({ jsonrpc: "2.0", id: n, method, params }); }),
    note: (method: string, params: unknown) => send({ jsonrpc: "2.0", method, params }),
  };
}

export function agyEngine(a: AgyOpts): Engine {
  const conversations = join(a.dir, "antigravity-cli", "conversations");
  return {
    harness: AGY,
    // копию своей памяти под новым номером agy не делает: запуск «копия» продолжает тот же разговор
    copies: false,

    start(o: StartOpts): Wire {
      // o.points — точки хода модулей: точки agy — следующим слиянием
      const bin = a.bin();
      if (!bin) throw new Error("программы agy на машине нет");
      mkdirSync(join(a.dir, "antigravity-cli"), { recursive: true });
      const login = join(a.dir, "antigravity-cli", "antigravity-oauth-token");
      if (a.stub && !existsSync(login)) writeFileSync(login, JSON.stringify(STUB), { mode: 0o600 });
      const args = ["acp", "--disable-telemetry", "--gemini-dir", a.dir, ...(o.free ? ["--dangerously-skip-permissions"] : []), ...(o.proxy ? ["--cloud_code_endpoint", `${o.proxy}/agy/${encodeURIComponent(o.callsign)}`] : [])];
      // без D-Bus вход agy на Linux — файл в папке данных, а не связка ключей человека
      const { DBUS_SESSION_BUS_ADDRESS: _dbus, ...env } = { ...o.env, AGY_CLI_DISABLE_AUTO_UPDATE: "1" } as Record<string, string | undefined>;
      const hold = o.hold({ command: bin, args, cwd: o.cwd, env });

      // шаги — очередью: ядро читает их по порядку
      const queue: Step[] = [];
      let wake = () => {};
      let over = false;
      const emit = (s: Partial<Step>) => { queue.push({ records: [], live: [], lines: [], ...s }); wake(); };
      void hold.exited.then(() => { dropAsks(); over = true; wake(); });

      /** свой разговор agy; у нового его называет session/new */
      let sid = o.start === "spawn" ? "" : o.start === "fork" ? o.fork! : o.id;
      let model = o.model;
      // ход: части идущего ответа, было ли слово модели, прерван ли ядром
      let parts: OutPart[] = [], last = "", said = false, interrupted = false, busy = o.start === "attach";
      const waiting: Input[] = [];
      let closing = false;
      /** история разговора, переведённого с другого харнеса: вложение-ресурс в первый ход (agy читает его как прошлое — опыт 2 дек.) */
      let history = o.history;
      /** идущие вопросы о разрешении: ход кончился или процесс вышел — ждать ответа некому */
      const asking = new Set<AbortController>();
      const dropAsks = () => { for (const a of asking) a.abort(); asking.clear(); };

      const out = (usage?: Usage): EngineRecord[] => {
        if (!parts.length && !usage) return [];
        const r: EngineRecord = { kind: "out", harness: AGY, ...(model ? { model } : {}), parts, ...(usage ? { usage } : {}) };
        parts = [];
        return [r];
      };
      const chunk = (t: "text" | "think", text: string): Live[] => {
        if (!text) return [];
        const cur = parts.at(-1);
        if (cur && cur.t === t) cur.text += text;
        else parts.push({ t, text });
        if (t === "text") (last += text), (said = true);
        return [{ t: "delta", part: t, text }];
      };
      /** Вызов инструмента закрывает запись ответа: части до него и сам вызов. Итог инструмента — своя запись. */
      const called = new Set<string>();
      function tool(u: any): EngineRecord[] {
        const records: EngineRecord[] = [];
        if (typeof u.toolCallId !== "string") return records;
        if (!called.has(u.toolCallId)) {
          called.add(u.toolCallId);
          const kind = KINDS[u.kind] ?? "other", input = (u.rawInput ?? u.args ?? {}) as Record<string, unknown>;
          parts.push({ t: "call", id: u.toolCallId, tool: String(u.name ?? u.title ?? "tool"), kind, input: inputOf(kind, input) });
          last = "";
          records.push(...out());
        }
        if (u.status === "completed" || u.status === "failed") records.push({ kind: "tool", id: u.toolCallId, text: outputOf(u), ...(u.status === "failed" ? { error: true } : {}) });
        return records;
      }
      /** Конец хода: остаток ответа со счётом токенов хода и запись конца. */
      function finish(stop: string, usage: any, why?: string): void {
        const u: Usage | undefined = usage ? { in: usage.inputTokens ?? 0, out: usage.outputTokens ?? 0, ...(usage.cachedReadTokens ? { cached: usage.cachedReadTokens } : {}), ...(usage.cachedWriteTokens ? { written: usage.cachedWriteTokens } : {}) } : undefined;
        dropAsks();
        const end = interrupted ? "interrupted" : (STOPS[stop] ?? "error");
        const records: EngineRecord[] = [...out(u), { kind: "end", stop: end, ...(last ? { text: last } : {}), ...(end === "error" ? { why: why ?? `agy остановил ход: ${stop}` } : {}) }];
        emit({ records, ended: true, ...(said ? { answered: true } : {}), state: "idle" });
        last = "";
        said = false;
        interrupted = false;
        busy = false;
        called.clear();
        pump();
      }

      const conn = connect(hold, {
        note(method, params) {
          if (method !== "session/update") return;
          const u = params?.update ?? {};
          if (u.sessionUpdate === "agent_message_chunk") emit({ live: chunk("text", String(u.content?.text ?? "")) });
          else if (u.sessionUpdate === "agent_thought_chunk") emit({ live: chunk("think", String(u.content?.text ?? "")) });
          else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") emit({ records: tool(u), moved: true });
        },
        async ask(method, params) {
          // вопрос о разрешении: решает ядро — тот же вопрос человеку, что у любого харнеса
          if (method !== "session/request_permission") throw new Error(`${method}: Host этого не умеет`);
          const call = params?.toolCall ?? {}, options = (params?.options ?? []) as Array<{ optionId: string; kind: string }>;
          const stop = new AbortController();
          asking.add(stop);
          // вопрос называет вызов: его запись уже в разговоре — по номеру страница находит карточку
          emit({ records: tool({ ...call, status: "in_progress" }), state: "waiting" });
          const answer = await o.decide(String(call.name ?? call.title ?? "tool"), (call.rawInput ?? {}) as Record<string, unknown>, { toolUseID: call.toolCallId, signal: stop.signal }).finally(() => asking.delete(stop));
          emit({ state: "busy" });
          const pick = options.find((x) => x.kind === (answer.behavior === "allow" ? "allow_once" : "reject_once")) ?? options[0];
          return pick ? { outcome: { outcome: "selected", optionId: pick.optionId } } : { outcome: { outcome: "cancelled" } };
        },
        orphan: (result) => { if (busy && typeof result.stopReason === "string") finish(result.stopReason, result.usage); },
      });

      /** Следующее сообщение — в ход: agy ведёт один ход разом, остальные ждут его конца. */
      function pump(): void {
        if (busy || closing || !waiting.length) return;
        const m = waiting.shift()!;
        const said = promptOf(m.content);
        // пустой ввод — не ход
        if (!said.length) return void (emit({ taken: [m.id] }), pump());
        const prompt = history ? [{ type: "resource", resource: { uri: "fleet://history", mimeType: "text/plain", text: `${HISTORY_HEAD}\n\n${history}` } }, ...said] : said;
        history = undefined;
        busy = true;
        emit({ taken: [m.id], state: "busy", moved: true });
        conn.call("session/prompt", { sessionId: sid, prompt }).then((r) => finish(String(r?.stopReason ?? "error"), r?.usage), (e: Error) => finish("error", undefined, e.message));
      }

      const opened = (async (): Promise<boolean> => {
        const init = await conn.call("initialize", { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
        const line: Line = { level: "info", msg: "agy.init", why: `agy ${init?.agentInfo?.version ?? "?"} · ${model ?? "модель по умолчанию"} · ${o.cwd}` };
        const mcpServers = serversOf(o.servers);
        const meta = o.append ? { _meta: { antigravity: { systemPrompt: { append: o.append } } } } : {};
        // процесс пережил подмену Host: разговор и идущий ход — его, память он не перечитывает (перечитывание посреди хода ход снимает)
        if (o.start === "spawn") sid = String((await conn.call("session/new", { cwd: o.cwd, mcpServers, ...meta })).sessionId);
        else if (o.start !== "attach") await conn.call("session/resume", { sessionId: sid, cwd: o.cwd, mcpServers, ...meta });
        if (model && o.start !== "attach") await conn.call("session/set_model", { sessionId: sid, modelId: model });
        emit({ lines: [line], ...(sid !== o.id ? { conversation: sid } : {}) });
        return true;
      })();
      void (async () => {
        if (!(await opened.catch(() => false))) return;
        for await (const m of o.input) {
          waiting.push(m);
          pump();
        }
      })();

      return {
        steps: (async function* () {
          for (;;) {
            while (queue.length) yield queue.shift()!;
            if (over) return;
            await new Promise<void>((r) => (wake = r));
          }
        })(),
        ready: () => opened.catch(() => false),
        async interrupt() {
          if (!busy) return;
          interrupted = true;
          conn.note("session/cancel", { sessionId: sid });
        },
        close() {
          closing = true;
          hold.stdin.end();
        },
        async call(name, args) {
          if (name === "interrupt") return void (busy && ((interrupted = true), conn.note("session/cancel", { sessionId: sid })));
          if (name === "setModel" && typeof args[0] === "string") {
            await conn.call("session/set_model", { sessionId: sid, modelId: args[0] });
            model = args[0];
            return;
          }
          throw new Refusal("not_supported", `agy не умеет ${name}`);
        },
        // режим у agy — флаг запуска: вступит в силу с новым процессом; настроек Claude Code у него нет
        async tune({ mode: _mode, ...flags }) {
          const asked = Object.keys(flags).filter((k) => (flags as Record<string, unknown>)[k] !== undefined);
          if (asked.length) throw new Refusal("not_supported", `у agy нет настроек ${asked.join(", ")}`);
          return false;
        },
        // серверы инструментов живого разговора agy не меняет: новые встанут с новым процессом
        fit: async () => ({ agy: "серверы инструментов живого процесса agy не меняются — нужен перезапуск сессии" }),
      };
    },

    has: async (id) => existsSync(join(conversations, `${id}.db`)),
    // память разговора agy — его база и всё с его номером в папке данных: рабочая папка в раскладку не входит
    memory: {
      files(id) {
        const root = join(a.dir, "antigravity-cli");
        if (!existsSync(join(conversations, `${id}.db`))) return { root, files: [] };
        const under = (dir: string) => (existsSync(join(root, dir)) ? readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => relative(root, join(e.parentPath, e.name)).split("\\").join("/")) : []);
        return { root, files: [...under("conversations").filter((p) => p.startsWith(`conversations/${id}.`)), ...under(`brain/${id}`), ...under("annotations").filter((p) => p.startsWith(`annotations/${id}.`))].sort() };
      },
      place: () => join(a.dir, "antigravity-cli"),
    },
    ask: () => undefined,
  };
}
