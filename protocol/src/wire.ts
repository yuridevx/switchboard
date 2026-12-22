// Договор машины — одно описание для Go и TypeScript: рукопожатие соединения, слова, такт, план, состояние Keeper, строка «готов»,
// запись о процессе, кадры держателя и постоянный номер сессии. Go-код Keeper и держателя порождает из него tools/build/contract.mjs
// (пакет keeper/wire); эталонные байты и сценарии для тестов обеих сторон — protocol/golden/wire.json.
import { z } from "zod";
import { PING_MS } from "./client.ts";
import { MAX_FRAME, PROTO, READ_MS, STOP_WORDS, WORDS } from "./frame.ts";

/* ===== Постоянный номер сессии =====
   Выдаёт Host машины, где сессия создана, один раз. Не меняется при переименовании, переносе на другую машину, откате, смене харнеса
   и разговора; копия сессии — новая сессия с новым номером. Позывной — адрес и атрибут сессии; ключ её записей — номер.
   Имя поля везде — serial: sid в договоре занят архивом (там это номер разговора харнеса, он меняется). */

export const Serial = z.string().regex(/^s-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, "номер сессии вида s-<uuid>");
export const newSerial = (): string => "s-" + crypto.randomUUID();

/* ===== Рукопожатие соединения с флотом =====
   Клиент первым шлёт hello; объект машины отвечает hello.ok — только после него соединение принято. Ответа нет за READ_MS — соединение
   закрыто, новое после паузы. Закрытие словом из STOP_WORDS — не переподключаться. Такт: текст "ping" раз в PING_MS, ответ "pong". */

/** os — система компьютера: её называет Keeper; у машины для скриптов картина флота берёт её отсюда — Host там не бывает. */
export const Hello = z.object({ type: z.literal("hello"), proto: z.int(), key: z.string(), role: z.enum(["page", "host", "keeper", "watch"]), os: z.string().optional() });
export const HelloOk = z.object({ type: z.literal("hello.ok"), addr: z.string() });

/* ===== План машины =====
   Прежние поля (build, host, keeper) читает прежний Keeper: иначе ему нечем прочитать план и обновиться. Переход: Keeper, который
   читает части, называет это в вопросе о плане (parts) — ему каталог отдаёт назначенную сборку с частями; вопрос без поля получает
   мост — ту же сборку только прежними полями: host — её архив Host, keeper — её файл Keeper, build — номер сборки, где этот файл
   собран (его называет сам файл, и прежний Keeper сверяет им подмену себя). Прежний Keeper ставит Host и подменяет себя; новый
   спрашивает уже с полем и получает части. Закрепление машины на сборке без частей отдаёт план этой сборки при любом вопросе.
   Поле parts в вопросе, мост и прежние поля плана уходят, когда во флоте ноль машин с Keeper без поля, —
   счёт ведёт агент (машины не на связи, закреплённые на сборке без частей, — в этом счёте). Новые: rev — имя назначения, растёт при каждом назначении; Keeper называет исполненную;
   parts — части машины по отпечатку, каждая называет программы, которые ей нужны; programs — эти программы под ОС машины. В новых полях
   ссылок нет: ссылку Keeper просит в момент скачивания. Файл части host и файл программы — архив tar.gz (у программы в нём файл
   <имя>[.exe]), файл части keeper — сам файл Keeper; sha256 — содержимого файла. */

/** sha256 не пуст: Keeper сверяет им и скачанное, и метку готовой сборки на диске — план без него он не исполняет */
export const PlanFile = z.object({ url: z.string(), sha256: z.string().min(1) });
export const MachinePart = z.enum(["keeper", "host", "proxy"]);
export const ProgramName = z.enum(["node", "claude", "agy", "codex", "holder"]);
export const PlanPart = z.object({
  name: MachinePart,
  /** отпечаток кода части: совпал со стоящим — часть не трогается */
  print: z.string(),
  /** сборка, в которой собран файл части: отпечаток не изменился — каталог отдаёт прежний файл и прежний номер */
  build: z.int(),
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
  rev: z.int().positive().optional(),
  parts: z.array(PlanPart).optional(),
  programs: z.array(PlanProgram).optional(),
});
export type Plan = z.infer<typeof Plan>;

/* ===== Состояние Keeper и строка «готов» ===== */

export const MachinePartState = z.enum(["none", "installing", "started", "ready", "stopping", "failed"]);
/** print — отпечаток кода части из плана с частями, которым она поставлена; у части, поставленной планом прежних полей, его нет */
export const MachinePartStatus = z.object({ name: MachinePart, state: MachinePartState, build: z.int(), print: z.string().optional(), why: z.string().optional(), since: z.int(), pid: z.int().optional() });
export const KeeperState = z.object({
  build: z.int(),
  host: z.object({ build: z.int(), state: z.enum(["running", "stopped", "failed", "updating"]), why: z.string().optional(), since: z.int().optional(), pid: z.int().optional() }),
  os: z.string(),
  /** сборка последнего исполненного плана и pid самого Keeper */
  plan: z.int().optional(),
  pid: z.int().optional(),
  parts: z.array(MachinePartStatus).optional(),
  /** rev последнего плана, все части которого встали при этом запуске Keeper: Host этого плана сказал «готов». После перезапуска Keeper
   *  её нет, пока он не исполнит план снова */
  rev: z.int().optional(),
});

export type KeeperState = z.infer<typeof KeeperState>;

/** Строка «готов»: часть машины пишет её одной строкой JSON в свой stdout, когда готова работать; до неё часть — «запущена». */
export const Ready = z.object({ type: z.literal("ready"), part: MachinePart, build: z.int(), pid: z.int() });
export type Ready = z.infer<typeof Ready>;

/* ===== Скрипты на машине =====
   Запросы shell.run, shell.wait, shell.kill и shell.info: формы запуска и ответа — одни для того, кто исполняет скрипт на машине. */

/** Предел жизни запуска: дольше скрипт на машине не идёт — исполнитель снимает его, состояние stopped. */
export const RUN_LIFE_MS = 6 * 60 * 60 * 1000;

/** Снимок запуска. state: killed — снят запросом или остановкой исполнителя, timeout — вышел предел timeout, stopped — снят пределом жизни запуска.
 *  out — stdout и stderr вместе, по порядку; stdout и stderr — они же раздельно; files — файлы, которые скрипт положил в папку $SB_OUT. */
export const Run = z.object({
  run: z.string(), state: z.enum(["running", "done", "failed", "killed", "timeout", "stopped"]), code: z.int().optional(),
  out: z.string().optional(), stdout: z.string().optional(), stderr: z.string().optional(), started: z.int(), ended: z.int().optional(), ms: z.int().optional(),
  files: z.array(z.object({ name: z.string(), size: z.int(), base64: z.string().optional() })).optional(),
});
/** Что запустить: wait и timeout — секунды, бывают дробными. */
export const ShellRunIn = z.object({
  script: z.string(), cwd: z.string().optional(), wait: z.number().optional(), shell: z.enum(["bash", "powershell", "pwsh", "node"]).optional(),
  stdin: z.string().optional(), timeout: z.number().optional(),
});
/** Запуск по номеру: дождаться (wait — секунды) или снять. */
export const ShellRunRef = z.object({ run: z.string(), wait: z.number().optional() });
export const ShellInfo = z.object({ os: z.string(), shells: z.array(z.string()), home: z.string(), node: z.string().optional(), found: z.array(z.object({ shell: z.string(), path: z.string(), version: z.string().nullable() })).optional() });

/* ===== Запись о процессе =====
   Запись procs/<id>.json пишет держатель о себе и убирает, когда выходит; запись — копия, источник — процесс у ОС. Имена файлов — PROC_FILES.
   boot — метка загрузки ОС: непрозрачная строка, сравнивается на равенство; считает её только код Go, Host получает от Keeper при запуске.
   start — метка старта держателя: время по его часам при старте, мс эпохи; непрозрачна, сравнивается только на равенство, с ОС не сверяется.
   Замок записи — файл-сосед с меткой старта в имени: держатель берёт на нём исключительный замок ОС до записи о себе и держит до выхода;
   имя с меткой старта — чтобы прежний держатель того же id, ждущий хозяина, не мешал новому. Свой файл замка держатель убирает при выходе.
   Читают запись двояко. Кто только сверяет (Keeper перед чисткой): boot равен нынешнему и замок записи занят: его держит живой держатель;
   ни pid, ни времени создания у ОС он не спрашивает и к держателю не подключается — подключение вытесняет хозяина. Кто забирает соединение
   (хозяин): boot равен нынешнему, ключ принят и приветствие назвало те же pid и start. Несошедшаяся запись пропускается со строкой журнала.
   Свою запись убирает держатель, и только если в файле всё ещё его holder и start: под тем же id мог встать новый. Запись с чужой
   меткой загрузки доказуемо мертва: её убирает один читатель — Keeper. Он же убирает запись нынешней загрузки, если замок записи взялся
   (держатель убит и не убрал за собой): под взятым замком — запись, пока в файле те же holder и start, затем файл замка. Файл
   замка без записи не трогает никто: так выглядит и держатель, который стартует. Папку программы держит только запись, прошедшая сверку. */

/** Имена файлов записи о процессе в папке procs: запись и её замок; в скобках — поля записи. Имя складывает только порождённое из этой строки. */
export const PROC_FILES = { record: "{id}.json", lock: "{id}.{start}.lock" } as const;

export const ProcRecord = z.object({
  /** чья: "host", "proxy" или номер сессии */
  id: z.string().regex(/^(host|proxy|s-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/),
  owner: z.enum(["keeper", "host"]),
  proto: z.int(),
  /** pid держателя и pid процесса, который он держит */
  holder: z.int(),
  pid: z.int(),
  start: z.int(),
  boot: z.string(),
  port: z.int(),
  key: z.string(),
  /** у части машины — сборка, с которой она запущена: Keeper после своего перезапуска узнаёт по ней, что уже работает */
  build: z.int().optional(),
  /** программы, которыми живёт процесс, с полным путём: пока запись проходит сверку, их папки не удаляются. Путь, а не только имя и
   *  версия: программа может лежать и в папке сборки. Когда все программы лежат по версии, путь выводится из имени и версии — и поле уходит */
  programs: z.array(z.object({ name: ProgramName, version: z.string(), path: z.string() })),
});
export type ProcRecord = z.infer<typeof ProcRecord>;

/* ===== Держатель =====
   TCP на 127.0.0.1, кадр — [тип 1 байт][длина 4 байта, big-endian][данные].
     хозяин → держатель: key — JSON HoldKey, первым; input — [seq 8][строка ввода]; ack — [seq 8]: обработано всё по seq включительно;
       close — закрыть ввод после всего принятого; kill — убить дерево процесса.
     держатель → хозяин: greet — JSON HoldGreet; output — [seq 8][строка вывода]; exit — JSON HoldExit после всего вывода;
       refuse — слово отказа, после него соединение закрыто.
   Вывод. Кусок — целая строка stdout с переводом строки, либо хвост без него перед выходом; склейка кусков по номерам — stdout байт
   в байт. Номера идут с 1 и живут, пока жив держатель. Строка длиннее HOLD.unitMax идёт несколькими кусками подряд, все, кроме
   последнего, — без перевода строки; хозяин склеивает их, разбирает строку целиком и подтверждает её последним куском: подтвердить начало
   раньше значило бы подтвердить и всё до него. Строка не кончилась за HOLD.lineMax — хозяин снимает процесс словом too_large: конца он не
   дождётся, неподтверждённое начало уже заняло весь буфер держателя. После greet держатель шлёт заново всё с acked + 1. Неподтверждённого больше HOLD.bufferMax — держатель не читает
   трубу: процесс ждёт, вывод не теряется. Выход — последняя нумерованная единица: его номер seq — следующий за последним куском.
   «Обработан»: хозяин надёжно записал всё, что кусок породил (ни одной записи, одну или несколько), и его номер — и только потом шлёт
   ack. Кусок без последствий хозяин подтверждает, как только это узнал, следующего не ждёт. Курсор хозяина — HoldCursor; с приветствием
   разбирается holdAdopt, с каждым куском и выходом — holdReader. Держатель после приветствия всегда шлёт заново с acked + 1 из этого
   приветствия; хозяин, чей seen больше acked, шлёт ack seen, как только получил единицу с номером seen — кусок или выход, — нового вывода не ждёт,
   и держатель освобождает буфер, даже если его не будет. Раньше этого куска ack не шлётся: иначе повтор и освобождение гонятся.
   Ввод. Кусок — целая строка ввода, не длиннее HOLD.unitMax; держатель принимает только seq = in + 1, иначе отказ bad_seq. Принятое он
   допишет процессу по порядку; смена хозяина очередь не сбрасывает. Принятого, но не дописанного больше HOLD.inputMax (программа
   не читает ввод) — отказ input_full и соединение закрыто; читать кадры хозяина держатель при этом не перестаёт: «убить» и подтверждения проходят.
   in в приветствии — номер последней целой строки, принятой держателем: кадр, оборванный посреди, он отбрасывает, и в трубе
   процесса лежат только целые строки. Новый хозяин продолжает с in из приветствия. Чтобы строка ввода ушла
   один раз, хозяин до отправки надёжно записывает при ней start держателя и её номер seq; после смены хозяина судит holdSent:
   тот же start и in меньше seq — не принята, слать; in не меньше seq — принята, не повторять; другой start — прежний процесс
   мёртв, исход неизвестен, молча не повторяется.
   Выход. Держатель выходит, когда хозяин подтвердил номер выхода (ack seq) — то есть сохранил его. Хозяина нет дольше HOLD.exitMs
   после выхода процесса — держатель выходит сам: неподтверждённый хвост вывода и код выхода пропадают, в журнале строка об этом
   (срок — нынешний, из кода держателя). Сигнала жизни нет, и срока между кадрами хозяина нет — свободная сессия молчит часами: сроки только у кадра ключа,
   приветствия, записи хозяину и дочитывания начатого кадра. */

export const HOLD = {
  proto: 2,
  frames: { key: "a", input: "i", ack: "r", close: "c", kill: "k", greet: "h", output: "o", exit: "x", refuse: "e" },
  /** кадр и строка: строка с номером занимает кадр целиком. Самая длинная строка движка за 8 дней работы — 2,74 МиБ */
  frameMax: 16 << 20,
  unitMax: (16 << 20) - 8,
  /** строка вывода: два куска — больше держатель без подтверждения не хранит */
  lineMax: 2 * ((16 << 20) - 8),
  /** неподтверждённый вывод и принятый, но не дописанный ввод, байт: не меньше одной строки */
  bufferMax: 32 << 20,
  inputMax: 32 << 20,
  /** сроки, мс: кадр ключа после соединения, приветствие держателя, запись хозяину, ожидание хозяина после выхода процесса */
  keyMs: 10_000,
  greetMs: 5_000,
  writeMs: 10_000,
  exitMs: 60_000,
  /** хвост stderr в кадре выхода, байт до кодирования в JSON: кадр выхода всегда входит в предел; целиком stderr — в журнале */
  stderrMax: 16 << 10,
} as const;

/** Слова отказа держателя: кадром refuse, в выходе (word) или при запуске. */
export const HOLD_WORDS = {
  bad_key: "ключ не тот или не пришёл за срок",
  proto: "хозяин говорит другим номером протокола",
  bad_seq: "номер куска не следующий по порядку",
  too_large: "кадр или строка вывода длиннее предела",
  input_full: "очередь ввода полна: программа не читает ввод",
  /** при запуске, до соединения: держатель пишет слово в stderr и выходит, программа не запущена */
  no_group: "группа процессов ОС недоступна",
  locked: "замок «один на папку» занят другим процессом",
} as const;

export const HoldKey = z.object({ proto: z.int(), key: z.string() });
export const HoldGreet = z.object({
  proto: z.int(),
  /** pid процесса, который держит, и метка старта держателя — те же, что в записи о процессе */
  pid: z.int(),
  start: z.int(),
  /** последний подтверждённый кусок вывода и последний кусок ввода, принятый держателем */
  acked: z.int(),
  in: z.int(),
});
export type HoldGreet = z.infer<typeof HoldGreet>;
export const HoldExit = z.object({
  /** номер выхода: следующий за последним куском вывода */
  seq: z.int(),
  code: z.int().nullable(),
  signal: z.string().nullable(),
  stderr: z.string(),
  os_stop: z.boolean().optional(),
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

/** Режет поток байт на кадры держателя; кадр больше HOLD.frameMax — ошибка. Куски склеиваются один раз на кадр. */
export function holdFrames(on: (type: string, data: Uint8Array) => void): (chunk: Uint8Array) => void {
  let parts: Uint8Array[] = [], size = 0;
  const join = (): Uint8Array => {
    if (parts.length > 1) {
      const all = new Uint8Array(size);
      let at = 0;
      for (const p of parts) all.set(p, at), (at += p.length);
      parts = [all];
    }
    return parts[0] ?? new Uint8Array(0);
  };
  return (chunk) => {
    parts.push(chunk);
    size += chunk.length;
    for (;;) {
      if (size < 5) return;
      // заголовок может лежать на стыке кусков: первый кусок короче пяти байт — склеить
      const head = parts[0]!.length >= 5 ? parts[0]! : join();
      const n = new DataView(head.buffer, head.byteOffset, 5).getUint32(1);
      if (n > HOLD.frameMax) throw new Error(`кадр ${n} байт больше ${HOLD.frameMax}`);
      if (size < 5 + n) return;
      const buf = join();
      on(String.fromCharCode(buf[0]!), buf.subarray(5, 5 + n));
      size -= 5 + n;
      parts = size ? [buf.subarray(5 + n)] : [];
    }
  };
}

/** Курсор хранит каждый хозяин, который переживает свой перезапуск, — и Host, и Keeper (для вывода Host): Keeper пишет {start, seen} в своё
 *  состояние до ack, иначе после его смены держатель Host назовёт acked > 0, курсора не окажется — и это lost.
 *  Курсор хозяина: start — метка старта держателя, чьи куски он читает; seen — последний обработанный кусок. Обработан ли кусок, решает только
 *  сохранённый курсор: кусок после него приходит снова, и хозяин доделывает недописанное (записи разговора узнаёт по источнику {start, seq, i}),
 *  затем одной операцией кладёт остальные последствия и курсор — и подтверждает. */
export type HoldCursor = { start: number; seen: number };

/** Приветствие держателя против сохранённого курсора. Курсора этого держателя нет: читать с начала можно, только если держатель ещё
 *  ничего не подтверждал. Держатель подтвердил больше, чем помнит хозяин (или подтверждал, а курсора нет), — хранилище хозяина потеряло
 *  обработанное: "lost", сессия перезапускается начисто. */
export function holdAdopt(cur: HoldCursor | undefined, greet: Pick<HoldGreet, "start" | "acked">): HoldCursor | "lost" {
  const mine = cur && cur.start === greet.start ? cur : { start: greet.start, seen: 0 };
  return greet.acked > mine.seen ? "lost" : mine;
}

/** Читатель кусков вывода одного соединения: acked — из приветствия, с acked + 1 держатель шлёт. take(seq, seen) для каждого куска и
 *  для выхода (его seq) по порядку приёма, seen — последний обработанный на этот момент: gap — номер не следующий (отказ bad_seq, сессия перезапускается начисто);
 *  skip — уже обработан прежним хозяином (не повторять); take — обработать. Подтверждение — когда seen дошёл до номера. */
export function holdReader(acked: number): (seq: number, seen: number) => "skip" | "take" | "gap" {
  let got = acked;
  return (seq, seen) => {
    if (seq !== got + 1) return "gap";
    got = seq;
    return seq <= seen ? "skip" : "take";
  };
}

/** Ушла ли строка ввода, отмеченная перед отправкой: send — держатель её не принял, слать; sent — принял, не повторять;
 *  unknown — держатель другой, прежний процесс мёртв: исход неизвестен, молча не повторять. */
export const holdSent = (mark: { start: number; seq: number }, greet: Pick<HoldGreet, "start" | "in">): "send" | "sent" | "unknown" =>
  mark.start !== greet.start ? "unknown" : greet.in < mark.seq ? "send" : "sent";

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
    HoldExitMs: HOLD.exitMs,
    HoldStderrMax: HOLD.stderrMax,
    RunLifeMs: RUN_LIFE_MS,
  },
  /** буквы кадров держателя: константы-байты HoldFrame<Имя> */
  bytes: { HoldFrame: HOLD.frames },
  /** слова: константы-строки <Группа><Слово> */
  words: { Word: Object.keys(WORDS), HoldWord: Object.keys(HOLD_WORDS) },
  /** списки слов */
  lists: { StopWords: [...STOP_WORDS] },
  /** имена файлов из полей структуры: функции <Группа><Имя>(запись) */
  names: { ProcFile: { of: "ProcRecord", files: PROC_FILES } },
  structs: { Hello, HelloOk, PlanFile, PlanPart, PlanProgram, Plan, MachinePartStatus, KeeperState, Ready, ProcRecord, HoldKey, HoldGreet, HoldExit, Run, ShellRunIn, ShellRunRef, ShellInfo },
  /** необязательные числа, у которых ноль значим: в Go — указатель, «поля нет» отличимо от нуля */
  zeros: { Run: ["code"] },
  enums: { MachinePart, ProgramName, MachinePartState },
} as const;
