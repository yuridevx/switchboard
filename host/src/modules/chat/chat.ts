// Разговор с сессией: ввод человека и других сессий, файлы для «@», лента зрителям — записи разговора и живые куски, — «прочитано» и вопросы человеку.
// Историю разговора отдаёт служба истории флота; модуль ведёт подписку зрителей, очередь ввода и то, что видно, только пока идёт.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { opendir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { findModels, kindOf, latestModels, notice, NOW_LONG, personOf, reachSend, Refusal, sessionUpdate, toolLine, type FeedEvent, type FileIn, type Frame, type Kind, type Live, type Priority, type SessionNow, type SessionState, type Tag, type TalkRecord, type Voice } from "@sb/protocol";
import type { Ctx, HostApi, Module, SessionApi } from "../../core/contract.ts";
import { MODEL_MODULE, type ModelApi } from "../model/contract.ts";
import type { FilesApi } from "../files/contract.ts";
import { questions } from "./ask.ts";

/** Окно пачки ленты. */
export const WINDOW_MS = 100;
/** Предел обхода папки для «@». */
const FILES_MS = 5000;
const FILES_MAX = 50;
/** Начало ответа в строке сессии. */
const RESULT_MAX = 240;
/** Строка «чем занят ход» меняется не чаще: шаги идут десятками в минуту, картина флота — не лента. */
export const DOING_GAP_MS = 3000;
const DOING_MAX = 120;
/** «/model слова» сообщением: команда правит документ сессии и в разговор не уходит. */
const MODEL_COMMAND = /^\/model(?:\s+([\s\S]*))?$/;
/** Сколько подходящих моделей называет отказ. */
const MODELS_SHOWN = 12;

/** Раздел сессии: люди разговора, у кого непрочитанное, начало последнего ответа.
 *  opens — номера принятых входящих, которые откроют задачу родителя, когда ход их возьмёт; open — задача родителя открыта: итог хода уходит ему;
 *  owed — итог хода, кончившегося, пока Host останавливался: его дошлёт следующий Host. */
type Part = { people?: string[]; unread?: string[]; result?: string; /** текст конца идущего хода: ждёт перехода «свободна»; подмену Host переживает */ ended?: string; asker?: string; opens?: string[]; open?: boolean; owed?: string; /** что сессия делает и чего ждёт — её фраза и время записи */ now?: SessionNow };
/** Виды входящего, взятие которых открывает задачу родителя: его задача, итог своей дочери, весть о своей работе. */
const OPENS = new Set<Kind>(["task", "result", "news"]);
/** Идущая работа: живые куски о ней, сложенные в один. */
type Running = Extract<Live, { t: "task" }>;

const down = (s: SessionApi) => s.state === "stopped" || s.state === "failed" || s.state === "stopping";
const isHuman = (a: string) => kindOf(a) === "device" || kindOf(a) === "person";

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Поля тега сверх вида: номер вопроса; ключ обращения; номер тикета, имя шага и правило входа. */
export type Attrs = Omit<Tag, "kind">;
/** Что модуль разговора отдаёт соседям этого Host. */
export type ChatApi = {
  /** Задачу сессии callsign дал from: ему пойдут её вопросы — как вопросы дочери идут родителю. Зовёт тот, кто даёт работу не сообщением.
   *  Сессия называется позывным: хранилище сессии у каждого модуля своё. */
  asked(callsign: string, from: string): void;
  /** С сессией работает человек: он ей написал и ещё не сказал «дальше сама» — ключ human её записи. */
  human(callsign: string): boolean;
  /** Сообщение человека, взятое в идущий ход, — последнее: кто и какими словами. Ход идёт без его сообщения — null. Так сосед узнаёт,
   *  что работа делается по слову человека, и берёт его слова из самого сообщения, а не со слов модели. */
  word(callsign: string): { who: string; words: string; id?: string } | null;
};
/** Всё входящее от флота — процессу сессии одним тегом с отправителем и видом. Собирает его только этот модуль: вид следует из пути сообщения, а не из текста.
 *  В запись разговора идут слова отправителя и поля тега, а не сам тег. */
export const envelope = (from: string, kind: Kind, text: string, attrs: Attrs = {}): string =>
  `<fleet from="${esc(from)}" kind="${kind}"${Object.entries(attrs).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(v as string)}"`).join("")}>\n${text}\n</fleet>`;
/** Сказанное голосом — процессу тегом: человек слушает ответ, а не читает; heard — на каких словах ответа он её перебил.
 *  Запись разговора несёт слова человека и пометку voice. */
export const voiceTag = (text: string, voice: Voice): string => `<voice${voice.heard ? ` heard="${esc(voice.heard)}"` : ""}>\n${text}\n</voice>`;
/** Файлы папки, путь содержит q: в git — без скрытого .gitignore, иначе обход; предел — FILES_MAX, FILES_MS и остановка Host. */
async function files(cwd: string, q: string, signal: AbortSignal, now: () => number): Promise<string[]> {
  const fit = (f: string) => f.toLowerCase().includes(q);
  const listed = await new Promise<string[] | null>((done) =>
    execFile("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { cwd, timeout: FILES_MS, maxBuffer: 1 << 26, signal }, (e, out) => done(e ? null : out.split("\n").filter(Boolean))),
  );
  if (listed) return listed.filter(fit).slice(0, FILES_MAX);
  const until = now() + FILES_MS;
  const found: string[] = [];
  // папки сессии нет или она не читается — отказ словом: это вход запроса, а не ошибка модуля
  const entries = await opendir(cwd, { recursive: true }).catch((e: unknown) => {
    throw new Refusal("bad_dir", `папка сессии не читается: ${(e as Error).message}`);
  });
  for await (const e of entries) {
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
  const batches = new Map<string, { events: FeedEvent[]; timer: unknown }>();
  /** чем занят ход и когда строка об этом уходила в картину */
  const doing = new Map<string, { text: string; at: number }>();
  const compacting = new Set<string>();
  /** работы, которые идут сейчас: в записях разговора их нет, новый зритель получает их при подписке */
  const running = new Map<string, Map<string, Running>>();
  /** сказанное голосом ждёт первого слова ответа: номер сообщения, когда принято и перебил ли человек; taken — ход его взял */
  const voiced = new Map<string, { id: string; at: number; cut: boolean; taken?: boolean }>();
  const part = (s: SessionApi): Part => s.store<Part>().get() ?? {};
  const merge = (s: SessionApi, p: Part) => s.store<Part>().update((cur) => ({ ...cur, ...p }));
  /** Входящее от флота — во ввод сессии тегом своего вида. Задача родителя, итог своей дочери и весть о своей работе запоминаются: ход, который их возьмёт, откроет задачу родителя.
   *  body — текст со строкой уведомления о файлах: он идёт процессу; в запись — слова отправителя и файлы. */
  function accept(s: SessionApi, from: string, kind: Kind, text: string, o: { priority?: Priority; ask?: string; body?: string; files?: FileIn[] } = {}): { queued: boolean; uuid: string } {
    const to = s.callsign;
    if (down(s)) throw new Refusal("stopped", `${to}: сессия ${s.state} — запускает session.start`);
    const uuid = randomUUID();
    const attrs = o.ask ? { ask: o.ask } : {};
    if (kind === "task") merge(s, { asker: from });
    if (s.spec.parent && OPENS.has(kind)) merge(s, { opens: [...(part(s).opens ?? []), uuid] });
    return deliver(s, from, text, envelope(from, kind, o.body ?? text, attrs), uuid, o.priority ?? "next", { tag: { kind, ...attrs }, ...(o.files?.length ? { files: o.files } : {}) });
  }

  /** Файлы сообщения — в папку сессии: это дело модуля файлов; ответ — текст сообщения со строкой уведомления о них. */
  function placed(s: SessionApi, text: string, files: FileIn[], ctx: Ctx): Promise<string> {
    const api = host.module<FilesApi>("host-files");
    if (!api) throw new Refusal("no_files", "модуля файлов нет в этом Host");
    return api.attach(s, text, files, ctx.signal);
  }

  /** Сообщение — в очередь ввода сессии: её ведёт ядро — зрителям оно сразу идёт живым куском очереди, записью станет, когда ход его возьмёт, — с тем же номером.
   *  text — слова отправителя, body — то, что уходит процессу: с тегом входящего и строкой уведомления о файлах. */
  function deliver(s: SessionApi, from: string, text: string, body: string, uuid: string, priority: Priority, more: { tag?: Tag; files?: FileIn[]; voice?: Voice } = {}): { queued: boolean; uuid: string } {
    const waits = s.state !== "idle";
    s.input(body, { priority, uuid, from, words: text, ...more });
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
    // счёт идущих работ — у ядра, в записи сессии: у нового Host после подмены он тот же
    const waits = s.info.tasks;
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
  const ask = questions(() => host, asker, { viewers: (cs) => [...(viewers.get(cs) ?? [])], answered: (s, m) => s.mark({ what: "answer", ...m }), news });
  const session = (to: string) => host.session(to)!;

  function flush(cs: string) {
    const b = batches.get(cs);
    if (!b) return;
    batches.delete(cs);
    host.clock.clearTimeout(b.timer);
    const to = [...(viewers.get(cs) ?? [])];
    if (to.length) host.emit({ type: "session.events", to, callsign: cs, seq: host.session(cs)?.info.seq ?? 0, events: b.events });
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
    const { people = [], unread = [], ended: whole = "" } = part(s);
    const result = whole.slice(0, RESULT_MAX);
    if (part(s).ended !== undefined) merge(s, { ended: undefined });
    // ход без ответа модели (сжатие, очистка, команда): непрочитанного нет, человека не зовём — работу сессия не заканчивала
    if (!s.info.answered) return;
    report(s, whole);
    merge(s, { unread: [...new Set([...unread, ...people.filter((p) => !watching.has(p))])], ...(result ? { result } : {}) });
    reach(s, "done", result);
    // заголовок разговора, как его назвал харнес, — в запись сессии: заголовком владеет ядро. Сессию, названную в её документе, харнес не переименовывает;
    // имя снято из документа — заголовок снова отсюда
    if (s.spec.title) return;
    void s.sdk("getSessionInfo").then(
      (info) => {
        const title = (info as { customTitle?: string; summary?: string } | undefined)?.customTitle ?? (info as { summary?: string } | undefined)?.summary;
        // разговор, начатый командой, заголовка ещё не имеет: «/clear» — не заголовок
        if (title && !(title.startsWith("/") && !title.includes(" ")) && host.session(cs)) s.retitle(title);
      },
      () => {},
    );
  }

  /** «/model слова»: слова → модели одним правилом договора. Одна (или последняя версия одного семейства) — она встаёт в документ; несколько или ни одной — отказ словом, документ прежний. */
  async function setModel(to: string, words: string, ctx: Ctx): Promise<{ model: string }> {
    const api = host.module<ModelApi>(MODEL_MODULE);
    if (!api) throw new Refusal("no_accounts", "модуля аккаунтов нет в этом Host");
    if (!words) throw new Refusal("bad_input", "/model: назовите модель — часть имени, семейство или провайдера");
    // слова подошли нескольким версиям одного семейства — встаёт последняя: «/model opus» — последний Opus
    const found = latestModels(findModels(words, await api.offers()));
    const names = found.slice(0, MODELS_SHOWN).map((o) => `${o.key}/${o.model}`).join(", ");
    if (!found.length) throw new Refusal("no_model", `/model ${words}: такой модели у провайдеров флота нет`);
    if (found.length > 1) throw new Refusal("many_models", `/model ${words}: подходят ${found.length} — ${names}${found.length > MODELS_SHOWN ? " и другие" : ""}; уточните слова`);
    const { key, model } = found[0]!;
    // уровень усилия, которого у новой модели нет, снимается тем же правилом, что на странице: иначе машина откажет bad_effort
    const patch = await api.move(host.session(to)?.spec ?? {}, key, model);
    await host.call(sessionUpdate, { to, patch }, { from: ctx.from, trace: ctx.trace });
    return { model };
  }

  /** Событие в ленту — запись или живой кусок: пачка уходит зрителям через окно. */
  function push(cs: string, event: FeedEvent): void {
    const b = batches.get(cs) ?? batches.set(cs, { events: [], timer: host.clock.setTimeout(() => flush(cs), WINDOW_MS) }).get(cs)!;
    b.events.push(event);
  }

  /** Ход взял сообщение. Сообщение человека ставит сессии отметку «с человеком» — ключ human её записи: с этого сообщения она его,
   *  пока он не скажет «дальше сама» (отметку снимает сама сессия правкой записи). Сообщения других сессий отметку не трогают. */
  function taken(s: SessionApi, r: Extract<TalkRecord, { kind: "in" }>): void {
    const cs = s.callsign;
    const id = r.id ?? "";
    const who = isHuman(r.from ?? "") ? (personOf(r.from!) ?? r.from!) : undefined;
    if (who && s.spec.human !== who) void host.call(sessionUpdate, { to: cs, patch: { human: who } }).catch((e: unknown) => host.log.warn("chat", { callsign: cs, why: `отметка «с человеком» не поставлена — ${(e as Error).message}` }));
    const v = voiced.get(cs);
    if (v?.id === id) v.taken = true;
    took(s, id);
  }

  /** С сессией работает человек: отметка её записи. */
  const human = (cs: string): boolean => !!host.session(cs)?.spec.human;

  /** Последнее сообщение человека, взятое идущим ходом, — и первое, и пришедшее посреди работы: из записей разговора с места начала хода. */
  function word(cs: string): { who: string; words: string; id?: string } | null {
    const s = host.session(cs);
    const turn = s?.info.turn;
    if (!turn) return null;
    const r = s.tail(turn.since - 1)?.findLast((x) => x.kind === "in" && !x.under && isHuman(x.from ?? ""));
    return r?.kind === "in" ? { who: r.from!, words: r.text, ...(r.id ? { id: r.id } : {}) } : null;
  }

  /** Ответ модели в основном разговоре → строка сессии: чем занят ход. Строка меняется не на каждый вызов. */
  function track(s: SessionApi, r: Extract<TalkRecord, { kind: "out" }>): void {
    const cs = s.callsign;
    const call = r.parts.findLast((p) => p.t === "call");
    if (call?.t !== "call") return;
    const text = toolLine({ name: call.tool, kind: call.kind, input: call.input }, DOING_MAX);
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
    api: { asked: (callsign, from) => void merge(session(callsign), { asker: from }), human, word } satisfies ChatApi,
    start(h) {
      host = h;
    },
    stop() {
      for (const cs of [...batches.keys()]) flush(cs);
    },
    compose: () => ({ promptSuggestions: true }),
    // отметка «с человеком» — ключ записи сессии: ставит этот модуль по сообщению человека, снимает сессия (patch { human: null })
    spec: { human() {} },
    row(s) {
      const { unread = [], result, now } = part(s);
      const busy = s.state === "busy" || s.state === "waiting";
      const step = busy ? doing.get(s.callsign)?.text : undefined;
      return { ask: ask.first(s.callsign), unread, ...(result ? { result } : {}), ...(step ? { doing: step } : {}), ...(now ? { now } : {}), ...(compacting.has(s.callsign) ? { compacting: true } : {}) };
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
        if (!isHuman(from)) return accept(s, from, s.spec.parent === from ? "task" : "message", text, { priority, body, files: attached });
        const person = personOf(from)!;
        // человек пишет без тега
        const { people = [], unread = [] } = part(s);
        merge(s, { people: [...new Set([...people, person])], unread: unread.filter((p) => p !== person), asker: from });
        // сказано голосом — тегом: сессия знает, что ответ слушают; молчание до первого слова ответа уйдёт строкой журнала
        const r = deliver(s, from, text, voice ? voiceTag(body, voice) : body, randomUUID(), priority, { ...(attached?.length ? { files: attached } : {}), ...(voice ? { voice } : {}) });
        if (voice) voiced.set(to, { id: r.uuid, at: host.clock.now(), cut: priority === "now" });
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
        const mine = s.queue().find((q) => q.t === "queue" && q.id === uuid);
        if (mine?.t !== "queue") return { cancelled: false };
        const author = mine.from ?? "";
        // отменяет автор: тот же человек с любого своего устройства или та же сессия
        if ((personOf(author) ?? author) !== (personOf(ctx.from) ?? ctx.from)) throw new Refusal("not_owner", `${to}: сообщение ${uuid} отправил ${author} — отменяет он`);
        const cancelled = await s.cancel(uuid).catch((e: unknown) => {
          throw new Refusal("sdk_error", `${to}: отмена сообщения — ${(e as Error).message}`);
        });
        return { cancelled };
      },

      async "session.files"({ to, q }: { to: string; q: string }, ctx: Ctx) {
        return { files: await files(session(to).info.cwd, q.toLowerCase(), ctx.signal, () => host.clock.now()) };
      },

      /** Смотреть ленту. after — место последней записи у зрителя: записи после неё — из файла разговора машины; следующей за ней там нет — gap:
       *  зритель дочитывает историю. Очередь ввода и идущие работы — живыми кусками: в записях их нет. */
      "session.watch"({ to, after }: { to: string; after?: number }, ctx: Ctx) {
        const s = session(to);
        flush(to);
        (viewers.get(to) ?? viewers.set(to, new Set()).get(to)!).add(ctx.from);
        const seq = s.info.seq;
        const live: Live[] = [...s.queue(), ...(running.get(to)?.values() ?? [])];
        const base = { seq, ...(live.length ? { live } : {}) };
        if (after === undefined || after >= seq) return base;
        const events = s.tail(after);
        return events ? { ...base, events } : { ...base, gap: true };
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

      /** Фраза «сейчас»: что сессия делает и чего ждёт. Пишет сама сессия; лежит в её разделе хранилища и уходит вместе с ней. */
      "session.now"({ to, text }: { to: string; text: string }, ctx: Ctx) {
        const s = session(to);
        if (ctx.from !== to) throw new Refusal("not_owner", `${to}: фразу «сейчас» пишет сама сессия — to: свой позывной`);
        const at = host.clock.now();
        merge(s, { now: { text, at } });
        s.sync();
        return { at, ...(text.length > NOW_LONG ? { note: `длинно: ${text.length} знаков — панель работы читает человек, уложись в ${NOW_LONG}` } : {}) };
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
      record(s, r) {
        const cs = s.callsign;
        push(cs, r);
        if (r.under) return;
        if (r.kind === "in") taken(s, r);
        if (r.kind === "out") track(s, r);
        if (r.kind === "end") merge(s, { ended: r.text ?? "" });
      },
      live(s, l) {
        const cs = s.callsign;
        // режим разрешений — дело ядра: зрителю его несёт строка сессии
        if (l.t === "mode") return;
        if (l.t === "status" && l.compacting !== undefined && l.compacting !== compacting.has(cs)) {
          if (l.compacting) compacting.add(cs);
          else compacting.delete(cs);
          s.sync();
        }
        if (l.t === "task") {
          const runs = running.get(cs) ?? running.set(cs, new Map()).get(cs)!;
          if (l.end) runs.delete(l.id);
          else runs.set(l.id, { ...runs.get(l.id), ...l });
        }
        // первое слово ответа после сказанного голосом: сколько сессия молчала
        const v = voiced.get(cs);
        if (v?.taken && l.t === "delta" && l.part === "text" && !l.under) {
          voiced.delete(cs);
          host.log.info("voice.turn", { callsign: cs, cut: v.cut, model: s.spec.model, first_ms: host.clock.now() - v.at });
        }
        push(cs, l);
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
        // процесса нет — идущих работ у него тоже нет; принятое и не взятое ушло вместе с ним
        if (state === "stopped" || state === "failed") {
          voiced.delete(s.callsign);
          if (part(s).opens?.length || part(s).open) merge(s, { opens: [], open: false });
        }
        if (state === "stopped" || state === "failed" || (state === "starting" && s.info.launch !== "attach")) {
          running.delete(s.callsign);
          // процесс ушёл, не назвав «свободна»: текст конца его хода ничьим итогом уже не станет
          if (part(s).ended !== undefined) merge(s, { ended: undefined });
        }
        if (state === "idle" && (was === "busy" || was === "waiting")) turnEnd(s);
        if (state === "failed") {
          reach(s, "failed", "сессия остановилась со сбоем");
          // о сбое дочери говорит то же место, что зовёт человека
          news(s, `Остановилась со сбоем: ${s.info.error ?? "причина в журнале машины"}. Запустить заново — session_start.`);
        }
      },
      removed(cs) {
        viewers.delete(cs);
        doing.delete(cs);
        compacting.delete(cs);
        running.delete(cs);
        voiced.delete(cs);
        ask.forget(cs);
      },
    },
  };
}
