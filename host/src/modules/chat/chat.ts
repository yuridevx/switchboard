// Разговор с сессией: ввод человека и других сессий, история, файлы для «@», лента зрителям, «прочитано» и вопросы человеку.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { opendir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { findModels, kindOf, notice, personOf, reachSend, Refusal, sessionUpdate, toolLine, type FileIn, type Frame, type Kind, type Peer, type Priority, type SessionState, type Voice } from "@sb/protocol";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import type { AccountsApi } from "../accounts/contract.ts";
import { split, type FilesApi } from "../files/contract.ts";
import { questions } from "./ask.ts";

/** Окно пачки ленты. */
export const WINDOW_MS = 100;
/** Предел обхода папки для «@». */
const FILES_MS = 5000;
const FILES_MAX = 50;
/** Начало ответа в строке сессии. */
const RESULT_MAX = 240;
/** Сколько последних событий ленты помнит Host: зритель после обрыва связи получает пропущенное, а не перечитывает разговор. */
const RECENT_MAX = 2000;
/** Строка «чем занят ход» меняется не чаще: шаги идут десятками в минуту, картина флота — не лента. */
export const DOING_GAP_MS = 3000;
const DOING_MAX = 120;
/** «/model слова» сообщением: команда правит документ сессии и в разговор не уходит. */
const MODEL_COMMAND = /^\/model(?:\s+([\s\S]*))?$/;
/** Сколько подходящих моделей называет отказ. */
const MODELS_SHOWN = 12;

/** Событие ленты, которого нет в файле разговора: итог хода, след отката, беда сессии. after — запись разговора, за которой оно встаёт в истории. */
type TurnEnd = { after: string; event: Record<string, unknown> };
/** Раздел сессии: люди разговора, у кого непрочитанное, начало последнего ответа, события последних ходов для истории (ends).
 *  opens — номера принятых входящих, которые откроют задачу родителя, когда ход их возьмёт; open — задача родителя открыта: итог хода уходит ему;
 *  owed — итог хода, кончившегося, пока Host останавливался: его дошлёт следующий Host. */
type Part = { people?: string[]; unread?: string[]; result?: string; title?: string; asker?: string; ends?: TurnEnd[]; opens?: string[]; open?: boolean; owed?: string };
/** Виды входящего, взятие которых открывает задачу родителя: его задача, итог своей дочери, весть о своей работе. */
const OPENS = new Set<Kind>(["task", "result", "news"]);
/** Сколько событий для истории хранит сессия. */
const ENDS_MAX = 200;
/** Поля итога хода, которые идут в историю: время, шаги, цена, токены; текст ответа — уже в записи модели. */
const END_FIELDS = ["type", "subtype", "uuid", "is_error", "duration_ms", "duration_api_ms", "num_turns", "total_cost_usd", "usage", "modelUsage", "session_id"];

type Queued = { uuid: string; from: string; text: string; at: number };
type Block = { type?: string; name?: string; id?: string; tool_use_id?: string; input?: Record<string, unknown>; text?: string };

const down = (s: SessionApi) => s.state === "stopped" || s.state === "failed" || s.state === "stopping";
const isHuman = (a: string) => kindOf(a) === "device" || kindOf(a) === "person";

/** Чем занят ход — одной строкой по-русски: подпись инструмента и суть вызова из общей таблицы протокола. */
const doingOf = (b: Block): string => toolLine(b.name ?? "", b.input ?? {}, DOING_MAX);

const blocksOf = (m: { message?: { content?: unknown } }): Block[] => (Array.isArray(m.message?.content) ? (m.message!.content as Block[]) : []);

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const unesc = (v: string) => v.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
/** Поля вида: номер вопроса; вид и ключ обращения; номер тикета, имя шага и правило входа. */
export type Attrs = Pick<Peer, "ask" | "key" | "ticket" | "step" | "on">;
/** Что модуль разговора отдаёт соседям этого Host. */
export type ChatApi = {
  /** Задачу сессии callsign дал from: ему пойдут её вопросы — как вопросы дочери идут родителю. Зовёт тот, кто даёт работу не сообщением.
   *  Сессия называется позывным: хранилище сессии у каждого модуля своё. */
  asked(callsign: string, from: string): void;
  /** Идущий или последний ход сессии начал человек: его сообщение ход взял первым. Host только что поднялся и хода ещё не видел — нет. */
  human(callsign: string): boolean;
  /** Сообщение человека, взятое в идущий ход, — последнее: кто и какими словами. Ход идёт без его сообщения — null. Так сосед узнаёт,
   *  что работа делается по слову человека, и берёт его слова из самого сообщения, а не со слов модели. */
  word(callsign: string): { who: string; words: string } | null;
};
/** Всё входящее от флота — один тег с отправителем и видом. Собирает и разбирает его только этот модуль: вид следует из пути сообщения, а не из текста. */
export const envelope = (from: string, kind: Kind, text: string, attrs: Attrs = {}): string =>
  `<fleet from="${esc(from)}" kind="${kind}"${Object.entries(attrs).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(v as string)}"`).join("")}>\n${text}\n</fleet>`;
const ENVELOPE = /^<fleet ([^>]*)>\n([\s\S]*)\n<\/fleet>\s*$/;
/** Сказанное голосом — тегом: человек слушает ответ, а не читает; heard — на каких словах ответа он её перебил.
 *  Собирает и разбирает тег только этот модуль: лента и история отдают слова человека и пометку voice. */
export const voiceTag = (text: string, voice: Voice): string => `<voice${voice.heard ? ` heard="${esc(voice.heard)}"` : ""}>\n${text}\n</voice>`;
const VOICE = /^<voice(?: heard="([^"]*)")?>\n([\s\S]*)\n<\/voice>\s*$/;

/** Только переписка с людьми: их сообщения, сообщения им, вопросы человеку и ответы на них. */
export function peopleOnly<T extends { type?: string; peer?: { from: string }; message?: { content?: unknown } }>(events: T[]): T[] {
  const asked = new Set<string>();
  return events.filter((m) => {
    if (m.type !== "user" && m.type !== "assistant") return false;
    if (m.peer) return isHuman(m.peer.from);
    if (m.type === "user" && typeof m.message?.content === "string") return true;
    return blocksOf(m).some((b) => {
      if (b.type === "tool_use" && b.name === "AskUserQuestion") return asked.add(b.id ?? ""), true;
      if (b.type === "tool_use" && /reach_send$/.test(b.name ?? "")) return true;
      return b.type === "tool_result" && asked.has(b.tool_use_id ?? "");
    });
  });
}

/** Запись разговора глазами ленты и истории — разобранное: у входящего от флота — отправитель, вид и текст тега; файлы сообщения — полем files,
 *  строки уведомления о них в тексте уже нет. Страница не разбирает ни тег, ни строку. */
function seen<T extends { message?: { content?: unknown } }>(m: T): T {
  const c = m.message?.content;
  const text = typeof c === "string" ? c : Array.isArray(c) && (c[0] as Block | undefined)?.type === "text" ? ((c[0] as Block).text ?? "") : "";
  const said = VOICE.exec(text);
  if (said) {
    const cut = split(said[2]!);
    return { ...m, message: { ...m.message, content: cut?.text ?? said[2]! }, voice: said[1] === undefined ? {} : { heard: unesc(said[1]) }, ...(cut ? { files: cut.files } : {}) };
  }
  const tag = ENVELOPE.exec(text);
  if (!tag) {
    const cut = typeof c === "string" ? split(c) : null;
    return cut ? { ...m, message: { ...m.message, content: cut.text }, files: cut.files } : m;
  }
  const attrs = Object.fromEntries([...tag[1]!.matchAll(/([a-z]+)="([^"]*)"/g)].map((a) => [a[1]!, unesc(a[2]!)]));
  if (!attrs.from || !attrs.kind) return m;
  const cut = split(tag[2]!);
  return { ...m, peer: { ...attrs, text: cut?.text ?? tag[2]! }, ...(cut ? { files: cut.files } : {}) };
}

/** Файлы папки, путь содержит q: в git — без скрытого .gitignore, иначе обход; предел — FILES_MAX, FILES_MS и остановка Host. */
async function files(cwd: string, q: string, signal: AbortSignal, now: () => number): Promise<string[]> {
  const fit = (f: string) => f.toLowerCase().includes(q);
  const listed = await new Promise<string[] | null>((done) =>
    execFile("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd, timeout: FILES_MS, maxBuffer: 1 << 26, signal }, (e, out) => done(e ? null : out.split("\n").filter(Boolean))),
  );
  if (listed) return listed.filter(fit).slice(0, FILES_MAX);
  const until = now() + FILES_MS;
  const found: string[] = [];
  for await (const e of await opendir(cwd, { recursive: true })) {
    if (signal.aborted) throw new Refusal("shutting_down", "обход папки остановлен");
    if (now() > until) throw new Refusal("timeout", `список файлов не собран за ${FILES_MS} мс`);
    if (!e.isFile()) continue;
    const path = relative(cwd, join(e.parentPath, e.name)).split(sep).join("/");
    if (fit(path) && found.push(path) >= FILES_MAX) break;
  }
  return found;
}

export function make(): Module {
  let host: HostApi;
  const viewers = new Map<string, Set<string>>();
  const batches = new Map<string, { events: unknown[]; timer: unknown }>();
  const seqs = new Map<string, number>();
  /** последние события ленты: событие i имеет номер seq − length + i + 1 */
  const recent = new Map<string, unknown[]>();
  /** свои сообщения, которые ход ещё не взял */
  const queued = new Map<string, Queued[]>();
  /** чем занят ход и когда строка об этом уходила в картину */
  const doing = new Map<string, { text: string; at: number }>();
  const compacting = new Set<string>();
  /** работы, которые идут сейчас: событие начала по номеру задачи — в файле разговора их нет, новый зритель получает их при подписке */
  const running = new Map<string, Map<string, unknown>>();
  /** последняя запись разговора, пришедшая от процесса: за ней встаёт итог хода */
  const lastUuid = new Map<string, string>();
  /** текст итога идущего хода */
  const results = new Map<string, string>();
  /** от кого сообщение, которое ход ещё не взял: по нему видно, кто начал ход */
  const senders = new Map<string, string>();
  /** слова сообщений человека, ждущих во вводе, по номеру сообщения; и сообщения человека, взятые в идущий ход, по сессии */
  const spoken = new Map<string, string>();
  const said = new Map<string, Array<{ who: string; words: string }>>();
  /** идущий ход уже взял своё первое сообщение */
  const begun = new Set<string>();
  /** сказанное голосом ждёт первого слова ответа: когда принято и перебил ли человек; model — модель ответа, начатого после него */
  const voiced = new Map<string, { at: number; cut: boolean; model?: string }>();
  /** идущий или последний ход начал человек */
  const led = new Map<string, boolean>();
  const part = (s: SessionApi): Part => s.store<Part>().get() ?? {};
  const merge = (s: SessionApi, p: Part) => s.store<Part>().update((cur) => ({ ...cur, ...p }));
  /** Входящее от флота — во ввод сессии тегом своего вида. Задача родителя, итог своей дочери и весть о своей работе запоминаются: ход, который их возьмёт, откроет задачу родителя. */
  function accept(s: SessionApi, from: string, kind: Kind, text: string, o: { priority?: Priority; ask?: string } = {}): { queued: boolean; uuid: string } {
    const to = s.callsign;
    if (down(s)) throw new Refusal("stopped", `${to}: сессия ${s.state} — запускает session.start`);
    const uuid = randomUUID();
    const body = envelope(from, kind, text, o.ask ? { ask: o.ask } : {});
    if (kind === "task") merge(s, { asker: from });
    if (s.spec.parent && OPENS.has(kind)) merge(s, { opens: [...(part(s).opens ?? []), uuid] });
    return deliver(s, from, text, body, uuid, o.priority ?? "next");
  }

  /** Файлы сообщения — в папку сессии: это дело модуля файлов; ответ — текст сообщения со строкой уведомления о них. */
  function placed(s: SessionApi, text: string, files: FileIn[], ctx: Ctx): Promise<string> {
    const api = host.module<FilesApi>("host-files");
    if (!api) throw new Refusal("no_files", "модуля файлов нет в этом Host");
    return api.attach(s, text, files, ctx.signal);
  }

  /** Сообщение — во ввод процесса и в ленту сразу: процесс свой ввод зрителям не повторяет; номер тот же, что будет у записи разговора.
   *  text — слова отправителя, body — то, что уходит процессу: с тегом входящего и строкой уведомления о файлах. */
  function deliver(s: SessionApi, from: string, text: string, body: string, uuid: string, priority: Priority): { queued: boolean; uuid: string } {
    const to = s.callsign;
    s.input(body, { priority, uuid, from, words: text });
    senders.set(uuid, from);
    if (isHuman(from)) spoken.set(uuid, text);
    push(to, seen({ type: "user", uuid, from, at: host.clock.now(), message: { role: "user", content: body } }));
    lastUuid.set(to, uuid);
    // сессия занята — сообщение ждёт в очереди: его видно зрителям и его можно отменить
    const waits = s.state !== "idle";
    if (waits) {
      queued.set(to, [...(queued.get(to) ?? []), { uuid, from, text, at: host.clock.now() }]);
      status(to, uuid, "queued");
    }
    return { queued: waits, uuid };
  }

  /** Ход взял сообщение: если оно из тех, что открывают задачу родителя, — задача открыта. */
  function took(s: SessionApi, uuid: string): void {
    const { opens = [] } = part(s);
    if (opens.includes(uuid)) merge(s, { opens: opens.filter((x) => x !== uuid), open: true });
  }

  /** Конец хода при открытой задаче: ответ уходит родителю видом result. Фоновой работы не осталось — задача сдана; осталась — открыта дальше,
   *  и итог следующего хода уйдёт родителю, кто бы этот ход ни начал. Родитель остановлен — тот же отказ, что у любого сообщения, и строка журнала. */
  function report(s: SessionApi, text: string): void {
    const parent = s.spec.parent;
    if (!parent || !part(s).open) return;
    const waits = running.get(s.callsign)?.size ?? 0;
    if (!waits) merge(s, { open: false });
    if (!text) return;
    send(s, parent, text, waits > 0);
  }

  /** Итог — родителю. Host останавливается — итог остаётся в хранилище сессии: штатная остановка сохраняет своё, следующий Host дошлёт. */
  function send(s: SessionApi, parent: string, text: string, open: boolean): void {
    const keep = (why: string) => {
      merge(s, { owed: text });
      host.log.info("report_kept", { callsign: s.callsign, to: parent, chars: text.length, why });
    };
    if (host.signal.aborted) return keep("Host останавливается: итог хода уйдёт родителю после запуска");
    host.log.info("report", { callsign: s.callsign, to: parent, chars: text.length, open });
    void host.call(notice, { to: parent, kind: "result", text }, { from: s.callsign }).catch((e: unknown) => {
      if ((e as Refusal).word === "shutting_down") return keep("Host начал останавливаться, пока итог был в пути: уйдёт после запуска");
      host.log.warn("report", { callsign: s.callsign, to: parent, word: (e as Refusal).word ?? "offline", why: `итог хода не дошёл родителю: ${(e as Error).message}` });
    });
  }

  /** Весть родителю о своей дочери: событие, по которому ему решать. Не дошла — строка журнала. */
  function news(s: SessionApi, text: string): void {
    const parent = s.spec.parent;
    if (!parent) return;
    void host.call(notice, { to: parent, kind: "news", text }, { from: s.callsign }).catch((e: unknown) => host.log.warn("news", { callsign: s.callsign, to: parent, why: (e as Error).message }));
  }

  /** Кто дал задачу: последний писавший, иначе открывший. */
  const asker = (s: SessionApi) => part(s).asker ?? s.info.by;
  const ask = questions(() => host, asker, { viewers: (cs) => [...(viewers.get(cs) ?? [])], push: (cs, e) => push(cs, e), news });
  const session = (to: string) => host.session(to)!;

  function flush(cs: string) {
    const b = batches.get(cs);
    if (!b) return;
    batches.delete(cs);
    host.clock.clearTimeout(b.timer);
    const seq = (seqs.get(cs) ?? 0) + b.events.length;
    seqs.set(cs, seq);
    const kept = [...(recent.get(cs) ?? []), ...b.events];
    recent.set(cs, kept.length > RECENT_MAX ? kept.slice(-RECENT_MAX) : kept);
    const to = [...(viewers.get(cs) ?? [])];
    if (to.length) host.emit({ type: "session.events", to, callsign: cs, seq, events: b.events });
  }

  /** Позвать человека, давшего задачу: звать ли на самом деле, решает служба. */
  function reach(s: SessionApi, kind: "done" | "failed", text: string): void {
    const who = asker(s);
    if (!who || !isHuman(who)) return;
    void host
      .call(reachSend, { to: personOf(who)!, title: kind === "done" ? `${s.callsign} закончила` : `${s.callsign}: сбой`, text, callsign: s.callsign, kind })
      .catch((e: unknown) => host.log.warn("reach", { callsign: s.callsign, why: (e as Error).message }));
  }

  /** Конец хода: непрочитанное — людям разговора, кроме тех, кто смотрит сейчас. */
  function turnEnd(s: SessionApi): void {
    const cs = s.callsign;
    const watching = new Set([...(viewers.get(cs) ?? [])].map((a) => personOf(a)));
    const { people = [], unread = [] } = part(s);
    const whole = results.get(cs) ?? "";
    const result = whole.slice(0, RESULT_MAX);
    results.delete(cs);
    // ход без ответа модели (сжатие, очистка, команда): непрочитанного нет, человека не зовём — работу сессия не заканчивала
    if (!s.info.answered) return;
    report(s, whole);
    merge(s, { unread: [...new Set([...unread, ...people.filter((p) => !watching.has(p))])], ...(result ? { result } : {}) });
    reach(s, "done", result);
    // заголовок разговора: строка меняется, только если он сменился
    void s.sdk("getSessionInfo").then(
      (info) => {
        const title = (info as { customTitle?: string; summary?: string } | undefined)?.customTitle ?? (info as { summary?: string } | undefined)?.summary;
        // разговор, начатый командой, заголовка ещё не имеет: «/clear» — не заголовок
        if (title && !(title.startsWith("/") && !title.includes(" ")) && title !== part(s).title && host.session(cs)) {
          merge(s, { title });
          s.sync();
        }
      },
      () => {},
    );
  }

  /** «/model слова»: слова → модели одним правилом договора. Одна — она встаёт в документ; несколько или ни одной — отказ словом, документ прежний. */
  async function setModel(to: string, words: string, ctx: Ctx): Promise<{ model: string }> {
    const api = host.module<AccountsApi>("host-accounts");
    if (!api) throw new Refusal("no_accounts", "модуля аккаунтов нет в этом Host");
    if (!words) throw new Refusal("bad_input", "/model: назовите модель — часть имени, семейство или провайдера");
    const found = findModels(words, await api.offers());
    const names = found.slice(0, MODELS_SHOWN).map((o) => `${o.key}/${o.model}`).join(", ");
    if (!found.length) throw new Refusal("no_model", `/model ${words}: такой модели у провайдеров флота нет`);
    if (found.length > 1) throw new Refusal("many_models", `/model ${words}: подходят ${found.length} — ${names}${found.length > MODELS_SHOWN ? " и другие" : ""}; уточните слова`);
    const { key, model } = found[0]!;
    await host.call(sessionUpdate, { to, patch: { key, model } }, { from: ctx.from, trace: ctx.trace });
    return { model };
  }

  /** Событие в ленту: пачка уходит зрителям через окно. */
  function push(cs: string, event: unknown): void {
    const b = batches.get(cs) ?? batches.set(cs, { events: [], timer: host.clock.setTimeout(() => flush(cs), WINDOW_MS) }).get(cs)!;
    b.events.push(event);
  }

  /** Статус своего сообщения — в ленту; из очереди оно уходит, когда ход его взял или его отменили. */
  function status(cs: string, uuid: string, st: "queued" | "taken" | "cancelled"): void {
    if (st !== "queued") {
      const was = queued.get(cs) ?? [];
      const left = was.filter((q) => q.uuid !== uuid);
      if (left.length === was.length) return;
      queued.set(cs, left);
    }
    push(cs, { type: "message.status", uuid, status: st });
  }

  /** Сообщение SDK → строка сессии: чем занят ход и идёт ли сжатие. Строка меняется не на каждое событие. */
  function track(s: SessionApi, msg: any): void {
    const cs = s.callsign;
    if (msg?.type === "system" && msg.subtype === "status") {
      const on = msg.status === "compacting";
      if (on !== compacting.has(cs)) {
        if (on) compacting.add(cs);
        else compacting.delete(cs);
        s.sync();
      }
    }
    if (msg?.type === "system" && typeof msg.subtype === "string") {
      const runs = running.get(cs) ?? running.set(cs, new Map()).get(cs)!;
      const over = (st: unknown) => !!st && st !== "running" && st !== "pending";
      if (msg.subtype === "task_started" && msg.task_id) runs.set(msg.task_id, msg);
      if (msg.subtype === "task_notification" || (msg.subtype === "task_updated" && over(msg.patch?.status))) runs.delete(msg.task_id);
      if (msg.subtype === "background_tasks_changed") {
        const set = new Set(((msg.tasks ?? []) as Array<{ task_id: string }>).map((x) => x.task_id));
        for (const [id, m] of runs) if ((m as { is_backgrounded?: boolean }).is_backgrounded && !set.has(id)) runs.delete(id);
      }
    }
    if (msg?.type !== "assistant" || msg.parent_tool_use_id) return;
    const tool = blocksOf(msg).find((b) => b.type === "tool_use");
    if (!tool) return;
    const text = doingOf(tool);
    const was = doing.get(cs);
    if (was?.text === text) return;
    const now = host.clock.now();
    // новое дело запоминается всегда, в картину уходит не чаще предела; между ними его унесёт любая другая смена строки
    const fresh = !was || now - was.at >= DOING_GAP_MS;
    doing.set(cs, { text, at: fresh ? now : was!.at });
    if (fresh) s.sync();
  }

  return {
    name: "host-chat",
    api: { asked: (callsign, from) => void merge(session(callsign), { asker: from }), human: (callsign) => led.get(callsign) === true, word: (callsign) => said.get(callsign)?.at(-1) ?? null } satisfies ChatApi,
    start(h) {
      host = h;
    },
    stop() {
      for (const cs of [...batches.keys()]) flush(cs);
    },
    compose: () => ({ promptSuggestions: true }),
    row(s) {
      const { unread = [], result, title } = part(s);
      const busy = s.state === "busy" || s.state === "waiting";
      const now = busy ? doing.get(s.callsign)?.text : undefined;
      return { ask: ask.first(s.callsign), unread, ...(result ? { result } : {}), ...(title ? { title } : {}), ...(now ? { doing: now } : {}), ...(compacting.has(s.callsign) ? { compacting: true } : {}) };
    },
    requests: {
      async message({ to, text, files: attached, priority = "next", voice }: { to: string; text: string; files?: FileIn[]; priority?: Priority; voice?: Voice }, ctx: Ctx) {
        const command = MODEL_COMMAND.exec(text.trim());
        if (command) return setModel(to, (command[1] ?? "").trim(), ctx);
        const s = session(to);
        const from = ctx.from;
        if (down(s)) throw new Refusal("stopped", `${to}: сессия ${s.state} — запускает session.start`);
        // файлы сообщения встают в папку сессии до первой записи: хранилище не ответило — сообщение не принято, строка сессии не меняется.
        // Сессии они приходят строкой уведомления в тексте: путь, размер, хэш — читать ли файл, решает она
        const body = attached?.length ? await placed(s, text, attached, ctx) : text;
        // от сессии или службы — тегом: вид ставит эта машина — отправитель родитель сессии, значит задача; у инструмента поля вида нет
        if (!isHuman(from)) return accept(s, from, s.spec.parent === from ? "task" : "message", body, { priority });
        const person = personOf(from)!;
        // человек пишет без тега
        const { people = [], unread = [] } = part(s);
        merge(s, { people: [...new Set([...people, person])], unread: unread.filter((p) => p !== person), asker: from });
        // сказано голосом — тегом: сессия знает, что ответ слушают; молчание до первого слова ответа уйдёт строкой журнала
        const r = deliver(s, from, text, voice ? voiceTag(body, voice) : body, randomUUID(), priority);
        if (voice) voiced.set(to, { at: host.clock.now(), cut: priority === "now" });
        s.sync();
        return r;
      },

      /** Итог хода дочери, её вопрос и весть: шлёт машина отправителя — вид называет она, а не модель. */
      notice({ to, kind, text, ask: id }: { to: string; kind: "result" | "question" | "news"; text: string; ask?: string }, ctx: Ctx) {
        return accept(session(to), ctx.from, kind, text, { ask: id });
      },

      /** Отмена своего сообщения, пока ход его не взял. */
      async "message.cancel"({ to, uuid }: { to: string; uuid: string }, ctx: Ctx) {
        const s = session(to);
        const mine = (queued.get(to) ?? []).find((q) => q.uuid === uuid);
        if (!mine) return { cancelled: false };
        // отменяет автор: тот же человек с любого своего устройства или та же сессия
        if ((personOf(mine.from) ?? mine.from) !== (personOf(ctx.from) ?? ctx.from)) throw new Refusal("not_owner", `${to}: сообщение ${uuid} отправил ${mine.from} — отменяет он`);
        const r = await s.sdk("cancelAsyncMessage", uuid).catch((e: unknown) => {
          throw new Refusal("sdk_error", `${to}: отмена сообщения — ${(e as Error).message}`);
        });
        if (r === false) return { cancelled: false };
        status(to, uuid, "cancelled");
        return { cancelled: true };
      },

      async "session.history"({ to, before, limit = 50, people }: { to: string; before?: string; limit?: number; people?: boolean }) {
        const s = session(to);
        const said = ((await s.sdk("getSessionMessages", { includeSystemMessages: true })) as Array<{ uuid?: string; type?: string; message?: { content?: unknown } }>).map(seen);
        // итоги ходов встают за записью, после которой ход кончился: в файле разговора их нет
        const ends = part(s).ends ?? [];
        const whole = ends.length ? [...ends.filter((e) => e.after === "").map((e) => e.event as (typeof said)[number]), ...said.flatMap((m) => [m, ...ends.filter((e) => e.after === m.uuid).map((e) => e.event as typeof m)])] : said;
        const all = people ? peopleOnly(whole) : whole;
        const end = before === undefined ? all.length : all.findIndex((m) => m.uuid === before);
        if (end < 0) throw new Refusal("not_found", `session.history: записи ${before} в разговоре нет`);
        const start = Math.max(0, end - limit);
        return { events: all.slice(start, end), more: start > 0, seq: seqs.get(to) ?? 0 };
      },

      async "session.files"({ to, q }: { to: string; q: string }, ctx: Ctx) {
        return { files: await files(session(to).info.cwd, q.toLowerCase(), ctx.signal, () => host.clock.now()) };
      },

      /** Смотреть ленту. after — номер последнего события у зрителя: пропущенное — в ответе; его уже нет в памяти — gap. */
      "session.watch"({ to, after }: { to: string; after?: number }, ctx: Ctx) {
        flush(to);
        (viewers.get(to) ?? viewers.set(to, new Set()).get(to)!).add(ctx.from);
        const seq = seqs.get(to) ?? 0;
        const waiting = queued.get(to) ?? [];
        const base = { seq, ...(waiting.length ? { queued: waiting } : {}) };
        const runs = [...(running.get(to)?.values() ?? [])];
        if (after === undefined) return { ...base, ...(runs.length ? { running: runs } : {}) };
        if (after >= seq) return base;
        const kept = recent.get(to) ?? [];
        const first = seq - kept.length;
        return after < first ? { ...base, gap: true } : { ...base, events: kept.slice(after - first) };
      },

      "session.unwatch"({ to }: { to: string }, ctx: Ctx) {
        viewers.get(to)?.delete(ctx.from);
        return {};
      },

      /** «Прочитано»: пометка снимается у человека на всех его устройствах. */
      "session.read"({ to }: { to: string }, ctx: Ctx) {
        const s = session(to);
        const person = personOf(ctx.from);
        if (!person) throw new Refusal("not_client", "session.read: читает человек");
        const { unread = [], people = [] } = part(s);
        merge(s, { unread: unread.filter((p) => p !== person), people: [...new Set([...people, person])] });
        s.sync();
        return {};
      },

      answer({ to, ask: id, answer, via }: { to: string; ask: string; answer: unknown; via?: "push" }, ctx: Ctx) {
        ask.answer(to, id, answer, ctx.from, via);
        return {};
      },
    },
    frames: {
      /** У зрителя не осталось соединений с машиной: снять его со всех сессий. */
      "watcher.gone"(f: Frame) {
        for (const set of viewers.values()) set.delete(String(f.addr ?? f.from));
      },
    },
    decide: (s, input, opts) => ask.decide(s, input, opts),
    elicit: (s, req, opts) => ask.elicit(s, req, opts),
    on: {
      event(s, msg) {
        const cs = s.callsign;
        if (msg?.type === "result" && typeof msg.result === "string") results.set(cs, msg.result);
        // первое слово ответа, начатого после сказанного голосом: сколько сессия молчала
        const v = voiced.get(cs);
        if (v && msg?.type === "stream_event" && !msg.parent_tool_use_id) {
          const e = msg.event;
          if (e?.type === "message_start") v.model = String(e.message?.model ?? "");
          else if (v.model !== undefined && e?.type === "content_block_delta" && e.delta?.type === "text_delta") {
            voiced.delete(cs);
            host.log.info("voice.turn", { callsign: cs, cut: v.cut, model: v.model, first_ms: host.clock.now() - v.at });
          }
        }
        if ((msg?.type === "assistant" || msg?.type === "user") && typeof msg.uuid === "string" && !msg.parent_tool_use_id) lastUuid.set(cs, msg.uuid);
        if (msg?.type === "result") {
          // итог хода — и в историю: время, шаги, цена, токены
          const after = lastUuid.get(cs);
          if (!msg.uuid) msg = { ...msg, uuid: randomUUID() };
          if (after) merge(s, { ends: [...(part(s).ends ?? []), { after, event: Object.fromEntries(END_FIELDS.filter((f) => msg[f] !== undefined).map((f) => [f, msg[f]])) }].slice(-ENDS_MAX) });
        }
        // беда сессии — строка журнала машины: в файле разговора её нет, в истории она встаёт за последней записью разговора, как итог хода.
        // Host только что поднялся и записей ещё не видел — за той же записью, что последнее сохранённое событие
        if (msg?.type === "log") {
          const ends = part(s).ends ?? [];
          merge(s, { ends: [...ends, { after: lastUuid.get(cs) ?? ends.at(-1)?.after ?? "", event: msg }].slice(-ENDS_MAX) });
        }
        // сброс разговора: /clear говорит об этом сам, словами его называет Host; след отката встаёт в историю за последней оставшейся записью
        if (msg?.type === "conversation_reset") {
          if (!msg.uuid) msg = { ...msg, uuid: randomUUID() };
          if (!msg.text) msg = { ...msg, text: "Разговор очищен" };
          const mark = { type: msg.type, uuid: msg.uuid, text: msg.text, at: host.clock.now() };
          if (typeof msg.after === "string") {
            merge(s, { ends: [...(part(s).ends ?? []), { after: msg.after, event: mark }].slice(-ENDS_MAX) });
            lastUuid.set(cs, msg.after);
            // сообщения, ждавшие хода, ушли вместе с разговором: зритель видит их отменёнными
            for (const q of [...(queued.get(cs) ?? [])]) status(cs, q.uuid, "cancelled");
          } else {
            // разговор новый: прежние итоги ходов не про него; след очистки встаёт первым
            merge(s, { ends: [{ after: "", event: mark }], title: undefined });
            lastUuid.delete(cs);
          }
          recent.set(cs, []);
        }
        // у живого события своего времени нет — время машины: по нему страница считает, сколько идёт работа
        if (msg && typeof msg === "object" && msg.at === undefined && msg.timestamp === undefined) msg = { ...msg, at: host.clock.now() };
        push(cs, msg);
        // ход взял сообщения: процесс называет их номера на ответах модели и на итоге хода
        const taken = (msg as { user_message_uuids?: unknown }).user_message_uuids;
        for (const uuid of Array.isArray(taken) ? (taken as string[]) : msg?.type === "user" && typeof msg.uuid === "string" ? [msg.uuid as string] : []) {
          // первая запись хода говорит, кто его начал: сообщение человека — человек; тикет, команда, итог фоновой работы — нет
          const from = senders.get(uuid) ?? "";
          if (!begun.has(cs)) {
            begun.add(cs);
            led.set(cs, isHuman(from));
            said.set(cs, []);
          }
          // сообщение человека, взятое в ход, — его слово для этого хода: и первое, и пришедшее посреди работы
          if (isHuman(from) && spoken.has(uuid)) said.get(cs)!.push({ who: from, words: spoken.get(uuid)! });
          spoken.delete(uuid);
          senders.delete(uuid);
          status(cs, uuid, "taken");
          took(s, uuid);
        }
        if (msg?.type === "result") {
          begun.delete(cs);
          // ход кончился — слово человека этого хода следующему не достаётся
          said.delete(cs);
        }
        track(s, msg);
      },
      state(s, state: SessionState, was: SessionState) {
        if (state === "starting") ask.reset(s.callsign);
        // сессия поднялась на новом Host: итог, который прежний Host не успел отдать, уходит родителю
        const owed = was === "starting" && (state === "idle" || state === "busy") ? part(s).owed : undefined;
        if (owed && s.spec.parent) {
          merge(s, { owed: undefined });
          send(s, s.spec.parent, owed, !!part(s).open);
        }
        if (state !== "busy" && state !== "waiting") {
          doing.delete(s.callsign);
          compacting.delete(s.callsign);
        }
        // процесса нет — очереди ввода и идущих работ у него тоже нет; принятое и не взятое ушло вместе с ним
        if (state === "stopped" || state === "failed") {
          queued.delete(s.callsign);
          voiced.delete(s.callsign);
          if (part(s).opens?.length || part(s).open) merge(s, { opens: [], open: false });
        }
        if (state === "stopped" || state === "failed" || (state === "starting" && s.info.launch !== "attach")) running.delete(s.callsign);
        if (state === "idle" && (was === "busy" || was === "waiting")) turnEnd(s);
        if (state === "failed") {
          reach(s, "failed", "сессия остановилась со сбоем");
          // о сбое дочери говорит то же место, что зовёт человека
          news(s, `Остановилась со сбоем: ${s.info.error ?? "причина в журнале машины"}. Запустить заново — session_start.`);
        }
      },
      removed(cs) {
        viewers.delete(cs);
        seqs.delete(cs);
        recent.delete(cs);
        queued.delete(cs);
        lastUuid.delete(cs);
        doing.delete(cs);
        compacting.delete(cs);
        running.delete(cs);
        results.delete(cs);
        voiced.delete(cs);
        ask.forget(cs);
      },
    },
  };
}
