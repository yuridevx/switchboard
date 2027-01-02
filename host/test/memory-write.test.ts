// Эталоны записи памяти машины (дизайн «память проекта — папка в git», раздел «Запись сессии», шаг 4в): всё, что сессия изменила
// в папках своей копии, уходит в ветку после вызова инструмента и в конце хода — через проверку ядра; отказ, несведённые правки и
// замечания приходят автору сообщением флота; о новом коммите машина говорит службе, та — машинам кадром «изменилось».
// Стенд — настоящее ядро и модули, поддельные SDK, agy и службы; git — настоящий, удалённый репозиторий — папка (memory-world.ts); «машины» —
// два стенда на одном удалённом репозитории. Ожидания — по сигналам: строка журнала модуля, запрос службе, ввод у процесса.
// чьё: слово пользователя 10 дек. — секции «Запись — через проверку на машине» и «Слово человека — в истории git».
// Всё здесь — видимое ветке и автору: коммит, файлы копии, письма. Имён команд git, числа их запусков и того, что лежит в копии до отправки, тесты
// не держат: это устройство пакета (memory/git/src/git.test.ts, последняя группа). Строка журнала записи — только сигнал ожидания.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, watch, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import * as git from "@memory/git";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OUTER_MS } from "../src/core/contract.ts";
import { make as chat } from "../src/modules/chat/chat.ts";
import { make as memory } from "../src/modules/memory/memory.ts";
import { make as model } from "../src/modules/model/model.ts";
import { Refusal } from "@sb/protocol";
import { callEnd, FakeHolders, signal, stand, until, type Stand } from "../stand/index.ts";
import { world } from "./memory-world.ts";

// настоящий git; конец получения правок в копию — сигнал стенда
vi.mock("@memory/git", async (load) => { const real = await load<typeof git>(); return { ...real, receive: vi.fn((...a: Parameters<typeof git.receive>) => real.receive(...a).finally(signal)) }; });

const stands: Stand[] = [];
/** сайты, которым двойник службы уже дал адрес */
const sited = new Set<string>();
afterEach(async () => {
  for (const s of stands.splice(0)) await s.stop();
  sited.clear();
});

const PULT = "pult~yuri@example.com";
const FABLE = "claude-fable-5-2";
const HAIKU = "claude-haiku-5-5";
const NEON = "gemini-4-neon-high";
const CLAUDE = { key: "claude", model: FABLE };
const WEAK = { key: "claude", model: HAIKU };
const GEMINI = { key: "gemini", model: NEON };
const REPO = "team/kit";
const record = (name: string, tags: string[], body: string) => `---\nname: ${name}\ndescription: о чём ${name}\ntype: fact\ntags: [${tags.join(", ")}]\n---\n${body}\n`;
const PORTS = record("ports", ["ui"], "## Порт стенда {#port}\nпорт 8799\n\n## Прод\nпорт 443");
/** Запись, которой судья отказывает: шапки нет. */
const BARE = "порт 9000\n";

/** Ответ модели с вызовом инструмента и его результат — как их даёт Claude Code. */
const called = (id: string, name: string, input: Record<string, unknown>) => ({ type: "assistant", uuid: `a-${id}`, message: { id: `msg-${id}`, model: FABLE, content: [{ type: "tool_use", id, name, input }] } });
const result = (id: string) => ({ type: "user", uuid: `u-${id}`, message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: "ok" }] } });

const { root, remote, sh, commit, tip, inBranch, since } = world([["seed", "начало", { "fleet/memory/queue.md": record("queue", [], "На флот выкладывает только CI."), "site/memory/ports.md": PORTS }]]);
/** Словарь проекта у работы проекта: у «shop» его держит мастерская; у остальных определение не применено — словарь пуст. */
const EMPTY = { kinds: [], places: [], tags: [], asks: [] };
const SHOP = { ...EMPTY, kinds: [{ name: "fact", title: "Факт" }], tags: [{ name: "ui" }] };
/** Список пишущих память в определении мастерской проекта shop: не назван — словарь идёт без него, действует список флота. */
let shopWriters: string[] | undefined;

/** Машина флота: стенд Host на общем удалённом репозитории. Сигнал о новом коммите служба раздаёт всем машинам кадром «изменилось». */
async function machine(name = "laptop", o: Parameters<typeof stand>[0] = {}): Promise<Stand> {
  const st = await stand({ machine: name, home: realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-"))), modules: [chat(), model(), memory({ url: () => remote })], start: false, ...o });
  const h = st.services.handlers;
  h["keys.list"] = () => ({ keys: [{ name: "a@example.com", protocol: "claude", at: 1, tail: "tail", channels: { fable: { mode: "auto" }, other: { mode: "auto" } } }, { name: "g1@example.com", protocol: "gemini", at: 1, tail: "tail" }] });
  h["keys.models"] = (f: any) => ({ models: f.name === "gemini" ? [{ id: NEON, window: 1_000_000 }] : [{ id: FABLE, window: 1_000_000 }, { id: HAIKU, window: 200_000 }] });
  h["people.list"] = () => ({ people: [], projects: [{ id: "site", name: "Сайт", members: [], repo: `${REPO}/site` }, { id: "free", name: "Без определения", members: [], repo: `${REPO}/site` }, { id: "shop", name: "Мастерская", members: [], repo: `${REPO}/site` }] });
  h["github.token"] = () => ({ token: "t", expires: Number.MAX_SAFE_INTEGER });
  h["repos.get"] = () => ({ repos: [] });
  h["work.dictionary"] = (f: any) => (f.project === "shop" ? { ...SHOP, ...(shopWriters ? { writers: shopWriters } : {}) } : { ...EMPTY });
  h["memory.unsent"] = () => ({});
  h["memory.pushed"] = (f: any) => {
    for (const s of stands) s.link.deliver({ type: "changed", what: `memory/${f.repo}` });
    // служба даёт адрес тронутому сайту: первый коммит в папку — адрес новый
    return { sites: f.sites.filter((x: any) => !x.gone).map((x: any) => ({ name: x.name, url: `https://${x.name}-secret.sites.test/`, ...(sited.has(x.name) ? {} : (sited.add(x.name), { fresh: true })) })) };
  };
  await st.kernel.start();
  stands.push(st);
  return st;
}

/** Сессия стенда: позывной, копия памяти и то, что о ней пишет журнал модуля. */
async function open(st: Stand, name: string, spec: Record<string, unknown> = CLAUDE, wait = true) {
  const dealt = () => vi.mocked(git.receive).mock.settledResults.filter((r) => r.type !== "incomplete").length, had = dealt();
  const { s } = await st.open(name, { project: "site", tags: ["ui"], ...spec }, PULT);
  // раздача, которой вставшая сессия догоняет ветку, позади: дальше копию двигает только тест
  if (wait) await until(() => dealt() > had, `${name} догнала ветку`);
  const cs = s.callsign, dir = join(st.home, "memory", "copies", st.kernel.sessions.get(cs)!.rec.serial);
  /** коммит, который сессии дан: до него копия дошла */
  const at = () => st.stored("host-memory").sessions[cs]?.at;
  const told = (why: string, more: Record<string, unknown> = {}) => st.journal().filter((l) => l.msg === "memory" && l.callsign === cs && l.why === why && Object.entries(more).every(([k, v]) => (l as Record<string, unknown>)[k] === v));
  let n = 0;
  /** Сессия правит файл копии своим инструментом: вызов и его результат — записями разговора, как их даёт харнес. */
  const edit = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
    const id = `toolu_${name}_${++n}`;
    for (const e of [called(id, "Write", { file_path: join(dir, path), content: text }), callEnd(), result(id)]) st.proc(cs).send(e);
  };
  /** Ход идёт и взял сообщение от from: дальше сессия правит файлы и зовёт инструменты посреди хода. */
  const turn = async (text: string, from = PULT) => {
    const had = st.proc(cs).inputs.length;
    expect((await st.request("message", { to: cs, text }, from)).ok).toBe(true);
    await until(() => st.proc(cs).inputs.length > had, "сообщение у процесса");
    const uuid = st.proc(cs).inputs.at(-1)!.uuid as string;
    st.proc(cs).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    st.proc(cs).send({ type: "assistant", uuid: `a-${uuid}`, user_message_uuids: [uuid], message: { content: [] } });
    await st.proc(cs).settle();
  };
  /** Ход кончился: итог, затем «свободна» — как их шлёт харнес. */
  const end = async () => {
    st.proc(cs).send({ type: "result", subtype: "success", result: "готово", session_id: "s" });
    st.proc(cs).send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => s.state === "idle", "ход кончен");
  };
  /** Сообщения флота, пришедшие процессу сессии: ответы модуля памяти автору. */
  const letters = () => st.proc(cs).inputs.map((i) => (typeof i.message.content === "string" ? i.message.content : (i.message.content as Array<{ text: string }>).map((c) => c.text).join("\n"))).filter((t) => t.includes(`<fleet from="@${st.kernel.machine}" kind="message">`));
  return { s, cs, dir, told, at, edit, turn, end, letters };
}
type Seat = Awaited<ReturnType<typeof open>>;
/** Запись сессии дошла до исхода: строка журнала модуля с этим состоянием. */
const written = (a: Seat, state: string, n = 1) => until(() => a.told("write", { state }).length === n, `запись ${a.cs}: ${state} × ${n}`);

describe("запись сессии уходит в ветку и приходит другим", () => {
  it.each([["Claude Code", CLAUDE], ["agy", GEMINI]] as const)("запись сессии A дошла вложением «память изменилась» сессии B на другой машине (%s); самой A она вложением не пришла; запись без замечаний — сообщений автору 0", async (_name, harness) => {
    const laptop = await machine("laptop"), desk = await machine("desk");
    const a = await open(laptop, "a"), b = await open(desk, "b", harness);
    if (harness === GEMINI) await until(() => !!desk.agy(b.cs) && b.s.state === "idle", "agy готов");
    const was = tip();
    await a.turn("запиши стенд");
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await written(a, "sent");
    // в ветке — коммит от имени сессии со словами о записи
    expect(inBranch("site/memory/stand.md")).toContain("Стенд на машине s1.");
    expect(since(was)).toEqual([{ author: `${a.cs} <${a.cs}>`, words: `${a.cs}: stand` }]);
    // службе — сигнал о коммите
    expect(laptop.services.of("memory.pushed")).toHaveLength(1);
    expect(laptop.services.of("memory.pushed")[0]).toMatchObject({ repo: REPO, commit: tip(), project: "site", by: a.cs, paths: ["site/memory/stand.md"], records: [{ path: "site/memory/stand.md", name: "stand", kind: "fact" }], sites: [] });
    // B на другой машине получает ветку по кадру службы: запись — разницей по её тегу
    await until(() => b.at() === tip(), "B получила правки");
    expect(b.told("changed")[0]).toMatchObject({ from: was });
    expect(existsSync(join(b.dir, "site", "memory", "stand.md"))).toBe(true);
    const had = harness === GEMINI ? 0 : desk.proc(b.cs).inputs.length;
    expect((await desk.request("message", { to: b.cs, text: "что нового?" }, PULT)).ok).toBe(true);
    const CHANGED = "Память проекта изменилась:\n- Новая запись: site/memory/stand.md — stand: о чём stand";
    if (harness === GEMINI) {
      // первый ход agy: память целиком и разница — ресурсами перед словами сообщения
      await until(() => desk.agy(b.cs).prompts.length === 1, "ход у agy");
      const res = desk.agy(b.cs).prompts[0]!.prompt as unknown as Array<{ resource?: { text: string } }>;
      expect(res.some((r) => r.resource?.text.includes(CHANGED))).toBe(true);
    } else {
      await until(() => desk.proc(b.cs).inputs.length > had, "сообщение у B");
      // первое сообщение B: память целиком и разница — блоками текста перед его словами
      expect((desk.proc(b.cs).inputs[had]!.message.content as Array<{ text: string }>).some((c) => c.text.includes(CHANGED))).toBe(true);
    }
    // автору своя запись разницей не приходит: «что дано» — её коммит; кадр службы ей сказать нечего
    expect(laptop.stored("host-memory").sessions[a.cs]).toMatchObject({ at: tip() });
    await laptop.settle(a.cs);
    expect(a.told("changed")).toHaveLength(0);
    expect(a.letters()).toHaveLength(0);
    expect(laptop.proc(a.cs).inputs.filter((i) => JSON.stringify(i.message.content).includes("Память проекта изменилась"))).toHaveLength(0);
  });

  it("проект с папкой в записи проекта и пустым словарём: запись сильной сессии принята без словарей проекта и лежит в ветке", async () => {
    const st = await machine();
    const a = await open(st, "a", { ...CLAUDE, project: "free" });
    await a.turn("запиши стенд");
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await written(a, "sent");
    expect(inBranch("site/memory/stand.md")).toContain("Стенд на машине s1.");
    expect(a.letters()).toHaveLength(0);
    expect(st.services.of("work.dictionary").length).toBeGreaterThan(0);
  });

  it("проект под мастерской со словарём: запись с видом вне словаря — отказ словами ядра, в ветке её нет", async () => {
    const st = await machine();
    const a = await open(st, "a", { ...CLAUDE, project: "shop" });
    const was = tip();
    await a.turn("запиши слух");
    a.edit("site/memory/rumor.md", record("rumor", ["ui"], "Говорят, стенд переедет.").replace("type: fact", "type: rumor"));
    await written(a, "refused");
    await until(() => a.letters().length === 1, "отказ у автора");
    expect(a.letters()[0]).toContain("вида записи нет в словаре проекта: rumor (memory/rumor.md); есть fact");
    expect(tip()).toBe(was);
  });

  it("замечание принятой записи приходит автору сообщением флота", async () => {
    const st = await machine();
    const a = await open(st, "a");
    await a.turn("положи файл");
    a.edit("site/notes.md", "файл вне раскладки");
    await written(a, "sent");
    await until(() => a.letters().length === 1, "замечание у автора");
    expect(a.letters()[0]).toContain("Запись памяти принята");
    expect(a.letters()[0]).toContain("- раскладка · site/notes.md: файл вне раскладки");
    expect(inBranch("site/notes.md")).toBe("файл вне раскладки");
  });

  it("правка общей папки флота сессией проекта принята с замечанием «общая»: её получат все проекты (чьё: находка теста памяти 12 дек.)", async () => {
    const st = await machine();
    const a = await open(st, "a");
    await a.turn("положи файл");
    a.edit("fleet/notes.txt", "всем проектам");
    await written(a, "sent");
    await until(() => a.letters().length === 1, "замечание у автора");
    expect(a.letters()[0]).toContain("- общая · fleet/notes.txt: правка в общей папке флота");
  });

  // чьё: дело pmx6r0757-y85 — применение определения читало файл из git раньше, чем машина отправила правку
  it("служба просит отправить правку посреди хода: ответ приходит, когда она в ветке; не принятую проверкой ответ называет; копия чистая — называть нечего", async () => {
    const st = await machine(), a = await open(st, "a"), ask = () => st.request("memory.send", { to: a.cs }, ".work");
    await a.turn("поправь определение");
    expect(await ask()).toMatchObject({ ok: true, result: { waits: [] } });
    // правку сделал инструмент, чей вызов ещё идёт: своей записи она пока не начала
    writeFileSync(join(a.dir, "site", "yard.json"), '{"project":"site"}');
    expect([await ask(), inBranch("site/yard.json")]).toMatchObject([{ ok: true, result: { waits: [] } }, '{"project":"site"}']);
    const was = tip();
    writeFileSync(join(a.dir, "site", "memory", "bare.md"), BARE);
    writeFileSync(join(a.dir, "site", "yard.json"), '{"project":"site","tags":[]}');
    for (const time of ["первая просьба", "повтор"]) expect(await ask(), time).toMatchObject({ ok: true, result: { waits: ["site/memory/bare.md", "site/yard.json"] } });
    expect(tip()).toBe(was);
    await until(() => a.letters().length === 1, "отказ у автора");
  });

  it("запись идёт и в конце хода: файл изменён инструментом без общего рода", async () => {
    const st = await machine();
    const a = await open(st, "a");
    writeFileSync(join(a.dir, "site", "memory", "late.md"), record("late", ["ui"], "Записано в конце хода."));
    await st.turn(a.cs);
    await written(a, "sent");
    expect(inBranch("site/memory/late.md")).toContain("Записано в конце хода.");
  });
});

// чьё: тикет pmx6r0757-w878 (опыт code-4, 23 дек.): строку сессии заменили, и её автор об этом не узнавал — строка индекса прежняя, разницы нет
describe("автор узнаёт, что его строку заменили", () => {
  /** Что сессия получила со следующим сообщением, строками «Твои строки …»; ответ — и текст целиком. */
  async function next(st: Stand, a: Seat) {
    const had = st.proc(a.cs).inputs.length;
    expect((await st.request("message", { to: a.cs, text: "что нового?" }, PULT)).ok).toBe(true);
    await until(() => st.proc(a.cs).inputs.length > had, "сообщение у автора");
    const c = st.proc(a.cs).inputs[had]!.message.content;
    return (typeof c === "string" ? c : (c as Array<{ text: string }>).map((x) => x.text).join("\n")).split("\n").filter((l) => l.startsWith("- Твои строки"));
  }
  const two = async () => {
    const st = await machine(), a = await open(st, "a"), b = await open(st, "b");
    await a.turn("запиши порт");
    a.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 8443"));
    await written(a, "sent");
    await a.end();
    await until(() => b.at() === tip(), "правка у второй");
    return { st, a, b, mine: tip() };
  };

  it("другая сессия заменила её строку по свежему тексту: заметка — вместе со следующим сообщением, с прежним и новым текстом и именем; хода и письма нет", async () => {
    const { st, a, b, mine } = await two(), had = st.proc(a.cs).inputs.length;
    await b.turn("поправь порт");
    b.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 9443"));
    await written(b, "sent");
    await until(() => a.at() === tip(), "замена у автора");
    await st.settle(a.cs);
    expect([st.proc(a.cs).inputs.length, a.s.state, a.letters().length]).toEqual([had, "idle", 0]);
    expect(await next(st, a)).toEqual([`- Твои строки заменены (файл site/memory/ports.md, ${b.cs}): было «порт 8443», стало «порт 9443». Прежний текст целиком: git show ${mine.slice(0, 8)}:site/memory/ports.md`]);
    // заметка одна: следующее сообщение её не повторяет
    await st.turn(a.cs);
    expect(await next(st, a)).toEqual([]);
  });

  it("спор за одну строку: вторая получила обе стороны и оставила свою — первой пришла та же заметка", async () => {
    const st = await machine(), a = await open(st, "a"), b = await open(st, "b");
    // сигнал о коммите первой ко второй не дошёл: правки встречаются при отправке
    const pushed = st.services.handlers["memory.pushed"]!;
    st.services.handlers["memory.pushed"] = () => ({ sites: [] });
    await a.turn("запиши порт");
    a.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 8443"));
    await written(a, "sent");
    await a.end();
    st.services.handlers["memory.pushed"] = pushed;
    await b.turn("поправь порт");
    b.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 9443"));
    await written(b, "conflict");
    b.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 9443"));
    await written(b, "sent");
    await until(() => a.at() === tip(), "замена у автора");
    expect(await next(st, a)).toEqual([expect.stringContaining(`(файл site/memory/ports.md, ${b.cs}): было «порт 8443», стало «порт 9443».`)]);
    expect(await next(st, b)).toEqual([]);
  });

  it("заменены строки третьей стороны, а своя строка цела — заметки нет", async () => {
    const { st, a, b } = await two();
    await b.turn("поправь запись");
    b.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 8443").replace("## Прод", "## Боевой флот"));
    await written(b, "sent");
    await until(() => a.at() === tip(), "правка у автора");
    expect(await next(st, a)).toEqual([]);
  });
});

describe("судья записи: кто вправе писать и слово человека", () => {
  // чьё: слово владельца 16 дек. — «доступ к памяти всем моделям по матчу из конфига вайтлиста мастерской»; дизайн «Семейство модели», эталон 4.
  // Здесь же — запись с видом из словаря мастерской принята
  it("список пишущих — из определения мастерской: модель семейства списка пишет; строку убрали из определения — та же модель читает, код тот же", async () => {
    // строка определения решает сама: Haiku в списке флота нет, а в списке этой мастерской есть
    shopWriters = ["fable", "haiku"];
    try {
      const st = await machine();
      const a = await open(st, "a", { ...WEAK, project: "shop" });
      await a.turn("запиши порт");
      a.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 8443"));
      await written(a, "sent");
      expect(inBranch("site/memory/ports.md")).toContain("порт 8443");
      // определение сменили: строки «haiku» больше нет — список читается у словаря на каждой записи
      shopWriters = ["fable"];
      const was = tip();
      a.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 9443"));
      await written(a, "refused");
      await until(() => a.letters().some((l) => l.includes("писать в память проекта на твоей модели нельзя")), "отказ у автора");
      expect(tip()).toBe(was);
    } finally {
      shopWriters = undefined;
    }
  });

  // чьё: совет о сборке 112 (16 дек.), находка Fable — словарь не ответил при сборке сообщения памяти: сессии сказано «читаешь», а запись позже проходит
  it("словарь проекта не ответил при открытии сессии с памятью: сессия не открыта — отказ с причиной, а не сообщение «читаешь»", async () => {
    const st = await machine();
    st.services.handlers["work.dictionary"] = () => { throw new Refusal("offline", "работа проекта молчит"); };
    const r = await st.request("session.open", { to: "@laptop", spec: { name: "a", cwd: st.home, ...CLAUDE, project: "shop" } }, PULT);
    expect(r).toMatchObject({ ok: false, why: expect.stringContaining("работа проекта молчит") });
  });

  // чьё: стоп совета prod46 (16 дек.) — молчание словаря оставляло живую сессию без памяти после сжатия и роняло новый процесс существующей сессии
  it("словарь проекта замолчал у сессии, которая уже говорила: после сжатия память встаёт заново со словом «читаешь», новый процесс поднимается — сбоя нет, причина в журнале", async () => {
    const st = await machine();
    const a = await open(st, "a", { ...CLAUDE, project: "shop" });
    await st.request("message", { to: a.cs, text: "начали" }, PULT);
    await st.turn(a.cs, [], "ок");
    st.services.handlers["work.dictionary"] = () => { throw new Refusal("offline", "работа проекта молчит"); };
    const was = a.told("compact").length;
    await st.turn(a.cs, [{ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "manual", pre_tokens: 120_000, post_tokens: 9_000 } }], "");
    await until(() => a.told("compact").length === was + 1, "память заново после сжатия");
    const soft = () => st.journal().filter((l) => l.level === "warn" && l.callsign === a.cs && String(l.why).includes("сессии сказано «читаешь»")).length;
    expect(soft()).toBe(1);
    await a.s.restart(PULT);
    expect([a.s.state, soft()]).toEqual(["idle", 2]);
  });

  // чьё: совет prod46 (16 дек.), довод Astra во всех трёх кругах — сессия без единого хода при молчащем словаре падала на новом процессе
  it("словарь проекта замолчал у открытой сессии без единого хода: новый процесс поднимается, сбоя нет — отказ только первому открытию", async () => {
    const st = await machine();
    const a = await open(st, "a", { ...CLAUDE, project: "shop" });
    st.services.handlers["work.dictionary"] = () => { throw new Refusal("offline", "работа проекта молчит"); };
    await a.s.restart(PULT);
    expect([a.s.state, a.s.rec.seq ?? 0]).toEqual(["idle", 0]);
  });

  // чьё: совет prod47 (16 дек.) — у сессии, остановленной до старта Host, запуска в этом Host не было: молчание словаря её не роняет
  it("словарь проекта замолчал у говорившей сессии, остановленной до старта Host: перевод на другой харнес проходит — отказа нет", async () => {
    const old = await machine();
    const a = await open(old, "a", { ...CLAUDE, project: "shop" });
    await old.request("message", { to: a.cs, text: "начали" }, PULT);
    await old.turn(a.cs, [], "ок");
    await old.request("session.stop", { to: a.cs }, PULT);
    await old.kernel.shutdown("подмена");
    const st = await machine("laptop", { home: old.home, holders: old.holders });
    st.services.handlers["work.dictionary"] = () => { throw new Refusal("offline", "работа проекта молчит"); };
    const r = await st.request("session.update", { to: a.cs, patch: { ...GEMINI } }, PULT);
    expect(r).toMatchObject({ ok: true });
    expect(st.kernel.sessions.get(a.cs)?.rec.spec.model).toBe(NEON);
  });

  it("слабая модель правит запись — отказ сообщением со словами ядра, в ветке правки нет; она же кладёт файл сайта — принято", async () => {
    const st = await machine();
    const a = await open(st, "a", WEAK);
    const was = tip();
    await a.turn("поправь порт");
    a.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 8443"));
    await written(a, "refused");
    // чьё: слово владельца — «Память пишут семейства из списка мастерской» — «в журнале — строка с моделью»
    expect(a.told("write", { state: "refused" })).toMatchObject([{ word: "no_writer", model: WEAK.model }]);
    await until(() => a.letters().length === 1, "отказ у автора");
    expect(a.letters()[0]).toContain("Запись памяти не принята и в ветку не ушла: папка site: писать в память проекта на твоей модели нельзя");
    expect(a.letters()[0]).toContain("«Для памяти: …»");
    expect(tip()).toBe(was);
    expect(st.services.of("memory.pushed")).toHaveLength(0);
    // запись возвращена, файл сайта — её право: сайт в память сессий не идёт
    a.edit("site/memory/ports.md", PORTS);
    a.edit("site/sites/shop/index.html", "<!doctype html><title>Магазин</title><p>страница</p>");
    await written(a, "sent");
    expect(inBranch("site/sites/shop/index.html")).toContain("Магазин");
    expect(inBranch("site/memory/ports.md")).toBe(PORTS.trimEnd());
    expect(since(was)).toHaveLength(1);
    // сигнал называет тронутый сайт папки проекта; адрес, который служба выдала впервые, приходит автору строкой
    expect(st.services.of("memory.pushed").at(-1)).toMatchObject({ sites: [{ name: "shop" }], records: [] });
    await until(() => a.letters().length === 2, "адрес сайта у автора");
    expect(a.letters()[1]).toMatch(/Запись памяти принята \([0-9a-f]{8}\)\.\nсайт shop: https:\/\/shop-secret\.sites\.test\//);
    // следующий коммит в тот же сайт: адрес прежний — сообщения автору нет; папка убрана — сигнал говорит gone
    a.edit("site/sites/shop/index.html", "<!doctype html><title>Магазин</title><p>страница 2</p>");
    await written(a, "sent", 2);
    rmSync(join(a.dir, "site", "sites", "shop"), { recursive: true });
    a.edit("site/sites/cafe/index.html", "<!doctype html><title>Кафе</title><p>страница</p>");
    await written(a, "sent", 3);
    expect(st.services.of("memory.pushed").at(-1)!.sites).toEqual([{ name: "cafe" }, { name: "shop", gone: true }]);
    // прежний адрес автору не повторялся: третье сообщение — о новом сайте
    await until(() => a.letters().length === 3, "адрес второго сайта у автора");
    expect(a.letters()[2]).toContain("сайт cafe: https://cafe-secret.sites.test/");
  });

  it("запись без шапки — отказ, в ветке прежний текст; шапка возвращена — новый текст в ветке", async () => {
    const st = await machine();
    const a = await open(st, "a");
    await a.turn("поправь порт");
    a.edit("site/memory/ports.md", BARE);
    await written(a, "refused");
    await until(() => a.letters().length === 1, "отказ у автора");
    expect(a.letters()[0]).toContain("у записи нет шапки или её полей: memory/ports.md");
    expect(inBranch("site/memory/ports.md")).toContain("порт 8799");
    a.edit("site/memory/ports.md", PORTS.replace("порт 8799", "порт 9000"));
    await written(a, "sent");
    expect(inBranch("site/memory/ports.md")).toContain("порт 9000");
    expect(a.letters()).toHaveLength(1);
  });

  // чьё: находка проверки памяти (тикет pmx6r0757-w180): запись в другой файл молча ждала вместе с отказанной правкой
  it("после отказа запись в другой файл: отказ называет оба файла и как вернуть текст ветки; возвращён — вторая запись в ветке", async () => {
    const st = await machine();
    const a = await open(st, "a");
    const was = tip();
    await a.turn("поправь порт и запиши стенд");
    a.edit("site/memory/ports.md", BARE);
    await written(a, "refused");
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await written(a, "refused", 2);
    await until(() => a.letters().length === 2, "второй отказ у автора");
    expect(a.letters()[1]).toContain("Вместе в ветку не ушли все правки копии: site/memory/ports.md, site/memory/stand.md");
    expect(a.letters()[1]).toContain(`в копии ${a.dir}: git checkout origin/main -- путь`);
    // названная команда возвращает текст ветки — следующая запись несёт только стенд
    sh(a.dir, ["checkout", "origin/main", "--", "site/memory/ports.md"]);
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await written(a, "sent");
    expect(inBranch("site/memory/stand.md")).toContain("Стенд на машине s1.");
    expect(inBranch("site/memory/ports.md")).toContain("порт 8799");
    expect(since(was).map((c) => c.words)).toEqual([`${a.cs}: stand`]);
  });

  // чьё: письмо велит команду git в копии; факт — CI 23 дек. 2026 (работа 158822119103): команда встретила замок индекса, который держала машина
  it("письмо об отказе приходит, когда git машины с копией уже кончил", async () => {
    const st = await machine();
    const a = await open(st, "a");
    await a.turn("поправь порт");
    // каждую запись индекса копии отмечает хук git: после письма их быть не должно — команда из письма встретила бы замок
    const mark = join(st.home, "touched"), touched = () => (existsSync(mark) ? readFileSync(mark, "utf8").length : 0), hooks = join(sh(a.dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"]).trim(), "hooks");
    mkdirSync(hooks, { recursive: true });
    writeFileSync(join(hooks, "post-index-change"), `#!/bin/sh\nprintf x >> '${mark.replaceAll("\\", "/")}'\n`, { mode: 0o755 });
    let then: number | undefined;
    a.edit("site/memory/ports.md", BARE);
    await until(() => a.letters().length === 1 && ((then ??= touched()), true), "отказ у автора");
    await st.settle(a.cs);
    expect(then).toBeGreaterThan(0);
    expect(touched()).toBe(then);
  });
});

describe("гонка правок и остановка", () => {
  // чьё: слово владельца «Работает как память Claude» — «Не свёл — автор получает сообщение и сводит файл в своей копии»; «один раз» — код.
  // Сведение двух копий и отправка после убранных меток — свойства пакета git (memory/git/src/git.test.ts); здесь — ответ автору
  it("правка не свелась с веткой: автору приходит список файлов с метками — один раз, пока метки в тех же файлах", async () => {
    const st = await machine();
    const a = await open(st, "a");
    await a.turn("прод — 9443");
    // то же место записи тем временем поправили другие, сигнала о ветке машина ещё не получила
    commit(["seed", "чужая правка", { "site/memory/ports.md": PORTS.replace("порт 443", "порт 8443") }]);
    const theirs = tip();
    a.edit("site/memory/ports.md", PORTS.replace("порт 443", "порт 9443"));
    await written(a, "conflict");
    await until(() => a.letters().length === 1, "список файлов у автора");
    expect(a.letters()[0]).toContain("правки не свелись — в файлах остались метки несведённой правки (<<<<<<< и >>>>>>>): site/memory/ports.md");
    expect(readFileSync(join(a.dir, "site", "memory", "ports.md"), "utf8")).toContain("<<<<<<<");
    // метки на месте, правка в другом файле: запись снова не свелась, второго письма о том же нет
    a.edit("site/memory/more.md", record("more", ["ui"], "Ещё запись."));
    await until(() => a.told("write").length === 2, "вторая запись дошла до исхода");
    await st.settle(a.cs);
    expect(a.letters()).toHaveLength(1);
    expect(tip()).toBe(theirs);
  });

  // чьё: тикет pmx6r0757-w876 — чужая правка встаёт в копию под сессией; файл, записанный целиком из прежнего текста, стирал её, и не знал никто
  it("старый текст целиком поверх свежей чужой правки: принят, а автору сказано, чью правку он отменил; та же строка, переписанная иначе, — без замечания", async () => {
    const laptop = await machine("laptop"), desk = await machine("desk"), FILE = "site/memory/ports.md";
    const a = await open(laptop, "a"), b = await open(desk, "b"), old = PORTS;
    await b.turn("поправь прод");
    b.edit(FILE, PORTS.replace("порт 443", "порт 8443"));
    await written(b, "sent");
    const theirs = tip();
    await until(() => a.at() === theirs, "правка в копии a");
    await a.turn("допиши тест");
    a.edit(FILE, `${old}\n## Тест\nпорт 1\n`);
    await written(a, "sent");
    await until(() => a.letters().length === 1, "замечание у автора");
    expect(a.letters()[0]).toContain(`- отмена · ${FILE}: запись целиком отменила свежую правку: ${b.cs} (${theirs.slice(0, 8)}).`);
    a.edit(FILE, `${PORTS.replace("порт 443", "порт 8443")}\n## Тест\nпорт 1\n`);
    await written(a, "sent", 2);
    await until(() => b.at() === tip(), "b получила обе");
    b.edit(FILE, readFileSync(join(b.dir, FILE), "utf8").replace("порт 8443", "порт 9443"));
    await written(b, "sent", 2);
    await desk.settle(b.cs);
    expect(b.letters()).toHaveLength(0);
  });

  // отдельно от прежнего: вместе они не укладывались в предел на Windows (CI 23 дек.) — каждая запись идёт настоящим git
  it("запись со свежей чужой правкой: переименована — без замечания, удалена — автору сказано, чьи правки ушли вместе с ней", async () => {
    const laptop = await machine("laptop"), desk = await machine("desk"), MORE = "site/memory/more.md";
    const a = await open(laptop, "a"), b = await open(desk, "b");
    await b.turn("запиши");
    for (const n of [1, 2]) {
      b.edit(MORE, record("more", ["ui"], `Правка ${n}.`));
      await written(b, "sent", n);
    }
    await until(() => existsSync(join(a.dir, MORE)) && readFileSync(join(a.dir, MORE), "utf8").includes("Правка 2."), "запись в копии a");
    // переименование со свежей чужой правкой внутри — не удаление: текст цел
    await a.turn("переименуй");
    renameSync(join(a.dir, MORE), join(a.dir, "site/memory/other.md"));
    a.edit("site/notes.md", "файл вне раскладки");
    await until(() => a.letters().length === 1, "замечание о раскладке");
    expect(a.letters()[0]).not.toContain("отмена");
    renameSync(join(a.dir, "site/memory/other.md"), join(a.dir, MORE));
    a.edit("site/notes.md", "ещё раз");
    await until(() => a.letters().length === 2, "запись вернулась под своё имя");
    await a.turn("прибери");
    rmSync(join(a.dir, MORE));
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await until(() => a.letters().length === 3, "замечание об удалении");
    expect(a.letters()[2]).toMatch(/- отмена · site\/memory\/more\.md: файл убран вместе со свежей правкой: b@desk \(\w{8}\), b@desk \(\w{8}\)\./);
  });

  // чьё: тикет pmx6r0757-w877 — письмо о споре предлагает оставить файл; оставленный и правка другой записи рядом не уходили никогда
  it("запись убрана автором и поправлена другим, рядом правка другой записи: письмо называет обе, а файл автор оставил — с концом хода уходит всё", async () => {
    const st = await machine(), a = await open(st, "a"), theirs = PORTS.replace("порт 443", "порт 8443");
    await a.turn("убери порты");
    commit(["seed", "чужая правка", { "site/memory/ports.md": theirs }]);
    rmSync(join(a.dir, "site/memory/ports.md"));
    a.edit("site/memory/more.md", record("more", ["ui"], "Соседняя правка."));
    await written(a, "conflict");
    await until(() => a.letters().length === 1, "письмо о споре");
    expect(a.letters()[0]).toMatch(/поправлена другой: site\/memory\/ports\.md[^]*ждут остальные правки копии: site\/memory\/more\.md/);
    await a.end();
    await written(a, "sent");
    expect(inBranch("site/memory/more.md")).toContain("Соседняя правка.");
    expect(inBranch("site/memory/ports.md")).toBe(theirs.trim());
  });

  // чьё: находка pmx6r0757-w583 — 18 дек. сессия простояла так 2 часа 10 минут: 209 строк журнала, автору ни одной
  it("неотправленная правка спорит с чужой: автору сразу — письмо с файлом, одно на спор, а не на каждый коммит; спор кончен — правки идут, новый спор назван снова", async () => {
    const st = await machine();
    const a = await open(st, "a");
    // соседка стоит в очереди раздачи за автором: правка дошла до неё — до автора очередь уже дошла
    const b = await open(st, "b");
    const NEXT = (n: number) => PORTS.replace("порт 8799", `порт ${n}`), apart = () => a.letters().filter((l) => l.includes("правки не свелись")), FILE = "site/memory/ports.md";
    /** Чужой коммит и сигнал о нём. */
    const theirs = (files: Record<string, string>) => (commit(["seed", "чужая правка", files]), st.link.deliver({ type: "changed", what: `memory/${REPO}` }));
    /** Правка, которой судья отказал: в шапке нет вида. */
    const refuse = async (text: string, n: number) => (a.edit(FILE, text.replace("type: fact\n", "")), await written(a, "refused", n));
    await a.turn("сделай сама", "boss@laptop");
    await refuse(NEXT(9000), 1);
    theirs({ [FILE]: NEXT(9100) });
    await until(() => apart().length === 1, "письмо о споре");
    expect(apart()[0]).toContain(`метки несведённой правки (<<<<<<< и >>>>>>>): ${FILE}`);
    for (const n of [2, 3]) {
      theirs({ "site/memory/base.md": record("base", ["ui"], `База на машине db${n}.`) });
      await until(() => b.at() === tip(), `правка ${n} у соседки`);
    }
    await st.settle(a.cs);
    // берёт ли копия, пока спор идёт, чужие правки других файлов, — не названо
    expect(apart()).toHaveLength(1);
    // спор чужих правок других файлов не держит: обе уже в копии
    expect(a.at()).toBe(tip());
    // автор вернул файлу текст ветки: правки снова доходят
    sh(a.dir, ["checkout", "origin/main", "--", FILE]);
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await written(a, "sent");
    await refuse(NEXT(9200), 2);
    theirs({ [FILE]: NEXT(9300) });
    await until(() => apart().length === 2, "новый спор назван");
  });

  // чьё: приёмка pmx6r0757-w477 (22 дек.) — доступ приложения к репозиторию сменили: прежний токен негоден, а его срок ещё идёт
  it("git отказал при отправке и при получении: токен репозитория до срока не держим — следующая команда берёт новый", async () => {
    const st = await machine(), a = await open(st, "a"), asked = () => st.services.of("github.token").length;
    const failed = () => st.journal().filter((l) => l.msg === "memory" && l.level === "warn").length;
    const put = (n: number) => a.edit("site/memory/stand.md", record("stand", ["ui"], `Стенд, правка ${n}.`));
    put(1);
    await written(a, "sent");
    expect(asked()).toBe(1);
    // отправку отклоняет сам репозиторий: для git это отказ, а не гонка за ветку
    const hook = join(remote, "hooks", "pre-receive");
    writeFileSync(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    try {
      put(2);
      await until(() => failed() === 1, "отправка отказана");
    } finally {
      rmSync(hook);
    }
    put(3);
    await written(a, "sent", 2);
    expect(asked()).toBeGreaterThan(1);
    const had = asked();
    // ветку получить неоткуда
    renameSync(remote, `${remote}.away`);
    try {
      st.link.deliver({ type: "changed", what: `memory/${REPO}` });
      await until(() => failed() === 2, "получение отказано");
    } finally {
      renameSync(`${remote}.away`, remote);
    }
    put(4);
    await written(a, "sent", 3);
    expect(asked()).toBeGreaterThan(had);
  });

  // что копия после остановки цела и пишет дальше, проверяет пакет git; здесь — остановка Host ждёт идущую отправку и называет снятое
  // чьё: слово code-chief 23 дек. — «правка, лежащая на диске без адресата, — та же потеря, только позже»
  it.each([["ветка недоступна", true], ["судья отказал", false]] as const)("запись не прошла (%s), сессию убрали: копия с правкой отложена, проект узнал — файлы и папка", async (_why, down) => {
    const st = await machine(), a = await open(st, "a");
    await a.turn("запиши");
    if (down) renameSync(remote, `${remote}.off`);
    a.edit("site/memory/stand.md", down ? record("stand", ["ui"], "Стенд на машине s1.") : "без шапки");
    await a.end();
    expect((await st.request("session.remove", { to: a.cs }, PULT)).ok).toBe(true);
    await until(() => st.services.of("memory.unsent").length === 1, "проект узнал о правке");
    const { dir, ...told } = st.services.of("memory.unsent")[0] as unknown as { dir: string };
    expect(told).toMatchObject({ project: "site", by: a.cs, files: ["site/memory/stand.md"] });
    expect(existsSync(a.dir)).toBe(false);
    expect(readFileSync(join(dir, "site/memory/stand.md"), "utf8")).toContain(down ? "Стенд на машине s1." : "без шапки");
  });

  // чьё: слово владельца 23 дек. о памяти — «потерь и молчания»: сбой назван автору, а не только журналу
  it("запись не ушла из-за сбоя: автору — одно письмо с файлом, посреди хода и на повторный сбой писем нет; его ход отправляет правку; ушла она или автор её убрал — новый сбой снова назван", async () => {
    const st = await machine(), a = await open(st, "a");
    const failed = () => st.journal().filter((l) => String(l.why).startsWith("запись копии в ветку не прошла")).length, off = () => renameSync(remote, `${remote}.off`), on = () => renameSync(`${remote}.off`, remote);
    /** Всё, что начато с копиями, кончено: сигнал о ветке, которой нет, встаёт в ту же очередь последним и пишет в журнал отказ. */
    const quiet = async () => {
      const said = () => st.journal().filter((l) => String(l.why).startsWith("правки ветки не получены")).length, had = said();
      st.link.deliver({ type: "changed", what: `memory/${REPO}` });
      await until(() => said() > had, "очередь копий пуста");
      await st.proc(a.cs).settle();
    };
    const stand = (text: string) => writeFileSync(join(a.dir, "site/memory/stand.md"), record("stand", ["ui"], text));
    /** Письмо стало ходом: процесс взял его. */
    const reading = async () => {
      const uuid = st.proc(a.cs).inputs.at(-1)!.uuid as string;
      st.proc(a.cs).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
      await until(() => a.s.state === "busy", "ход идёт");
      st.proc(a.cs).send({ type: "assistant", uuid: `a-${uuid}`, user_message_uuids: [uuid], message: { content: [] } });
      await st.proc(a.cs).settle();
    };
    await a.turn("запиши");
    off();
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await until(() => failed() === 1, "сбой посреди хода");
    await quiet();
    expect(a.letters()).toEqual([]);
    await a.end();
    await until(() => a.letters().length === 1, "письмо о сбое");
    expect(a.letters()[0]).toMatch(/Запись памяти не ушла в ветку: .*сбой связи, а не отказ.*site\/memory\/stand\.md/s);
    // письмо стало ходом; ветки всё ещё нет — второго письма о том же не будет
    await reading();
    await a.end();
    await until(() => failed() === 3, "повторный сбой");
    on();
    await a.turn("дальше");
    await a.end();
    await written(a, "sent");
    expect(a.letters()).toHaveLength(1);
    await a.turn("ещё");
    off();
    stand("Стенд на машине s2.");
    await a.end();
    await until(() => a.letters().length === 2, "письмо о новом сбое");
    // автор вернул файлу прежний текст: отправлять нечего, а следующий сбой — уже о другом
    await reading();
    stand("Стенд на машине s1.");
    await a.end();
    await quiet();
    on();
    await a.turn("и ещё");
    off();
    stand("Стенд на машине s3.");
    await a.end();
    await until(() => a.letters().length === 3, "письмо о третьем сбое");
    on();
  });

  // чьё: совет о выкладке 23 дек. (Neon) — запись конца хода, слившаяся с ждущей, теряла слова о сбое
  it("запись после инструмента ещё ждёт очереди, ход кончился, запись сорвалась: автор узнаёт, хотя запись одна на двоих", async () => {
    const st = await machine(), a = await open(st, "a"), b = await open(st, "b");
    // очередь клона держит запись соседки: её судья ждёт словарь проекта
    let go!: () => void, held = false;
    const gate = new Promise<void>((r) => (go = r)), dictionary = st.services.handlers["work.dictionary"]!;
    st.services.handlers["work.dictionary"] = async (f) => ((held = true), await gate, dictionary(f));
    await b.turn("запиши");
    b.edit("site/memory/other.md", record("other", ["ui"], "соседка"));
    await until(() => held, "запись соседки у судьи");
    await a.turn("запиши");
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await a.end();
    renameSync(remote, `${remote}.off`);
    go();
    await until(() => a.letters().length === 1, "письмо о сбое");
    expect(a.letters()[0]).toMatch(/сбой связи, а не отказ.*site\/memory\/stand\.md/s);
    renameSync(`${remote}.off`, remote);
  });

  // чьё: то же слово и слово code-chief 23 дек. — «правка, лежащая на диске без адресата, — та же потеря, только позже»
  it.each([["ветка недоступна", true], ["судья отказал", false]] as const)("остановили сессию, чья правка не ушла (%s): узнаёт проект, копия на месте; с ушедшей правкой остановка молчит", async (_why, down) => {
    const st = await machine(), a = await open(st, "a"), b = await open(st, "b"), unsent = () => st.services.of("memory.unsent");
    // служба молчит: очередь клона её ответа не ждёт — запись после запуска уходит (чьё: чтение совета 23 дек., pmx6r0757-w952)
    st.services.handlers["memory.unsent"] = () => new Promise(() => {});
    await a.turn("запиши");
    if (down) renameSync(remote, `${remote}.off`);
    a.edit("site/memory/stand.md", down ? record("stand", ["ui"], "Стенд на машине s1.") : "без шапки");
    await a.end();
    for (const x of [b, a]) expect((await st.request("session.stop", { to: x.cs }, PULT)).ok).toBe(true);
    await until(() => unsent().length > 0, "проект узнал");
    expect(unsent()).toEqual([expect.objectContaining({ project: "site", by: a.cs, dir: a.dir, files: ["site/memory/stand.md"], stands: true })]);
    expect(existsSync(join(a.dir, "site/memory/stand.md"))).toBe(true);
    if (!down) return;
    renameSync(`${remote}.off`, remote);
    expect((await st.request("session.start", { to: a.cs }, PULT)).ok).toBe(true);
    await written(a, "sent");
    expect(inBranch("site/memory/stand.md")).toContain("Стенд на машине s1.");
  });

  it("ветка не отвечала в последнем ходе, потом ответила: правка свободной сессии уходит с ближайшим сигналом о ветке, хода не ждёт", async () => {
    const st = await machine(), a = await open(st, "a");
    await a.turn("запиши");
    renameSync(remote, `${remote}.off`);
    // файл положен мимо вызова инструмента: запись у хода одна — на его конце
    writeFileSync(join(a.dir, "site/memory/stand.md"), record("stand", ["ui"], "Стенд на машине s1."));
    await a.end();
    await until(() => st.journal().some((l) => String(l.why).startsWith("запись копии в ветку не прошла")), "запись не прошла");
    renameSync(`${remote}.off`, remote);
    st.link.deliver({ type: "changed", what: `memory/${REPO}` });
    await written(a, "sent");
    expect(inBranch("site/memory/stand.md")).toContain("Стенд на машине s1.");
  });

  // чьё: находка code-4, 24 дек. — поезд 62 на Windows: запись соседа шла 10,5 с, и открытие отказано пределом вклада в запуск
  it("отправка соседа стоит: новая сессия открывается, не дожидаясь её, и получает память; ушедшую правку соседа ей приносит раздача", async () => {
    const m = await machine(), a = await open(m, "a");
    const at = (name: string) => join(root, name).replaceAll("\\", "/"), hook = join(remote, "hooks", "pre-receive");
    writeFileSync(hook, `#!/bin/sh\ntouch "${at("pushing")}"\nwhile [ ! -f "${at("go")}" ]; do sleep 0.2; done\n`, { mode: 0o755 });
    writeFileSync(join(a.dir, "site", "memory", "stand.md"), record("stand", ["ui"], "Стенд на машине s1."));
    const seen = watch(root, () => signal());
    await m.turn(a.cs, [called("toolu_w", "Bash", { command: "echo" }), callEnd(), result("toolu_w")]);
    await until(() => existsSync(at("pushing")), "отправка стоит");
    const opening = open(m, "b", CLAUDE, false);
    // срок внешнего: ветку держит чужая отправка
    await until(() => m.clock.pending().includes(OUTER_MS), "открытие ждёт ветку");
    m.clock.advance(OUTER_MS);
    const b = await opening;
    expect(existsSync(join(b.dir, "site", "memory", "stand.md"))).toBe(false);
    expect(existsSync(at("go"))).toBe(false);
    writeFileSync(at("go"), "");
    await until(() => existsSync(join(b.dir, "site", "memory", "stand.md")), "правка соседа в копии");
    seen.close();
  });

  it("остановка Host посреди отправки: идущая отправка доходит до конца, ждавшая очереди запись отказана словом", async () => {
    const old = await machine();
    const a = await open(old, "a");
    // удалённый репозиторий держит отправку, пока его не отпустят: запись стоит посреди git push
    const at = (name: string) => join(root, name).replaceAll("\\", "/"), hook = join(remote, "hooks", "pre-receive");
    writeFileSync(hook, `#!/bin/sh\ntouch "${at("pushing")}"\nwhile [ ! -f "${at("go")}" ]; do sleep 1; done\n`, { mode: 0o755 });
    const was = tip();
    writeFileSync(join(a.dir, "site", "memory", "stand.md"), record("stand", ["ui"], "Стенд на машине s1."));
    await old.turn(a.cs, [called("toolu_w", "Bash", { command: "echo" }), callEnd(), result("toolu_w")]);
    // сигнал — файл, который кладёт сам удалённый репозиторий, когда отправка до него дошла
    const seen = watch(root, () => signal());
    await until(() => existsSync(at("pushing")), "отправка стоит в удалённом репозитории");
    seen.close();
    // остановка начата посреди отправки: сигнал остановки погашен до первого ожидания, отправку отпускаем после него
    const stopped = old.kernel.shutdown("подмена");
    writeFileSync(at("go"), "");
    await stopped;
    // отправка дошла: коммит в ветке, запись кончена своим исходом; запись конца хода, ждавшая в очереди клона, не началась:
    // её первая команда отказана словом
    expect(tip()).not.toBe(was);
    expect(inBranch("site/memory/stand.md")).toContain("Стенд на машине s1.");
    expect(a.told("write", { state: "sent" })).toHaveLength(1);
    expect(old.journal().filter((l) => l.msg === "memory" && String(l.why).includes("снят")).map((l) => String(l.why))).toEqual([expect.stringMatching(/^запись копии в ветку не прошла — git \S+: снят$/)]);
  });

  // что с убранным замком запись проходит, проверяет пакет git
  it("замок от прежнего процесса git: отказ называет замок словами git и приходит автору один раз, копия несведённой не помечена", async () => {
    const st = await machine();
    const a = await open(st, "a");
    // замок индекса копии, каким его оставляет git, оборванный выходом Host по сроку
    writeFileSync(resolve(a.dir, sh(a.dir, ["rev-parse", "--git-path", "index.lock"])), "");
    const locked = () => st.journal().filter((l) => l.msg === "memory" && l.callsign === a.cs && (l as Record<string, unknown>).word === "locked");
    await a.turn("запиши стенд");
    a.edit("site/memory/stand.md", record("stand", ["ui"], "Стенд на машине s1."));
    await until(() => locked().length === 1 && a.letters().length === 1, "отказ записи с замком — в журнале и у автора");
    expect(String(locked()[0]!.why)).toMatch(/запись копии в ветку не прошла — git \S+: [\s\S]*index\.lock': File exists/);
    expect(a.letters()[0]).toMatch(/git не взял замок .*index\.lock/);
    expect(a.letters()[0]).toContain("Это не несведённые правки");
    // получение правок ветки встаёт на том же замке: причина та же словами git, автору второй раз не пишется
    commit(["seed", "чужая правка", { "site/memory/base.md": record("base", ["ui"], "База на машине db1.") }]);
    st.link.deliver({ type: "changed", what: `memory/${REPO}` });
    await until(() => locked().length === 2, "отказ получения с замком — в журнале");
    expect(String(locked()[1]!.why)).toMatch(/правки ветки не получены — git \S+: [\s\S]*index\.lock': File exists/);
    expect(a.letters()).toHaveLength(1);
    expect(st.journal().filter((l) => l.msg === "memory" && (l as Record<string, unknown>).word === "stuck")).toHaveLength(0);
    expect(a.told("write", { state: "conflict" })).toHaveLength(0);
  });
});

// чьё — у пяти следующих: пробы 24 дек. 2026
it("ветка ушла вперёд, пока процесс новой сессии поднимался: разница ей приходит без нового сигнала", async () => {
  const holders = new FakeHolders(), st = await machine("laptop", { holders });
  holders.failInitNext = 1;
  const opening = st.request("session.open", { to: "@laptop", spec: { name: "a", cwd: st.dir, project: "site", tags: ["ui"], ...CLAUDE } }, PULT);
  const cs = "a@laptop";
  await until(() => st.journal().some((l) => l.msg === "memory" && l.why === "prepared") && !!st.proc(cs), "процесс поднимается");
  commit(["seed", "чужая правка", { "site/memory/late.md": record("late", ["ui"], "Пришло, пока вставала.") }]);
  st.link.deliver({ type: "changed", what: `memory/${REPO}` });
  st.proc(cs).init();
  expect(await opening).toMatchObject({ ok: true });
  await until(() => st.stored("host-memory").sessions[cs].at === tip(), "разница дошла");
});

// чьё: прототип code-think 23 дек. (pmx6r0757-w1107) — снимок отказанной правки менялся от чужого файла, и автор получал то же письмо снова: 1 → 4
it("на один отказ — одно письмо, сколько бы ни писали другие: та же правка второй раз не судится, чужие в копию приходят", async () => {
  const st = await machine(), a = await open(st, "a");
  await a.turn("сделай сама", "boss@laptop");
  a.edit("site/memory/ports.md", BARE);
  await written(a, "refused");
  await a.end();
  // правка другого доходит до копии очередью, за записью конца прошлого хода: последняя закрывает последнюю
  for (const n of [1, 2, 3, 4]) {
    commit(["seed", "чужая правка", { [`site/memory/n${n}.md`]: record(`n${n}`, ["ui"], `Запись ${n}.`) }]);
    st.link.deliver({ type: "changed", what: `memory/${REPO}` });
    await until(() => a.at() === tip(), `правка ${n} дошла`);
    if (n < 4) await a.turn("дальше"), await a.end();
  }
  expect([a.letters().length, a.told("write", { state: "refused" }).length]).toEqual([1, 1]);
  expect(readFileSync(join(a.dir, "site/memory/ports.md"), "utf8")).toContain("порт 9000");
});

it("ветка ушла вперёд, пока сессия стояла: после запуска о прежнем отказе второго письма нет", async () => {
  const st = await machine(), a = await open(st, "a");
  await a.turn("сделай сама", "boss@laptop");
  a.edit("site/memory/ports.md", BARE);
  await written(a, "refused");
  await a.end();
  expect((await st.request("session.stop", { to: a.cs }, PULT)).ok).toBe(true);
  for (const n of [1, 2]) {
    commit(["seed", "чужая правка", { [`site/memory/n${n}.md`]: record(`n${n}`, ["ui"], `Запись ${n}.`) }]);
    if (n === 1) expect((await st.request("session.start", { to: a.cs }, PULT)).ok).toBe(true);
    else st.link.deliver({ type: "changed", what: `memory/${REPO}` });
    await until(() => a.at() === tip(), `правка ${n} дошла`);
    if (n === 1) await a.turn("дальше"), await a.end();
  }
  expect(a.told("write", { state: "refused" })).toHaveLength(1);
});
