// Хранилище Host: один файл встроенной базы store/host.db. Строка на «хозяин × сессия»: правка одной сессии пишет одну строку.
// Пишет в базу только этот Host: замок берётся записью на старте и держится до выхода — второй Host на той же папке данных не стартует.
// Папка базы — только её: чтение файла базы самим процессом Host (запросом файла у модуля) сняло бы замок на Linux. Состояние живого Host
// читают копией базы вместе с её журналом записи (host.db и host.db-wal), снятой отдельным процессом — командой на машине.
// Синхронизация обычная (synchronous = normal): падение Host база переживает целиком; при отключении питания могут пропасть последние записи —
// процессы сессий тогда тоже мертвы. Синхронизация каждой записи стоит 5 мс и держала бы весь Host.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync, type StatementSync } from "node:sqlite";
import type { EngineRecord, Halt, SessionState, Spec, SpecEdit } from "@sb/protocol";
import type { Broken } from "./broken.ts";
import type { Store } from "./contract.ts";

/** Прежний разговор харнеса сессии: key — провайдер, чей движок его вёл; seq — место разговора флота, до которого дошла его память; ran — папка,
 *  где он работал последним; laid — исходный разговор убранной копии, который положила из архива сама машина. */
export type Old = { id: string; key?: string; seq?: number; ran?: string; laid?: true };

/** Запись сессии у ядра: с неё начинает новый Host. fork — разговор, от которого пошла копия, пока своего файла нет. */
export type CoreRecord = {
  /** постоянный номер сессии: ключ её строк в базе; позывной — поле записи */
  serial: string;
  callsign: string;
  spec: Spec;
  /** папка на диске: spec.cwd глазами машины */
  cwd: string;
  sessionId: string;
  /** папка, где этот разговор харнеса работал последним: ставит готовый процесс */
  ran?: string;
  /** откат: запись, до которой включительно разговор читается при запуске (resumeSessionAt); снимается первым ответом после отката */
  upto?: string;
  /** память харнеса подменена возвратом к точке, и разговор с тех пор дальше не пошёл */
  replaced?: true;
  sdk: string;
  /** желаемое «остановлена»; нет ни его, ни remove — желаемое «работает» */
  stopped: boolean;
  /** открыта остановленной, и процесса у неё ещё не было; снимает первый запуск */
  fresh?: true;
  /** последнее наблюдение состояния: у процесса, пережившего подмену Host, состояние называет он сам */
  state?: SessionState;
  by: string;
  /** постоянный номер открывшей сессии; открыл человек — нет */
  openerSerial?: string;
  since: number;
  last?: number;
  fork?: string;
  /** копия: чей разговор скопирован. Его память нужна копии, пока она жива: Codex хранит копию ссылкой на исходный, Claude Code — ссылками на
   *  файлы вывода исходного (опыт 22 дек. 2026) */
  base?: string;
  /** исходный разговор копии положила на диск сама машина, из точки архива: он нужен только копиям и уходит с последней из них */
  laid?: true;
  /** прежние разговоры харнеса этой сессии — до очистки, отката новым номером и перевода. Уходят вместе с ней; вернулся
   *  прежний харнес — продолжает последний свой, и отсюда тот уходит */
  old?: Old[];
  /** место памяти нынешнего разговора харнеса, когда она дошла не до конца: после какой записи разговора флота нужен вид (0 — с начала) и до
   *  какой включительно (upto — её ставит откат: его отметка ляжет после запуска). msg — сообщение, с которым ход вид взял: память полна,
   *  и место нужно только откату к этому сообщению */
  view?: { after: number; upto?: number; msg?: string };
  /** отметка «открыт историей», которая ждёт готовности нового процесса: смена, которая не встала, следа в разговоре не оставляет */
  open?: { was?: string; by: string; carried?: { records: number; of: number } };
  /** идёт служебный ход: Host попросил модель записать суть разговора, и чужого сообщения этот ход не взял */
  service?: true;
  /** процесс занят приказом Host — сжать, очистить: хода при этом может не быть */
  ordered?: true;
  error?: string;
  /** заголовок сессии, не названной в документе: начало первой задачи, потом — как разговор назвал харнес. Названная в документе
   *  своё имя держит там (spec.title), и здесь его копии нет */
  title?: string;
  /** отпечаток набора, с которым поднят процесс: вклады модулей, которые процессу на ходу не сменить; версия движка — sdk. Новый Host
   *  подключился к пережившему процессу, а собрал бы другой набор — процесс работает на прежнем, в waits стоит, что ждёт нового */
  applied?: string;
  /** что ждёт нового процесса после подмены Host: «build» — набор запуска новой сборки, «sdk» — версия движка. Пишет сверка при
   *  подключении к пережившему процессу, стирает запуск нового процесса. В строке сессии — в поле later */
  waits?: string[];
  /** желаемое «убрать»: кто просил. Процесс снимается, запись уходит; Host упал посреди — старт доводит */
  remove?: string;
  /** операция «после хода» — одна: старшая вытесняет младшую */
  after?: After;
  /** идущий ход: кто начал (отправитель первого взятого сообщения) и место записи разговора, с которой идут взятые им входящие.
   *  Ставится, когда ход взял сообщение; снимается концом хода и уходом процесса без конца хода */
  turn?: { from?: string; since: number; /** ход велено прервать: кем и почему */ stopped?: Halt; /** в этом ходе разговор не сжался: не помещается в окно (Step.unfit) */ unfit?: string };
  /** ходов подряд, которые кончились сбоем, потому что разговор не помещается в окно и не сжимается. Снимают ход без сбоя и новый разговор харнеса */
  unfit?: number;
  /** прервать велели раньше, чем ход назван в записи, — до первого ответа модели. Снимается концом хода и новым процессом */
  early?: Halt;
  /** остановлена или останавливается: кем и почему. Запуск снимает */
  halt?: Halt;
  /** оборвано не по просьбе. Новому процессу об этом говорится один раз; снимается концом хода, остановкой и сбоем */
  broken?: Broken;
  /** в идущем или последнем ходе модель ответила. В записи — подмену Host переживает: конец хода, пришедший новому Host, остаётся отвеченным */
  answered?: true;
  /** идущие работы процесса — агенты и команды, в том числе фоновые: ход кончается раньше них, операция «после хода» ждёт и их. В записи — рядом с ходом:
   *  после подмены Host ждущая просьба не сработает на первом «свободна» при живых агентах. Снимается концом агента и уходом процесса */
  tasks?: string[];
  /** разговор флота, который сессия ведёт, и место его последней записи: по ним пишется история разговора. Номер свой, не номер разговора харнеса:
   *  очистка и смена харнеса разговор флота не меняют; у копии он новый */
  talk?: string;
  seq?: number;
};

/** Операция, отложенная до конца хода: убрать сессию, сменить харнес, папку или то и другое (patch — правка документа, которая их меняет),
 *  перезапустить процесс. at — когда поставлена: от него считается предел ожидания; by — кто просил; keys — ключи документа, чья правка
 *  вступит в силу этой операцией: они стоят в строке сессии. */
export type After = { op: "remove" | "move" | "restart"; at: number; by?: string; patch?: SpecEdit; trace?: string; /** ход прежней модели, который правка уже попросила перед собой: сжатие разговора или его суть; второй раз не просит */ prior?: "compact" | "gist"; /** у перевода: до него или при нём просили перезапуск — он идёт следом за переводом */ restart?: { by?: string } };

/** Принятый ввод — строка базы на сообщение, целиком: очередь ввода сессии живёт здесь, и новый Host начинает с неё.
 *  content и opts — то, что уйдёт процессу: содержимое как есть и поля срочности; строке без содержимого отдавать нечего.
 *  rec — запись разговора, которой сообщение станет, когда ход его возьмёт: с ней оно видно зрителю в очереди.
 *  cmd — команда Host самому харнесу: «ход взял» на неё не приходит, строка снимается в момент отдачи.
 *  cut — сообщение прервало ход: какой по счёту и что уйдёт процессу вместо content, если прервало его только оно.
 *  given — отметка «отдаётся»: запуск держателя и номер строки ввода, которой сообщение ему уходит; пишется до отправки.
 *  Вложение — строка с opts.attach (его имя): ни rec, ни cmd у него нет. letter — запись письма «к сведению»: вложения, которое, как и сообщение,
 *  видно в очереди и становится записью разговора. carry — вложения, которые уходят с этим сообщением: их строки слиты в него
 *  в момент отдачи и дальше живут его судьбой; сообщение снято, не дойдя до хода, — они снова строки очереди. */
export type Waiting = { at: number; rec?: EngineRecord; letter?: EngineRecord; content?: unknown; opts?: Record<string, unknown>; cmd?: true; cut?: { turn: number; content: string }; given?: { start: number; seq: number }; carry?: Carried[] };
export type Carried = { id: string; at: number; name: string; text: string; letter?: EngineRecord };
/** Вложение, которое ушло с сообщением, — снова своей строкой очереди. */
export const uncarried = ({ at, name, text, letter }: Carried): Waiting => ({ at, content: text, opts: { attach: name }, ...(letter ? { letter } : {}) });
/** Запись разговора, которой строка очереди станет: сообщение или письмо. */
export const recordOf = (w: Waiting | undefined): EngineRecord | undefined => w?.rec ?? w?.letter;

/** Указатель записи разговора: где её строка лежит в файле дня. Место и длина — в байтах, без перевода строки; msg — номер сообщения у входящего;
 *  src — источник записи одной строкой (srcKey): по нему запись куска, пришедшего повторно, находится и второй раз не пишется. */
export type TalkPtr = { talk: string; seq: number; file: string; pos: number; len: number; msg?: string; src?: string };
/** Источник записи разговора ключом индекса: старт держателя, номер куска вывода и номер записи внутри куска. */
export const srcKey = (s: { start: number; seq: number; i: number }): string => `${s.start}:${s.seq}:${s.i}`;

/** Курсор вывода держателя у сессии — строка базы, одна на сессию: start — старт держателя, чьи куски читаются; seen — последний обработанный
 *  кусок. Обработан ли кусок, решает только он: кусок после него приходит снова. Той же операцией базы, что двигает курсор, ложится всё,
 *  что кусок породил.
 *  said — ответы на запросы программы, чей кусок ещё не обработан: номер куска запроса → номер строки ввода, которой ушёл ответ. */
export type Cursor = { start: number; seen: number; said?: Record<string, number> };
/** Хозяин строк курсора и памяти движка в разделах базы — ядро. Память движка — своей строкой: она пишется, только когда изменилась,
 *  а курсор — на каждом куске; start — держатель, к кускам которого она относится. */
export const CURSOR = "core.cursor", KEEP = "core.keep";
/** Часть памяти движка — строкой с этим началом имени. */
export const PART = `${KEEP}/`;
/** Убранная сессия, чья память ещё на диске, — строка своей таблицы: строки сессии, из них дописывается последняя точка, и разговоры харнесов,
 *  чьи файлы ещё лежат, — от нынешнего к первому. Разговоров не осталось — нет и записи. later — после неё убрали другую сессию с тем же
 *  именем: по имени поднимают ту. */
export type RemovedRow = { later?: true; session: CoreRecord; section: Record<string, unknown>; input: Array<[string, Waiting]>; talks: Old[] };
/** Раздел ядра на машину: сессии своего имени машина забрала — база этого компьютера больше не «новая», сколько бы сессий в ней ни было. */
export const SEATED = "core.seated";
export type Kept = { start: number; keep: unknown };

/** Версия схемы базы: другая — Host не стартует, базу переносит агент. */
const SCHEMA = 1;
/** Раздел модуля на машину — строка с пустым номером сессии. */
const MACHINE = "";

/** Хранилище не годится для старта: причина словами. */
export class StoreError extends Error {}

export class Disk {
  private db: DatabaseSync;
  private q: Record<"get" | "put" | "del" | "getGone" | "putGone" | "delGone" | "allGone" | "recs" | "putRec" | "delRec" | "delSections" | "delParts" | "sections" | "inputs" | "putInput" | "delInput" | "delInputs" | "putPtr" | "ptr" | "ptrs" | "ptrMsg" | "ptrSrc" | "ptrLast" | "delPtrs" | "files" | "putFile" | "delFile", StatementSync>;

  /** идёт операция tx */
  private inTx = false;

  constructor(dir: string) {
    mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(join(dir, "host.db"));
    try {
      this.db.exec("pragma busy_timeout = 0; pragma locking_mode = exclusive; pragma journal_mode = wal; pragma synchronous = normal");
      // замок — сейчас, записью: до связи с флотом и до держателей
      this.db.exec("begin immediate; create table if not exists lock (at integer); commit");
      // замок наш; дальше короткое ожидание — на случай антивируса Windows, который на миг берёт файл
      this.db.exec("pragma busy_timeout = 2000");
      const { user_version: version } = this.db.prepare("pragma user_version").get() as { user_version: number };
      if (version !== 0 && version !== SCHEMA) throw new StoreError(`база ${join(dir, "host.db")}: схема ${version}, этому Host нужна ${SCHEMA}`);
      this.db.exec(`
        create table if not exists session (serial text primary key, callsign text not null unique, rec text not null) without rowid;
        create table if not exists section (owner text not null, serial text not null, value text not null, primary key (owner, serial)) without rowid;
        create table if not exists input (serial text not null, id text not null, n integer not null, value text not null, primary key (serial, id)) without rowid;
        create table if not exists removed (serial text primary key, n integer not null, value text not null) without rowid;
        create table if not exists talk (talk text not null, seq integer not null, file text not null, pos integer not null, len integer not null, msg text, src text, primary key (talk, seq)) without rowid;
        create index if not exists talk_msg on talk (talk, msg) where msg is not null;
        create index if not exists talk_src on talk (src) where src is not null;
        create table if not exists talk_file (file text primary key, size integer not null) without rowid;
        pragma user_version = ${SCHEMA}`);
    } catch (e) {
      this.db.close();
      // замок держит другой процесс
      if ((e as { errcode?: number }).errcode === 5 || /locked|busy/i.test((e as Error).message)) throw new StoreError(`база ${join(dir, "host.db")} занята другим Host: на папку данных — один Host`);
      throw e;
    }
    this.q = {
      get: this.db.prepare("select value from section where owner = ? and serial = ?"),
      put: this.db.prepare("insert into section (owner, serial, value) values (?, ?, ?) on conflict do update set value = excluded.value"),
      del: this.db.prepare("delete from section where owner = ? and serial = ?"),
      getGone: this.db.prepare("select value from removed where serial = ?"),
      putGone: this.db.prepare("insert into removed (serial, n, value) values (?, (select coalesce(max(n), 0) + 1 from removed), ?) on conflict do update set value = excluded.value"),
      delGone: this.db.prepare("delete from removed where serial = ?"),
      allGone: this.db.prepare("select value from removed order by n"),
      recs: this.db.prepare("select rec from session order by callsign"),
      putRec: this.db.prepare("insert into session (serial, callsign, rec) values (?, ?, ?) on conflict (serial) do update set callsign = excluded.callsign, rec = excluded.rec"),
      delRec: this.db.prepare("delete from session where serial = ?"),
      delSections: this.db.prepare("delete from section where serial = ?"),
      delParts: this.db.prepare("delete from section where serial = ? and owner like ? || '%'"),
      sections: this.db.prepare("select owner, value from section where serial = ? order by owner"),
      inputs: this.db.prepare("select id, value from input where serial = ? order by n"),
      putInput: this.db.prepare("insert into input (serial, id, n, value) values (?, ?, (select coalesce(max(n), 0) + 1 from input where serial = ?), ?) on conflict do update set value = excluded.value"),
      delInput: this.db.prepare("delete from input where serial = ? and id = ?"),
      delInputs: this.db.prepare("delete from input where serial = ?"),
      putPtr: this.db.prepare("insert or replace into talk (talk, seq, file, pos, len, msg, src) values (?, ?, ?, ?, ?, ?, ?)"),
      ptr: this.db.prepare("select talk, seq, file, pos, len from talk where talk = ? and seq = ?"),
      ptrs: this.db.prepare("select talk, seq, file, pos, len from talk where talk = ? and seq > ? order by seq"),
      ptrMsg: this.db.prepare("select talk, seq, file, pos, len from talk where talk = ? and msg = ?"),
      ptrSrc: this.db.prepare("select talk, seq, file, pos, len from talk where src = ? and talk = ?"),
      ptrLast: this.db.prepare("select max(seq) as seq from talk where talk = ?"),
      delPtrs: this.db.prepare("delete from talk where file = ?"),
      files: this.db.prepare("select file, size from talk_file"),
      putFile: this.db.prepare("insert into talk_file (file, size) values (?, ?) on conflict do update set size = excluded.size"),
      delFile: this.db.prepare("delete from talk_file where file = ?"),
    };
  }

  /** Раздел модуля: машины или сессии с номером serial. */
  section<T>(owner: string, serial: string = MACHINE): Store<T> {
    return this.cell(() => this.q.get.get(owner, serial), (text) => this.q.put.run(owner, serial, text), () => this.q.del.run(owner, serial));
  }

  /** Запись убранной сессии. */
  removed(serial: string): Store<RemovedRow> {
    return this.cell(() => this.q.getGone.get(serial), (text) => this.q.putGone.run(serial, text), () => this.q.delGone.run(serial));
  }

  /** Все записи убранных сессий, первыми — убранные раньше. */
  removedAll(): RemovedRow[] {
    return (this.q.allGone.all() as Array<{ value: string }>).map((r) => JSON.parse(r.value) as RemovedRow);
  }

  /** Одно значение базы. Прочтённое — таким, каким его прочтёт следующий Host. */
  private cell<T>(read: () => unknown, put: (text: string) => unknown, del: () => unknown): Store<T> {
    const get = () => {
      const row = read() as { value: string } | undefined;
      return row ? (JSON.parse(row.value) as T) : undefined;
    };
    const set = (value: T | undefined) => {
      const text = value === undefined ? undefined : JSON.stringify(value);
      if (text === undefined) del();
      else put(text);
    };
    return {
      get,
      set,
      update(fn) {
        set(fn(get()));
        return get();
      },
    };
  }

  /** Принятый ввод сессии по порядку приёма: номер сообщения и строка. */
  inputs(serial: string): Array<[string, Waiting]> {
    return (this.q.inputs.all(serial) as Array<{ id: string; value: string }>).map((r) => [r.id, JSON.parse(r.value) as Waiting]);
  }

  /** Разделы сессии у всех хозяев. */
  sections(serial: string): Record<string, unknown> {
    return Object.fromEntries((this.q.sections.all(serial) as Array<{ owner: string; value: string }>).map((r) => [r.owner, JSON.parse(r.value)]));
  }

  /** Памяти движка у сессии больше нет: ни её самой, ни частей. */
  dropKept(serial: string): void {
    this.q.delParts.run(serial, KEEP);
  }

  putInput(serial: string, id: string, w: Waiting): void {
    this.q.putInput.run(serial, id, serial, JSON.stringify(w));
  }

  dropInput(serial: string, id: string): void {
    this.q.delInput.run(serial, id);
  }

  /** Несколько записей базы одной операцией: все или ни одной. Операция внутри операции — её часть: ложится вместе с внешней. */
  tx(fn: () => void): void {
    if (this.inTx) return fn();
    this.inTx = true;
    this.db.exec("begin");
    try {
      fn();
      this.db.exec("commit");
    } catch (e) {
      this.db.exec("rollback");
      throw e;
    } finally {
      this.inTx = false;
    }
  }

  /** Сессия с другого компьютера: все её строки — вместе с соседями по операции или никак. */
  seat(rec: CoreRecord, section: Record<string, unknown>, input: Array<[string, Waiting]>): void {
    this.tx(() => {
      this.saveRecord(rec);
      for (const [owner, value] of Object.entries(section)) this.section(owner, rec.serial).set(value);
      for (const [id, w] of input) this.putInput(rec.serial, id, w);
    });
  }

  /** Сессии больше нет: её запись, принятый ввод и разделы у всех модулей — одной операцией. Указатели её разговора живут, пока жив файл дня. */
  dropSession(serial: string): void {
    this.tx(() => {
      this.q.delRec.run(serial);
      this.q.delSections.run(serial);
      this.q.delInputs.run(serial);
    });
  }

  // ───────────────────────── индекс записей разговора: производный от файлов дня ─────────────────────────

  putPtr(p: TalkPtr): void {
    this.q.putPtr.run(p.talk, p.seq, p.file, p.pos, p.len, p.msg ?? null, p.src ?? null);
  }

  ptr(talk: string, seq: number): TalkPtr | undefined {
    return this.q.ptr.get(talk, seq) as TalkPtr | undefined;
  }

  /** Указатели разговора после места seq, по порядку. */
  ptrs(talk: string, seq: number): TalkPtr[] {
    return this.q.ptrs.all(talk, seq) as TalkPtr[];
  }

  /** Указатель входящего с этим номером сообщения. */
  ptrMsg(talk: string, msg: string): TalkPtr | undefined {
    return this.q.ptrMsg.get(talk, msg) as TalkPtr | undefined;
  }

  /** Указатель записи разговора с этим источником: кусок вывода уже дал её прежнему Host. */
  ptrSrc(talk: string, src: string): TalkPtr | undefined {
    return this.q.ptrSrc.get(src, talk) as TalkPtr | undefined;
  }

  /** Наибольший номер записи разговора в индексе; записей нет — 0. */
  ptrLast(talk: string): number {
    return (this.q.ptrLast.get(talk) as { seq: number | null }).seq ?? 0;
  }

  /** Файлы дня в индексе: сколько байт каждого в нём учтено. */
  talkFiles(): Map<string, number> {
    return new Map((this.q.files.all() as Array<{ file: string; size: number }>).map((r) => [r.file, r.size]));
  }

  putTalkFile(file: string, size: number): void {
    this.q.putFile.run(file, size);
  }

  /** Файла дня в индексе больше нет: ни указателей, ни его строки. */
  dropTalkFile(file: string): void {
    this.tx(() => {
      this.q.delPtrs.run(file);
      this.q.delFile.run(file);
    });
  }

  records(): CoreRecord[] {
    return (this.q.recs.all() as Array<{ rec: string }>).map((r) => JSON.parse(r.rec) as CoreRecord);
  }

  /** Запись одной сессии: одна строка. */
  saveRecord(rec: CoreRecord): void {
    this.q.putRec.run(rec.serial, rec.callsign, JSON.stringify(rec));
  }

  /** Отдать файл базы: замок снят. */
  close(): void {
    this.db.close();
  }
}
