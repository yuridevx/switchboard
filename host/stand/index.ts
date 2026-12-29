// Стенд Host: настоящее ядро на поддельных SDK, связи, службах, держателях и часах. Хранилище и журнал — во временной папке.
// Файл agy у ядра — файл стенда: его процесс у держателя — поддельный agy (agy.ts).
import { randomUUID } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach } from "vitest";
import { contract, Done, Empty, fail, isReply, newId, ok, TalkRecord, type Frame, type CheckedFrameDef, type Link, type LinkState, type LogLine, type ProxySeat, type ProxySession, type Ready, type Reply, type Transport } from "@sb/protocol";
import { testPort } from "@sb/protocol/testing";
import type { Dial } from "../src/core/proxy.ts";
import type { Module } from "../src/core/contract.ts";
import { Kernel, launchPrint, StartError } from "../src/core/kernel.ts";
import type { Session } from "../src/core/session.ts";
import { Disk, type CoreRecord } from "../src/core/store.ts";
import { AGY_BIN, type AgyUsage } from "./agy.ts";
import { CODEX_BIN, FakeCodex } from "./codex.ts";
import { FakeClock } from "./clock.ts";
import { FakeAgy, FakeHolders, serialOf, type FakeProc, type PointAnswer } from "./holders.ts";
import { PINNED } from "./pinned.ts";
import { FakeSdk, memoryDir, SDK_REPLIES, type FakeQuery } from "./sdk.ts";
import { marks, signal, unmet, until } from "./signal.ts";
import { quiet, taped, tapesOn, tapesOver } from "./tape.ts";
export { probe, type Says } from "./probe.ts";

/** Пропуск машины стенда: до процессов сессий он доходить не должен. */
export const MACHINE_PASS = "home:k00001:0123456789abcdef0123";
export { AGY_BIN, CODEX_BIN, FakeAgy, FakeCodex, FakeClock, FakeHolders, FakeSdk, memoryDir, SDK_REPLIES, PINNED, StartError, signal, until };
export type { AgyUsage, FakeProc, FakeQuery, PointAnswer };

/** Отпечаток запуска сессии прежнего Host на стенде без модулей с вкладом в запуск: с ним запись сессии стенда совпадает с тем, что соберёт новый. */
const EMPTY_PRINT = launchPrint({});

/** Конец вызова модели, как его шлёт процесс событием потока: итоговый счёт токенов — у последней записи ответа. */
export const callEnd = (usage: Record<string, unknown> = {}, parent: string | null = null) => ({ type: "stream_event", parent_tool_use_id: parent, event: { type: "message_delta", usage } });
/** Сообщение SDK с результатами инструментов: один кусок вывода, записей в нём — по числу результатов. */
export const results = (texts: string[]) => ({ type: "user", uuid: randomUUID(), message: { role: "user", content: texts.map((content, i) => ({ type: "tool_result", tool_use_id: `toolu_${i}`, content })) } });

// ожидание без своего предела кончается пределом теста: после теста ошибка называет, чего ждали
afterEach(() => {
  tapesOver();
  const what = unmet();
  const off = offSchema.splice(0);
  if (what.length) throw new Error(`стенд: не дождался — ${what.join("; ")}`);
  if (off.length) throw new Error(`стенд: ответ обработчика теста не по схеме результата — ${[...new Set(off)].join(" | ")}`);
});

/** Поддельное соединение с объектом машины. */
export class FakeLink {
  sent: Frame[] = [];
  state: LinkState = "closed";
  private onFrame: (f: Frame) => void = () => {};
  private onState: (s: LinkState) => void = () => {};
  private waits = new Map<string, (r: Reply) => void>();
  /** ответы платформы на кадры Host с id: имя кадра → ответ */
  answers: Record<string, (f: Frame) => Reply | undefined | Promise<Reply | undefined>> = {};

  connect = (o: { onFrame: (f: Frame) => void; onState: (s: LinkState) => void }): Link => {
    this.onFrame = o.onFrame;
    this.onState = o.onState;
    queueMicrotask(() => this.open());
    return {
      send: (f) => {
        this.sent.push(f);
        signal();
        if (isReply(f)) return this.waits.get(f.id)?.(f), true;
        // строка сессии с id: платформа отвечает, когда строка легла в картину
        const own = f.type === "session.state" ? (x: Frame) => ok(x.id!) : undefined, answer = f.id ? (this.answers[f.type] ?? own)?.(f) : undefined;
        if (answer) void Promise.resolve(answer).then((r) => r && this.onFrame(r));
        return true;
      },
      close: () => void (this.state = "closed"),
    };
  };

  open(): void {
    this.state = "open";
    this.onState("open");
    this.onFrame({ type: "hello.ok", addr: "@laptop" });
  }
  drop(): void {
    this.state = "closed";
    this.onState("closed");
  }
  stop(): void {
    this.state = "stopped";
    this.onState("stopped");
  }
  /** Кадр от объекта машины. */
  deliver(f: Frame): void {
    this.onFrame(f);
  }
  /** Запрос от объекта машины: ждёт reply Host. */
  request(type: string, fields: Record<string, unknown> = {}, from = "pult~yuri@example.com"): Promise<Reply> {
    const id = newId("q");
    return new Promise((res) => {
      this.waits.set(id, res);
      this.onFrame({ ...fields, type, id, from, trace: newId("t") });
    });
  }
  of(type: string): Frame[] {
    return this.sent.filter((f) => f.type === type);
  }
  /** Изменения строки сессии, ушедшие в картину. */
  rows(callsign: string): Frame[] {
    return this.sent.filter((f) => f.type === "session.state" && f.callsign === callsign);
  }
}

/** Ответы обработчиков тестов мимо схемы результата: стенд копит их и роняет тест после него — даже когда код пережил бы такой ответ. */
const offSchema: string[] = [];

/** Обычный ответ служб пустого флота на запросы, которые модули шлют сами по себе, — в одном месте; тест переопределяет своё в handlers. */
const EMPTY_FLEET: Record<string, (f: Frame) => unknown> = {
  "reach.send": () => ({ online: false, devices: [] }),
  "rewrite.get": () => ({ rules: [] }),
  "fleet.list": () => ({ machines: [], sessions: [], people: [] }),
};

/** Поддельные службы: POST /call. Запрос другой машине и Keeper идёт им же: отправителя ставит вход — сессию, от имени которой просят, или машину. Отвечают, как настоящие: имя не из договора — отказ unknown_request, ввод не по схеме — bad_input,
 *  обработчика нет — unknown_request. Без обработчика отвечает только запрос, у которого результат по договору пуст (Done, Empty).
 *  Результат обработчика теста сверяется схемой результата. */
export class FakeServices implements Transport {
  calls: Frame[] = [];
  /** имя запроса → результат или отказ; as — сессия, от чьего имени просит Host */
  handlers: Record<string, (f: Frame, as?: string) => unknown> = {};
  call = async (given: Frame, as?: string): Promise<Reply> => {
    const def = contract.request(given.type), away = !!def && def.target !== "service" && def.target !== "fleet";
    const f = away ? { ...given, from: as ?? "@laptop" } : given;
    this.calls.push(f);
    signal();
    try {
      if (!def || def.target === "proxy") return fail(f.id!, "unknown_request", `${f.type} здесь не обслуживается`);
      if (as && def.machineOnly) return fail(f.id!, "forbidden", `${def.name} — только машине`);
      const { type: _t, id: _i, trace: _r, ...fields } = given;
      const input = def.input.safeParse(fields);
      if (!input.success) return fail(f.id!, "bad_input", input.error.issues.map((i) => `${i.path.join(".") || "ввод"}: ${i.message}`).join("; "));
      const h = this.handlers[f.type] ?? EMPTY_FLEET[f.type];
      if (!h) return def.output === Done || def.output === Empty ? ok(f.id!, {}) : fail(f.id!, "unknown_request", `${def.name}: обработчика нет`);
      const result = await h(f, as);
      const out = def.output.safeParse(result);
      if (!out.success) offSchema.push(`${def.name}: ${out.error.issues.map((i) => `${i.path.join(".") || "результат"}: ${i.message}`).join("; ")}`);
      return ok(f.id!, result);
    } catch (e) {
      const r = e as { word?: string; why?: string; message: string };
      return fail(f.id!, r.word ?? "module_failed", r.why ?? r.message);
    } finally {
      signal();
    }
  };
  open = (): Link => ({ send: () => true, close() {} });
  of(type: string): Frame[] {
    return this.calls.filter((f) => f.type === type);
  }
}

/** Поддельный посредник машины: канал по договору (protocol/src/contracts/proxy.ts), без двери и без ключей. Отвечает, как настоящий: ввод
 *  сверяется схемой договора, результат обработчика теста — схемой результата. Что он помнит, как настоящий: последний снимок и места сессий —
 *  место из снимка берётся только для сессии, о которой он не знает. Секрет — функция от того, чей он: один и тот же после любого перезапуска. */
export class FakeProxy {
  /** адрес двери, который Host отдаёт процессам сессий */
  door = "http://127.0.0.1:9";
  /** запросы Host по порядку */
  calls: Frame[] = [];
  /** последний снимок; null — снимка ещё не было */
  sessions: ProxySession[] | null = null;
  /** места сессий по номеру: их называет тест (seat) либо снимок */
  seats = new Map<string, Omit<ProxySeat, "serial">>();
  /** имя запроса → результат или отказ вместо обычного ответа; обещание — ответ ждёт теста */
  handlers: Record<string, (f: Frame) => unknown> = {};
  /** принимает ли соединения: false — посредник лежит */
  up = true;
  /** сколько раз Host открывал канал */
  dials = 0;
  private on: { frame(f: Frame): void; closed(why: string, planned?: boolean): void } | undefined;

  static secretOf = (who: string): string => `${who}.stand-signature`;

  dial: Dial = async (on) => {
    if (!this.up) throw new Error("посредник стенда лежит");
    this.dials++;
    this.on = on;
    signal();
    const mine = on;
    return { wire: { send: (f) => void this.take(mine, f), close: (why) => void (this.on === mine && this.drop(why)) }, door: this.door };
  };

  private answer(f: Frame): unknown {
    if (f.type === "proxy.sessions") {
      const sessions = (f as unknown as { sessions: ProxySession[] }).sessions;
      this.sessions = sessions;
      for (const serial of [...this.seats.keys()]) if (!sessions.some((s) => s.serial === serial)) this.seats.delete(serial);
      for (const s of sessions) if (s.seat && !this.seats.has(s.serial)) this.seats.set(s.serial, { account: s.seat.account });
      return { seats: sessions.map((s) => ({ serial: s.serial, ...this.seats.get(s.serial) })) };
    }
    if (f.type === "proxy.secret") return { secret: FakeProxy.secretOf(String(f.who)) };
    return {};
  }

  private async take(on: NonNullable<FakeProxy["on"]>, f: Frame): Promise<void> {
    this.calls.push(f);
    signal();
    let r: Reply;
    try {
      const def = contract.request(f.type);
      const { type: _t, id: _i, ...fields } = f;
      const input = def?.target === "proxy" ? def.input.safeParse(fields) : undefined;
      if (!def || !input) r = fail(f.id!, "unknown_request", `${f.type} посредник не обслуживает`);
      else if (!input.success) r = fail(f.id!, "bad_input", input.error.issues.map((i) => `${i.path.join(".") || "ввод"}: ${i.message}`).join("; "));
      else {
        const result = await (this.handlers[f.type]?.(f) ?? this.answer(f));
        const out = def.output.safeParse(result);
        if (!out.success) offSchema.push(`${def.name}: ${out.error.issues.map((i) => `${i.path.join(".") || "результат"}: ${i.message}`).join("; ")}`);
        r = ok(f.id!, result);
      }
    } catch (e) {
      const x = e as { word?: string; why?: string; message: string };
      r = fail(f.id!, x.word ?? "module_failed", x.why ?? x.message);
    }
    // канал за время ответа мог оборваться: ответ в оборванное соединение не уходит
    if (this.on === on) on.frame(r);
    signal();
  }

  /** Кадр посредника в Host — по схеме договора. */
  send<P>(def: CheckedFrameDef<P>, payload: P): void {
    this.on?.frame({ type: def.name, ...(def.payload.parse(payload) as object) });
  }
  /** Посредник посадил сессию (или назвал ей ожидание) и сказал об этом Host кадром. */
  seat(seat: ProxySeat): void {
    const { serial, broken: _broken, why: _why, ...place } = seat;
    this.seats.set(serial, { ...(place.account ? {} : this.seats.get(serial)), ...place });
    this.on?.frame({ type: "proxy.seat", ...seat });
  }
  /** Обрыв канала: посредник упал или остановлен. */
  drop(why = "посредник остановлен", planned?: boolean): void {
    const on = this.on;
    this.on = undefined;
    on?.closed(why, planned);
  }
  get open(): boolean {
    return !!this.on;
  }
  of(type: string): Frame[] {
    return this.calls.filter((f) => f.type === type);
  }
}

/** Номер сессии, которую стенд кладёт в базу до старта. */
export { serialOf };

/** Раздел модуля в базе до старта Host: машины и сессий по позывным (сессии — те, что стенд кладёт опцией sessions). */
export function seed(home: string, owner: string, v: { machine?: unknown; sessions?: Record<string, unknown> }): void {
  const disk = new Disk(join(home, "store"));
  if (v.machine !== undefined) disk.section(owner).set(v.machine);
  for (const [callsign, value] of Object.entries(v.sessions ?? {})) disk.section(owner, serialOf(callsign)).set(value);
  disk.close();
}

export type StandOptions = {
  modules?: Module[];
  machine?: string;
  /** записи сессий в базе до старта: сессии прежнего Host */
  sessions?: Array<Partial<CoreRecord> & { callsign: string }>;
  /** папка данных — та же между перезапусками Host */
  home?: string;
  /** держатели — те же между перезапусками Host */
  holders?: FakeHolders;
  /** посредник — тот же между перезапусками Host */
  proxy?: FakeProxy;
  sdkVersion?: string;
  /** файл agy на машине; по умолчанию — файл стенда */
  agy?: () => string | undefined;
  /** файл codex на машине; по умолчанию — файл стенда */
  codex?: () => string | undefined;
  /** стартовать сразу; по умолчанию да */
  start?: boolean;
  /** тест ждёт, что Host не встанет: причина — в error. Без этого слова стенд падает с ней сам */
  refused?: true;
};

export type Stand = {
  kernel: Kernel;
  sdk: FakeSdk;
  holders: FakeHolders;
  link: FakeLink;
  services: FakeServices;
  proxy: FakeProxy;
  clock: FakeClock;
  home: string;
  /** рабочая папка для сессий стенда */
  dir: string;
  exits: number[];
  /** строки «готов», которые Host сказал в свой stdout; linked и procs — было ли к этой минуте соединение с флотом и какие процессы сессий запущены */
  said: Array<{ line: Ready; linked: boolean; procs: string[] }>;
  /** почему Host не встал: у стенда со словом refused */
  error?: StartError;
  /** раздел модуля в базе идущего Host: машины и сессий по позывным */
  stored(owner: string): { machine?: any; sessions: Record<string, any> };
  /** строки журнала Host */
  journal(): LogLine[];
  /** записи файлов разговора машины, по порядку записи; каждая строка обязана пройти схему договора */
  talk(): TalkRecord[];
  /** запрос от страницы через соединение */
  request(type: string, fields?: Record<string, unknown>, from?: string): Promise<Reply>;
  /** открыть сессию и дождаться готовности */
  open(name: string, spec?: Record<string, unknown>, from?: string): Promise<{ s: Session; proc: FakeProc; q: FakeQuery }>;
  proc(callsign: string): FakeProc;
  /** нынешний процесс agy сессии */
  agy(callsign: string): FakeAgy;
  /** нынешний процесс Codex сессии */
  codex(callsign: string): FakeCodex;
  /** Барьер ввода: метка тем же путём, что ввод сессии, — очередь ядра, SDK, процесс; пришла — всё, что ядро отдало процессу до неё, у процесса. */
  settle(callsign: string): Promise<void>;
  /** ход: занята → события → итог → свободна */
  turn(callsign: string, events?: Array<Record<string, unknown>>, result?: string): Promise<void>;
  /** Рычаг «обрыв Host» с этого момента: держатели больше не слышат это ядро, его вход держателей заглушён; ядро остаётся на своей папке. */
  cut(): void;
  stop(): Promise<void>;
};

/** Копия папки данных идущего Host — как её застал бы обрыв в этот момент. Базу снимает сама база (vacuum into): файл открытой базы
 *  не копируется. Обрыв посреди операции базы (шаг куска вывода: запись уже в файле разговора, операция не закрыта) — файл базы и её
 *  журнал записи копией: незакрытую операцию база на копии не увидит, как после настоящего обрыва. Единственное место, которое
 *  знает, как снять хранилище. */
function snapshot(st: Stand): string {
  const to = realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  const store = join(st.home, "store");
  cpSync(st.home, to, { recursive: true, filter: (src) => src !== store });
  mkdirSync(join(to, "store"));
  const disk = st.kernel.disk as unknown as { db: { exec(sql: string): void }; inTx: boolean };
  if (!disk.inTx) disk.db.exec(`vacuum into '${join(to, "store", "host.db").replaceAll("'", "''")}'`);
  else for (const f of ["host.db", "host.db-wal"]) if (existsSync(join(store, f))) cpSync(join(store, f), join(to, "store", f));
  return to;
}

/** Правка записи сессии мимо её просьб: тест ставит случай, до которого живой сессии долго идти. */
export const amend = (s: Session, fix: (rec: CoreRecord) => unknown): void => s["edit"](() => fix(s.rec as CoreRecord));

/** Всё, что ставит обрыв: ждёт своего момента после каждой записи разговора. */
const crashing = new WeakMap<Stand, Array<() => void>>();

/** Рычаг «обрыв Host»: Host исчез — сейчас, либо как только when станет истинным сразу после очередной записи разговора (обрыв посреди
 *  обработки единицы вывода). В этот момент держатели перестают его слышать и снимается копия папки данных; на копии у тех же держателей
 *  поднимается новый Host — он и возвращается. Прежнее ядро остаётся на своей папке и новому не мешает. Модули новому — в o. */
export async function crashed(st: Stand, o: Pick<StandOptions, "modules" | "sdkVersion" | "start"> & { when?: () => boolean } = {}): Promise<Stand> {
  const { when, ...rest } = o;
  const home = await new Promise<string>((resolve, reject) => {
    const crash = (): boolean => {
      try {
        if (when && !when()) return false;
        st.cut();
        resolve(snapshot(st));
      } catch (e) {
        reject(e);
      }
      return true;
    };
    if (crash()) return;
    const list = crashing.get(st)!;
    const each = () => void (crash() && list.splice(list.indexOf(each), 1));
    list.push(each);
  });
  return stand({ ...rest, home, holders: st.holders, proxy: st.proxy });
}

export async function stand(o: StandOptions = {}): Promise<Stand> {
  // папка стенда — под настоящим именем, как её назовёт ядро: временная папка Windows бывает названа коротким именем (RUNNER~1)
  const home = o.home ?? realpathSync.native(mkdtempSync(join(tmpdir(), "sb2-host-")));
  const dir = join(home, "work");
  mkdirSync(dir, { recursive: true });
  // дверь событий хуков: порт первого Host называет стенд, дальше его хранит сама дверь — новый Host той же папки садится на прежний
  const doorFile = join(home, "hook-door.port");
  if (!existsSync(doorFile)) writeFileSync(doorFile, String(await testPort()));
  const machine = o.machine ?? "laptop";
  if (o.sessions) {
    const recs = o.sessions.map((r) => ({ serial: serialOf(r.callsign), spec: { name: r.callsign.split("@")[0], cwd: dir }, cwd: dir, sessionId: `sid-${r.callsign}`, sdk: o.sdkVersion ?? PINNED, applied: EMPTY_PRINT, stopped: false, by: "pult~yuri@example.com", since: 1, ...r }));
    const disk = new Disk(join(home, "store"));
    for (const r of recs) disk.saveRecord(r as CoreRecord);
    disk.close();
  }
  const sdk = new FakeSdk(o.sdkVersion ?? PINNED);
  const holders = o.holders ?? new FakeHolders();
  // вход держателей — свой у каждого ядра: после обрыва он заглушён
  const api = holders.view();
  const link = new FakeLink();
  const services = new FakeServices();
  const proxy = o.proxy ?? new FakeProxy();
  const clock = new FakeClock();
  holders.now = () => clock.now();
  const exits: number[] = [];
  const said: Stand["said"] = [];
  let linked = false;
  // у ключей документа «провайдер» и «модель» и у строки снимка посреднику хозяин один — модуль «модель сессии»; стенд без него ставит подделку: ключи приняты, пара в снимке — из документа, модель уходит процессу как есть
  const given = o.modules ?? [];
  const free = ["key", "model"].filter((k) => !given.some((m) => m.spec?.[k]));
  const pairStub: Module = { name: "stand-pair", spec: Object.fromEntries(free.map((k) => [k, () => {}])), compose: (s) => (s.spec.model ? { model: s.spec.model } : {}), proxied: (s) => ({ pair: { key: s.spec.key ?? "claude", model: s.spec.model ?? "stand-model", protocol: "claude" } }) };
  const kernel = new Kernel({
    home, machine, fleet: "home", base: "https://fleet.test", key: MACHINE_PASS, door: join(home, "door.json"), dial: proxy.dial, build: 1, sdkVersion: sdk.version,
    modules: given.some((m) => m.spec?.model) ? given : [...given, pairStub], sdk: sdk, agy: o.agy ?? (() => AGY_BIN), codex: o.codex ?? (() => CODEX_BIN), holders: api, connect: (c) => (linked = true, link.connect(c)), transport: services, clock, exit: (c) => void exits.push(c),
    ready: (line) => void said.push({ line, linked, procs: [...holders.procs.keys()] }),
  });
  // строка журнала Host — тоже событие на границе ядра: по ней ждут то, что модуль делает вне очереди ядра (git, диск)
  const shown = kernel as unknown as { show(l: LogLine): void };
  const show = shown.show.bind(kernel);
  let tape: ReturnType<typeof taped>;
  shown.show = (l) => (show(l), tape?.said(l), signal());
  // и правка раздела хранилища: по ней ждут, что модуль дошёл до места, о котором журналу сказать нечего
  const section = kernel.disk.section.bind(kernel.disk) as (owner: string, serial?: string) => { update(fn: (cur: unknown) => unknown): unknown };
  (kernel.disk as { section: unknown }).section = (owner: string, serial?: string) => {
    const store = section(owner, serial);
    return { ...store, update: (fn: (cur: unknown) => unknown) => { const r = store.update(fn); signal(); return r; } };
  };
  sdk.who = holders.who = (serial) => [...kernel.sessions.values()].find((x) => x.rec.serial === serial)?.callsign;
  // момент «сразу после записи разговора» — для обрыва посреди обработки единицы вывода
  const append = kernel.talk.append.bind(kernel.talk);
  kernel.talk.append = (...a) => {
    append(...a);
    tape?.add(`разговор ${[...kernel.sessions.values()].find((x) => x.rec.talk === a[0].talk)?.callsign ?? ""}`, a[0]);
    for (const f of [...crashing.get(st)!]) f();
  };
  const st: Stand = {
    kernel, sdk, holders, link, services, proxy, clock, home, dir, exits, said,
    cut() {
      tape?.close();
      // Host исчез — исчезли и его слушатели: дверь событий хуков закрыта, порт свободен новому Host
      const gone = kernel as unknown as { engines: Record<string, { close?(): void }>; hooks: { close(): void } };
      for (const e of Object.values(gone.engines)) e.close?.();
      gone.hooks.close();
      api.cut();
      holders.cut();
    },
    stored(owner) {
      const sessions = Object.fromEntries([...kernel.sessions.values()].flatMap((s) => {
        const v = kernel.disk.section(owner, s.rec.serial).get();
        return v === undefined ? [] : [[s.callsign, v]];
      }));
      return { machine: kernel.disk.section(owner).get(), sessions };
    },
    journal() {
      const j = join(home, "journal");
      if (!existsSync(j)) return [];
      return readdirSync(j).flatMap((f) => readFileSync(join(j, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LogLine));
    },
    talk() {
      const sql = "select value from record order by n", rows = (db: DatabaseSync) => (db.prepare(sql).all() as Array<{ value: string }>).map((r) => TalkRecord.parse(JSON.parse(r.value)));
      const own = (kernel.disk as unknown as { db: DatabaseSync }).db;
      if (own.isOpen) return rows(own);
      // Host ушёл: база отдана
      const db = new DatabaseSync(join(home, "store", "host.db"), { readOnly: true });
      try {
        return rows(db);
      } finally {
        db.close();
      }
    },
    request: (type, fields, from) => link.request(type, fields, from),
    async open(name, spec = {}, from) {
      const r = await link.request("session.open", { to: `@${machine}`, spec: { name, cwd: dir, ...spec } }, from);
      if (!r.ok) throw new Error(`session.open ${name}: ${r.error} ${r.why ?? ""}`);
      const callsign = `${name}@${machine}`;
      return { s: kernel.sessions.get(callsign)!, proc: holders.procs.get(callsign)!, q: sdk.last(callsign)! };
    },
    proc: (callsign) => holders.procs.get(callsign)!,
    agy: (callsign) => holders.agys.get(callsign)!,
    codex: (callsign) => holders.codexes.get(callsign)!,
    async settle(callsign) {
      const id = newId("m");
      kernel.sessions.get(callsign)!.input("", { mark: id } as never);
      await until(() => marks.delete(id), `метка ввода ${callsign}`);
    },
    async turn(callsign, events = [], result = "готово") {
      const p = holders.procs.get(callsign)!;
      const s = kernel.sessions.get(callsign)!;
      // формы сообщений хода — из записи настоящего движка (сценарий tool)
      const state = (to: string) => p.play("tool", (m) => m.subtype === "session_state_changed" && m.state === to);
      state("running");
      await until(() => s.state === "busy", `${callsign} busy`);
      // как настоящий SDK: взятые сообщения называет первый ответ хода (sdk.d.ts, user_message_uuids) и его итог — итог и те, что пришли по ходу
      const took = p.take();
      const first = events.find((e) => e.type === "assistant" && !e.parent_tool_use_id);
      for (const e of events) p.send(e === first ? { ...took, ...e } : e);
      const more = p.take(), uuids = [...(took.user_message_uuids ?? []), ...(more.user_message_uuids ?? [])];
      p.play("tool", (m) => m.type === "result", { result, ...(uuids.length ? { user_message_uuids: uuids } : {}) });
      state("idle");
      await until(() => s.state === "idle", `${callsign} idle`);
    },
    async stop() {
      if (tape) await quiet(), tapesOn(holders, tape);
      if (!kernel.shutting) await kernel.shutdown("стенд");
      await holders.close();
    },
  };
  crashing.set(st, []);
  tape = taped(st);
  if (tape) {
    const shutdown = kernel.shutdown.bind(kernel);
    kernel.shutdown = (why) => shutdown(why).then(() => tape.close());
  }
  if (o.start !== false) {
    try {
      await kernel.start();
    } catch (e) {
      if (!(e instanceof StartError)) throw e;
      // тест, который старта ждал, крутился бы до своего предела и назвал бы не то, чего не хватило
      if (!o.refused) {
        await st.stop();
        throw new Error(`стенд: Host не встал — ${e.message}`);
      }
      st.error = e;
    }
  }
  return st;
}
