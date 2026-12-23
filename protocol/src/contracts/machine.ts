// Запросы машине: аккаунты, точки, скрипты, сама машина, keeper.
import { Callsign, Done, frame, KeeperAddr, MachineAddr, request, z } from "../define.ts";
import { KeeperState, MachinePart, Run, ShellInfo, ShellRunIn, ShellRunRef } from "../wire.ts";

const toMachine = z.object({ to: MachineAddr });

/* ===== Точки на машине (host-points) ===== */

export const pointsSave = request("points.save", {
  owner: "host-points", target: "session",
  tool: "Сохранить точку сессии в архив сейчас. label — подпись точки; stop — после точки остановить сессию; interrupt — прервать идущий ход перед точкой. Ответ: point — номер точки.", example: {"to":"site@laptop","label":"перед рефакторингом"},
  /** move — точка для переноса на другую машину: ход прерывается, сессия останавливается */
  input: z.object({ to: Callsign, label: z.string().optional(), stop: z.boolean().optional(), interrupt: z.boolean().optional(), move: z.boolean().optional() }),
  /** same — с прошлой точки ничего не изменилось: новая не записана, point — прежняя */
  output: z.object({ point: z.string(), same: z.boolean().optional() }),
});
/* ===== Скрипты (keeper) =====
   Исполняет Keeper машины — обычной и машины для скриптов. Вызывающий называет машину (@laptop): адрес её Keeper по цели запроса ставит вход. */

export const shellRun = request("shell.run", {
  owner: "keeper", target: "keeper",
  tool: "Выполнить скрипт на машине. Бери для команды на другой машине; на своей быстрее обычный Bash. script — текст, cwd — папка, shell — bash, powershell, pwsh или node, stdin — ввод скрипта, timeout — предел работы в секундах, wait — ждать конца до стольких секунд (иначе вернётся номер запуска, запуск идёт в фоне: о его конце придёт <fleet kind=\"news\">). Файлы, которые скрипт положит в папку из переменной SB_OUT, вернутся в ответе; картинки — изображениями. Ответ: run — номер запуска, state, code, out — всё, что напечатано, по порядку; нужен чистый вывод — уведи ошибки сама: 2>файл.", example: {"to":"@server","script":"df -h","wait":30},
  input: z.object({ to: MachineAddr, ...ShellRunIn.shape }),
  output: Run,
});
export const shellWait = request("shell.wait", {
  owner: "keeper", target: "keeper", tool: "Дождаться конца запуска скрипта: run — номер запуска из shell_run, wait — сколько секунд ждать. Ответ — как у shell_run.", example: {"to":"@server","run":"r3k1"}, reads: true,
  input: z.object({ to: MachineAddr, ...ShellRunRef.shape }), output: Run,
});
export const shellKill = request("shell.kill", {
  owner: "keeper", target: "keeper", tool: "Снять запуск скрипта: run — номер запуска из shell_run.", example: {"to":"@server","run":"r3k1"},
  input: z.object({ to: MachineAddr, run: z.string() }), output: Run,
});
export const shellInfo = request("shell.info", {
  owner: "keeper", target: "keeper", tool: "Что это за машина: ОС, оболочки, папка пользователя.", example: {"to":"@laptop"}, reads: true,
  input: toMachine,
  output: ShellInfo,
});

/* ===== Машина (host-machine) ===== */

export const machineDirs = request("machine.dirs", {
  owner: "host-machine", target: "machine",
  input: z.object({ to: MachineAddr, path: z.string().optional() }),
  output: z.object({ path: z.string(), dirs: z.array(z.string()), recent: z.array(z.string()).optional() }),
});
export const JournalLine = z.object({ t: z.number(), part: z.string(), level: z.enum(["info", "warn", "error"]), msg: z.string() }).loose();
export const machineJournal = request("machine.journal", {
  owner: "host-machine", target: "machine", tool: "Журнал машины: строки Host, Keeper и держателей, новые первыми. part — чей (host, keeper), level — info, warn или error, session — только об этой сессии, before и since — время в мс, limit — сколько строк. Ответ: lines и cut — true, когда вошло не всё: дальше читай с before — временем последней строки.", example: {"to":"@laptop","level":"warn","limit":50}, reads: true, long: { list: "lines" },
  input: z.object({
    to: MachineAddr, part: z.string().optional(), level: z.enum(["info", "warn", "error"]).optional(), before: z.number().optional(), limit: z.number().optional(),
    /** только строки этого сквозного номера запроса; имя trace занято конвертом */ of: z.string().optional(),
    /** только строки этой сессии */ session: Callsign.optional(),
    /** не раньше этого времени, мс */ since: z.number().optional(),
    /** вид строки: stop — остановки и сбои, refuse — отказы запросам, note — остальное */ kind: z.enum(["stop", "refuse", "note"]).optional(),
  }),
  output: z.object({ lines: z.array(JournalLine), cut: z.boolean() }),
});

/** Числа Host за минуту: сессии по состояниям, очередь ввода, время ответа провайдера (до первых заголовков), сбои и возобновления процессов. */
export const HostMetrics = z.object({
  at: z.number(),
  /** сколько сессий в каждом состоянии */
  sessions: z.record(z.string(), z.number()),
  /** сообщений, ждущих во вводе всех сессий */
  queue: z.number(),
  provider: z.object({ n: z.number(), p50: z.number(), p95: z.number(), failed: z.number(), retries: z.number() }),
  /** процесс claude вышел сам; из них возобновлено */
  crashes: z.number(),
  resumes: z.number(),
});
export type HostMetrics = z.infer<typeof HostMetrics>;

/* ===== Keeper ===== */

export const keeperState = request("keeper.state", {
  owner: "keeper", target: "keeper", tool: "Состояние Keeper машины: какая сборка Host стоит, работает ли он.", example: {"to":".keeper@laptop"}, reads: true,
  input: z.object({ to: KeeperAddr }),
  /** host — то же, что часть host в parts, прежними словами: не читает никто. Служба машины шлёт его, пока рабочий флот может вернуться на службы, где
   *  поле обязательно; уйдёт отсюда и из неё следующей выкладкой после этой (pmx6r0757-w1205) */
  output: KeeperState.partial({ host: true }),
});

/** Перезапустить часть машины той же сборки: остановить и запустить; упавшую — поднять. Сессии живут в держателях. Себя Keeper так не
 *  перезапускает: его ведёт служба ОС. Части нет в плане машины — not_found. Только владелец машины или админ. */
export const partRestart = request("part.restart", {
  owner: "keeper", target: "keeper", ownerOnly: true, tool: "Перезапустить часть машины: to — keeper вида .keeper@laptop, part — host или proxy. Упавшую часть (failed) поднимает. Сессии не останавливаются.", example: {"to":".keeper@laptop","part":"host"},
  input: z.object({ to: KeeperAddr, part: MachinePart.exclude(["keeper"]) }), output: Done,
});

/** «Спроси план»: служба выпусков → Keeper, без данных. */
export const planChanged = frame<{}>("plan.changed", { owner: "builds" });
/** Виды «изменилось»: что перечитать и какая служба это шлёт. to — кому идёт вид: машинам или открытым страницам; named — у вида есть имя.
 *  Строка таблицы — один вид одного хозяина: служба перестала слать — строка удаляется, функции ниже не меняются. */
export const CHANGED = {
  /** ключи флота и их порядок */
  keys: { owner: "keys", to: "host", named: false },
  /** правила переписывания запросов к моделям */
  rewrite: { owner: "rewrite", to: "host", named: false },
  /** человек нажал «обновить лимиты»: кадр несёт час нажатия at — посредник машины пробует аккаунты, чьи окна старше него */
  limits: { owner: "keys", to: "host", named: false },
  /** память проекта в git, имя — репозиторий вида владелец/имя: в его ветке новый коммит — машина получает ветку и отдаёт сессиям разницу */
  memory: { owner: "memory", to: "host", named: true },
  /** число книги метрик ушло от цели или вернулось в неё, имя — проект: отдыхающую сессию оно может будить */
  book: { owner: "book", to: "host", named: true },
  /** страница вошла или вышла: записи флота прежние, сменилось лишь, кто на связи */
  presence: { owner: "fleet", to: "page", named: false },
  /** мастерская проекта: тикеты, определение, пауза; имя — проект: чтения других проектов прежние */
  workshop: { owner: "workshop", to: "page", named: true },
} as const;
export type ChangedKind = keyof typeof CHANGED;
type NamedKind = { [K in ChangedKind]: (typeof CHANGED)[K]["named"] extends true ? K : never }[ChangedKind];
export type Changed = { kind: ChangedKind; name?: string; /** час события, мс: у вида limits */ at?: number };
/** Поле what кадра changed: вид или «вид/имя». Службы строят его этой функцией, Host разбирает парной changedKind. */
export function changedWhat(kind: NamedKind, name: string): string;
export function changedWhat(kind: Exclude<ChangedKind, NamedKind>): string;
export function changedWhat(kind: ChangedKind, name?: string): string {
  return name === undefined ? kind : `${kind}/${name}`;
}
/** Разбор what в объявленный вид; строка вне видов, вид без своего имени или с чужим — null. */
export function changedKind(what: unknown): Changed | null {
  if (typeof what !== "string") return null;
  const cut = what.indexOf("/");
  const kind = cut < 0 ? what : what.slice(0, cut);
  if (!Object.hasOwn(CHANGED, kind)) return null;
  const name = cut < 0 ? undefined : what.slice(cut + 1);
  if (CHANGED[kind as ChangedKind].named ? !name : name !== undefined) return null;
  return name === undefined ? { kind: kind as ChangedKind } : { kind: kind as ChangedKind, name };
}
/** «Изменилось»: служба сменила свои записи. Машинам кадр идёт с what — Host перечитывает названное;
 *  страницам чьи записи, говорит адрес from (serviceOf), what — только вид для страниц (to). at — час события, мс: его несёт вид limits. */
export const changed = frame("changed", { owner: "platform", payload: z.object({ what: z.string().refine((w) => !!changedKind(w), "what — объявленный вид (CHANGED)").optional(), at: z.number().optional() }) });

/* ===== Порт двери ===== */

// Порт двери части машины: её адрес помнят живые процессы сессий, поэтому новая сборка садится на прежний порт. Первый порт берётся ниже
// тех, что ОС раздаёт сама (Linux — с 32768, Windows и macOS — с 49152): порт из раздаваемых за время смены сборок занимало любое исходящее
// соединение, и новая сборка не вставала (hz-win11, 27 нояб.).
const PORT_LOW = 20_000, PORT_SPAN = 10_000;
/** Сколько портов пробует первый старт: заняты все — дело не в порте. */
const PORT_TRIES = 50;
/** Порт не достался: занят другим; у Windows — ещё и отдан системе (зарезервированный диапазон). */
const PORT_TAKEN = ["EADDRINUSE", "EACCES"];

/** Сервер Node, http или net: столько от него здесь нужно. */
type Listener = { once(event: string, on: (e: Error) => void): unknown; off(event: string, on: (e: Error) => void): unknown; listen(port: number, host: string, on: () => void): unknown };
const listen = (server: Listener, port: number) =>
  new Promise<number>((done, failed) => {
    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => (server.off("error", failed), done(port)));
  });

/** Сервер слушает 127.0.0.1: was — прежний порт, другого не берёт: не достался — отказ; 0 — адреса ещё никто не знает: первый свободный. */
export async function openPort(server: Listener, was: number): Promise<number> {
  if (was) return listen(server, was);
  for (let left = PORT_TRIES; ; ) {
    try {
      return await listen(server, PORT_LOW + Math.floor(Math.random() * PORT_SPAN));
    } catch (e) {
      if (!--left || !PORT_TAKEN.includes((e as { code?: string }).code ?? "")) throw e;
    }
  }
}
