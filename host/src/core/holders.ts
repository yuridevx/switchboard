// Держатели процессов сессий глазами Host: хозяин по договору держателя (protocol/src/wire.ts, комментарий «Держатель»). Кадры и их разбор —
// только функциями договора. Ключ с номером протокола, приветствие за срок, вывод кусками с номерами и подтверждением, ввод целыми
// строками с номерами после приветствия; выход — последняя нумерованная единица. Курсор хранит ядро сессии: клиент получает его при
// подключении и подтверждает только то, что ядро назвало обработанным (ack) — либо то, что обработал прежний Host, когда оно пришло снова.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import { PassThrough, Writable } from "node:stream";
import { HOLD, HOLD_WORDS, HoldExit, HoldGreet, PROC_FILES, ProcRecord, holdAdopt, holdFrame, holdFrames, holdReader, holdUnit, parseHoldUnit, type HoldCursor, type Known } from "@sb/protocol";
import type { Clock } from "./clock.ts";

/** Запись о процессе procs/<id>.json; id — постоянный номер сессии. */
export type HoldFile = ProcRecord;
/** Запись procs/ глазами ядра. file — держатель этой загрузки и этого протокола: к нему подключаются. Иначе off: stale — запись прежней
 *  загрузки, её процесс мёртв; foreign — запись другого протокола или не по договору: процесс может быть жив, подключаться нельзя. */
export type HoldSeen = { id: string; pid?: number; file?: HoldFile; off?: { word: "stale" | "foreign"; why: string } };
/** ram — предел памяти программ сессии, байты: на Windows держатель ставит его каждой из них при запуске; на Linux его ставит группа (Group).
 *  program — программа сессии: имя и версия; её файл — command. Держатель кладёт их в запись о процессе: по ней Keeper не удаляет папку программы. */
export type HoldSpec = { id: string; program: { name: string; version: string }; command: string; args: string[]; cwd?: string; env?: Record<string, string | undefined>; ram: number };
/** Группа ОС программы: сколько памяти программа со всем потомством занимает сейчас и её предел, байты. */
export type Group = { used(): number; limit(bytes: number): void };
/** counts — предел памяти у программ этой машины возможен: на Linux — когда идёт её счёт, на Windows — всегда; group — группа программы, рождённой держателем start: нет — она
 *  старше счёта. */
export type HolderApi = { spawn(s: HoldSpec): Promise<HoldFile>; records(): HoldSeen[]; counts(): boolean; group(id: string, start: number): Group | undefined };
/** Выход процесса: кадр держателя или слова о том, что держателя нет. word — слово отказа держателя или договора; left — сколько процессов
 *  осталось в группе ОС после снятия; seq — номер выхода у держателя: ядро подтверждает его (ack), когда сохранило выход. lost — выхода никто
 *  не видел: связь с держателем кончилась раньше него, и процесс, возможно, жив — рядом с ним новый не поднимают. */
export type Exit = { code: number | null; signal: string | null; stderr: string; os_stop?: boolean; word?: string; left?: number; seq?: number; lost?: true };
/** Приветствие держателя глазами ядра: старт держателя, последний подтверждённый кусок вывода и последняя принятая строка ввода. */
export type Hello = { start: number; acked: number; in: number };

const SPAWN_MS = 30_000;
/** Срок приветствия Host считает своими ходами, а не часами: ход — четверть секунды работы. Встал сам — на сколько угодно — прошёл один ход. */
const GREET_STEP_MS = 250;
const F = HOLD.frames;
/** Слово держателя: под этим номером сессии программа уже идёт. */
export const LOCKED: keyof typeof HOLD_WORDS = "locked";
const utf8 = (b: Uint8Array) => Buffer.from(b).toString("utf8");
const json = (x: unknown) => new TextEncoder().encode(JSON.stringify(x));

/** Запись procs/ против договора и нынешней загрузки. boot — метка загрузки ОС от Keeper: непрозрачная строка, сравнивается на равенство. */
export function seen(raw: unknown, boot: string | undefined): HoldSeen | null {
  const r = raw as { id?: unknown; owner?: unknown; pid?: unknown; proto?: unknown } | null;
  if (!r || typeof r.id !== "string" || r.owner !== "host") return null;
  const base = { id: r.id, ...(typeof r.pid === "number" ? { pid: r.pid } : {}) };
  const off = (word: "stale" | "foreign", why: string): HoldSeen => ({ ...base, off: { word, why } });
  if (r.proto !== HOLD.proto) return off("foreign", `запись держателя протокола ${r.proto ?? "без номера"}, а Host говорит ${HOLD.proto}`);
  const rec = ProcRecord.safeParse(raw);
  if (!rec.success) return off("foreign", `запись держателя не по договору: ${rec.error.issues[0]?.path.join(".")}`);
  if (boot === undefined) return off("foreign", "нет SB_BOOT — метки загрузки от Keeper: запись не сверить");
  if (rec.data.boot !== boot) return off("stale", "запись прежней загрузки системы");
  return { ...base, file: rec.data };
}

/** Процесс у держателя глазами SDK. kill SDK не слышит: когда убивать, решает ядро; соединение снято — процесс живёт дальше. */
export class Hold extends EventEmitter {
  /** постоянный номер сессии */
  readonly id: string;
  readonly stdout = new PassThrough();
  /** SDK пишет сюда байты; наружу, держателю, идут только целые строки — после приветствия, каждая через шлюз gate */
  readonly stdin: Writable;
  readonly killed = false;
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  readonly exited: Promise<Exit>;
  /** приветствие держателя; не пришло — обещание не исполняется, конец скажет exited */
  readonly hello: Promise<Hello>;
  /** то же приветствие — сразу, как пришло: куски вывода идут следом за ним, и их разбору оно уже нужно */
  greet: Hello | undefined;
  /** отвод кусков вывода: номер и байты, по порядку. false — кусок в stdout не идёт: его разобрал сам отвод либо его не надо показывать читателю stdout */
  onUnit: (seq: number, bytes: Uint8Array) => void | false = () => {};
  /** шлюз ввода: строка с этим номером уйдёт держателю, только когда обещание исполнится — до этого ядро надёжно записывает номер при ней */
  gate: (seq: number, line: Uint8Array) => Promise<void> = async () => {};
  private greeted!: (h: Hello) => void;
  private finish!: (x: Exit) => void;
  private sock: net.Socket | null = null;
  private over = false;
  /** кадры без номера («убей»), сказанные до соединения */
  private waiting: Uint8Array[] = [];
  /** начало строки ввода без перевода строки */
  private rest: Buffer[] = [];
  /** начало строки вывода длиннее предела: её куски без перевода строки, номер последнего — она уходит отводу и stdout целиком */
  private head: { seq: number; size: number; bytes: Buffer[] } | undefined;
  private restSize = 0;
  /** номер последней строки ввода, отданной держателю */
  private in = 0;
  /** номер выхода: по его подтверждению соединение закрывается */
  private exitSeq = 0;
  private clock: Clock;
  /** курсор хозяина: последний обработанный кусок. До приветствия — тот, что дало ядро; дальше его двигает ack */
  private cursor: HoldCursor | undefined;
  /** ошибка соединения: её слова и слово системы */
  private broke: NodeJS.ErrnoException | undefined;
  /** процесс взят, только чтобы его снять: вывод никому не нужен — приветствие курсором не судится, куски не разбираются, выход отдаётся */
  private reap: boolean;

  constructor(id: string, file: Promise<HoldFile>, clock: Clock, cursor?: HoldCursor, reap = false) {
    super();
    this.id = id;
    this.clock = clock;
    this.cursor = cursor;
    this.reap = reap;
    this.hello = new Promise((r) => (this.greeted = r));
    this.exited = new Promise((resolve) => {
      this.finish = (x) => {
        if (this.over) return;
        this.over = true;
        this.exitCode = x.code ?? 1;
        this.signalCode = x.signal as NodeJS.Signals | null;
        this.stdout.end();
        // выход идёт после вывода: следующий тик отдаёт читателю всё, что он ещё не забрал. Код не null: иначе SDK ждёт выхода, который уже был
        setImmediate(() => {
          this.emit("exit", this.exitCode, x.signal);
          resolve(x);
        });
      };
    });
    this.stdin = new Writable({
      write: (chunk: Buffer, _enc, done) => void this.lines(chunk).then(() => done(), done),
      final: (done) => void this.lines(null).then(() => done(), done),
    });
    // ошибку записи SDK видит в ответе записи; без слушателя поток бросил бы её мимо
    this.stdin.on("error", () => {});
    file.then(
      (f) => this.connect(f),
      (e: Error & { word?: string }) => this.finish({ code: null, signal: null, stderr: `держатель: ${e.message}`, ...(e.word ? { word: e.word } : {}) }),
    );
  }

  /** Отказ словом: процесс у держателя больше не ведётся этим хозяином. kill — снять его: состояние неизвестно, сессия начнёт начисто. */
  private refuse<W extends string>(word: Known<W>, why: string, kill = false): void {
    if (kill) this.sock?.write(holdFrame(F.kill));
    this.finish({ code: null, signal: null, stderr: `держатель: ${word} — ${why}`, word, lost: true });
    this.sock?.end();
  }

  private connect(f: HoldFile): void {
    if (this.over) return;
    const sock = net.connect(f.port, "127.0.0.1"), called = this.clock.now();
    this.sock = sock;
    // срок приветствия идёт с подключения: он судит держателя, а не очередь самого Host — Host, занятый подъёмом десятков сессий,
    // до сокета доходит позже, чем вызвал подключение, а Host, который встал сам, ответа не читает. Не ответил за срок — процесс снимается: без
    // хозяина он не остаётся, сессия начнёт начисто. Перед приговором сокет дочитывается: ответ мог прийти, пока Host стоял
    let late: unknown, left = HOLD.greetMs / GREET_STEP_MS;
    const step = (): void => {
      late = this.clock.setTimeout(() => {
        if (--left) return step();
        setImmediate(() => !this.greet && !this.over && this.sock === sock && this.refuse("timeout", `нет приветствия за ${HOLD.greetMs / 1000} с`, true));
      }, GREET_STEP_MS);
    };
    sock.on("connect", step);
    sock.on("error", (e) => (this.broke = e));
    sock.on("close", () => {
      this.clock.clearTimeout(late);
      if (this.sock !== sock) return;
      // порт никто не слушает — держателя нет, а с ним и процесса: ОС снимает его вместе с держателем
      this.finish({ code: null, signal: null, stderr: `держатель пропал: ${this.broke?.message || "соединение закрыто"}`, ...(this.broke?.code === "ECONNREFUSED" ? {} : { lost: true }) });
    });
    let take: ReturnType<typeof holdReader> | undefined;
    const frames = holdFrames((type, data) => {
      if (this.over || this.sock !== sock) return;
      if (type === F.refuse) {
        const word = utf8(data);
        // ключа держатель ждёт свой срок и потом говорит то же слово: Host встал между подключением и ключом — подключается снова
        if (word === "bad_key" && !take && this.clock.now() - called >= HOLD.keyMs) return sock.destroy(), this.connect(f);
        return this.refuse(word, "держатель отказал");
      }
      if (!take) {
        if (type !== F.greet) return this.refuse("proto", `первый кадр держателя — «${type}», а не приветствие`);
        this.clock.clearTimeout(late);
        const g = HoldGreet.safeParse(JSON.parse(utf8(data)));
        if (!g.success || g.data.proto !== HOLD.proto) return this.refuse("proto", `приветствие держателя не по договору: ${utf8(data)}`);
        if (g.data.pid !== f.pid || g.data.start !== f.start) return this.refuse("bad_key", `приветствие называет процесс ${g.data.pid} и старт ${g.data.start}, запись — ${f.pid} и ${f.start}`);
        const adopted = this.reap ? { start: g.data.start, seen: g.data.acked } : holdAdopt(this.cursor, g.data);
        if (adopted === "lost") return this.refuse("lost", `держатель подтвердил вывод по кусок ${g.data.acked}, а курсор хозяина — ${this.cursor?.start === g.data.start ? this.cursor.seen : "нет"}: обработанное потеряно`, true);
        // копия: курсор ядра меняет только ядро
        this.cursor = { ...adopted };
        take = holdReader(g.data.acked);
        this.in = g.data.in;
        for (const b of this.waiting.splice(0)) sock.write(b);
        this.greet = { start: g.data.start, acked: g.data.acked, in: g.data.in };
        this.greeted(this.greet);
        return;
      }
      const exit = type === F.exit ? HoldExit.parse(JSON.parse(utf8(data))) : undefined;
      if (type !== F.output && !exit) return;
      const unit = exit ? { seq: exit.seq, bytes: new Uint8Array(0) } : parseHoldUnit(data);
      const seen = this.cursor!.seen;
      const was = take(unit.seq, seen);
      if (was === "gap") return this.refuse("bad_seq", `единица вывода ${unit.seq} не следующая по порядку`, true);
      if (exit) this.exitSeq = exit.seq;
      if (was === "take" && !this.reap) {
        const line = (seq: number, bytes: Uint8Array) => {
          // отвод — раньше stdout: читатель stdout получит кусок, о котором отвод уже знает
          if (this.onUnit(seq, bytes) !== false) this.stdout.write(Buffer.from(bytes));
        };
        // кусок без перевода строки посреди вывода — начало длинной строки: она уходит, когда придёт её конец, хвост перед выходом — с выходом.
        // Начало не подтверждается: подтверждение накопительное и сняло бы с держателя всё до него, чего ядро ещё не сохранило
        const last = unit.bytes[unit.bytes.length - 1];
        if (!exit && last !== 10) {
          const head = (this.head ??= { seq: 0, size: 0, bytes: [] });
          head.bytes.push(Buffer.from(unit.bytes));
          (head.seq = unit.seq), (head.size += unit.bytes.length);
          if (head.size >= HOLD.lineMax) return this.refuse("too_large", `строка вывода не кончилась за ${HOLD.lineMax} байт`, true);
        } else if (this.head) {
          const head = this.head;
          this.head = undefined;
          if (exit) line(head.seq, Buffer.concat(head.bytes));
          else line(unit.seq, Buffer.concat([...head.bytes, unit.bytes]));
        } else if (!exit) line(unit.seq, unit.bytes);
      }
      // обработанное прежним Host пришло снова: подтверждается, как только дошла единица с номером курсора, — раньше подтверждение гонялось бы с повтором
      if (was === "skip" && unit.seq === seen) this.ack(seen);
      // выход, который прежний Host уже сохранил, процесса не возвращает: сессия узнаёт о нём так же
      if (exit) this.finish({ code: exit.code, signal: exit.signal, stderr: exit.stderr, ...(exit.os_stop ? { os_stop: true } : {}), left: exit.left, seq: exit.seq });
    });
    sock.on("data", (chunk: Buffer) => {
      try {
        frames(chunk);
      } catch (e) {
        this.refuse("proto", `кадр держателя не разобран: ${(e as Error).message}`, true);
      }
    });
    sock.write(holdFrame(F.key, json({ proto: HOLD.proto, key: f.key })));
  }

  /** Обработано всё по seq включительно — зовёт ядро, когда сохранило курсор: держатель освобождает буфер; подтверждён выход —
   *  соединение закрыто, держатель уходит. */
  ack(seq: number): void {
    const sock = this.sock;
    if (this.cursor) this.cursor.seen = Math.max(this.cursor.seen, seq);
    if (!sock || sock.destroyed || sock.writableEnded) return;
    sock.write(holdFrame(F.ack, holdUnit(seq)));
    if (this.exitSeq && seq >= this.exitSeq) sock.end();
  }

  /** Байты SDK копятся до перевода строки; каждая целая строка — следующим номером, через шлюз, после приветствия. null — конец ввода. */
  private async lines(chunk: Buffer | null): Promise<void> {
    const out: Buffer[] = [];
    if (chunk) {
      let from = 0;
      for (let i = chunk.indexOf(10); i >= 0; i = chunk.indexOf(10, from)) {
        out.push(Buffer.concat([...this.rest.splice(0), chunk.subarray(from, i + 1)]));
        this.restSize = 0;
        from = i + 1;
      }
      if (from < chunk.length) (this.rest.push(chunk.subarray(from)), (this.restSize += chunk.length - from));
    } else if (this.restSize) {
      out.push(Buffer.concat(this.rest.splice(0)));
      this.restSize = 0;
    }
    // отказ до отправки: строку длиннее предела держатель не примет
    if (this.restSize > HOLD.unitMax || out.some((l) => l.length > HOLD.unitMax)) throw new Error(`too_large: строка ввода длиннее ${HOLD.unitMax} байт`);
    if (!out.length && chunk) return;
    await Promise.race([this.hello, this.exited]);
    for (const line of out) {
      if (this.over) return;
      const seq = ++this.in;
      await this.gate(seq, line);
      if (this.over) return;
      this.sock?.write(holdFrame(F.input, holdUnit(seq, line)));
    }
    if (!chunk && !this.over) this.sock?.write(holdFrame(F.close));
  }

  /** «Убей» от ядра. */
  destroy(): void {
    if (this.over) return;
    const b = holdFrame(F.kill);
    if (this.sock) this.sock.write(b);
    else this.waiting.push(b);
  }

  /** Для SDK: убивает только ядро. */
  kill(): boolean {
    return false;
  }

  /** Host уходит: соединение снято, выхода не будет, процесс живёт у держателя. */
  detach(): void {
    this.over = true;
    this.sock?.destroy();
  }
}

/** Соединения ядра с держателями: новые процессы и уже живые. */
export class Holders {
  private held = new Set<Hold>();
  private api: HolderApi;
  private clock: Clock;

  constructor(api: HolderApi, clock: Clock) {
    this.api = api;
    this.clock = clock;
  }

  records = (): HoldSeen[] => this.api.records();
  counts = (): boolean => this.api.counts();
  group = (id: string, start: number): Group | undefined => this.api.group(id, start);

  private keep(id: string, file: Promise<HoldFile>, cursor?: HoldCursor, reap = false): Hold {
    const h = new Hold(id, file, this.clock, cursor, reap);
    this.held.add(h);
    void h.exited.then(() => this.held.delete(h));
    return h;
  }

  spawn = (s: HoldSpec): Hold => this.keep(s.id, this.api.spawn(s));

  /** Процесс, оставшийся от прежнего Host: записи уже нет или к ней нельзя подключаться — отказ словом. cursor — курсор ядра сессии:
   *  без него держатель, который уже что-то подтверждал, — lost. */
  attach(id: string, cursor?: HoldCursor): Hold {
    const r = this.records().find((x) => x.id === id);
    return this.keep(id, r?.file ? Promise.resolve(r.file) : Promise.reject(new Error(r?.off ? `${r.off.word} — ${r.off.why}` : "unknown_id")), cursor);
  }

  /** Взять процесс, чтобы его снять: курсора нет и не нужен — выход придёт с номером, его подтверждает снявший. */
  connect = (file: HoldFile): Hold => this.keep(file.id, Promise.resolve(file), undefined, true);

  close(): void {
    for (const h of this.held) h.detach();
  }
}

/** Настоящие держатели: программа держателя (SB_HOLDER), записи — procs/ папки флота; places — группа мест программ (SB_CGROUP) и boot — метка загрузки ОС от Keeper; предел запуска — по часам ядра. */
export function realHolders(home: string, bin: string | undefined, boot: string | undefined, clock: Clock, places: string | undefined): HolderApi {
  const text = (...file: string[]) => { try { return readFileSync(join(places!, ...file), "utf8"); } catch { return ""; } };
  return {
    counts: () => process.platform === "win32" || !!places && text("p", "cgroup.subtree_control").split(/\s/).includes("memory"),
    group(id, start) {
      const dir = PROC_FILES.group.replace("{id}", id).replace("{start}", String(start));
      if (!places || !existsSync(join(places, dir, "memory.max"))) return undefined;
      return {
        used: () => Number(/^anon (\d+)/m.exec(text(dir, "memory.stat"))?.[1] ?? 0),
        limit(bytes) {
          // подкачки у группы нет: программа сверх предела гибнет, а не уходит на диск вместе с машиной
          writeFileSync(join(places, dir, "memory.swap.max"), "0");
          writeFileSync(join(places, dir, "memory.max"), String(bytes));
        },
      };
    },
    records() {
      const dir = join(home, "procs");
      if (!existsSync(dir)) return [];
      return readdirSync(dir).flatMap((name) => {
        if (!name.endsWith(".json")) return [];
        try {
          return seen(JSON.parse(readFileSync(join(dir, name), "utf8")), boot) ?? [];
        } catch {
          return []; // файл дописывают: запись появится целой
        }
      });
    },
    spawn(s) {
      if (!bin) return Promise.reject(new Error("нет SB_HOLDER — файла держателя"));
      return new Promise((resolve, reject) => {
        const args = ["--id", s.id, "--owner", "host", "--cwd", s.cwd ?? home, "--program", `${s.program.name},${s.program.version},${s.command}`, "--", s.command, ...s.args];
        const child = spawn(bin, args, { env: { ...s.env, SB_HOME: home, SB_RAM: String(s.ram) }, stdio: ["ignore", "pipe", "pipe"], detached: true, windowsHide: true });
        let out = "";
        let err = "";
        const timer = clock.setTimeout(() => {
          child.kill();
          reject(new Error(`держатель не ответил за ${SPAWN_MS / 1000} с`));
        }, SPAWN_MS);
        child.on("error", (e) => {
          clock.clearTimeout(timer);
          reject(e);
        });
        // close, а не exit: на Windows держатель перезапускает себя с выходом из задания Host — первый процесс выходит сразу, строку
        // о себе пишет второй в те же трубы; close приходит, когда трубы закрыты всеми
        child.on("close", (code) => {
          clock.clearTimeout(timer);
          // слово держателя — locked: программа этой сессии уже идёт у другого держателя
          reject(Object.assign(new Error(`держатель вышел с кодом ${code}: ${err.trim()}`), err.trim().endsWith(`hold: ${LOCKED}`) ? { word: LOCKED } : {}));
        });
        child.stderr.on("data", (d) => (err += d));
        child.stdout.on("data", (d) => {
          out += d;
          if (!out.includes("\n")) return;
          clock.clearTimeout(timer);
          child.removeAllListeners("close");
          child.stdout.destroy();
          child.stderr.destroy();
          child.unref();
          try {
            // запись своего, только что запущенного держателя: загрузка нынешняя — сверяется только договор
            const raw = JSON.parse(out) as { proto?: unknown };
            if (raw.proto !== HOLD.proto) throw new Error(`держатель протокола ${raw.proto ?? "без номера"}, а Host говорит ${HOLD.proto}`);
            resolve(ProcRecord.parse(raw));
          } catch (e) {
            reject(new Error(`строка держателя: ${(e as Error).message}`));
          }
        });
      });
    },
  };
}
