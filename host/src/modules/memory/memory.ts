// Память проекта у сессии — папка в git. Есть она у каждой сессии проекта, у которого названа папка; у сессии без проекта и у проекта
// без папки памяти нет — об этом ей говорят инструкции сервера флота.
// Папки сессии — общая папка флота и папка проекта в одном репозитории: адрес «репозиторий/папка» — поле repo записи проекта
// (её хранит флот, ставит project_set), общая папка — подпапка fleet того же репозитория. Мастерская проекту не нужна.
// На машине — клон на репозиторий и рабочая копия на сессию (её папки): копия создаётся с запуском процесса и убирается с сессией.
// Доставка — вложением в очередь ввода, без системного промпта и точек хода: память целиком — перед первым ходом процесса и после
// отметки сжатия или очистки в разговоре; «память изменилась» — когда ветка ушла вперёд (кадр «изменилось» вида memory и
// восстановление связи): разница между коммитом, с которым память дана сессии, и нынешним, по её тегам.
// Формат записи, раскладка папки и текст сообщения — дело @memory/core, git — @memory/git: здесь — сессии, очередь и вход в git.
// Запись: всё, что сессия изменила в папках копии, — её запись. После вызова инструмента, который мог менять файлы, и в конце хода
// копия уходит в ветку: коммит, сведение, проверка ядра по каждой папке, отправка. Судья — здесь: кто вправе писать, словари
// проекта, слово человека (его сессия называет инструментом memory_word). Отказ, несведённые правки и замечания — автору обычным
// сообщением флота; о новом коммите машина говорит службе, та — машинам флота кадром «изменилось».
// Экран: реестр, журнал, поиск и «что получит сессия» машина отдаёт по запросу из своего клона — ветка получена, копий сессий
// запрос не трогает; слово человека с устройства приходит от службы и идёт в ветку той же записью, рабочей копии ей не нужно.
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { Worker } from "node:worker_threads";
import { QUEUE_DAYS, check, fixed as fixedOf, FLEET, home, inRoot, keyOf, layout, memoryChanged, memoryMessage, type Note, parse, placed, say, type Section, sectionText, skillsOf, type Verdict, undoes, words as wordsOf } from "@memory/core";
import { addCopy, agreed, branch, changed, clone, type Commit, type Copy, count, type Entry, fetch, folder, type Folder, GitError, history, isAside, message as commitWords, put as putFiles, readCopy, receive, removeCopy, type Repo, said as wordIn, texts as textsAt, unsent, type Unsent, waiting, write, type Writing, replaced, type Replaced } from "@memory/git";
import { CALL_MS, writesMemory, Held, type InputOf, isReady, isUp, kindOf, type LogEntry, MEMORY, type MemoryDoc, type MemoryPart, memoryPushed, memoryUnsent, message, peopleList, personOf, READ_MS, githubToken, type Ref, Refusal, type Said, type Say, type TalkRecord, talkWord, within } from "@sb/protocol";
import type { ChatApi } from "../chat/contract.ts";
import type { PointsApi } from "../points/contract.ts";
import { anew, type Ctx, type HostApi, type Module, type QueryPart, type SessionApi, wiped } from "../../core/contract.ts";
import { dictionaryOf } from "../work/contract.ts";

/** Ветка памяти в репозитории. */
const BRANCH = "main";
/** Отметка Given.torn: автору сказано, что в файлах его копии метки несведённой правки. */
const MARKED = "метки";
/** Правка другого автора свежая, пока моложе суток. */
const FRESH_MS = 86_400_000;
/** То же о записи, которая не ушла из-за сбоя. */
const FAILED = "сбой";
/** Имя вложения памяти в очереди ввода. */
const ATTACH = "memory";
/** Разделы памяти целиком: по этому перечню она собирается, он же — в метке целого (fullOf). */
const SECTIONS = ["instructions", "records", "skills"] as const;


/** Где память проекта: репозиторий владелец/имя и папки сессии в нём — общая, затем проекта. */
type Place = { repo: string; roots: string[] };
/** Рабочая копия на диске: чья она — проекта, на чью папку заведена. */
type Placed = { repo: string; dir: string; project: string };
/** Раздел сессии: её рабочая копия и что ей дано. at — коммит ветки, с которым сессии дана память; whole — номер вложения
 *  «память целиком», которое ход ещё мог не взять: следующее целое его снимает. */
/** Память целиком и из чего она собрана: число записей и пути файлов инструкций — по ним видно в журнале, что дошло до ввода сессии. */
/** can — сказано ли сессии «пишешь». */
type Whole = { text: string; can: boolean; made: { records: number; instructions: string[] } };
type Told = { at: string; full: string };
type Given = Place & {
  at: string; whole?: string;
  /** слово человека, названное сессией: действует только на записи хода, который шёл, когда оно названо (turn — место начала хода) */
  word?: Said & { turn: number };
  /** какому разговору и какая память дана целиком: разговор харнеса, теги и право писать. Продолженный разговор с тем же получает разницу */
  full?: string;
  /** то же о прежних разговорах харнесов сессии, каждый со своим коммитом: сессия вернулась к своему — разница идёт от него */
  were?: Told[];
  /** о каком споре с веткой сказано автору: пока он тот же, второй раз не говорится */
  apart?: string;
  /** правка копии, которой судья отказал или которая не свелась: её снимок и слово, с которым её судили. Пока те же — второй раз не судится */
  held?: { tree: string; word?: string };
  /** о чём автору уже сказано — о метках в файлах или о замке git: пока это так, второй раз не говорится */
  torn?: string;
  /** чего из копии в ветке не было, когда компьютер засыпал: на новом под тем же именем копия встаёт с этой правкой */
  unsent?: Unsent;
};
/** Исход проверки принятой записи — по всем папкам копии; пути — от корня репозитория. */
type Passed = Extract<Verdict, { ok: true }>;

/** Сравнение двух коммитов ветки: папки «было» и «стало», разобранные ядром, и чьи строки между ними ушли; key — папки и оба коммита. */
type Compared = Record<"was" | "now", Folder> & { key: string; gone: Replaced[] };
/** Счёт процессов git одной операции. */
type Cost = { git: number };
/** Внешнее запуска под одним сроком — см. outerOf; late — срок вышел. */
type Outer = { late: AbortSignal; wait: <T>(ask: () => Promise<T>) => Promise<T> };
/** Ветка в клоне получена: cold — клон создан этим получением; во что оно обошлось — процессы git и время. */
type Branch = Cost & { cold: boolean; ms: number };

const same = (a: Place, b: Place) => a.repo === b.repo && a.roots.join("\n") === b.roots.join("\n");
/** Пути папки — от корня копии: по ним сессия открывает файлы. */
const from = (root: string, entries: Entry[]): Entry[] => entries.map((e) => ({ path: inRoot(root, e.path), text: e.text }));
/** Папки памяти одной: пути — от корня копии. */
const joined = (folders: (Folder & { root: string })[]): Folder => Object.fromEntries(SECTIONS.map((k) => [k, folders.flatMap((f) => from(f.root, f[k]))])) as Folder;
/** Сообщение «память целиком» из этих файлов; dir — где их откроет читатель. */
const messageOf = (p: Place, all: Folder, o: { dir: string; writes: boolean; tags?: string[] }): string => memoryMessage({
  project: basename(p.roots.at(-1)!) || basename(p.repo), dir: o.dir, writes: o.writes, records: all.records, skills: all.skills,
  ...(all.instructions.length ? { instructions: all.instructions } : {}),
  ...(o.tags?.length ? { tags: o.tags } : {}),
});
/** Сравнение путей: у Windows регистр букв в пути не значит ничего. */
const low = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);
/** Сколько коммитов несёт один ответ журнала. */
const LOG_PAGE = 100;
/** Сколько потоку поиска даётся на один шаблон. */
const GREP_MS = 2_000;
/** Сколько запуск, которому есть с чем встать, ждёт внешнего. Меньше предела вклада у ядра (12 с): остаток — на чтение своей копии. */
const OUTER_MS = 5_000;
/** Поток поиска: есть ли в каждом тексте строка, где шаблон совпал. */
const SCAN = `const { parentPort, workerData: { pattern, texts } } = require("node:worker_threads");
const re = new RegExp(pattern, "iu");
parentPort.postMessage(texts.map((t) => t.split("\\n").some((l) => re.test(l))));`;
/** Секции записи со знаком по ключам — с подписью «состояние и слова»: по ней в истории находят коммит, который секцию такой сделал.
 *  Запись, закреплённая целиком, — одна часть с ключом "". */
function signed(text: string): Map<string, { s: Section; sig: string }> {
  const rec = parse(text), all = rec.head?.whole ? fixedOf(text).map((s) => ["", s] as const) : rec.sections.filter((s) => s.state !== "work").map((s) => [keyOf(s), s] as const);
  return new Map(all.map(([k, s]) => [k, { s, sig: `${s.state} ${wordsOf(s)}` }]));
}

/** Что запись положила: пути, записи и сайты — поля сигнала службе о коммите. */
type Put = { paths: string[]; records: { path: string; name: string; kind: string }[]; sites: string[] };

export function make(o: { /** адрес репозитория для git; тест даёт папку */ url?: (repo: string) => string } = {}): Module {
  const url = o.url ?? ((repo: string) => `https://github.com/${repo}.git`);
  let host: HostApi;
  /** копии сессий на диске: позывной → репозиторий и папка. Поднимается из разделов сессий; по нему копия убирается, когда сессии уже нет */
  const copies = new Map<string, Placed>();
  /** память целиком, собранная к запуску процесса: уходит во ввод, когда процесс готов */
  const texts = new Map<string, Whole>();
  /** очередь операций клона: рабочие копии делят его ссылки. Операции идут по одной, раньше других — открытие сессии и запись (first): у них
   *  предел вклада в запуск и ждущий автор. За ними чтение экрана (screen): открытый экран шлёт их десятками по 1–2 с, и десять открытий за
   *  ними в предел не уложились (23 дек.: ждали до 32 с). Последней — раздача правок ветки живым сессиям (later): коммит раздаётся каждой копии,
   *  и на машине с десятками копий это секунды очереди (18 дек.: 34 копии — 11 с); экран её не ждёт. */
  type Turn = "first" | "screen" | "later";
  type Job = { key?: string; run: () => Promise<void>; answer: Promise<unknown> };
  /** branch — последнее получение ветки, поставленное в очередь (fetched) */
  type Line = { busy: boolean; empty: Array<() => void>; branch?: Promise<Branch>; compared?: Compared } & Record<Turn, Job[]>;
  const lines = new Map<string, Line>();
  const lineOf = (repo: string): Line => lines.get(repo) ?? lines.set(repo, { busy: false, first: [], screen: [], later: [], empty: [] }).get(repo)!;
  /** Операция — в очередь клона. key — что она делает: ждущая с тем же ключом сделает и эту просьбу, ответ у них один. Начатая не в счёт:
   *  того, о чём просят сейчас, она могла не застать. */
  function inLine<T>(repo: string, fn: () => Promise<T>, { turn = "first", key }: { turn?: Turn; key?: string } = {}): Promise<T> {
    const line = lineOf(repo), waits = key === undefined ? undefined : line[turn].find((j) => j.key === key);
    if (waits) return waits.answer as Promise<T>;
    const next = (): void => {
      const job = line.first.shift() ?? line.screen.shift() ?? line.later.shift();
      line.busy = !!job;
      if (job) void job.run().then(next);
      else {
        line.compared = undefined;
        for (const done of line.empty.splice(0)) done();
      }
    };
    let run!: Job["run"];
    const answer = new Promise<T>((done, fail) => (run = () => (async () => fn())().then(done, fail)));
    line[turn].push({ key, run, answer });
    if (!line.busy) {
      line.busy = true;
      // со следующего такта: сигнал о ветке обходит все сессии разом, и получение ветки у них одно
      queueMicrotask(next);
    }
    return answer;
  }

  /** Обещание, которое ждут позже: отказ до этого не считается необработанным. */
  const quietly = <T>(p: Promise<T>): Promise<T> => (p.catch(() => {}), p);

  /** Начатые операции клонов кончены. */
  const settled = async () => void (await Promise.all([...lines.values()].map((l) => l.busy && new Promise<void>((done) => l.empty.push(done)))));

  /** Получение ветки в клон — одно на всех, кто ждёт его в очереди клона: сессий у репозитория много, ветка одна. Кто пришёл, когда
   *  получение уже идёт, встаёт на следующее: коммит, о котором ему сказали, идущее могло не застать. Клона нет — он создаётся. */
  const fetched = (repo: string): Promise<Branch> => (lineOf(repo).branch = quietly(inLine(repo, async () => {
    const cost = { git: 0 }, from = host.clock.now();
    const r = { ...local(repo, cost), env: await auth(repo) };
    // свежий клон уже несёт нынешнюю ветку: получать её следом незачем
    const cold = await online(repo, clone(r, host.signal));
    if (!cold) await online(repo, fetch(r, host.signal));
    return { cold, git: cost.git, ms: host.clock.now() - from };
  }, { key: "fetch" })));
  /** Последнее получение ветки — ради его отказа: получения идут раньше чтений экрана и раздач, и к началу такой операции оно уже кончено.
   *  Спрашивают первым делом, в одном такте с началом: получение, поставленное позже, ждало бы её саму. */
  const received = (repo: string) => lineOf(repo).branch;

  /** Токены приложения GitHub флота по репозиториям: токен служит до своего срока, новый берётся, когда до срока осталось меньше предела
   *  одной команды git. */
  const tokens = new Map<string, { token: string; expires: number }>();
  /** Окружение команды git с токеном репозитория владелец/имя: заголовок входа — настройкой из окружения, не аргументом. */
  async function auth(repo: string): Promise<Record<string, string>> {
    let t = tokens.get(repo);
    if (!t || host.clock.now() >= t.expires - CALL_MS) tokens.set(repo, (t = await within(host.call(githubToken, { repo }), READ_MS, `служба не дала вход в ${repo} в предел`, host.clock)));
    return {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: "http.https://github.com/.extraHeader",
      GIT_CONFIG_VALUE_0: `Authorization: basic ${Buffer.from(`x-access-token:${t.token}`).toString("base64")}`,
    };
  }
  /** Команда git, которая ходит в сеть: отказала — токен репозитория не держим до его срока, следующая возьмёт новый. Доступ приложения к
   *  репозиторию мог смениться, а со словами git это не различить. */
  const online = <T>(repo: string, work: Promise<T>): Promise<T> => work.catch((e: unknown) => {
    if (e instanceof GitError) tokens.delete(repo);
    throw e;
  });
  const cloneOf = (repo: string) => join(host.dataDir, "memory", "clones", repo.replace("/", "__"));
  const dirOf = (s: SessionApi) => join(host.dataDir, "memory", "copies", s.serial);
  /** Репозиторий без входа в сеть: чтение копии и её снятие. cost — счёт процессов git операции. */
  const local = (repo: string, cost?: Cost): Repo => ({ url: url(repo), branch: BRANCH, clone: cloneOf(repo), limit: CALL_MS, ...(cost ? { ran: () => void cost.git++ } : {}) });
  /** вызовы инструментов, которые могли изменить копию и чьего результата сессия ещё ждёт: позывной → номера вызовов */
  const calls = new Map<string, Set<string>>();
  const copyOf = async (s: SessionApi, p: Place, cost?: Cost): Promise<Copy> => ({ ...local(p.repo, cost), env: await auth(p.repo), dir: dirOf(s), roots: p.roots, author: { name: s.callsign, email: s.callsign } });
  /** Сбой операции — в журнал словами. git не взял замок (его оставил git, оборванный выходом Host по сроку или падением) — это
   *  не несведённые правки: слово «locked» и ответ автору с путём замка; сам замок модуль не убирает. */
  const warn = (s: SessionApi, what: string) => (e: unknown) => {
    const lock = e instanceof GitError ? e.lock : undefined;
    host.log.warn("memory", { callsign: s.callsign, word: lock ? "locked" : ((e as Refusal).word ?? "error"), why: `${what} — ${(e as Error).message}` });
    const told = `git не взял замок ${lock}`;
    if (!lock || s.store<Given>().get()?.torn === told) return;
    s.store<Given>().update((cur) => cur && { ...cur, torn: told });
    answer(s, `Память проекта: ${what} — ${told}: его держит идущий git или оставил оборванный. Это не несведённые правки в твоих файлах. Убедись, что git в копии не идёт, и удали файл замка: следующая запись и получение правок пройдут.`);
  };

  /** Папки памяти проекта: адрес — поле repo записи проекта; читается у флота в момент нужды, у себя модуль его не держит. Проекта нет
   *  или папка у него не названа — null. Адрес сменили — сессия получает новую папку со следующим запуском процесса: записи проектов
   *  машинам кадром не приходят. */
  async function placeOf(project: string | undefined): Promise<Place | null> {
    if (!project) return null;
    const { projects } = await within(host.call(peopleList, {}), READ_MS, "флот не назвал проекты в предел", host.clock);
    return home(projects.find((p) => p.id === project)?.repo ?? "");
  }
  /** То же для запроса экрана: папки нет — отказ словом. */
  async function placeFor(project: string): Promise<Place> {
    const at = await placeOf(project);
    if (!at) throw new Refusal("no_memory_dir", `у проекта ${project} нет папки в git: её ставит project_set {project, repo} — repo вида владелец/имя/папка`);
    return at;
  }

  /** Проекту — о правке, которая в ветку не ушла. Ответа очередь клона не ждёт. */
  const tellUnsent = (o: InputOf<typeof memoryUnsent>) => void host.call(memoryUnsent, o).catch((e: unknown) => host.log.warn("memory", { callsign: o.by, word: (e as Refusal).word ?? "error", why: `о неотправленной правке памяти проект не узнал — ${(e as Error).message}` }));

  /** Убрать копию с диска. Правка, которая в ветку не ушла, остаётся: копия отложена рядом, путь — в журнале и событием проекту: автора, который
   *  её отправил бы, уже нет. Клона нет — убирается папка.
   *  fresh — копию завёл этот же вклад в запуск и не довёл. */
  const discard = (c: Placed, by: string, fresh = false) => inLine(c.repo, async () => {
    if (!existsSync(c.dir)) return;
    const aside = existsSync(join(cloneOf(c.repo), ".git")) ? await removeCopy({ ...local(c.repo), dir: c.dir }, host.signal, { fresh }) : await rm(c.dir, { recursive: true, force: true });
    if (aside) {
      host.log.error("memory", { callsign: by, word: "unsent", why: `копия памяти не убрана: в ней правка, которая в ветку не ушла, — ${aside.files.join(", ")}`, dir: aside.dir });
      tellUnsent({ project: c.project, by, ...aside });
    } else host.log.info("memory", { why: "copy_removed", dir: c.dir });
  });

  /** Рабочая копия сессии к запуску процесса: нет — клон и копия на нынешней ветке; есть — получает правки ветки. Ветка недоступна
   *  или не пришла в срок внешнего, а копия есть — сессия идёт с тем, что на диске: разницу принесёт следующий сигнал. */
  async function prepare(s: SessionApi, p: Place, signal: AbortSignal, outer: Outer, cost: Cost, took: Record<string, number>): Promise<Given> {
    const kept = s.store<Given>().get(), dir = dirOf(s);
    // адрес папки проекта сменился — копия прежнего адреса убирается
    if (kept && !same(kept, p)) await discard(copies.get(s.callsign) ?? { repo: kept.repo, dir, project: s.spec.project! }, s.callsign);
    /** Ветка получена — шаг копии в очереди репозитория. */
    const step = <T>(name: string, fn: (c: Copy) => Promise<T>): Promise<T> => {
      const branch = quietly(fetched(p.repo).then((b) => ((cost.git += b.git), (took[b.cold ? "clone" : "fetch"] = b.ms))));
      return inLine(p.repo, async () => {
        await branch;
        const c = await copyOf(s, p, cost), from = host.clock.now();
        return fn(c).finally(() => (took[name] = host.clock.now() - from));
      });
    };
    // компьютер новый, а сессия уснула с правкой, которой в ветке нет: копия встаёт такой, какой была
    const left = kept && same(kept, p) && !existsSync(dir) ? kept.unsent : undefined;
    if (left) await step("copy", (c) => addCopy(c, signal, left));
    const mine = kept && same(kept, p) && existsSync(dir) ? kept : undefined;
    const at = mine
      ? await outer.wait(() => step("receive", (c) => receive(c, AbortSignal.any([signal, outer.late]), { fetched: true }))).then((r) => r.at ?? mine.at, (e: unknown) => (warn(s, "правки ветки не получены: память — какая есть в копии")(e), mine.at))
      : await step("copy", (c) => addCopy(c, signal));
    // копия та же — и всё, что о ней известно: неотправленный коммит, сказанное автору
    const given: Given = { ...mine, ...p, at, unsent: undefined, ...(kept?.whole ? { whole: kept.whole } : {}) };
    s.store<Given>().set(given);
    copies.set(s.callsign, { repo: p.repo, dir, project: s.spec.project! });
    return given;
  }

  /** Срок внешнего — флота и получения ветки — у запуска, которому есть с чем встать: копия и данная память на диске. Срок один на все
   *  вопросы: вышел — ждущий отпадает, следующий не задаётся. У остальных запусков срок — предел вклада у ядра. */
  function outerOf(own: boolean): Outer {
    const late = new AbortController(), end = host.clock.now() + OUTER_MS;
    const gone = () => (late.abort(), new Refusal("timeout", `флот и ветка памяти не ответили за ${OUTER_MS / 1000} с`));
    return { late: late.signal, wait: (ask) => (!own ? ask() : late.signal.aborted ? Promise.reject(gone()) : within(ask(), end - host.clock.now(), gone, host.clock)) };
  }

  /** Память целиком текстом: папки копии как они лежат на диске — общая, затем проект. Индекс и закреплённое собираются из файлов сейчас.
   *  made — из чего она собрана: идёт в строку журнала о том, что память встала во ввод. */
  async function whole(s: SessionApi, g: Given, writes: boolean, signal = host.signal, cost?: Cost): Promise<Whole> {
    const dir = dirOf(s);
    const all = joined(await readCopy({ ...local(g.repo, cost), dir, roots: g.roots }, signal));
    return { text: messageOf(g, all, { dir, writes, tags: s.spec.tags }), can: writes, made: { records: all.records.length, instructions: all.instructions.map((f) => f.path) } };
  }

  /** Вложение памяти — во ввод сессии: хода оно не начинает. Память целиком несёт всё, что несло прежнее целое, которое ход не взял, — то снимается. */
  function put(s: SessionApi, text: string, full?: Whole): void {
    const g = s.store<Given>().get();
    if (!g) return;
    if (full && g.whole) void s.cancel(g.whole).catch(() => {});
    const uuid = randomUUID();
    s.input(text, { attach: ATTACH, uuid });
    if (full) s.store<Given>().set({ ...g, whole: uuid, full: fullOf(s, full.can) });
  }
  /** Из чего собрано целое: другое — продолженному разговору память придёт целиком заново. */
  const fullOf = (s: SessionApi, can: boolean): string => JSON.stringify([s.info.sessionId, s.spec.tags ?? [], can, SECTIONS]);
  /** Разговор харнеса, которому память дана; право писать, с которым она дана. */
  const talkOf = (t: { full: string }): string => (JSON.parse(t.full) as [string])[0];
  const CAN = 2; // место права в метке целого — см. fullOf
  const canOf = (t: { full: string }): boolean => (JSON.parse(t.full) as unknown[])[CAN] as boolean;
  /** Метка того же целого с другим правом: из чего оно собрано, остаётся как было. */
  const withCan = (t: { full: string }, can: boolean): string => JSON.stringify((JSON.parse(t.full) as unknown[]).with(CAN, can));

  /** Модель сменили на ходу: право писать память у новой другое — сессия узнаёт об этом строкой. */
  async function rights(s: SessionApi): Promise<void> {
    const can = await writes(s, true), g = s.store<Given>().get();
    if (!g?.full || canOf({ full: g.full }) === can) return;
    s.store<Given>().set({ ...g, full: withCan({ full: g.full }, can) });
    put(s, memoryChanged({ was: [], now: [], writes: can }));
  }

  /** Память целиком живой сессии заново: контекст модели начат с нуля или у сессии сменили теги. */
  function again(s: SessionApi, why: string): void {
    const g = s.store<Given>().get();
    if (!g) return;
    // словарь спрашивается вне очереди репозитория: медленный ответ служб её не держит
    void writes(s, false).then((can) => inLine(g.repo, async () => {
      const w = await whole(s, g, can);
      put(s, w.text, w);
      host.log.info("memory", { callsign: s.callsign, why, at: g.at, ...w.made });
    })).catch(warn(s, "память целиком не собрана"));
  }

  /** Ветка ушла вперёд: клон получает её, копия — правки, сессии уходит разница между тем, что ей дано, и нынешним — по её тегам. */
  function news(s: SessionApi, repo: string): void {
    void fetched(repo);
    void inLine(repo, async () => {
      // Host останавливается: раздача отпадает молча, до входа в сеть и до git — сессия получит разницу с тем, что ей дано, после запуска
      if (host.signal.aborted) return;
      await received(repo)!.then(() => told(s)).catch(warn(s, "правки ветки не получены"));
    }, { turn: "later", key: s.callsign });
  }
  /** letter — письмо автору о его записи: уходит, когда git машины с копией кончил, — команда, которую письмо велит, замка уже не встретит. */
  async function told(s: SessionApi, letter?: string): Promise<void> {
    const g = s.store<Given>().get(), say = () => void (letter && answer(s, letter));
    if (!g || !isReady(s.state)) return say();
    let c: Copy, got: Awaited<ReturnType<typeof receive>>;
    try {
      c = await copyOf(s, g);
      got = await receive(c, host.signal, { fetched: true });
    } finally {
      say();
    }
    // отказанная правка спорит с веткой: до сессии не доходит ничья правка, и вывести копию может только автор. Правку посреди шага и файл с
    // метками сведёт ближайшая запись — о них письма нет
    const apart = g.held && g.torn !== MARKED ? got.files?.join(", ") : undefined;
    if (apart !== g.apart) s.store<Given>().update((cur) => cur && { ...cur, apart });
    if (apart && apart !== g.apart) {
      host.log.warn("memory", { callsign: s.callsign, word: "stuck", why: `копия не свелась с веткой: ${apart}` });
      answer(s, `Правки памяти от других сессий к тебе не доходят: твоя правка, которая в ветку не ушла, спорит с чужой — ${apart}. Поправь файл в копии ${dirOf(s)} — следующая запись начнёт сведение и покажет оба текста; твоя правка не нужна — верни файлу текст ветки: git checkout origin/${c.branch} -- путь.`);
    }
    if (got.at) await advance(s, c, got.at);
    // правка осталась в копии: ветка не отвечала, Host останавливался, гонка. Хода нет — своей записи ей не дождаться; отказанную отправит автор
    if ((got.unsent || got.files) && !g.held && !s.info.turn) await sent(s, undefined, true);
  }
  /** Папки на двух коммитах — на том, что сессии дан, и на нынешнем. Сессии репозитория почти всегда стоят на одном, поэтому сравнение у раздачи одно:
   *  лежит при очереди клона и уходит, когда она опустела. Зовут его только из этой очереди. */
  async function compared(c: Copy, { repo, roots, at }: Given, to: string): Promise<Compared> {
    const line = lineOf(repo), key = JSON.stringify([roots, at, to]);
    if (line.compared?.key !== key) {
      const diff = await changed(c, roots, at, to, host.signal), gone = await replaced(c, roots, at, to, host.signal);
      line.compared = { key, gone, was: joined(diff.map((d) => ({ root: d.root, ...folder(d.was) }))), now: joined(diff.map((d) => ({ root: d.root, ...folder(d.now) }))) };
    }
    return line.compared;
  }

  /** Копия сессии стоит на коммите ветки to: что ветка прошла с того, что сессии дано, уходит ей разницей по её тегам. given — что
   *  считать данным после этого: свой новый коммит сессии разницей не приходит. Её собственные строки, которые заменили другие, — в той же разнице. */
  async function advance(s: SessionApi, c: Copy, to: string, given = to): Promise<void> {
    const g = s.store<Given>().get();
    if (!g) return;
    if (to !== g.at) {
      const { was, now, gone } = await compared(c, g, to), mine = gone.filter((x) => x.author === s.callsign);
      const text = memoryChanged({ was: was.records, now: now.records, skills: { was: was.skills, now: now.skills }, ...(s.spec.tags?.length ? { tags: s.spec.tags } : {}), replaced: { at: g.at, files: mine } });
      if (text) put(s, text);
      host.log.info("memory", { callsign: s.callsign, why: "changed", from: g.at, at: to, told: !!text, ...(mine.length ? { replaced: mine.map((x) => x.path) } : {}) });
    }
    if (given !== g.at) s.store<Given>().update((cur) => cur && { ...cur, at: given });
  }

  /** Слово человека, которое действует на запись хода turn: названо в этом же ходе. */
  const wordOf = (g: Given, turn: number | undefined): Said | undefined => (g.word && g.word.turn === turn ? { who: g.word.who, words: g.word.words, ...(g.word.at ? { at: g.word.at } : {}) } : undefined);

  /** Ответ автору о его записи — обычным сообщением флота: оно приходит на границе шага, а свободную сессию будит. */
  const answer = (s: SessionApi, text: string) => void host.call(message, { to: s.callsign, text }).catch(warn(s, "ответ о записи памяти не дошёл автору"));

  /** Пишет ли модель сессии память: список — строки-семейства словаря её проекта; сессия без проекта — список флота из договора.
   *  Словарь не ответил в предел. strict — первое открытие сессии: отказ, сказать «читаешь» наугад на весь разговор нельзя. Сессия, которая
   *  уже говорила (новый процесс, сжатие, очистка, смена тегов), без памяти не остаётся и не падает: ей сказано «читаешь», причина в журнале —
   *  запись при этом судит судья по словарю в момент записи. */
  const writes = async (s: SessionApi, strict: boolean): Promise<boolean> => {
    if (!s.spec.project) return writesMemory(undefined, s.spec.model);
    try {
      const dict = await dictionaryOf(host, s.spec.project);
      return writesMemory(dict.writers, s.spec.model);
    } catch (e) {
      if (strict) throw e;
      warn(s, "список пишущих память не получен — сессии сказано «читаешь»")(e);
      return false;
    }
  };

  /** Сколько секций папки root человек закрепил за QUEUE_DAYS суток. Счёт один: от него предел очереди и у судьи записи, и у срока
   *  очереди в службе — она берёт его из реестра. */
  const approved = (r: Repo, root: string) => agreed(r, [root], host.clock.now() - QUEUE_DAYS * 86_400_000, host.signal);
  /** Судья записи: проверка ядра по каждой папке копии; первый отказ — отказ, замечания и исходы складываются. Словари видов,
   *  тегов и мест — у папки проекта: их отдаёт работа проекта из определения системы, которая его ведёт, в момент записи — копии словаря
   *  здесь нет. Общая папка флота словарей не несёт. Словарь пуст — проверка идёт без словарей. */
  async function judge(by: { project: string; model?: string; writes?: true }, g: Place, c: Repo, w: Writing, word: Said | undefined): Promise<Verdict> {
    const dict = await dictionaryOf(host, by.project);
    const types = dict.kinds.map((k) => k.name), tags = dict.tags.map((t) => t.name), places = dict.places.map((p) => p.path);
    // кто пишет — список того же словаря: строки-семейства определения мастерской; слово человека пишет всегда
    const writes = by.writes ?? writesMemory(dict.writers, by.model);
    const all: Passed = { ok: true, notes: [], fixed: [], dropped: [], asked: [], broken: [] };
    for (const f of w.folders) {
      const project = f.root === g.roots.at(-1);
      const v = check({ was: f.was, now: f.now, paths: f.paths, removed: f.removed, writes, agreed: f.paths.length ? await approved(c, f.root) : 0, word: !!word, ...(project && types.length ? { types } : {}), ...(project && tags.length ? { tags } : {}), ...(project && places.length ? { places } : {}), ...(project ? {} : { shared: true }) });
      if (!v.ok) return { ok: false, refusal: { word: v.refusal.word, why: f.root ? `папка ${f.root}: ${v.refusal.why}` : v.refusal.why } };
      const at = <T extends { path: string }>(x: T): T => ({ ...x, path: inRoot(f.root, x.path) });
      all.notes.push(...v.notes.map(at)); all.fixed.push(...v.fixed.map(at)); all.dropped.push(...v.dropped.map(at)); all.asked.push(...v.asked.map(at)); all.broken.push(...v.broken.map(at));
    }
    return all;
  }

  /** Свежие правки других авторов, которые запись отменила целиком или убрала вместе с файлом, — замечаниями: чужая правка встаёт в копию под
   *  сессией, и файл, записанный из прежнего текста, стёр бы её молча. Отказа нет: чаще отмена — решение. */
  async function undone(c: Copy, w: Writing): Promise<Note[]> {
    // тот же текст под новым именем — переименование: правка цела
    const moved = (f: Writing["folders"][number], e: Entry) => f.now.some((x) => x.text === e.text && !f.was.some((y) => y.path === x.path));
    const files = new Map(w.folders.flatMap((f) => f.was.flatMap((e) => { const now = f.now.find((x) => x.path === e.path)?.text; return now === e.text || (now === undefined && moved(f, e)) ? [] : [[inRoot(f.root, e.path), { base: e.text, now }] as const]; })));
    if (!files.size) return [];
    const edits = (await history(c, [...files.keys()], { since: host.clock.now() - FRESH_MS }, host.signal)).filter((x) => x.name !== c.author.name)
      .flatMap((x) => x.files.map(({ path }) => ({ path, by: x.name, commit: x.commit })));
    const got = await textsAt(c, edits.flatMap((e) => [`${e.commit}^:${e.path}`, `${e.commit}:${e.path}`]), host.signal);
    const lost = new Map<string, string[]>();
    edits.forEach(({ path, by, commit }, i) => {
      const was = got[2 * i], text = got[2 * i + 1], { base, now } = files.get(path)!;
      if (text !== undefined && (now === undefined || (was !== undefined && undoes({ was, text }, base, now)))) lost.set(path, [...(lost.get(path) ?? []), `${by} (${commit.slice(0, 8)})`]);
    });
    return [...lost].map(([path, by]) => ({ sign: "отмена", path, text: files.get(path)!.now === undefined
      ? `файл убран вместе со свежей правкой: ${by.join(", ")}. Не знала о ней — верни файл; убрала намеренно — делать ничего не нужно`
      : `запись целиком отменила свежую правку: ${by.join(", ")}. Писала по прежнему тексту файла — верни чужие строки; отменила намеренно — делать ничего не нужно` }));
  }

  /** Что запись положила — для сигнала службе: изменённые пути от корня репозитория, положенные записи (имя и вид из шапки) и сайты
   *  папки проекта, чьи файлы она тронула. Сайт общей папки флота адреса сигналом не получает: имя сайта общее на флот, а проект у сигнала один. */
  function putOf(w: Writing, p: Place): Put {
    return {
      paths: w.folders.flatMap((f) => f.paths.map((x) => inRoot(f.root, x))),
      records: w.folders.flatMap((f) => f.paths.flatMap((x) => {
        const l = layout(x), text = f.removed.includes(x) ? undefined : f.now.find((e) => e.path === x)?.text;
        return l.kind === "record" && text !== undefined ? [{ path: inRoot(f.root, x), name: l.name, kind: parse(text).head?.type ?? "" }] : [];
      })),
      sites: [...new Set(w.folders.filter((f) => f.root === p.roots.at(-1)).flatMap((f) => f.paths.flatMap((x) => { const l = layout(x); return l.kind === "site" ? [l.name] : []; })))],
    };
  }

  /** Сигнал службе о коммите записи: исход проверки едет с ним. */
  const tellService = (r: { commit: string; verdict: Verdict }, o: { repo: string; project: string; by: string; word?: Said; paths: string[]; records: Put["records"]; sites: { name: string; gone?: boolean }[] }) => {
    const { fixed, dropped, asked, broken } = r.verdict as Passed;
    return host.call(memoryPushed, { ...o, commit: r.commit, fixed, dropped, asked, broken });
  };

  /** Запись копии сессии в ветку — в очередь клона; ход, чья она, назван сразу: очередь дойдёт до неё и в следующем. last — записью конца хода:
   *  следующей эта правка своим ходом не дождётся. */
  function wrote(s: SessionApi, last = false): void {
    const g = s.store<Given>().get(), turn = s.info.turn?.since, key = `${s.callsign}/${turn}`;
    if (!g) return;
    // запись конца хода сливается с той, что ещё ждёт очереди: последней становится она
    if (last) ending.add(key);
    void inLine(g.repo, () => sent(s, turn, ending.delete(key)), { key });
  }
  /** Ходы, чей конец уже попросил записи, а она ещё не началась. */
  const ending = new Set<string>();
  /** Запись, чей сбой — не отказ: сеть, GitHub, git. Правка цела и ждёт в копии; о последней записи хода автор узнаёт — один раз, пока ни одна
   *  не прошла: его ответ сам станет ходом, который отправит её снова. Остановка Host — не сбой: новый Host отправит правку, как встанет на связь. */
  async function sent(s: SessionApi, turn: number | undefined, last: boolean): Promise<void> {
    const torn = (from: string | undefined, to: string | undefined): void => void s.store<Given>().update((cur) => cur && (cur.torn === from ? { ...cur, torn: to } : cur));
    try {
      await save(s, turn);
      torn(FAILED, undefined);
    } catch (e) {
      warn(s, "запись копии в ветку не прошла")(e);
      const g = s.store<Given>().get();
      if (!last || !g || host.signal.aborted || !isReady(s.state)) return;
      const files = await waiting({ ...local(g.repo), dir: dirOf(s), roots: g.roots }, host.signal);
      // автор вернул файлам прежний текст: говорить не о чем, и следующий сбой — уже о другом
      if (!files.length) return torn(FAILED, undefined);
      if (g.torn) return;
      torn(undefined, FAILED);
      answer(s, `Запись памяти не ушла в ветку: ${(e as Error).message}. Это сбой связи, а не отказ: правка цела и лежит в копии ${dirOf(s)} — ${files.join(", ")}. Править её не нужно: она уйдёт с концом этого хода или с ближайшей правкой памяти в проекте.`);
    }
  }
  /** Сессия встала, а в её копии правка, которой в ветке нет: последняя попытка; не вышло — узнаёт проект. Снова пошла или убрана — правку ведёт
   *  она сама или уборка её копии. */
  function leaving(s: SessionApi): void {
    const g = s.store<Given>().get();
    if (!g || !existsSync(dirOf(s))) return;
    void inLine(g.repo, async () => {
      if (host.signal.aborted) return;
      await sent(s, undefined, false);
      const files = existsSync(dirOf(s)) ? await waiting({ ...local(g.repo), dir: dirOf(s), roots: g.roots }, host.signal) : [];
      if (!files.length || isUp(s.state) || host.session(s.callsign)?.serial !== s.serial) return;
      tellUnsent({ project: s.spec.project!, by: s.callsign, dir: dirOf(s), files, stands: true });
    }).catch(warn(s, "неотправленная правка остановленной сессии не найдена"));
  }
  async function save(s: SessionApi, turn: number | undefined): Promise<void> {
    const g = s.store<Given>().get();
    if (!g || !existsSync(dirOf(s))) return;
    // сон не довели: снятая к нему правка устарела
    if (g.unsent) s.store<Given>().set({ ...g, unsent: undefined });
    const t0 = host.clock.now(), word = wordOf(g, turn), cost: Cost = { git: 0 }, c = await copyOf(s, g, cost);
    let put: Put = { paths: [], records: [], sites: [] }, wrote: Writing = { folders: [] };
    const r = await online(g.repo, write(c, {
      message: (changed) => commitWords({ by: s.callsign, paths: changed, roots: g.roots, ...(word ? { word } : {}) }),
      judge: (w) => ((put = putOf((wrote = w), g)), judge({ project: s.spec.project!, model: s.spec.model }, g, c, w, word)),
      signal: host.signal, ...(g.held && g.held.word === word?.words ? { held: g.held.tree } : {}),
    }));
    const set = (p: Partial<Given>) => void s.store<Given>().update((cur) => cur && { ...cur, ...p });
    const settled = { held: undefined, torn: undefined, apart: undefined };
    // копия свелась с веткой: что ветка прошла без этой сессии, она получает разницей; свой коммит — нет
    if ("base" in r && r.base) await advance(s, c, r.base, r.state === "sent" ? r.commit : r.base);
    if (r.state === "clean") {
      if (r.base) set(settled);
      return;
    }
    host.log.info("memory", { callsign: s.callsign, why: "write", state: r.state, git: cost.git, ms: host.clock.now() - t0, ...(r.state === "sent" ? { commit: r.commit, notes: (r.verdict as Passed).notes.length } : {}), ...(r.state === "refused" && !r.verdict.ok ? { word: r.verdict.refusal.word, ...(r.verdict.refusal.word === "no_writer" ? { model: s.spec.model } : {}) } : {}), ...(word ? { by: word.who } : {}) });
    if (r.state === "race") return answer(s, `Запись памяти: ${r.why}.`);
    if (r.state !== "sent") set({ held: r.held === undefined ? undefined : { tree: r.held, ...(word ? { word: word.words } : {}) } });
    if (r.state === "conflict") return set({ torn: r.held && MARKED }), answer(s, `Запись памяти не ушла в ветку: ${r.why}. Пути — от корня копии ${dirOf(s)}.`);
    // отказанная правка остаётся в копии и идёт в ветку одной записью со всем, что сессия положит следом: отказ называет все
    // ждущие файлы и то, как вернуть файлу текст ветки, — иначе запись в другой файл молча ждала бы вместе с ней
    if (r.state === "refused") {
      // метки всё ещё в файлах — сессии уже сказано
      if (!r.verdict.ok && r.verdict.refusal.word === "conflict" && g.torn === MARKED) return;
      const tail = `${put.paths.length > 1 ? ` Вместе в ветку не ушли все правки копии: ${put.paths.join(", ")} — они идут одной записью.` : ""} Вернуть файлу текст ветки — в копии ${dirOf(s)}: git checkout origin/${c.branch} -- путь (файла в ветке уже нет — убери его); остальное уйдёт следующей записью.`;
      const letter = `Запись памяти не принята и в ветку не ушла: ${r.verdict.ok ? "" : r.verdict.refusal.why}.${tail}`;
      // чужие правки, которых копия не взяла посреди шага: следующего сигнала о ветке они не ждут
      return told(s, letter);
    }
    set(settled);
    // о новом коммите — службе: она шлёт машинам флота «изменилось» и делает события проекту; не дошло — машины получат ветку на
    // восстановлении связи. В ответе — адреса тронутых сайтов: автору они идут строкой вместе с замечаниями; без замечаний — когда
    // адрес выдан впервые или не выдан (сообщение будит свободную сессию: прежний адрес на каждый коммит сайта ей не повторяется)
    const sites = put.sites.map((name) => ({ name, ...(existsSync(join(dirOf(s), g.roots.at(-1)!, "sites", name)) ? {} : { gone: true }) }));
    const given = within(tellService(r, { repo: g.repo, project: s.spec.project!, by: s.callsign, ...(word ? { word } : {}), paths: put.paths, records: put.records, sites }), CALL_MS, "служба не ответила на сигнал о коммите в предел", host.clock)
      .then((got) => got.sites, (e: unknown) => (warn(s, "служба не узнала о новом коммите памяти")(e), []));
    // после отправки: ни сбой, ни время этого счёта записи не держат
    const all = [...(r.verdict as Passed).notes, ...(await undone(c, wrote).catch((e: unknown) => (warn(s, "отменённые правки не сосчитаны")(e), [])))];
    const notes = all.length ? `Запись памяти принята (${r.commit.slice(0, 8)}), к ней замечания:\n${all.map((n) => `- ${n.sign} · ${n.path}${n.section ? ` · ${n.section}` : ""}: ${n.text}`).join("\n")}` : "";
    void given.then((got) => {
      if (!notes && !got.some((x) => x.fresh || x.why)) return;
      answer(s, [notes || `Запись памяти принята (${r.commit.slice(0, 8)}).`, ...got.map((x) => (x.url ? `сайт ${x.name}: ${x.url}` : `сайт ${x.name}: адреса нет — ${x.why}`))].join("\n"));
    });
  }

  /** Запись разговора: вызов, который мог изменить копию (команда оболочки; правка файла в папке копии), — после его результата
   *  копия идёт в ветку; конец хода — тоже: правку мог сделать и инструмент без общего рода. */
  function seen(s: SessionApi, r: TalkRecord): void {
    if (r.kind === "out") {
      const mine = r.parts.filter((p) => p.t === "call" && (p.kind === "command" || (p.kind === "edit" && typeof p.input.path === "string" && low(resolve(s.info.cwd, p.input.path)).startsWith(low(dirOf(s) + sep)))));
      if (mine.length) calls.set(s.callsign, new Set([...(calls.get(s.callsign) ?? []), ...mine.map((p) => (p as { id: string }).id)]));
    } else if (r.kind === "tool") {
      if (calls.get(s.callsign)?.delete(r.id)) wrote(s);
    } else if (r.kind === "end") {
      calls.delete(s.callsign);
      wrote(s, true);
    }
  }

  /** Запросы экрана и слово человека машина принимает только от службы памяти проекта: она сверила, кто просит и его ли это проект.
   *  Машина участия в проекте не сверяет — «достаёт до машины» памяти чужого проекта не открывает. */
  const serviceOnly = (ctx: Ctx, word: string, why: string) => {
    if (ctx.from !== MEMORY) throw new Refusal(word, why);
  };
  /** Чтение ветки для экрана: ветка получена в клон (клона нет — он создан; одно получение на всех, кто ждёт), дальше — в очереди клона, за
   *  открытием и записью. Одинаковое, кто бы его ни спросил, ждёт одно: страница, которой сказали «изменилось» посреди чтения, бросает его и
   *  спрашивает снова; ответ не старше последнего вопроса. */
  async function read<T>(ctx: Ctx, project: string, what: unknown[], fn: (p: Place, r: Repo) => Promise<T>): Promise<T> {
    serviceOnly(ctx, "forbidden", "память проекта машина отдаёт только службе памяти проекта, которая сверила участие в проекте. Сессия читает память в своей папке, человек — на экране памяти");
    const p = await placeFor(project);
    void fetched(p.repo);
    return inLine(p.repo, async () => (await received(p.repo), fn(p, local(p.repo))), { turn: "screen", key: JSON.stringify([p, what]) });
  }
  /** Папка — общая папка флота, а не папка проекта. */
  const shared = (p: Place, root: string) => root === FLEET && root !== p.roots.at(-1);
  const rootOf = (p: Place, isShared?: boolean) => (isShared ? FLEET : p.roots.at(-1)!);
  /** Автор коммита для журнала: у слова человека — он; сессия — её позывной. */
  const author = (c: Commit) => { const w = wordIn(c.words); return { who: w?.who ?? c.name, at: c.at, ...(w ? { words: w.words } : {}), ...(w?.at ? { said: w.at } : {}), ...(kindOf(c.name) === "session" ? { session: c.name } : {}) }; };

  /** Реестр памяти на ветке: записи и секции со знаком; откуда секция — коммит, с которого она несёт нынешние состояние и слова.
   *  История — один проход git log по папкам записей и одна команда на тексты прежних версий записей со знаком. */
  async function book(p: Place, r: Repo): Promise<{ docs: MemoryDoc[]; parts: MemoryPart[]; refs: (Ref & { shared?: boolean })[]; agreed: number }> {
    const { folders } = await branch(r, p.roots, host.signal);
    const past = new Map<string, Commit[]>();
    for (const c of await history(r, p.roots.map((root) => inRoot(root, "memory")), {}, host.signal)) for (const f of c.files) past.set(f.path, [...(past.get(f.path) ?? []), c]);
    const records = folders.flatMap((f) => f.entries.flatMap((e) => { const at = layout(e.path); return at.kind === "record" ? [{ root: f.root, full: inRoot(f.root, e.path), text: e.text, at, parts: signed(e.text), past: past.get(inRoot(f.root, e.path)) ?? [] }] : []; }));
    // прежние версии — только записей со знаком и только пока в них ищется коммит секции: сначала одна версия назад, потом
    // вдвое больше. Запись выходит из чтения, когда у каждой её секции найдена версия, где секция была другой
    const then = new Map<string, ReturnType<typeof signed> | null>();
    const same = (x: (typeof records)[number], c: Commit, k: string, sig: string) => then.get(`${c.commit}:${x.full}`)?.get(k)?.sig === sig;
    for (let from = 1, n = 1, open = records.filter((x) => x.parts.size); open.length; from += n, n *= 2) {
      const asked = open.flatMap((x) => x.past.slice(from, from + n).map((c) => `${c.commit}:${x.full}`));
      const old = await textsAt(r, asked, host.signal);
      asked.forEach((a, i) => then.set(a, old[i] === undefined ? null : signed(old[i])));
      const read = from + n;
      open = open.filter((x) => x.past.length > read && [...x.parts].some(([k, { sig }]) => x.past.slice(1, read).every((c) => same(x, c, k, sig))));
    }
    const docs: MemoryDoc[] = [], parts: MemoryPart[] = [], refs: (Ref & { shared?: boolean })[] = [];
    for (const x of records) {
      const head = parse(x.text).head, mark = shared(p, x.root) ? { shared: true } : {}, last = x.past[0];
      const state = (s: Section) => (s.state === "ask" ? "ask" : s.broken.length ? "bad" : s.held ? "ok" : "none");
      const mine = [...x.parts].map(([k, { s, sig }]): MemoryPart => {
        // коммит секции — самый старый из идущих подряд от нынешнего, где она та же
        let from = 0;
        while (from + 1 < x.past.length && same(x, x.past[from + 1]!, k, sig)) from++;
        const held = Held.safeParse(s.held);
        return {
          id: k ? `${x.at.name}#${k}` : x.at.name, name: k, doc: x.at.name, place: x.at.place, title: s.title, text: `${s.title}\n${sectionText(s)}`.trimEnd(), state: state(s),
          ...(held.success ? { held: held.data } : {}), ...(k ? {} : { whole: true }), ...(s.broken.length ? { note: s.broken.join("; ") } : {}),
          ...(x.past[from] ? { src: author(x.past[from]!) } : {}), ...mark,
        };
      });
      parts.push(...mine);
      docs.push({
        id: x.at.name, place: x.at.place, kind: head?.type ?? "", title: head?.name || x.at.name, about: head?.description ?? null, tags: head?.tags ?? [],
        state: mine.some((m) => m.state === "ask") ? "ask" : mine.some((m) => m.state === "bad") ? "bad" : "ok",
        page: `${x.at.place ? `${x.at.place}/` : ""}${x.at.name}.html`, ...(last ? { hash: last.commit, at: last.at } : {}), rev: x.past.length, ...mark,
      });
      for (const to of new Set([...x.text.matchAll(/\]\(((?:page|at)\/[^)\s]*)\)/g)].map((m) => m[1]!))) refs.push({ from: x.at.name, to, ...mark });
    }
    return { docs, parts, refs, agreed: await approved(r, rootOf(p)) };
  }

  /** Журнал памяти — история git путей: что каждый коммит сделал с записью, называет проверка ядра по её тексту до и после. */
  async function journal(p: Place, r: Repo, i: { record?: string; place?: string; shared?: boolean }): Promise<{ log: (LogEntry & { shared?: boolean })[]; more?: number }> {
    // имя записи и место идут в пути git: из папки памяти своего проекта они не выводят и шаблоном путей не читаются
    const inside = (what: string, v: string | undefined, deep: boolean) => {
      if (v !== undefined && (/[\\*?[\]]/.test(v) || (!deep && v.includes("/")) || v.split("/").some((x) => !x || x === "." || x === ".."))) throw new Refusal("bad_input", `${what} «${v}» — не ${deep ? "место в папке памяти: подпапки через /" : "имя записи"}, без «..», пустых частей, обратной черты и знаков шаблона * ? [ ]`);
    };
    inside("record", i.record, false);
    inside("place", i.place, true);
    const roots = i.record !== undefined || i.place !== undefined || i.shared !== undefined ? [rootOf(p, i.shared)] : p.roots;
    const paths = roots.map((root) => (i.record !== undefined ? `:(glob)${inRoot(root, "memory")}/**/${i.record}.md` : inRoot(root, i.place ? `memory/${i.place}` : "memory")));
    const commits = await history(r, paths, { limit: LOG_PAGE }, host.signal);
    // страница полна — за ней могут быть коммиты постарше: сколько их всего, считает git тем же отбором
    const total = commits.length < LOG_PAGE ? commits.length : await count(r, paths, host.signal);
    const files = commits.flatMap((c) => c.files.flatMap((f) => { const own = placed(roots, f.path), at = own && layout(own.path); return at?.kind === "record" ? [{ c, f, ...own!, at }] : []; }));
    const got = await textsAt(r, files.flatMap((x) => [`${x.c.commit}^:${x.f.path}`, `${x.c.commit}:${x.f.path}`]), host.signal);
    const log = files.flatMap((x, n): (LogEntry & { shared?: boolean })[] => {
      const was = got[2 * n], now = x.f.gone ? undefined : got[2 * n + 1], by = author(x.c), word = wordIn(x.c.words), doc = x.at.name;
      const line = (what: LogEntry["what"], text: string, part?: string): LogEntry & { shared?: boolean } => ({
        id: `${x.c.commit}:${doc}${part === undefined ? "" : `#${part}`}:${what}`, at: by.at, doc, ...(part === undefined ? {} : { part: part ? `${doc}#${part}` : doc }), who: by.who, what, text,
        ...((what === "yes" || what === "drop") && by.words ? { words: by.words } : {}), ...((what === "yes" || what === "drop") && by.said ? { said: by.said } : {}), ...(by.session ? { session: by.session } : {}), ...(shared(p, x.root) ? { shared: true } : {}),
      });
      const v = check({ was: was === undefined ? [] : [{ path: x.path, text: was }], now: now === undefined ? [] : [{ path: x.path, text: now }], paths: [x.path], removed: now === undefined ? [x.path] : [], writes: true, word: !!word });
      const told = v.ok ? [...v.fixed.map((m) => line("yes", m.title, m.name)), ...v.dropped.map((m) => line("drop", m.title, m.name)), ...v.asked.map((m) => line("offer", m.title, m.name)), ...v.broken.map((m) => line("check", m.broken.join("; "), m.name))] : [];
      return told.length ? told : [line(now === undefined ? "gone" : "drew", x.c.words.split("\n")[0]!)];
    });
    return { log, ...(total > commits.length ? { more: total - commits.length } : {}) };
  }

  /** Слово человека с устройства — запись в ветку от его имени: правка знаков секций по тексту ветки и та же запись, что у сессии
   *  (сведение, судья, отправка, сигнал). Рабочей копии ей не нужно. */
  async function spoken(p: Place, i: { project: string; by: string; name?: string; says: { record: string; section?: string; whole?: boolean; shared?: boolean; word: Say }[] }): Promise<{ commit: string }> {
    const mail = i.by.slice(1), cost: Cost = { git: 0 }, t0 = host.clock.now(), told: string[] = [];
    const c = { ...local(p.repo, cost), env: await auth(p.repo), roots: p.roots, author: { name: i.name || mail, email: mail } };
    const { folders } = await branch(c, p.roots, host.signal);
    // правки одной записи идут по её тексту по очереди: два слова о двух её секциях — один файл
    const files = new Map<string, string>();
    for (const one of i.says) {
      const root = rootOf(p, one.shared), rec = folders.find((f) => f.root === root)?.entries.find((e) => { const at = layout(e.path); return at.kind === "record" && at.name === one.record; });
      if (!rec) throw new Refusal("no_doc", `записи ${one.record} в ${one.shared ? "общей папке флота" : "папке проекта"} нет: слово сказать не о чем`);
      const path = inRoot(root, rec.path), text = files.get(path) ?? rec.text, next = say(text, one.word, one.section, { whole: one.whole });
      if (next === null)
        throw new Refusal("no_part", one.whole ? `запись ${one.record} ${one.word === "yes" ? "уже закреплена целиком" : "не закреплена целиком: отпускать нечего"}`
          : one.section === undefined ? `в записи ${one.record} нет секций, которые ждут слова` : `секции ${one.section} в записи ${one.record} уже нет или слово ей не подходит: «да» — ждущей, «снять» — ждущей или закреплённой`);
      // что сделано, называет коммит: секции по заголовкам — те, которых слово коснулось
      const titles = parse(text).sections.filter((s) => (one.section === undefined ? s.state === "ask" : keyOf(s) === one.section && s.state !== "work")).map((s) => `«${s.title}»`).join(", ");
      told.push(one.whole ? `целиком — ${one.word === "yes" ? "да" : "снять"}: запись ${one.record}` : `${one.word === "yes" ? "да" : "снять"}: запись ${one.record}, ${titles}`);
      files.set(path, next);
    }
    const word: Said = { who: i.by, words: told.join("\n") }, paths = [...files.keys()];
    const r = await online(p.repo, putFiles(c, { files, words: commitWords({ by: i.by, paths, roots: p.roots, word }), judge: (w) => judge({ project: i.project, writes: true }, p, c, w, word), signal: host.signal }));
    host.log.info("memory", { why: "say", by: i.by, state: r.state, git: cost.git, ms: host.clock.now() - t0, ...(r.state === "sent" ? { commit: r.commit } : {}) });
    if (r.state === "refused") throw new Refusal(r.verdict.ok ? "refused" : r.verdict.refusal.word, r.verdict.ok ? "запись не принята" : r.verdict.refusal.why);
    if (r.state === "conflict" || r.state === "race") throw new Refusal(r.state, `слово не записано: ${r.why}. Запись изменилась, пока шло слово: открой её заново`);
    if (r.state !== "sent") throw new Refusal("no_part", "слово ничего не изменило: секции уже такие");
    // слово меняет только знаки секций: «запись положена» оно не даёт — проверяющим автора читать нечего; закрепление идёт в fixed
    void tellService(r, { repo: p.repo, project: i.project, by: i.by, word, paths, records: [], sites: [] }).catch((e: unknown) => host.log.warn("memory", { why: `служба не узнала о новом коммите памяти — ${(e as Error).message}` }));
    return { commit: r.commit };
  }

  /** Сигнал о ветке: живые сессии на памяти этого репозитория (не назван — любого) получают правки по очереди клона. */
  function refresh(repo?: string): void {
    for (const s of host.sessions()) {
      const g = s.store<Given>().get();
      if (!g || (repo && g.repo !== repo) || !isReady(s.state)) continue;
      news(s, g.repo);
    }
  }

  /** Вклад в запуск: встроенная память Claude выключена — память одна. */
  const PART: QueryPart = { settings: { autoMemoryEnabled: false } };

  return {
    name: "host-memory",
    start(h) {
      host = h;
      for (const s of host.sessions()) {
        const g = s.store<Given>().get();
        if (g) copies.set(s.callsign, { repo: g.repo, dir: dirOf(s), project: s.spec.project! });
      }
    },
    // теги сессии — отбор её памяти: закреплённое и строки индекса
    spec: { tags() {} },
    /** Ключ не назван — новая берёт теги открывшей. */
    fill: { tags: (_doc, opener) => opener?.tags },
    async applied(s, keys) {
      const g = s.store<Given>().get();
      // папки памяти — вклад в запуск: другой проект даёт их со следующим процессом. Копию прежнего проекта живой процесс ещё читает:
      // её убирает запуск нового
      if (keys.includes("project")) {
        // флот не ответил — смену считаем ждущей: лишняя отметка безвреднее потерянной
        const p = await placeOf(s.spec.project).catch(() => undefined);
        return p === undefined || (p ? !g || !same(g, p) : g) ? ["project"] : [];
      }
      if (!g || !isReady(s.state)) return;
      if (keys.includes("tags")) again(s, "tags");
      else if (keys.includes("model") || keys.includes("key")) void rights(s).catch(warn(s, "право писать память у новой модели не узнано"));
    },
    async compose(s, signal) {
      const kept = s.store<Given>().get(), dir = dirOf(s);
      // процесс пережил подмену Host: память у него в контексте, копия на диске — службу и сеть вклад не спрашивает
      if (s.info.launch === "attach") return PART;
      const made = !existsSync(dir), from = host.clock.now(), own = made ? undefined : kept, outer = outerOf(!!own);
      // словарь — вне очереди репозитория и рядом с остальным: срок у них общий. Отказ — только первому открытию сессии (ни запуска, ни записи
      // разговора у неё ещё не было): существующую — без единого хода или остановленную до старта Host — молчание служб не роняет.
      // Срок внешнего вышел — право то, с которым память дана: иначе она пришла бы целиком второй раз
      const asked = quietly(outer.wait(() => writes(s, !s.info.launch && !s.info.seq)).catch((e: unknown) => {
        if (!own) throw e;
        warn(s, "список пишущих память не получен: право — прежнее")(e);
        return !!own.full && canOf({ full: own.full });
      }));
      // флот не назвал проекты: сессия идёт с памятью, которая у неё есть; памяти ей ещё не давали — отказ: «не узнали» — не «папки нет»
      const p = await outer.wait(() => placeOf(s.spec.project)).catch((e: unknown) => {
        if (!kept) throw e;
        warn(s, "папка памяти проекта не узнана")(e);
        return kept;
      });
      if (!p) {
        // проекта с папкой у сессии больше нет: новому процессу копия не нужна
        if (kept) {
          s.store<Given>().set(undefined);
          const was = copies.get(s.callsign);
          copies.delete(s.callsign);
          void discard(was ?? { repo: kept.repo, dir, project: s.spec.project! }, s.callsign).catch(warn(s, "копия памяти не убрана"));
        }
        return PART;
      }
      // копии до этого вклада не было — он её создаёт и, не доведённый до конца, убирает; копию с правками сессии не трогает
      const cost: Cost = { git: 0 }, took: Record<string, number> = {};
      try {
        const given = await prepare(s, p, signal, outer, cost, took);
        const can = await asked;
        // разговор продолжен, и память целиком — этим тегам и с этим правом писать — в нём уже есть: готовому процессу уйдёт разница с тем, что
        // дано ему. Целое для другого разговора, которое ход не взял, снимается: в том разговоре его нет
        const was: Told[] = kept && !made && same(kept, p) ? [...(kept.full ? [{ at: kept.at, full: kept.full }] : []), ...(kept.were ?? [])] : [];
        const moved = !!kept?.full && talkOf({ full: kept.full }) !== s.info.sessionId;
        const lost = moved && kept.whole && (await s.cancel(kept.whole)) ? kept.full : undefined;
        const had = was.filter((t) => t.full === fullOf(s, can)), were = was.filter((t) => t.full !== lost && talkOf(t) !== s.info.sessionId);
        if (!anew(s, had.map(talkOf))) {
          s.store<Given>().set({ ...given, ...had[0]!, were });
          return PART;
        }
        s.store<Given>().set({ ...given, full: undefined, were });
        const read = host.clock.now();
        // своя копия читается мимо очереди репозитория: прежние записи и правки копии кончены раньше шага prepare, а новых без процесса нет.
        // Очередь, которую держит чужое, — открытия соседей или висящее получение ветки — запуск не ждёт
        const w = await whole(s, given, can, signal, cost);
        took.read = host.clock.now() - read;
        signal.throwIfAborted();
        texts.set(s.callsign, w);
        // во что обошёлся вклад: процессы git и время по шагам — клон (холодный путь) или получение ветки, копия, чтение папок
        host.log.info("memory", { callsign: s.callsign, why: "prepared", cold: took.clone !== undefined, git: cost.git, ms: host.clock.now() - from, ...took });
        return PART;
      } catch (e) {
        if (made) {
          s.store<Given>().set(kept);
          copies.delete(s.callsign);
          await discard({ repo: p.repo, dir, project: s.spec.project! }, s.callsign, true).catch(warn(s, "копия памяти не убрана"));
        }
        throw e;
      }
    },
    on: {
      // процесс готов: память целиком встаёт во ввод раньше, чем он возьмёт первое сообщение
      state(s, _state, was) {
        if (!isUp(s.state)) return leaving(s);
        if (was !== "starting" || !isReady(s.state)) return;
        const w = texts.get(s.callsign), g = s.store<Given>().get();
        texts.delete(s.callsign);
        if (w) {
          put(s, w.text, w);
          host.log.info("memory", { callsign: s.callsign, why: "start", at: g?.at, dir: dirOf(s), ...w.made });
        }
        // процесс пережил подмену Host или продолжает разговор: что ветка прошла за это время, сессия получает разницей
        else if (g) news(s, g.repo);
      },
      // контекст модели начат заново — сжатие или очистка: о них говорит запись разговора
      record(s, r) {
        if (!s.store<Given>().get()) return;
        if (wiped(r)) again(s, r.what);
        else seen(s, r);
      },
      changed(c) {
        if (c.kind === "memory") refresh(c.name);
      },
      // связь принята заново: кадры за время обрыва не догоняются — правки получают все
      linked() {
        refresh();
      },
      removed(callsign) {
        texts.delete(callsign);
        calls.delete(callsign);
        const c = copies.get(callsign);
        if (!c) return;
        copies.delete(callsign);
        void discard(c, callsign).catch((e: unknown) => host.log.warn("memory", { callsign, why: `копия памяти не убрана — ${(e as Error).message}`, dir: c.dir }));
      },
    },
    requests: {
      /** Слово человека для записей этого хода: его сообщение взято в идущий ход — слова из него самого; сказано другой сессии
       *  проекта — ссылку сверяет служба по истории флота. Коммит, которому судья отказал без слова, идёт в ветку заново. */
      async "memory.word"({ to, at }: { to: string; at?: { session: string; id: string } }, ctx: Ctx): Promise<Said> {
        if (ctx.from !== to) throw new Refusal("not_self", `${to}: слово человека для своей записи называет сама сессия — to должен быть твоим позывным (${ctx.from})`);
        const s = host.session(to)!, g = s.store<Given>().get(), turn = s.info.turn;
        if (!g) throw new Refusal("no_memory", `${to}: памяти проекта у сессии нет — она без проекта или у проекта не названа папка`);
        let said: Said;
        if (at) said = { ...(await host.call(talkWord, { project: s.spec.project!, at })), at };
        else {
          const spoken = turn ? host.module<ChatApi>("host-chat")?.word(to) : null;
          if (!spoken) throw new Refusal("no_word", "в идущий ход не взято сообщение человека: закреплённое меняет его слово. Сказал он другой сессии — at: {session, id} его сообщения; иначе предложи замену секцией 🟡 — она будет ждать слова");
          said = { who: personOf(spoken.who) ?? spoken.who, words: spoken.words, ...(spoken.id ? { at: { session: to, id: spoken.id } } : {}) };
        }
        if (!turn) throw new Refusal("no_word", "слово человека называют в ходе, который пишет память: хода сейчас нет");
        s.store<Given>().set({ ...g, word: { ...said, turn: turn.since } });
        host.log.info("memory", { callsign: to, why: "word", by: said.who, ...(at ? { cited: `${at.session}/${at.id}` } : {}) });
        if (g.held) wrote(s);
        return said;
      },
      /** Скилы сессии для меню «/» — те же, что в сообщении памяти; без памяти проекта — пусто. */
      async "memory.skills"({ to }: { to: string }) {
        const s = host.session(to)!, g = s.store<Given>().get();
        if (!g) return { skills: [] };
        return { skills: skillsOf(joined(await readCopy({ ...local(g.repo), dir: dirOf(s), roots: g.roots }, host.signal)).skills).map(({ name, about }) => ({ name, about })) };
      },
      /* Запросы экрана: машина читает свой клон на нынешней ветке; какую машину спросить, решает служба. */
      "memory.book": ({ project }: { project: string }, ctx: Ctx) => read(ctx, project, ["book"], book),
      "memory.log": (i: { project: string; record?: string; place?: string; shared?: boolean }, ctx: Ctx) => read(ctx, i.project, ["log", i.record, i.place, i.shared], (p, r) => journal(p, r, i)),
      "memory.grep": ({ project, pattern }: { project: string; pattern: string }, ctx: Ctx) => read(ctx, project, ["grep", pattern], async (p, r) => {
        // тот же язык шаблона, что у поиска по документам: один на трёх ОС (git grep регистр кириллицы на Windows не сводит)
        try { new RegExp(pattern, "iu"); } catch (e) { throw new Refusal("bad_pattern", `шаблон не разобран: ${e instanceof Error ? e.message : String(e)}`); }
        const records = (await branch(r, p.roots, host.signal)).folders.flatMap((f) => f.entries.flatMap((e) => { const at = layout(e.path); return at.kind === "record" ? [{ root: f.root, doc: at.name, text: e.text }] : []; }));
        // шаблон исполняет отдельный поток с пределом времени: перебор без конца на одной строке Host не держит
        const w = new Worker(SCAN, { eval: true, workerData: { pattern, texts: records.map((x) => x.text) } }), stop = () => void w.terminate();
        host.signal.addEventListener("abort", stop, { once: true });
        const hit = await within(new Promise<boolean[]>((res, rej) => {
          w.once("message", res);
          w.once("error", rej);
          w.once("exit", () => rej(new Refusal("stopped", "поиск остановлен: Host останавливается")));
        }), GREP_MS, () => new Refusal("bad_pattern", `шаблон не уложился в ${GREP_MS / 1000} с поиска — упрости его: вложенные повторы вроде (a+)+ перебирают строку без конца`), host.clock).finally(() => (stop(), host.signal.removeEventListener("abort", stop)));
        return { found: records.flatMap((x, n) => (hit[n] ? [{ doc: x.doc, ...(shared(p, x.root) ? { shared: true } : {}) }] : [])) };
      }),
      /** Что получит сессия с этими тегами: то же сообщение «память целиком», пути — от корня репозитория. */
      "memory.text": ({ project, tags }: { project: string; tags?: string[] }, ctx: Ctx) => read(ctx, project, ["text", tags], async (p, r) => {
        const { folders } = await branch(r, p.roots, host.signal);
        return { text: messageOf(p, joined(folders.map((f) => ({ root: f.root, ...folder(f.entries) }))), { dir: p.repo, writes: true, tags }) };
      }),
      /** Слово человека с устройства: принимается только от службы флота — она сверила, что просит устройство человека. Сессия
       *  и устройство напрямую слово так не говорят: иначе это обход замка. */
      async "memory.say"(i: { project: string; by: string; name?: string; says: { record: string; section?: string; whole?: boolean; shared?: boolean; word: Say }[] }, ctx: Ctx) {
        serviceOnly(ctx, "no_word", "слово человека о памяти машина принимает только от службы памяти проекта, которая сверила его устройство. Сессия называет слово человека инструментом memory_word");
        const p = await placeFor(i.project), got = fetched(p.repo);
        return inLine(p.repo, () => got.then(() => spoken(p, i)));
      },
    },
    /** Остановка Host: идущая команда git доходит до конца, следующие не начинаются (сигнал остановки) — здесь дождаться конца очередей. */
    stop: settled,
    /** Компьютер уничтожат вместе с копиями. Записи, которые идут, доходят до своего исхода; правка, которой в ветке нет, уезжает в точке своей сессии. Отложенной копии ехать не с кем — её
     *  сессии нет: компьютер ждёт, пока правку разберут. */
    async save() {
      await settled();
      const all = join(host.dataDir, "memory", "copies"), aside = existsSync(all) ? readdirSync(all).filter(isAside) : [];
      if (aside.length) throw new Refusal("not_saved", `правка памяти убранной сессии лежит только здесь: ${aside.map((x) => join(all, x)).join(", ")}`);
      for (const s of host.sessions()) {
        const g = s.store<Given>().get(), dir = dirOf(s);
        const left = g && existsSync(dir) ? await inLine(g.repo, () => unsent({ ...local(g.repo), dir, roots: g.roots }, host.signal)) : undefined;
        if (!left) continue;
        s.store<Given>().update((cur) => cur && { ...cur, unsent: left });
        await host.module<PointsApi>("host-points")?.save(s);
      }
    },
  };
}
