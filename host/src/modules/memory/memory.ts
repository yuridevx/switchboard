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
import { memoryChanged, memoryMessage } from "@memory/core";
import { addCopy, changed, clone, type Copy, type Entry, fetch, folder, readCopy, receive, removeCopy, type Repo } from "@memory/git";
import { CALL_MS, factoryGet, READ_MS, Refusal, sessionCall, within } from "@sb/protocol";
import type { HostApi, Module, QueryPart, SessionApi } from "../../core/contract.ts";
import type { ProfilesApi } from "../profiles/contract.ts";

/** Общая папка флота — подпапка репозитория проекта с этим именем: соглашение, а не настройка. */
const FLEET = "fleet";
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
  const fetching = new Map<string, Promise<void>>();
  function fetched(repo: string): Promise<void> {
    let f = fetching.get(repo);
    if (!f) {
      f = inLine(repo, async () => {
        fetching.delete(repo);
        const r = { ...local(repo), env: await profiles().auth(repo) };
        await clone(r, host.signal);
        await fetch(r, host.signal);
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
  /** Репозиторий без входа в сеть: чтение копии и её снятие. */
  const local = (repo: string): Repo => ({ url: url(repo), branch: BRANCH, clone: cloneOf(repo), limit: CALL_MS });
  const copyOf = async (s: SessionApi, p: Place): Promise<Copy> => ({ ...local(p.repo), env: await profiles().auth(p.repo), dir: dirOf(s), roots: p.roots, author: { name: s.callsign, email: s.callsign } });
  const warn = (s: SessionApi, what: string) => (e: unknown) => host.log.warn("memory", { callsign: s.callsign, word: (e as Refusal).word ?? "error", why: `${what} — ${(e as Error).message}` });

  /** Папки памяти сессии по её проекту: адрес называет определение проекта — читается у службы фабрики в момент нужды. */
  async function placeOf(project: string | undefined): Promise<Place> {
    if (!project) throw new Refusal("no_project", "память проекта есть у проекта: сессии с ключом memory нужен project");
    const got = await within(host.call(factoryGet, { project }), READ_MS, "служба фабрики не ответила в предел", host.clock).catch((e: Refusal) => {
      throw e.word === "no_factory" ? new Refusal("no_memory_dir", `у проекта ${project} нет адреса папки памяти: его называет определение проекта (factory_apply)`) : e;
    });
    const [owner, name, ...rest] = (got.factory?.repo ?? "").split("/");
    if (!owner || !name) throw new Refusal("no_memory_dir", `у проекта ${project} нет адреса папки памяти: его называет определение проекта (factory_apply)`);
    return { repo: `${owner}/${name}`, roots: [...new Set([FLEET, rest.join("/")])] };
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
  async function prepare(s: SessionApi, p: Place): Promise<Given> {
    const kept = s.store<Given>().get(), dir = dirOf(s);
    // адрес папки проекта сменился — копия прежнего адреса убирается
    if (kept && !same(kept, p)) await discard({ repo: kept.repo, dir });
    const branch = fetched(p.repo);
    return inLine(p.repo, async () => {
      const c = await copyOf(s, p);
      let at: string;
      if (kept && same(kept, p) && existsSync(dir)) at = await branch.then(() => receive(c, host.signal, { fetched: true })).then((r) => r.at, (e: unknown) => (warn(s, "правки ветки не получены: память — какая есть в копии")(e), kept.at));
      else {
        await branch;
        at = await addCopy(c, host.signal);
      }
      const given: Given = { ...p, at, ...(kept?.whole ? { whole: kept.whole } : {}) };
      s.store<Given>().set(given);
      copies.set(s.callsign, { repo: p.repo, dir });
      return given;
    });
  }

  /** Память целиком текстом: папки копии как они лежат на диске — общая, затем проект. Индекс и закреплённое собираются из файлов сейчас. */
  async function whole(s: SessionApi, g: Given): Promise<string> {
    const dir = dirOf(s);
    const folders = await readCopy({ ...local(g.repo), dir, roots: g.roots }, host.signal);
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
    async compose(s) {
      if (!s.spec.memory) return {};
      const kept = s.store<Given>().get();
      // процесс пережил подмену Host: память у него в контексте, копия на диске — службу и сеть вклад не спрашивает
      if (s.info.launch === "attach" && kept) return part(dirOf(s), kept.roots);
      const given = await prepare(s, await placeOf(s.spec.project));
      texts.set(s.callsign, await inLine(given.repo, () => whole(s, given)));
      return part(dirOf(s), given.roots);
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
