// Эталоны отправки журнала машины в историю флота (ClickHouse): пачками с места остановки, место сдвигается только после ответа службы.
// Источник — дизайн «Аккаунты и модели»: слово пользователя 15 нояб. — «вся история и весь лог должен быть в ClickHouse», «observability first».
import { appendFileSync, existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TALK_FILE, type Frame, type LogLine } from "@sb/protocol";
import { make as machine, SHIP_MS, SHIP_RETRY_MS } from "../src/modules/machine/machine.ts";
import { stand, until, type Stand } from "../stand/index.ts";

let stands: Stand[] = [];
afterEach(async () => {
  for (const st of stands.splice(0)) await st.stop();
});
const start = async (o: Parameters<typeof stand>[0] = {}) => {
  const st = await stand({ modules: [machine()], ...o });
  stands.push(st);
  return st;
};

/** Строки всех файлов журнала машины, какими они уходят в историю: как лежат на диске, запись разговора — без src (он живёт только на машине). */
const onDisk = (st: Stand): string[] => {
  const dir = join(st.home, "journal");
  const sent = (l: string) => {
    const { src: _, ...r } = JSON.parse(l) as { src?: unknown };
    return JSON.stringify(r);
  };
  return readdirSync(dir).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => (TALK_FILE.test(f) ? sent(l) : l)));
};
/** Подделка истории флота: строки складываются по ключу таблицы — файл, начало пачки, номер строки; повтор пачки строк не добавляет. */
const history = () => {
  const rows = new Map<string, string>();
  const take = (f: Frame) => {
    (f.lines as string[]).forEach((text, n) => rows.set(`${f.file}|${f.pos}|${n}`, text));
    return {};
  };
  return { rows, take };
};
const writes = (st: Stand) => st.services.of("log.write");
/** Такт отправки: сдвинуть часы и дождаться, пока служба увидит ещё один запрос. */
const tickShip = async (st: Stand, ms: number) => {
  const before = writes(st).length;
  st.clock.advance(ms);
  await until(() => writes(st).length > before, "пачка журнала ушла службе");
};
const caughtUp = (st: Stand, rows: Map<string, string>) => until(() => rows.size === onDisk(st).length, "в истории столько же строк, сколько в файлах журнала");

describe("журнал машины → история флота", () => {
  // эталон: «ClickHouse недоступен час; сессии работают» — чьё: слово пользователя 15 нояб. — «observability first»; устав — часть падает одна
  it("ClickHouse недоступен час: сессия работает; после возврата отправка продолжилась с места остановки, потерянных строк 0", async () => {
    const st = await start();
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    // проход отправки закончен — следующий такт поставлен: иначе строки открытия сессии ушли бы хвостом этого же прохода
    await until(() => st.clock.pending().includes(SHIP_MS), "проход отправки закончен");
    const accepted = writes(st).length;

    st.services.handlers["log.write"] = () => {
      throw { word: "analytics_unavailable", why: "ClickHouse ответил 503" };
    };
    // час без ClickHouse: сессия открывается и ходит, журнал пишется в файл
    await st.open("site", { model: "claude-fable-5-2" });
    await st.turn("site@laptop");
    await tickShip(st, SHIP_MS);
    for (let minute = 1; minute < 60; minute++) {
      st.kernel.log.info("probe", { why: `минута ${minute}` });
      await tickShip(st, SHIP_RETRY_MS);
    }
    expect(st.kernel.sessions.get("site@laptop")!.state).toBe("idle");
    const refused = writes(st).slice(accepted);
    expect(refused).toHaveLength(60);
    // место не сдвинулось: каждая попытка — с начала файла разговора, он в очереди первый
    expect(TALK_FILE.test(refused[0]!.file as string)).toBe(true);
    expect(new Set(refused.map((f) => `${f.file}|${f.pos}`))).toEqual(new Set([`${refused[0]!.file}|0`]));
    // отказ — одна строка журнала, а не строка на попытку
    expect(st.journal().filter((l) => l.msg === "log_ship")).toMatchObject([{ level: "warn", word: "analytics_unavailable" }]);

    st.services.handlers["log.write"] = ch.take;
    await tickShip(st, SHIP_RETRY_MS);
    // возврат — строка журнала; она сама уходит следующей пачкой
    await until(() => st.journal().some((l) => l.msg === "log_ship" && l.level === "info"), "строка о возврате истории");
    await caughtUp(st, ch.rows);
    expect(writes(st)[accepted + 60]).toMatchObject({ file: refused[0]!.file, pos: 0 });
    expect([...ch.rows.values()].sort()).toEqual(onDisk(st).sort());
    expect(st.journal().filter((l) => l.msg === "log_ship").map((l) => l.level)).toEqual(["warn", "info"]);
  });

  // эталон: «Машину остановили посреди отправки пачки» — чьё: слово пользователя 2 нояб. — «у всех операций лимит и graceful shutdown»
  it("машину остановили посреди отправки: остановка не ждёт ответа; новая машина отправила с того же места, строк в истории — как в файле", async () => {
    const first = await start();
    const ch = history();
    first.services.handlers["log.write"] = ch.take;
    await tickShip(first, SHIP_MS);
    await caughtUp(first, ch.rows);
    // пачка записана, а ответ до машины не дошёл: запрос висит
    first.services.handlers["log.write"] = (f) => (ch.take(f), new Promise(() => {}));
    first.kernel.log.info("probe", { why: "строка перед остановкой" });
    await tickShip(first, SHIP_MS);
    const hung = writes(first).at(-1)!;
    expect(hung.pos).toBeGreaterThan(0);
    await first.stop();
    expect(first.exits).toEqual([0]);

    const second = await start({ home: first.home });
    second.services.handlers["log.write"] = ch.take;
    await tickShip(second, SHIP_MS);
    expect(writes(second)[0]).toMatchObject({ file: hung.file, pos: hung.pos });
    // новая пачка с того же места длиннее прежней: в ней и строки остановки, и строки нового старта
    expect((writes(second)[0]!.lines as string[]).length).toBeGreaterThan((hung.lines as string[]).length);
    await caughtUp(second, ch.rows);
    expect([...ch.rows.values()].sort()).toEqual(onDisk(second).sort());
  });

  // чьё: замер 22 дек. по журналам коробок — разговор пишется, пока идёт запрос, и строки посредника ждали истории до 32 с
  it("разговор дописывается на каждом запросе — строки остальных файлов уходят в том же круге, а не когда он кончится", async () => {
    const st = await start();
    const ch = history(), dir = join(st.home, "journal"), day = new Date(st.clock.now()).toISOString().slice(0, 10);
    const talk = join(dir, `talk-${day}.jsonl`);
    const record = () => appendFileSync(talk, `${JSON.stringify({ talk: "t", seq: 1, at: 1, session: "site@laptop", kind: "end", stop: "done" })}\n`);
    record();
    writeFileSync(join(dir, `proxy-${day}.jsonl`), `${JSON.stringify({ t: 1, msg: "call" })}\n`);
    st.services.handlers["log.write"] = (f) => {
      if (writes(st).length < 20) record();
      return ch.take(f);
    };
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    const files = writes(st).map((f) => String(f.file).split("-")[0]!), first = files.indexOf("proxy");
    // круг — по пачке от файла: до посредника каждый файл успевает уйти один раз, разговор — первым
    expect(files.slice(0, first + 1)).toEqual([...new Set(files.slice(0, first + 1))]);
    expect(files[0]).toBe("talk");
  });

  // дизайн: пачка — целые строки файла не больше предела; пока есть что слать, пачки идут подряд, место — в записи модуля
  it("журнал длиннее пачки уходит несколькими пачками подряд, каждая — целыми строками; дописанное уходит следующим тактом", async () => {
    const st = await stand({ modules: [machine({ batch: 600 })] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    for (let i = 0; i < 12; i++) st.kernel.log.info("probe", { why: `строка ${i} ${"x".repeat(80)}` });
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    const sent = writes(st);
    expect(sent.length).toBeGreaterThan(2);
    for (const f of sent) for (const text of f.lines as string[]) expect(() => JSON.parse(text)).not.toThrow();
    // пачки встык: следующая начинается там, где кончилась прежняя
    for (let i = 1; i < sent.length; i++) expect(sent[i]!.pos).toBe((sent[i - 1]!.pos as number) + Buffer.byteLength((sent[i - 1]!.lines as string[]).join("\n") + "\n"));
    const before = sent.length;
    st.clock.advance(SHIP_MS);
    // такт кончается взведением следующего: пачка, будь она, ушла бы раньше
    await until(() => st.clock.pending().includes(SHIP_MS), "такт отправки прошёл");
    expect(writes(st)).toHaveLength(before);
    st.kernel.log.info("probe", { why: "дописано" });
    await tickShip(st, SHIP_MS);
    await caughtUp(st, ch.rows);
    expect([...ch.rows.values()].sort()).toEqual(onDisk(st).sort());
  });

  // чьё: тикет «качество по модулям» hosta-machine-2 — место отправки не уходит в середину строки, несданная запись не считается доставленной
  it("строка разговора длиной в три пачки: обрывка в истории нет, запись за ней пришла целой, файл с несданной строкой остался на диске", async () => {
    const st = await stand({ modules: [machine({ batch: 600 })] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    // файл прошлого дня: пройденный целиком, он был бы убран
    const file = "talk-2000-01-01.jsonl";
    const long = JSON.stringify({ kind: "tool", talk: "t1", seq: 1, out: "x".repeat(1500), pics: [{ name: "a.png", hash: "0".repeat(64), size: 1 }] });
    const after = JSON.stringify({ kind: "end", talk: "t1", seq: 2, stop: "done" });
    writeFileSync(join(st.home, "journal", file), `${long}\n${after}\n`);
    await tickShip(st, SHIP_MS);
    const ofFile = () => [...ch.rows].filter(([key]) => key.startsWith(`${file}|`)).map(([, text]) => text);
    await until(() => ofFile().length > 0, "запись за длинной строкой дошла до истории");
    // проход кончился уборкой: следующий такт взведён
    await until(() => st.clock.pending().includes(SHIP_MS), "проход отправки закончен");
    expect(ofFile()).toEqual([after]);
    for (const text of ch.rows.values()) expect(() => JSON.parse(text)).not.toThrow();
    expect(st.journal().filter((l) => l.msg === "log_ship")).toMatchObject([{ level: "error", word: "line_too_long" }]);
    expect(readFileSync(join(st.home, "journal", file), "utf8")).toBe(`${long}\n${after}\n`);
  });

  // чьё: тикет hosta-machine-1 — «конец хода — досылка сразу» шлёт разговор, а не журнал, накопленный перед ним
  it("недосланы пачки журнала Host и запись конца хода: первой в историю приходит запись разговора", async () => {
    const st = await stand({ modules: [machine({ batch: 4000 })] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    // журнала — на три пачки с лишним; такт отправки ещё не шёл
    for (let i = 0; i < 40; i++) st.kernel.log.info("probe", { why: `строка ${i} ${"x".repeat(300)}` });
    await st.open("site", { model: "claude-fable-5-2" });
    await st.turn("site@laptop");
    await caughtUp(st, ch.rows);
    const sent = writes(st);
    const ended = sent.findIndex((f) => (f.lines as string[]).some((text) => (JSON.parse(text) as { kind?: string }).kind === "end"));
    const journal = sent.findIndex((f) => !TALK_FILE.test(f.file as string));
    expect(sent.filter((f) => !TALK_FILE.test(f.file as string)).length).toBeGreaterThan(3);
    expect(ended).toBe(0);
    expect(journal).toBeGreaterThan(ended);
  });

  // чьё: договор записи разговора — src живёт только в файле разговора машины, в историю флота не едет
  it("запись из куска вывода держателя: в файле разговора машины — с src, в историю флота ушла без него, остальные поля те же", async () => {
    const st = await stand({ modules: [machine()] });
    stands.push(st);
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    await st.open("site", { model: "claude-fable-5-2" });
    await st.turn("site@laptop");
    await caughtUp(st, ch.rows);
    const dir = join(st.home, "journal");
    const onDisk = readdirSync(dir).filter((f) => TALK_FILE.test(f)).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { src?: unknown }));
    const sent = writes(st).filter((f) => TALK_FILE.test(f.file as string)).flatMap((f) => (f.lines as string[]).map((l) => JSON.parse(l) as { src?: unknown }));
    expect(onDisk.filter((r) => r.src).length).toBeGreaterThan(0);
    expect(sent.filter((r) => r.src)).toEqual([]);
    expect(sent).toEqual(onDisk.map(({ src: _, ...r }) => r));
  });

  // чьё: тикет hosta-machine-9 — свой сбой назван своей строкой журнала. Файл, которого нет к чтению, — ссылка в никуда: в списке папки она есть
  it.skipIf(process.platform === "win32")("файл журнала исчез между списком и чтением: строка журнала называет файл и свою причину, а не отказ истории", async () => {
    const st = await start();
    const ch = history();
    st.services.handlers["log.write"] = ch.take;
    const dir = join(st.home, "journal");
    const gone = "keeper-2000-01-01.jsonl";
    symlinkSync(join(dir, "нет-такого"), join(dir, gone));
    await tickShip(st, SHIP_MS);
    const said = (): LogLine[] =>
      readdirSync(dir).filter((f) => f.startsWith("host-")).flatMap((f) => readFileSync(join(dir, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LogLine))
        .filter((l) => l.msg === "log_ship");
    await until(() => said().length > 0, "строка журнала о сбое отправки");
    expect(said()).toMatchObject([{ level: "warn", word: "unread" }]);
    expect(said()[0]!.why).toContain(gone);
    expect(said()[0]!.why).toContain("ENOENT");
    expect(said()[0]!.why).not.toContain("не приняла");
    // остальные файлы журнала ушли
    expect(existsSync(join(dir, gone))).toBe(false);
    expect(ch.rows.size).toBeGreaterThan(0);
  });
});
