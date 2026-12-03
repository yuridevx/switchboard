// Договор машины — одно описание для Go и TypeScript: рукопожатие соединения, слова, такт, план, состояние Keeper, строка «готов»,
// запись о процессе, кадры держателя и постоянный номер сессии. Go-код Keeper и держателя порождает из него tools/build/contract.mjs
// (keeper/wire_gen.go); эталонные байты и сценарии для тестов обеих сторон — protocol/golden/wire.json.
import { z } from "zod";
import { PING_MS } from "./client.ts";
import { MAX_FRAME, PROTO, READ_MS, STOP_WORDS, WORDS } from "./frame.ts";

/* ===== Постоянный номер сессии =====
   Выдаёт Host машины, где сессия создана, один раз. Не меняется при переименовании, переносе на другую машину, откате, смене харнеса
   и разговора; копия сессии — новая сессия с новым номером. Позывной — адрес и атрибут сессии; ключ её записей — номер. */

export const Sid = z.string().regex(/^s-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "номер сессии вида s-<uuid>");
export const newSid = (): string => "s-" + crypto.randomUUID();

/* ===== Рукопожатие соединения с флотом =====
   Клиент первым шлёт hello; объект машины отвечает hello.ok — только после него соединение принято. Ответа нет за READ_MS — соединение
   закрыто, новое после паузы. Закрытие словом из STOP_WORDS — не переподключаться. Такт: текст "ping" раз в PING_MS, ответ "pong". */

export const Hello = z.object({ type: z.literal("hello"), proto: z.int(), key: z.string(), role: z.enum(["page", "host", "keeper", "watch"]) });
export const HelloOk = z.object({ type: z.literal("hello.ok"), addr: z.string() });

/* ===== План машины =====
   Прежние поля (build, host, keeper) остаются, пока во флоте есть Keeper, который читает только их. Новые: rev — ревизия назначения
   (исполняется план с наибольшей, ответ с меньшей отбрасывается); parts — части машины по отпечатку, каждая называет программы,
   которые ей нужны; programs — эти программы под ОС машины. В новых полях ссылок нет: ссылку Keeper просит в момент скачивания. */

export const PlanFile = z.object({ url: z.string(), sha256: z.string() });
export const MachinePart = z.enum(["keeper", "host", "proxy"]);
export const ProgramName = z.enum(["node", "claude", "agy", "holder"]);
export const PlanPart = z.object({
  name: MachinePart,
  /** отпечаток кода части: совпал со стоящим — часть не трогается */
  print: z.string(),
  file: z.string(),
  sha256: z.string(),
  size: z.int(),
  needs: z.array(z.object({ name: ProgramName, version: z.string() })),
});
export const PlanProgram = z.object({ name: ProgramName, version: z.string(), file: z.string(), sha256: z.string(), size: z.int() });
export const Plan = z.object({
  build: z.int(),
  host: PlanFile,
  keeper: PlanFile,
  rev: z.int().optional(),
  parts: z.array(PlanPart).optional(),
  programs: z.array(PlanProgram).optional(),
});
export type Plan = z.infer<typeof Plan>;

/* ===== Состояние Keeper и строка «готов» ===== */

export const MachinePartState = z.enum(["none", "installing", "started", "ready", "stopping", "failed"]);
export const MachinePartStatus = z.object({ name: MachinePart, state: MachinePartState, build: z.int(), why: z.string().optional(), since: z.int(), pid: z.int().optional() });
export const KeeperState = z.object({
  build: z.int(),
  host: z.object({ build: z.int(), state: z.enum(["running", "stopped", "failed", "updating"]), why: z.string().optional(), since: z.int().optional(), pid: z.int().optional() }),
  os: z.string(),
  /** сборка последнего исполненного плана и pid самого Keeper */
  plan: z.int().optional(),
  pid: z.int().optional(),
  parts: z.array(MachinePartStatus).optional(),
});

/** Строка «готов»: часть машины пишет её одной строкой JSON в свой stdout, когда готова работать; до неё часть — «запущена». */
export const Ready = z.object({ type: z.literal("ready"), part: MachinePart, build: z.int(), pid: z.int() });

/* ===== Запись о процессе =====
   procs/<id>.json пишет держатель о себе; запись — копия, хозяин — процесс. Читатель верит ей, только если boot равен нынешней метке
   загрузки ОС и держатель в приветствии назвал те же holder и start; несошедшуюся пропускает со строкой журнала. Убирает запись только
   её хозяин. boot — непрозрачная строка от ОС, сравнивается на равенство; считает её только код Go, Host получает от Keeper при запуске. */

export const ProcRecord = z.object({
  /** чья: "host", "proxy" или номер сессии */
  id: z.string(),
  owner: z.enum(["keeper", "host"]),
  proto: z.int(),
  /** pid держателя и pid процесса, который он держит */
  holder: z.int(),
  pid: z.int(),
  /** когда держатель запущен, мс */
  start: z.int(),
  boot: z.string(),
  port: z.int(),
  key: z.string(),
  /** программы, которыми живёт процесс: пока запись жива, их папки не удаляются */
  programs: z.array(z.object({ name: z.string(), version: z.string(), path: z.string() })),
});
export type ProcRecord = z.infer<typeof ProcRecord>;

/* ===== Держатель =====
   TCP на 127.0.0.1, кадр — [тип 1 байт][длина 4 байта, big-endian][данные].
     хозяин → держатель: key — JSON HoldKey, первым; input — [seq 8][байты]: кусок ввода, только seq = in + 1; ack — [seq 8]: обработано
       всё по seq включительно; close — закрыть ввод после всего ввода; kill — убить дерево процесса.
     держатель → хозяин: greet — JSON HoldGreet; output — [seq 8][байты]: кусок вывода; exit — JSON HoldExit после всего вывода;
       refuse — слово отказа, после него соединение закрыто.
   Кусок вывода кончается переводом строки, либо он ровно HOLD.unitMax байт (строка длиннее идёт следующими кусками), либо это хвост
   перед выходом; склейка кусков по порядку номеров — stdout процесса байт в байт. Номера идут с 1 и живут, пока жив держатель.
   После greet держатель шлёт заново все куски с acked + 1. Неподтверждённого больше HOLD.bufferMax — держатель не читает трубу:
   процесс ждёт, вывод не теряется. Сигнала жизни нет — хватает сроков чтения ключа и записи хозяину.
   «Обработан»: хозяин надёжно записал всё, что кусок породил (ни одной записи, одну или несколько), и его номер — и только потом шлёт
   ack. Хозяин ведёт курсор HoldCursor; что делать с куском, говорит holdReader, с приветствием — holdAdopt.
   Держатель выходит, когда exit отдан, acked = last и хозяин закрыл соединение; иначе ждёт следующего хозяина. */

export const HOLD = {
  proto: 2,
  frames: { key: "a", input: "i", ack: "r", close: "c", kill: "k", greet: "h", output: "o", exit: "x", refuse: "e" },
  /** кадр и кусок: кусок с номером занимает кадр целиком */
  frameMax: 4 << 20,
  unitMax: (4 << 20) - 8,
  /** неподтверждённый вывод и ввод в очереди, байт */
  bufferMax: 16 << 20,
  inputMax: 16 << 20,
  /** сроки, мс: кадр ключа после соединения, приветствие держателя, запись хозяину */
  keyMs: 10_000,
  greetMs: 5_000,
  writeMs: 10_000,
} as const;

/** Слова отказа держателя. */
export const HOLD_WORDS = {
  bad_key: "ключ не тот или не пришёл за срок",
  proto: "хозяин говорит другим номером протокола",
  bad_seq: "номер куска не следующий по порядку",
  no_group: "группа процессов ОС недоступна",
} as const;

export const HoldKey = z.object({ proto: z.int(), key: z.string() });
export const HoldGreet = z.object({
  proto: z.int(),
  holder: z.int(),
  pid: z.int(),
  start: z.int(),
  /** последний подтверждённый кусок вывода, номер следующего и последний кусок ввода, принятый держателем: принятое он допишет процессу по порядку, смена хозяина очередь не сбрасывает */
  acked: z.int(),
  next: z.int(),
  in: z.int(),
});
export type HoldGreet = z.infer<typeof HoldGreet>;
export const HoldExit = z.object({
  code: z.int().nullable(),
  signal: z.string().nullable(),
  stderr: z.string(),
  os_stop: z.boolean().optional(),
  /** номер последнего куска вывода */
  last: z.int(),
  /** сколько процессов осталось в группе ОС после снятия */
  left: z.int(),
});
export type HoldExit = z.infer<typeof HoldExit>;

/** Кадр держателя в байтах. */
export function holdFrame(type: string, data: Uint8Array = new Uint8Array(0)): Uint8Array {
  const b = new Uint8Array(5 + data.length);
  b[0] = type.charCodeAt(0);
  new DataView(b.buffer).setUint32(1, data.length);
  b.set(data, 5);
  return b;
}

/** Данные кадра с номером: input, output ([seq 8][байты]) и ack ([seq 8]). */
export function holdUnit(seq: number, bytes: Uint8Array = new Uint8Array(0)): Uint8Array {
  const b = new Uint8Array(8 + bytes.length);
  new DataView(b.buffer).setBigUint64(0, BigInt(seq));
  b.set(bytes, 8);
  return b;
}
export function parseHoldUnit(data: Uint8Array): { seq: number; bytes: Uint8Array } {
  if (data.length < 8) throw new Error("кадр с номером короче 8 байт");
  return { seq: Number(new DataView(data.buffer, data.byteOffset, 8).getBigUint64(0)), bytes: data.subarray(8) };
}

/** Режет поток байт на кадры держателя; кадр больше HOLD.frameMax — ошибка. */
export function holdFrames(on: (type: string, data: Uint8Array) => void): (chunk: Uint8Array) => void {
  let buf = new Uint8Array(0);
  return (chunk) => {
    const joined = new Uint8Array(buf.length + chunk.length);
    joined.set(buf);
    joined.set(chunk, buf.length);
    buf = joined;
    for (;;) {
      if (buf.length < 5) return;
      const n = new DataView(buf.buffer, buf.byteOffset, 5).getUint32(1);
      if (n > HOLD.frameMax) throw new Error(`кадр ${n} байт больше ${HOLD.frameMax}`);
      if (buf.length < 5 + n) return;
      on(String.fromCharCode(buf[0]!), buf.subarray(5, 5 + n));
      buf = buf.subarray(5 + n);
    }
  };
}

/** Курсор хозяина: start — старт держателя, чьи куски он читает; seen — последний обработанный кусок. Обработан ли кусок, решает только
 *  сохранённый курсор: кусок после него приходит снова, и хозяин доделывает недописанное (записи разговора узнаёт по источнику {start, seq, i}),
 *  затем одной операцией кладёт остальные последствия и курсор — и подтверждает. */
export type HoldCursor = { start: number; seen: number };

/** Приветствие держателя против сохранённого курсора. Другой start — другой держатель: читать с его acked. Держатель подтвердил
 *  больше, чем помнит хозяин, — хранилище хозяина потеряло обработанное: "lost", сессия перезапускается начисто. */
export function holdAdopt(cur: HoldCursor | undefined, greet: Pick<HoldGreet, "start" | "acked">): HoldCursor | "lost" {
  if (!cur || cur.start !== greet.start) return { start: greet.start, seen: greet.acked };
  return greet.acked > cur.seen ? "lost" : cur;
}

/** Читатель кусков вывода одного соединения: acked — из приветствия, с acked + 1 держатель шлёт. take(seq, seen) для каждого куска по
 *  порядку приёма, seen — последний обработанный на этот момент: gap — номер не следующий (отказ bad_seq, сессия перезапускается начисто);
 *  skip — уже обработан прежним хозяином (не повторять); take — обработать. Подтверждение — когда seen дошёл до номера. */
export function holdReader(acked: number): (seq: number, seen: number) => "skip" | "take" | "gap" {
  let got = acked;
  return (seq, seen) => {
    if (seq !== got + 1) return "gap";
    got = seq;
    return seq <= seen ? "skip" : "take";
  };
}

/** Что порождается в Go: константы, слова и структуры — не шире. Имя в Go — с приставкой Wire. */
export const GO = {
  consts: {
    Proto: PROTO,
    PingMs: PING_MS,
    ReadMs: READ_MS,
    FrameMax: MAX_FRAME,
    HoldProto: HOLD.proto,
    HoldFrameMax: HOLD.frameMax,
    HoldUnitMax: HOLD.unitMax,
    HoldBufferMax: HOLD.bufferMax,
    HoldInputMax: HOLD.inputMax,
    HoldKeyMs: HOLD.keyMs,
    HoldGreetMs: HOLD.greetMs,
    HoldWriteMs: HOLD.writeMs,
  },
  /** буквы кадров держателя: константы-байты HoldFrame<Имя> */
  bytes: { HoldFrame: HOLD.frames },
  /** слова: константы-строки <Группа><Слово> */
  words: { Word: Object.keys(WORDS), HoldWord: Object.keys(HOLD_WORDS) },
  /** списки слов */
  lists: { StopWords: [...STOP_WORDS] },
  structs: { Hello, HelloOk, PlanFile, PlanPart, PlanProgram, Plan, MachinePartStatus, KeeperState, Ready, ProcRecord, HoldKey, HoldGreet, HoldExit },
  enums: { MachinePart, ProgramName, MachinePartState },
} as const;
