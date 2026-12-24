// Разговор с сессией: ввод человека и других сессий, файлы для «@», лента зрителям — записи разговора и живые куски, — «прочитано» и вопросы человеку.
// Историю разговора отдаёт служба истории флота; модуль ведёт подписку зрителей, очередь ввода и то, что видно, только пока идёт.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { opendir } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { isBusy, isHuman, isReady, isRecord, isUp, namedModels, NOW_LONG, personOf, reachSend, Refusal, say, secretPut, sessionUpdate, takesMessages, toolLine, wordOf, type Ask, type FeedEvent, type FileIn, type FileNote, type Frame, type Kind, type Live, type Priority, type SessionNow, type SessionState, type Tag, type TalkRecord, type Voice } from "@sb/protocol";
import { type Broken, type Ctx, goes, type HostApi, KILLED, type Module, sealed, type SessionApi } from "../../core/contract.ts";
import { MODEL_MODULE, type ModelApi } from "../model/contract.ts";
import type { FilesApi } from "../files/contract.ts";
import { askWords, questions } from "./ask.ts";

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

/** Раздел сессии: люди разговора, у кого непрочитанное, начало последнего ответа; asker — кто дал задачу. */
type Part = { people?: string[]; unread?: string[]; result?: string; /** текст конца идущего хода: ждёт перехода «свободна»; подмену Host переживает */ ended?: string; asker?: string; /** вопрос человеку: ждёт ответа, а с gone — ждал, когда процесс умер */ asked?: Ask; /** что сессия делает и чего ждёт — её фраза и время записи */ now?: SessionNow };

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Поля тега сверх вида: номер вопроса. */
type Attrs = Omit<Tag, "kind" | "cut">;
/** Всё входящее от флота — процессу сессии одним тегом с отправителем и видом. Собирает его только этот модуль: вид следует из пути сообщения, а не из текста.
 *  В запись разговора идут слова отправителя и поля тега, а не сам тег. */
export const envelope = (from: string, kind: Kind, text: string, attrs: Attrs = {}): string =>
  `<fleet from="${esc(from)}" kind="${kind}"${Object.entries(attrs).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(v)}"`).join("")}>\n${text}\n</fleet>`;
/** Что говорят сессии, которая встала на другом компьютере. */
const MOVED = "Ты перенесена на новую машину, файлы с прежней не переезжали. Код возьми из git: неотправленного там нет. Фоновые команды остановлены.";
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
  for await (const e of await opendir(cwd, { recursive: true })) {
    if (signal.aborted) throw new Refusal("shutting_down", "обход папки остановлен");
    if (now() > until) throw new Refusal("timeout", `список файлов не собран за ${FILES_MS} мс`);
    if (!e.isFile()) continue;
    const path = relative(cwd, join(e.parentPath, e.name)).split(sep).join("/");
    if (fit(path) && found.push(path) >= FILES_MAX) break;
  }
  return found;
}

/** Сообщение соседа прервало ход. Программа модели всякое прерывание называет словом человека: «пользователь велел остановиться и ждать» — и
 *  сессия ждала бы его (23 дек. 2026 — 70 минут). Кто прервал, знает машина. */
const cutBy = (from: string) => `Твой ход прервало это сообщение от ${from}, а не человек: человек тебя не останавливал, и ждать его не нужно. Ответь и продолжай дело. Прерванный вызов мог выполниться частично — проверь, прежде чем повторять.`;

export function make(): Module {
  let host: HostApi;
  const viewers = new Map<string, Set<string>>();
  /** Звать ли подсказку следующей реплики — что сказано процессу. Её вызов поднимает весь разговор после каждого хода, а видит её только тот, кто смотрит. */
  const hinted = new Map<string, boolean>();
  function hints(cs: string): void {
    const s = host.session(cs), on = !!viewers.get(cs)?.size;
    if (!s || !isReady(s.state) || hinted.get(cs) === on) return;
    hinted.set(cs, on);
    void s.sdk("hints", on).catch((e: unknown) => (e as Refusal).word !== "not_supported" && host.log.warn("chat", { callsign: cs, why: `${cs}: подсказка следующей реплики не переключена — ${(e as Error).message}` }));
  }
  const batches = new Map<string, { events: FeedEvent[]; timer: unknown }>();
  /** чем занят ход и когда строка об этом уходила в картину */
  const doing = new Map<string, { text: string; at: number }>();
  const compacting = new Set<string>();
  /** напечатанное, чего в записях ещё нет: разговор, открытый посреди ответа, показывает ответ с начала */
  const typed = new Map<string, Array<Extract<Live, { t: "delta" }>>>();
  const part = (s: SessionApi): Part => s.store<Part>().get() ?? {};
  const merge = (s: SessionApi, p: Part) => s.store<Part>().update((cur) => ({ ...cur, ...p }));
  /** Входящее от флота — во ввод сессии тегом своего вида. Давший задачу запоминается: ему уходят вопросы сессии.
   *  body — текст со строкой уведомления о файлах: он идёт процессу; в запись — слова отправителя и файлы. */
  function accept(s: SessionApi, from: string, kind: Kind, text: string, o: { priority?: Priority; body?: string; ticket?: string; files?: FileNote[]; uuid?: string } = {}): { queued: boolean; uuid: string } {
    const uuid = o.uuid ?? randomUUID();
    const attrs = o.ticket ? { ticket: o.ticket } : {};
    if (kind === "task") merge(s, { asker: from });
    const body = o.body ?? text;
    return deliver(s, from, text, envelope(from, kind, body, attrs), uuid, o.priority ?? "next", { cut: envelope(from, kind, `${cutBy(from)}\n\n${body}`, attrs), tag: { kind, ...attrs }, ...(o.files?.length ? { files: o.files } : {}) });
  }

  /** Файлы сообщения — в папку сессии: это дело модуля файлов; ответ — текст сообщения со строкой уведомления о них и файлы с местом
   *  каждого в папке: в запись разговора они идут с ним. */
  function placed(s: SessionApi, text: string, files: FileIn[], ctx: Ctx): Promise<{ text: string; files: FileNote[] }> {
    const api = host.module<FilesApi>("host-files");
    if (!api) throw new Refusal("no_files", "модуля файлов нет в этом Host");
    return api.attach(s, text, files, ctx.signal);
  }

  /** Сообщение — в очередь ввода сессии: её ведёт ядро — зрителям оно сразу идёт живым куском очереди, записью станет, когда ход его возьмёт, — с тем же номером.
   *  text — слова отправителя, body — то, что уходит процессу: с тегом входящего и строкой уведомления о файлах. */
  function deliver(s: SessionApi, from: string, text: string, body: string, uuid: string, priority: Priority, more: { cut?: string; tag?: Tag; files?: FileNote[]; voice?: Voice } = {}): { queued: boolean; uuid: string } {
    // письмо «к сведению» — вложение: свободной сессии хода не начинает, прерывать ему нечего
    const quiet = priority === "quiet", waits = quiet || s.state !== "idle", { cut, ...rest } = more;
    s.input(body, { ...(quiet ? { attach: "letter" } : { priority, cut }), uuid, from, words: text, ...rest });
    return { queued: waits, uuid };
  }

  /** Отправитель повторил сообщение с его номером: ответ на прежнее до него не дошёл. Ответ тот же, второго сообщения нет. Номер чужого — отказ. */
  function again(s: SessionApi, from: string, uuid?: string): { queued: boolean; uuid: string } | undefined {
    const was = uuid === undefined ? undefined : s.got(uuid);
    if (!was) return undefined;
    if ((personOf(was.from) ?? was.from) !== (personOf(from) ?? from)) throw new Refusal("not_owner", `${s.callsign}: номер ${uuid} уже у сообщения от ${was.from}`);
    return { queued: was.waits && (!!was.quiet || s.state !== "idle"), uuid: uuid! };
  }

  /** Принимает ли сессия сообщение сейчас: повтор прежнего — ответ на прежнее, не работает — отказ. */
  function admit(s: SessionApi, from: string, uuid?: string): { queued: boolean; uuid: string } | undefined {
    const was = again(s, from, uuid);
    if (!was && !takesMessages(s.state)) throw new Refusal("stopped", `${s.callsign}: сессия ${s.state} — запускает session.start`);
    return was;
  }

  /** Слова человека без ключей: ключ — в сейфе проекта сессии, на его месте имя. Сейф не ответил — отказ: слова с ключом в разговор не ложатся. */
  const safe = <T>(s: SessionApi, words: T, trace?: string): Promise<T> =>
    sealed(words, async ({ value, about, name }) => {
      try {
        return (await host.call(secretPut, { values: { [name]: value }, vars: { [name]: "Ключ" }, about: `${about}: из сообщения человека` }, { from: s.callsign, trace })).name;
      } catch (e) {
        const { word = "secrets_failed" } = e as Refusal;
        throw new Refusal(word, `в сообщении ключ, а сейф его не принял — ${say(e)}. Сообщение не отправлено${word === "no_project" ? ": поставьте сессию в проект или уберите ключ" : ""}`);
      }
    });

  /** Кто дал задачу: последний писавший, иначе открывший. */
  const asker = (s: SessionApi) => part(s).asker ?? s.info.by;
  const ask = questions(() => host, asker, { viewers: (cs) => [...(viewers.get(cs) ?? [])], asked: (s, asked) => merge(s, { asked }), answered: (s, m) => s.mark({ what: "answer", ...m }) });
  /** Вопрос умершего процесса: стоит в строке, пока сессия не начала новый ход. */
  const gone = (s: SessionApi) => (part(s).asked?.gone && takesMessages(s.state) ? part(s).asked! : null);
  const session = (to: string) => host.session(to)!;

  function flush(cs: string) {
    const b = batches.get(cs);
    if (!b) return;
    batches.delete(cs);
    host.clock.clearTimeout(b.timer);
    const to = [...(viewers.get(cs) ?? [])];
    if (to.length) host.emit({ type: "session.events", to, callsign: cs, seq: host.session(cs)?.info.seq ?? 0, events: b.events });
  }

  /** Новый процесс узнаёт, что оборвалось, — одним вводом: вложением к сообщению, которое уже ждёт, а не ждёт и сессия продолжает сама — вестью,
   *  которая начинает ход. Не дошедшее названо, а не отдано второй раз: видела ли его модель, неизвестно, а повтор команды хуже потери. */
  function revived(s: SessionApi, b: Broken): void {
    const { why, turn, works, human, lost = [], moved } = b, from = `@${host.machine}`, asked = human === "asked" ? part(s).asked : undefined;
    // человека уже позвали: по уведомлению он находит вопрос в ленте и в строке сессии
    if (asked) {
      s.mark({ what: "answer", id: asked.id, asked: { q: asked, answer: "gone" } });
      merge(s, { asked: { ...asked, gone: true } });
      s.sync();
    }
    const words = [
      moved ? MOVED : `Твой прежний процесс завершился${turn ? " посреди хода" : ""}: ${why}. Разговор цел.${why === KILLED ? " То, что заняло память, не повторяй." : ""}`,
      ...(human === "stopped" ? ["Твой ход велели прервать: сама его не продолжай."] : human === "asked" ? ["Твой ход ждал ответа человека, вопрос снят вместе с процессом: сама ход не продолжай.", ...(asked ? [`Спрашивала ты:\n${askWords(asked)}\nЧеловек видит этот вопрос и отвечает на него сообщением.`] : []), "Ответа в его сообщении нет, а он ещё нужен — спроси снова."]
        : turn ? ["Продолжи с места, где ход оборвался."] : []),
      ...(turn ? ["Последняя команда могла выполниться или ещё идёт, хотя её результата ты не видела. Сначала проверь это; повторяй, только если она не сработала. Проверить нечем, а повтор опасен — не повторяй, спроси."] : []),
      ...(works ? [`Итога фоновых работ прежнего процесса (${works}) не будет: ещё нужны — проверь, идут ли они и что успели, и только потом запускай снова.`] : []),
      ...(lost.length ? ["Эти сообщения отданы прежнему процессу; прочла ли ты их, неизвестно:", ...lost.map((m) => `— ${m.from ?? "без отправителя"}: ${m.text}`)] : []),
    ].join("\n");
    if (goes(b) && !s.info.queue) s.input(envelope(from, "news", words), { uuid: randomUUID(), from, words, tag: { kind: "news", ...(moved === "asked" ? {} : { cut: true as const }) } });
    else s.input(words, { attach: "revived", uuid: randomUUID() });
  }

  /** Сессия закончила — позвать человека, давшего задачу: звать ли на самом деле, решает служба. О сбое сессии зовёт она же, по картине флота. */
  function done(s: SessionApi, text: string): void {
    const who = asker(s);
    if (!who || !isHuman(who)) return;
    void host
      .call(reachSend, { to: personOf(who)!, title: `${s.callsign} закончила`, text, callsign: s.callsign, kind: "done" })
      .catch((e: unknown) => host.log.warn("reach", { callsign: s.callsign, why: (e as Error).message }));
  }

  /** Конец хода: непрочитанное — людям разговора, кроме тех, кто смотрит сейчас. */
  function turnEnd(s: SessionApi): void {
    const cs = s.callsign;
    const watching = new Set([...(viewers.get(cs) ?? [])].map((a) => personOf(a)));
    const { people = [], unread = [], ended } = part(s);
    // ход прерван по просьбе: дела он не кончил, и просивший об этом знает
    if (ended === undefined) return;
    const result = ended.slice(0, RESULT_MAX);
    merge(s, { ended: undefined });
    // ход без ответа модели (сжатие, очистка, команда) и просьба о сути перед сменой модели: непрочитанного нет, человека не зовём —
    // работу сессия не заканчивала
    if (!s.info.answered) return;
    // непрерывный режим: ход кончился отдыхом, а не делом — человека зовёт сама сессия или конец её срока. Слова режима о сроке ещё во вводе —
    // харнес посреди хода их не взял: позовёт следующий ход, который подведёт итог. Побудкой от имени машины пишет только режим; прочие её
    // сообщения (память, сервер инструментов) ответа не заменяют
    const goes = s.spec.persist !== undefined || s.queue().some((q) => q.t === "queue" && q.from === `@${host.machine}` && q.tag?.kind === "wake");
    merge(s, { ...(goes ? {} : { unread: [...new Set([...unread, ...people.filter((p) => !watching.has(p))])] }), result: result || undefined });
    if (!goes) done(s, result);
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
    const found = namedModels(words, await api.offers());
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
  function push(s: SessionApi, event: FeedEvent): void {
    const cs = s.callsign, print = typed.get(cs) ?? typed.set(cs, []).get(cs)!;
    if (isRecord(event)) {
      // ход кончился — кончились и его субагенты; печатает дальше только тот, чья работа идёт
      if (event.kind === "out" || event.kind === "end") typed.set(cs, print.filter((x) => x.under !== event.under && (event.kind === "out" || s.info.tasks.some((t) => t.t === "task" && t.call === x.under))));
    } else if (event.t === "delta") {
      const was = print.findLast((x) => x.under === event.under);
      if (was?.part === event.part) was.text += event.text;
      else print.push({ ...event });
    } else if (event.t === "note" && event.what === "retry") typed.set(cs, print.filter((x) => x.under));
    const b = batches.get(cs) ?? batches.set(cs, { events: [], timer: host.clock.setTimeout(() => flush(cs), WINDOW_MS) }).get(cs)!;
    b.events.push(event);
  }

  /** Ход взял сообщение. Сообщение человека ставит сессии отметку «с человеком» — ключ human её записи: с этого сообщения она его,
   *  пока он не скажет «дальше сама» (отметку снимает сама сессия правкой записи). Сообщения других сессий отметку не трогают. */
  function taken(s: SessionApi, r: Extract<TalkRecord, { kind: "in" }>): void {
    const cs = s.callsign;
    const who = personOf(r.from ?? "") ?? undefined;
    if (who && s.spec.human !== who) void host.call(sessionUpdate, { to: cs, patch: { human: who } }).catch((e: unknown) => host.log.warn("chat", { callsign: cs, why: `отметка «с человеком» не поставлена — ${(e as Error).message}` }));
  }

  /** В идущий ход взято слово человека — сообщение или ответ на вопрос сессии: по записям разговора с места начала хода. */
  const withHuman = (s: SessionApi): boolean => !!s.info.turn && !!s.tail(s.info.turn.since - 1)?.some(wordOf);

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
    doing.set(cs, { text, at: fresh ? now : was.at });
    if (fresh) s.sync();
  }

  return {
    name: "host-chat",
    start(h) {
      host = h;
    },
    stop() {
      for (const cs of [...batches.keys()]) flush(cs);
    },
    // просьба — на запуске; звать ли подсказку, решают зрители (hints)
    compose: () => ({ promptSuggestions: true }),
    // отметка «с человеком» — ключ записи сессии: ставит этот модуль по сообщению человека, снимает сессия (patch { human: null })
    spec: { human() {} },
    row(s) {
      const { unread = [], result, now } = part(s);
      const step = isBusy(s.state) ? doing.get(s.callsign)?.text : undefined;
      return { ask: ask.first(s.callsign) ?? gone(s), unread, ...(result ? { result } : {}), ...(step ? { doing: step } : {}), ...(now ? { now } : {}), ...(compacting.has(s.callsign) ? { compacting: true } : {}) };
    },
    requests: {
      async message({ to, text: said, files: attached, priority = "next", voice, uuid }: { to: string; text: string; files?: FileIn[]; priority?: Priority; voice?: Voice; uuid?: string }, ctx: Ctx) {
        const command = MODEL_COMMAND.exec(said.trim());
        if (command) return setModel(to, (command[1] ?? "").trim(), ctx);
        const s = session(to);
        const from = ctx.from;
        const was = admit(s, from, uuid);
        if (was) return was;
        const text = isHuman(from) ? await safe(s, said, ctx.trace) : said;
        // файлы сообщения встают в папку сессии до первой записи: хранилище не ответило — сообщение не принято, строка сессии не меняется.
        // Сессии они приходят строкой уведомления в тексте: путь, размер, хэш — читать ли файл, решает она
        const { text: body, files } = attached?.length ? await placed(s, text, attached, ctx) : { text, files: undefined };
        // пока вставали файлы или ключ ложился в сейф, повтор мог лечь первым, а сессию — остановить
        const now = attached?.length || text !== said ? admit(s, from, uuid) : undefined;
        if (now) return now;
        // от сессии или службы — тегом: вид ставит эта машина, у инструмента поля вида нет
        if (!isHuman(from)) return accept(s, from, "message", text, { priority, body, files, uuid });
        const person = personOf(from)!;
        // человек пишет без тега
        const { people = [], unread = [] } = part(s);
        merge(s, { people: [...new Set([...people, person])], unread: unread.filter((p) => p !== person), asker: from });
        // сказано голосом — тегом: сессия знает, что ответ слушают
        const r = deliver(s, from, text, voice ? voiceTag(body, voice) : body, uuid ?? randomUUID(), priority, { ...(files ? { files } : {}), ...(voice ? { voice } : {}) });
        s.sync();
        return r;
      },

      /** Задача, ответ на неё и весть: шлёт служба или машина — вид называет она, а не модель. ticket — поручение, с которым они пришли. */
      notice({ to, kind, text, ticket }: { to: string; kind: "task" | "result" | "news"; text: string; ticket?: string }, ctx: Ctx) {
        const s = session(to);
        admit(s, ctx.from);
        return accept(s, ctx.from, kind, text, { ticket });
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
       *  зритель дочитывает историю. Очередь ввода, идущие работы и недописанный ответ — живыми кусками: в записях их нет. */
      "session.watch"({ to, after }: { to: string; after?: number }, ctx: Ctx) {
        const s = session(to);
        // всё, что было до просьбы, зритель берёт из ответа, а не кадром: напечатанное встало бы в ленту дважды
        viewers.get(to)?.delete(ctx.from);
        flush(to);
        (viewers.get(to) ?? viewers.set(to, new Set()).get(to)!).add(ctx.from);
        hints(to);
        const seq = s.info.seq;
        const live: Live[] = [...s.queue(), ...s.info.tasks, ...(typed.get(to) ?? [])];
        const base = { seq, ...(s.info.talk ? { talk: s.info.talk } : {}), ...(live.length ? { live } : {}) };
        if (after === undefined || after >= seq) return base;
        const events = s.tail(after);
        return events ? { ...base, events } : { ...base, gap: true };
      },

      "session.unwatch"({ to }: { to: string }, ctx: Ctx) {
        viewers.get(to)?.delete(ctx.from);
        hints(to);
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
      "session.now"({ to, text }: { to: string; text: string }) {
        const s = session(to);
        const at = host.clock.now();
        merge(s, { now: { text, at } });
        s.sync();
        return { at, ...(text.length > NOW_LONG ? { note: `длинно: ${text.length} знаков — панель работы читает человек, уложись в ${NOW_LONG}` } : {}) };
      },

      /** Сессия кончает ход тем же шагом: кончит его движок. Человек, чьё слово взято в этот ход, ждёт ответа словами. */
      "turn.end"({ to }: { to: string }) {
        const can = session(to).info.turnEnd;
        if (can !== true) throw new Refusal("not_supported", can);
        if (withHuman(session(to))) throw new Refusal("human_waits", "в этом ходе есть слово человека: ответь ему словами");
        return {};
      },

      async answer({ to, ask: id, answer, via }: { to: string; ask: string; answer: unknown; via?: "push" }, ctx: Ctx) {
        if (gone(session(to))?.id === id) throw new Refusal("unknown_question", "процесс сессии перезапустился — ответьте сообщением");
        // ответ ложится отметкой в разговор — слова человека в нём идут тем же путём, что сообщение. Поля формы — не слова сессии: их ждёт сервер
        const own = isHuman(ctx.from) && !ask.fields(to, id);
        ask.answer(to, id, own ? await safe(session(to), answer, ctx.trace) : answer, ctx.from, via);
        return {};
      },
    },
    frames: {
      /** У зрителя не осталось соединений с машиной: снять его со всех сессий. */
      "watcher.gone"(f: Frame) {
        for (const [cs, set] of viewers) if (set.delete(f.from!)) hints(cs);
      },
    },
    decide: (s, input, opts) => ask.decide(s, input, opts),
    elicit: (s, req, opts) => ask.elicit(s, req, opts),
    on: {
      record(s, r) {
        push(s, r);
        if (r.under) return;
        if (r.kind === "in") taken(s, r);
        if (r.kind === "out") track(s, r);
        if (r.kind === "end") merge(s, { ended: r.stop === "interrupted" && r.halt?.why !== "harness" ? undefined : (r.text ?? "") });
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
        push(s, l);
      },
      state(s, state: SessionState, was: SessionState) {
        if (state === "starting") ask.forget(s.callsign);
        if (was === "starting" && isReady(state)) hinted.delete(s.callsign), hints(s.callsign);
        if (state === "busy" && part(s).asked?.gone) merge(s, { asked: undefined }), s.sync();
        if (!isBusy(state)) {
          doing.delete(s.callsign);
          compacting.delete(s.callsign);
        }
        // процесс ушёл, не назвав «свободна»: текст конца его хода ничьим итогом уже не станет
        if ((!isUp(state) || (state === "starting" && s.info.launch !== "attach")) && part(s).ended !== undefined) merge(s, { ended: undefined });
        if (state === "idle" && isBusy(was)) turnEnd(s);
        const { broken, launch } = s.info;
        if (broken && was === "starting" && isReady(state) && launch !== "attach") revived(s, broken);
      },
      removed(cs) {
        viewers.delete(cs);
        hinted.delete(cs);
        doing.delete(cs);
        compacting.delete(cs);
        typed.delete(cs);
        ask.forget(cs);
      },
    },
  };
}
