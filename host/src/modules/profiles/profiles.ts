// Профиль сессии — список кусочков из git-репозиториев; каждая часть кусочка идёт в Claude штатным путём. Файлы читаются на каждом старте, копий нет.
// Состояние репозитория живёт в памяти Host: следующее сведение узнает его заново. Список репозиториев флота ведёт служба GitHub; машина его не хранит.
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { CALL_MS, githubToken, READ_MS, Refusal, reposGet, sessionCall, splitPiece, type Piece as PieceOut, type RepoClone, within } from "@sb/protocol";
import type { HostApi, Module, ModulePoints, QueryPart, SessionApi } from "../../core/contract.ts";
import { assemble, BadPieces, indexMeasure, namesIn, nearMemory, readPiece, valuesOf, type Assembly } from "./pieces.ts";
import { auth, gitWithin, syncRepo, unsent, type Git, type RepoState } from "./sync.ts";
import { FILE_MAX, insideFile, viewOf } from "./view.ts";

export type { Git, RepoState };

const SYNC_MS = 60_000;
/** Шаг состояния клона, чей репозиторий убран из списка флота, а работа в клоне не отправлена. */
const LEFT = "убран из списка";

/** Модели, которым открыта запись в память (слово пользователя 19 нояб. 2026: «Opus 5.5 и более сильные»; 16 дек. 2026: «Запись должна быть
 *  разрешена для всех моделей астра и гемини», «Для всех передовых моделей память разрешена», «сол тоже», «проблема что версия апдейтится»).
 *  Совпадение — по семейству, а не по версии: новая версия семейства пишет без правки кода. Claude Fable, GPT Astra, GPT Sol и Gemini — любая
 *  версия; Claude Opus — с 5.5. Любая другая и неизвестная модель память читает, но не пишет. Список один, здесь: справка флота называет
 *  правило без имён, свою модель сессия узнаёт из причины отказа. */
const WRITER_FAMILIES = [/^claude-fable-/, /^gpt-[\d.]+-(astra|sol)$/, /^gemini-/];
/** Claude Opus версии 5.5 и новее: «claude-opus-5-5», «claude-opus-6-0». */
const strongOpus = (name: string) => {
  const m = /^claude-opus-(\d+)-(\d+)$/.exec(name);
  return !!m && (Number(m[1]) > 5 || (Number(m[1]) === 5 && Number(m[2]) >= 5));
};
/** Пометка окна в имени ([1m]) модель не меняет. */
const writes = (model: string | undefined) => {
  const name = model?.replace(/\[1m\]$/, "");
  return !!name && (strongOpus(name) || WRITER_FAMILIES.some((f) => f.test(name)));
};
/** Без кусочка с памятью встроенная память Claude Code выключена: память одна — общая, в папку машины сессия не пишет. */
const NO_MEMORY: QueryPart = { settings: { autoMemoryEnabled: false } };
/** Индекс памяти кусочка: путь внутри его папки. */
const INDEX = "memory/MEMORY.md";
/** Сравнение путей: у Windows регистр букв в пути не значит ничего. */
const same = (p: string) => (process.platform === "win32" ? p.toLowerCase() : p);

/** Что модуль отдаёт соседям (host.module("host-profiles")): вход в git репозитория флота и список пишущих память — у обоих хозяин один, здесь. */
export type ProfilesApi = {
  /** окружение команды git с токеном приложения GitHub флота для репозитория владелец/имя; токен служит до своего срока */
  auth(repo: string): Promise<Record<string, string>>;
  /** модель из пишущих память */
  writes(model: string | undefined): boolean;
};

/** gone — репозитория больше нет в списке флота: токен ему не берётся, сети нет; клон без неотправленной работы убирается, с ней — остаётся. */
type Repo = { state: RepoState; running?: Promise<void>; again?: boolean; gone?: boolean };

export function make(o: { git?: Git } = {}): Module {
  /** git с пределом по часам ядра; тест даёт свой */
  let git = o.git;
  let host: HostApi;
  let timer: unknown;
  let stopping = false;
  const repos = new Map<string, Repo>();
  /** сессии, чей список на этом старте не собрался: причина уже в журнале */
  const broken = new Set<string>();
  /** последнее слово пропуска: журнал называет причину один раз, а не каждую минуту */
  let skipped: string | null = null;

  const root = () => join(host.dataDir, "profiles");
  const cloneOf = (repo: string) => join(root(), repo.replace("/", "__"));
  /** Папка кусочка на диске: на подъёме списка репозиториев ещё нет. Кусочек репозитория, убранного из списка флота, сессиям не подключается. */
  function folderOf(id: string): string | null {
    const p = splitPiece(id);
    if (!p || repos.get(p.repo)?.gone) return null;
    const dir = join(cloneOf(p.repo), p.folder);
    return existsSync(dir) ? dir : null;
  }

  /** Токен репозитория служит до своего срока: новый берётся, когда до срока осталось меньше предела одной команды git. */
  const tokens = new Map<string, { token: string; expires: number }>();
  async function token(repo: string): Promise<string> {
    const have = tokens.get(repo);
    if (have && host.clock.now() < have.expires - CALL_MS) return have.token;
    const fresh = await host.call(githubToken, { repo });
    tokens.set(repo, fresh);
    return fresh.token;
  }

  /** Клон репозитория, убранного из списка флота: без сети и токена. Неотправленной работы нет — клон удалён; есть — остаётся на диске,
   *  причина и файлы — в журнале (один раз) и в состоянии клона: дальше решает агент. */
  async function left(repo: string, r: Repo, clone: string): Promise<void> {
    if (!existsSync(clone)) return void repos.delete(repo);
    const { files, commits } = await unsent(git!, clone);
    if (!files.length && !commits.length) {
      rmSync(clone, { recursive: true, force: true });
      repos.delete(repo);
      return host.log.info("sync", { why: `${repo}: убран из списка — клон удалён` });
    }
    const error = `репозитория нет в списке флота, клон оставлен: неотправленных правок ${files.length}, локальных коммитов ${commits.length}`;
    if (r.state.op !== LEFT || r.state.error !== error) host.log.warn("sync", { word: "left", why: `${repo}: ${error} — ${[...files, ...commits].join(", ")}`, dir: clone });
    r.state = { state: "error", op: LEFT, error, files, dir: clone };
  }

  /** Одно сведение репозитория за раз; запись посреди идущего — следующее после него. */
  function kick(repo: string): Promise<void> {
    const r = repos.get(repo);
    if (!r) return Promise.resolve();
    if (r.running) {
      r.again = true;
      return r.running;
    }
    r.running = (async () => {
      const clone = cloneOf(repo);
      if (r.gone) return await left(repo, r, clone);
      const was = r.state.state;
      const state = await syncRepo(git!, repo, clone, host.machine, () => token(repo), (why) => host.log.info("sync", { why }));
      const { pulled, ...rest } = state;
      r.state = { ...rest, dir: clone, ...(state.state === "ok" ? { at: Date.now() } : r.state.at ? { at: r.state.at } : {}) };
      // сведение принесло чужие правки кусочков — работающие сессии этого репозитория перечитывают скилы, агентов и серверы плагинов
      if (pulled) for (const s of host.sessions()) {
        if (s.state === "stopped" || s.state === "failed" || !(s.spec.pieces ?? []).some((id) => splitPiece(id)?.repo === repo)) continue;
        void host.call(sessionCall, { to: s.callsign, method: "reload" }).catch((e: unknown) => host.log.warn("reload", { callsign: s.callsign, why: `кусочки ${repo} обновились, сессия не перечитала: ${(e as Error).message}` }));
      }
      if (state.state !== "ok") {
        // сведение не прошло — следующее возьмёт токен заново: негодный токен не держим до его срока
        tokens.delete(repo);
        host.log.warn("sync", { word: state.state, why: `${repo}: ${state.op} — ${state.error ?? state.files?.join(", ")}` });
      } else if (was !== "ok") {
        host.log.info("sync", { why: `${repo}: сведён` });
      }
    })()
      .catch((e) => {
        r.state = { state: "error", op: "rm", error: (e as Error).message, dir: cloneOf(repo) };
        host.log.warn("sync", { word: "error", why: `${repo}: ${(e as Error).message}` });
      })
      .finally(() => {
        r.running = undefined;
        if (r.again && !stopping) {
          r.again = false;
          void kick(repo);
        }
      });
    return r.running;
  }

  const clonesOnDisk = () => (existsSync(root()) ? readdirSync(root()).map((n) => n.replace("__", "/")) : []);

  /** Список репозиториев флота, каким его назвала служба; не читан или служба не ответила — нет. */
  let listed: string[] | undefined;

  /** Такт сведения: все репозитории списка флота. fresh — сначала перечитать список: когда связь с флотом принята, по кадру «изменилось»
   *  и по «свести сейчас»; такт по времени читает его, только пока список не прочитан. Служба отказала или молчит — не значит
   *  «репозиториев нет»: клоны не трогаем. */
  async function tick(fresh = false): Promise<void> {
    let word: string | null = null;
    if (fresh || !listed) {
      listed = undefined;
      try {
        listed = (await within(host.call(reposGet, {}), READ_MS, "нет ответа", host.clock)).repos;
      } catch (e) {
        word = (e as Refusal).word ?? "offline";
      }
    }
    if (word !== skipped && word) host.log.warn("sync", { word, why: `список репозиториев флота не прочитан: ${word} — сведение пропущено` });
    skipped = word;
    if (!listed) return;
    const wanted = listed;
    for (const repo of new Set([...wanted, ...repos.keys(), ...clonesOnDisk()])) {
      const r = repos.get(repo) ?? { state: { state: "wait" as const, dir: cloneOf(repo) } };
      r.gone = !wanted.includes(repo);
      repos.set(repo, r);
    }
    await Promise.all([...repos.keys()].map(kick));
  }

  function part(a: Assembly, s: SessionApi): QueryPart {
    const dirs = a.pieces.filter((p) => p.instructions).map((p) => p.dir);
    const append = nearMemory(a.near);
    return {
      plugins: a.pieces.map((p) => ({ type: "local", path: p.dir })),
      ...(dirs.length ? { additionalDirectories: dirs, env: { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: "1" } } : {}),
      // опции запуска от модели не зависят: папка памяти — память последнего кусочка с памятью; нет такого — встроенная память выключена
      settings: a.home ? { autoMemoryDirectory: join(a.home.dir, "memory") } : NO_MEMORY.settings,
      ...(append ? { append } : {}),
      defaults: { env: valuesOf(a.env) as Record<string, string>, settings: valuesOf(a.settings) },
      points: points(a, s),
    };
  }

  /** Точки хода сессии с набором: замок записи памяти — перед правкой файла; след и сведение — после правки и чтения. О действии модуль
   *  судит по его роду и пути файла, имён инструментов харнеса не знает. */
  function points(a: Assembly, s: SessionApi): ModulePoints {
    /** Запись памяти по пути файла. Память кусочка — всё в папке memory любого кусочка набора сессии: домашняя и соседние; память кусочка вне набора сюда не входит. */
    const recordOf = (file: unknown): { piece: string; record: string } | null => {
      if (typeof file !== "string") return null;
      const path = resolve(file);
      for (const p of a.pieces) {
        const dir = join(p.dir, "memory") + sep;
        if (p.memory && same(path).startsWith(same(dir))) return { piece: p.id, record: path.slice(dir.length).replaceAll("\\", "/").replace(/\.md$/, "") };
      }
      return null;
    };
    /** След: строка журнала машины на чтение записи, запись и отказ. Уровень «инфо»: в ленту сессии она не идёт — отказ там уже виден ответом инструмента. */
    const trace = (hit: { piece: string; record: string }, op: "read" | "write" | "refused") => host.log.info("memory", { callsign: s.callsign, model: s.spec.model, ...hit, op });
    return {
      // замок: запись в память кусочка — только модели из списка пишущих. Модель читается из документа на каждом вызове: смена модели действует со следующей записи
      before(call) {
        const hit = call.kind === "edit" ? recordOf(call.input.path) : null;
        if (!hit || writes(s.spec.model)) return;
        trace(hit, "refused");
        return `Память только для чтения: модель ${s.spec.model ?? "без имени"} не из пишущих память. Важное для памяти скажи в ответе тому, кто дал задачу.`;
      },
      after(call) {
        const file = call?.input.path;
        if (!call || typeof file !== "string" || (call.kind !== "edit" && call.kind !== "read")) return;
        if (call.kind === "edit") {
          // сессия записала файл в клон кусочка — сведение сразу
          const path = resolve(file);
          for (const repo of new Set(a.pieces.map((p) => splitPiece(p.id)!.repo))) if (path.startsWith(cloneOf(repo) + sep)) void kick(repo);
        }
        const hit = recordOf(file);
        if (hit) trace(hit, call.kind === "edit" ? "write" : "read");
      },
    };
  }

  /** Запрос просит собрать список сейчас: не собрался — отказ словом. */
  function check(list: string[]): Assembly {
    try {
      return assemble(list, folderOf);
    } catch (e) {
      throw e instanceof BadPieces ? new Refusal(e.word, e.message) : e;
    }
  }

  /** Кусочек в списке машины: сломанный манифест не прячет его, отказ скажет открытие. */
  function pieceOf(id: string, dir: string, repo: string, state: RepoState): PieceOut {
    const names = namesIn(dir);
    const has: Record<string, number> = {};
    for (const n of names) has[n.kind] = (has[n.kind] ?? 0) + 1;
    if (existsSync(join(dir, ".mcp.json"))) has.mcp = 1;
    if (existsSync(join(dir, "settings.json"))) has.settings = 1;
    if (existsSync(join(dir, "hooks", "hooks.json"))) has.hooks = 1;
    const base = { id, repo, has, ...(state.at ? { rev: new Date(state.at).toISOString() } : {}) };
    try {
      const { name, about, use } = readPiece(id, dir);
      if (use) has.set = use.length;
      return { ...base, title: name, ...(about ? { about } : {}), ok: state.state === "ok" || state.state === "wait", ...(state.state === "conflict" || state.state === "error" ? { why: `${state.op ?? ""} ${state.error ?? state.files?.join(", ") ?? ""}`.trim() } : {}) };
    } catch (e) {
      if (!(e instanceof BadPieces)) throw e;
      return { ...base, ok: false, why: e.message };
    }
  }

  const piecesOf = (s: SessionApi) => s.spec.pieces ?? [];

  /** Клоны машины строками: что с каждым сейчас. */
  const clones = (only?: Set<string>): RepoClone[] =>
    [...repos].filter(([repo]) => !only || only.has(repo)).map(([repo, r]) => ({
      repo, state: r.state.state, ...(r.state.op ? { op: r.state.op } : {}), ...(r.state.files?.length ? { files: r.state.files } : {}),
      ...(r.state.error ? { error: r.state.error } : {}), dir: cloneOf(repo), ...(r.state.at ? { at: r.state.at } : {}),
    }));

  return {
    name: "host-profiles",
    spec: {
      pieces(value) {
        const list = value as string[];
        if (list.length) check(list);
      },
    },
    applied(s, keys) {
      if (!keys.includes("pieces")) return;
      broken.delete(s.callsign);
      // новый набор вступает в силу с новым процессом
      return ["pieces"];
    },
    /** Сессия, открытая сессией без названных кусочков, берёт кусочки родителя — с ними память, инструкции и скилы. Пустой список назван: дочь без кусочков. */
    fill: { pieces: (_doc, parent) => parent?.pieces },
    compose(s) {
      // сессия на памяти проекта (ключ memory): кусочков, их инструкций и настройки встроенной памяти ей не идёт — её ведёт модуль памяти
      if (s.spec.memory) return {};
      const list = piecesOf(s);
      if (!list.length) return NO_MEMORY;
      try {
        const a = assemble(list, folderOf);
        broken.delete(s.callsign);
        return part(a, s);
      } catch (e) {
        if (!(e instanceof BadPieces)) throw e;
        // причина появилась в git после открытия: отказ в сборке не дал бы сессии подняться, и заменить список стало бы нельзя
        broken.add(s.callsign);
        host.log.error("profile", { word: e.word, callsign: s.callsign, why: `${e.message} — сессия без кусочков` });
        return NO_MEMORY;
      }
    },
    requests: {
      async "profile.list"() {
        if (!repos.size) await tick();
        const pieces: PieceOut[] = [];
        for (const [repo, r] of repos) {
          const clone = cloneOf(repo);
          if (r.gone || !existsSync(clone)) continue;
          for (const e of readdirSync(clone, { withFileTypes: true })) {
            if (!e.isDirectory() || e.name.startsWith(".")) continue;
            pieces.push(pieceOf(`${repo}/${e.name}`, join(clone, e.name), repo, r.state));
          }
        }
        return { pieces, repos: clones() };
      },
      /** «Свести сейчас»: весь список флота или только репозитории кусочков одной сессии. */
      async "profile.sync"({ session }: { session?: string }) {
        if (!session) {
          await tick(true);
          if (skipped) throw new Refusal(skipped, "список репозиториев флота не прочитан");
          return { repos: clones() };
        }
        const s = host.session(session);
        if (!s) throw new Refusal("not_found", `сессии ${session} нет на ${host.machine}`);
        const only = new Set(piecesOf(s).flatMap((id) => splitPiece(id)?.repo ?? []));
        if (!repos.size) await tick();
        await Promise.all([...only].map(kick));
        return { repos: clones(only) };
      },
      "profile.view"({ pieces }: { pieces: string[] }) {
        const a = check(pieces);
        const v = viewOf(a);
        const append = nearMemory(a.near);
        return {
          // подробности: что встанет в промпт, дерево наборов, победители и проигравшие настроек, файлы и то, что Claude не подключит
          prompt: { ...v.prompt, ...(append ? { append } : {}) },
          tree: v.tree,
          settings: v.settings,
          files: v.files,
          other: v.other,
          // мера индекса каждой памяти набора: считает машина, страница своих пределов не держит
          memory: [...(v.memory.home ? [v.memory.home] : []), ...v.memory.near].filter((m) => v.files[m.from]?.some((f) => f.path === INDEX)).map((m) => ({ piece: m.from, path: INDEX, ...indexMeasure(m.indexLines, m.indexBytes) })),
          items: [
            ...v.skills.map((x) => ({ kind: "skill", name: x.name, piece: x.from, path: x.path, about: x.description })),
            ...v.agents.map((x) => ({ kind: "agent", name: x.name, piece: x.from, path: x.path, about: x.description })),
            ...v.instructions.map((x) => ({ kind: x.rule ? "rule" : "instructions", name: x.path, piece: x.from, path: x.path, about: x.head })),
            ...v.mcp.map((x) => ({ kind: x.kind === "server" ? "mcp" : "hook", name: x.name, piece: x.from, about: x.detail })),
            ...Object.entries(v.settings).map(([name, w]) => ({ kind: "setting", name, piece: w.from, about: JSON.stringify(w.value) })),
            ...[...(v.memory.home ? [v.memory.home] : []), ...v.memory.near].map((m) => ({ kind: "memory", name: "memory", piece: m.from, path: "memory/MEMORY.md", about: `файлов ${m.files}` })),
          ],
        };
      },
      "profile.file"({ piece, path }: { piece: string; path: string }) {
        const dir = folderOf(piece);
        if (!dir) throw new Refusal("no_profile", `${piece}: такой папки нет в клонах`);
        const file = insideFile(dir, path);
        if (!file) throw new Refusal("not_found", `${piece}: файла ${path} в кусочке нет`);
        if (statSync(file).size > FILE_MAX) throw new Refusal("too_large", `${path}: больше ${FILE_MAX / 1024} КБ`);
        return { text: readFileSync(file, "utf8") };
      },
    },
    api: { auth: async (repo) => auth(await token(repo)), writes } satisfies ProfilesApi,
    start(h) {
      host = h;
      git ??= gitWithin(host.clock, CALL_MS);
      timer = host.clock.setInterval(() => void tick(), SYNC_MS);
      (timer as { unref?: () => void }).unref?.();
    },
    on: {
      // первое сведение — когда связь с флотом принята; пока её нет, список читает такт
      linked() {
        void tick(true);
      },
      changed(c) {
        if (c.kind === "repos") void tick(true);
      },
    },
    async stop() {
      stopping = true;
      host.clock.clearTimeout(timer);
      await Promise.all([...repos.values()].map((r) => r.running));
    },
  };
}
