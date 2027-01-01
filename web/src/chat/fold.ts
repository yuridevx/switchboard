// Свёртка разговора: события ленты по порядку → строки ленты, карточки инструментов, задачи и состояние хода.
// Вход — записи разговора и живые куски договора (одна форма у любого харнеса) и свои строки страницы; чистая функция: история и живое идут одним шагом,
// шаг на вид события — своя функция. Формы харнеса свёртка не знает: её знает переводчик движка.
import { type Action, type Ask, contextOf, denialOf, type FeedEvent, type FileNote, GIST, gistOf, hiddenBy, isHuman, isRecord, type Live, machineOf, modelName, type Priority, type TalkRecord, visible, type Voice } from "@sb/protocol";
import { duration, hhmm, kilo, num, plural } from "../lib/time.ts";
import { haltSays } from "../lib/names.tsx";
import { askedOf, askOutcome } from "./answers.ts";
import { harnessWord, TASK_END } from "./words.ts";

/** Своя строка страницы: сообщение, которое ещё уходит или не ушло. local — его номер: принятое сессией, оно под ним же придёт от
 *  машины — куском очереди и записью входящего. since — с какого часа оно ждёт, пока проснётся компьютер сессии. */
export type Local = { local: string; text: string; state: "sending" | "waking" | "queued" | "sent" | "lost"; since?: number; why?: string; files?: FileNote[]; voice?: Voice; priority?: Priority };
/** Событие ленты страницы: запись разговора, живой кусок или своя строка. */
export type Event = FeedEvent | Local;
export const isLocal = (e: Event): e is Local => "local" in e;
const isRec = (e: Event): e is TalkRecord => !isLocal(e) && isRecord(e);
/** Номер сообщения, судьба которого этой записью решена: ход его взял либо оно до сессии не дошло. */
export const settledId = (r: TalkRecord): string | undefined => (r.kind === "in" || (r.kind === "mark" && r.what === "dropped") ? r.id : undefined);
type Rec<K extends TalkRecord["kind"]> = Extract<TalkRecord, { kind: K }>;
type Chunk<T extends Live["t"]> = Extract<Live, { t: T }>;

type Input = Record<string, any>;
export type Part = { k: "text"; text: string; live?: boolean } | { k: "think"; text: string; live?: boolean; /** оценка харнеса, сколько токенов размышления уже набрано */ tokens?: number | null } | { k: "tool"; tool: Tool };
export type Row =
  | { k: "me"; key: string; uuid?: string; /** номер записи разговора: у сообщения, которое сессия получила */ seq?: number; /** взято посреди хода: ход начат не им */ mid?: true; text: string; /** файлы, загруженные с сообщением: имя, хэш и размер */ files?: FileNote[]; /** кто написал: устройство человека; своё — без подписи */ from?: string; state?: MeState; /** почему сообщение не ушло */ why?: string; /** сказано голосом; heard — на каких словах ответа человек перебил */ voice?: Voice }
  | { k: "in"; key: string; uuid?: string; seq?: number; mid?: true; via: "session" | "service"; from: string; /** вид входящего от флота: его называет машина; у прежних записей бывает и снятый */ kind?: string; /** поручение, с которым входящее пришло */ ticket?: string; text: string; at: string; /** файлы входящего: имя, хэш, размер */ files?: FileNote[]; /** ждёт в очереди ввода или снято с неё */ state?: "queued" | "cancelled"; /** письмо «к сведению»: ждёт ближайшего хода, своего не начинает */ quiet?: true }
  | { k: "reply"; key: string; parts: Part[]; /** чей ответ — имя модели из записи; у печати его ещё нет */ model?: string; /** номер записи ответа */ seq?: number; /** ответ кончает ход: копия разговора «вместе с ним» — до записи upto; без upto — весь разговор */ end?: { upto?: number } }
  | { k: "cmd"; key: string; name: string; args: string; out?: string }
  | { k: "sys"; key: string; icon: string; text: string; tone?: "wait" | "swap"; retry?: boolean }
  | { k: "line"; key: string; icon?: string; text: string; dim?: string; tone?: string; /** беда сессии — строка журнала машины; n — сколько раз подряд */ log?: boolean; n?: number }
  | { k: "task"; key: string; id: string }
  | { k: "asked"; key: string; ask: Ask; /** ответ и кто его дал; нет — вопроса не дождался умерший процесс */ got?: { qs: ReturnType<typeof askedOf>; who: string }; at: string }
  | { k: "ban"; key: string; tone: "bad" | "wait"; icon?: string; title: string; body?: string; edit?: string }
  | { k: "res"; key: string; bits: string[] }
  | { k: "sum"; key: string; icon?: string; stats: string; text: string };
/** Своё сообщение: sending — уходит; waking — ждёт, пока проснётся компьютер; queued — ждёт в очереди сессии; sent — принято; cancelled — снято с очереди; lost — не ушло. */
export type MeState = "sending" | "waking" | "queued" | "sent" | "cancelled" | "lost";
type Draft<T = Row> = T extends Row ? Omit<T, "key"> & { key?: string } : never;
/** Вызов инструмента: имя у харнеса, род действия и вход в общих полях рода — из записи ответа; at — когда модель его вызвала, время машины, мс. */
export type Tool = { id: string; name?: string; kind?: Action; input?: Input; /** pics — файлы результата: картинки и текст целиком, когда в записи только его начало */ result?: { text: string; pics: FileNote[]; error: boolean }; /** чем кончился вопрос человеку об этом вызове — из отметки ответа; отклонил — why, его причина */ answer?: string; denied?: { why?: string }; /** ход кончился или процесс умер, а итога нет: уже и не будет, если вызов не ушёл в фон */ cut?: true; note?: string; task?: Task; steps: Row[]; at?: number; /** модель субагента из его ответов; читать — agentModel */ model?: string; /** какая модель его вызвала */ caller?: string };
/** Субагенты без своей модели: идут на модели того, кто их вызвал. У остальных её называет описание типа, а его страница не видит. */
const HEIRS = new Set<unknown>([undefined, "general-purpose", "Plan", "fork"]);
/** Модель субагента: из его ответов; до первого ответа — из запроса, а не названа — модель вызвавшего, если субагент её наследует. */
export const agentModel = (t: Tool | undefined): string | undefined => t?.model ?? (typeof t?.input?.model === "string" ? t.input.model : HEIRS.has(t?.input?.subagent_type) ? t?.caller : undefined);
/** Фоновая работа или субагент. started — когда началась на машине, мс: часы страницы началом не бывают. */
export type Task = { id: string; tool?: string; desc: string; agent?: boolean; bg: boolean; summary?: string; last?: string; steps?: number; started?: number; end?: string };
export type Todo = { content: string; activeForm?: string; status: string };
export type View = {
  rows: Row[];
  tools: Record<string, Tool>;
  tasks: Record<string, Task>;
  todos?: Todo[];
  hint: string;
  compacting: boolean;
  thinking: number | null;
  model?: string;
  /** ход открыт: сессия взяла сообщение или ответила, а записи конца хода ещё нет */
  open: boolean;
};

/** Рабочее состояние свёртки: вид и то, что нужно только по ходу. */
type Work = {
  v: View;
  /** место записи, которую сворачиваем сейчас, и сколько строк она уже дала; у живого куска места нет — счётчик n */
  at?: number;
  sub: number;
  n: number;
  /** живая печать потока: основной разговор — "", субагент — номер его вызова */
  typing: Map<string, { row: Extract<Row, { k: "reply" }>; list: Row[] }>;
  /** номера сообщений, о которых говорит запись: их кусок очереди не рисуется */
  taken: Set<string | undefined>;
  /** строки сообщений в очереди ввода по номеру */
  queued: Map<string, Extract<Row, { k: "me" | "in" }>>;
  /** вызовы, у которых итога ещё нет: номер → вызов субагента, под которым он идёт */
  going: Map<string, string | undefined>;
  /** чего сессия ещё не взяла: очередь ввода, а под ней — своё, о котором машина ещё не сказала. Место таких строк — конец ленты, под всем, что уже сказано */
  waiting: Row[];
  mine: Row[];
  /** аккаунт последнего ответа основного разговора */
  account?: string;
  /** ход: вызовы модели в основном разговоре (начало хода не прочитано — NaN: сколько их, лента не знает), контекст по последнему из них, последнее сообщение человека */
  steps: number;
  ctx: number;
  said?: string;
  /** ход, которым прежняя модель пишет суть для новой: его записи ждут конца — в ленту идёт одна строка сути */
  gist?: { turn: TalkRecord[]; row?: Extract<Row, { k: "sum" }> };
  /** последний снятый вопрос и его строка: умирая, харнес сперва снимает вопрос, а потом о нём говорит отметка «gone» — она главнее */
  off?: { id: string; row: Row };
};
/** Прежняя модель ещё пишет суть. */
const writing = (w: Work) => !!w.gist && !w.gist.row;

const NO_STATS = "контекст сжат";

/** Ключ строки — от её записи: страница раньше и дочитанная история не сдвигают раскрытое; у строки живого куска — свой счётчик, у ждущего
 *  сообщения — его номер. */
const push = (w: Work, r: Draft, list: Row[] = w.v.rows): Row => {
  const row = { key: w.at !== undefined ? `${w.at}:${w.sub++}` : `l${++w.n}`, ...r };
  list.push(row);
  return row;
};
const ban = (w: Work, tone: "bad" | "wait", title: string, body?: string, icon?: string, edit?: string) => push(w, { k: "ban", tone, title, ...(body ? { body } : {}), ...(icon ? { icon } : {}), ...(edit ? { edit } : {}) });
const toolOf = (v: View, id: string): Tool => (v.tools[id] ??= { id, steps: [] });
/** Куда идёт строка: шаг субагента — в его карточку, остальное — в ленту. */
const listOf = (v: View, under?: string): Row[] => (under ? toolOf(v, under).steps : v.rows);
const taskIcon = (agent?: boolean) => (agent ? "bot" : "terminal");
const strip = (model: string) => model.replace(/\[.*$/, "");
/** Служба и машина пишут адресом с точки или собаки; остальное — сессия. */
const viaOf = (from: string): "service" | "session" => (/^[.@]/.test(from) ? "service" : "session");

/** Сообщение ленты: от человека — пузырь, от сессии или службы — входящее. */
function message(w: Work, m: { id?: string; from?: string; text: string; at?: number; tag?: Rec<"in">["tag"]; files?: FileNote[]; voice?: Voice; quiet?: true }, state?: "queued" | "cancelled") {
  const files = m.files?.length ? { files: m.files } : {};
  // сообщение из записи разговора несёт её номер; ждущее в очереди — ещё не запись
  const at = !state && w.at !== undefined ? { seq: w.at, ...(w.v.open ? { mid: true as const } : {}) } : {};
  const list = state === "queued" ? w.waiting : w.v.rows, key = state ? { key: `m${m.id}` } : {};
  if (isHuman(m.from) || !m.from) return push(w, { ...key, k: "me", uuid: m.id, ...at, text: m.text, ...files, ...(m.from ? { from: m.from } : {}), ...(m.voice ? { voice: m.voice } : {}), ...(state ? { state } : {}) }, list);
  const ticket = m.tag?.ticket;
  return push(w, { ...key, k: "in", uuid: m.id, ...at, via: viaOf(m.from), from: m.from, ...(m.tag ? { kind: m.tag.kind } : {}), ...(ticket ? { ticket } : {}), text: m.text, at: m.at ? hhmm(m.at) : "", ...files, ...(state ? { state } : {}), ...(m.quiet ? { quiet: true } : {}) }, list);
}

/** Ход просьбы о сути взял чужое сообщение — это обычный ход (gistOf договора): его ответы, которые ждали конца, встают в ленту на свои места. */
function usual(w: Work) {
  const held = writing(w) ? w.gist!.turn : [], { at, sub } = w;
  w.gist = undefined;
  for (const r of held) if (r.kind === "out") (w.at = r.seq), (w.sub = 0), answer(w, r);
  Object.assign(w, { at, sub });
}

function incoming(w: Work, r: Rec<"in">) {
  // входящее субагента — его задача: она видна в карточке вызова
  if (r.under) return void (writing(w) && w.gist!.turn.push(r));
  w.v.hint = "";
  if (r.tag?.kind === GIST) return void ((w.v.open = true), (w.gist = { turn: [r] }));
  usual(w);
  if (r.from) {
    const row = message(w, r);
    w.v.open = true;
    if (row.k === "me") w.said = r.text;
    return;
  }
  // без отправителя — ввод самой машины: команда харнеса или её слова сессии
  if (r.text.startsWith("/")) {
    const [name = "", ...args] = r.text.trim().split(/\s+/);
    return void push(w, { k: "cmd", name, args: args.join(" ") });
  }
  push(w, { k: "in", uuid: r.id, via: "service", from: `@${machineOf(r.session) ?? ""}`, text: r.text, at: hhmm(r.at) });
}

/** Запись ответа встаёт на место живой печати своего потока и снимает напечатанное, которое несёт сама. */
function place(w: Work, key: string, row: Extract<Row, { k: "reply" }>, list: Row[]) {
  const live = w.typing.get(key);
  if (!live) return void list.push(row);
  const kinds = new Set(row.parts.map((p) => p.k));
  live.row.parts = live.row.parts.filter((p) => !kinds.has(p.k));
  const at = live.list.indexOf(live.row);
  if (live.row.parts.length) return void live.list.splice(at, 0, row);
  live.list[at] = row;
  w.typing.delete(key);
}

function answer(w: Work, r: Rec<"out">) {
  const { v } = w;
  v.hint = "";
  v.thinking = null;
  const main = !r.under;
  const said = r.parts.flatMap((p) => (p.t === "text" ? [p.text] : [])).join("\n");
  if (main && writing(w)) return void ((v.open = true), w.gist!.turn.push(r));
  // вывод команды харнеса — его ответ без вызова модели сразу за её строкой
  const last = v.rows.at(-1);
  if (main && !r.model && last?.k === "cmd" && last.out === undefined) return void (last.out = said);
  if (main) {
    if (r.model) {
      if (v.model && strip(v.model) !== strip(r.model)) push(w, { k: "sys", icon: "sparkles", text: `модель: ${modelName(v.model)} → ${modelName(r.model)}` });
      v.model = r.model;
    }
    if (r.account) {
      if (w.account && w.account !== r.account) push(w, { k: "sys", tone: "swap", icon: "arrow-left-right", text: `аккаунт: ${w.account} → ${r.account}` });
      w.account = r.account;
    }
    if (r.usage) {
      w.steps++;
      w.ctx = contextOf(r.usage);
    }
  }
  if (r.under && r.model) toolOf(v, r.under).model ??= r.model;
  const parts: Part[] = [];
  for (const p of r.parts) {
    if (p.t === "text") {
      if (p.text.trim()) parts.push({ k: "text", text: p.text });
    } else if (p.t === "think") {
      const before = parts.at(-1);
      if (before?.k === "think") before.text += p.text;
      else parts.push({ k: "think", text: p.text });
    } else {
      const tool = toolOf(v, p.id);
      Object.assign(tool, { name: p.tool, kind: p.kind, input: p.input, ...(p.kind === "agent" && r.model ? { caller: r.model } : {}) });
      tool.at ??= r.at;
      if (!tool.result) w.going.set(p.id, r.under);
      if (p.kind === "todos" && main) v.todos = (p.input.todos as Todo[]) ?? [];
      parts.push({ k: "tool", tool });
    }
  }
  if (!parts.length) return;
  place(w, r.under ?? "", { k: "reply", key: `${r.seq}:${w.sub++}`, parts, ...(r.model ? { model: r.model } : {}), ...(r.under ? {} : { seq: r.seq }) }, listOf(v, r.under));
  if (main) v.open = true;
}

/** Хода больше нет: у его вызовов без итога итога не будет. Шаг субагента живёт, пока жив сам субагент: он бывает и в фоне. */
function settle(w: Work, over: boolean) {
  const live = ({ task, result, cut }: Tool) => (task ? !task.end : !result && !cut);
  for (const [id, under] of w.going) if (under ? !live(toolOf(w.v, under)) : over) w.v.tools[id].cut = true;
}

function ended(w: Work, r: Rec<"end">) {
  if (r.under) return;
  const { v } = w;
  for (const [id, under] of w.going) if (!under) (v.tools[id].cut = true), w.going.delete(id);
  // печать гаснет: что успело напечататься, остаётся текстом. Субагент, чей вызов уже ответил, ушёл в фон и хода не ждёт: его слова ещё придут записью
  for (const [key, { row }] of w.typing) {
    if (key && v.tools[key]?.result) continue;
    row.parts = row.parts.map((p) => (p.k === "tool" ? p : { ...p, live: false }));
    w.typing.delete(key);
  }
  v.compacting = false;
  v.thinking = null;
  v.open = false;
  // ход кончился — своё сообщение, о котором машина ещё не сказала, ушло в сессию
  for (const m of w.mine) if (m.k === "me" && m.state === "queued") m.state = "sent";
  if (writing(w)) {
    // сути нет, если ход прерван, кончился ошибкой или ничего не сказал: сколько перенесено, скажет отметка смены
    const text = gistOf([...w.gist!.turn, r]);
    if (text) w.gist!.row = push(w, { k: "sum", icon: "arrow-left-right", stats: "суть разговора", text }) as Extract<Row, { k: "sum" }>;
    else if (r.stop === "done") usual(w);
    else w.gist = undefined;
  } else if (r.stop === "done") {
    const steps = w.steps ? `${w.steps} ${plural(w.steps, "шаг", "шага", "шагов")}` : "";
    push(w, { k: "res", bits: ["ход закончен", r.ms ? duration(r.ms) : "", steps, w.ctx ? `${kilo(w.ctx)} в контексте` : ""].filter(Boolean) });
  } else if (r.stop === "interrupted") push(w, { k: "sys", tone: "wait", icon: "square", text: ["прервано", hhmm(r.at), r.halt && haltSays(r.halt)].filter(Boolean).join(" · ") });
  else if (r.stop === "refused") ban(w, "bad", `${v.model ? modelName(v.model) : "Модель"} отказалась отвечать`, r.why, "shield-off", w.said);
  // чем кончился ход с ошибкой, говорит беда сессии — строка журнала машины: своих слов о бедах у страницы нет
  w.steps = 0;
  w.ctx = 0;
  w.said = undefined;
}

/** Сессия на другом харнесе: суть, которую записала прежняя модель, получает подпись, откуда и куда; без сути — сколько записей перенесено. */
function moved(w: Work, was: string, harness: string, carried?: { records: number; of: number }) {
  const way = `${harnessWord(was)} → ${harnessWord(harness)}`, row = w.gist?.row;
  if (row) return void (row.stats = `${way} · ${row.stats}`);
  push(w, { k: "sys", icon: "arrow-left-right", text: !carried ? way : `${way} · ${carried.records < carried.of ? `перенесено ${num(carried.records)} из ${num(carried.of)} записей` : "разговор перенесён целиком"}` });
}

function mark(w: Work, r: Rec<"mark">) {
  const { v } = w;
  if (r.what === "compact") {
    v.compacting = false;
    const stats = `${NO_STATS}${r.size ? ` до ${kilo(r.size)}` : ""}`;
    if (r.text) push(w, { k: "sum", stats, text: r.text });
    else push(w, { k: "sys", icon: "archive", text: stats });
  } else if (r.what === "clear") {
    // всё, что выше, уходит: и живое, у которого места среди записей нет, — беды, снятое с очереди, итоги работ
    v.rows.length = 0;
    v.open = false;
    w.steps = 0;
    push(w, { k: "sys", icon: "rotate-ccw", text: "Разговор очищен" });
    w.gist = undefined;
    // принятое сообщение снято с очереди и до сессии не дошло: что пропало — словами отправителя, его можно отправить снова
  } else if (r.what === "dropped") ban(w, "wait", "Сообщение не дошло до сессии", r.text, "triangle-alert");
  else if (r.what === "open") {
    v.open = false;
    // новый разговор с прошлым другого начинается отметкой: поднятую или перенесённую сессию называет машина (text), без слов — это копия. Место в исходном
    // разговоре записей этого не скрывает
    if (r.from) push(w, r.text ? { k: "sys", icon: "archive", text: r.text } : { k: "sys", icon: "git-branch", text: "Копия разговора" });
    else if (r.upto !== undefined) push(w, { k: "sys", icon: "rotate-ccw", text: r.text || "разговор откачен" });
    else if (r.harness && r.was) moved(w, r.was, r.harness, r.carried);
    else if (r.text) push(w, { k: "sys", icon: "archive", text: r.text });
    w.gist = undefined;
  } else if (r.asked.answer === "gone") {
    const asked = v.tools[r.id];
    if (asked) (asked.cut = true), (asked.answer = undefined);
    if (w.off?.id === r.id) v.rows.splice(v.rows.indexOf(w.off.row), 1);
    push(w, { k: "asked", ask: r.asked.q as Ask, at: hhmm(r.at) });
  } else {
    // итог вопроса человеку: кто ответил и чем; ход снял вопрос — «вопрос снят»
    const q = r.asked?.q as Ask | undefined;
    const o = askOutcome({ kind: q?.kind, by: r.by, answer: r.asked?.answer });
    // номер вопроса — номер вызова: итог встаёт и на его карточку
    const asked = v.tools[r.id];
    if (asked) (asked.answer = o.text), (asked.denied = denialOf(r));
    const qs = q && r.asked?.answer !== "cancelled" ? askedOf(q, r.asked?.answer) : [];
    if (q && qs.length) push(w, { k: "asked", ask: q, got: { qs, who: o.dim.replace(/^ · /, "") }, at: hhmm(r.at) });
    else w.off = { id: r.id, row: push(w, { k: "line", icon: "message-circle-question", text: o.text, ...(o.dim ? { dim: o.dim } : {}) }) };
  }
}

/** Шаг записи разговора: таблица по виду. */
const RECORD: { [K in TalkRecord["kind"]]: (w: Work, r: Rec<K>) => void } = {
  in: incoming,
  out: answer,
  tool: (w, r) => void (w.going.delete(r.id), toolOf(w.v, r.id).result = { text: r.text, pics: [...(r.pics ?? []), ...(r.more ? [r.more] : [])], error: !!r.error }),
  end: ended,
  mark,
};

/** Печать части ответа: растёт, пока не пришла запись ответа своего потока. */
function typing(w: Work, e: Chunk<"delta">) {
  if (!e.under && writing(w)) return void (w.v.open = true);
  const key = e.under ?? "";
  let live = w.typing.get(key);
  if (!live) {
    const list = listOf(w.v, e.under);
    live = { row: push(w, { k: "reply", parts: [] }, list) as Extract<Row, { k: "reply" }>, list };
    w.typing.set(key, live);
    if (!e.under) w.v.open = true;
  }
  const last = live.row.parts.at(-1);
  if (last && last.k === e.part && last.live) last.text += e.text;
  else {
    // часть началась — прежняя кончилась: слова ответа пошли, и о размышлении больше не говорится как об идущем
    if (last && last.k !== "tool") last.live = false;
    live.row.parts.push({ k: e.part, text: e.text, live: true });
  }
  if (!e.under && e.part === "text") w.v.thinking = null;
}

/** Фоновая работа или субагент: начало, ход и конец — один кусок; конец — один раз на работу. */
function task(w: Work, e: Chunk<"task">) {
  const { v } = w;
  let t = v.tasks[e.id];
  if (!t) {
    t = v.tasks[e.id] = { id: e.id, desc: e.title ?? "", bg: false };
    if (!e.call && !e.end) push(w, { k: "task", id: e.id });
  }
  // о работе, начатой сразу в фоне, первый кусок говорит без вызова, вызов называет второй: своя строка в ленте ей больше не нужна
  if (e.call && !t.tool) {
    t.tool = e.call;
    toolOf(v, e.call).task = t;
    const own = v.rows.findIndex((r) => r.k === "task" && r.id === e.id);
    if (own >= 0) v.rows.splice(own, 1);
  }
  if (t.end) return;
  if (e.title) t.desc = e.title;
  if (e.agent !== undefined) t.agent = e.agent;
  if (e.bg !== undefined) t.bg = e.bg;
  t.summary = e.text ?? t.summary;
  t.last = e.last ?? t.last;
  t.steps = e.steps ?? t.steps;
  t.started ??= e.at;
  if (!e.end) return;
  t.end = e.end;
  const words = TASK_END[e.end];
  const at = t.tool ? -1 : v.rows.findIndex((r) => r.k === "task" && r.id === e.id);
  // работы больше нет, итога харнес не назвал — её строка просто уходит
  if (!words) return void (at >= 0 && v.rows.splice(at, 1));
  if (t.tool && !t.bg) return;
  const about = t.desc || e.text;
  const line: Draft = { k: "line", tone: words[1], icon: taskIcon(t.agent), text: words[0], ...(about ? { dim: ` · ${about}` } : {}) };
  if (at >= 0) v.rows[at] = { key: v.rows[at].key, ...line } as Row;
  else push(w, line);
}

/** Сообщение в очереди ввода: ждёт хода — в конце ленты, снято — там, где сняли. Ход его взял — строка стоит на месте записи входящего. */
function queue(w: Work, e: Chunk<"queue">) {
  if (w.taken.has(e.id)) return;
  const row = w.queued.get(e.id);
  if (row) {
    row.state = e.status;
    const at = w.waiting.indexOf(row);
    if (e.status === "cancelled" && at >= 0) w.v.rows.push(...w.waiting.splice(at, 1));
    return;
  }
  if (e.text === undefined) return;
  w.queued.set(e.id, message(w, { ...e, text: e.text }, e.status) as Extract<Row, { k: "me" | "in" }>);
}

/** Слова харнеса о ходе работы: повтор запроса, ответ другой моделью, справка. Незнакомое — от машины другой сборки — не рисуется. */
function note(w: Work, e: Chunk<"note">) {
  if (e.what === "retry") {
    // строка о повторе одна — последняя
    const last = w.v.rows.at(-1);
    if (last?.k === "sys" && last.retry) w.v.rows.pop();
    // ответ идёт заново: напечатанное до обрыва человеку больше не показывают
    const cut = w.typing.get("");
    if (cut) cut.list.splice(cut.list.indexOf(cut.row), 1), w.typing.delete("");
    push(w, { k: "sys", tone: "wait", icon: "refresh-cw", text: e.text, retry: true });
  } else if (e.what === "fallback") ban(w, "wait", e.text, e.body);
  else if (e.what === "info") push(w, { k: "line", text: e.text, icon: "info" });
}

/** Беда сессии — строка журнала машины о ней (warn или error): причина словами машины; без причины — имя строки журнала.
 *  Та же строка подряд — одна, со счётом; строка хода «повтор запроса» между ними счёта не рвёт. */
function trouble(w: Work, e: Chunk<"trouble">) {
  const text = e.why || e.msg;
  const tone = e.level === "error" ? "bad" : "wait";
  const last = w.v.rows.findLast((r) => !(r.k === "sys" && r.retry));
  if (last?.k === "line" && last.log && last.text === text && last.tone === tone) return void (last.dim = ` ×${(last.n = (last.n ?? 1) + 1)}`);
  push(w, { k: "line", tone, icon: "triangle-alert", text, log: true });
}

/** Шаг живого куска: таблица по виду. */
const LIVE: { [T in Live["t"]]: (w: Work, e: Chunk<T>) => void } = {
  delta: typing,
  run(w, e) {
    const tool = w.v.tools[e.id];
    if (tool && e.note) tool.note = e.note;
  },
  task,
  queue,
  status(w, e) {
    if (e.compacting !== undefined) w.v.compacting = e.compacting;
    if (e.thinking !== undefined) w.v.thinking = e.thinking;
  },
  note,
  trouble,
  hint: (w, e) => void (w.v.hint = e.text),
  // режим разрешений сессии показывает её строка в картине флота
  mode: () => {},
};

/** Своя строка страницы: сообщение уходит, принято или не ушло. */
function local(w: Work, e: Local) {
  push(w, { key: `m${e.local}`, k: "me", uuid: e.local, text: e.text, ...(e.files?.length ? { files: e.files } : {}), ...(e.voice ? { voice: e.voice } : {}), state: e.state, ...(e.state === "lost" && e.why ? { why: e.why } : {}) }, w.mine);
}

/** Живое, которое без своих записей ничего не значит: печать, слова о ходе, подсказка ввода. */
export const FLEETING: ReadonlySet<Live["t"]> = new Set<Live["t"]>(["delta", "note", "status", "hint"]);

/** turn — у сессии идёт ход: без него вызов, оставшийся без итога, уже не идёт. */
export function fold(events: readonly Event[], turn = true): View {
  const records = events.filter(isRec);
  // отметки отката и очистки скрывают записи: правило одно на флот — в договоре
  const shown = new Set(visible(records).map((r) => r.seq));
  // с записями уходит и то, что печаталось и говорилось между ними; идущие работы, очередь ввода и беды остаются
  const gone = hiddenBy(records);
  let place = 0;
  const w: Work = {
    v: { rows: [], tools: {}, tasks: {}, hint: "", compacting: false, thinking: null, open: false },
    sub: 0, n: 0, typing: new Map(), queued: new Map(), going: new Map(), waiting: [], mine: [], steps: (records[0]?.seq ?? 1) === 1 ? 0 : NaN, ctx: 0,
    taken: new Set(records.map(settledId)),
  };
  for (const e of events) {
    if (isLocal(e)) (w.at = undefined), local(w, e);
    else if (!isRecord(e)) {
      if (FLEETING.has(e.t) && gone.some(([from, to]) => place >= from && place < to)) continue;
      w.at = undefined;
      (LIVE[e.t] as (w: Work, e: Live) => void)(w, e);
    } else if ((place = e.seq), shown.has(e.seq)) {
      w.at = e.seq;
      w.sub = 0;
      (RECORD[e.kind] as (w: Work, r: TalkRecord) => void)(w, e);
    }
  }
  settle(w, !turn);
  const thought = w.typing.get("")?.row.parts.at(-1);
  if (thought?.k === "think") thought.tokens = w.v.thinking;
  w.v.rows.push(...w.waiting, ...w.mine);
  ends(w.v.rows, records);
  return w.v;
}

/** Лента копии: выше своего разговора — прошлое, из которого он взят: отрезки разговоров-источников, старший первым. Прошлое —
 *  только для чтения: номера записей и сообщений у него чужого разговора, поэтому действий «с этого места» у его строк нет.
 *  Ключ строки несёт номер её разговора: места записей у разных разговоров совпадают. */
export function behind(past: readonly { talk: string; events: readonly Event[] }[], own: View): View {
  if (!past.length) return own;
  const rows = past.flatMap(({ talk, events }) => fold(events, false).rows.map((row): Row => {
    const { uuid: _uuid, seq: _seq, end: _end, ...rest } = row as Row & { uuid?: string; seq?: number; end?: unknown };
    return { ...rest, key: `${talk}:${row.key}` };
  }));
  return { ...own, rows: [...rows, ...own.rows] };
}

/** Какой ответ кончает ход: последний ответ перед следующим сообщением либо последний в ленте. Копия «вместе с ним» берёт разговор
 *  до записи перед следующим входящим — так его режет машина: по началу хода; входящего дальше нет — весь разговор. */
function ends(rows: Row[], records: readonly TalkRecord[]) {
  const ins = records.filter((r) => r.kind === "in" && !r.under).map((r) => r.seq);
  rows.forEach((row, i) => {
    if (row.k !== "reply" || row.seq === undefined || rows[i + 1]?.k === "reply") return;
    const next = ins.find((n) => n > row.seq!);
    row.end = next === undefined ? {} : { upto: next - 1 };
  });
}

/** Список дел: сколько готово из скольких. */
export const todoProgress = (todos: readonly Todo[]) => ({ done: todos.filter((t) => t.status === "completed").length, of: todos.length });
