// Память проекта у сессии — папка в git вместо кусочков профиля и документов. Включает её ключ документа сессии memory: true;
// без ключа сессия живёт на прежнем пути, и этот модуль её не касается.
// Папки сессии — общая папка флота и папка проекта в одном репозитории: адрес «репозиторий/папка» называет определение проекта
// (его знает служба фабрики), общая папка — подпапка fleet того же репозитория.
// На машине — клон на репозиторий и рабочая копия на сессию (её папки): копия создаётся с запуском процесса и убирается с сессией.
// Доставка — вложением в очередь ввода, без системного промпта и точек хода: память целиком — перед первым ходом процесса и после
// отметки сжатия или очистки в разговоре; «память изменилась» — когда ветка ушла вперёд (кадр «изменилось» вида memory и
// восстановление связи): разница между коммитом, с которым память дана сессии, и нынешним, по её тегам.
// Формат записи, раскладка папки и текст сообщения — дело @memory/core, git — @memory/git: здесь — сессии, очередь и вход в git.
// Запись копии в ветку этот модуль не ведёт.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { home, memoryChanged, memoryMessage } from "@memory/core";
import { addCopy, changed, clone, type Copy, type Entry, fetch, folder, readCopy, receive, removeCopy, type Repo } from "@memory/git";
import { CALL_MS, factoryGet, READ_MS, Refusal, sessionCall, within } from "@sb/protocol";
import type { HostApi, Module, QueryPart, SessionApi } from "../../core/contract.ts";
import type { ProfilesApi } from "../profiles/contract.ts";

/** Общая папка флота — подпапка репозитория проекта с этим именем: соглашение, а не настройка. */
/** Ветка памяти в репозитории. */
const BRANCH = "main";
/** Харнес, который берёт скилы из папки сам (плагином): Claude Code — имя, каким его называет движок. Остальным скилы идут строками сообщения. */
const CLAUDE_HARNESS = "claude";
/** Имя вложения памяти в очереди ввода. */
const ATTACH = "memory";

/** Где память проекта: репозиторий владелец/имя и папки сессии в нём — общая, затем проекта. */
type Place = { repo: string; roots: string[] };
/** Раздел сессии: её рабочая копия и что ей дано. at — коммит ветки, с которым сессии дана память; whole — номер вложения
 *  «память целиком», которое ход ещё мог не взять: следующее целое его снимает. */
type Given = Place & { at: string; whole?: string };

/** Счёт процессов git одной операции. */
type Cost = { git: number };
/** Ветка в клоне получена: cold — клон создан этим получением; во что оно обошлось — процессы git и время. */
type Branch = Cost & { cold: boolean; ms: number };

const same = (a: Place, b: Place) => a.repo === b.repo && a.roots.join("\n") === b.roots.join("\n");
/** Пути папки — от корня копии: по ним сессия открывает файлы. */
const from = (root: string, entries: Entry[]): Entry[] => entries.map((e) => ({ path: root ? `${root}/${e.path}` : e.path, text: e.text }));
const live = (s: SessionApi) => s.state === "idle" || s.state === "busy" || s.state === "waiting";

export function make(o: { /** адрес репозитория для git; тест даёт папку */ url?: (repo: string) => string } = {}): Module {
  const url = o.url ?? ((repo: string) => `https://github.com/${repo}.git`);
  let host: HostApi;
  /** копии сессий на диске: позывной → репозиторий и папка. Поднимается из разделов сессий; по нему копия убирается, когда сессии уже нет */
  const copies = new Map<string, { repo: string; dir: string }>();
  /** память целиком, собранная к запуску процесса: уходит во ввод, когда процесс готов */
  const texts = new Map<string, string>();
  /** очередь операций клона: рабочие копии делят его ссылки */
  const lines = new Map<string, Promise<unknown>>();
  function inLine<T>(repo: string, fn: () => Promise<T>): Promise<T> {
    const run = (lines.get(repo) ?? Promise.resolve()).then(fn);
    lines.set(repo, run.catch(() => {}));
    return run;
  }

  /** Получение ветки в клон — одно на всех, кто ждёт его в очереди клона: сессий у репозитория много, ветка одна. Кто пришёл, когда
   *  получение уже идёт, встаёт на следующее: коммит, о котором ему сказали, идущее могло не застать. Клона нет — он создаётся. */
  const fetching = new Map<string, Promise<Branch>>();
  function fetched(repo: string): Promise<Branch> {
    let f = fetching.get(repo);
    if (!f) {
      f = inLine(repo, async () => {
        fetching.delete(repo);
        const cost = { git: 0 }, from = host.clock.now();
        const r = { ...local(repo, cost), env: await profiles().auth(repo) };
        // свежий клон уже несёт нынешнюю ветку: получать её следом незачем
        const cold = await clone(r, host.signal);
        if (!cold) await fetch(r, host.signal);
        return { cold, git: cost.git, ms: host.clock.now() - from };
      });
      fetching.set(repo, f);
      f.catch(() => {});
    }
    return f;
  }

  const profiles = (): ProfilesApi => {
    const api = host.module<ProfilesApi>("host-profiles");
    if (!api) throw new Refusal("no_profiles", "модуля кусочков нет в этом Host: вход в git и список пишущих память — у него");
    return api;
  };
  const cloneOf = (repo: string) => join(host.dataDir, "memory", "clones", repo.replace("/", "__"));
  const dirOf = (s: SessionApi) => join(host.dataDir, "memory", "copies", s.serial);
  /** Репозиторий без входа в сеть: чтение копии и её снятие. cost — счёт процессов git операции. */
  const local = (repo: string, cost?: Cost): Repo => ({ url: url(repo), branch: BRANCH, clone: cloneOf(repo), limit: CALL_MS, ...(cost ? { seen: () => void cost.git++ } : {}) });
  const copyOf = async (s: SessionApi, p: Place, cost?: Cost): Promise<Copy> => ({ ...local(p.repo, cost), env: await profiles().auth(p.repo), dir: dirOf(s), roots: p.roots, author: { name: s.callsign, email: s.callsign } });
  const warn = (s: SessionApi, what: string) => (e: unknown) => host.log.warn("memory", { callsign: s.callsign, word: (e as Refusal).word ?? "error", why: `${what} — ${(e as Error).message}` });

  /** Папки памяти сессии по её проекту: адрес называет определение проекта — читается у службы фабрики в момент нужды. */
  async function placeOf(project: string | undefined): Promise<Place> {
    if (!project) throw new Refusal("no_project", "память проекта есть у проекта: сессии с ключом memory нужен project");
    const got = await within(host.call(factoryGet, { project }), READ_MS, "служба фабрики не ответила в предел", host.clock).catch((e: Refusal) => {
      throw e.word === "no_factory" ? new Refusal("no_memory_dir", `у проекта ${project} нет адреса папки памяти: его называет определение проекта (factory_apply)`) : e;
    });
    const at = home(got.factory?.repo ?? "");
    if (!at) throw new Refusal("no_memory_dir", `у проекта ${project} нет адреса папки памяти: его называет определение проекта (factory_apply)`);
    return at;
  }

  /** Убрать копию с диска: её коммиты и правки уходят с ней. Клона нет — убирается папка. */
  const discard = (c: { repo: string; dir: string }) => inLine(c.repo, async () => {
    if (!existsSync(c.dir)) return;
    if (existsSync(join(cloneOf(c.repo), ".git"))) await removeCopy({ ...local(c.repo), dir: c.dir }, host.signal);
    else await rm(c.dir, { recursive: true, force: true });
    host.log.info("memory", { why: "copy_removed", dir: c.dir });
  });

  /** Рабочая копия сессии к запуску процесса: нет — клон и копия на нынешней ветке; есть — получает правки ветки. Ветка недоступна,
   *  а копия есть — сессия идёт с тем, что на диске: разницу принесёт следующий сигнал. */
  async function prepare(s: SessionApi, p: Place, signal: AbortSignal, cost: Cost, took: Record<string, number>): Promise<Given> {
    const kept = s.store<Given>().get(), dir = dirOf(s);
    // адрес папки проекта сменился — копия прежнего адреса убирается
    if (kept && !same(kept, p)) await discard({ repo: kept.repo, dir });
    const branch = fetched(p.repo).then((b) => ((cost.git += b.git), (took[b.cold ? "clone" : "fetch"] = b.ms)));
    return inLine(p.repo, async () => {
      const c = await copyOf(s, p, cost);
      let at: string;
      if (kept && same(kept, p) && existsSync(dir)) {
        let from = 0;
        at = await branch.then(() => ((from = host.clock.now()), receive(c, signal, { fetched: true }))).then((r) => r.at, (e: unknown) => (warn(s, "правки ветки не получены: память — какая есть в копии")(e), kept.at));
        if (from) took.receive = host.clock.now() - from;
      } else {
        await branch;
        const from = host.clock.now();
        at = await addCopy(c, signal);
        took.copy = host.clock.now() - from;
      }
      const given: Given = { ...p, at, ...(kept?.whole ? { whole: kept.whole } : {}) };
      s.store<Given>().set(given);
      copies.set(s.callsign, { repo: p.repo, dir });
      return given;
    });
  }

  /** Память целиком текстом: папки копии как они лежат на диске — общая, затем проект. Индекс и закреплённое собираются из файлов сейчас. */
  async function whole(s: SessionApi, g: Given, signal = host.signal, cost?: Cost): Promise<string> {
    const dir = dirOf(s);
    const folders = await readCopy({ ...local(g.repo, cost), dir, roots: g.roots }, signal);
    const all = (kind: "records" | "skills" | "instructions") => folders.flatMap((f) => from(f.root, f[kind]));
    const instructions = all("instructions");
    return memoryMessage({
      project: basename(g.roots.at(-1)!) || basename(g.repo), dir, writes: profiles().writes(s.spec.model), records: all("records"),
      ...(instructions.length ? { instructions } : {}),
      ...(s.spec.tags?.length ? { tags: s.spec.tags } : {}),
      // список скилов строками — только харнесу, который своих скилов из папки не берёт
      ...(host.harness(s.spec.key) === CLAUDE_HARNESS ? {} : { skills: all("skills") }),
    });
  }

  /** Вложение памяти — во ввод сессии: хода оно не начинает. Память целиком несёт всё, что несло прежнее целое, которое ход не взял, — то снимается. */
  function put(s: SessionApi, text: string, full: boolean): void {
    const g = s.store<Given>().get();
    if (!g) return;
    if (full && g.whole) void s.cancel(g.whole).catch(() => {});
    const uuid = randomUUID();
    s.input(text, { attach: ATTACH, uuid });
    if (full) s.store<Given>().set({ ...g, whole: uuid });
  }

  /** Память целиком живой сессии заново: контекст модели начат с нуля или у сессии сменили теги. */
  function again(s: SessionApi, why: string): void {
    const g = s.store<Given>().get();
    if (!g) return;
    void inLine(g.repo, async () => {
      put(s, await whole(s, g), true);
      host.log.info("memory", { callsign: s.callsign, why, at: g.at });
    }).catch(warn(s, "память целиком не собрана"));
  }

  /** Ветка ушла вперёд: клон получает её, копия — правки, сессии уходит разница между тем, что ей дано, и нынешним — по её тегам. */
  function news(s: SessionApi, repo: string): void {
    const branch = fetched(repo);
    void inLine(repo, () => branch.then(() => told(s))).catch(warn(s, "правки ветки не получены"));
  }
  async function told(s: SessionApi): Promise<void> {
    const g = s.store<Given>().get();
    if (!g || !live(s)) return;
    const c = await copyOf(s, g);
    const got = await receive(c, host.signal, { fetched: true });
    if (got.why) host.log.warn("memory", { callsign: s.callsign, word: "stuck", why: `копия не свелась с веткой: ${got.why}` });
    if (got.at === g.at) return;
    const diff = await changed(c, g.roots, g.at, got.at, host.signal);
    const was = diff.map((d) => ({ root: d.root, ...folder(d.was) })), now = diff.map((d) => ({ root: d.root, ...folder(d.now) }));
    const own = host.harness(s.spec.key) === CLAUDE_HARNESS;
    const all = (fs: typeof was, kind: "records" | "skills") => fs.flatMap((f) => from(f.root, f[kind]));
    const text = memoryChanged({
      was: all(was, "records"), now: all(now, "records"), ...(s.spec.tags?.length ? { tags: s.spec.tags } : {}),
      // скилы строками — только харнесу, который своих скилов из папки не берёт
      ...(own ? {} : { skills: { was: all(was, "skills"), now: all(now, "skills") } }),
    });
    s.store<Given>().set({ ...g, at: got.at });
    if (text) put(s, text, false);
    host.log.info("memory", { callsign: s.callsign, why: "changed", from: g.at, at: got.at, told: !!text });
    // скилы Claude Code берёт из папки копии сам: изменились — «перечитать плагины»
    const skills = (fs: typeof was) => JSON.stringify(fs.map((f) => f.skills));
    if (own && skills(was) !== skills(now)) void host.call(sessionCall, { to: s.callsign, method: "reload" }).catch(warn(s, "скилы памяти обновились, сессия не перечитала"));
  }

  /** Сигнал о ветке: живые сессии на памяти этого репозитория (не назван — любого) получают правки по очереди клона. */
  function refresh(repo?: string): void {
    for (const s of host.sessions()) {
      const g = s.store<Given>().get();
      if (!s.spec.memory || !g || (repo && g.repo !== repo) || !live(s)) continue;
      news(s, g.repo);
    }
  }

  /** Вклад в запуск: встроенная память Claude выключена — память одна; папки памяти со скилами — плагинами харнеса. */
  const part = (dir: string, roots: string[]): QueryPart => ({
    settings: { autoMemoryEnabled: false },
    plugins: roots.filter((r) => existsSync(join(dir, r, "skills"))).map((r) => ({ type: "local", path: join(dir, r) })),
  });

  return {
    name: "host-memory",
    start(h) {
      host = h;
      for (const s of host.sessions()) {
        const g = s.store<Given>().get();
        if (g) copies.set(s.callsign, { repo: g.repo, dir: dirOf(s) });
      }
    },
    spec: { memory() {} },
    /** Ключ не назван — дочь в проекте родителя работает на том же, что он: на памяти проекта или на прежнем пути. */
    fill: { memory: (doc, parent) => (parent?.memory && (doc.project ?? parent.project) === parent.project ? true : undefined) },
    /** Память — у проекта с адресом папки: без него ключ не ставится, и проект у сессии с ключом не снимается. */
    async doc(spec, keys) {
      if (spec.memory && (keys.includes("memory") || keys.includes("project"))) await placeOf(spec.project ?? undefined);
    },
    applied(s, keys) {
      const g = s.store<Given>().get();
      const on = !!s.spec.memory, up = s.state !== "stopped" && s.state !== "failed";
      // ключ или проект сменили: кусочки, документы и папки памяти — вклад в запуск, он вступает в силу с новым процессом
      if (keys.includes("memory") || (on && keys.includes("project"))) {
        if (!on && g) {
          s.store<Given>().set(undefined);
          copies.delete(s.callsign);
          void discard({ repo: g.repo, dir: dirOf(s) }).catch(warn(s, "копия памяти не убрана"));
        }
        if (up) void s.restart();
      } else if (on && keys.includes("tags") && live(s)) again(s, "tags");
    },
    async compose(s, signal) {
      if (!s.spec.memory) return {};
      const kept = s.store<Given>().get(), dir = dirOf(s);
      // процесс пережил подмену Host: память у него в контексте, копия на диске — службу и сеть вклад не спрашивает
      if (s.info.launch === "attach" && kept) return part(dir, kept.roots);
      // копии до этого вклада не было — он её создаёт и, не доведённый до конца, убирает; копию с правками сессии не трогает
      const made = !existsSync(dir), from = host.clock.now(), cost: Cost = { git: 0 }, took: Record<string, number> = {};
      const p = await placeOf(s.spec.project);
      try {
        const given = await prepare(s, p, signal, cost, took);
        const read = host.clock.now();
        const text = await inLine(given.repo, () => whole(s, given, signal, cost));
        took.read = host.clock.now() - read;
        signal.throwIfAborted();
        texts.set(s.callsign, text);
        // во что обошёлся вклад: процессы git и время по шагам — клон (холодный путь) или получение ветки, копия, чтение папок
        host.log.info("memory", { callsign: s.callsign, why: "prepared", cold: took.clone !== undefined, git: cost.git, ms: host.clock.now() - from, ...took });
        return part(dir, given.roots);
      } catch (e) {
        if (made) {
          s.store<Given>().set(kept);
          copies.delete(s.callsign);
          await discard({ repo: p.repo, dir }).catch(warn(s, "копия памяти не убрана"));
        }
        throw e;
      }
    },
    on: {
      // процесс готов: память целиком встаёт во ввод раньше, чем он возьмёт первое сообщение
      state(s, _state, was) {
        if (was !== "starting" || !live(s) || !s.spec.memory) return;
        const text = texts.get(s.callsign), g = s.store<Given>().get();
        texts.delete(s.callsign);
        if (text !== undefined) {
          put(s, text, true);
          host.log.info("memory", { callsign: s.callsign, why: "start", at: g?.at });
        }
        // процесс пережил подмену Host: что ветка прошла за это время, сессия получает разницей
        else if (g) news(s, g.repo);
      },
      // контекст модели начат заново — сжатие или очистка: о них говорит запись разговора
      record(s, r) {
        if (s.spec.memory && r.kind === "mark" && (r.what === "compact" || r.what === "clear")) again(s, r.what);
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
        const c = copies.get(callsign);
        if (!c) return;
        copies.delete(callsign);
        void discard(c).catch((e: unknown) => host.log.warn("memory", { callsign, why: `копия памяти не убрана — ${(e as Error).message}`, dir: c.dir }));
      },
    },
    /** Идущие операции git снимает сигнал остановки Host: здесь — дождаться их конца. */
    async stop() {
      await Promise.all(lines.values());
    },
  };
}
