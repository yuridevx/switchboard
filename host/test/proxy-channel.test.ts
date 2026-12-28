// Эталоны Host дизайна «Посредник — часть машины», шаг «Host без ключей»: канал к посреднику, снимок живых сессий, секрет сессии, итоги вызовов,
// слово службы. Посредник на стенде поддельный (канал по договору); что он делает с вызовами — эталоны посредника (proxy/test).
// Источник свойства — над каждым эталоном: условия совета (Astra, Neon) и блоки дизайна «канал», «секрет», «инструменты».
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseFrame, READ_MS, type Frame } from "@sb/protocol";
import { fileDial, REDIAL_MS } from "../src/core/proxy.ts";
import { make as machine } from "../src/modules/machine/machine.ts";
import { make as model } from "../src/modules/model/model.ts";
import { FakeProxy, MACHINE_PASS, stand, until, type Stand, type StandOptions } from "../stand/index.ts";

let st: Stand | undefined;
const closing: Array<() => void> = [];
afterEach(async () => {
  await st?.stop();
  st = undefined;
  for (const close of closing.splice(0)) close();
});

const A = "a@example.com";
const CS = "site@laptop";
const FABLE = "claude-fable-5-2";

/** Флот на стенде: модуль «модель сессии», каталог аккаунта Claude; посредник — поддельный. */
async function fleet(o: StandOptions = {}) {
  st = await stand({ ...o, modules: [model()], start: false });
  st.services.handlers["keys.list"] = () => ({ keys: [{ name: A, protocol: "claude", at: 1, tail: "tail" }] });
  st.services.handlers["keys.models"] = () => ({ models: [{ id: FABLE, window: 1_000_000 }] });
  st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "p1", name: "Проект", members: [] }] });
  await st.kernel.start();
  return st;
}
const open = () => st!.open("site", { key: "claude", model: FABLE });
const snaps = () => st!.proxy.of("proxy.sessions");
/** Ответ посредника на снимок держит тест: release отпускает все задержанные. */
function hold(p: FakeProxy): { release(): void } {
  const waits: Array<() => void> = [];
  p.handlers["proxy.sessions"] = (f) => new Promise((done) => waits.push(() => done((delete p.handlers["proxy.sessions"], (p as unknown as { answer(f: Frame): unknown }).answer(f)))));
  return { release: () => void waits.splice(0).forEach((w) => w()) };
}

describe("канал к посреднику", () => {
  // чьё: совет, условие Neon — до первого снимка посредник даёт временный отказ: Host шлёт снимок первым делом после открытия канала
  it("Host и посредник перезапущены — первым по новому каналу уходит снимок с живой сессией, раньше любого другого запроса", async () => {
    const first = await fleet();
    const { serial } = (await open()).s.rec;
    await first.kernel.shutdown("подмена Host");
    const proxy = new FakeProxy();
    await fleet({ home: first.home, holders: first.holders, proxy });
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "сессия подхвачена новым Host");
    expect(proxy.calls[0]!.type).toBe("proxy.sessions");
    expect((proxy.calls[0] as unknown as { sessions: unknown[] }).sessions).toMatchObject([{ serial, callsign: CS, harness: "claude", pair: { key: "claude", model: FABLE, protocol: "claude", window: 1_000_000 } }]);
  });

  // чьё: приёмка тикета «Host без ключей» (условие к порядку частей плана «host, затем proxy») — посредника нет: Host ждёт и подключается
  it("Host стартовал раньше посредника — сессия не failed и поднята, когда канал открылся в первый раз; Host не перезапускался", async () => {
    const first = await fleet();
    await open();
    await first.kernel.shutdown("подмена Host");
    const proxy = new FakeProxy();
    proxy.up = false;
    st = await stand({ home: first.home, holders: first.holders, proxy, modules: [model()], start: false });
    const kernel = st.kernel;
    const started = kernel.start();
    await until(() => st!.journal().some((l) => l.msg === "proxy_down"), "первая попытка открыть канал не удалась");
    expect(kernel.sessions.get(CS)!.state).not.toBe("failed");
    expect(proxy.calls).toHaveLength(0);
    proxy.up = true;
    await st.clock.due(REDIAL_MS);
    await started;
    await until(() => kernel.sessions.get(CS)?.state === "idle", "сессия поднята первым открытием канала");
    expect(st.kernel).toBe(kernel);
    expect(proxy.calls[0]!.type).toBe("proxy.sessions");
  });

  // чьё: факт — журнал дев-флота 4 дек., выкладки сборок 227 и 229: сборка подменила Host, а через секунду посредника; канал к уходящему
  // посреднику оборвался под подъёмом, 8 сессий из 8 встали в failed, их живые процессы сняты
  it("посредник подменён сразу после Host — канал рвётся под подъёмом сессии: она не failed, процесс под ней жив, поднята на новом канале", async () => {
    const first = await fleet();
    await open();
    await first.kernel.shutdown("подмена Host");
    const proxy = new FakeProxy();
    // уходящий посредник: канал открыт, на просьбу о секрете он уже остановлен
    proxy.handlers["proxy.secret"] = () => (delete proxy.handlers["proxy.secret"], proxy.drop("ввод закрыт"), new Promise(() => {}));
    st = await stand({ home: first.home, holders: first.holders, proxy, modules: [model()], start: false });
    const started = st.kernel.start();
    await until(() => st!.journal().some((l) => l.msg === "proxy_closed"), "канал оборвался под подъёмом");
    await st.clock.due(REDIAL_MS);
    await started;
    await until(() => st!.kernel.sessions.get(CS)?.state === "idle", "сессия поднята на канале к новому посреднику");
    expect(st.journal().filter((l) => l.msg === "session_failed" || l.msg === "orphan_kill")).toEqual([]);
    expect(proxy.dials).toBe(2);
  });

  // чьё: блок «канал» — обрыв канала: вызовы идут мимо Host, ход жив; Host подключается заново и первым делом шлёт снимок
  it("канал оборвался посреди хода — ход доходит до конца, сессия не failed; Host открывает канал заново и снова начинает со снимка", async () => {
    await fleet();
    const { s } = await open();
    st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "running", session_id: "s" });
    await until(() => s.state === "busy", "ход идёт");
    const before = st!.proxy.calls.length;
    st!.proxy.drop();
    expect(st!.proxy.open).toBe(false);
    st!.proc(CS).send({ type: "system", subtype: "session_state_changed", state: "idle", session_id: "s" });
    await until(() => s.state === "idle", "ход кончился без канала");
    expect(st!.journal().find((l) => l.msg === "proxy_closed")).toMatchObject({ level: "warn" });
    await st!.clock.due(REDIAL_MS);
    await until(() => st!.proxy.open && st!.proxy.calls.length > before, "канал открыт заново");
    expect(st!.proxy.dials).toBe(2);
    // чьё: разбор журнала 23 дек. — плановая остановка посредника не беда
    st!.proxy.drop("bye — новая сборка", true);
    expect(st!.journal().filter((l) => l.msg === "proxy_closed").map((l) => l.level)).toEqual(["warn", "info"]);
    expect(st!.proxy.calls[before]!.type).toBe("proxy.sessions");
    expect((st!.proxy.calls[before] as unknown as { sessions: Array<{ callsign: string }> }).sessions.map((x) => x.callsign)).toEqual([CS]);
  });

  // чьё: блок «канал» — нет канала: новая сессия не запускается, отказ словом; тикет «session.open отказывает no_proxy» — предел ожидания
  it("канала нет и за предел ожидания он не открылся — новая сессия не открывается: отказ no_proxy, записи и процесса нет", async () => {
    await fleet();
    st!.proxy.up = false;
    st!.proxy.drop();
    const asked = st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, key: "claude", model: FABLE } });
    await st!.clock.due(READ_MS);
    expect(await asked).toMatchObject({ ok: false, error: "no_proxy" });
    expect(st!.kernel.sessions.has(CS)).toBe(false);
    expect(st!.holders.spawns).toEqual([]);
  });

  // чьё: тикет «session.open отказывает no_proxy» (коробка, холодный старт машины: Host на связи с флотом раньше посредника) —
  // открытие ждёт канал по его сигналу, а не отказывает
  it("Host стартовал раньше посредника, session.open пришёл до первого открытия канала — сессия открыта, когда канал открылся", async () => {
    const proxy = new FakeProxy();
    proxy.up = false;
    st = await stand({ proxy, modules: [model()], start: false });
    st.services.handlers["keys.list"] = () => ({ keys: [{ name: A, protocol: "claude", at: 1, tail: "tail" }] });
    st.services.handlers["keys.models"] = () => ({ models: [{ id: FABLE, window: 1_000_000 }] });
    st.services.handlers["people.list"] = () => ({ people: [], projects: [{ id: "p1", name: "Проект", members: [] }] });
    const started = st.kernel.start();
    await until(() => st!.journal().some((l) => l.msg === "proxy_down"), "первая попытка открыть канал не удалась");
    const asked = st.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st.dir, key: "claude", model: FABLE } });
    await until(() => st!.clock.pending().includes(READ_MS), "открытие ждёт канал");
    expect(st.kernel.sessions.has(CS)).toBe(false);
    proxy.up = true;
    await st.clock.due(REDIAL_MS);
    await started;
    expect(await asked).toMatchObject({ ok: true });
    expect(st.kernel.sessions.has(CS)).toBe(true);
    expect(st.journal().some((l) => l.word === "no_proxy" && l.msg === "session.open")).toBe(false);
  });

  // чьё: тот же тикет — канал оборвался и переоткрывается (посредник подменён): открытие ждёт новый канал
  it("канал оборвался и открылся заново под session.open — сессия открыта на новом канале", async () => {
    await fleet();
    st!.proxy.drop();
    const asked = st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, key: "claude", model: FABLE } });
    await until(() => st!.clock.pending().includes(READ_MS), "открытие ждёт канал");
    await st!.clock.due(REDIAL_MS);
    expect(await asked).toMatchObject({ ok: true });
    expect(st!.proxy.dials).toBe(2);
    expect(st!.kernel.sessions.has(CS)).toBe(true);
  });

  // чьё: факт — рабочий флот 28 дек.: посредник лежал час, порт из его файла двери ОС выдала самому Host, и соединение с собой он держал
  // за канал ещё семь часов, к поднятому посреднику не шёл
  it("на порту умершего посредника отвечает не он — соединение закрыто за предел ответа, Host приходит к поднятому посреднику сам", async () => {
    const file = join(mkdtempSync(join(tmpdir(), "sb2-door-")), "door.json"), key = "k".repeat(32);
    const serve = (on: (s: net.Socket) => void) => new Promise<void>((ready) => {
      const all = new Set<net.Socket>(), srv = net.createServer((s) => (all.add(s), s.on("error", () => {}), on(s))); // Host рвёт соединение: на Windows сервер видит сброс
      closing.push(() => (all.forEach((s) => s.destroy()), srv.close()));
      srv.listen(0, "127.0.0.1", () => (writeFileSync(file, JSON.stringify({ door: "http://127.0.0.1:9", channel: { port: (srv.address() as net.AddressInfo).port, key }, pid: process.pid })), ready()));
    });
    // соединение с самим собой: что послано, то и пришло
    await serve((s) => s.pipe(s));
    const proxy = new FakeProxy(), back = proxy.dial, real = fileDial(file);
    proxy.dial = (on) => (proxy.up ? back(on) : real(on));
    proxy.up = false;
    st = await stand({ proxy, modules: [model()], start: false });
    await st.kernel.start();
    await st.clock.due(READ_MS);
    await until(() => st!.journal().some((l) => l.msg === "proxy_closed" && String(l.why).includes("не ответил за 10 с")), "немое соединение закрыто");
    proxy.up = true;
    await st.clock.due(REDIAL_MS);
    await until(() => proxy.sessions !== null, "снимок принят поднятым посредником");
  });

  // чьё: блок «канал» — файл двери читается при каждом подключении: у перезапущенного посредника порт и ключ новые
  it("посредник перезапущен — новый порт и новый ключ в файле двери: следующее подключение читает файл заново и называет новый ключ", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sb2-door-")), file = join(dir, "door.json");
    /** Канал посредника: слушатель на свободном порту; отдаёт ключ, которым назвалось соединение. */
    const listen = (key: string) => new Promise<{ port: number; hello: Promise<string>; close(): void; bye(): void }>((ready) => {
      let got = (_: string) => {};
      const hello = new Promise<string>((r) => (got = r));
      const all = new Set<net.Socket>();
      const srv = net.createServer((sock) => {
        all.add(sock);
        sock.setEncoding("utf8");
        sock.once("data", (line: string) => got(String(parseFrame(line.split("\n")[0]!)?.key)));
      });
      const close = () => { for (const sock of all) sock.destroy(); srv.close(); };
      closing.push(close);
      srv.listen(0, "127.0.0.1", () => {
        const port = (srv.address() as net.AddressInfo).port;
        writeFileSync(file, JSON.stringify({ door: `http://127.0.0.1:${port + 1}`, channel: { port, key }, pid: process.pid }));
        ready({ port, hello, close, bye: () => { for (const sock of all) sock.end('{"type":"bye","word":"bye","why":"стоп"}\n'); srv.close(); } });
      });
    });
    const dial = fileDial(file);
    const lost = () => { let done = (_planned?: boolean) => {}; return { on: { frame() {}, closed: (_why: string, planned?: boolean) => done(planned) }, gone: new Promise<boolean | undefined>((r) => (done = r)) }; };
    const first = await listen("k1".repeat(16)), one = lost();
    const a = await dial(one.on);
    expect(await first.hello).toBe("k1".repeat(16));
    expect(a.door).toBe(`http://127.0.0.1:${first.port + 1}`);
    // попрощался словом — остановка плановая; оборвал молча — нет
    first.bye();
    expect(await one.gone).toBe(true);
    const second = await listen("k2".repeat(16));
    const two = lost(), b = await dial(two.on);
    expect(await second.hello).toBe("k2".repeat(16));
    expect(b.door).toBe(`http://127.0.0.1:${second.port + 1}`);
    second.close();
    expect(await two.gone).toBe(false);
  });
});

describe("снимок: перемена не закончена до ответа посредника", () => {
  // чьё: совет, условие Astra — перемена сессии не завершена до ответа на снимок (переименования в Host нет: свойство — на правке проекта и снятии)
  it("правка проекта: ответ на session.update приходит только после ответа посредника на снимок с новым проектом", async () => {
    await fleet();
    await open();
    const n = snaps().length, held = hold(st!.proxy);
    let done = false;
    const asked = st!.request("session.update", { to: CS, patch: { project: "p1" } }).then((r) => ((done = true), r));
    await until(() => snaps().length > n, "снимок с новым проектом ушёл посреднику");
    expect((snaps().at(-1) as unknown as { sessions: Array<{ project?: string }> }).sessions[0]!.project).toBe("p1");
    expect(done).toBe(false);
    held.release();
    expect(await asked).toMatchObject({ ok: true });
  });

  it("снятие: ответ на session.remove приходит только после ответа посредника на снимок без этой сессии", async () => {
    await fleet();
    await open();
    const n = snaps().length, held = hold(st!.proxy);
    let done = false;
    const asked = st!.request("session.remove", { to: CS }).then((r) => ((done = true), r));
    await until(() => snaps().length > n, "снимок без сессии ушёл посреднику");
    expect((snaps().at(-1) as unknown as { sessions: unknown[] }).sessions).toEqual([]);
    expect(done).toBe(false);
    held.release();
    expect(await asked).toMatchObject({ ok: true });
    expect(st!.proxy.sessions).toEqual([]);
  });

  // чьё: блок «канал» — процесс сессии запускается только после ответа на снимок с ней
  it("запуск: процесса сессии нет, пока посредник не ответил на снимок с ней", async () => {
    await fleet();
    const n = snaps().length, held = hold(st!.proxy);
    const asked = st!.request("session.open", { to: "@laptop", spec: { name: "site", cwd: st!.dir, key: "claude", model: FABLE } });
    await until(() => snaps().length > n, "снимок с новой сессией ушёл посреднику");
    expect(st!.holders.spawns).toEqual([]);
    held.release();
    expect(await asked).toMatchObject({ ok: true });
    expect(st!.holders.spawns.map((x) => x.id)).toEqual([CS]);
  });
});

describe("секрет сессии", () => {
  // чьё: блоки «секрет» и «инструменты» — пропуска машины нет ни в строке запуска, ни в окружении, ни в настройках сессии; секрет сессии даёт посредник
  it("в запуске сессии нет пропуска машины: строка запуска, окружение и настройки называют только секрет сессии от посредника", async () => {
    await fleet();
    const { s, q } = await open();
    const secret = FakeProxy.secretOf(s.rec.serial);
    const spawn = st!.holders.spawns.find((x) => x.id === CS)!;
    const opts = q.options as { env: Record<string, string>; mcpServers: Record<string, { url: string; headers: Record<string, string> }> };
    for (const text of [JSON.stringify(spawn.args), JSON.stringify(spawn.env ?? {}), JSON.stringify(q.options)]) expect(text).not.toContain(MACHINE_PASS);
    expect(opts.env).toMatchObject({ ANTHROPIC_BASE_URL: st!.proxy.door, CLAUDE_CODE_OAUTH_TOKEN: secret });
    expect(opts.mcpServers.fleet).toEqual({ type: "http", url: `${st!.proxy.door}/mcp`, headers: { Authorization: `Bearer ${secret}` } });
    // чьё: дизайн «Сейф секретов» — команда sb ходит в ту же дверь с тем же секретом: адрес с ним — в окружении процесса
    expect(opts.env.SB_DOOR).toBe(st!.proxy.door.replace("http://", `http://${secret}@`));
    expect(st!.proxy.of("proxy.secret").map((f) => f.who)).toEqual([s.rec.serial]);
  });

  // чьё: блок «секрет» — секрет сессии привязан к её постоянному номеру: Host его не хранит и спрашивает перед каждым запуском процесса
  it("процесс сессии запущен заново — секрет спрошен у посредника ещё раз по тому же номеру, в папке Host файла секрета нет", async () => {
    await fleet();
    const { s } = await open();
    const first = (st!.sdk.last(CS)!.options as { env: Record<string, string> }).env.CLAUDE_CODE_OAUTH_TOKEN;
    await s.restart("pult~yuri@example.com");
    await until(() => s.state === "idle" && st!.proxy.of("proxy.secret").length === 2, "процесс запущен заново");
    expect(st!.proxy.of("proxy.secret").map((f) => f.who)).toEqual([s.rec.serial, s.rec.serial]);
    expect((st!.sdk.last(CS)!.options as { env: Record<string, string> }).env.CLAUDE_CODE_OAUTH_TOKEN).toBe(first);
    expect(existsSync(join(st!.home, "secret"))).toBe(false);
  });
});

describe("слово службы — посреднику", () => {
  const words = () => st!.proxy.of("proxy.changed").map((f) => f.what);

  // чьё: совет, условие Neon — proxy.changed keys и rewrite уходит на каждое принятое hello.ok связи флота
  it("каждое hello.ok связи флота — посреднику «изменилось» keys и rewrite: слово службы могло потеряться, пока связи не было", async () => {
    await fleet();
    await until(() => words().length === 2, "слова после первого hello.ok");
    expect(words()).toEqual(["keys", "rewrite"]);
    st!.link.drop();
    st!.link.open();
    await until(() => words().length === 4, "слова после второго hello.ok");
    expect(words()).toEqual(["keys", "rewrite", "keys", "rewrite"]);
  });

  // чьё: тикет, п. 7 и 9 — кадр «изменилось» видов keys, rewrite и limits Host передаёт посреднику; limits несёт час
  it("кадр «изменилось» службы: keys, rewrite и limits с часом уходят посреднику; чужой вид — нет", async () => {
    await fleet();
    await until(() => words().length === 2, "слова после hello.ok");
    for (const f of [{ what: "keys" }, { what: "rewrite" }, { what: "limits", at: 77 }, { what: "builds" }]) st!.link.deliver({ type: "changed", from: ".keys", ...f });
    await until(() => words().length === 5, "слова по кадрам службы");
    expect(st!.proxy.of("proxy.changed").slice(2).map(({ what, at }) => ({ what, ...(at !== undefined ? { at } : {}) }))).toEqual([{ what: "keys" }, { what: "rewrite" }, { what: "limits", at: 77 }]);
  });
});

// чьё: слово владельца 22 дек. — к провайдеру через прокси аккаунта ходит машина по просьбе службы ключей; в просьбе — долгий токен аккаунта
describe("просьба службы ключей посреднику", () => {
  const ASK = { url: "https://auth.openai.com/oauth/token", method: "POST", headers: { "content-type": "application/json" }, body: "long-secret", proxy: "socks5://user:s3cret@proxy.example.com:1080" };
  const passed = () => st!.proxy.calls.filter((f) => f.type === "proxy.fetch");

  it("от службы ключей уходит посреднику как есть, ответ возвращается ей; человеку, сессии и другой машине — отказ, посреднику ничего не ушло; токена и пароля в журнале нет", async () => {
    st = await stand({ modules: [machine()] });
    st.proxy.handlers["proxy.fetch"] = () => ({ status: 200, body: '{"access_token":"new"}' });
    for (const from of ["pult~yuri@example.com", "site@laptop", "@server", ".memory"]) expect(await st.request("proxy.fetch", { to: "@laptop", ...ASK }, from)).toMatchObject({ ok: false, error: "forbidden" });
    expect(passed()).toEqual([]);
    expect(await st.request("proxy.fetch", { to: "@laptop", ...ASK }, ".keys")).toMatchObject({ ok: true, result: { status: 200, body: '{"access_token":"new"}' } });
    expect(passed()).toMatchObject([ASK]);
    st.proxy.handlers["proxy.fetch"] = () => { throw Object.assign(new Error("нет"), { word: "upstream", why: "через прокси proxy.example.com:1080: прокси не принял имя и пароль" }); };
    expect(await st.request("proxy.fetch", { to: "@laptop", ...ASK }, ".keys")).toMatchObject({ ok: false, error: "upstream", why: "через прокси proxy.example.com:1080: прокси не принял имя и пароль" });
    expect(JSON.stringify(st.journal())).not.toMatch(/long-secret|s3cret/);
  });
});
